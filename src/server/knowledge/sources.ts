import { createHash } from "node:crypto";
import { and, asc, eq, inArray, isNull, lt, ne, or, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import type { Audience } from "@/lib/db/schema";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import { embed } from "@/lib/ai";
import { getDefaultBrand } from "@/server/brands";
import { chunkText } from "@/server/knowledge/chunk";
import { canonicalUrl, crawlSite, pageKey } from "@/server/knowledge/crawl";
import { FetchPageError } from "@/server/knowledge/fetch";
import type { Faq } from "@/server/knowledge/html";
import { currentEmbedModel, invalidateIndex } from "@/server/knowledge/retrieve";
import { assertSafeUrl, UnsafeUrlError } from "@/server/knowledge/ssrf";
import { normalize } from "@/server/knowledge/text";

/**
 * 019 — Fuentes del conocimiento documental: alta, indexado, reindexado y
 * borrado. El indexado de una URL corre en segundo plano dentro del proceso
 * (sin colas externas, Constitución II); el estado de cada fuente dice en qué
 * va y la UI lo consulta.
 *
 * Idempotencia (IV): la misma URL es siempre la misma fuente; reindexar un
 * texto que no cambió no reescribe nada; un fragmento idéntico a otro que ya
 * existe en la organización no se duplica.
 *
 * 023: cada documento es de una marca (`null` = compartido). La huella del
 * fragmento lleva la marca cuando no es la de por defecto: el mismo texto en
 * dos marcas no puede descartarse como repetido (la unicidad es por empresa).
 */
export const KNOWLEDGE_LIMITS = {
  sources: 300,
  chunksPerOrg: 3000,
  textChars: 300_000,
  titleChars: 200,
} as const;

/** Un indexado que lleva más que esto sin moverse se da por interrumpido (reinicio a mitad). */
const STALE_MS = 3 * 60 * 1000;

export type KnowledgeSource = typeof schema.knowledgeSource.$inferSelect;

export class KnowledgeError extends Error {
  constructor(
    public readonly code: "limit" | "invalid" | "not_found" | "busy",
    message: string
  ) {
    super(message);
    this.name = "KnowledgeError";
  }
}

const sha = (text: string) => createHash("sha256").update(text).digest("hex");

const globalForJobs = globalThis as unknown as { __knowledgeJobs?: Map<string, Promise<void>> };
function jobs(): Map<string, Promise<void>> {
  if (!globalForJobs.__knowledgeJobs) globalForJobs.__knowledgeJobs = new Map();
  return globalForJobs.__knowledgeJobs;
}
const orgHasJob = (organizationId: string) => [...jobs().keys()].some((k) => k.startsWith(`${organizationId}|`));

function friendly(err: unknown): string {
  if (err instanceof UnsafeUrlError || err instanceof FetchPageError || err instanceof KnowledgeError) return err.message;
  console.error("[conocimiento] error al indexar:", err);
  return "No se pudo indexar. Vuelve a intentarlo.";
}

export async function listSources(organizationId: string): Promise<KnowledgeSource[]> {
  const db = getDb();
  // Un indexado que quedó a medias por un reinicio no puede verse "en curso"
  // para siempre: se marca con error para que el dueño lo reintente.
  if (!orgHasJob(organizationId)) {
    await db
      .update(schema.knowledgeSource)
      .set({ status: "error", error: "El indexado se interrumpió. Vuelve a intentarlo.", updatedAt: new Date() })
      .where(
        scoped(
          schema.knowledgeSource.organizationId,
          organizationId,
          inArray(schema.knowledgeSource.status, ["pending", "indexing"]),
          lt(schema.knowledgeSource.updatedAt, new Date(Date.now() - STALE_MS))
        )
      );
  }
  return db
    .select()
    .from(schema.knowledgeSource)
    .where(scoped(schema.knowledgeSource.organizationId, organizationId))
    .orderBy(asc(schema.knowledgeSource.createdAt));
}

export async function knowledgeStats(organizationId: string): Promise<{ sources: number; chunks: number; chars: number; embedded: number }> {
  const db = getDb();
  const [sources, chunks] = await Promise.all([
    db
      .select({ n: sql<number>`count(*)::int`, chars: sql<number>`coalesce(sum(${schema.knowledgeSource.chars}), 0)::int` })
      .from(schema.knowledgeSource)
      .where(scoped(schema.knowledgeSource.organizationId, organizationId)),
    db
      .select({ n: sql<number>`count(*)::int`, embedded: sql<number>`count(${schema.knowledgeChunk.embedding})::int` })
      .from(schema.knowledgeChunk)
      .where(scoped(schema.knowledgeChunk.organizationId, organizationId)),
  ]);
  return {
    sources: sources[0]?.n ?? 0,
    chars: sources[0]?.chars ?? 0,
    chunks: chunks[0]?.n ?? 0,
    embedded: chunks[0]?.embedded ?? 0,
  };
}

async function getSource(organizationId: string, id: string): Promise<KnowledgeSource | null> {
  const rows = await getDb()
    .select()
    .from(schema.knowledgeSource)
    .where(scoped(schema.knowledgeSource.organizationId, organizationId, eq(schema.knowledgeSource.id, id)))
    .limit(1);
  return rows[0] ?? null;
}

async function assertRoomForSource(organizationId: string): Promise<void> {
  const { sources } = await knowledgeStats(organizationId);
  if (sources >= KNOWLEDGE_LIMITS.sources) {
    throw new KnowledgeError("limit", `Se alcanzó el límite de ${KNOWLEDGE_LIMITS.sources} documentos. Borra alguno para agregar otro.`);
  }
}

async function setStatus(organizationId: string, id: string, patch: Partial<KnowledgeSource>): Promise<void> {
  await getDb()
    .update(schema.knowledgeSource)
    .set({ ...patch, updatedAt: new Date() })
    .where(scoped(schema.knowledgeSource.organizationId, organizationId, eq(schema.knowledgeSource.id, id)));
}

/**
 * Parte el texto, reemplaza los fragmentos de la fuente y la deja `ready`.
 * Devuelve cuántos fragmentos quedaron (0 si todo era repetido de otra fuente).
 */
async function indexDocument(
  organizationId: string,
  sourceId: string,
  doc: { title: string; text: string },
  opts: { force?: boolean } = {}
): Promise<number> {
  const db = getDb();
  const text = doc.text.trim().slice(0, KNOWLEDGE_LIMITS.textChars);
  const title = doc.title.trim().slice(0, KNOWLEDGE_LIMITS.titleChars) || "Documento";
  const contentHash = sha(text);

  const source = await getSource(organizationId, sourceId);
  if (!source) throw new KnowledgeError("not_found", "El documento ya no existe");
  if (!opts.force && source.status === "ready" && source.contentHash === contentHash) {
    await setStatus(organizationId, sourceId, { title, indexedAt: new Date(), error: null });
    return source.chunkCount;
  }

  // La marca por defecto conserva la huella de siempre (filas ya guardadas).
  const salt = source.brandId === (await getDefaultBrand(organizationId)).id ? "" : `${source.brandId ?? "shared"}\n`;
  const seen = new Set<string>();
  const chunks = chunkText(text)
    .map((c) => ({ ...c, hash: sha(salt + normalize(c.text).replace(/\s+/g, " ")) }))
    .filter((c) => (seen.has(c.hash) ? false : (seen.add(c.hash), true)));

  const others = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.knowledgeChunk)
    .where(scoped(schema.knowledgeChunk.organizationId, organizationId, ne(schema.knowledgeChunk.sourceId, sourceId)));
  if ((others[0]?.n ?? 0) + chunks.length > KNOWLEDGE_LIMITS.chunksPerOrg) {
    throw new KnowledgeError(
      "limit",
      `Con este documento se pasaría el límite de ${KNOWLEDGE_LIMITS.chunksPerOrg} fragmentos. Borra documentos que ya no sirvan.`
    );
  }

  const inserted = await db.transaction(async (tx) => {
    await tx
      .delete(schema.knowledgeChunk)
      .where(scoped(schema.knowledgeChunk.organizationId, organizationId, eq(schema.knowledgeChunk.sourceId, sourceId)));
    let count = 0;
    for (let i = 0; i < chunks.length; i += 100) {
      const rows = await tx
        .insert(schema.knowledgeChunk)
        .values(
          chunks.slice(i, i + 100).map((c, j) => ({
            id: newId("knowledgeChunk"),
            organizationId,
            // 023: el fragmento es de la marca de su documento (nulo = compartido).
            brandId: source.brandId,
            sourceId,
            ordinal: i + j,
            heading: c.heading,
            text: c.text,
            hash: c.hash,
          }))
        )
        .onConflictDoNothing({ target: [schema.knowledgeChunk.organizationId, schema.knowledgeChunk.hash] })
        .returning({ id: schema.knowledgeChunk.id });
      count += rows.length;
    }
    await tx
      .update(schema.knowledgeSource)
      .set({
        title,
        status: "ready",
        error: null,
        chars: text.length,
        chunkCount: count,
        contentHash,
        indexedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(scoped(schema.knowledgeSource.organizationId, organizationId, eq(schema.knowledgeSource.id, sourceId)));
    return count;
  });

  invalidateIndex(organizationId, source.brandId);
  // Los vectores son un extra: se calculan aparte y su fallo no cambia nada.
  void embedSource(organizationId, sourceId);
  return inserted;
}

/** Vectoriza los fragmentos de una fuente si la organización tiene modelo de embeddings. */
async function embedSource(organizationId: string, sourceId: string): Promise<void> {
  try {
    const model = await currentEmbedModel(organizationId);
    if (!model) return;
    const db = getDb();
    const rows = await db
      .select({ id: schema.knowledgeChunk.id, heading: schema.knowledgeChunk.heading, text: schema.knowledgeChunk.text })
      .from(schema.knowledgeChunk)
      .where(scoped(schema.knowledgeChunk.organizationId, organizationId, eq(schema.knowledgeChunk.sourceId, sourceId)));
    if (rows.length === 0) return;
    const vectors = await embed(
      rows.map((r) => r.text),
      { organizationId, timeoutMs: 30_000 }
    );
    for (let i = 0; i < rows.length; i++) {
      const vector = vectors[i];
      if (!vector?.length) continue;
      await db
        .update(schema.knowledgeChunk)
        .set({ embedding: vector, embedModel: model })
        .where(scoped(schema.knowledgeChunk.organizationId, organizationId, eq(schema.knowledgeChunk.id, rows[i]!.id)));
    }
    invalidateIndex(organizationId);
  } catch (err) {
    console.warn(`[conocimiento] sin embeddings para ${sourceId}; queda la búsqueda por palabras: ${err}`);
  }
}

export async function addTextSource(
  organizationId: string,
  input: { title: string; text: string; brandId?: string | null; audience?: Audience }
): Promise<KnowledgeSource> {
  const text = input.text.trim();
  if (!text) throw new KnowledgeError("invalid", "El texto está vacío");
  if (text.length > KNOWLEDGE_LIMITS.textChars) {
    throw new KnowledgeError("invalid", `El texto pasa de ${KNOWLEDGE_LIMITS.textChars.toLocaleString("es")} caracteres. Divídelo en varios documentos.`);
  }
  await assertRoomForSource(organizationId);
  const brandId = await ownerBrand(organizationId, input.brandId);
  const id = newId("knowledgeSource");
  await getDb().insert(schema.knowledgeSource).values({
    id,
    organizationId,
    brandId,
    audience: input.audience ?? "ambos",
    kind: "text",
    title: input.title.trim().slice(0, KNOWLEDGE_LIMITS.titleChars) || "Documento",
    rawText: text,
    status: "indexing",
  });
  try {
    await indexDocument(organizationId, id, { title: input.title, text });
  } catch (err) {
    await setStatus(organizationId, id, { status: "error", error: friendly(err) });
  }
  return (await getSource(organizationId, id))!;
}

/** 023 — `undefined` = la marca por defecto; `null` = compartido. */
async function ownerBrand(organizationId: string, brandId: string | null | undefined): Promise<string | null> {
  return brandId === undefined ? (await getDefaultBrand(organizationId)).id : brandId;
}

/**
 * La URL es única por empresa: si ya es de otra marca no se reutiliza (se
 * indexaría en la marca equivocada).
 */
function sameBrand(source: KnowledgeSource, brandId: string | null): KnowledgeSource {
  if (source.brandId !== brandId) {
    throw new KnowledgeError("invalid", "Esa dirección ya está cargada en otra marca. Bórrala allí para agregarla aquí.");
  }
  return source;
}

/** La fuente de esa URL en la organización: la que ya existe o una nueva en `pending`. */
async function upsertUrlSource(
  organizationId: string,
  url: string,
  title: string,
  siteUrl: string | null,
  brandId: string | null,
  audience: Audience = "ambos"
): Promise<KnowledgeSource> {
  const db = getDb();
  const existing = await db
    .select()
    .from(schema.knowledgeSource)
    .where(scoped(schema.knowledgeSource.organizationId, organizationId, eq(schema.knowledgeSource.url, url)))
    .limit(1);
  if (existing[0]) return sameBrand(existing[0], brandId);
  await assertRoomForSource(organizationId);
  const id = newId("knowledgeSource");
  await db
    .insert(schema.knowledgeSource)
    .values({ id, organizationId, brandId, audience, kind: "url", title: title.slice(0, KNOWLEDGE_LIMITS.titleChars), url, siteUrl, status: "pending" })
    .onConflictDoNothing();
  const rows = await db
    .select()
    .from(schema.knowledgeSource)
    .where(scoped(schema.knowledgeSource.organizationId, organizationId, eq(schema.knowledgeSource.url, url)))
    .limit(1);
  return sameBrand(rows[0]!, brandId);
}

/** Preguntas frecuentes publicadas por el sitio → fichas, sin repetir preguntas. */
export async function importFaqs(organizationId: string, faqs: Faq[], brandId: string | null = null): Promise<number> {
  if (faqs.length === 0) return 0;
  const db = getDb();
  const key = (q: string) => normalize(q).replace(/[^a-z0-9ñ]+/g, " ").trim();
  const existing = await db
    .select({ question: schema.kbEntry.question })
    .from(schema.kbEntry)
    .where(
      scoped(
        schema.kbEntry.organizationId,
        organizationId,
        eq(schema.kbEntry.kind, "qa"),
        // 023: la pregunta se repite si ya la ve la marca (suya o compartida).
        brandId ? or(eq(schema.kbEntry.brandId, brandId), isNull(schema.kbEntry.brandId)) : undefined
      )
    );
  const known = new Set(existing.map((e) => key(e.question ?? "")));
  let added = 0;
  for (const faq of faqs) {
    const k = key(faq.question);
    if (!k || known.has(k)) continue;
    known.add(k);
    await db.insert(schema.kbEntry).values({
      id: newId("kbEntry"),
      organizationId,
      brandId,
      kind: "qa",
      question: faq.question.slice(0, 500),
      answer: faq.answer.slice(0, 4000),
    });
    added++;
  }
  return added;
}

async function runUrlIngest(
  organizationId: string,
  start: KnowledgeSource,
  opts: { crawl: boolean; importFaqs: boolean }
): Promise<void> {
  await setStatus(organizationId, start.id, { status: "indexing", error: null });
  try {
    const result = await crawlSite(start.url!, { follow: opts.crawl });
    // La página que pidió el dueño, aunque el sitio la haya redirigido a otra
    // dirección (http → https, con o sin www).
    const startKey = pageKey(result.startUrl);
    const faqs: Faq[] = [];
    let startIndexed = false;

    for (const page of result.pages) {
      const isStart = pageKey(page.url) === startKey;
      faqs.push(...page.faqs);
      try {
        let source: KnowledgeSource;
        if (isStart && !startIndexed) {
          source = start;
          startIndexed = true;
          if (page.url !== start.url) {
            await setStatus(organizationId, start.id, { url: page.url }).catch(() => undefined);
          }
        } else {
          source = await upsertUrlSource(organizationId, page.url, page.title, opts.crawl ? start.url : null, start.brandId, start.audience);
        }
        await indexDocument(organizationId, source.id, { title: page.title, text: page.text });
      } catch (err) {
        if (err instanceof KnowledgeError && err.code === "limit") {
          await setStatus(organizationId, start.id, { status: startIndexed ? "ready" : "error", error: err.message });
          break;
        }
        console.warn(`[conocimiento] no pude indexar ${page.url}: ${err}`);
      }
    }
    if (!startIndexed) {
      await setStatus(organizationId, start.id, { status: "error", error: "Esa página no tiene texto que se pueda leer." });
    }
    if (opts.importFaqs) {
      const added = await importFaqs(organizationId, faqs, start.brandId);
      if (added) console.log(`[conocimiento] ${added} preguntas frecuentes del sitio entraron como fichas`);
    }
  } catch (err) {
    await setStatus(organizationId, start.id, { status: "error", error: friendly(err) });
  }
}

/**
 * Alta de una URL. Valida la dirección ahora (para avisar al instante si es
 * inválida o interna) y deja el indexado corriendo en segundo plano.
 */
export async function addUrlSource(
  organizationId: string,
  input: { url: string; crawl: boolean; importFaqs: boolean; brandId?: string | null; audience?: Audience }
): Promise<KnowledgeSource> {
  let url: string;
  try {
    url = canonicalUrl((await assertSafeUrl(input.url.trim())).toString());
  } catch (err) {
    throw new KnowledgeError("invalid", err instanceof UnsafeUrlError ? err.message : "La dirección no es válida");
  }
  const jobKey = `${organizationId}|${pageKey(url)}`;
  if (jobs().has(jobKey)) throw new KnowledgeError("busy", "Ese sitio ya se está indexando");

  const brandId = await ownerBrand(organizationId, input.brandId);
  const source = await upsertUrlSource(organizationId, url, new URL(url).hostname, input.crawl ? url : null, brandId, input.audience);
  await setStatus(organizationId, source.id, { status: "pending", error: null, siteUrl: input.crawl ? url : source.siteUrl });

  const job = runUrlIngest(organizationId, source, input).finally(() => jobs().delete(jobKey));
  jobs().set(jobKey, job);
  return (await getSource(organizationId, source.id))!;
}

/** 025 — Cambia a quién sirve un documento (ventas, operaciones o ambos). */
export async function setSourceAudience(
  organizationId: string,
  id: string,
  audience: Audience
): Promise<KnowledgeSource | null> {
  const rows = await getDb()
    .update(schema.knowledgeSource)
    .set({ audience, updatedAt: new Date() })
    .where(scoped(schema.knowledgeSource.organizationId, organizationId, eq(schema.knowledgeSource.id, id)))
    .returning();
  // El índice guarda la audiencia de cada documento: se rearma.
  if (rows[0]) invalidateIndex(organizationId);
  return rows[0] ?? null;
}

export async function reindexSource(organizationId: string, id: string): Promise<KnowledgeSource> {
  const source = await getSource(organizationId, id);
  if (!source) throw new KnowledgeError("not_found", "Documento no encontrado");
  if (source.kind === "text") {
    await setStatus(organizationId, id, { status: "indexing", error: null });
    try {
      await indexDocument(organizationId, id, { title: source.title, text: source.rawText ?? "" }, { force: true });
    } catch (err) {
      await setStatus(organizationId, id, { status: "error", error: friendly(err) });
    }
    return (await getSource(organizationId, id))!;
  }
  const jobKey = `${organizationId}|${pageKey(source.url!)}`;
  if (jobs().has(jobKey)) throw new KnowledgeError("busy", "Ese documento ya se está indexando");
  await setStatus(organizationId, id, { status: "pending", error: null });
  const job = runUrlIngest(organizationId, source, { crawl: false, importFaqs: false }).finally(() => jobs().delete(jobKey));
  jobs().set(jobKey, job);
  return (await getSource(organizationId, id))!;
}

export async function deleteSource(organizationId: string, id: string): Promise<boolean> {
  const deleted = await getDb()
    .delete(schema.knowledgeSource)
    .where(scoped(schema.knowledgeSource.organizationId, organizationId, eq(schema.knowledgeSource.id, id)))
    .returning({ id: schema.knowledgeSource.id });
  invalidateIndex(organizationId);
  return deleted.length > 0;
}

/** Borra todas las páginas que salieron de recorrer un sitio. */
export async function deleteSite(organizationId: string, siteUrl: string): Promise<number> {
  const deleted = await getDb()
    .delete(schema.knowledgeSource)
    .where(scoped(schema.knowledgeSource.organizationId, organizationId, and(eq(schema.knowledgeSource.siteUrl, siteUrl))))
    .returning({ id: schema.knowledgeSource.id });
  invalidateIndex(organizationId);
  return deleted.length;
}

/** Para tests y para esperar un alta desde un script: resuelve cuando no queda indexado en curso. */
export async function waitForIngest(organizationId: string): Promise<void> {
  await Promise.all([...jobs()].filter(([k]) => k.startsWith(`${organizationId}|`)).map(([, p]) => p.catch(() => undefined)));
}
