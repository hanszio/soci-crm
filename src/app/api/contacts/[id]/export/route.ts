import { apiError, withAuth } from "@/lib/api";
import { can } from "@/lib/auth/permissions";
import { exportContact } from "@/server/contacts/privacy";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** Descarga todo lo que el CRM guarda del contacto (solo owner y admin). */
export const GET = withAuth(async (session, _req: Request, ctx: Params) => {
  if (!can(session, "contacts.privacy")) {
    return apiError(403, "forbidden", "[privacidad] Solo owner o admin pueden exportar");
  }
  const { id } = await ctx.params;
  const data = await exportContact(session.organizationId, id);
  if (!data) return apiError(404, "not_found", "Contacto no encontrado");
  const safeId = id.replace(/[^\w.-]/g, "_");
  return new Response(JSON.stringify(data, null, 2), {
    status: 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="contacto-${safeId}.json"`,
      "cache-control": "no-store",
    },
  });
});
