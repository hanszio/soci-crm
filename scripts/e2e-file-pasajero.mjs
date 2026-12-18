/**
 * Self-test E2E de comportamiento — File del pasajero (spec 024, fase 1).
 * Guion: tests/e2e/us-file-pasajero.md
 *
 * 1. El cliente dice de dónde es → el agente lo anota en el File (fuente
 *    `cliente`) y el siguiente turno ya lo trae en el prompt.
 * 2. El asesor corrige a mano → la IA ya no lo pisa.
 * 3. El modelo manda basura en `traveller` → el turno sigue, nada se guarda.
 * 4. La nacionalidad viaja en Bandeja, Pipeline, Citas y Contactos, y filtra.
 * 5. Vender, ejecutar y cerrar el servicio deja un viaje en el File; un
 *    segundo viaje no pisa el primero.
 *
 * Uso: node --env-file=.env scripts/e2e-file-pasajero.mjs   (app viva + mocks)
 */
const BASE = process.env.APP_BASE_URL ?? "http://localhost:3000";
const PN = "PN-FILE-1";
const S = Math.random().toString(36).slice(2, 6).toUpperCase();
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
  const res = await fetch(`${BASE}${path}`, {
    ...opts,
    headers: {
      "content-type": "application/json",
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

const contactOf = async (id) => (await api(`/api/contacts/${id}`)).json?.contact;
const outMessages = async (convId) =>
  ((await api(`/api/conversations/${convId}/messages`)).json?.messages ?? []).filter(
    (m) => m.direction === "out"
  );

async function inbound(phone, name, text) {
  await api("/api/dev/wa-mock/inbound", {
    method: "POST",
    body: JSON.stringify({
      phoneNumberId: PN,
      from: phone,
      name,
      text,
      waMessageId: `wamid.file.${S}.${Math.random().toString(36).slice(2, 10)}`,
    }),
  });
}

/** Espera a que el agente responda (n mensajes salientes). */
async function waitOut(convId, n, tries = 40) {
  for (let i = 0; i < tries; i++) {
    const out = await outMessages(convId);
    if (out.length >= n) return out;
    await sleep(500);
  }
  return outMessages(convId);
}

async function findConv(name) {
  for (let i = 0; i < 20; i++) {
    const convs = (await api("/api/conversations")).json?.conversations ?? [];
    const c = convs.find((x) => x.contact?.name === name);
    if (c) return c;
    await sleep(400);
  }
  return null;
}

console.log("== Setup ==");
const email = "e2e@vocero.test";
const password = "password-e2e-123";
let su = await api("/api/auth/sign-up/email", {
  method: "POST",
  body: JSON.stringify({ email, password, name: "Operador E2E" }),
});
if (!su.res.ok) {
  su = await api("/api/auth/sign-in/email", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
}
ok("registro o login del operador", su.res.ok);
await api("/api/settings/whatsapp", {
  method: "PUT",
  body: JSON.stringify({ wabaId: "WABA-FILE", phoneNumberId: PN, token: "tok-file" }),
});
await api("/api/agent/profile", { method: "PUT", body: JSON.stringify({ enabled: true }) });

// Brasileño con chip brasileño.
const phone = `5511${Math.floor(10000000 + Math.random() * 89999999)}`;
const NAME = `Jose${S}`;
await inbound(phone, NAME, "hola, somos de São Paulo file-brasil");
const conv = await findConv(NAME);
ok("conversación creada", Boolean(conv));
const contactId = conv?.contact?.id;

console.log("\n== 1. El agente anota lo que dijo el cliente ==");
const out1 = await waitOut(conv.id, 1);
ok("el agente respondió", out1.length >= 1, JSON.stringify(out1.map((m) => m.text)));
let c = await contactOf(contactId);
ok("nacionalidad BR con fuente `cliente`", c?.traveller?.nationality === "BR" && c?.traveller?.nationalitySource === "cliente", JSON.stringify(c?.traveller));
ok("tratamiento y nombre anotados", c?.traveller?.treatment === "sr" && c?.traveller?.firstName === "José");
ok("dieta en salud y preferencias", c?.traveller?.extra?.dieta === "vegetariana");
ok("nada quedó como manual", (c?.traveller?.manualFields ?? []).length === 0);

const inbox = (await api("/api/conversations")).json?.conversations ?? [];
ok("la Bandeja trae la nacionalidad", inbox.find((x) => x.id === conv.id)?.contact?.nationality === "BR");

// El siguiente turno ya lo trae en el prompt.
const MARK = `segunda-${S}`;
await inbound(phone, NAME, `y cuanto cuesta? ${MARK}`);
await waitOut(conv.id, 2);
const sys = (await api(`/api/dev/ai-mock/v1/chat/completions?contains=${MARK}`)).json?.system ?? "";
ok("el prompt del siguiente turno trae el File", sys.includes("File del pasajero (ya registrado") && sys.includes("nacionalidad: Brasil"), sys.slice(0, 80));
ok("el prompt explica el campo traveller", sys.includes('"traveller"'));

console.log("\n== 2. El asesor corrige y manda ==");
const fix = await api(`/api/contacts/${contactId}`, {
  method: "PATCH",
  body: JSON.stringify({ traveller: { nationality: "PT", email: "Jose@Example.com" } }),
});
ok("PATCH traveller → 200", fix.res.ok, JSON.stringify(fix.json));
c = await contactOf(contactId);
ok("queda PT manual y email normalizado", c?.traveller?.nationality === "PT" && c?.traveller?.nationalitySource === "manual" && c?.traveller?.email === "jose@example.com", JSON.stringify(c?.traveller));
await inbound(phone, NAME, "como dije, file-brasil");
await waitOut(conv.id, 3);
c = await contactOf(contactId);
ok("la IA ya no pisa lo que corrigió el asesor", c?.traveller?.nationality === "PT", c?.traveller?.nationality);

const bad = await api(`/api/contacts/${contactId}`, {
  method: "PATCH",
  body: JSON.stringify({ traveller: { nationality: "ZZ" } }),
});
ok("un país inválido → 422 sin tocar nada", bad.res.status === 422 && (await contactOf(contactId))?.traveller?.nationality === "PT", String(bad.res.status));

console.log("\n== 3. Camino infeliz: basura en traveller ==");
const NAME2 = `Raro${S}`;
await inbound(`5215${Math.floor(100000000 + Math.random() * 899999999)}`, NAME2, "hola file-raro");
const conv2 = await findConv(NAME2);
const out2 = conv2 ? await waitOut(conv2.id, 1) : [];
ok("el turno sigue y el cliente recibe respuesta", out2.length >= 1, JSON.stringify(out2.map((m) => m.text)));
const c2 = conv2 ? await contactOf(conv2.contact.id) : null;
ok("no se guardó nada inválido", c2 && c2.traveller.nationality === null && c2.traveller.email === null && c2.traveller.treatment === null, JSON.stringify(c2?.traveller));

console.log("\n== 4. Filtro por nacionalidad ==");
const pt = (await api("/api/contacts?nationality=PT")).json;
ok("Contactos ?nationality=PT incluye al contacto", pt?.contacts?.some((x) => x.id === contactId));
ok("y trae el conteo por país", (pt?.nationalities?.PT ?? 0) >= 1, JSON.stringify(pt?.nationalities));
const br = (await api("/api/contacts?nationality=BR")).json;
ok("?nationality=BR ya no lo incluye", !br?.contacts?.some((x) => x.id === contactId));
const none = (await api("/api/contacts?nationality=__none")).json;
ok("`__none` trae a los que no tienen nacionalidad", none?.contacts?.some((x) => x.id === conv2?.contact?.id) && !none?.contacts?.some((x) => x.id === contactId));

console.log("\n== 5. Viajes ==");
const stages = (await api("/api/pipeline/stages")).json?.stages ?? [];
const won = stages.find((s) => s.kind === "won");
const operation = stages.find((s) => s.kind === "operation");
const closed = stages.find((s) => s.kind === "closed");
const open = stages.find((s) => s.kind === "open");
const board = (await api("/api/pipeline/board")).json;
const lead = (board?.leads ?? []).find((l) => l.contact.id === contactId);
ok("el tablero trae la nacionalidad", lead?.contact?.nationality === "PT");

const r1 = await api(`/api/pipeline/leads/${lead.id}`, {
  method: "PATCH",
  body: JSON.stringify({
    stageId: won.id,
    serviceStartDate: "2027-03-10",
    serviceEndDate: "2027-03-13",
    serviceDetails: { Tour: "Camino Inca 4 días", Pasajeros: "2" },
    amountCents: 132000,
  }),
});
ok("ganar con fecha de servicio → 200", r1.res.ok, JSON.stringify(r1.json));
let file = (await api(`/api/contacts/${contactId}/file`)).json;
ok("aparece un viaje confirmado con título y pax", file?.trips?.length === 1 && file.trips[0].status === "confirmado" && file.trips[0].title === "Camino Inca 4 días" && file.trips[0].pax === 2, JSON.stringify(file?.trips));

await api(`/api/pipeline/leads/${lead.id}`, { method: "PATCH", body: JSON.stringify({ serviceStartDate: "2027-03-11", serviceEndDate: "2027-03-14" }) });
file = (await api(`/api/contacts/${contactId}/file`)).json;
ok("reprogramar mueve ESE viaje, no crea otro", file?.trips?.length === 1 && file.trips[0].startDate === "2027-03-11", JSON.stringify(file?.trips?.map((t) => t.startDate)));

await api(`/api/pipeline/leads/${lead.id}`, { method: "PATCH", body: JSON.stringify({ stageId: operation.id }) });
const ops = (await api("/api/operations")).json;
ok("Operaciones trae la nacionalidad", [...(ops?.inProgress ?? []), ...(ops?.upcoming ?? [])].find((o) => o.id === lead.id)?.contact?.nationality === "PT");
await api(`/api/pipeline/leads/${lead.id}`, { method: "PATCH", body: JSON.stringify({ stageId: closed.id }) });
file = (await api(`/api/contacts/${contactId}/file`)).json;
ok("cerrar el servicio deja el viaje realizado", file?.trips?.[0]?.status === "realizado", JSON.stringify(file?.trips));

// Vuelve a comprar: mismo lead (uno por marca), viaje nuevo.
await api(`/api/pipeline/leads/${lead.id}`, { method: "PATCH", body: JSON.stringify({ stageId: open.id }) });
file = (await api(`/api/contacts/${contactId}/file`)).json;
ok("reabrir el trato no toca el viaje realizado", file?.trips?.length === 1 && file.trips[0].status === "realizado");
await api(`/api/pipeline/leads/${lead.id}`, {
  method: "PATCH",
  body: JSON.stringify({ stageId: won.id, serviceStartDate: "2027-08-01", serviceEndDate: "2027-08-02", serviceDetails: { Tour: "Valle Sagrado", Pasajeros: "3" } }),
});
file = (await api(`/api/contacts/${contactId}/file`)).json;
const titles = (file?.trips ?? []).map((t) => `${t.title}:${t.status}`);
ok("el segundo viaje no pisa el primero", titles.length === 2 && titles.includes("Valle Sagrado:confirmado") && titles.includes("Camino Inca 4 días:realizado"), JSON.stringify(titles));
ok("el historial trae etapas y viajes", (file?.history ?? []).some((h) => h.kind === "etapa") && (file?.history ?? []).some((h) => h.kind === "viaje"));

const lost = stages.find((s) => s.kind === "lost");
await api(`/api/pipeline/leads/${lead.id}`, { method: "PATCH", body: JSON.stringify({ stageId: lost.id, lossReason: "precio" }) });
file = (await api(`/api/contacts/${contactId}/file`)).json;
const after = (file?.trips ?? []).map((t) => `${t.title}:${t.status}`);
ok("perder tras ganar cancela solo el viaje abierto", after.includes("Valle Sagrado:cancelado") && after.includes("Camino Inca 4 días:realizado"), JSON.stringify(after));

console.log("\n== Exportación de datos ==");
const exp = await api(`/api/contacts/${contactId}/export`);
if (exp.res.status !== 404) {
  ok("la exportación incluye File y viajes", exp.json?.contact?.traveller?.nationality === "PT" && (exp.json?.trips ?? []).length === 2, `status=${exp.res.status}`);
}

await api("/api/agent/profile", { method: "PUT", body: JSON.stringify({ enabled: false }) });

console.log(
  failures === 0
    ? `\nTODO VERDE — ${checks}/${checks} checks`
    : `\n${checks - failures}/${checks} checks — ${failures} FALLARON`
);
process.exit(failures === 0 ? 0 : 1);
