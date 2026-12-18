import { z } from "zod";
import { apiError, forbidUnless, parseBody, withAuth } from "@/lib/api";
import { canSeeBrand } from "@/lib/auth/permissions";
import { brandOfLeadImport, getLeadImport, retryLeadImport } from "@/server/lead-imports";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const bodySchema = z.object({ channel: z.enum(["whatsapp", "email", "all"]).default("all") });

/**
 * 027 — Reintentar solo lo que falló (`fallo` → `pendiente`) y reactivar la
 * importación. Responde `{ retried: { whatsapp, email }, import }`.
 */
export const POST = withAuth(async (session, req: Request, ctx: Params) => {
  const denied = forbidUnless(session, "ads.manage", "Solo el dueño o un admin importan leads");
  if (denied) return denied;
  const { id } = await ctx.params;
  const body = await parseBody(req, bodySchema);
  if (!body.ok) return body.response;
  const brandId = await brandOfLeadImport(session.organizationId, id);
  if (!brandId || !canSeeBrand(session, brandId)) {
    return apiError(404, "not_found", "Importación no encontrada");
  }
  const retried = await retryLeadImport(session.organizationId, id, body.data.channel ?? "all");
  const detail = await getLeadImport(session.organizationId, id);
  return Response.json({ retried, import: detail?.import ?? null });
});
