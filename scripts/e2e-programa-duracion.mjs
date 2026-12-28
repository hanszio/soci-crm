/**
 * Self-test E2E — Pedir un programa por su duración (el texto de los anuncios).
 * Guion: tests/e2e/us-programa-duracion.md
 *
 * Uso: node --env-file=.env scripts/e2e-programa-duracion.mjs   (app viva + mocks)
 */
import { readFileSync } from "node:fs";

const BASE = process.env.APP_BASE_URL ?? "http://localhost:3000";
const PN = "PN-DURACION";
const S = Math.random().toString(36).slice(2, 6);
const AD = "Olá! Gostaria de saber mais sobre o pacote de 7 dias e 6 noites no Peru. 🇵🇪";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let cookie = "";
let failures = 0;
let checks = 0;
const ok = (name, cond, extra = "") => {
  checks++;
  if (!cond) failures++;
  console.log(`  ${cond ? "✓" : "✗"} ${name}${!cond && extra ? ` — ${extra}` : ""}`);
};

async function api(path, opts = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...opts,
    headers: {
      ...(opts.body instanceof FormData ? {} : { "content-type": "application/json" }),
      origin: BASE,
      ...(cookie ? { cookie } : {}),
    },
  });
  const set = res.headers.getSetCookie?.() ?? [];
  if (set.length) cookie = set.map((c) => c.split(";")[0]).join("; ");
  return { res, json: await res.json().catch(() => null) };
}

const outbox = async (phone) =>
  ((await api("/api/dev/wa-mock/outbox")).json?.outbox ?? []).filter((e) => e.to === phone && ["text", "document"].includes(e.type));

async function inbound(phone, text) {
  await api("/api/dev/wa-mock/inbound", {
    method: "POST",
    body: JSON.stringify({
      phoneNumberId: PN,
      from: phone,
      name: `Lead ${phone.slice(-4)}`,
      text,
      waMessageId: `wamid.dur.${S}.${Math.random().toString(36).slice(2, 10)}`,
    }),
  });
}

/** Espera `n` envíos y un momento más, por si sale alguno de sobra. */
async function waitSent(phone, n) {
  for (let i = 0; i < 40; i++) {
    if ((await outbox(phone)).length >= n) break;
    await sleep(500);
  }
  await sleep(1500);
  return outbox(phone);
}

const newPhone = () => `5511${Math.floor(100000000 + Math.random() * 899999999)}`;
const docs = (sent) => sent.filter((e) => e.type === "document");
const systemFor = async (mark) =>
  (await api(`/api/dev/ai-mock/v1/chat/completions?contains=${mark}`)).json?.system ?? "";

console.log("== Setup ==");
const cred = { email: "e2e@vocero.test", password: "password-e2e-123" };
let login = await api("/api/auth/sign-up/email", { method: "POST", body: JSON.stringify({ ...cred, name: "Operador E2E" }) });
if (!login.res.ok) login = await api("/api/auth/sign-in/email", { method: "POST", body: JSON.stringify(cred) });
ok("registro o login del operador", login.res.ok);
await api("/api/settings/whatsapp", {
  method: "PUT",
  body: JSON.stringify({ wabaId: "WABA-DUR", phoneNumberId: PN, token: "tok-dur" }),
});
const before = (await api("/api/agent/profile")).json?.profile;
await api("/api/agent/profile", {
  method: "PUT",
  body: JSON.stringify({ enabled: true, name: "Herminia", greeting: "¡Hola! Soy Herminia, de Andean Treks", languages: ["es", "en", "pt"], formality: "tu" }),
});

const pdf = readFileSync(new URL("../tests/fixtures/precios-e2e.pdf", import.meta.url));
const ids = [];
for (const [title, file] of [
  ["Pacote Arequipa, Puno e Cusco 8D-7N — Português", "8d.pt.pdf"],
  ["Paquete Cusco 7D-6N — Español", "7d.es.pdf"],
  ["Cusco Package 7D-6N — English", "7d.en.pdf"],
  ["Pacote Cusco 7D-6N — Português", "7d.pt.pdf"],
]) {
  const form = new FormData();
  form.set("file", new Blob([pdf], { type: "application/pdf" }), file);
  form.set("title", title);
  ids.push((await api("/api/catalog", { method: "POST", body: form })).json?.item?.id);
}
ok("cuatro itinerarios en el catálogo", ids.every(Boolean));

console.log("\n== 1. El texto del anuncio recibe su itinerario ==");
const a = newPhone();
await inbound(a, AD);
let sent = await waitSent(a, 2);
const doc = docs(sent)[0]?.body?.document;
ok("salen dos mensajes: el PDF y una pregunta", sent.length === 2 && sent[0]?.type === "document" && sent[1]?.type === "text", JSON.stringify(sent.map((e) => e.body)));
ok("el PDF es el de 7 días en portugués", doc?.filename === "7d.pt.pdf", doc?.filename);
ok("saluda como Herminia, en portugués", /Herminia/.test(doc?.caption ?? "") && /roteiro/.test(doc?.caption ?? ""), doc?.caption);
ok("la pregunta pide fecha y personas", /pessoas/.test(sent[1]?.body?.text?.body ?? ""), JSON.stringify(sent[1]?.body));

console.log("\n== 2. No se repite ==");
const M2 = `repite${S}`;
await inbound(a, `esse pacote de 7 dias e 6 noites é ótimo ${M2}`);
sent = await waitSent(a, 3);
ok("contesta sin volver a mandar el PDF", sent.length >= 3 && docs(sent).length === 1, JSON.stringify(sent.map((e) => e.type)));
ok("el modelo sabe qué archivo ya salió", (await systemFor(M2)).includes("ARCHIVOS QUE YA ENVIASTE"));

console.log("\n== 3. Con otra pregunta contesta el modelo y el PDF va igual ==");
const b = newPhone();
const M3 = `duvida${S}`;
await inbound(b, `Olá! O pacote de 7 dias e 6 noites inclui voos? ${M3}`);
sent = await waitSent(b, 2);
ok("PDF correcto", docs(sent)[0]?.body?.document?.filename === "7d.pt.pdf", JSON.stringify(sent.map((e) => e.body)));
ok("y la respuesta del modelo después", sent.some((e) => e.type === "text" && (e.body?.text?.body ?? "").length > 0));
ok("el prompt nombra el programa pedido", (await systemFor(M3)).includes("DURACIÓN PEDIDA: 7 días y 6 noches"));

console.log("\n== 4. En español va el español ==");
const c = newPhone();
await inbound(c, "Hola, quiero información del paquete de 7 días y 6 noches");
sent = await waitSent(c, 2);
ok("PDF en español", docs(sent)[0]?.body?.document?.filename === "7d.es.pdf", JSON.stringify(sent.map((e) => e.body)));

console.log("\n== 5. Una duración que no existe ==");
const d = newPhone();
const M5 = `doze${S}`;
await inbound(d, `Olá! Gostaria de saber mais sobre o pacote de 12 dias e 11 noites ${M5}`);
sent = await waitSent(d, 1);
const sys = await systemFor(M5);
ok("responde, sin mandar un PDF de otra duración", sent.length >= 1 && docs(sent).length === 0, JSON.stringify(sent.map((e) => e.body)));
ok("el modelo recibe que no existe y lo más cercano", sys.includes("NO hay un archivo con esa duración") && sys.includes("8D-7N"));

for (const id of ids) if (id) await api(`/api/catalog/${id}`, { method: "DELETE" });
if (before) {
  await api("/api/agent/profile", {
    method: "PUT",
    body: JSON.stringify({ enabled: before.enabled, name: before.name, greeting: before.greeting, languages: before.languages, formality: before.formality }),
  });
}
console.log(`\n${checks - failures}/${checks} checks en verde`);
process.exit(failures ? 1 : 0);
