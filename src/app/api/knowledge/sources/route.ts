import { z } from "zod";
import { parseBody, withAuth } from "@/lib/api";
import { knowledgeErrorResponse, publicSource } from "@/server/knowledge/api";
import {
  addTextSource,
  addUrlSource,
  KNOWLEDGE_LIMITS,
  knowledgeStats,
  listSources,
} from "@/server/knowledge/sources";

export const dynamic = "force-dynamic";

export const GET = withAuth(async (session) => {
  const [sources, stats] = await Promise.all([
    listSources(session.organizationId),
    knowledgeStats(session.organizationId),
  ]);
  return Response.json({
    sources: sources.map(publicSource),
    stats,
    limits: { sources: KNOWLEDGE_LIMITS.sources, chunks: KNOWLEDGE_LIMITS.chunksPerOrg },
  });
});

const createSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("text"),
    title: z.string().trim().min(1).max(KNOWLEDGE_LIMITS.titleChars),
    text: z.string().trim().min(1).max(KNOWLEDGE_LIMITS.textChars),
  }),
  z.object({
    kind: z.literal("url"),
    url: z.string().trim().min(4).max(2000),
    /** Recorrer el sitio completo a partir de esa dirección. */
    crawl: z.boolean().default(false),
    /** Convertir en fichas las preguntas frecuentes que el sitio publique. */
    importFaqs: z.boolean().default(false),
  }),
]);

export const POST = withAuth(async (session, req: Request) => {
  const body = await parseBody(req, createSchema);
  if (!body.ok) return body.response;
  try {
    if (body.data.kind === "text") {
      const source = await addTextSource(session.organizationId, body.data);
      return Response.json({ source: publicSource(source) }, { status: 201 });
    }
    const source = await addUrlSource(session.organizationId, {
      url: body.data.url,
      crawl: body.data.crawl ?? false,
      importFaqs: body.data.importFaqs ?? false,
    });
    // 202: la dirección es válida y el indexado quedó corriendo.
    return Response.json({ source: publicSource(source) }, { status: 202 });
  } catch (err) {
    const response = knowledgeErrorResponse(err);
    if (response) return response;
    throw err;
  }
});
