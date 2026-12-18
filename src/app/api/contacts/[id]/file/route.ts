import { apiError, withAuth } from "@/lib/api";
import { allowedBrandIds, can, canSeeContact } from "@/lib/auth/permissions";
import { getContactById } from "@/server/contacts";
import { getContactFile } from "@/server/file";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** 024 — Viajes e historial del File del pasajero. */
export const GET = withAuth(async (session, _req: Request, ctx: Params) => {
  const { id } = await ctx.params;
  const contact = await getContactById(session.organizationId, id);
  if (!contact || !(await canSeeContact(session, id))) {
    return apiError(404, "not_found", "Contacto no encontrado");
  }
  const file = await getContactFile({
    organizationId: session.organizationId,
    contactId: id,
    visibleBrandIds: allowedBrandIds(session),
    showAmounts: can(session, "pipeline.amounts"),
    createdAt: contact.createdAt,
  });
  return Response.json(file);
});
