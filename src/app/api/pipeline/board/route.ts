import { forbidUnless, withAuth } from "@/lib/api";
import { getPipelineBoard } from "@/server/pipeline/board";

export const dynamic = "force-dynamic";

/** Datos completos del kanban: etapas ordenadas + tarjetas con su contacto. */
export const GET = withAuth(async (session) => {
  const denied = forbidUnless(session, "pipeline.view");
  if (denied) return denied;
  return Response.json(await getPipelineBoard(session));
});
