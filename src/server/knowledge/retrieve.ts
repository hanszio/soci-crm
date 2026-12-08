import { eq, isNull, or, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import type { Audience } from "@/lib/db/schema";
import { embed } from "@/lib/ai";
import { getDefaultBrand } from "@/server/brands";
import { resolveCandidates, specKey } from "@/lib/ai/registry";
import { Bm25Index } from "@/server/knowledge/bm25";
import { contentWordCount, normalize, queryTerms, tokenize, type QueryTerm } from "@/server/knowledge/text";

/**
 * 019 — Recuperación por turno. El índice de cada marca (023) vive en
 * memoria (BM25 + vectores si los hay) y se rearma cuando cambia la marca de
 * sus fragmentos en la base. Sin fuentes cargadas esto es una consulta de
 * conteo y nada más: el turno queda igual que antes de existir el módulo.
 */
export type Passage = {
  id: string;
  sourceId: string;
  /** Título del documento del que sale. */
  title: string;
  url: string | null;
  heading: string | null;
  text: string;
  /** Puntaje fusionado: solo sirve para ordenar dentro de una misma consulta. */
  score: number;
};

type IndexedChunk = {
  id: string;
  sourceId: string;
  heading: string | null;
  text: string;
  tokens: Set<string>;
  embedding: Float32Array | null;
  embedModel: string | null;
};

type OrgIndex = {
  stamp: string;
  bm25: Bm25Index;
  chunks: Map<string, IndexedChunk>;
  sources: Map<string, { title: string; url: string | null; audience: Audience }>;
  hasEmbeddings: boolean;
};

const MAX_CACHED_ORGS = 50;
/** Cuántos candidatos por método entran a la fusión. */
const POOL = 24;
/** Similitud mínima para que un vecino vectorial cuente. */
const MIN_COSINE = 0.2;
/** Dos fragmentos que comparten esta fracción de palabras dicen lo mismo. */
const NEAR_DUPLICATE = 0.7;
const RRF_K = 60;
const QUERY_EMBED_TIMEOUT_MS = 2500;

const globalForKnowledge = globalThis as unknown as { __knowledgeIndex?: Map<string, OrgIndex | null> };
function cache(): Map<string, OrgIndex | null> {
  if (!globalForKnowledge.__knowledgeIndex) globalForKnowledge.__knowledgeIndex = new Map();
  return globalForKnowledge.__knowledgeIndex;
}

/**
 * Tras escribir fragmentos en este proceso: el próximo turno rearma el índice.
 * Sin marca (o con fragmentos compartidos, `null`) caen todas las de la empresa.
 */
export function invalidateIndex(organizationId: string, brandId?: string | null): void {
  if (brandId) {
    cache().delete(`${organizationId}:${brandId}`);
    return;
  }
  for (const key of [...cache().keys()]) {
    if (key.startsWith(`${organizationId}:`)) cache().delete(key);
  }
}

/** 023 — Lo de la marca más lo compartido (`brand_id` nulo). */
const chunksOf = (brandId: string) =>
  or(eq(schema.knowledgeChunk.brandId, brandId), isNull(schema.knowledgeChunk.brandId));

async function readStamp(organizationId: string, brandId: string): Promise<{ stamp: string; count: number }> {
  const rows = await getDb()
    .select({
      count: sql<number>`count(*)::int`,
      latest: sql<string | null>`max(${schema.knowledgeChunk.createdAt})::text`,
      embedded: sql<number>`count(${schema.knowledgeChunk.embedding})::int`,
    })
    .from(schema.knowledgeChunk)
    .where(scoped(schema.knowledgeChunk.organizationId, organizationId, chunksOf(brandId)));
  const row = rows[0] ?? { count: 0, latest: null, embedded: 0 };
  return { stamp: `${row.count}|${row.latest ?? ""}|${row.embedded}`, count: row.count };
}

async function loadIndex(organizationId: string, brandId?: string): Promise<OrgIndex | null> {
  const brand = brandId ?? (await getDefaultBrand(organizationId)).id;
  const key = `${organizationId}:${brand}`;
  const { stamp, count } = await readStamp(organizationId, brand);
  const cached = cache().get(key);
  if (cached && cached.stamp === stamp) return cached;
  if (count === 0) {
    cache().set(key, null);
    return null;
  }

  const db = getDb();
  const [sources, rows] = await Promise.all([
    db
      .select({
        id: schema.knowledgeSource.id,
        title: schema.knowledgeSource.title,
        url: schema.knowledgeSource.url,
        audience: schema.knowledgeSource.audience,
      })
      .from(schema.knowledgeSource)
      .where(scoped(schema.knowledgeSource.organizationId, organizationId)),
    db
      .select({
        id: schema.knowledgeChunk.id,
        sourceId: schema.knowledgeChunk.sourceId,
        heading: schema.knowledgeChunk.heading,
        text: schema.knowledgeChunk.text,
        embedding: schema.knowledgeChunk.embedding,
        embedModel: schema.knowledgeChunk.embedModel,
      })
      .from(schema.knowledgeChunk)
      .where(scoped(schema.knowledgeChunk.organizationId, organizationId, chunksOf(brand))),
  ]);
  const sourceMap = new Map(sources.map((s) => [s.id, { title: s.title, url: s.url, audience: s.audience }]));
  const chunks = new Map<string, IndexedChunk>();
  const docs = rows.map((row) => {
    const tokens = chunkTokens(sourceMap.get(row.sourceId)?.title ?? "", row.heading, row.text);
    chunks.set(row.id, {
      id: row.id,
      sourceId: row.sourceId,
      heading: row.heading,
      text: row.text,
      tokens: tokens.body,
      embedding: row.embedding?.length ? Float32Array.from(row.embedding) : null,
      embedModel: row.embedModel,
    });
    return { id: row.id, tokens: tokens.doc };
  });

  const index: OrgIndex = {
    stamp,
    bm25: new Bm25Index(docs),
    chunks,
    sources: sourceMap,
    hasEmbeddings: [...chunks.values()].some((c) => c.embedding),
  };
  const store = cache();
  if (store.size >= MAX_CACHED_ORGS) store.delete(store.keys().next().value!);
  store.set(key, index);
  return index;
}

/**
 * Las palabras con las que se indexa un fragmento. El título del documento y
 * el de la sección pesan doble: suelen ser la mejor pista de qué trata. PURA —
 * la usa también `scripts/rag-eval.ts` para medir lo mismo que corre aquí.
 */
export function chunkTokens(title: string, heading: string | null, text: string): { doc: string[]; body: Set<string> } {
  const head = tokenize(`${title} ${heading ?? ""}`);
  const body = tokenize(text);
  return { doc: [...head, ...head, ...body], body: new Set(body) };
}

/** Recorre la lista ordenada y se queda con `limit`, saltando los casi-duplicados. PURA. */
export function dropNearDuplicates<T extends { tokens: Set<string> }>(ranked: T[], limit: number): T[] {
  const picked: T[] = [];
  for (const item of ranked) {
    if (picked.some((p) => jaccard(p.tokens, item.tokens) >= NEAR_DUPLICATE)) continue;
    picked.push(item);
    if (picked.length >= limit) break;
  }
  return picked;
}

export function cosine(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * b[i]!;
    na += a[i]! * a[i]!;
    nb += b[i]! * b[i]!;
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

/** Fusión por rango recíproco: suma 1/(k+posición) de cada lista. PURA. */
export function fuseRanks(lists: string[][], k = RRF_K): { id: string; score: number }[] {
  const scores = new Map<string, number>();
  for (const list of lists) {
    list.forEach((id, i) => scores.set(id, (scores.get(id) ?? 0) + 1 / (k + i + 1)));
  }
  return [...scores].map(([id, score]) => ({ id, score })).sort((a, b) => b.score - a.score);
}

export function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const t of a) if (b.has(t)) shared++;
  return shared / (a.size + b.size - shared);
}

/** Clave del modelo de embeddings vigente para la organización, o null. */
export async function currentEmbedModel(organizationId: string): Promise<string | null> {
  try {
    const first = (await resolveCandidates("embed", organizationId))[0];
    return first ? specKey(first) : null;
  } catch {
    return null;
  }
}

async function vectorRank(organizationId: string, index: OrgIndex, query: string): Promise<string[]> {
  if (!index.hasEmbeddings) return [];
  const model = await currentEmbedModel(organizationId);
  if (!model) return [];
  let vector: Float32Array;
  try {
    const [raw] = await embed([query], { organizationId, timeoutMs: QUERY_EMBED_TIMEOUT_MS });
    if (!raw?.length) return [];
    vector = Float32Array.from(raw);
  } catch (err) {
    console.warn(`[conocimiento] sin vector para la consulta, sigue la búsqueda por palabras: ${err}`);
    return [];
  }
  const scored: { id: string; score: number }[] = [];
  for (const chunk of index.chunks.values()) {
    if (!chunk.embedding || chunk.embedModel !== model) continue;
    const score = cosine(vector, chunk.embedding);
    if (score >= MIN_COSINE) scored.push({ id: chunk.id, score });
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, POOL).map((s) => s.id);
}

export async function hasKnowledge(organizationId: string, brandId?: string): Promise<boolean> {
  return (await loadIndex(organizationId, brandId)) !== null;
}

/**
 * Los fragmentos más parecidos a la consulta, sin casi-duplicados. Nunca
 * lanza: si algo falla devuelve vacío y el turno sigue con las fichas.
 */
export async function retrieve(
  organizationId: string,
  query: string,
  opts: {
    brandId?: string;
    limit?: number;
    context?: string;
    /**
     * 025 — Para quién es el turno: `ventas` (normal) u `operaciones` (servicio
     * en curso). Pasan los documentos de esa audiencia y los de `ambos`. Sin
     * él, todos.
     */
    audience?: Exclude<Audience, "ambos">;
  } = {}
): Promise<Passage[]> {
  const limit = opts.limit ?? 6;
  try {
    const index = await loadIndex(organizationId, opts.brandId);
    if (!index) return [];
    const terms = withContextTerms(queryTerms(query), opts.context ?? "");
    const [lexical, vectors] = await Promise.all([
      Promise.resolve(index.bm25.search(terms, POOL).map((h) => h.id)),
      vectorRank(organizationId, index, opts.context ? `${opts.context}\n${query}` : query),
    ]);
    const fused = vectors.length ? fuseRanks([lexical, vectors]) : lexical.map((id, i) => ({ id, score: 1 / (RRF_K + i + 1) }));

    const scoreById = new Map(fused.map((f) => [f.id, f.score]));
    const ranked = fused
      .map((f) => index.chunks.get(f.id))
      .filter((c): c is IndexedChunk => Boolean(c))
      .filter((c) => {
        if (!opts.audience) return true;
        const audience = index.sources.get(c.sourceId)?.audience ?? "ambos";
        return audience === "ambos" || audience === opts.audience;
      });
    const out: Passage[] = dropNearDuplicates(ranked, limit).map((chunk) => {
      const source = index.sources.get(chunk.sourceId);
      return {
        id: chunk.id,
        sourceId: chunk.sourceId,
        title: source?.title ?? "Documento",
        url: source?.url ?? null,
        heading: chunk.heading,
        text: chunk.text,
        score: scoreById.get(chunk.id) ?? 0,
      };
    });
    return out;
  } catch (err) {
    console.warn(`[conocimiento] la búsqueda falló, el turno sigue sin documentos: ${err}`);
    return [];
  }
}

/** Peso de un término que viene del tema de la conversación y no del mensaje. */
const CONTEXT_WEIGHT = 0.5;

/**
 * Suma a la consulta los términos del tema, con menos peso. Lo que el cliente
 * escribió en este mensaje manda; el tema solo desempata entre documentos que
 * dicen lo mismo de cosas distintas ("qué incluye" en 30 servicios).
 */
export function withContextTerms(terms: QueryTerm[], context: string): QueryTerm[] {
  if (!context.trim()) return terms;
  const seen = new Set(terms.map((t) => t.term));
  const extra = queryTerms(context)
    .filter((t) => !seen.has(t.term))
    .map((t) => ({ term: t.term, weight: t.weight * CONTEXT_WEIGHT }));
  return [...terms, ...extra];
}

const CONTEXT_MESSAGES = 3;
const CONTEXT_MAX_CHARS = 500;

/**
 * De qué viene hablando la conversación: el anuncio por el que llegó el
 * cliente y sus últimos mensajes. "Explícame qué incluye" no nombra el
 * servicio; el tema sí. Vacío en el primer mensaje de alguien sin anuncio.
 */
export function buildRetrievalContext(
  history: { from: "cliente" | "asistente"; text: string }[],
  adHeadline?: string | null
): string {
  const recent = history
    .filter((m) => m.from === "cliente")
    .slice(-CONTEXT_MESSAGES)
    .map((m) => m.text.trim())
    .filter(Boolean);
  return [adHeadline?.trim() ?? "", ...recent].filter(Boolean).join("\n").slice(-CONTEXT_MAX_CHARS);
}

/** Señales de que un mensaje sin palabras de contenido igual pregunta algo ("¿y eso?", "cuánto?"). */
const ASKS = /[?¿]|\b(que|cual|cuales|como|cuando|cuanto|cuantos|cuanta|donde|quien|quienes|eso|esa|ese|esos|esas)\b/;

/**
 * Qué buscar en este turno. Un mensaje con sustancia se busca tal cual; uno
 * que depende de lo anterior ("¿y cuánto?", "planillas") se completa con lo
 * último que se dijo; una cortesía ("gracias", "ok", "listo") no busca nada.
 */
export function buildRetrievalQuery(lastInbound: string, history: { from: "cliente" | "asistente"; text: string }[]): string {
  const content = contentWordCount(lastInbound);
  if (content >= 2) return lastInbound;
  if (content === 0 && !ASKS.test(normalize(lastInbound))) return "";
  const previousOut = [...history].reverse().find((m) => m.from === "asistente")?.text ?? "";
  const previousIn = [...history].reverse().find((m) => m.from === "cliente")?.text ?? "";
  return [previousIn, previousOut, lastInbound].filter(Boolean).join("\n").slice(-1200);
}

/** Todos los fragmentos que ve la marca, en orden de documento (para el juez del Laboratorio). */
export async function allChunkTexts(organizationId: string, budgetChars: number, brandId?: string): Promise<string> {
  const brand = brandId ?? (await getDefaultBrand(organizationId)).id;
  const rows = await getDb()
    .select({ title: schema.knowledgeSource.title, text: schema.knowledgeChunk.text })
    .from(schema.knowledgeChunk)
    .innerJoin(schema.knowledgeSource, eq(schema.knowledgeSource.id, schema.knowledgeChunk.sourceId))
    .where(scoped(schema.knowledgeChunk.organizationId, organizationId, chunksOf(brand)))
    .orderBy(schema.knowledgeSource.createdAt, schema.knowledgeChunk.ordinal);
  let out = "";
  for (const row of rows) {
    const piece = `[${row.title}]\n${row.text}\n\n`;
    if (out.length + piece.length > budgetChars) break;
    out += piece;
  }
  return out.trim();
}
