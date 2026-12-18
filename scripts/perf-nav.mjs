/**
 * Mide qué tan fluida se siente la navegación entre secciones del CRM.
 *
 * Uso (con la app corriendo, idealmente `next build && next start`):
 *   node --env-file=.env scripts/perf-nav.mjs [etiqueta]
 *
 * Inicia sesión con ANDEANTREKS_LOCAL_LOGIN_* (o PERF_LOGIN_EMAIL/PASSWORD),
 * recorre la barra lateral varias veces y reporta por sección, en mediana:
 *   - respuesta: ms desde el clic hasta que cambia la URL (la pantalla reacciona)
 *   - pintado:   ms hasta que no quedan esqueletos ni "Cargando…" (lo que ve el usuario)
 *   - listo:     ms hasta que no quedan pedidos /api/ pendientes (datos pintados)
 *   - pedidos:   cuántos pedidos /api/ disparó la navegación
 *   - sse:       cuántas conexiones nuevas a /api/events abrió
 * Usa el Chrome instalado (channel "chrome"). No imprime credenciales.
 */
import { chromium } from "playwright";

const BASE = process.env.PERF_BASE_URL ?? "http://localhost:3100";
const EMAIL = process.env.PERF_LOGIN_EMAIL ?? process.env.ANDEANTREKS_LOCAL_LOGIN_EMAIL;
const PASSWORD =
  process.env.PERF_LOGIN_PASSWORD ?? process.env.ANDEANTREKS_LOCAL_LOGIN_PASSWORD;
const ROUNDS = Number(process.env.PERF_ROUNDS ?? 3);
const label = process.argv[2] ?? "medicion";

const ROUTE_ORDER = ["/pipeline", "/operations", "/bookings", "/contacts", "/inbox"];

if (!EMAIL || !PASSWORD) {
  console.error("Faltan credenciales (ANDEANTREKS_LOCAL_LOGIN_* o PERF_LOGIN_*).");
  process.exit(1);
}

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : NaN;
};

const browser = await chromium.launch({ channel: "chrome" });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const login = await context.request.post(`${BASE}/api/auth/sign-in/email`, {
  data: { email: EMAIL, password: PASSWORD },
  headers: { Origin: BASE },
});
if (!login.ok()) {
  console.error(`Login falló: HTTP ${login.status()}`);
  await browser.close();
  process.exit(1);
}

const page = await context.newPage();
// Latencia simulada por pedido (ms): staging/producción está a ~130 ms de Perú.
const LATENCY = Number(process.env.PERF_LATENCY_MS ?? 0);
if (LATENCY > 0) {
  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: LATENCY,
    downloadThroughput: -1,
    uploadThroughput: -1,
  });
}
const pending = new Set();
let apiCount = 0;
let sseCount = 0;
page.on("request", (r) => {
  const u = new URL(r.url());
  if (!u.pathname.startsWith("/api/") || u.pathname.startsWith("/api/branding/")) return;
  if (u.pathname === "/api/events") {
    sseCount++;
    return;
  }
  apiCount++;
  if (process.env.PERF_VERBOSE) console.log("   ", u.pathname + u.search);
  pending.add(r);
});
const done = (r) => pending.delete(r);
page.on("requestfinished", done);
page.on("requestfailed", done);

async function waitQuiet(quietMs = 300, maxMs = 15000) {
  const start = Date.now();
  let quietSince = Date.now();
  while (Date.now() - start < maxMs) {
    if (pending.size > 0) quietSince = Date.now();
    else if (Date.now() - quietSince >= quietMs) return Date.now() - quietMs;
    await new Promise((r) => setTimeout(r, 20));
  }
  return Date.now();
}

await page.goto(`${BASE}/inbox`);
await page.waitForLoadState("load");
await waitQuiet();

const results = Object.fromEntries(
  ROUTE_ORDER.map((r) => [r, { respuesta: [], pintado: [], listo: [], pedidos: [], sse: [] }])
);

for (let round = 0; round < ROUNDS; round++) {
  for (const href of ROUTE_ORDER) {
    await waitQuiet();
    apiCount = 0;
    sseCount = 0;
    if (process.env.PERF_VERBOSE) console.log("->", href);
    const t0 = Date.now();
    await page.locator(`nav a[href="${href}"]`).first().click();
    await page.waitForURL(`**${href}`, { timeout: 15000 });
    const tUrl = Date.now() - t0;
    // "pintado": ya no hay esqueleto (aria-busy) ni textos "Cargando…" en el contenido.
    await page.waitForFunction(
      () => {
        const main = document.querySelector("main") ?? document.body;
        return (
          !main.querySelector('[aria-busy="true"]') &&
          !/Cargando/.test(main.innerText)
        );
      },
      null,
      { polling: 20, timeout: 15000 }
    ).catch(() => {});
    const tPaint = Date.now() - t0;
    // Deja que el componente monte y dispare sus pedidos antes de esperar silencio.
    await new Promise((r) => setTimeout(r, 50));
    const tReady = (await waitQuiet()) - t0;
    const row = results[href];
    row.respuesta.push(tUrl);
    row.pintado.push(tPaint);
    row.listo.push(Math.max(tReady, tUrl));
    row.pedidos.push(apiCount);
    row.sse.push(sseCount);
  }
}

await browser.close();

console.log(`\n== ${label} (${BASE}, ${ROUNDS} vueltas, mediana) ==`);
console.log("seccion       respuesta  pintado   listo   pedidos  sse");
for (const href of ROUTE_ORDER) {
  const r = results[href];
  console.log(
    `${href.padEnd(13)} ${String(median(r.respuesta)).padStart(6)}ms ${String(
      median(r.pintado)
    ).padStart(6)}ms ${String(
      median(r.listo)
    ).padStart(6)}ms ${String(median(r.pedidos)).padStart(6)} ${String(
      median(r.sse)
    ).padStart(5)}`
  );
}
