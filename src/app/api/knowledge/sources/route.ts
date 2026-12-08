import { z } from "zod";
import { AUDIENCES } from "@/lib/db/schema";
import { forbidUnless, parseBody, withAuth } from "@/lib/api";
import { resolveBrandParam, resolveContentBrand, SHARED_BRAND } from "@/lib/auth/permissions";
import { knowledgeErrorResponse, publicSource } from "@/server/knowledge/api";
import {
  addTextSource,
  addUrlSource,
  KNOWLEDGE_LIMITS,
  knowledgeStats,
  listSources,
} from "@/server/knowledge/sources";

export const dynamic = "force-dynamic";

/**
 * 023 — `?brandId=<marca>`: los documentos de esa marca más los compartidos;
 * `?brandId=shared`: solo los compartidos. Sin parámetro, la marca por
 * defecto (o la única que el usuario ve).
 */
export const GET = withAuth(async (session, req: Request) => {
  const brandId = await resolveContentBrand(
    session,
    new URL(req.url).searchParams.get("brandId"),
    { fallback: true }
  );
  const [all, stats] = await Promise.all([
    listSources(session.organizationId),
    knowledgeStats(session.organizationId),
  ]);
  const sources = all.filter((s) => s.brandId === null || s.brandId === brandId);
  return Response.json({
    sources: sources.map(publicSource),
    stats,
    limits: { sources: KNOWLEDGE_LIMITS.sources, chunks: KNOWLEDGE_LIMITS.chunksPerOrg },
  });
});

/** 023 — A qué marca va el alta. */
const target = {
  brandId: z.string().min(1).optional(),
  shared: z.boolean().optional(),
  /** 025 — A quién sirve: ventas, operaciones o ambos (por defecto). */
  audience: z.enum(AUDIENCES).optional(),
};

const createSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("text"),
    ...target,
    title: z.string().trim().min(1).max(KNOWLEDGE_LIMITS.titleChars),
    text: z.string().trim().min(1).max(KNOWLEDGE_LIMITS.textChars),
  }),
  z.object({
    kind: z.literal("url"),
    ...target,
    url: z.string().trim().min(4).max(2000),
    /** Recorrer el sitio completo a partir de esa dirección. */
    crawl: z.boolean().default(false),
    /** Convertir en fichas las preguntas frecuentes que el sitio publique. */
    importFaqs: z.boolean().default(false),
  }),
]);

/**
 * Alta de un documento en la marca `brandId` (cuerpo o `?brandId=`; sin ella,
 * la de por defecto). `shared: true` lo comparte con todas las marcas: solo
 * dueño o admin, que son quienes pasan `knowledge.manage`.
 */
export const POST = withAuth(async (session, req: Request) => {
  const denied = forbidUnless(session, "knowledge.manage", "Solo el dueño o un admin editan el conocimiento");
  if (denied) return denied;
  const body = await parseBody(req, createSchema);
  if (!body.ok) return body.response;
  const wanted = body.data.brandId ?? new URL(req.url).searchParams.get("brandId");
  const brandId =
    body.data.shared || wanted === SHARED_BRAND
      ? null
      : (await resolveBrandParam(session, wanted, { fallback: true })).id;
  try {
    if (body.data.kind === "text") {
      const source = await addTextSource(session.organizationId, {
        title: body.data.title,
        text: body.data.text,
        brandId,
        audience: body.data.audience,
      });
      return Response.json({ source: publicSource(source) }, { status: 201 });
    }
    const source = await addUrlSource(session.organizationId, {
      url: body.data.url,
      crawl: body.data.crawl ?? false,
      importFaqs: body.data.importFaqs ?? false,
      brandId,
      audience: body.data.audience,
    });
    // 202: la dirección es válida y el indexado quedó corriendo.
    return Response.json({ source: publicSource(source) }, { status: 202 });
  } catch (err) {
    const response = knowledgeErrorResponse(err);
    if (response) return response;
    throw err;
  }
});
