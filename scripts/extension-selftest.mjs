/**
 * Self-test de la extensión de WhatsApp Web: carga la extensión real en
 * Chromium sobre una página que imita WhatsApp (tests/extension/wa-fixture.html).
 *
 * Requiere Soci ya corriendo en :3100 con WA_WEB_EXT=on y los mocks, y que
 * `DATABASE_URL` sea la misma base que usa ese servidor.
 *   pnpm test:extension
 *
 * Las campañas tienen una pausa mínima de 20 s. Para no esperar, la prueba
 * reescribe `delayMs` en la respuesta de `/next` y atrasa `sent_at` con SQL: ni
 * la extensión ni el servidor tienen un modo de prueba.
 *
 * Canal de Soci (028): los casos 40+ usan `tests/extension/wa-internal-fixture.html`
 * (un `window.require` falso) y simulan las rutas de Soci con `context.route`,
 * así que no dependen del servidor. Solos, sin servidor ni base:
 *   ONLY=canal node scripts/extension-selftest.mjs
 */

import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import postgres from "postgres";

const BASE = "http://localhost:3100"; // la extensión solo admite este local
const FIXTURE_PORT = 3199;
const FIXTURE_URL = `http://localhost:${FIXTURE_PORT}/`;
const ONLY = process.env.ONLY ?? "";
const root = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));

let cookie = "";
let failures = 0;
let checks = 0;

function ok(name, cond, extra = "") {
  checks++;
  if (cond) {
    console.log(`  OK    ${name}`);
  } else {
    failures++;
    console.log(`  FALLA ${name}${extra ? ` — ${extra}` : ""}`);
  }
}

/** Un caso que revienta cuenta como falla y no corta los siguientes. */
async function caso(name, fn) {
  console.log(`\n== ${name} ==`);
  try {
    await fn();
  } catch (error) {
    ok(`${name}: el caso terminó sin excepción`, false, String(error?.message ?? error).split("\n")[0]);
  }
}

async function api(path, opts = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...opts,
    headers: {
      "content-type": "application/json",
      origin: BASE,
      ...(cookie ? { cookie } : {}),
      ...(opts.headers ?? {}),
    },
  });
  const setCookie = res.headers.getSetCookie?.() ?? [];
  if (setCookie.length) cookie = setCookie.map((c) => c.split(";")[0]).join("; ");
  const json = await res.json().catch(() => null);
  return { res, json };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Espera a que `fn` devuelva algo verdadero; al vencer devuelve lo último. */
async function until(fn, timeout = 15_000) {
  const end = Date.now() + timeout;
  let last;
  do {
    last = await fn();
    if (last) return last;
    await sleep(200);
  } while (Date.now() < end);
  return last;
}

const outbox = async () =>
  JSON.stringify((await (await fetch(`${BASE}/api/dev/wa-mock/outbox`)).json()).outbox ?? []);

/** Empresa propia, su dueña, un token y el perfil del agente. Deja su sesión en `cookie`. */
async function prepare() {
  const health = await fetch(`${BASE}/api/health`).catch(() => null);
  if (!health?.ok) throw new Error(`Soci no responde en ${BASE}/api/health`);

  // En una base limpia el dueño de plataforma es `e2e@vocero.test`; en la base
  // local de trabajo, el de `LOCAL_LOGIN_*`.
  const admin = process.env.LOCAL_LOGIN_EMAIL && process.env.LOCAL_LOGIN_PASSWORD && process.env.SELFTEST_LOCAL_ADMIN === "on"
    ? { email: process.env.LOCAL_LOGIN_EMAIL, password: process.env.LOCAL_LOGIN_PASSWORD }
    : { email: "e2e@vocero.test", password: "password-e2e-123" };
  let entra = await api("/api/auth/sign-in/email", { method: "POST", body: JSON.stringify(admin) });
  if (!entra.res.ok && admin.email === "e2e@vocero.test") {
    entra = await api("/api/auth/sign-up/email", {
      method: "POST",
      body: JSON.stringify({ ...admin, name: "Operador E2E" }),
    });
  }
  if (!entra.res.ok) throw new Error(`sin sesión de administrador (${entra.res.status})`);
  const adminCookie = cookie;

  const run = Date.now().toString(36);
  const owner = { email: `ext-${run}@vocero.test`, password: "password-e2e-123" };
  const orgName = `Extensión E2E ${run}`;
  const created = await api("/api/platform/organizations", {
    method: "POST",
    body: JSON.stringify({ name: orgName, ownerEmail: owner.email, ownerPassword: owner.password, ownerName: "Dueña Extensión" }),
  });
  if (created.res.status !== 201) throw new Error(`no se creó la empresa: ${created.res.status} ${JSON.stringify(created.json)}`);

  const licencia = await api("/api/platform/waweb-licenses", {
    method: "PUT",
    body: JSON.stringify({ organizationId: created.json.organization.organizationId, seats: 1, validUntil: null }),
  });
  if (!licencia.res.ok) throw new Error(`no se creó la licencia: ${licencia.res.status} ${JSON.stringify(licencia.json)}`);

  cookie = "";
  const login = await api("/api/auth/sign-in/email", { method: "POST", body: JSON.stringify(owner) });
  if (!login.res.ok) throw new Error(`la dueña no pudo entrar (${login.res.status})`);
  const alta = await api("/api/settings/waweb-tokens", { method: "POST", body: JSON.stringify({ name: "Chrome extensión" }) });
  if (!alta.json?.token) throw new Error(`sin token (${alta.res.status}); ¿WA_WEB_EXT=on?`);
  await api("/api/agent/profile", { method: "PUT", body: JSON.stringify({ name: "Leo", greeting: "¡Hola! Soy Leo", escalationMode: "humano" }) });
  return { token: alta.json.token, orgName, adminCookie, organizationId: created.json.organization.organizationId };
}

/** `/` es el fixture de DOM; `/interno` le suma los módulos internos falsos. */
function serveFixture(html, internal) {
  const composed = html.toString().replace("</head>", `${internal}\n</head>`);
  const server = createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(req.url.startsWith("/interno") ? composed : html);
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(FIXTURE_PORT, "localhost", () => resolve(server));
  });
}

/** Copia de la extensión que además se inyecta en el fixture. */
async function copyExtension(dir) {
  await cp(root("extension/soci-whatsapp-web"), dir, { recursive: true });
  const path = join(dir, "manifest.json");
  const manifest = JSON.parse(await readFile(path, "utf8"));
  for (const entry of manifest.content_scripts) entry.matches.push(`http://localhost:${FIXTURE_PORT}/*`);
  await writeFile(path, JSON.stringify(manifest, null, 2));
}

async function launch(extDir, profile, args) {
  const ctx = await chromium.launchPersistentContext(profile, {
    headless: false,
    viewport: { width: 1400, height: 900 },
    args: [`--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`, ...args],
  });
  try {
    const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker", { timeout: 15_000 }));
    return { ctx, sw };
  } catch (error) {
    await ctx.close();
    throw error;
  }
}

/** PNG de 1×1. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpEOwAAAABJRU5ErkJggg==",
  "base64"
);
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
/** Dos cuerpos con variantes: que tres sorteos salgan iguales es prácticamente imposible. */
const SPIN = "{uno|dos|tres|cuatro|cinco|seis|siete|ocho}";
const BODIES = [`Primer texto ${SPIN} ${SPIN} para {{nombre}}`, `Segundo texto ${SPIN} ${SPIN} para {{nombre}}`];

async function campaignCases({ ctx, sw, page, panel, sql, organizationId, adminCookie }) {
  const seed = String(Date.now()).slice(-7);
  let serial = 0;
  const newPhone = () => `519${seed}${String(++serial).padStart(2, "0")}`;
  const banner = page.locator(".soci-ext-banner");
  const statusLine = panel.locator("[data-soci-campaign-status]");
  const log = panel.locator(".soci-ext-log");
  const stored = (key) => sw.evaluate(async (k) => (await chrome.storage.local.get(k))[k] ?? null, key);
  const sends = (phones) => page.evaluate((list) => window.__sent.filter((s) => list.includes(s.phone)), phones);
  const setNumbers = (invalid, blocked = []) => page.evaluate(([i, b]) => window.__wa.setNumbers(i, b), [invalid, blocked]);
  const openPanel = async () => {
    if (!(await panel.isVisible())) await page.locator(".soci-ext-launch").first().click();
  };
  const statusHas = (text, timeout = 60_000) =>
    until(async () => ((await statusLine.textContent()) ?? "").includes(text), timeout);

  // La pausa que espera la extensión; el servidor cree que ya pasó.
  let delayMs = 3000;
  const nextUrl = `${BASE}/api/waweb/campaigns/*/next`;
  await ctx.route(nextUrl, async (route) => {
    await sql`update waweb_campaign_recipient set sent_at = sent_at - interval '1 hour'
      where organization_id = ${organizationId} and sent_at > now() - interval '10 minutes'`;
    const response = await route.fetch();
    const data = await response.json().catch(() => null);
    if (!data?.delayMs) return route.fulfill({ response });
    await route.fulfill({ response, json: { ...data, delayMs } });
  });

  const upload = async (path, bytes, type, fileName) => {
    const form = new FormData();
    form.set("file", new Blob([bytes], { type }), fileName);
    const res = await fetch(`${BASE}${path}`, { method: "POST", headers: { cookie, origin: BASE }, body: form });
    if (!res.ok) throw new Error(`${path} → ${res.status} ${await res.text()}`);
    return res.json();
  };
  const post = (path, body) => api(path, { method: "POST", body: JSON.stringify(body) });
  const detail = async (id) => (await api(`/api/waweb-campaigns/${id}`)).json?.campaign;
  const recipients = async (id) => (await api(`/api/waweb-campaigns/${id}/recipients`)).json?.recipients ?? [];
  const states = async (id) => (await recipients(id)).map((r) => (r.reason ? `${r.status}/${r.reason}` : r.status)).join();
  const names = ["Ana", "Beto", "Carla", "Dora"];

  /** Crea, carga y activa una campaña. */
  async function campaign(name, phones, fields = {}, files = [["foto.png", PNG, "image/png"]]) {
    const created = await post("/api/waweb-campaigns", {
      name,
      bodies: BODIES,
      delayMinSec: 20,
      delayMaxSec: 20,
      windowStartHour: 0,
      windowEndHour: 24,
      timezone: "UTC",
      ...fields,
    });
    const id = created.json?.campaign?.id;
    if (!id) throw new Error(`no se creó la campaña: ${JSON.stringify(created.json)}`);
    const csv = `telefono,nombre\n${phones.map((p, i) => `${p},${names[i]}`).join("\n")}\n`;
    const mapping = encodeURIComponent(JSON.stringify({ phone: "telefono", name: "nombre" }));
    await upload(`/api/waweb-campaigns/${id}/csv?commit=1&mapping=${mapping}`, csv, "text/csv", "lista.csv");
    for (const [fileName, bytes, type] of files) await upload(`/api/waweb-campaigns/${id}/attachments`, bytes, type, fileName);
    const started = await post(`/api/waweb-campaigns/${id}/state`, { action: "start", consent: true });
    if (!started.res.ok) throw new Error(`no arrancó: ${JSON.stringify(started.json)}`);
    return id;
  }

  async function execute(id) {
    await openPanel();
    await panel.locator(".soci-ext-tab", { hasText: "Campañas" }).click();
    await panel.locator(`[data-soci-campaign="${id}"]`).getByRole("button", { name: "Ejecutar" }).click();
    const risk = panel.getByRole("alertdialog", { name: "Aviso de riesgo" });
    if (await until(() => risk.isVisible(), 1000)) await risk.getByRole("button", { name: "Entiendo, activar" }).click();
    if (!(await until(async () => (await stored("runningCampaignId")) === id, 10_000))) throw new Error("la campaña no arrancó");
  }

  const idle = (timeout = 60_000) => until(async () => (await stored("runningCampaignId")) === null, timeout);
  const pause = () => banner.getByRole("button", { name: "Pausar" }).click();

  /** Un caso que falla no deja la campaña corriendo ni activa para los siguientes. */
  async function campaignCase(title, fn) {
    const ids = [];
    delayMs = 3000;
    await caso(title, () => fn(async (...args) => ids[ids.push(await campaign(...args)) - 1]));
    if (await banner.isVisible()) await pause().catch(() => {});
    await idle();
    for (const id of ids) await post(`/api/waweb-campaigns/${id}/state`, { action: "cancel" });
  }

  await campaignCase("20. Campaña: 4 destinatarios, uno inválido, con PNG", async (create) => {
    const [ana, bad, carla, dora] = [newPhone(), newPhone(), newPhone(), newPhone()];
    const phones = [ana, bad, carla, dora];
    await setNumbers([bad]);
    const id = await create("Con PNG", phones);
    await execute(id);
    ok("el aviso fijo sale mientras corre", await until(() => banner.isVisible(), 5000));
    ok("termina sola", await statusHas("Terminada", 120_000), await statusLine.textContent());
    const done = await sends(phones);
    const files = done.filter((s) => s.file);
    const texts = done.filter((s) => !s.file);
    ok(
      "3 envíos, cada uno con su texto y su adjunto",
      [ana, carla, dora].every((p) => files.filter((s) => s.phone === p).length === 1 && texts.filter((s) => s.phone === p).length === 1) && done.length === 6,
      JSON.stringify(done)
    );
    ok("el adjunto llega entero, con su nombre y tipo", files.every((s) => s.file.name === "foto.png" && s.file.type === "image/png" && s.file.size === PNG.length), JSON.stringify(files));
    const list = await recipients(id);
    const invalid = list.find((r) => r.phone === bad);
    ok("el inválido queda fallido / numero_invalido", invalid?.status === "fallido" && invalid.reason === "numero_invalido", JSON.stringify(invalid));
    const final = await detail(id);
    ok("Soci: 3 enviados, 1 fallido, terminada", final?.sent === 3 && final.failed === 1 && final.status === "terminada", JSON.stringify(final));
    const bodies = texts.map((s) => s.text.replace(/ para \S+$/, ""));
    ok("los textos salen de los cuerpos, con su nombre", texts.every((s) => /^(Primer|Segundo) texto \S+ \S+ para (Ana|Carla|Dora)$/.test(s.text)), JSON.stringify(texts));
    ok("los textos varían", new Set(bodies).size > 1, JSON.stringify(bodies));
    const inputs = await page.evaluate(() => window.__inputs);
    const perMessage = [ana, carla, dora].map((p) => inputs.filter((i) => i.phone === p && i.where === "box").length);
    ok("la escritura llega en varias partes en cada mensaje", perMessage.every((n) => n >= 3), perMessage.join());
  });

  await campaignCase("21. Pausar a mitad", async (create) => {
    const phones = [newPhone(), newPhone(), newPhone()];
    await setNumbers([]);
    const id = await create("Pausa", phones);
    delayMs = 30_000;
    await execute(id);
    ok("sale el primero", await until(async () => (await detail(id))?.sent === 1, 60_000));
    await panel.locator(".soci-ext-tab", { hasText: "Atender" }).click();
    await panel.getByRole("button", { name: "Itinerarios" }).click();
    await panel.locator(".soci-ext-pick").first().click();
    ok(
      "con la campaña en curso no se adjunta un itinerario",
      (await until(() => panel.getByText("Hay una campaña en curso").isVisible(), 5000)) && (await page.locator("#preview").count()) === 0
    );
    await pause();
    ok("se detiene enseguida", await idle(5000));
    ok("el resto queda pendiente", (await states(id)) === "enviado,pendiente,pendiente", await states(id));
    ok("solo salió el primero", (await sends(phones)).every((s) => s.phone === phones[0]));
  });

  await campaignCase("22. Pausar a media escritura", async (create) => {
    const phones = [newPhone()];
    const id = await create("A medio escribir", phones, { bodies: ["palabra ".repeat(120).trim()] }, []);
    await execute(id);
    const box = page.locator('#main footer [contenteditable="true"]');
    ok("empieza a escribir", await until(async () => (await box.innerText()).length > 20, 60_000));
    await pause();
    await idle();
    ok("no envió nada y la caja queda vacía", (await sends(phones)).length === 0 && (await box.innerText()).trim() === "", await box.innerText());
    const [first] = await recipients(id);
    ok("vuelve a la cola sin gastar intento", first?.status === "pendiente" && first.attempts === 0, JSON.stringify(first));
  });

  await campaignCase("23. Tope diario", async (create) => {
    const phones = [newPhone(), newPhone()];
    const id = await create("Tope", phones, { dailyCap: 1 });
    await execute(id);
    ok("el panel muestra el motivo", await statusHas("Tope diario alcanzado", 20_000), await statusLine.textContent());
    ok("el aviso fijo también", ((await banner.textContent()) ?? "").includes("Tope diario alcanzado"));
    ok("no envió nada", (await sends(phones)).length === 0 && (await states(id)) === "pendiente,pendiente", await states(id));
  });

  await campaignCase("24. Fuera de horario", async (create) => {
    const hour = new Date().getUTCHours();
    const start = hour < 22 ? hour + 2 : 0;
    const phones = [newPhone()];
    const id = await create("Horario", phones, { windowStartHour: start, windowEndHour: start + 1 });
    await execute(id);
    ok("dice a qué hora sigue", await statusHas(`Fuera de horario: sigue a las ${start}:00`, 20_000), await statusLine.textContent());
    ok("no envió nada", (await sends(phones)).length === 0);
  });

  await campaignCase("25. Recargar reanuda, con comentario y dos adjuntos", async (create) => {
    const phones = [newPhone(), newPhone(), newPhone()];
    const id = await create("Recarga", phones, { captionMode: "comentario_del_primer_adjunto" }, [
      ["foto.png", PNG, "image/png"],
      ["precios.pdf", PDF, "application/pdf"],
    ]);
    delayMs = 8000;
    await execute(id);
    ok("sale el primero", await until(async () => (await detail(id))?.sent === 1, 60_000));
    await page.reload();
    ok("se reanuda sola", await until(async () => ((await log.textContent()) ?? "").includes("Campaña reanudada tras recargar"), 20_000));
    ok("termina", await until(async () => (await detail(id))?.status === "terminada", 90_000), await states(id));
    await idle();
    const done = await sends(phones);
    ok(
      "cada quien recibe una sola vez: la imagen con comentario y el PDF",
      phones.every((p) => {
        const mine = done.filter((s) => s.phone === p);
        return mine.map((s) => s.file?.name).join() === "foto.png,precios.pdf" && /texto/.test(mine[0].file.caption) && mine[1].file.caption === "";
      }),
      JSON.stringify(done)
    );
  });

  await campaignCase("26. Reporte perdido: no se envía dos veces", async (create) => {
    const phones = [newPhone()];
    const id = await create("Sin reporte", phones);
    const reportUrl = `${BASE}/api/waweb/campaigns/*/report`;
    let lost = 0;
    await ctx.route(reportUrl, (route) => {
      lost++;
      return route.abort();
    });
    try {
      await execute(id);
      ok("envió, pero el reporte no llegó", await until(() => lost > 0, 60_000));
    } finally {
      await ctx.unroute(reportUrl);
    }
    // Vence el arriendo antes de recargar, para que Soci lo vuelva a entregar.
    await sql`update waweb_campaign_recipient set lease_until = now() - interval '1 minute'
      where organization_id = ${organizationId} and campaign_id = ${id}`;
    await page.reload();
    ok("al reanudar cierra el envío", await until(async () => (await detail(id))?.status === "terminada", 60_000), await states(id));
    ok("salió una sola vez (texto y adjunto)", (await sends(phones)).length === 2, JSON.stringify(await sends(phones)));
  });

  await campaignCase("27. Tres fallos seguidos (inválidos y bloqueado)", async (create) => {
    const phones = [newPhone(), newPhone(), newPhone(), newPhone()];
    await setNumbers([phones[0], phones[2]], [phones[1]]);
    const id = await create("Fallos", phones);
    await execute(id);
    ok("se detiene y lo explica", await statusHas("Se pausó sola tras 3 fallos seguidos"), await statusLine.textContent());
    ok("Soci la deja pausada", (await detail(id))?.status === "pausada");
    ok(
      "cada fallo con su motivo y el último pendiente",
      (await states(id)) === "fallido/numero_invalido,fallido/bloqueado,fallido/numero_invalido,pendiente",
      await states(id)
    );
    ok("no envió nada", (await sends(phones)).length === 0);
    await setNumbers([]);
  });

  await campaignCase("28. WhatsApp desconectado", async (create) => {
    const phones = [newPhone(), newPhone()];
    const id = await create("Desconexión", phones);
    await execute(id);
    ok("sale el primero", await until(async () => (await detail(id))?.sent === 1, 60_000));
    await page.evaluate(() => window.__wa.logout(true));
    try {
      ok("se detiene y lo explica", await statusHas("WhatsApp se desconectó", 30_000), await statusLine.textContent());
      ok("el segundo queda pendiente", (await states(id)) === "enviado,pendiente", await states(id));
    } finally {
      await page.evaluate(() => window.__wa.logout(false));
    }
  });

  await campaignCase("29. Licencia vencida (402)", async (create) => {
    const phones = [newPhone()];
    const id = await create("Licencia", phones);
    const license = async (validUntil) => {
      const ownerCookie = cookie;
      cookie = adminCookie;
      try {
        const saved = await api("/api/platform/waweb-licenses", {
          method: "PUT",
          body: JSON.stringify({ organizationId, seats: 1, validUntil }),
        });
        if (!saved.res.ok) throw new Error(`licencia: ${saved.res.status}`);
      } finally {
        cookie = ownerCookie;
      }
    };
    await openPanel();
    await panel.locator(".soci-ext-tab", { hasText: "Campañas" }).click();
    const run = panel.locator(`[data-soci-campaign="${id}"]`).getByRole("button", { name: "Ejecutar" });
    await run.waitFor();
    await license("2020-01-01T00:00:00Z");
    try {
      await run.click();
      ok("se detiene y muestra el motivo", await statusHas("Licencia vencida", 20_000), await statusLine.textContent());
      ok("no envió nada", (await sends(phones)).length === 0 && (await states(id)) === "pendiente");
    } finally {
      await license(null);
    }
  });

  const drawer = page.locator('[data-testid="drawer-right"]');
  const saveContact = (phone, title, shown) => page.evaluate(([p, t, s]) => window.__wa.saveContact(p, t, s), [phone, title, shown]);
  const infoOpened = () => page.evaluate(() => window.__infoOpened ?? 0);
  const spaced = (phone) => `+${phone.slice(0, 2)} ${phone.slice(2, 5)} ${phone.slice(5, 8)} ${phone.slice(8)}`;

  await campaignCase("34. Contacto guardado con otro nombre: el panel muestra su número", async (create) => {
    const phones = [newPhone()];
    await setNumbers([]);
    await saveContact(phones[0], "Cliente Guardado Cusco", spaced(phones[0]));
    const before = await infoOpened();
    const id = await create("Otro nombre", phones);
    await execute(id);
    ok("lo envía", await until(async () => (await detail(id))?.status === "terminada", 90_000), await states(id));
    const done = await sends(phones);
    ok("una sola vez, texto y adjunto", done.length === 2 && done.filter((s) => s.file).length === 1, JSON.stringify(done));
    ok("lo confirmó en «Información de contacto»", (await infoOpened()) > before);
    ok("y cerró el panel", (await drawer.count()) === 0);
  });

  await campaignCase("35. El panel muestra otro número: no se envía", async (create) => {
    const phones = [newPhone()];
    await saveContact(phones[0], "Otra Persona Guardada", spaced(newPhone()));
    const before = await infoOpened();
    const id = await create("Número ajeno", phones);
    await execute(id);
    const reason = "No se pudo confirmar que el chat abierto sea el de ese número";
    const line = log.locator("li", { hasText: phones[0].slice(-4) }).filter({ hasText: reason });
    ok("lo explica en el registro", await until(async () => (await line.count()) > 0, 60_000), await log.textContent());
    ok("miró el panel", (await infoOpened()) > before);
    ok("no envió nada", (await sends(phones)).length === 0 && !(await states(id)).startsWith("enviado"), await states(id));
    ok("y cerró el panel", (await drawer.count()) === 0);
  });

  await caso("36. Adjunto de más de 45 MB", async () => {
    const created = await post("/api/waweb-campaigns", { name: "Pesada" });
    const id = created.json?.campaign?.id;
    const form = new FormData();
    form.set("file", new Blob([Buffer.alloc(45 * 1024 * 1024 + 1)], { type: "application/pdf" }), "grande.pdf");
    const res = await fetch(`${BASE}/api/waweb-campaigns/${id}/attachments`, { method: "POST", headers: { cookie, origin: BASE }, body: form });
    const body = await res.json().catch(() => null);
    ok("413 con el motivo", res.status === 413 && body?.error?.message === "La extensión envía archivos de hasta 45 MB", `${res.status} ${JSON.stringify(body)}`);
    await api(`/api/waweb-campaigns/${id}`, { method: "DELETE" });
  });

  const form = panel.locator("[data-soci-campaign-form]");
  const formStatus = form.locator("[data-soci-form-status]");
  const next = () => form.getByRole("button", { name: "Siguiente" }).click();
  const openWizard = async () => {
    await openPanel();
    await panel.locator(".soci-ext-tab", { hasText: "Campañas" }).click();
    await panel.locator("[data-soci-new-campaign]").click();
    return until(() => form.isVisible(), 5000);
  };
  const byName = async (name) =>
    ((await api("/api/waweb-campaigns")).json?.campaigns ?? []).find((c) => c.name === name) ?? null;

  await caso("37. Crear la campaña desde la extensión", async () => {
    const [ana, beto] = [newPhone(), newPhone()];
    await setNumbers([]);
    ok("abre el asistente", await openWizard());
    await form.locator('input[name="campaignName"]').fill("Desde la extensión");
    // Beto sin código de país: el 51 lo completa.
    const csv = `telefono,nombre,tour\n${ana},Ana Pérez,Machu Picchu\n${beto.slice(2)},Beto Ruiz,Maras\n`;
    await form.locator('input[name="campaignCsv"]').setInputFiles({ name: "lista.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
    ok("lee el CSV", await until(() => form.getByText("2 filas").isVisible(), 20_000), await form.innerText());
    ok("sugiere la columna del teléfono", (await form.locator("select").first().inputValue()) === "telefono");
    ok("avisa que completa el código de país", await form.getByText("A 1 números se les agregará el código +51").isVisible());
    await next();
    ok("carga la lista", await until(() => form.getByRole("textbox", { name: "Saludos" }).isVisible(), 20_000), await formStatus.textContent());
    const draft = await byName("Desde la extensión");
    ok("queda en Soci como borrador con 2 pendientes", draft?.status === "borrador" && draft.total === 2, JSON.stringify(draft));

    await form.getByRole("textbox", { name: "Saludos" }).fill("Hola {{primer_nombre}}");
    const body = form.getByRole("textbox", { name: "Texto 1" });
    await body.fill("Te escribo por ");
    await form.getByRole("button", { name: "{{tour}}" }).click();
    ok("la variable se pone donde está el cursor", (await body.inputValue()) === "Te escribo por {{tour}}", await body.inputValue());
    await form.getByRole("button", { name: "Ver ejemplos" }).click();
    ok("muestra ejemplos con los datos del CSV",
      await until(() => form.locator(".soci-ext-bubble", { hasText: "Hola Ana" }).filter({ hasText: "Te escribo por Machu Picchu" }).isVisible(), 20_000),
      await form.innerText());
    await next();

    await form.locator('input[name="campaignFiles"]').setInputFiles({ name: "foto.png", mimeType: "image/png", buffer: PNG });
    ok("sube el adjunto", await until(() => form.locator("[data-soci-attachment]", { hasText: "foto.png" }).isVisible(), 20_000), await formStatus.textContent());
    await next();

    const cap = form.locator('select[name="dailyCap"]');
    await cap.selectOption("60");
    ok("avisa al pasar de 40 por día", await form.getByText("Más de 40 por día").isVisible());
    await cap.selectOption("40");
    ok("el aviso se va con 40", !(await form.getByText("Más de 40 por día").isVisible()));
    await form.locator('input[name="delayMinSec"]').fill("20");
    await form.locator('input[name="delayMaxSec"]').fill("20");
    await form.locator('select[name="windowStartHour"]').selectOption("0");
    await form.locator('select[name="windowEndHour"]').selectOption("24");
    await form.getByRole("button", { name: "Iniciar campaña" }).click();
    ok("sin consentimiento no arranca", await until(async () => /consentimiento/.test((await formStatus.textContent()) ?? "")));
    await form.locator('input[name="consent"]').check();
    await form.getByRole("button", { name: "Iniciar campaña" }).click();
    const risk = panel.getByRole("alertdialog", { name: "Aviso de riesgo" });
    if (await until(() => risk.isVisible(), 3000)) await risk.getByRole("button", { name: "Entiendo, activar" }).click();
    ok("arranca y termina sola", await statusHas("Terminada", 120_000), await statusLine.textContent());
    const done = await sends([ana, beto]);
    ok("a cada uno, su texto y su adjunto",
      [ana, beto].every((p) => done.filter((s) => s.phone === p && s.file?.name === "foto.png").length === 1 && done.filter((s) => s.phone === p && !s.file).length === 1),
      JSON.stringify(done));
    const texts = done.filter((s) => !s.file).map((s) => s.text.replace(/\s+/g, " ").trim()).sort();
    ok("el texto lleva saludo y variables", texts[0] === "Hola Ana Te escribo por Machu Picchu" && texts[1] === "Hola Beto Te escribo por Maras", JSON.stringify(texts));
    const final = await detail(draft.id);
    ok("Soci: 2 enviados, terminada", final?.sent === 2 && final.status === "terminada", JSON.stringify(final));
  });
  if (await banner.isVisible()) await pause().catch(() => {});
  await idle();

  await caso("38. Borrador desde la extensión", async () => {
    ok("abre el asistente", await openWizard());
    await form.locator('input[name="campaignName"]').fill("Borrador extensión");
    await form.locator('input[name="campaignCsv"]').setInputFiles({ name: "b.csv", mimeType: "text/csv", buffer: Buffer.from(`telefono\n${newPhone()}\n`) });
    await until(() => form.getByText("1 filas").isVisible(), 20_000);
    await next();
    await until(() => form.getByRole("textbox", { name: "Saludos" }).isVisible(), 20_000);
    await form.getByRole("button", { name: "Cancelar" }).click();
    const card = panel.locator("[data-soci-campaign]", { hasText: "Borrador extensión" });
    ok("aparece en la lista como borrador", await until(() => card.getByText("Borrador", { exact: true }).isVisible(), 10_000), await panel.innerText());
    await card.getByRole("button", { name: "Continuar" }).click();
    ok("Continuar retoma la lista cargada", await until(() => form.getByText("Lista cargada: 1 destinatarios").isVisible(), 10_000), await form.innerText());
    await form.getByRole("button", { name: "Cancelar" }).click();
    await card.getByRole("button", { name: "Eliminar" }).click();
    ok("Eliminar lo borra de Soci", await until(async () => (await byName("Borrador extensión")) === null, 10_000));
  });

  await ctx.unroute(nextUrl);
}

async function run(ctx, sw, { token, orgName, organizationId, adminCookie }, sql) {
  await sw.evaluate((values) => chrome.storage.local.set(values), { server: BASE, token });

  const page = ctx.pages()[0] ?? (await ctx.newPage());
  const dialogs = [];
  page.on("dialog", (d) => {
    dialogs.push(`${d.type()}: ${d.message()}`);
    void d.dismiss();
  });
  const outboxBefore = await outbox();
  await page.goto(FIXTURE_URL);

  const panel = page.locator("aside.soci-ext-panel");
  const box = page.locator('#main footer [contenteditable="true"]');
  const suggest = panel.getByRole("button", { name: "Sugerir respuesta" });
  const auto = panel.getByRole("switch", { name: "Automático en este chat" });
  const reply = panel.locator('textarea[aria-label="Respuesta 1"]');
  const status = panel.locator('p[role="status"]');
  const tab = (name) => panel.locator(".soci-ext-tab", { hasText: name }).click();
  const sent = () => page.evaluate(() => window.__sent.length);
  const lastOut = () => page.locator('#messages [data-fixture-dir="out"] .selectable-text').last().textContent();
  const openChat = (title, messages) => page.evaluate(([t, m]) => window.__wa.openChat(t, m), [title, messages]);
  const receive = (text) => page.evaluate((t) => window.__wa.receive(t), text);
  const shows = (locator, timeout) => until(() => locator.isVisible(), timeout);
  const titleShown = (title) => shows(panel.locator("h2.soci-ext-chat", { hasText: title }));
  /** Más que el asentamiento del chat (2 s): lo que llegue después es nuevo. */
  const settle = () => sleep(3000);
  const testConnection = async () => {
    await tab("Ajustes");
    await panel.getByRole("button", { name: "Probar conexión" }).click();
    await until(async () => !["", "Probando…", "Ajustes guardados"].includes((await status.textContent()) ?? ""));
    return (await status.textContent()) ?? "";
  };

  /** Pide una sugerencia: devuelve [dirección, texto] de lo que Soci recibió. */
  const readBySoci = async () => {
    const replied = ctx.waitForEvent("response", {
      predicate: (r) => r.url() === `${BASE}/api/waweb/reply`,
      timeout: 60_000,
    });
    replied.catch(() => {}); // si vence, falla abajo y no como rechazo suelto
    await suggest.click();
    const { conversationId } = await (await replied).json();
    const mirror = (await api(`/api/conversations/${conversationId}/messages`)).json?.messages ?? [];
    return mirror.map((m) => [m.direction, m.text]);
  };
  /** Lo leído debe ser exactamente lo que se abrió (los primeros `n`). */
  const reads = async (name, title, messages) => {
    await openChat(title, messages);
    await titleShown(title);
    const read = JSON.stringify((await readBySoci()).slice(0, messages.length));
    ok(name, read === JSON.stringify(messages.map((m) => [m.dir, m.text])), read);
  };

  let suggestion = "";

  await caso("1. Inyección", async () => {
    const launcher = page.locator('.soci-ext-launch[data-soci-ext="1"]').first();
    ok("aparece el botón Soci", await shows(launcher));
    await launcher.click();
    ok("el click abre el panel", await shows(panel));
  });

  await caso("2. Probar conexión", async () => {
    const text = await testConnection();
    ok("muestra la empresa creada", text.startsWith("Conectado a ") && text.includes(orgName), text);
    await tab("Atender");
  });

  await caso("3 y 4. Leer el chat y sugerir", async () => {
    ok("el panel muestra el título del chat", await titleShown("Viajera Fixture"));
    const replied = ctx.waitForEvent("response", {
      predicate: (r) => r.url() === `${BASE}/api/waweb/reply`,
      timeout: 60_000,
    });
    replied.catch(() => {}); // si vence, falla abajo y no como rechazo suelto
    await suggest.click();
    ok("muestra una respuesta en un textarea", await shows(reply, 60_000), await panel.innerText());
    suggestion = await reply.inputValue();
    ok("la respuesta no está vacía", suggestion.trim().length > 0);
    // Lo que la extensión leyó queda en la conversación espejo del CRM.
    const { conversationId } = await (await replied).json();
    const mirror = (await api(`/api/conversations/${conversationId}/messages`)).json?.messages ?? [];
    const read = mirror.slice(0, 3).map((m) => [m.direction, m.text]);
    const expected = [
      ["in", "Hola, quiero información"],
      ["out", "Claro, ¿para cuántas personas?"],
      ["in", "Somos 2 adultos, ¿qué recomiendan?"],
    ];
    ok("Soci recibió los mensajes en orden y con su dirección", JSON.stringify(read) === JSON.stringify(expected), JSON.stringify(read));
  });

  await caso("5. Usar", async () => {
    await panel.getByRole("button", { name: "Usar", exact: true }).first().click();
    const landed = await until(async () => (await box.innerText()).trim() === suggestion.trim());
    ok("el texto queda en la caja", landed, await box.innerText());
    await sleep(1500);
    ok("no se envió nada", (await sent()) === 0);
  });

  await caso("6. Usar y enviar", async () => {
    await panel.getByRole("button", { name: "Usar y enviar" }).first().click();
    await until(async () => (await sent()) === 1);
    await sleep(1000);
    ok("window.__sent tiene 1", (await sent()) === 1, `sent=${await sent()}`);
    ok("hay una burbuja saliente con el texto", (await lastOut())?.trim() === suggestion.trim(), await lastOut());
  });

  await caso("5b. Usar reemplaza lo que hubiera en la caja", async () => {
    await box.fill("texto viejo\nen dos líneas");
    await panel.getByRole("button", { name: "Usar", exact: true }).first().click();
    const landed = await until(async () => (await box.innerText()).trim() === suggestion.trim());
    ok("queda solo la sugerencia", landed, await box.innerText());
    await box.fill("");
  });

  await caso("17. Dirección sin cola", async () => {
    await reads("saliente sin cola ni estado tras otra saliente, y entrante sin cola", "Sin cola", [
      { dir: "in", text: "Primera del cliente" },
      { dir: "in", text: "Entrante sin cola" },
      { dir: "out", text: "Primera mía" },
      { dir: "out", text: "Saliente sin cola", status: false },
      { dir: "in", text: "Última del cliente" },
    ]);
    await reads("sin fila anterior decide la geometría", "Solo geometría", [
      { dir: "out", text: "Mía sin ninguna señal", tail: false, status: false },
      { dir: "in", text: "Respuesta del cliente" },
    ]);
  });

  await caso("18. Mensaje con cita", async () => {
    await reads("el texto citado no se mezcla y no cuenta como grupo", "Con cita", [
      { dir: "in", text: "¿Incluye el almuerzo?" },
      { dir: "out", text: "Sí, está incluido", quoted: { author: "Con cita", text: "TEXTO CITADO" } },
      { dir: "in", text: "Perfecto, gracias", quoted: { author: "Tú", text: "OTRO CITADO" } },
    ]);
    ok("el chat individual no se toma por grupo", (await panel.getByText("Soci no atiende grupos").count()) === 0);
  });

  await caso("19. DOM anterior (message-in / message-out)", async () => {
    await page.evaluate(() => window.__wa.useLegacyDom(true));
    try {
      await reads("la dirección sigue saliendo bien", "Legacy", [
        { dir: "in", text: "Hola desde el DOM viejo" },
        { dir: "out", text: "Respuesta vieja" },
        { dir: "out", text: "Segunda respuesta vieja" },
        { dir: "in", text: "Gracias" },
      ]);
    } finally {
      await page.evaluate(() => window.__wa.useLegacyDom(false));
    }
  });

  await caso("8. Cambio de chat", async () => {
    await openChat("Otro cliente", [{ dir: "in", text: "Buenas, una consulta" }]);
    ok("el panel muestra el nuevo título", await titleShown("Otro cliente"));
    ok("sin sugerencias del chat anterior", (await reply.count()) === 0);
  });

  await caso("9. Automático apagado por defecto", async () => {
    await settle();
    ok("el interruptor está apagado", !(await auto.isChecked()));
    const before = await sent();
    await receive("¿Tienen disponibilidad en agosto?");
    await sleep(25_000);
    ok("en 25 s no se envía nada", (await sent()) === before && (await box.innerText()).trim() === "");
  });

  await caso("10. Aviso de riesgo", async () => {
    const dialog = panel.getByRole("alertdialog", { name: "Aviso de riesgo" });
    await auto.click();
    ok("abre el diálogo propio", await shows(dialog));
    await dialog.getByRole("button", { name: "Cancelar" }).click();
    ok("Cancelar lo deja apagado", (await until(async () => !(await dialog.isVisible()))) && !(await auto.isChecked()));
    await auto.click();
    await dialog.getByRole("button", { name: "Entiendo, activar" }).click();
    ok("«Entiendo, activar» lo enciende", await until(() => auto.isChecked()));
    ok("no hubo alert ni confirm", dialogs.length === 0, dialogs.join(" | "));
  });

  await caso("11. Automático encendido", async () => {
    await tab("Ajustes");
    await panel.locator('input[name="delayMin"]').fill("3");
    await panel.locator('input[name="delayMax"]').fill("3");
    await panel.getByRole("button", { name: "Guardar" }).click();
    ok("guarda la demora 3–3", await until(async () => (await status.textContent()) === "Ajustes guardados"));
    await tab("Atender");
    const before = await sent();
    ok("encender no contesta lo que ya estaba", before === 1, `sent=${before}`);
    await receive("¿Cuánto cuesta?");
    await until(async () => (await sent()) > before, 30_000);
    const after = await sent();
    ok("envía una respuesta en 30 s como máximo", after === before + 1, `antes=${before} después=${after}`);
    ok("aparece una burbuja saliente nueva", (await page.evaluate(() => document.querySelector("#messages").lastElementChild.dataset.fixtureDir)) === "out");
    await sleep(10_000);
    ok("10 s después no envió otra", (await sent()) === after, `sent=${await sent()}`);
  });

  await caso("12. Borrador", async () => {
    const before = await sent();
    await box.fill("borrador a medio escribir");
    await receive("¿Y para niños?");
    const warned = await shows(panel.getByText("Hay un borrador en la caja"), 30_000);
    ok("avisa que no pisa el borrador", warned, await panel.innerText());
    await sleep(3000);
    ok("no envía", (await sent()) === before, `sent=${await sent()}`);
    ok("el borrador queda intacto", (await box.innerText()).trim() === "borrador a medio escribir", await box.innerText());
  });

  await caso("13. Chat bloqueado", async () => {
    await openChat("Cliente bloqueado", [{ dir: "out", text: "Hola" }]);
    await titleShown("Cliente bloqueado");
    await settle();
    if (!(await auto.isChecked())) await auto.click();
    ok("automático encendido antes del bloqueo", await until(() => auto.isChecked()));
    const before = await sent();
    await page.evaluate(() => window.__wa.block());
    ok("el panel avisa que no se puede escribir", await shows(panel.getByText("En este chat no se puede escribir.")));
    await receive("¿Siguen ahí?");
    await sleep(12_000);
    ok("no hay ningún envío", (await sent()) === before, `sent=${await sent()}`);
  });

  await caso("14. Grupo", async () => {
    await openChat("Viaje de promoción", [
      { dir: "in", text: "Hola a todos", author: "Ana" },
      { dir: "in", text: "¿Cuándo salimos?", author: "Beto" },
    ]);
    ok("el panel dice que no atiende grupos", await shows(panel.getByText("Soci no atiende grupos")));
    ok("sin botón de sugerir ni interruptor", (await suggest.count()) === 0 && (await auto.count()) === 0);
    await openChat("Otro grupo", [{ dir: "in", text: "Solo escribo yo", author: "Ana" }]);
    await titleShown("Otro grupo");
    ok("con un solo autor a la vista también es grupo", await shows(panel.getByText("Soci no atiende grupos")));
  });

  await caso("15. Token inválido", async () => {
    const fake = token.slice(0, -6) + (token.endsWith("AAAAAA") ? "BBBBBB" : "AAAAAA");
    await sw.evaluate((value) => chrome.storage.local.set({ token: value }), fake);
    const text = await testConnection();
    ok("muestra «Token inválido o revocado»", text === "Token inválido o revocado", text);
    await sw.evaluate((value) => chrome.storage.local.set({ token: value }), token);
  });

  await caso("16. Servidor caído", async () => {
    await tab("Atender");
    await openChat("Sin servidor", [{ dir: "in", text: "Hola, ¿hay alguien?" }]);
    await titleShown("Sin servidor");
    let aborted = 0;
    await ctx.route(`${BASE}/api/waweb/**`, (route) => {
      aborted++;
      return route.abort();
    });
    try {
      await suggest.click();
      const shown = await shows(panel.getByText("No se pudo conectar con el servidor"), 30_000);
      ok("muestra «No se pudo conectar con el servidor»", shown, await panel.innerText());
      ok("la falla de red fue la simulada", aborted > 0, "ctx.route no vio el pedido del service worker");
      ok("no queda cargando", (await panel.locator(".soci-ext-loading").count()) === 0 && (await suggest.isEnabled()));
    } finally {
      await ctx.unroute(`${BASE}/api/waweb/**`);
    }
  });

  const files = () => page.evaluate(() => window.__sent.filter((s) => s.file).map((s) => s.file.name));
  const preview = page.locator("#preview");
  const staged = panel.locator("[data-soci-staged]");
  const itineraries = panel.getByRole("button", { name: "Itinerarios" });
  const pick = (title) => panel.locator(".soci-ext-pick", { hasText: title });
  const ASK = "Me pasa la lista de precios?";
  const sentSince = (n) => page.evaluate((from) => window.__sent.slice(from), n);

  await caso("30. El archivo del agente se envía como adjunto", async () => {
    for (const [title, description, name] of [
      ["Tarifario", "cuando pidan precios", "tarifario.pdf"],
      ["Itinerario Cañón 4 días", "programa del cañón", "canon.pdf"],
    ]) {
      const form = new FormData();
      form.set("file", new Blob([PDF], { type: "application/pdf" }), name);
      form.set("title", title);
      form.set("description", description);
      const res = await fetch(`${BASE}/api/catalog`, { method: "POST", headers: { cookie, origin: BASE }, body: form });
      if (!res.ok) throw new Error(`catálogo → ${res.status} ${await res.text()}`);
    }
    await openChat("Pide precios", [{ dir: "in", text: ASK }]);
    await titleShown("Pide precios");
    if (await auto.isChecked()) await auto.click();
    await suggest.click();
    const sendFile = panel.getByRole("button", { name: "Enviar archivo" });
    ok("la respuesta trae «Enviar archivo»", await shows(sendFile, 60_000), await panel.innerText());
    const before = await sent();
    const text = (await reply.inputValue()).trim();
    await box.fill("borrador mío");
    await sendFile.click();
    ok("con un borrador en la caja no adjunta", await shows(panel.getByText("Hay un borrador en la caja")) && (await sent()) === before);
    await box.fill("");
    await panel.getByRole("button", { name: "Usar y enviar" }).first().click();
    await until(async () => (await sent()) >= before + 2, 30_000);
    await sleep(1500);
    const out = await sentSince(before);
    ok("salen el texto y luego el PDF, una vez cada uno", out.length === 2 && out[0].text === text && !out[0].file && out[1].file?.name === "tarifario.pdf", JSON.stringify(out));
    ok("el PDF llega entero", out[1]?.file?.size === PDF.length && out[1].file.type === "application/pdf" && out[1].file.caption === "", JSON.stringify(out[1]));
    ok("queda marcado como enviado", (await sendFile.count()) === 0 && (await shows(panel.getByText("Enviado", { exact: true }))));

    await openChat("Solo archivo", [{ dir: "in", text: ASK }]);
    await titleShown("Solo archivo");
    await suggest.click();
    await shows(sendFile, 60_000);
    const middle = await sent();
    await sendFile.click();
    await until(async () => (await sent()) > middle, 30_000);
    await sleep(1500);
    const alone = await sentSince(middle);
    ok("«Enviar archivo» manda solo el archivo", alone.length === 1 && alone[0].file?.name === "tarifario.pdf", JSON.stringify(alone));
  });

  await caso("31. Itinerarios", async () => {
    await openChat("Quiere el cañón", [{ dir: "in", text: "Hola" }]);
    await titleShown("Quiere el cañón");
    const before = await sent();
    await itineraries.click();
    ok("lista el catálogo de la marca", await until(async () => (await panel.locator(".soci-ext-pick").count()) === 2), await panel.innerText());
    await panel.getByLabel("Buscar itinerario").fill("canon");
    ok("la búsqueda filtra sin tildes", !(await pick("Tarifario").isVisible()) && (await pick("Cañón").isVisible()));
    await pick("Cañón").click();
    ok("abre la vista previa y pide confirmar", (await shows(staged, 20_000)) && (await preview.innerText()).includes("canon.pdf"));
    await sleep(1500);
    ok("elegir no envía nada", (await sent()) === before);
    await staged.getByRole("button", { name: "Cancelar" }).click();
    ok("Cancelar descarta la vista previa sin enviar", (await until(async () => (await preview.count()) === 0 && (await staged.count()) === 0)) && (await sent()) === before);

    await pick("Cañón").click();
    await shows(staged, 20_000);
    await page.evaluate(() => document.querySelector("#preview").remove());
    ok("si se cierra desde WhatsApp, el panel lo nota", await until(async () => (await staged.count()) === 0, 5000));

    await pick("Cañón").click();
    await shows(staged, 20_000);
    await staged.getByRole("button", { name: "Enviar" }).click();
    await until(async () => (await sent()) > before, 20_000);
    await sleep(1500);
    const out = await sentSince(before);
    ok("Enviar manda el PDF elegido, una vez", out.length === 1 && out[0].file?.name === "canon.pdf" && out[0].file.size === PDF.length, JSON.stringify(out));
  });

  await caso("32. El automático envía el archivo", async () => {
    await openChat("Automático con archivo", [{ dir: "in", text: "Hola" }]);
    await titleShown("Automático con archivo");
    await settle();
    if (!(await auto.isChecked())) await auto.click();
    await until(() => auto.isChecked());
    const before = await sent();
    const filesBefore = (await files()).length;
    await receive(ASK);
    await until(async () => (await files()).length > filesBefore, 45_000);
    await sleep(8000);
    const out = await sentSince(before);
    ok("manda el texto y al final el PDF, sin repetir", out.length >= 2 && out.filter((s) => s.file).length === 1 && out.at(-1).file?.name === "tarifario.pdf", JSON.stringify(out));
    await auto.click();
    await until(async () => !(await auto.isChecked()));
  });

  await campaignCases({ ctx, sw, page, panel, sql, organizationId, adminCookie });

  await caso("33. Conocimiento", async () => {
    await tab("Conocimiento");
    const cards = panel.locator("[data-soci-knowledge]");
    const message = panel.locator("[data-soci-knowledge-status]");
    const card = (text) => cards.filter({ hasText: text }).first();
    ok("lista el catálogo de la marca", await shows(card("Tarifario")), await panel.innerText());

    await panel.getByRole("button", { name: "Agregar sitio web" }).click();
    ok("sin dirección lo pide", await until(async () => (await message.textContent()) === "Escribe la dirección del sitio"));
    await panel.locator('input[name="knowledgeUrl"]').fill("ftp://archivos.example.com/x");
    await panel.getByRole("button", { name: "Agregar sitio web" }).click();
    ok("muestra el motivo de Soci al rechazar", await until(async () => /web|http|direcci/i.test((await message.textContent()) ?? "") && (await message.getAttribute("class")).includes("error")), await message.textContent());

    await panel.locator('input[name="knowledgeUrl"]').fill(`${BASE}/api/dev/site-mock`);
    await panel.getByRole("button", { name: "Agregar sitio web" }).click();
    const listo = card("/api/dev/site-mock").filter({ hasText: "Listo" });
    ok("agrega el sitio y lo ve indexado", await shows(listo, 30_000), await panel.innerText());

    await panel.locator('input[name="catalogFile"]').setInputFiles({ name: "Selva 3 días.pdf", mimeType: "application/pdf", buffer: PDF });
    await panel.getByRole("button", { name: "Subir PDF o imagen" }).click();
    ok("sube el archivo y aparece en la lista", await shows(card("Selva 3 días"), 30_000), await panel.innerText());
    const items = (await api("/api/catalog")).json?.items ?? [];
    ok("llega entero a Soci", items.some((i) => i.title === "Selva 3 días" && i.fileSize === PDF.length), JSON.stringify(items.map((i) => [i.title, i.fileSize])));
    const link = panel.getByRole("link", { name: "Abrir en Soci" });
    ok("«Abrir en Soci» apunta al agente", (await link.getAttribute("href")) === `${BASE}/agent`, await link.getAttribute("href"));

    await tab("Atender");
    const picks = panel.locator(".soci-ext-pick", { hasText: "Selva 3 días" });
    await itineraries.click();
    if (!(await until(() => picks.isVisible(), 2000))) await itineraries.click();
    ok("Itinerarios ya lo ofrece", await shows(picks));
  });

  await caso("7. No sale a Meta", async () => {
    ok("el outbox del wa-mock no cambió", (await outbox()) === outboxBefore);
    ok("no hubo diálogos nativos en toda la prueba", dialogs.length === 0, dialogs.join(" | "));
  });
}

/**
 * Canal de Soci (028): puente con `window.require` falso y rutas de Soci
 * simuladas. No toca el servidor ni la base.
 */
async function canalCases(ctx, sw) {
  const LID = "111222333444555@lid";
  const stub = { channel: true, inbox: [], claims: 0, queue: [], reports: [], files: 0, me: 0 };
  const json = (route, body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  await ctx.route(`${BASE}/api/waweb/**`, async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/waweb/me") {
      stub.me++;
      return json(route, { brand: { id: "brd_canal", name: "Marca canal" }, organization: { name: "Empresa canal" }, channel: stub.channel });
    }
    if (path === "/api/waweb/inbox" && request.method() === "POST") {
      const { messages } = request.postDataJSON();
      stub.inbox.push(...messages);
      return json(route, { accepted: messages.length, duplicated: 0, skipped: 0 });
    }
    if (path === "/api/waweb/outbox/claim" && request.method() === "POST") {
      stub.claims++;
      const items = [];
      for (const entry of stub.queue) {
        if (entry.left > 0) {
          entry.left--;
          items.push(entry.item);
        }
      }
      return json(route, { leaseMs: 120_000, items });
    }
    const file = /^\/api\/waweb\/outbox\/([a-z0-9_]+)\/file$/.exec(path);
    if (file) {
      stub.files++;
      return route.fulfill({ status: 200, contentType: "image/png", headers: { "content-disposition": "attachment; filename*=UTF-8''foto.png" }, body: PNG });
    }
    const report = /^\/api\/waweb\/outbox\/([a-z0-9_]+)$/.exec(path);
    if (report && request.method() === "POST") {
      stub.reports.push({ id: report[1], body: request.postDataJSON() });
      return json(route, { ok: true });
    }
    return json(route, { error: { code: "not_found" } }, 404);
  });

  const saved = await sw.evaluate(() => chrome.storage.local.get(["delayMin", "delayMax"]));
  await sw.evaluate(() => chrome.storage.local.set({ delayMin: 0, delayMax: 0 }));
  const opened = [];
  const openPage = async (query = "") => {
    const page = await ctx.newPage();
    opened.push(page);
    await page.goto(`${FIXTURE_URL}interno${query}`);
    const panel = page.locator("aside.soci-ext-panel");
    const launcher = page.locator('.soci-ext-launch[data-soci-ext="1"]').first();
    await until(() => launcher.isVisible());
    await launcher.click();
    await until(() => panel.isVisible());
    return { page, panel };
  };
  const incoming = (page, options) => page.evaluate((o) => window.__fake.incoming(o), options);
  const inboxHas = (waId, timeout = 15_000) => until(() => stub.inbox.find((m) => m.waId === waId), timeout);
  const fakeSent = (page) => page.evaluate(() => window.__fake.sent.slice());
  const reportOf = (id, timeout = 30_000) => until(() => stub.reports.find((r) => r.id === id), timeout);

  try {
    const { page, panel } = await openPage();
    const line = panel.locator("[data-soci-channel]");

    await caso("40. Canal: el puente arranca y el panel lo dice", async () => {
      ok("pregunta a Soci si es canal", await until(() => stub.me > 0));
      ok("«Canal de Soci activo · 0 enviados»", await until(async () => (await line.getAttribute("data-soci-channel").catch(() => null)) === "on" && (await line.innerText()).includes("Canal de Soci activo · 0 enviados")), await panel.innerText());
      await page.evaluate(() => window.__wa.openChat("Cliente Canal", [{ dir: "in", text: "Hola" }]));
      await until(() => panel.locator("h2.soci-ext-chat", { hasText: "Cliente Canal" }).isVisible());
      ok("en vez del interruptor, «El automático se maneja en Soci»",
        (await panel.getByText("El automático se maneja en Soci").isVisible()) && (await panel.getByRole("switch", { name: "Automático en este chat" }).count()) === 0,
        await panel.innerText());
    });

    await caso("41. Canal: un mensaje entrante llega a Soci", async () => {
      const waId = await incoming(page, { chatId: LID, body: "hola canal", notifyName: "Cliente Canal" });
      const got = await inboxHas(waId);
      ok("Soci recibe el mensaje", Boolean(got), JSON.stringify(stub.inbox));
      ok("con la forma exacta del contrato", got && JSON.stringify(Object.keys(got).sort()) === JSON.stringify(["at", "chatId", "fromMe", "name", "phone", "text", "type", "waId"]), JSON.stringify(got));
      ok("chat @lid, teléfono desde el contacto, entrante y de texto",
        got?.chatId === LID && got.phone === "+51999000111" && got.name === "Cliente Canal" && got.fromMe === false && got.type === "text" && got.text === "hola canal" && Number.isInteger(got.at) && waId.startsWith("false_"),
        JSON.stringify(got));
      const classic = await incoming(page, { chatId: "51999000222@c.us", body: "hola desde c.us" });
      const second = await inboxHas(classic);
      ok("en @c.us el teléfono sale del id", second?.phone === "+51999000222", JSON.stringify(second));
    });

    await caso("42. Canal: lo escrito desde el teléfono va con fromMe", async () => {
      const waId = await incoming(page, { chatId: LID, fromMe: true, body: "te escribo desde el celular" });
      const got = await inboxHas(waId);
      ok("llega con fromMe:true", got?.fromMe === true && got.text === "te escribo desde el celular", JSON.stringify(got));
    });

    await caso("43. Canal: grupos, estados, avisos e historial no se mandan", async () => {
      const ignored = [
        await incoming(page, { chatId: "123456789-987654@g.us", body: "hola grupo" }),
        await incoming(page, { chatId: "status@broadcast", type: "image", caption: "mi estado" }),
        await incoming(page, { chatId: "120363000000000000@newsletter", body: "boletín" }),
        await incoming(page, { chatId: LID, type: "e2e_notification", body: "" }),
        await incoming(page, { chatId: LID, type: "call_log", body: "" }),
        await incoming(page, { chatId: LID, body: "mensaje viejo", isNewMsg: false }),
        await incoming(page, { chatId: LID, body: "de hace una semana", t: Math.floor(Date.now() / 1000) - 7 * 86400 }),
        await incoming(page, { chatId: "999888777666@lid", body: "nota para mí" }),
      ];
      const image = await incoming(page, { chatId: LID, type: "image", body: "/9j/miniatura-base64", caption: "mira esta foto" });
      const sentinel = await incoming(page, { chatId: LID, body: "centinela 43" });
      await inboxHas(sentinel);
      const leaked = stub.inbox.filter((m) => ignored.includes(m.waId));
      ok("ninguno de los ignorados llegó", leaked.length === 0, JSON.stringify(leaked));
      const img = stub.inbox.find((m) => m.waId === image);
      ok("una imagen va como image con su pie, sin la miniatura", img?.type === "image" && img.text === "mira esta foto", JSON.stringify(img));
    });

    await caso("44. Canal: la cola se envía una vez y se reporta", async () => {
      const item = { id: "wob_texto1", chatId: LID, phone: null, type: "text", text: "Respuesta desde Soci", file: null };
      // Se ofrece en dos pedidos seguidos (como si el arriendo venciera): debe salir una vez.
      stub.queue.push({ item, left: 2 });
      const report = await reportOf("wob_texto1");
      const sent = (await fakeSent(page)).filter((s) => s.text === "Respuesta desde Soci");
      ok("se envió por los módulos internos", sent.length === 1 && sent[0].chatId === LID, JSON.stringify(sent));
      ok("reporta sent con el waId de WhatsApp", report?.body?.status === "sent" && report.body.waId === sent[0]?.waId && report.body.waId.startsWith("true_"), JSON.stringify(report));
      const claimsAt = stub.claims;
      await until(() => stub.claims >= claimsAt + 2, 20_000);
      const again = (await fakeSent(page)).filter((s) => s.text === "Respuesta desde Soci");
      ok("ofrecido de nuevo, no se reenvía", again.length === 1, JSON.stringify(again));
      const sentinel = await incoming(page, { chatId: LID, body: "centinela 44" });
      await inboxHas(sentinel);
      ok("lo que envió la extensión no vuelve a Soci como fromMe", !stub.inbox.some((m) => m.waId === sent[0]?.waId), JSON.stringify(stub.inbox.filter((m) => m.fromMe)));
      ok("el panel cuenta «1 enviados»", await until(async () => (await line.innerText()).includes("1 enviados")), await line.innerText());
    });

    await caso("45. Canal: sin chatId, el chat se arma desde el teléfono", async () => {
      stub.queue.push({ item: { id: "wob_telefono", chatId: null, phone: "+51999000333", type: "text", text: "Hola, te escribe Soci", file: null }, left: 1 });
      stub.queue.push({ item: { id: "wob_lidtel", chatId: null, phone: "+51999000111", type: "text", text: "Al chat @lid por teléfono", file: null }, left: 1 });
      const first = await reportOf("wob_telefono");
      const second = await reportOf("wob_lidtel");
      const sent = await fakeSent(page);
      ok("número nuevo: crea el chat y envía", first?.body?.status === "sent" && sent.some((s) => s.chatId === "51999000333@c.us" && s.text === "Hola, te escribe Soci"), JSON.stringify([first, sent]));
      ok("número conocido: usa su chat @lid", second?.body?.status === "sent" && sent.some((s) => s.chatId === LID && s.text === "Al chat @lid por teléfono"), JSON.stringify([second, sent]));
    });

    await caso("46. Canal: un archivo se baja y se reporta sin soporte", async () => {
      const filesBefore = stub.files;
      stub.queue.push({ item: { id: "wob_archivo", chatId: LID, phone: null, type: "file", text: "el pie", file: { id: "wob_archivo", fileName: "foto.png", mimeType: "image/png" } }, left: 1 });
      const report = await reportOf("wob_archivo");
      ok("baja el archivo de Soci", stub.files > filesBefore);
      ok("reporta failed con el motivo", report?.body?.status === "failed" && /archivos/.test(report.body.reason), JSON.stringify(report));
      ok("no salió nada", !(await fakeSent(page)).some((s) => s.text === "el pie"));
    });

    await caso("47. Canal: un pedido falso desde la página no se acepta como mensaje", async () => {
      const before = stub.inbox.length;
      await page.evaluate(() => {
        window.postMessage({ source: "soci-bridge", type: "msg", payload: { waId: "x", chatId: "1@c.us", phone: null, name: null, fromMe: false, type: "text", text: "hola", at: 1, extra: 1 } }, "*");
        window.postMessage({ source: "soci-bridge", type: "msg", payload: { waId: "y", chatId: "1@g.us", phone: null, name: null, fromMe: false, type: "text", text: "hola", at: 1 } }, "*");
      });
      const sentinel = await incoming(page, { chatId: LID, body: "centinela 47" });
      await inboxHas(sentinel);
      ok("formas que no son del contrato se ignoran", !stub.inbox.slice(before).some((m) => ["x", "y"].includes(m.waId)));
      const long = await incoming(page, { chatId: LID, body: "a".repeat(5000) });
      ok("el texto se corta a 4000", (await inboxHas(long))?.text?.length === 4000);
    });
    await page.close();

    await caso("48. Canal: si faltan módulos, «Modo pantalla»", async () => {
      const claims = stub.claims;
      const screen = await openPage("?sin=WAWebSendTextMsgChatAction");
      const shown = await until(async () => (await screen.panel.locator('[data-soci-channel="screen"]').count()) > 0, 30_000);
      ok("el panel muestra «Modo pantalla: WhatsApp cambió, solo el chat abierto»", shown && (await screen.panel.innerText()).includes("Modo pantalla: WhatsApp cambió, solo el chat abierto"), await screen.panel.innerText());
      await screen.page.evaluate(() => window.__wa.openChat("Cliente Canal", [{ dir: "in", text: "Hola" }]));
      ok("vuelve el interruptor del modo pantalla", await until(() => screen.panel.getByRole("switch", { name: "Automático en este chat" }).isVisible()));
      ok("no pide la cola", stub.claims === claims, `${claims} → ${stub.claims}`);
      await screen.page.close();
    });

    await caso("49. Canal apagado: no se usa inbox ni cola", async () => {
      stub.channel = false;
      const before = { inbox: stub.inbox.length, claims: stub.claims };
      const off = await openPage();
      await sleep(1500);
      await incoming(off.page, { chatId: LID, body: "sin canal" });
      await sleep(7000);
      ok("no manda a inbox ni pide la cola", stub.inbox.length === before.inbox && stub.claims === before.claims, JSON.stringify([before, stub.inbox.length, stub.claims]));
      ok("sin línea del canal", (await off.panel.locator("[data-soci-channel]").count()) === 0);
      await off.page.close();
    });
  } finally {
    for (const p of opened) await p.close().catch(() => {});
    await sw.evaluate((values) => chrome.storage.local.set(values), { delayMin: saved.delayMin ?? 8, delayMax: saved.delayMax ?? 20 });
    await ctx.unroute(`${BASE}/api/waweb/**`);
  }
}

async function main() {
  const extDir = await mkdtemp(join(tmpdir(), "soci-ext-"));
  const profile = await mkdtemp(join(tmpdir(), "soci-ext-perfil-"));
  let server;
  let ctx;
  // `ONLY=canal`: solo los casos del canal, sin servidor ni base.
  const sql = ONLY === "canal" ? null : postgres(process.env.DATABASE_URL, { max: 1, onnotice: () => {} });
  try {
    const setup = sql ? await prepare() : null;
    server = await serveFixture(
      await readFile(root("tests/extension/wa-fixture.html")),
      await readFile(root("tests/extension/wa-internal-fixture.html"), "utf8")
    );
    await copyExtension(extDir);
    let loaded;
    try {
      loaded = await launch(extDir, profile, ["--headless=new"]);
    } catch (error) {
      console.log(`Sin headless (${String(error.message).split("\n")[0]}): se abre una ventana`);
      loaded = await launch(extDir, profile, []);
    }
    ctx = loaded.ctx;
    if (sql) {
      const [mine] = await sql`select id from organization where id = ${setup.organizationId}`;
      if (!mine) throw new Error("DATABASE_URL no es la base del servidor: las pruebas de campañas la necesitan");
      await run(ctx, loaded.sw, setup, sql);
    } else {
      await loaded.sw.evaluate((values) => chrome.storage.local.set(values), { server: BASE, token: "soci_wwt_prueba_canal" });
    }
    await canalCases(ctx, loaded.sw);
  } catch (error) {
    ok("la prueba corrió completa", false, String(error?.stack ?? error));
  } finally {
    await ctx?.close().catch(() => {});
    await sql?.end();
    server?.closeAllConnections();
    server?.close();
    await rm(extDir, { recursive: true, force: true });
    await rm(profile, { recursive: true, force: true });
  }
  console.log(`\n===== ${checks - failures}/${checks} checks OK, ${failures} fallos =====`);
  process.exit(failures > 0 ? 1 : 0);
}

main();
