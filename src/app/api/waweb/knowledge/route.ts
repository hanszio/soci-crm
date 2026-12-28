import { z } from "zod";
import { apiError, parseBody } from "@/lib/api";
import { listActiveItems } from "@/server/catalog/items";
import { knowledgeErrorResponse, publicSource } from "@/server/knowledge/api";
import { addUrlSource, listSources } from "@/server/knowledge/sources";
import { extensionRoute, forbidTokenUnless } from "@/server/waweb/http";

export const dynamic = "force-dynamic";

const DENIED = "Solo el dueño o un admin ven y editan el conocimiento";

/** Lo que sabe el agente de la marca del token: sitios, textos y catálogo (con lo compartido). */
export const GET = extensionRoute(async (auth) => {
  const denied = await forbidTokenUnless(auth, "knowledge.manage", DENIED);
  if (denied) return denied;
  const { organizationId, brandId } = auth;
  const [sources, items] = await Promise.all([listSources(organizationId), listActiveItems(organizationId, brandId)]);
  return Response.json({
    sources: sources.filter((s) => s.brandId === null || s.brandId === brandId).map(publicSource),
    items: items.map(({ id, title, kind, fileName, fileSize }) => ({ id, title, kind, fileName, fileSize })),
  });
});

const addSchema = z.object({ url: z.string().trim().min(4).max(2000) });

/** Agrega un sitio a la marca del token, con las mismas opciones que marca por defecto la pantalla de Soci. */
export const POST = extensionRoute(async (auth, req: Request) => {
  const denied = await forbidTokenUnless(auth, "knowledge.manage", DENIED);
  if (denied) return denied;
  const body = await parseBody(req, addSchema);
  if (!body.ok) return apiError(422, "invalid", "Escribe la dirección del sitio");
  try {
    const source = await addUrlSource(auth.organizationId, {
      url: body.data.url,
      crawl: true,
      importFaqs: true,
      brandId: auth.brandId,
    });
    return Response.json({ source: publicSource(source) }, { status: 202 });
  } catch (err) {
    const response = knowledgeErrorResponse(err);
    if (response) return response;
    throw err;
  }
});
