import { z } from "zod";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { BrandError, getBrand } from "@/server/brands";
import { testConnection } from "@/server/whatsapp/connect";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  phoneNumberId: z.string().trim().min(1),
  token: z.string().trim().min(1),
  /** 023: marca para la que se prueba el número (solo se valida que sea suya). */
  brandId: z.string().trim().min(1).optional(),
});

function canManage(role: string): boolean {
  return role === "owner" || role === "admin";
}

/** Prueba de conexión: valida token↔número, NO guarda (FR-040). */
export const POST = withAuth(async (session, req: Request) => {
  if (!canManage(session.role)) {
    return apiError(403, "forbidden", "Solo el dueño o un administrador");
  }
  const body = await parseBody(req, bodySchema);
  if (!body.ok) return body.response;

  if (body.data.brandId) {
    try {
      await getBrand(session.organizationId, body.data.brandId);
    } catch (err) {
      if (err instanceof BrandError) {
        return apiError(404, "brand_not_found", err.message);
      }
      throw err;
    }
  }

  const check = await testConnection(body.data.phoneNumberId, body.data.token);
  if (!check.ok) {
    const status = check.code === "meta_unavailable" ? 503 : 422;
    return apiError(status, check.code, check.message);
  }
  return Response.json({
    ok: true,
    displayPhoneNumber: check.displayPhoneNumber,
    verifiedName: check.verifiedName,
  });
});
