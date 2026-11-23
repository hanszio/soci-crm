import { apiError, withAuth } from "@/lib/api";
import { deleteSource } from "@/server/knowledge/sources";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export const DELETE = withAuth(async (session, _req: Request, ctx: Params) => {
  const { id } = await ctx.params;
  const deleted = await deleteSource(session.organizationId, id);
  if (!deleted) return apiError(404, "not_found", "Documento no encontrado");
  return Response.json({ deleted: true });
});
