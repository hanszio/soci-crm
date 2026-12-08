import { z } from "zod";
import { apiError, forbidUnless, parseBody, withAuth } from "@/lib/api";
import { assertBrandAccess } from "@/lib/auth/permissions";
import { archiveBrand, BrandError, getBrand, updateBrand } from "@/server/brands";
import { brandFieldsSchema, publicBrand } from "../shared";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** Errores del módulo de marcas → respuesta. Una marca ajena es un 404. */
function brandErrorResponse(err: unknown): Response | null {
  if (!(err instanceof BrandError)) return null;
  if (err.code === "not_found") return apiError(404, "not_found", err.message);
  return apiError(409, err.code, err.message);
}

export const GET = withAuth(async (session, _req: Request, ctx: Params) => {
  const { id } = await ctx.params;
  try {
    const brand = await getBrand(session.organizationId, id);
    assertBrandAccess(session, brand.id);
    return Response.json({ brand: publicBrand(brand) });
  } catch (err) {
    const res = brandErrorResponse(err);
    if (res) return res;
    throw err;
  }
});

const patchSchema = brandFieldsSchema.partial().extend({
  position: z.number().int().min(0).max(1000).optional(),
});

export const PATCH = withAuth(async (session, req: Request, ctx: Params) => {
  const denied = forbidUnless(session, "brands.manage", "Solo el dueño o un admin administran marcas");
  if (denied) return denied;
  const { id } = await ctx.params;
  const body = await parseBody(req, patchSchema);
  if (!body.ok) return body.response;
  try {
    const current = await getBrand(session.organizationId, id);
    if (current.archivedAt) return apiError(404, "not_found", "La marca está archivada");
    const { name, slug, color, logo, address, timezone, businessHours, position } = body.data;
    const brand = await updateBrand(session.organizationId, id, {
      name,
      slug,
      // `null` vacía el campo; ausente lo deja como estaba.
      color,
      logo,
      address,
      timezone,
      businessHours: businessHours === undefined ? undefined : businessHours,
      position,
    });
    return Response.json({ brand: publicBrand(brand) });
  } catch (err) {
    const res = brandErrorResponse(err);
    if (res) return res;
    throw err;
  }
});

/** Archiva la marca (no la borra: sus conversaciones y leads siguen ahí). */
export const DELETE = withAuth(async (session, _req: Request, ctx: Params) => {
  const denied = forbidUnless(session, "brands.manage", "Solo el dueño o un admin administran marcas");
  if (denied) return denied;
  const { id } = await ctx.params;
  try {
    await archiveBrand(session.organizationId, id);
    return Response.json({ archived: true });
  } catch (err) {
    const res = brandErrorResponse(err);
    if (res) return res;
    throw err;
  }
});
