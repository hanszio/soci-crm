import { apiError, withAuth } from "@/lib/api";
import { BrandError } from "@/server/brands";
import {
  resolveTemplateBrand,
  syncTemplates,
  TemplateError,
  templateErrorStatus,
} from "@/server/whatsapp/templates";

export const dynamic = "force-dynamic";

/**
 * Sincroniza estados de plantillas por Graph API (pull). Vía universal para
 * el modo agencia: los webhooks de plantillas no siguen el override de
 * callback (limitación de Meta documentada en el README).
 *
 * 023: sincroniza la cuenta de UNA marca: `?brandId=` (o `{ brandId }` en el
 * cuerpo); sin él, la marca por defecto.
 */
export const POST = withAuth(async (session, req: Request) => {
  let requested = new URL(req.url).searchParams.get("brandId");
  if (!requested) {
    const raw: unknown = await req.json().catch(() => null);
    if (raw && typeof raw === "object" && "brandId" in raw) {
      const value = (raw as { brandId: unknown }).brandId;
      if (typeof value === "string" && value.trim()) requested = value.trim();
    }
  }
  try {
    const brandId = await resolveTemplateBrand(
      session.organizationId,
      requested
    );
    const updated = await syncTemplates(session.organizationId, brandId);
    return Response.json({ ok: true, updated });
  } catch (err) {
    if (err instanceof TemplateError) {
      return apiError(templateErrorStatus(err), err.code, err.message);
    }
    if (err instanceof BrandError) {
      return apiError(404, "brand_not_found", err.message);
    }
    throw err;
  }
});
