import { forbidUnless, withAuth } from "@/lib/api";
import { parseTagsParam } from "@/lib/tags";
import { getPipelineBoard } from "@/server/pipeline/board";

export const dynamic = "force-dynamic";

/** Datos completos del kanban: etapas ordenadas + tarjetas con su contacto. */
export const GET = withAuth(async (session, req: Request) => {
  const denied = forbidUnless(session, "pipeline.view");
  if (denied) return denied;
  // 027: `?tags=formulario,seguimiento` (basta con una).
  const tags = parseTagsParam(new URL(req.url).searchParams.get("tags"));
  return Response.json(await getPipelineBoard(session, { tags }));
});
