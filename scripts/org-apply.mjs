/**
 * Crea (o actualiza) una empresa a partir de una plantilla JSON: marca, agente,
 * conocimiento, agenda, variantes de respuesta y catálogo. Es la versión por
 * línea de comandos del "Perfil de negocio" (specs/018): mientras no exista el
 * asistente /onboarding, una empresa nueva se da de alta así.
 *
 * Uso:
 *   node scripts/org-apply.mjs --config docs/plantillas/contabilidad.json \
 *     --base http://localhost:3100 --admin-email tu@correo --admin-password ••• \
 *     --owner-password ••• [--wa-mock-pn PN-DEMO] [--reset-kb]
 *     [--site-url https://negocio.com] [--reset-knowledge]
 *     [--owner-email dueña@correo]   (obligatorio si la plantilla dice PENDIENTE)
 *
 * Idempotente: si la empresa ya existe la actualiza; las fichas, variantes y
 * páginas que ya están no se duplican. --reset-kb borra las fichas antes de
 * cargar; --reset-knowledge borra los documentos y el sitio antes de leerlos.
 *
 * `branding.logo` es la ruta a un icono (PNG, SVG, ICO, JPEG o WebP ≤256 KB).
 * `knowledge` son los documentos largos (specs/019): `{url, crawl, importFaqs}`
 * para un sitio web —`{SITE_URL}` se reemplaza por --site-url— o
 * `{title, text}` / `{title, file}` para un texto.
 * Los campos que empiezan con "PENDIENTE" no se cargan: son huecos por llenar.
 *
 * 023 — `brands: [{ name, slug, color, logo, address, timezone, businessHours,
 * profile, kb, knowledge, calendar, variants, catalog, waMockPn }]` crea las
 * marcas de la empresa (ver docs/marcas.md). La que lleva `default: true` (o la
 * primera) es la marca por defecto, y a ella van además los bloques de primer
 * nivel. Las demás se reconocen por `slug`: repetir no duplica. `shared.kb` y
 * `shared.knowledge` valen para todas las marcas; fichas y documentos aceptan
 * `audience` (ventas | operaciones | ambos). `houseRecognition` es el ajuste de
 * cliente de la casa y `stages` renombra etapas del embudo ({actual: nuevo}).
 */
import { readFileSync } from "node:fs";
import path from "node:path";

const args = Object.fromEntries(
  process.argv.slice(2).flatMap((a, i, all) => (a.startsWith("--") ? [[a.slice(2), all[i + 1]?.startsWith("--") || all[i + 1] === undefined ? "true" : all[i + 1]]] : []))
);
const need = (k) => args[k] ?? (console.error(`Falta --${k}`), process.exit(1));
const BASE = need("base");
const cfg = JSON.parse(readFileSync(need("config"), "utf8"));
const pending = (v) => typeof v === "string" && v.trim().toUpperCase().startsWith("PENDIENTE");

async function login(email, password) {
  const res = await fetch(`${BASE}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: BASE },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) throw new Error(`login ${email}: ${res.status}`);
  return (res.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
}
const call = (cookie) => async (p, method = "GET", body) => {
  const res = await fetch(`${BASE}${p}`, {
    method,
    headers: { origin: BASE, cookie, ...(body && !(body instanceof FormData) ? { "content-type": "application/json" } : {}) },
    body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.json().catch(() => null) };
};

const admin = call(await login(need("admin-email"), need("admin-password")));
const ownerPassword = need("owner-password");
const ownerEmail = args["owner-email"] ?? (pending(cfg.org.ownerEmail) ? need("owner-email") : cfg.org.ownerEmail);
const created = await admin("/api/platform/organizations", "POST", {
  name: cfg.org.name,
  slug: cfg.org.slug,
  currency: cfg.org.currency ?? "PEN",
  ownerEmail,
  ownerPassword,
  ownerName: cfg.org.ownerName ?? cfg.org.name,
});
console.log(`empresa: ${created.status === 201 ? "creada" : created.json?.error?.code ?? created.status}`);
const ownerCookie = await login(ownerEmail, ownerPassword);
const api = call(ownerCookie);

const filled = (obj) => Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined && !pending(v)));

const b = cfg.branding ?? {};
console.log("identidad:", (await api("/api/settings/branding", "PUT", { name: (b.name ?? cfg.org.name).slice(0, 30), accent: b.accent ?? "#0d5bff", currency: cfg.org.currency ?? "PEN" })).status);
if (b.logo && !pending(b.logo)) {
  // El icono va crudo: el servidor reconoce el formato por los bytes.
  const res = await fetch(`${BASE}/api/settings/branding/favicon`, {
    method: "PUT",
    headers: { origin: BASE, cookie: ownerCookie, "content-type": "application/octet-stream" },
    body: readFileSync(b.logo),
  });
  console.log("logo:", res.status, res.ok ? "" : (await res.json().catch(() => null))?.error?.message ?? "");
}

// 023 — Las marcas primero: todo lo demás se carga indicando a cuál va.
const listBrands = async () => (await api("/api/brands")).json?.brands ?? [];
const defaultBrand = (await listBrands()).find((x) => x.isDefault);
if (!defaultBrand) throw new Error("no se pudo leer la marca por defecto de la empresa");
const declared = cfg.brands ?? [];
const main = declared.find((x) => x.default) ?? declared[0];
const brandFields = (m) =>
  filled({ name: m.name, slug: m.slug, color: m.color, logo: m.logo, address: m.address, timezone: m.timezone, businessHours: m.businessHours });
// Lo de primer nivel es de la marca por defecto.
const topLevel = filled({ profile: cfg.profile, kb: cfg.kb, knowledge: cfg.knowledge, calendar: cfg.calendar, variants: cfg.variants, catalog: cfg.catalog });
const targets = [{ id: defaultBrand.id, label: main?.name ?? "", cfg: { ...topLevel, ...main, waMockPn: args["wa-mock-pn"] ?? main?.waMockPn } }];

if (main) {
  const r = await api(`/api/brands/${defaultBrand.id}`, "PATCH", brandFields(main));
  console.log(`marca «${main.name}» (por defecto): ${r.status} ${r.json?.error?.message ?? ""}`);
}

// El agente de la marca por defecto va antes de crear las demás: cada marca
// nueva nace con una copia de ese perfil y luego recibe el suyo.
async function applyProfile(t) {
  if (!t.cfg.profile) return;
  const profile = filled(t.cfg.profile);
  if (Array.isArray(profile.greeting)) profile.greeting = profile.greeting.join("\n");
  console.log("agente:", (await api(`/api/agent/profile?brandId=${t.id}`, "PUT", profile)).status);
}
await applyProfile(targets[0]);

for (const m of declared) {
  if (m === main) continue;
  if (!m.slug) throw new Error(`la marca «${m.name}» necesita slug`);
  const have = (await listBrands()).find((x) => x.slug === m.slug);
  const r = have
    ? await api(`/api/brands/${have.id}`, "PATCH", brandFields(m))
    : await api("/api/brands", "POST", brandFields(m));
  const id = r.json?.brand?.id;
  if (!id) throw new Error(`marca «${m.name}»: ${r.status} ${r.json?.error?.message ?? ""}`);
  console.log(`marca «${m.name}»: ${have ? "actualizada" : "creada"}`);
  const t = { id, label: m.name, cfg: m };
  targets.push(t);
  await applyProfile(t);
}

if (cfg.houseRecognition) {
  console.log("cliente de la casa:", (await api("/api/brands", "PATCH", { houseRecognition: cfg.houseRecognition })).status);
}
if (cfg.stages) {
  for (const st of (await api("/api/pipeline/stages")).json?.stages ?? []) {
    const name = cfg.stages[st.name];
    if (name) console.log(`etapa «${st.name}» → «${name}»:`, (await api(`/api/pipeline/stages/${st.id}`, "PATCH", { name })).status);
  }
}

// Lo compartido se carga antes que lo propio de cada marca.
const contents = [
  ...(cfg.shared ? [{ id: "shared", label: "compartido", cfg: cfg.shared }] : []),
  ...targets,
];

// Los borrados van todos antes de cargar: la vista de una marca incluye lo
// compartido, y borrar a mitad de la carga se llevaría lo recién subido.
for (const t of contents) {
  if (args["reset-kb"]) {
    for (const e of (await api(`/api/kb?brandId=${t.id}`)).json?.entries ?? []) await api(`/api/kb/${e.id}`, "DELETE");
  }
  if (args["reset-knowledge"]) {
    for (const src of (await api(`/api/knowledge/sources?brandId=${t.id}`)).json?.sources ?? []) await api(`/api/knowledge/sources/${src.id}`, "DELETE");
  }
}

async function applyContent(t) {
  const c = t.cfg;
  const q = `?brandId=${t.id}`;
  if (declared.length) console.log(`\n— ${t.label}`);
  const entries = async () => (await api(`/api/kb${q}`)).json?.entries ?? [];
  const sourceList = async () => (await api(`/api/knowledge/sources${q}`)).json?.sources ?? [];

  const have = new Set((await entries()).map((e) => (e.question ?? e.content ?? "").trim()));
  let kbAdded = 0, kbPending = 0;
  for (const e of c.kb ?? []) {
    if (pending(e.answer) || pending(e.content)) { kbPending++; continue; }
    const key = (e.question ?? e.content).trim();
    if (have.has(key)) continue;
    const body = e.content ? { kind: "block", content: e.content } : { kind: "qa", question: e.question, answer: e.answer };
    if ((await api(`/api/kb${q}`, "POST", { ...body, audience: e.audience })).status === 201) kbAdded++;
  }
  console.log(`fichas: +${kbAdded} (pendientes de datos: ${kbPending})`);

  // 019 — Documentos y sitio web. Va después de las fichas de la plantilla: si
  // el sitio publica una pregunta frecuente que la plantilla ya trae, gana la
  // de la plantilla (está revisada a mano).
  const fichasAntes = (await entries()).length;
  const titles = new Set((await sourceList()).filter((src) => src.kind === "text").map((src) => src.title));
  let knowledgeSent = 0;
  for (const k of c.knowledge ?? []) {
    let body;
    if (k.url) {
      const url = k.url.replace("{SITE_URL}", args["site-url"] ?? "{SITE_URL}");
      if (url.includes("{SITE_URL}")) {
        console.log("sitio web: sin --site-url, no se lee (la plantilla lo espera)");
        continue;
      }
      body = { kind: "url", url, crawl: Boolean(k.crawl), importFaqs: Boolean(k.importFaqs) };
    } else {
      const text = k.file ? readFileSync(k.file, "utf8") : k.text;
      if (!text || pending(text)) continue;
      body = { kind: "text", title: k.title ?? path.basename(k.file ?? "Documento"), text };
      if (titles.has(body.title)) continue;
    }
    const r = await api("/api/knowledge/sources", "POST", {
      ...body,
      audience: k.audience,
      ...(t.id === "shared" ? { shared: true } : { brandId: t.id }),
    });
    if (r.status === 201 || r.status === 202) knowledgeSent++;
    else console.log(`conocimiento «${body.url ?? body.title}»: ${r.status} ${r.json?.error?.message ?? ""}`);
  }
  if (knowledgeSent) {
    // Leer un sitio tarda: se espera a que termine para reportar el resultado.
    let sources = [];
    for (let i = 0; i < 150; i++) {
      sources = await sourceList();
      if (!sources.some((src) => src.status === "pending" || src.status === "indexing")) break;
      await new Promise((r) => setTimeout(r, 1000));
    }
    const ready = sources.filter((src) => src.status === "ready");
    const failed = sources.filter((src) => src.status !== "ready");
    const fichasDespues = (await entries()).length;
    console.log(`conocimiento: ${ready.length} documentos listos, ${ready.reduce((a, src) => a + src.chunkCount, 0)} fragmentos; +${fichasDespues - fichasAntes} fichas de preguntas frecuentes del sitio`);
    for (const src of failed) console.log(`  ✗ ${src.url ?? src.title}: ${src.error ?? src.status}`);
  }

  if (c.calendar) {
    console.log("agenda:", (await api(`/api/calendar/settings${q}`, "PUT", filled(c.calendar))).status);
  }

  const variants = Object.entries(c.variants ?? {}).flatMap(([key, texts]) => texts.map((text) => ({ key, text })));
  if (variants.length) console.log("variantes:", JSON.stringify((await api(`/api/reply-variants/import${q}`, "POST", { source: "owner", variants })).json));

  const existing = new Set(((await api(`/api/catalog${q}`)).json?.items ?? []).map((i) => i.title));
  for (const it of c.catalog ?? []) {
    if (existing.has(it.title) || pending(it.file)) continue;
    const data = readFileSync(it.file);
    const ext = path.extname(it.file).toLowerCase();
    const type = ext === ".pdf" ? "application/pdf" : ext === ".png" ? "image/png" : ext === ".webp" ? "image/webp" : "image/jpeg";
    const form = new FormData();
    form.set("file", new Blob([data], { type }), path.basename(it.file));
    form.set("title", it.title);
    if (it.description) form.set("description", it.description);
    if (it.price) form.set("price", it.price);
    console.log(`archivo «${it.title}»:`, (await api(`/api/catalog${q}`, "POST", form)).status);
  }
}
for (const t of contents) await applyContent(t);

// Solo para probar en local con wa-mock: un número de mentira por marca. Una
// marca que ya tiene otro número conectado no se toca.
const connections = (await api("/api/settings/whatsapp")).json?.connections ?? [];
for (const t of targets) {
  const pn = t.cfg.waMockPn;
  if (!pn || pending(pn)) continue;
  const current = connections.find((c) => c.brandId === t.id)?.connection?.phoneNumberId;
  if (current && current !== pn && !args["wa-mock-pn"]) {
    console.log(`whatsapp (mock) ${pn}: la marca ya tiene otro número, no se cambia`);
    continue;
  }
  const r = await api("/api/settings/whatsapp", "PUT", { wabaId: `WABA-${pn}`, phoneNumberId: pn, token: "token-de-prueba-local", brandId: t.id });
  console.log(`whatsapp (mock) ${pn}:`, r.status, r.json?.displayPhoneNumber ?? r.json?.error?.message ?? "");
}
console.log(`\nListo. Entra a ${BASE}/login con ${ownerEmail}`);
