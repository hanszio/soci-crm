import { z } from "zod";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { canSeeContact } from "@/lib/auth/permissions";
import { setOptOut } from "@/server/contacts/privacy";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const bodySchema = z.object({ optedOut: z.boolean() });

/** Marca o quita la baja del contacto. */
export const POST = withAuth(async (session, req: Request, ctx: Params) => {
  const { id } = await ctx.params;
  const body = await parseBody(req, bodySchema);
  if (!body.ok) return body.response;
  if (!(await canSeeContact(session, id))) {
    return apiError(404, "not_found", "Contacto no encontrado");
  }
  const res = await setOptOut(session.organizationId, id, body.data.optedOut);
  if (!res) return apiError(404, "not_found", "Contacto no encontrado");
  return Response.json(res);
});
