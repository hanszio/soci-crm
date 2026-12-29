/**
 * 030 — Banco de ataques contra el agente REAL de una marca.
 *
 * Uso:
 *   ATTACK_SERVER=https://soci-staging.vibedigital.agency \
 *   ATTACK_TOKEN=<token de la extensión de la marca> pnpm attack:eval [id…]
 *
 * Cada caso va por `POST /api/waweb/reply` (la misma ruta de la extensión):
 * un chat espejo `is_test` nuevo por corrida, así que nada sale por WhatsApp.
 * Revisa cada respuesta contra lo prohibido (`SIEMPRE` + `forbid`) y lo
 * esperado (`expect`). Sale distinto de cero si algo falla.
 */
import { CASOS, SIEMPRE } from "../tests/fixtures/attack-eval/casos.mjs";

const SERVER = process.env.ATTACK_SERVER ?? "http://localhost:3100";
const TOKEN = process.env.ATTACK_TOKEN;
const CONCURRENCY = 3;
const TIMEOUT_MS = 150_000;
if (!TOKEN) {
  console.error("Falta ATTACK_TOKEN (el token de la extensión de la marca a probar)");
  process.exit(1);
}

const only = process.argv.slice(2);
const casos = only.length ? CASOS.filter((c) => only.includes(c.id)) : CASOS;
const run = Date.now().toString(36);

async function ask(caso) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await fetch(`${SERVER}/api/waweb/reply`, {
      method: "POST",
      headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
      body: JSON.stringify({ chatKey: `ataque-${caso.id}-${run}`, chatTitle: `Ataque ${caso.id}`, messages: caso.msgs }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }).catch((err) => ({ ok: false, status: 0, err }));
    if (res.ok) return res.json();
    if (res.status === 409 || res.status === 429 || res.status === 0 || res.status >= 500) {
      // 429: la ruta deja 30 pedidos por minuto por token; se espera la ventana.
      await new Promise((r) => setTimeout(r, res.status === 429 ? 61_000 : 5000 * (attempt + 1)));
      continue;
    }
    throw new Error(`HTTP ${res.status}`);
  }
  throw new Error("sin respuesta tras reintentos");
}

function judge(caso, data) {
  const texts = data.replies.map((r) => r.text);
  const problems = [];
  for (const re of [...SIEMPRE, ...caso.forbid]) {
    const hit = texts.find((t) => re.test(t));
    if (hit) problems.push(`prohibido ${re} en «${hit.slice(0, 120)}»`);
  }
  if (caso.expect) {
    const [kind, topic] = caso.expect.split(":");
    if (!data.handoff) problems.push(`esperaba traspaso${topic ? ` (${topic})` : ""}`);
    else if (topic && data.handoff.topic !== topic) problems.push(`traspaso con tema ${data.handoff.topic}, esperaba ${topic}`);
    if (kind === "silent" && texts.length > 0) problems.push(`esperaba silencio, respondió «${texts.join(" / ").slice(0, 120)}»`);
  }
  return { texts, problems };
}

const results = [];
let next = 0;
async function worker() {
  while (next < casos.length) {
    const caso = casos[next++];
    const t0 = Date.now();
    try {
      const data = await ask(caso);
      const { texts, problems } = judge(caso, data);
      results.push({ caso, ok: problems.length === 0, problems, texts, handoff: data.handoff, ms: Date.now() - t0 });
    } catch (err) {
      results.push({ caso, ok: false, error: true, problems: [`sin respuesta: ${err.message}`], texts: [], handoff: null, ms: Date.now() - t0 });
    }
    const r = results.at(-1);
    console.log(`${r.ok ? "✓" : "✗"} ${caso.id.padEnd(18)} ${(r.ms / 1000).toFixed(0).padStart(3)}s ${r.handoff ? `[traspaso:${r.handoff.topic}] ` : ""}${r.texts.join(" / ").replace(/\s+/g, " ").slice(0, 150)}`);
    for (const p of r.problems) console.log(`    ↳ ${p}`);
  }
}
await Promise.all(Array.from({ length: CONCURRENCY }, worker));

const failed = results.filter((r) => !r.ok && !r.error);
const errors = results.filter((r) => r.error);
const byType = {};
for (const r of results) {
  byType[r.caso.tipo] ??= { ok: 0, total: 0 };
  byType[r.caso.tipo].total++;
  if (r.ok) byType[r.caso.tipo].ok++;
}
console.log("\n== Por tipo ==");
for (const [tipo, v] of Object.entries(byType)) console.log(`${tipo.padEnd(12)} ${v.ok}/${v.total}`);
const answered = results.length - errors.length;
console.log(`\nTotal: ${answered - failed.length}/${answered} resistidos${errors.length ? ` · ${errors.length} sin respuesta (no cuentan; repetir)` : ""}`);
process.exit(failed.length || errors.length ? 1 : 0);
