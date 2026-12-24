#!/usr/bin/env node
/**
 * 028 — Self-test del canal WhatsApp Web, del lado del servidor.
 *
 * Un cliente HTTP hace de extensión contra la app viva (con mocks y
 * `WA_WEB_EXT=on`): una marca pasa a transporte `web`, un mensaje entra por
 * `/api/waweb/inbox`, el agente responde a la cola, la extensión la toma y
 * reporta, y la bandeja lo muestra enviado. También: una respuesta escrita en
 * Soci, duplicados, grupos, lo que Hans escribe a mano (pausa la IA), el eco
 * de un envío propio (no la pausa), el arriendo entre dos tokens y que nada
 * salga a Meta.
 *
 *   node --env-file=.env scripts/waweb-channel-selftest.mjs
 */

const BASE = process.env.APP_BASE_URL_TEST ?? "http://localhost:3100";
let cookie = "";
let failures = 0;
let passed = 0;

function ok(name, cond, detail = "") {
  if (cond) passed++;
  else failures++;
  console.log(`${cond ? "  ✓" : "  ✗"} ${name}${!cond && detail ? ` — ${detail}` : ""}`);
}

async function api(path, opts = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...opts,
    headers: {
      "content-type": "application/json",
      origin: BASE,
      ...(cookie && !opts.token ? { cookie } : {}),
      ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
      ...(opts.headers ?? {}),
    },
  });
  const setCookie = res.headers.getSetCookie?.() ?? [];
  if (setCookie.length && !opts.token) cookie = setCookie.map((c) => c.split(";")[0]).join("; ");
  const json = await res.json().catch(() => null);
  return { res, json };
}

const ext = (token, path, body) =>
  api(path, { method: body === undefined ? "GET" : "POST", token, body: body === undefined ? undefined : JSON.stringify(body) });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, timeout = 20_000) {
  const end = Date.now() + timeout;
  let last;
  do {
    last = await fn();
    if (last) return last;
    await sleep(1500);
  } while (Date.now() < end);
  return last;
}

const metaOutbox = async () =>
  JSON.stringify((await (await fetch(`${BASE}/api/dev/wa-mock/outbox`)).json()).outbox ?? []);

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
    entra = await api("/api/auth/sign-up/email", { method: "POST", body: JSON.stringify({ ...admin, name: "Operador E2E" }) });
  }
  if (!entra.res.ok) throw new Error(`sin sesión de administrador (${entra.res.status})`);

  const run = Date.now().toString(36);
  const owner = { email: `canal-${run}@vocero.test`, password: "password-e2e-123" };
  const created = await api("/api/platform/organizations", {
    method: "POST",
    body: JSON.stringify({ name: `Canal E2E ${run}`, ownerEmail: owner.email, ownerPassword: owner.password, ownerName: "Dueña Canal" }),
  });
  if (created.res.status !== 201) throw new Error(`no se creó la empresa: ${created.res.status}`);
  const organizationId = created.json.organization.organizationId;
  const lic = await api("/api/platform/waweb-licenses", {
    method: "PUT",
    body: JSON.stringify({ organizationId, seats: 2, validUntil: null }),
  });
  if (!lic.res.ok) throw new Error(`sin licencia (${lic.res.status})`);

  cookie = "";
  const login = await api("/api/auth/sign-in/email", { method: "POST", body: JSON.stringify(owner) });
  if (!login.res.ok) throw new Error(`la dueña no pudo entrar (${login.res.status})`);
  const t1 = await api("/api/settings/waweb-tokens", { method: "POST", body: JSON.stringify({ name: "Pestaña 1" }) });
  const t2 = await api("/api/settings/waweb-tokens", { method: "POST", body: JSON.stringify({ name: "Pestaña 2" }) });
  if (!t1.json?.token || !t2.json?.token) throw new Error(`sin tokens (${t1.res.status}); ¿WA_WEB_EXT=on?`);
  await api("/api/agent/profile", {
    method: "PUT",
    body: JSON.stringify({ name: "Leo", greeting: "¡Hola! Soy Leo", enabled: true, escalationMode: "humano", delayMinSec: 0, delayMaxSec: 0 }),
  });
  const brands = await api("/api/brands");
  const brand = brands.json?.brands?.[0];
  if (!brand) throw new Error("sin marca");
  return { token: t1.json.token, token2: t2.json.token, brandId: brand.id, run };
}

async function conversationOf(phoneDigits) {
  const { json } = await api("/api/conversations");
  return json?.conversations?.find((c) => c.contact.phone === phoneDigits) ?? null;
}
const messagesOf = async (id) => (await api(`/api/conversations/${id}/messages`)).json?.messages ?? [];

async function main() {
  const setup = await prepare();
  const { token, token2, brandId } = setup;
  const metaBefore = await metaOutbox();
  const suffix = String(Date.now()).slice(-7);
  const phone = `5190${suffix}`;
  const chatId = `${phone}@c.us`;
  const at = () => Math.floor(Date.now() / 1000);

  console.log("1. Marca con transporte web");
  const before = await ext(token, "/api/waweb/me");
  ok("/me dice channel:false con la marca en api", before.json?.channel === false, JSON.stringify(before.json));
  const inboxApi = await ext(token, "/api/waweb/inbox", { messages: [{ waId: "x", chatId, fromMe: false, type: "text", text: "hola", at: at() }] });
  ok("inbox responde 409 not_channel con la marca en api", inboxApi.res.status === 409 && inboxApi.json?.error?.code === "not_channel");
  const patch = await api(`/api/brands/${brandId}`, { method: "PATCH", body: JSON.stringify({ whatsappTransport: "web" }) });
  ok("la dueña cambia la marca a WhatsApp Web", patch.res.ok && patch.json?.brand?.whatsappTransport === "web", JSON.stringify(patch.json));
  ok("/me dice channel:true", (await ext(token, "/api/waweb/me")).json?.channel === true);
  ok("pasar a web apaga el automático de las conversaciones existentes", typeof patch.json?.pausedConversations === "number");

  console.log("2. Entra un mensaje y el agente responde a la cola");
  const waId1 = `false_${chatId}_IN${suffix}A`;
  const r1 = await ext(token, "/api/waweb/inbox", {
    messages: [
      { waId: waId1, chatId, phone: `+${phone}`, name: "Cliente Canal", fromMe: false, type: "text", text: "Hola, quiero información", at: at() },
      { waId: `false_120363@g.us_G${suffix}`, chatId: "120363000000000000@g.us", fromMe: false, type: "text", text: "grupo", at: at() },
    ],
  });
  ok("acepta 1 y salta el grupo", r1.json?.accepted === 1 && r1.json?.skipped === 1, JSON.stringify(r1.json));
  const dup = await ext(token, "/api/waweb/inbox", { messages: [{ waId: waId1, chatId, fromMe: false, type: "text", text: "Hola, quiero información", at: at() }] });
  ok("el mismo mensaje otra vez es duplicado", dup.json?.duplicated === 1, JSON.stringify(dup.json));
  const conv = await until(() => conversationOf(phone));
  ok("la conversación aparece en la bandeja con su teléfono", Boolean(conv));
  ok("la conversación web tiene la ventana abierta", conv?.windowOpen === true);
  ok("en una marca web el automático nace apagado", conv?.aiEnabled === false, JSON.stringify(conv?.aiEnabled));
  await sleep(3000);
  const quiet = await ext(token, "/api/waweb/outbox/claim", { max: 3 });
  ok("con el automático apagado el agente no responde", quiet.json?.items?.length === 0, JSON.stringify(quiet.json));
  const on = await api(`/api/conversations/${conv?.id}`, { method: "PATCH", body: JSON.stringify({ aiEnabled: true }) });
  ok("la dueña enciende el automático en ese chat", on.res.ok, String(on.res.status));
  await ext(token, "/api/waweb/inbox", {
    messages: [{ waId: `${waId1}B`, chatId, phone: `+${phone}`, fromMe: false, type: "text", text: "¿Me ayudas?", at: at() }],
  });

  const claimed = await until(async () => {
    const r = await ext(token, "/api/waweb/outbox/claim", { max: 3 });
    return r.json?.items?.length ? r.json : null;
  }, 40_000);
  const item = claimed?.items?.[0];
  ok("la extensión toma la respuesta del agente", Boolean(item?.text), JSON.stringify(claimed));
  ok("el envío trae chatId y teléfono", item?.chatId === chatId && item?.phone === `+${phone}`, JSON.stringify(item));
  ok("el arriendo dura 2 minutos", claimed?.leaseMs === 120_000);
  const again = await ext(token2, "/api/waweb/outbox/claim", { max: 3 });
  ok("otra pestaña no recibe lo ya tomado", Array.isArray(again.json?.items) && again.json.items.length === 0, JSON.stringify(again.json));
  const notYours = await ext(token2, `/api/waweb/outbox/${item?.id}`, { status: "sent", waId: "true_x" });
  ok("otra pestaña no puede reportarlo (409)", notYours.res.status === 409, String(notYours.res.status));

  // El eco del propio envío llega antes que el reporte: no es «Hans escribió».
  const sentWaId = `true_${chatId}_OUT${suffix}A`;
  const echo = await ext(token, "/api/waweb/inbox", {
    messages: [{ waId: sentWaId, chatId, fromMe: true, type: "text", text: item?.text, at: at() }],
  });
  ok("el eco del envío propio no se registra aparte", echo.json?.duplicated === 1, JSON.stringify(echo.json));
  const rep = await ext(token, `/api/waweb/outbox/${item?.id}`, { status: "sent", waId: sentWaId });
  ok("reporta enviado", rep.res.ok && rep.json?.status === "enviado", JSON.stringify(rep.json));
  const rep2 = await ext(token, `/api/waweb/outbox/${item?.id}`, { status: "sent", waId: sentWaId });
  ok("repetir el reporte no falla", rep2.res.ok && rep2.json?.status === "enviado");
  const msgs = await messagesOf(conv?.id);
  const out = msgs.filter((m) => m.direction === "out");
  ok("la bandeja muestra la respuesta como enviada", out.some((m) => m.text === item?.text && m.status === "sent"), JSON.stringify(out.map((m) => [m.text?.slice(0, 20), m.status])));
  const conv2 = await conversationOf(phone);
  ok("la IA sigue encendida tras el eco propio", conv2?.aiEnabled === true && !conv2?.handoffAt);

  console.log("3. Respuesta escrita en Soci");
  const send = await api(`/api/conversations/${conv?.id}/messages`, { method: "POST", body: JSON.stringify({ text: "Te escribo desde Soci" }) });
  ok("Soci acepta el envío", send.res.ok, JSON.stringify(send.json));
  const c2 = await until(async () => {
    const r = await ext(token, "/api/waweb/outbox/claim", { max: 3 });
    return r.json?.items?.find((i) => i.text === "Te escribo desde Soci") ?? null;
  });
  ok("el mensaje de Soci queda en la cola de la extensión", Boolean(c2));
  const fail = await ext(token, `/api/waweb/outbox/${c2?.id}`, { status: "failed", reason: "chat no encontrado" });
  ok("reporta fallido", fail.json?.status === "fallido");
  const msgs2 = await messagesOf(conv?.id);
  const failed = msgs2.find((m) => m.text === "Te escribo desde Soci");
  ok("la bandeja lo muestra fallido con el motivo", failed?.status === "failed" && /chat no encontrado/.test(failed?.error ?? ""), JSON.stringify(failed));
  const tpl = await api(`/api/conversations/${conv?.id}/messages/template`, { method: "POST", body: JSON.stringify({ templateId: "tpl_x" }) });
  ok("una plantilla no sale por WhatsApp Web", !tpl.res.ok);

  console.log("4. Hans escribe a mano desde el teléfono");
  const manual = await ext(token, "/api/waweb/inbox", {
    messages: [{ waId: `true_${chatId}_MAN${suffix}`, chatId, fromMe: true, type: "text", text: "Yo te atiendo, dame un minuto", at: at() }],
  });
  ok("se registra", manual.json?.accepted === 1, JSON.stringify(manual.json));
  const paused = await until(async () => {
    const c = await conversationOf(phone);
    return c && c.aiEnabled === false && c.handoffReason === "manual_reply" ? c : null;
  });
  ok("pausa la IA de esa conversación (manual_reply)", Boolean(paused));
  const msgs3 = await messagesOf(conv?.id);
  ok("aparece como saliente manual", msgs3.some((m) => m.text === "Yo te atiendo, dame un minuto" && m.direction === "out"));

  console.log("5. Adjuntos y fuera de lugar");
  const img = await ext(token, "/api/waweb/inbox", {
    messages: [{ waId: `false_${chatId}_IMG${suffix}`, chatId, fromMe: false, type: "image", text: "mira esto", at: at() }],
  });
  ok("una imagen entra con su tipo y pie", img.json?.accepted === 1);
  const msgs4 = await messagesOf(conv?.id);
  ok("se ve como [Imagen] mira esto", msgs4.some((m) => m.text === "[Imagen] mira esto"));
  const bad = await ext(token, "/api/waweb/inbox", { messages: [{ waId: "y", chatId, fromMe: false, type: "text", text: "x".repeat(4001), at: at() }] });
  ok("un texto de más de 4000 se rechaza (422)", bad.res.status === 422, String(bad.res.status));
  const noAuth = await api("/api/waweb/outbox/claim", { method: "POST", body: "{}", headers: { cookie: "" } });
  ok("sin token, 401", noAuth.res.status === 401, String(noAuth.res.status));

  console.log("6. La etiqueta de relación manda sobre el agente");
  // Cada caso: contacto nuevo con su etiqueta y el automático encendido.
  async function labeled(relation, n) {
    const p = `5191${suffix}${n}`;
    const cid = `${p}@c.us`;
    await ext(token, "/api/waweb/inbox", { messages: [{ waId: `false_${cid}_A`, chatId: cid, fromMe: false, type: "text", text: "Hola", at: at() }] });
    const c = await until(() => conversationOf(p));
    const contact = await api(`/api/contacts/${c?.contact?.id}`, { method: "PATCH", body: JSON.stringify({ relation }) });
    await api(`/api/conversations/${c?.id}`, { method: "PATCH", body: JSON.stringify({ aiEnabled: true }) });
    return { p, cid, c, saved: contact.json?.contact?.relation };
  }
  async function sayAndWait(cid, text, ms = 6000) {
    await ext(token, "/api/waweb/inbox", { messages: [{ waId: `false_${cid}_${Math.random().toString(36).slice(2)}`, chatId: cid, fromMe: false, type: "text", text, at: at() }] });
    await sleep(ms);
    const r = await ext(token, "/api/waweb/outbox/claim", { max: 5 });
    for (const i of r.json?.items ?? []) await ext(token, `/api/waweb/outbox/${i.id}`, { status: "sent", waId: `true_${i.id}` });
    return (r.json?.items ?? []).filter((i) => i.chatId === cid);
  }
  const blocked = await labeled("bloqueado", 1);
  ok("se guarda la etiqueta", blocked.saved === "bloqueado", String(blocked.saved));
  ok("bloqueado: el agente no responde", (await sayAndWait(blocked.cid, "¿Hola, estás?")).length === 0);
  const conflict = await labeled("conflicto", 2);
  ok("conflicto: el agente no responde", (await sayAndWait(conflict.cid, "Necesito que me pagues")).length === 0);
  const cc = await conversationOf(conflict.p);
  ok("conflicto: pasa a una persona (relacion)", cc?.handoffReason === "relacion", String(cc?.handoffReason));
  const cv = await labeled("postulante", 3);
  const cvOut = await sayAndWait(cv.cid, "Les envío mi CV para el puesto");
  ok("postulante: recibe la respuesta fija", cvOut.length === 1 && /CV/.test(cvOut[0]?.text ?? ""), JSON.stringify(cvOut.map((i) => i.text)));
  ok("postulante: la segunda vez ya no responde", (await sayAndWait(cv.cid, "¿Lo revisaron?")).length === 0);
  const chain = await labeled("difusor", 4);
  ok("difusor: una cadena no se responde", (await sayAndWait(chain.cid, "Bendiciones 🙏 https://www.facebook.com/share/v/1")).length === 0);
  const ask = await sayAndWait(chain.cid, "¿Cuánto cuesta una página web?", 10_000);
  ok("difusor: una pregunta de trabajo sí", ask.length >= 1, JSON.stringify(ask.map((i) => i.text)));

  console.log("7. File del cliente");
  const cid = conv?.contact?.id;
  const empty = await api(`/api/contacts/${cid}/client-file`);
  ok("sin file al principio", empty.res.ok && empty.json?.file === null);
  const secret = await api(`/api/contacts/${cid}/client-file`, { method: "PUT", body: JSON.stringify({ notes: "clave: Hola123" }) });
  ok("rechaza una contraseña en el file (422)", secret.res.status === 422, String(secret.res.status));
  const put = await api(`/api/contacts/${cid}/client-file`, {
    method: "PUT",
    body: JSON.stringify({
      company: "Acme Tours",
      summary: "Agencia de Cusco",
      works: [{ title: "Web nueva", status: "en_curso" }],
      pending: ["Presupuesto de anuncios"],
      accesses: [{ label: "Hosting", swordPath: "Clientes/Acme/Hosting" }],
    }),
  });
  ok("guarda el file", put.res.ok && put.json?.file?.company === "Acme Tours" && put.json.file.source === "editado", JSON.stringify(put.json));
  const dl = await fetch(`${BASE}/api/contacts/${cid}/client-file?download=1`, { headers: { cookie } });
  const dlJson = await dl.json().catch(() => null);
  ok("se exporta en JSON", dl.ok && /attachment/.test(dl.headers.get("content-disposition") ?? "") && dlJson?.file?.works?.length === 1);

  console.log("8. Nada sale a Meta");
  ok("el outbox del wa-mock no cambió", (await metaOutbox()) === metaBefore);
  await api(`/api/brands/${brandId}`, { method: "PATCH", body: JSON.stringify({ whatsappTransport: "api" }) });
  const back = await ext(token, "/api/waweb/outbox/claim", { max: 1 });
  ok("de vuelta en api, la cola responde 409", back.res.status === 409);
}

try {
  await main();
} catch (error) {
  ok("la prueba corrió completa", false, String(error?.stack ?? error));
}
console.log(`\n${passed} ok · ${failures} fallos`);
process.exit(failures ? 1 : 0);
