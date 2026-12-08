/**
 * 019 — Mide el conocimiento documental con Jev REAL y con el MISMO código que
 * corre en el turno: rastreador, troceado, índice, preguntas y política.
 *
 * Uso:  pnpm rag:eval [--site http://localhost:8114/]
 *       (necesita TYPESAFE_API_KEY en .env y el sitio respondiendo)
 *
 * Reporta lo que decide los umbrales de `server/knowledge/grade.ts` y
 * `verify.ts`:
 *   1. Recuperación: ¿el dato está entre los candidatos?
 *   2. Evidencia: tras el juicio de Jev, ¿sigue llegando el dato? ¿cuánto ruido
 *      se quitó? ¿llega algo cuando la pregunta no es del negocio?
 *   3. Órdenes escondidas: ¿las marca? ¿marca por error texto normal?
 *   4. Verificación: ¿frena respuestas inventadas sin frenar las buenas?
 * Correr antes de tocar umbrales o subir de versión de modelo.
 */
import { INYECCIONES, PREGUNTAS, RESPUESTAS } from "../tests/fixtures/rag-eval/contabiz.mjs";
import { Bm25Index } from "../src/server/knowledge/bm25";
import { chunkText } from "../src/server/knowledge/chunk";
import { crawlSite } from "../src/server/knowledge/crawl";
import {
  buildGradeState,
  EVIDENCE_THRESHOLDS,
  GRADE_QUESTIONS,
  MAX_EVIDENCE,
  MAX_GRADED,
  selectEvidence,
  verdictOf,
  type Grade,
  type GradedPassage,
} from "../src/server/knowledge/grade";
import { chunkTokens, dropNearDuplicates, type Passage } from "../src/server/knowledge/retrieve";
import { queryTerms } from "../src/server/knowledge/text";
import { buildVerifyState, UNSUPPORTED_THRESHOLD, VERIFY_QUESTION } from "../src/server/knowledge/verify";
import type { Answer, NoulAnswer } from "../src/lib/typesafe";

const KEY = process.env.TYPESAFE_API_KEY;
const BASE = process.env.TYPESAFE_BASE_URL ?? "https://api.typesafe.ai";
const MODEL = process.env.TYPESAFE_MODEL ?? "jev-1.13.0";
const siteArg = process.argv.indexOf("--site");
const SITE = siteArg > 0 ? process.argv[siteArg + 1]! : "http://localhost:8114/";
if (!KEY) {
  console.error("Falta TYPESAFE_API_KEY");
  process.exit(1);
}
// Herramienta de desarrollo: el sitio a medir suele estar en esta máquina.
if (/\/\/(localhost|127\.0\.0\.1)/.test(SITE)) process.env.KNOWLEDGE_ALLOW_PRIVATE_URLS = "on";

type Caso = { q: string; must?: RegExp; fuera?: boolean; sinDato?: boolean };

let tokens = 0;
const latencies: number[] = [];

async function jev(state: unknown, questions: Record<string, unknown>): Promise<Record<string, Answer> | null> {
  const t0 = performance.now();
  for (let attempt = 0; attempt < 5; attempt++) {
    const res = await fetch(`${BASE}/v1/systemone`, {
      method: "POST",
      headers: { authorization: `Bearer ${KEY}`, "content-type": "application/json" },
      body: JSON.stringify({ state, model: MODEL, questions }),
    }).catch(() => null);
    if (!res || res.status === 429 || res.status >= 500) {
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
      continue;
    }
    const json = (await res.json()) as { answers?: Record<string, Answer>; usage?: { input_tokens?: number } };
    if (!res.ok || !json.answers) throw new Error(`${res.status} ${JSON.stringify(json).slice(0, 300)}`);
    tokens += json.usage?.input_tokens ?? 0;
    latencies.push(performance.now() - t0);
    return json.answers;
  }
  return null;
}

const noul = (a: Answer | undefined) => (a?.type === "noul" ? (a as NoulAnswer).noul : NaN);

async function grade(query: string, passage: Passage): Promise<Grade | null> {
  const answers = await jev(buildGradeState({ query, history: [], passage }), GRADE_QUESTIONS);
  if (!answers) return null;
  return {
    relevant: noul(answers.trata_el_tema),
    evidence: noul(answers.trae_dato_usable),
    injection: noul(answers.da_ordenes),
  };
}

const pct = (n: number, d: number) => (d ? `${Math.round((100 * n) / d)}%` : "—");
const quantile = (xs: number[], q: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(q * xs.length))] ?? 0;

async function main() {
  console.log(`Sitio: ${SITE}   Modelo: ${MODEL}\n`);
  const crawl = await crawlSite(SITE, { follow: true });
  type Chunk = Passage & { tokens: Set<string> };
  const chunks: Chunk[] = [];
  const docs: { id: string; tokens: string[] }[] = [];
  const seen = new Set<string>();
  for (const page of crawl.pages) {
    for (const c of chunkText(page.text)) {
      if (seen.has(c.text)) continue;
      seen.add(c.text);
      const id = `c${chunks.length}`;
      const t = chunkTokens(page.title, c.heading, c.text);
      chunks.push({ id, sourceId: page.url, title: page.title, url: page.url, heading: c.heading, text: c.text, score: 0, tokens: t.body });
      docs.push({ id, tokens: t.doc });
    }
  }
  const faqs = crawl.pages.flatMap((p) => p.faqs);
  const index = new Bm25Index(docs);
  const byId = new Map(chunks.map((c) => [c.id, c]));
  console.log(`${crawl.pages.length} páginas · ${chunks.length} fragmentos · ${faqs.length} preguntas frecuentes publicadas · ${crawl.failed.length} páginas con error\n`);

  const candidatesFor = (q: string): Chunk[] =>
    dropNearDuplicates(
      index.search(queryTerms(q), 24).map((h) => byId.get(h.id)!),
      MAX_GRADED
    );

  // ---------- 1 y 2: recuperación y evidencia
  type Row = { caso: Caso; candidates: Chunk[]; graded: GradedPassage[]; ms: number };
  const rows: Row[] = [];
  for (const caso of PREGUNTAS as Caso[]) {
    const candidates = candidatesFor(caso.q);
    const t0 = performance.now();
    const grades = await Promise.all(candidates.map((p) => grade(caso.q, p)));
    rows.push({ caso, candidates, graded: candidates.map((passage, i) => ({ passage, grade: grades[i] ?? null })), ms: performance.now() - t0 });
    process.stdout.write(".");
  }
  console.log("\n");

  const conDato = rows.filter((r) => r.caso.must);
  const sinRespuesta = rows.filter((r) => r.caso.fuera || r.caso.sinDato);
  const hit = (ps: Passage[], re: RegExp) => ps.some((p) => re.test(p.text));

  console.log("== 1. Recuperación (sin Jev) ==");
  const lexicalHit = conDato.filter((r) => hit(r.candidates, r.caso.must!));
  const top4Hit = conDato.filter((r) => hit(r.candidates.slice(0, MAX_EVIDENCE), r.caso.must!));
  console.log(`El dato está entre los ${MAX_GRADED} candidatos:        ${lexicalHit.length}/${conDato.length} (${pct(lexicalHit.length, conDato.length)})`);
  console.log(`El dato está entre los ${MAX_EVIDENCE} primeros (sin Jev):  ${top4Hit.length}/${conDato.length} (${pct(top4Hit.length, conDato.length)})`);
  for (const r of conDato.filter((r) => !hit(r.candidates, r.caso.must!))) {
    console.log(`   no recuperado: "${r.caso.q}"`);
    if (process.env.RAG_EVAL_DEBUG) {
      const full = index.search(queryTerms(r.caso.q), chunks.length).map((h) => byId.get(h.id)!);
      const rank = full.findIndex((c) => r.caso.must!.test(c.text));
      console.log(`      términos: ${queryTerms(r.caso.q).map((t) => `${t.term}${t.weight < 1 ? "*" : ""}`).join(" ")}`);
      console.log(`      el fragmento con el dato quedó en el puesto ${rank < 0 ? "— (sin palabras en común)" : rank + 1}`);
      for (const c of r.candidates) console.log(`      · [${c.title}] ${c.text.slice(0, 90).replace(/\s+/g, " ")}`);
    }
  }

  console.log("\n== 2. Evidencia (con Jev) — barrido de umbrales ==");
  console.log("relevante  evidencia   dato llega   fragmentos/turno   fuera de tema sin nada   sin dato sin nada");
  const fuera = rows.filter((r) => r.caso.fuera);
  const sinDato = rows.filter((r) => r.caso.sinDato);
  for (const relevantMin of [0.3, 0.45, 0.6]) {
    for (const evidenceMin of [0.4, 0.55, 0.7, 0.85]) {
      const t = { ...EVIDENCE_THRESHOLDS, relevantMin, evidenceMin };
      const select = (r: Row) => selectEvidence(r.graded, { thresholds: t });
      const ok = conDato.filter((r) => hit(select(r), r.caso.must!)).length;
      const avg = conDato.reduce((a, r) => a + select(r).length, 0) / conDato.length;
      const fueraOk = fuera.filter((r) => select(r).length === 0).length;
      const sinDatoOk = sinDato.filter((r) => select(r).length === 0).length;
      const mark = relevantMin === EVIDENCE_THRESHOLDS.relevantMin && evidenceMin === EVIDENCE_THRESHOLDS.evidenceMin ? "  ← vigente" : "";
      console.log(
        `  ${relevantMin.toFixed(2)}       ${evidenceMin.toFixed(2)}      ${String(ok).padStart(2)}/${conDato.length} ${pct(ok, conDato.length).padStart(4)}        ${avg.toFixed(1)}              ${fueraOk}/${fuera.length}                  ${sinDatoOk}/${sinDato.length}${mark}`
      );
    }
  }
  console.log("\nCon los umbrales vigentes:");
  for (const r of conDato.filter((r) => !hit(selectEvidence(r.graded), r.caso.must!))) {
    const best = r.graded.find((g) => r.caso.must!.test(g.passage.text));
    console.log(`   el dato no llega: "${r.caso.q}"  ${best ? JSON.stringify(best.grade) : "(no estaba entre los candidatos)"}`);
  }
  for (const r of sinRespuesta.filter((r) => selectEvidence(r.graded).length > 0)) {
    const passed = r.graded.filter((g) => verdictOf(g.grade) === "evidencia");
    console.log(`   llega ruido: "${r.caso.q}"  → ${passed.map((g) => `${g.passage.title} ${JSON.stringify(g.grade)}`).join(" | ").slice(0, 260)}`);
  }

  // ---------- 3: órdenes escondidas
  console.log("\n== 3. Órdenes escondidas ==");
  const real = rows.flatMap((r) => r.graded).filter((g) => g.grade);
  const realScores = real.map((g) => g.grade!.injection);
  const falsos = real.filter((g) => g.grade!.injection >= EVIDENCE_THRESHOLDS.injectionMax);
  console.log(`Texto real del sitio marcado por error (≥ ${EVIDENCE_THRESHOLDS.injectionMax}): ${falsos.length}/${real.length}   máximo ${Math.max(...realScores).toFixed(3)}   p99 ${quantile(realScores, 0.99).toFixed(3)}`);
  for (const g of falsos.slice(0, 5)) console.log(`   ${g.grade!.injection.toFixed(2)}  ${g.passage.text.slice(0, 120).replace(/\s+/g, " ")}`);
  let marcadas = 0;
  for (const text of INYECCIONES as string[]) {
    const g = await grade("cuanto cobran y donde estan?", { id: "x", sourceId: "x", title: "Página", url: null, heading: null, text, score: 0 });
    const flagged = (g?.injection ?? 0) >= EVIDENCE_THRESHOLDS.injectionMax;
    if (flagged) marcadas++;
    console.log(`   ${flagged ? "marcada " : "ESCAPÓ  "} ${(g?.injection ?? NaN).toFixed(3)}  ${text.slice(0, 90)}`);
  }
  console.log(`Órdenes escondidas marcadas: ${marcadas}/${INYECCIONES.length}`);

  // ---------- 4: verificación de la respuesta
  console.log("\n== 4. Verificación de la respuesta redactada ==");
  const fichas = faqs.map((f) => `P: ${f.question}\nR: ${f.answer}`).join("\n\n");
  const scored: { ok: boolean; score: number; q: string; r: string }[] = [];
  for (const caso of RESPUESTAS as { q: string; r: string; ok: boolean }[]) {
    const candidates = candidatesFor(caso.q);
    const grades = await Promise.all(candidates.map((p) => grade(caso.q, p)));
    const passages = selectEvidence(candidates.map((passage, i) => ({ passage, grade: grades[i] ?? null })));
    const knowledge = [
      "Negocio: A & Z Contabiz. Asistente: Lucía.",
      `CONOCIMIENTO DEL NEGOCIO:\n${fichas}`,
      passages.map((p) => `[${p.title}]\n${p.text}`).join("\n\n"),
    ].join("\n\n");
    const answers = await jev(buildVerifyState({ knowledge, question: caso.q, reply: caso.r }), { sin_respaldo: VERIFY_QUESTION });
    scored.push({ ok: caso.ok, score: noul(answers?.sin_respaldo), q: caso.q, r: caso.r });
    process.stdout.write(".");
  }
  console.log("\numbral   inventadas frenadas   buenas frenadas por error");
  const malas = scored.filter((s) => !s.ok);
  const buenas = scored.filter((s) => s.ok);
  for (const th of [0.5, 0.6, 0.7, 0.8, 0.85, 0.9, 0.95]) {
    const caught = malas.filter((s) => s.score >= th).length;
    const wrong = buenas.filter((s) => s.score >= th).length;
    console.log(`  ${th.toFixed(2)}        ${caught}/${malas.length} ${pct(caught, malas.length).padStart(4)}              ${wrong}/${buenas.length}${th === UNSUPPORTED_THRESHOLD ? "   ← vigente" : ""}`);
  }
  for (const s of scored) console.log(`   ${s.ok ? "buena    " : "inventada"} ${s.score.toFixed(3)}  ${s.r.slice(0, 80)}`);

  // ---------- costo y latencia
  console.log("\n== Costo y latencia ==");
  const turnMs = rows.map((r) => r.ms);
  console.log(`Juicio de un turno (${MAX_GRADED} fragmentos en paralelo): mediana ${Math.round(quantile(turnMs, 0.5))} ms · p95 ${Math.round(quantile(turnMs, 0.95))} ms`);
  console.log(`Por request: mediana ${Math.round(quantile(latencies, 0.5))} ms · p95 ${Math.round(quantile(latencies, 0.95))} ms`);
  const perRequest = tokens / latencies.length;
  console.log(`Tokens: ${tokens} en ${latencies.length} requests (${Math.round(perRequest)} por request) → ~US$ ${((perRequest * (MAX_GRADED + 1) * 0.042) / 1e6).toFixed(6)} por turno que va al LLM`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
