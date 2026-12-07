import { z } from "zod";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { can } from "@/lib/auth/permissions";
import { getContactById } from "@/server/contacts";
import { purgeContact } from "@/server/contacts/privacy";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const bodySchema = z.object({ confirmName: z.string() });

/** Borrado definitivo del contacto (solo owner y admin; exige escribir su nombre). */
export const POST = withAuth(async (session, req: Request, ctx: Params) => {
  if (!can(session, "contacts.privacy")) {
    return apiError(403, "forbidden", "[privacidad] Solo owner o admin pueden borrar");
  }
  const { id } = await ctx.params;
  const body = await parseBody(req, bodySchema);
  if (!body.ok) return body.response;

  const contact = await getContactById(session.organizationId, id);
  if (!contact) return apiError(404, "not_found", "Contacto no encontrado");
  if (
    body.data.confirmName.trim().toLowerCase() !==
    contact.name.trim().toLowerCase()
  ) {
    return apiError(400, "validation", "[privacidad] El nombre no coincide");
  }

  const result = await purgeContact(session.organizationId, id);
  if (!result) return apiError(404, "not_found", "Contacto no encontrado");
  return Response.json(result);
});
