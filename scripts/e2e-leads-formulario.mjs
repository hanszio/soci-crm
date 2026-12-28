/**
 * Self-test E2E de comportamiento — Leads de formulario (spec 027, fase 1).
 * Guion: tests/e2e/us-leads-formulario.md
 *
 * Conduce la app REAL por HTTP contra los mocks: CSV de Meta (UTF-16 LE con
 * tabuladores, cabeceras en portugués, `p:` en los teléfonos) → contactos,
 * etiquetas y leads → barrido de envío → outbox del wa-mock y del email-mock.
 *
 * Dos fases, porque la bandera `EMAIL` se lee al arrancar el servidor:
 *
 *   node --env-file=.env scripts/e2e-leads-formulario.mjs
 *     → servidor con WA_MOCK_ENABLED=true, EMAIL=on, EMAIL_MOCK=on.
 *       Camino feliz (tabla del punto 2 del spec), reimportación, baja de
 *       correo de un clic, re-chequeo "ya escribió" y SMTP caído + reintento.
 *
 *   node --env-file=.env scripts/e2e-leads-formulario.mjs --email-off
 *     → MISMO servidor reiniciado con EMAIL apagado (misma base). Ajustes de
 *       correo da 404 y la importación solo hace WhatsApp.
 *
 * El barrido se fuerza con `POST /api/dev/lead-import-sweep` (sin ventana
 * horaria ni pausa), así que el resultado no depende de la hora.
 */
const BASE = process.env.APP_BASE_URL ?? "http://localhost:3000";
const EMAIL_OFF = process.argv.includes("--email-off");
const PN = "PN-LEADS-1";
const WABA = "WABA-LEADS";
const TEMPLATE = "lead_formulario_bienvenida";
const AGENT = "Maria";
const S = Date.now().toString().slice(-6);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let cookie = "";
let failures = 0;
let checks = 0;
const ok = (name, cond, extra = "") => {
  checks++;
  if (cond) console.log(`  ✓ ${name}`);
  else {
    failures++;
    console.log(`  ✗ ${name}${extra ? ` — ${extra}` : ""}`);
  }
};

async function api(path, opts = {}) {
  const isForm = opts.body instanceof FormData;
  const res = await fetch(`${BASE}${path}`, {
    ...opts,
    headers: {
      ...(isForm ? {} : { "content-type": "application/json" }),
      origin: BASE,
      ...(cookie ? { cookie } : {}),
      ...(opts.headers ?? {}),
    },
  });
  const set = res.headers.getSetCookie?.() ?? [];
  if (set.length) cookie = set.map((c) => c.split(";")[0]).join("; ");
  let json = null;
  try {
    json = await res.clone().json();
  } catch {}
  return { res, json };
}

/* ---------------- CSV de Meta (sintético) ---------------- */

const HEADERS = [
  "id", "created_time", "ad_id", "ad_name", "adset_id", "adset_name", "campaign_id", "campaign_name",
  "form_id", "form_name", "is_organic", "platform", "quantos_dias_você_pretende_viajar?", "email",
  "nome_completo", "phone", "país", "lead_status",
];

/** Una fila: `{ id, name, email, phone, days?, country? }` (phone ya con `p:` o vacío). */
function csvLine(r) {
  return [
    `l:${r.id}`, "2026-12-17T10:00:00-05:00", "ag:120200000000000001", "Anuncio Teste",
    "as:120200000000000002", "Conjunto Teste", "c:120200000000000003", "Campanha Teste Peru",
    "f:900000000000777", "Formulario Portugues", "false", "ig", r.days ?? "-_de_4_a_7_dias",
    r.email ?? "", r.name, r.phone ?? "", r.country ?? "BR", "CREATED",
  ].join("\t");
}

/** UTF-16 LE con BOM, separado por tabuladores, como lo exporta Meta. */
function metaCsv(rows) {
  const text = [HEADERS.join("\t"), ...rows.map(csvLine)].join("\r\n") + "\r\n";
  const body = Buffer.from(text, "utf16le");
  return new Uint8Array(Buffer.concat([Buffer.from([0xff, 0xfe]), body]));
}

function form(bytes, options, fileName = "leads.csv") {
  const f = new FormData();
  f.append("file", new Blob([bytes], { type: "text/csv" }), fileName);
  f.append("options", JSON.stringify(options));
  return f;
}

const preview = (bytes, options) => api("/api/lead-imports/preview", { method: "POST", body: form(bytes, options) });
const commit = (bytes, options) => api("/api/lead-imports", { method: "POST", body: form(bytes, options) });

/** Barrido forzado; reintenta si el barrido periódico del servidor está corriendo (409). */
async function sweep() {
  for (let i = 0; i < 30; i++) {
    const r = await api("/api/dev/lead-import-sweep", { method: "POST", body: "{}" });
    if (r.res.status !== 409) return r;
    await sleep(500);
  }
  return { res: { ok: false, status: 409 }, json: null };
}

const waOutbox = async () => (await api("/api/dev/wa-mock/outbox")).json?.outbox ?? [];
const mailOutbox = async () => (await api("/api/dev/email-mock")).json?.mails ?? [];
const detail = async (id) => (await api(`/api/lead-imports/${id}`)).json;
const rowOf = (d, leadId) => (d?.rows ?? []).find((r) => r.rowKey === leadId || r.rowKey === `l:${leadId}`);
const contactOf = async (id) => (await api(`/api/contacts/${id}`)).json?.contact;
const templatesTo = (box, phone) => box.filter((m) => m.type === "template" && m.to === phone);
const bodyParams = (m) =>
  (m?.body?.template?.components ?? []).find((c) => c.type === "body")?.parameters?.map((p) => p.text) ?? [];

const randPhone = () => `55119${String(Math.floor(10000000 + Math.random() * 89999999))}`;

async function inbound(phone, name, text) {
  return api("/api/dev/wa-mock/inbound", {
    method: "POST",
    body: JSON.stringify({
      phoneNumberId: PN,
      from: phone,
      name,
      text,
      waMessageId: `wamid.leads.${S}.${Math.random().toString(36).slice(2, 10)}`,
    }),
  });
}

async function contactIdByPhone(phone) {
  for (let i = 0; i < 20; i++) {
    const list = (await api(`/api/contacts?q=${phone}`)).json?.contacts ?? [];
    const c = list.find((x) => (x.phone ?? "").replace(/\D/g, "") === phone);
    if (c) return c.id;
    await sleep(300);
  }
  return null;
}

/* ---------------- Setup común ---------------- */

console.log(`== Setup (${EMAIL_OFF ? "EMAIL apagado" : "EMAIL encendido + mock"}) ==`);
const email = "e2e@vocero.test";
const password = "password-e2e-123";
let su = await api("/api/auth/sign-up/email", {
  method: "POST",
  body: JSON.stringify({ email, password, name: "Operador E2E" }),
});
if (!su.res.ok) {
  su = await api("/api/auth/sign-in/email", { method: "POST", body: JSON.stringify({ email, password }) });
}
ok("registro o login del operador", su.res.ok);
const conn = await api("/api/settings/whatsapp", {
  method: "PUT",
  body: JSON.stringify({ wabaId: WABA, phoneNumberId: PN, token: "tok-leads" }),
});
ok("conexión WhatsApp guardada", conn.res.ok, JSON.stringify(conn.json));
// Agente apagado: un inbound no debe generar respuestas que ensucien el outbox.
const prof = await api("/api/agent/profile", { method: "PUT", body: JSON.stringify({ enabled: false, name: AGENT }) });
ok("agente apagado y con nombre", prof.res.ok, JSON.stringify(prof.json));

// Plantilla pt_BR de 4 variables (textos.md), aprobada en el mock de Meta.
const TEMPLATE_BODY =
  "Olá, {{1}}! 😊 Aqui é a {{2}}, da {{3}}.\n\n" +
  "Recebi o seu formulário e fiquei muito feliz em saber que você está pensando em conhecer o Peru e Machu Picchu! 🏔️\n\n" +
  "Vi que você pensa em {{4}}. Vou te ajudar a montar o roteiro ideal em Cusco.\n\n" +
  "Me conta: para quando você está pensando em fazer essa viagem? ✈️";
const findTemplate = async () =>
  ((await api("/api/templates")).json?.templates ?? []).find((t) => t.name === TEMPLATE && t.language === "pt_BR");
if (!(await findTemplate())) {
  const created = await api("/api/templates", {
    method: "POST",
    body: JSON.stringify({ name: TEMPLATE, language: "pt_BR", category: "MARKETING", body: TEMPLATE_BODY }),
  });
  ok("plantilla pt_BR de 4 variables creada", created.res.ok, JSON.stringify(created.json));
}
await api("/api/dev/wa-mock/template-status", {
  method: "POST",
  body: JSON.stringify({ wabaId: WABA, name: TEMPLATE, language: "pt_BR", event: "APPROVED", notify: false }),
});
await api("/api/templates/sync", { method: "POST" });
ok("plantilla aprobada", (await findTemplate())?.status === "approved");

const OPTS = { templateName: TEMPLATE, sendEmail: true, extraTags: ["campanha-teste"] };

if (!EMAIL_OFF) await phaseEmailOn();
else await phaseEmailOff();

console.log(
  failures === 0 ? `\nTODO VERDE — ${checks}/${checks} checks` : `\n${checks - failures}/${checks} checks — ${failures} FALLARON`
);
process.exit(failures === 0 ? 0 : 1);

/* ================================================================== */

async function phaseEmailOn() {
  const smtp = await api("/api/settings/email", {
    method: "PUT",
    body: JSON.stringify({
      host: "smtp.example.test",
      port: 587,
      secure: false,
      username: "maria@example.test",
      password: "e2e-smtp-pass",
      fromName: AGENT,
      fromEmail: "maria@example.test",
      enabled: true,
    }),
  });
  ok("correo SMTP de la marca guardado (bandera EMAIL encendida)", smtp.res.ok, JSON.stringify(smtp.json));
  ok("la contraseña SMTP no vuelve al cliente", smtp.json?.email?.hasPassword === true && !JSON.stringify(smtp.json).includes("e2e-smtp-pass"));
  ok("la pestaña Correo aparece en Ajustes", (await (await fetch(`${BASE}/settings`, { headers: { cookie } })).text()).includes('href="/settings/email"'));
  await api("/api/dev/email-mock", { method: "DELETE" });

  // Personas. (a) ya escribió · (b) baja de WhatsApp · (c) solo email ·
  // (d) repetida en el archivo · (e) normal, teléfono local sin +55 ·
  // (f) solo baja de correo · (g) escribe entre la importación y el envío.
  const id = (n) => `${S}00${n}`;
  const P = {
    a: { id: id(1), name: `Ana Escreveu ${S}`, email: `ana.${S}@example.com`, phoneN: randPhone() },
    b: { id: id(2), name: `Bruno Baixa ${S}`, email: `bruno.${S}@example.com`, phoneN: randPhone() },
    c: { id: id(3), name: `Carla Email ${S}`, email: `carla.${S}@example.com`, phoneN: null },
    d: { id: id(4), name: `Diego Repetido ${S}`, email: `diego.${S}@example.com`, phoneN: randPhone() },
    e: { id: id(5), name: `Elisa Local ${S}`, email: `elisa.${S}@example.com`, phoneN: null },
    f: { id: id(6), name: `Fabio Semcorreio ${S}`, email: `fabio.${S}@example.com`, phoneN: randPhone() },
    g: { id: id(7), name: `Gabi Depois ${S}`, email: `gabi.${S}@example.com`, phoneN: randPhone() },
  };
  // (e) en formato local brasileño: (11) 9XXXX-XXXX → +55 11 9XXXXXXXX por la columna país.
  const eLocal = String(Math.floor(10000000 + Math.random() * 89999999));
  P.e.phoneN = `55119${eLocal}`;
  P.e.phoneCsv = `p:(11) 9${eLocal.slice(0, 4)}-${eLocal.slice(4)}`;
  for (const k of ["a", "b", "d", "f", "g"]) P[k].phoneCsv = `p:+${P[k].phoneN}`;
  P.c.phoneCsv = "";
  const row = (p) => ({ id: p.id, name: p.name, email: p.email, phone: p.phoneCsv });

  console.log("\n== Antes: (a) escribe al WhatsApp, (b) se da de baja ==");
  await inbound(P.a.phoneN, P.a.name, "oi, vi o anúncio do Peru");
  await inbound(P.b.phoneN, P.b.name, "oi");
  const aId = await contactIdByPhone(P.a.phoneN);
  const bId = await contactIdByPhone(P.b.phoneN);
  ok("(a) y (b) existen como contactos", Boolean(aId && bId));
  const optout = await api(`/api/contacts/${bId}/opt-out`, { method: "POST", body: JSON.stringify({ optedOut: true }) });
  ok("(b) baja de WhatsApp", optout.res.ok && Boolean(optout.json?.optedOutAt));

  console.log("\n== Antes: (f) recibe un correo y se da de baja de un clic ==");
  const pre = await commit(metaCsv([{ id: `${S}0F0`, name: P.f.name, email: P.f.email, phone: P.f.phoneCsv }]), {
    sendEmail: true,
  });
  ok("importación previa de (f) sin plantilla → 201", pre.res.status === 201, JSON.stringify(pre.json));
  await sweep();
  const fMail = (await mailOutbox()).find((m) => m.to === P.f.email);
  ok("(f) recibió el correo de bienvenida", Boolean(fMail));
  const lu = fMail?.headers?.["List-Unsubscribe"] ?? "";
  ok("cabecera List-Unsubscribe con URL", /^<https?:\/\/.+\/api\/email\/unsubscribe\?token=.+>$/.test(lu), lu);
  ok("cabecera List-Unsubscribe-Post de un clic", fMail?.headers?.["List-Unsubscribe-Post"] === "List-Unsubscribe=One-Click");
  const unsubUrl = new URL(lu.slice(1, -1));
  const one = await fetch(`${BASE}${unsubUrl.pathname}${unsubUrl.search}`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: "List-Unsubscribe=One-Click",
  });
  ok("POST de un clic (sin sesión) → 200", one.status === 200, String(one.status));
  const fId = pre.json?.import ? (await detail(pre.json.import.id))?.rows?.[0]?.contactId : null;
  const fContact = fId ? await contactOf(fId) : null;
  ok("(f) queda con baja de correo", Boolean(fContact?.emailOptedOutAt), JSON.stringify(fContact?.emailOptedOutAt));
  ok("(f) sigue sin baja de WhatsApp", fContact && !fContact.optedOutAt);
  const bad = await fetch(`${BASE}/api/email/unsubscribe?token=abc.def`, { method: "POST" });
  ok("token manipulado → 400", bad.status === 400, String(bad.status));

  const wa0 = (await waOutbox()).length;
  const mail0 = (await mailOutbox()).length;

  console.log("\n== Vista previa del CSV (UTF-16, cabeceras en portugués) ==");
  const rows = [row(P.a), row(P.b), row(P.c), row(P.d), row(P.e), row(P.d), row(P.f), row(P.g)];
  const bytes = metaCsv(rows);
  const pv = await preview(bytes, OPTS);
  ok("vista previa 200", pv.res.ok, JSON.stringify(pv.json)?.slice(0, 300));
  ok("detecta UTF-16 LE con tabuladores", pv.json?.file?.encoding === "utf-16le" && pv.json?.file?.delimiter === "tab", JSON.stringify(pv.json?.file));
  ok("idioma del formulario = pt", pv.json?.formLanguage === "pt", pv.json?.formLanguage);
  ok("8 filas: 7 a importar y 1 repetida", pv.json?.summary?.total === 8 && pv.json?.summary?.toImport === 7 && pv.json?.summary?.repeated === 1, JSON.stringify(pv.json?.summary));
  const pvE = (pv.json?.rows ?? []).find((r) => r.email === P.e.email);
  ok("teléfono local sin +55 → completado con el país", pvE?.phone === P.e.phoneN, `${pvE?.phoneRaw} → ${pvE?.phone}`);
  ok("vista previa: el correo saldrá", pv.json?.email?.willSend === true, JSON.stringify(pv.json?.email));
  const BRAND = pv.json?.brand?.name;
  ok("agente de la marca = el del perfil", pv.json?.brand?.agentName === AGENT, pv.json?.brand?.agentName);
  ok("nada se escribió en la vista previa", (await waOutbox()).length === wa0 && (await mailOutbox()).length === mail0);

  console.log("\n== Confirmar ==");
  const cm = await commit(bytes, OPTS);
  ok("importación 201", cm.res.status === 201, JSON.stringify(cm.json)?.slice(0, 300));
  const impId = cm.json?.import?.id;
  // (g) escribe al WhatsApp justo después de importar y ANTES del barrido.
  await inbound(P.g.phoneN, P.g.name, "oi! acabei de preencher o formulário");
  let d = await detail(impId);
  ok("7 filas guardadas (la repetida no)", d?.rows?.length === 7, String(d?.rows?.length));
  const st = (k) => {
    const r = rowOf(d, P[k].id);
    return `${r?.wa?.status}/${r?.wa?.reason ?? "-"} | ${r?.email?.status}/${r?.email?.reason ?? "-"}`;
  };
  ok("(a) ya escribió: WhatsApp saltado, correo pendiente", st("a") === "saltado/ya_escribio | pendiente/-", st("a"));
  ok("(b) baja: nada por ningún canal", st("b") === "saltado/baja | saltado/baja", st("b"));
  ok("(c) sin teléfono: solo correo", st("c") === "no_aplica/sin_telefono | pendiente/-", st("c"));
  ok("(d) normal: los dos pendientes", st("d") === "pendiente/- | pendiente/-", st("d"));
  ok("(e) teléfono local: los dos pendientes", st("e") === "pendiente/- | pendiente/-", st("e"));
  ok("(f) baja de correo: WhatsApp sí, correo no", st("f") === "pendiente/- | saltado/baja_correo", st("f"));
  ok("(g) al importar aún no había escrito: pendiente", rowOf(d, P.g.id)?.wa?.status === "pendiente", st("g"));

  console.log("\n== Barrido de envío ==");
  const sw = await sweep();
  ok("barrido 200", sw.res.ok, String(sw.res.status));
  d = await detail(impId);
  ok("(g) escribió antes de su plantilla → saltado/ya_escribio", rowOf(d, P.g.id)?.wa?.status === "saltado" && rowOf(d, P.g.id)?.wa?.reason === "ya_escribio", st("g"));
  ok("(d) WhatsApp y correo enviados", st("d") === "enviado/- | enviado/-", st("d"));
  ok("(e) WhatsApp y correo enviados", st("e") === "enviado/- | enviado/-", st("e"));
  ok("(f) WhatsApp enviado, correo saltado", st("f") === "enviado/- | saltado/baja_correo", st("f"));
  ok("(a) correo enviado", st("a") === "saltado/ya_escribio | enviado/-", st("a"));
  ok("(c) correo enviado", st("c") === "no_aplica/sin_telefono | enviado/-", st("c"));
  ok("la importación queda terminada", d?.import?.status === "terminado", d?.import?.status);

  const box = (await waOutbox()).slice(wa0);
  const tpl = box.filter((m) => m.type === "template");
  ok("exactamente 3 plantillas (d, e, f)", tpl.length === 3, JSON.stringify(tpl.map((m) => m.to)));
  for (const k of ["d", "e", "f"]) {
    const sent = templatesTo(box, P[k].phoneN);
    ok(`(${k}) una sola plantilla`, sent.length === 1, String(sent.length));
    const m = sent[0];
    ok(`(${k}) plantilla ${TEMPLATE} en pt_BR`, m?.body?.template?.name === TEMPLATE && m?.body?.template?.language?.code === "pt_BR", JSON.stringify(m?.body?.template?.language));
    const first = P[k].name.split(" ")[0];
    const params = bodyParams(m);
    ok(
      `(${k}) variables: nombre, agente, marca, viaje`,
      params.length === 4 && params[0] === first && params[1] === AGENT && params[2] === BRAND && params[3] === "uma viagem de 4 a 7 dias",
      JSON.stringify(params)
    );
  }
  for (const k of ["a", "b", "g"]) ok(`(${k}) no recibió plantilla`, templatesTo(box, P[k].phoneN).length === 0);
  ok("ningún otro mensaje salió por WhatsApp", box.length === 3, JSON.stringify(box.map((m) => `${m.type}:${m.to}`)));

  const mails = (await mailOutbox()).slice(mail0);
  const to = mails.map((m) => m.to).sort();
  const expected = [P.a.email, P.c.email, P.d.email, P.e.email, P.g.email].sort();
  ok("correos exactamente a a, c, d, e, g", JSON.stringify(to) === JSON.stringify(expected), JSON.stringify(to));
  ok(
    "todos con List-Unsubscribe y List-Unsubscribe-Post",
    mails.length > 0 && mails.every((m) => /^<.+token=.+>$/.test(m.headers?.["List-Unsubscribe"] ?? "") && m.headers?.["List-Unsubscribe-Post"] === "List-Unsubscribe=One-Click")
  );
  const dMail = mails.find((m) => m.to === P.d.email);
  ok("correo en portugués con el nombre y el viaje", /Diego/.test(dMail?.subject ?? "") && (dMail?.text ?? "").includes("uma viagem de 4 a 7 dias"), dMail?.subject);
  ok("el correo trae el enlace de baja en el cuerpo", (dMail?.text ?? "").includes("/u/") || (dMail?.html ?? "").includes("/u/"));

  console.log("\n== Contactos, etiquetas y leads ==");
  const ids = {};
  for (const k of Object.keys(P)) ids[k] = rowOf(d, P[k].id)?.contactId;
  ok("cada fila apunta a un contacto", Object.values(ids).every(Boolean), JSON.stringify(ids));
  ok("(a) reutiliza el contacto que ya escribió", ids.a === aId);
  ok("(f) reutiliza el contacto de la importación previa", ids.f === fId);
  for (const k of Object.keys(P)) {
    const c = await contactOf(ids[k]);
    const tags = c?.tags ?? [];
    const wantSeg = k === "a" || k === "g";
    ok(
      `(${k}) etiquetas formulario${wantSeg ? " + seguimiento" : ""} + extra`,
      tags.includes("formulario") && tags.includes("campanha-teste") && tags.includes("seguimiento") === wantSeg,
      JSON.stringify(tags)
    );
  }
  const cC = await contactOf(ids.c);
  ok("(c) sin teléfono: contacto con email y sin phone", cC && !cC.phone && cC.traveller?.email === P.c.email, JSON.stringify({ phone: cC?.phone, email: cC?.traveller?.email }));
  const byTag = (await api("/api/contacts?tags=formulario")).json;
  ok("Contactos ?tags=formulario los trae", Object.values(ids).every((x) => byTag?.contacts?.some((c) => c.id === x)));
  const board = (await api("/api/pipeline/board")).json;
  const first = [...(board?.stages ?? [])].sort((x, y) => x.position - y.position)[0];
  const leads = (board?.leads ?? []).filter((l) => Object.values(ids).includes(l.contact.id));
  ok("un lead por contacto", leads.length === 7, String(leads.length));
  ok("todos en la primera etapa", leads.length > 0 && leads.every((l) => l.stageId === first?.id), JSON.stringify(leads.map((l) => l.stageId)));

  console.log("\n== Reimportar el mismo archivo ==");
  const waBefore = (await waOutbox()).length;
  const mailBefore = (await mailOutbox()).length;
  const pv2 = await preview(bytes, OPTS);
  ok("la vista previa dice ya importadas", pv2.json?.summary?.alreadyImported === 7 && pv2.json?.summary?.toImport === 0, JSON.stringify(pv2.json?.summary));
  const re = await commit(bytes, OPTS);
  ok("reimportar → 201", re.res.status === 201, JSON.stringify(re.json)?.slice(0, 200));
  await sweep();
  ok("cero envíos nuevos por WhatsApp", (await waOutbox()).length === waBefore);
  ok("cero correos nuevos", (await mailOutbox()).length === mailBefore);

  console.log("\n== SMTP caído: WhatsApp sale igual, correo en fallo, reintento ==");
  await api("/api/dev/email-mock", { method: "POST", body: JSON.stringify({ failing: true }) });
  const H = { id: `${S}008`, name: `Helena Falha ${S}`, email: `helena.${S}@example.com`, phoneN: randPhone() };
  const waH0 = (await waOutbox()).length;
  const mailH0 = (await mailOutbox()).length;
  const ch = await commit(metaCsv([{ id: H.id, name: H.name, email: H.email, phone: `p:+${H.phoneN}` }]), OPTS);
  ok("importación de (h) 201", ch.res.status === 201);
  const hImp = ch.json?.import?.id;
  await sweep();
  let dh = await detail(hImp);
  let rh = rowOf(dh, H.id);
  ok("(h) WhatsApp enviado aunque el SMTP falle", rh?.wa?.status === "enviado" && templatesTo((await waOutbox()).slice(waH0), H.phoneN).length === 1, JSON.stringify(rh?.wa));
  ok("(h) correo en fallo con reintento programado", rh?.email?.status === "fallo" && Boolean(rh?.email?.nextAttemptAt), JSON.stringify(rh?.email));
  ok("el motivo no filtra detalles del servidor", !/(smtp\.example|password|stack)/i.test(rh?.email?.reason ?? ""), rh?.email?.reason);
  ok("ningún correo salió", (await mailOutbox()).length === mailH0);
  ok("la importación sigue activa (hay reintento)", dh?.import?.status === "activo", dh?.import?.status);
  await api("/api/dev/email-mock", { method: "POST", body: JSON.stringify({ failing: false }) });
  const retry = await api(`/api/lead-imports/${hImp}/retry`, { method: "POST", body: JSON.stringify({ channel: "email" }) });
  ok("reintentar fallidos → 1 correo reabierto", retry.res.ok && retry.json?.retried?.email === 1, JSON.stringify(retry.json?.retried));
  await sweep();
  dh = await detail(hImp);
  rh = rowOf(dh, H.id);
  ok("(h) correo enviado tras levantar el SMTP", rh?.email?.status === "enviado", JSON.stringify(rh?.email));
  const hm = (await mailOutbox()).slice(mailH0).filter((m) => m.to === H.email);
  ok("exactamente un correo a (h)", hm.length === 1, String(hm.length));
  ok("sin segunda plantilla de WhatsApp a (h)", templatesTo((await waOutbox()).slice(waH0), H.phoneN).length === 1);
  ok("la importación queda terminada", dh?.import?.status === "terminado", dh?.import?.status);

  console.log("\n== Una importación posterior de (f) salta el correo ==");
  const mailF0 = (await mailOutbox()).length;
  const later = await commit(metaCsv([{ id: `${S}0F9`, name: P.f.name, email: P.f.email, phone: P.f.phoneCsv }]), { sendEmail: true });
  await sweep();
  const rf = rowOf(await detail(later.json?.import?.id), `${S}0F9`);
  ok("(f) correo saltado por baja de correo", rf?.email?.status === "saltado" && rf?.email?.reason === "baja_correo", JSON.stringify(rf?.email));
  ok("ningún correo nuevo a (f)", !(await mailOutbox()).slice(mailF0).some((m) => m.to === P.f.email));

  console.log("\n== Lista de importaciones ==");
  const list = (await api("/api/lead-imports")).json?.imports ?? [];
  const li = list.find((x) => x.id === impId);
  ok("la lista trae los contadores por canal", li?.wa?.enviado === 3 && li?.email?.enviado === 5, JSON.stringify({ wa: li?.wa, email: li?.email }));
}

/* ================================================================== */

async function phaseEmailOff() {
  console.log("\n== EMAIL apagado ==");
  const s = await api("/api/settings/email");
  ok("Ajustes → Correo: 404", s.res.status === 404, String(s.res.status));
  const put = await api("/api/settings/email", { method: "PUT", body: "{}" });
  ok("PUT de correo: 404", put.res.status === 404, String(put.res.status));
  // Bajo el `loading.tsx` de Ajustes el armazón ya salió cuando se lanza
  // `notFound()`: Next responde 200 con la frontera 404 (igual que
  // /settings/messenger o /settings/ads apagados). Lo que importa: no se pinta.
  const page = await fetch(`${BASE}/settings/email`, { headers: { cookie }, redirect: "manual" });
  const html = await page.text();
  ok(
    "la página de Ajustes de correo no existe (404 o frontera not-found)",
    page.status === 404 || (html.includes("NEXT_HTTP_ERROR_FALLBACK;404") && !html.includes("Servidor SMTP")),
    String(page.status)
  );
  ok("la pestaña Correo no aparece en Ajustes", !(await (await fetch(`${BASE}/settings`, { headers: { cookie } })).text()).includes('href="/settings/email"'));

  const K = { id: `${S}0K1`, name: `Karla Soloapp ${S}`, email: `karla.${S}@example.com`, phoneN: randPhone() };
  const bytes = metaCsv([{ id: K.id, name: K.name, email: K.email, phone: `p:+${K.phoneN}` }]);
  const pv = await preview(bytes, OPTS);
  ok("vista previa: correo apagado", pv.json?.email?.flag === false && pv.json?.email?.willSend === false, JSON.stringify(pv.json?.email));
  ok("vista previa: la fila dice correo_apagado", pv.json?.rows?.[0]?.send?.email?.reason === "correo_apagado", JSON.stringify(pv.json?.rows?.[0]?.send));
  const wa0 = (await waOutbox()).length;
  const cm = await commit(bytes, OPTS);
  ok("importación 201", cm.res.status === 201, JSON.stringify(cm.json)?.slice(0, 200));
  await sweep();
  const d = await detail(cm.json?.import?.id);
  const r = rowOf(d, K.id);
  ok("WhatsApp enviado", r?.wa?.status === "enviado", JSON.stringify(r?.wa));
  ok("correo no aplica (correo_apagado)", r?.email?.status === "no_aplica" && r?.email?.reason === "correo_apagado", JSON.stringify(r?.email));
  ok("una plantilla en el outbox", templatesTo((await waOutbox()).slice(wa0), K.phoneN).length === 1);
  const mock = await api("/api/dev/email-mock");
  const mails = mock.json?.mails ?? [];
  ok("ningún correo a (k)", !mails.some((m) => m.to === K.email));
  ok("la importación queda terminada", d?.import?.status === "terminado", d?.import?.status);
}
