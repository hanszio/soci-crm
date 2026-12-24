import { apiError, parseBody, withAuth } from "@/lib/api";
import { canSeeContact } from "@/lib/auth/permissions";
import { clientFileSchema, getClientFile, saveClientFile } from "@/server/contacts/client-file";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** 028 — File del cliente. `?download=1` lo baja en JSON (para Vibe Life). */
export const GET = withAuth(async (session, req: Request, ctx: Params) => {
  const { id } = await ctx.params;
  if (!(await canSeeContact(session, id))) return apiError(404, "not_found", "Contacto no encontrado");
  const file = await getClientFile(session.organizationId, id);
  if (new URL(req.url).searchParams.get("download") === "1") {
    if (!file) return apiError(404, "not_found", "Este contacto no tiene file");
    return new Response(JSON.stringify({ version: 1, file }, null, 2), {
      headers: {
        "content-type": "application/json; charset=utf-8",
        "content-disposition": `attachment; filename="file-${id}.json"`,
        "cache-control": "private, no-store",
      },
    });
  }
  return Response.json({ file });
});

/** Guarda lo que edita una persona (manda sobre lo generado). */
export const PUT = withAuth(async (session, req: Request, ctx: Params) => {
  const { id } = await ctx.params;
  if (!(await canSeeContact(session, id))) return apiError(404, "not_found", "Contacto no encontrado");
  const body = await parseBody(req, clientFileSchema);
  if (!body.ok) return body.response;
  const file = await saveClientFile({ organizationId: session.organizationId, contactId: id, data: body.data, source: "editado" });
  return Response.json({ file });
});
