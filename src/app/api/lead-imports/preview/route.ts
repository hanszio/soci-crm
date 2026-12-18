import { apiError, forbidUnless, withAuth } from "@/lib/api";
import { resolveBrandParam } from "@/lib/auth/permissions";
import { LeadImportError, previewLeadImport } from "@/server/lead-imports";
import { readLeadImportForm } from "@/server/lead-imports/request";

export const dynamic = "force-dynamic";

/**
 * 027 — Vista previa de una importación: lee el archivo y dice qué se haría
 * con cada fila, SIN escribir nada. Mismo multipart que el POST de
 * `/api/lead-imports` (`file` + `options`).
 */
export const POST = withAuth(async (session, req: Request) => {
  const denied = forbidUnless(session, "ads.manage", "Solo el dueño o un admin importan leads");
  if (denied) return denied;
  const form = await readLeadImportForm(req);
  if (!form.ok) return form.response;
  const { id: brandId } = await resolveBrandParam(session, form.options.brandId);
  try {
    const preview = await previewLeadImport({
      organizationId: session.organizationId,
      brandId,
      bytes: form.bytes,
      mapping: form.options.mapping,
      templateName: form.options.templateName ?? null,
      sendEmail: form.options.sendEmail ?? false,
    });
    return Response.json({ fileName: form.fileName, ...preview });
  } catch (err) {
    if (err instanceof LeadImportError) return apiError(422, err.code, err.message);
    throw err;
  }
});
