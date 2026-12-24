#!/usr/bin/env node
/**
 * 029 — Self-test del asistente personal por MCP, contra la app viva
 * (`WA_WEB_EXT=on`, `ASISTENTE_MCP=on`).
 *
 * Prepara en la base una marca de prueba con transporte `web` que ninguna
 * extensión atiende (así nada sale por WhatsApp), tres contactos (normal,
 * envío directo y familia) y un token de su dueño. Un cliente MCP real
 * conversa con `/api/waweb/asistente`: lista herramientas, busca, lee,
 * envía con y sin confirmación, confirma dos veces, descarta, consulta el
 * estado y comprueba que la familia no existe. Al final borra todo.
 *
 *   node --env-file=.env scripts/asistente-selftest.mjs [organization_id]
 */
import { createHash, randomBytes } from "node:crypto";
import postgres from "postgres";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const BASE = process.env.APP_BASE_URL_TEST ?? "http://localhost:3100";
const sql = postgres(process.env.DATABASE_URL, { max: 1, onnotice: () => {} });
let failures = 0;
let passed = 0;
function ok(name, cond, detail = "") {
  if (cond) passed++;
  else failures++;
  console.log(`${cond ? "  ✓" : "  ✗"} ${name}${!cond && detail ? ` — ${detail}` : ""}`);
}

const tag = randomBytes(4).toString("hex");
const ids = {
  brand: `br_asist_${tag}`,
  token: `wwt_asist_${tag}`,
  normal: `ct_asist_n_${tag}`,
  direct: `ct_asist_d_${tag}`,
  family: `ct_asist_f_${tag}`,
};

async function pickOrg() {
  const wanted = process.argv[2];
  const [row] = wanted
    ? await sql`select m.organization_id, m.user_id from member m where m.organization_id = ${wanted} and m.role = 'owner' limit 1`
    : await sql`select m.organization_id, m.user_id from member m join waweb_license l on l.organization_id = m.organization_id where m.role = 'owner' limit 1`;
  if (!row) throw new Error("No hay una empresa con licencia de la extensión y dueño");
  return row;
}

async function setup(org) {
  const raw = `soci_wwt_${randomBytes(32).toString("base64url")}`;
  await sql`insert into brand (id, organization_id, name, slug, whatsapp_transport)
            values (${ids.brand}, ${org.organization_id}, ${"Prueba asistente " + tag}, ${"prueba-asistente-" + tag}, 'web')`;
  await sql`insert into wa_web_token (id, organization_id, brand_id, user_id, name, token_hash)
            values (${ids.token}, ${org.organization_id}, ${ids.brand}, ${org.user_id}, 'Self-test asistente',
                    ${createHash("sha256").update(raw).digest("hex")})`;
  const people = [
    [ids.normal, `Zulema Asistente ${tag}`, "51911000001", null, false],
    [ids.direct, `Zenón Directo ${tag}`, "51911000002", "cliente_amigo", true],
    [ids.family, `Zoila Familia ${tag}`, "51911000003", "familia", true],
  ];
  for (const [id, name, phone, relation, direct] of people) {
    await sql`insert into contact (id, organization_id, name, wa_identity, phone, relation, assistant_direct)
              values (${id}, ${org.organization_id}, ${name}, ${phone + tag}, ${phone}, ${relation}, ${direct})`;
    const conv = `cv_${id}`;
    await sql`insert into conversation (id, organization_id, brand_id, contact_id, ai_enabled, last_message_at)
              values (${conv}, ${org.organization_id}, ${ids.brand}, ${id}, false, now())`;
    await sql`insert into message (id, organization_id, conversation_id, direction, text, status, origin, created_at)
              values (${"msg_a_" + id}, ${org.organization_id}, ${conv}, 'in', 'Hola, ¿me pasas mi contraseña: abc123xyz?', 'delivered', 'operator', now() - interval '2 minutes'),
                     (${"msg_b_" + id}, ${org.organization_id}, ${conv}, 'out', 'weno, ya te mando', 'sent', 'manual', now() - interval '1 minute'),
                     (${"msg_c_" + id}, ${org.organization_id}, ${conv}, 'in', 'Ya, gracias', 'delivered', 'operator', now())`;
  }
  return raw;
}

async function cleanup() {
  await sql`delete from assistant_draft where brand_id = ${ids.brand}`;
  await sql`delete from waweb_outbox where brand_id = ${ids.brand}`;
  await sql`delete from conversation where brand_id = ${ids.brand}`;
  await sql`delete from contact where id in ${sql([ids.normal, ids.direct, ids.family])}`;
  await sql`delete from wa_web_token where id = ${ids.token}`;
  await sql`delete from brand where id = ${ids.brand}`;
}

async function connect(token) {
  const client = new Client({ name: "asistente-selftest", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(`${BASE}/api/waweb/asistente`), {
    requestInit: { headers: { authorization: `Bearer ${token}` } },
  });
  await client.connect(transport);
  return client;
}

async function call(client, name, args) {
  const res = await client.callTool({ name, arguments: args });
  const text = res.content?.[0]?.text ?? "";
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {}
  return { isError: Boolean(res.isError), text, data };
}

const org = await pickOrg();
console.log(`Asistente MCP — ${BASE} (empresa ${org.organization_id})`);
try {
  const token = await setup(org);

  console.log("1. Puerta");
  const bad = await fetch(`${BASE}/api/waweb/asistente`, { method: "POST", headers: { authorization: "Bearer soci_wwt_x" } });
  ok("token inválido → 401", bad.status === 401, `status ${bad.status}`);

  const client = await connect(token);
  const tools = (await client.listTools()).tools.map((t) => t.name).sort();
  ok("8 herramientas", tools.length === 8, tools.join(","));
  ok("instrucciones del servidor", /confirmar_envio/.test(client.getInstructions() ?? ""));

  console.log("2. Leer");
  const found = await call(client, "buscar_contacto", { consulta: tag });
  const names = (found.data ?? []).map((c) => c.contacto_id);
  ok("busca por nombre", names.includes(ids.normal) && names.includes(ids.direct), found.text);
  ok("la familia no aparece", !names.includes(ids.family));
  const byPhone = await call(client, "buscar_contacto", { consulta: "911000002" });
  ok("busca por dígitos", (byPhone.data ?? []).some((c) => c.contacto_id === ids.direct), byPhone.text);
  ok("teléfono solo con los últimos 4", (byPhone.data ?? [])[0]?.telefono === "…0002");
  const chat = await call(client, "leer_chat", { contacto_id: ids.normal });
  ok("lee el chat en orden", chat.data?.mensajes?.map((m) => m.de).join(",") === "contacto,yo,contacto", chat.text);
  ok("tacha la contraseña", chat.text.includes("[tachado]") && !chat.text.includes("abc123xyz"));
  const fam = await call(client, "leer_chat", { contacto_id: ids.family });
  ok("leer familia → not_found", fam.isError && fam.text.startsWith("not_found"), fam.text);
  const pend = await call(client, "chats_recientes", { pendientes: true, limite: 30 });
  const pendIds = (pend.data ?? []).map((c) => c.contacto_id);
  ok("pendientes sin familia", pendIds.includes(ids.normal) && !pendIds.includes(ids.family), pend.text.slice(0, 300));

  console.log("3. Enviar con confirmación");
  const draft = await call(client, "enviar_mensaje", { contacto_id: ids.normal, texto: "Hola Zulema, ¿me yapeas porfa?" });
  ok("sin envío directo → requiere_confirmacion", draft.data?.estado === "requiere_confirmacion", draft.text);
  const [{ n: queuedBefore }] = await sql`select count(*)::int as n from waweb_outbox where brand_id = ${ids.brand}`;
  ok("nada en la cola antes del sí", queuedBefore === 0);
  const confirmed = await call(client, "confirmar_envio", { borrador_id: draft.data?.borrador_id });
  ok("confirmar → en_cola", confirmed.data?.estado === "en_cola" && confirmed.data?.mensaje_id, confirmed.text);
  const again = await call(client, "confirmar_envio", { borrador_id: draft.data?.borrador_id });
  ok("confirmar dos veces envía una", again.data?.repetido === true && again.data?.mensaje_id === confirmed.data?.mensaje_id, again.text);
  const [{ n: queued }] = await sql`select count(*)::int as n from waweb_outbox where brand_id = ${ids.brand} and status = 'pendiente'`;
  ok("una fila en la cola", queued === 1, `filas ${queued}`);
  const status = await call(client, "estado_envio", { mensaje_id: confirmed.data?.mensaje_id });
  ok("estado en_cola, extensión desconectada", status.data?.estado === "en_cola" && status.data?.extension_conectada === false, status.text);

  console.log("4. Descartar y vencer");
  const d2 = await call(client, "enviar_mensaje", { contacto_id: ids.normal, texto: "otro texto" });
  const disc = await call(client, "descartar_borrador", { borrador_id: d2.data?.borrador_id });
  ok("descartar", disc.data?.estado === "descartado", disc.text);
  const late = await call(client, "confirmar_envio", { borrador_id: d2.data?.borrador_id });
  ok("confirmar descartado → expired", late.isError && late.text.startsWith("expired"), late.text);
  const d3 = await call(client, "enviar_mensaje", { contacto_id: ids.normal, texto: "vencido" });
  await sql`update assistant_draft set expires_at = now() - interval '1 minute' where id = ${d3.data?.borrador_id}`;
  const exp = await call(client, "confirmar_envio", { borrador_id: d3.data?.borrador_id });
  ok("confirmar vencido → expired", exp.isError && exp.text.startsWith("expired"), exp.text);
  const d4 = await call(client, "enviar_mensaje", { contacto_id: ids.normal, texto: "ahora es familia" });
  await sql`update contact set relation = 'familia' where id = ${ids.normal}`;
  const fam2 = await call(client, "confirmar_envio", { borrador_id: d4.data?.borrador_id });
  ok("pasó a familia mientras esperaba → no sale", fam2.isError && fam2.text.startsWith("not_found"), fam2.text);
  await sql`update contact set relation = null where id = ${ids.normal}`;

  console.log("5. Envío directo y límites");
  const direct = await call(client, "enviar_mensaje", { contacto_id: ids.direct, texto: "Zenón, ya te yapeo" });
  ok("envío directo → en_cola sin borrador", direct.data?.estado === "en_cola", direct.text);
  const famSend = await call(client, "enviar_mensaje", { contacto_id: ids.family, texto: "hola" });
  ok("a la familia no se envía", famSend.isError && famSend.text.startsWith("not_found"), famSend.text);
  const empty = await call(client, "enviar_mensaje", { contacto_id: ids.direct, texto: "   " });
  ok("texto vacío → invalid", empty.isError, empty.text);
  const [{ n: total }] = await sql`select count(*)::int as n from waweb_outbox where brand_id = ${ids.brand}`;
  ok("en la cola solo los dos envíos válidos", total === 2, `filas ${total}`);

  console.log("6. Redactar (usa el modelo de la empresa)");
  const red = await call(client, "redactar_mensaje", { contacto_id: ids.normal, instruccion: "dile que me yapee lo de la billetera" });
  console.log(red.isError ? `  · sin redacción: ${red.text}` : `  · borrador: ${red.data?.texto}`);
  ok("redactar responde texto o un error claro", red.isError ? /invalid|IA/.test(red.text) : typeof red.data?.texto === "string" && red.data.texto.length > 2 && !red.data.texto.startsWith("{"), red.text);

  await client.close();
} catch (err) {
  failures++;
  console.error("  ✗ excepción:", err instanceof Error ? err.message : err);
} finally {
  await cleanup();
  await sql.end();
}
console.log(`\n${passed} ok, ${failures} fallidas`);
process.exit(failures ? 1 : 0);
