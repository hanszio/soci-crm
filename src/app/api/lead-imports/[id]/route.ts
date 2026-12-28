import { z } from "zod";
import { apiError, forbidUnless, parseBody, withAuth } from "@/lib/api";
import { canSeeBrand } from "@/lib/auth/permissions";
import { brandOfLeadImport, getLeadImport, setLeadImportStatus } from "@/server/lead-imports";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** Importación de otra empresa o de una marca que el usuario no ve: 404. */
async function visible(session: Parameters<typeof canSeeBrand>[0] & { organizationId: string }, id: string) {
  const brandId = await brandOfLeadImport(session.organizationId, id);
  return brandId !== null && canSeeBrand(session, brandId);
}

/** 027 — Detalle: `{ import: LeadImportDto, rows: LeadImportRowDto[] }`. */
export const GET = withAuth(async (session, _req: Request, ctx: Params) => {
  const denied = forbidUnless(session, "ads.manage", "Solo el dueño o un admin importan leads");
  if (denied) return denied;
  const { id } = await ctx.params;
  if (!(await visible(session, id))) return apiError(404, "not_found", "Importación no encontrada");
  const detail = await getLeadImport(session.organizationId, id);
  if (!detail) return apiError(404, "not_found", "Importación no encontrada");
  return Response.json(detail);
});

const patchSchema = z.object({ status: z.enum(["activo", "pausado"]) });

/** 027 — Pausar (`pausado`) o reanudar (`activo`) los envíos. */
export const PATCH = withAuth(async (session, req: Request, ctx: Params) => {
  const denied = forbidUnless(session, "ads.manage", "Solo el dueño o un admin importan leads");
  if (denied) return denied;
  const { id } = await ctx.params;
  const body = await parseBody(req, patchSchema);
  if (!body.ok) return body.response;
  if (!(await visible(session, id))) return apiError(404, "not_found", "Importación no encontrada");
  await setLeadImportStatus(session.organizationId, id, body.data.status);
  const detail = await getLeadImport(session.organizationId, id);
  return Response.json({ import: detail?.import ?? null });
});
