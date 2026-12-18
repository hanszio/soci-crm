import { apiError, forbidUnless, withAuth } from "@/lib/api";
import { allowedBrandIds, resolveBrandParam } from "@/lib/auth/permissions";
import { commitLeadImport, LeadImportError, listLeadImports } from "@/server/lead-imports";
import { getLeadImport } from "@/server/lead-imports";
import { readLeadImportForm } from "@/server/lead-imports/request";

export const dynamic = "force-dynamic";

/**
 * 027 — Importaciones de leads de formulario (CSV de Meta).
 *
 * GET  → `{ imports: LeadImportDto[] }` (las de las marcas que ve el usuario;
 *        `?brandId=` filtra una).
 * POST → multipart: `file` + `options` (JSON, ver `leadImportOptionsSchema`).
 *        Crea contactos, etiquetas, leads y filas; el envío lo hace el
 *        barrido. Responde 201 `{ import, result }`.
 */

export const GET = withAuth(async (session, req: Request) => {
  const denied = forbidUnless(session, "ads.manage", "Solo el dueño o un admin importan leads");
  if (denied) return denied;
  const brandParam = new URL(req.url).searchParams.get("brandId");
  let brandIds = allowedBrandIds(session);
  if (brandParam) brandIds = [(await resolveBrandParam(session, brandParam)).id];
  return Response.json({ imports: await listLeadImports(session.organizationId, brandIds) });
});

export const POST = withAuth(async (session, req: Request) => {
  const denied = forbidUnless(session, "ads.manage", "Solo el dueño o un admin importan leads");
  if (denied) return denied;
  const form = await readLeadImportForm(req);
  if (!form.ok) return form.response;
  const { id: brandId } = await resolveBrandParam(session, form.options.brandId);
  try {
    const result = await commitLeadImport({
      organizationId: session.organizationId,
      brandId,
      userId: session.userId,
      fileName: form.fileName,
      bytes: form.bytes,
      mapping: form.options.mapping,
      templateName: form.options.templateName ?? null,
      templateVars: form.options.templateVars,
      sendEmail: form.options.sendEmail ?? false,
      extraTags: form.options.extraTags,
    });
    const detail = await getLeadImport(session.organizationId, result.importId);
    return Response.json({ import: detail?.import ?? null, result }, { status: 201 });
  } catch (err) {
    if (err instanceof LeadImportError) return apiError(422, err.code, err.message);
    throw err;
  }
});
