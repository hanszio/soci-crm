import { z } from "zod";
import { apiError, forbidUnless, parseBody, withAuth } from "@/lib/api";
import { allowedBrandIds, resolveBrandParam } from "@/lib/auth/permissions";
import { waWebDisabledResponse, waWebEnabled } from "@/server/waweb/flag";
import { getLicense, LicenseError, licenseProblem, seatsUsed } from "@/server/waweb/license";
import { createWaWebToken, listWaWebTokens } from "@/server/waweb/tokens";

export const dynamic = "force-dynamic";

/**
 * Tokens de la extensión de WhatsApp Web (`WA_WEB_EXT`; apagada → 404).
 *
 * GET  `?brandId=` → `{ tokens: WaWebTokenView[] }`; sin `brandId`, los de las
 *      marcas que el usuario ve. Además `license`, de toda la empresa:
 *      `{ seats, used, validUntil, active }` o null.
 * POST `{ brandId?, name }` → 201 `{ token, record }`. Única vez que el token
 *      viaja en claro. Sin licencia vigente o sin puestos libres → 409.
 */

const MESSAGE = "Solo el dueño o un admin administran los tokens de la extensión";

const list = withAuth(async (session, req: Request) => {
  const denied = forbidUnless(session, "brands.manage", MESSAGE);
  if (denied) return denied;
  const brandId = new URL(req.url).searchParams.get("brandId");
  // `allowedBrandIds` devuelve null para quien ve todas las marcas.
  const brandIds = brandId
    ? [(await resolveBrandParam(session, brandId)).id]
    : (allowedBrandIds(session) ?? "all");
  const license = await getLicense(session.organizationId);
  return Response.json({
    tokens: await listWaWebTokens(session.organizationId, brandIds),
    license: license
      ? {
          seats: license.seats,
          used: await seatsUsed(session.organizationId),
          validUntil: license.validUntil,
          active: licenseProblem(license) === null,
        }
      : null,
  });
});

const createSchema = z.object({
  brandId: z.string().trim().min(1).optional(),
  name: z.string().trim().min(1).max(60),
});

const create = withAuth(async (session, req: Request) => {
  const denied = forbidUnless(session, "brands.manage", MESSAGE);
  if (denied) return denied;
  const body = await parseBody(req, createSchema);
  if (!body.ok) return body.response;
  const brand = await resolveBrandParam(session, body.data.brandId, { fallback: true });
  try {
    const created = await createWaWebToken({
      organizationId: session.organizationId,
      brandId: brand.id,
      userId: session.userId,
      name: body.data.name,
    });
    return Response.json(created, { status: 201 });
  } catch (err) {
    if (err instanceof LicenseError) return apiError(409, err.code, err.message);
    throw err;
  }
});

// La bandera se mira antes de autenticar: apagada, la ruta no existe.
export async function GET(req: Request): Promise<Response> {
  return waWebEnabled() ? list(req) : waWebDisabledResponse();
}

export async function POST(req: Request): Promise<Response> {
  return waWebEnabled() ? create(req) : waWebDisabledResponse();
}
