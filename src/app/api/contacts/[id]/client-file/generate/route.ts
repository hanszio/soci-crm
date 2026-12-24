import { apiError, forbidUnless, withAuth } from "@/lib/api";
import { canSeeContact } from "@/lib/auth/permissions";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { generateClientFile } from "@/server/contacts/client-file";

export const dynamic = "force-dynamic";
export const maxDuration = 180;

type Params = { params: Promise<{ id: string }> };

/** 028 — Propone el file desde el historial con la IA. No pisa un file editado por una persona. */
export const POST = withAuth(async (session, _req: Request, ctx: Params) => {
  const denied = forbidUnless(session, "brands.manage", "Solo el dueño o un admin generan files");
  if (denied) return denied;
  const { id } = await ctx.params;
  if (!(await canSeeContact(session, id))) return apiError(404, "not_found", "Contacto no encontrado");
  const [org] = await getDb()
    .select({ name: schema.organization.name })
    .from(schema.organization)
    .where(scoped(schema.organization.id, session.organizationId))
    .limit(1);
  const res = await generateClientFile({ organizationId: session.organizationId, contactId: id, businessName: org?.name ?? "el negocio" });
  if (res.ok) return Response.json({ file: res.file });
  if (res.reason === "kept") return apiError(409, "kept", "El file ya lo editó una persona: no se reemplaza");
  if (res.reason === "no_history") return apiError(422, "no_history", "No hay historial suficiente para armar el file");
  return apiError(
    502,
    "ai_error",
    res.detail === "not_configured"
      ? "No hay un modelo de IA configurado"
      : "La IA no pudo armar el file; intenta de nuevo"
  );
});
