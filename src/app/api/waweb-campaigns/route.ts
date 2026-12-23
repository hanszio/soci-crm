import { z } from "zod";
import { apiError, parseBody } from "@/lib/api";
import { resolveBrandParam } from "@/lib/auth/permissions";
import { createCampaign, listCampaigns } from "@/server/waweb/campaigns";
import { campaignRoute, visibleBrands } from "@/server/waweb/http";

export const dynamic = "force-dynamic";

/**
 * Campañas de WhatsApp Web (`WA_WEB_EXT`; apagada → 404).
 *
 * GET  `?brandId=` → `{ campaigns }`; sin `brandId`, las de las marcas visibles.
 * POST `{ brandId?, name, ...campos }` → 201 `{ campaign }`, en borrador.
 */
export const GET = campaignRoute(async (session, req) => {
  const brandId = new URL(req.url).searchParams.get("brandId");
  const brandIds = brandId ? [(await resolveBrandParam(session, brandId)).id] : visibleBrands(session);
  return Response.json({ campaigns: await listCampaigns(session.organizationId, brandIds) });
});

// Los campos los valida `createCampaign`; aquí solo que venga un objeto.
const createSchema = z.object({ brandId: z.string().trim().min(1).optional() }).passthrough();

export const POST = campaignRoute(async (session, req) => {
  const body = await parseBody(req, createSchema);
  if (!body.ok) return body.response;
  const { brandId, ...fields } = body.data;
  if (typeof fields.name !== "string") return apiError(422, "invalid", "Ponle un nombre a la campaña");
  const brand = await resolveBrandParam(session, brandId, { fallback: true });
  const campaign = await createCampaign({
    organizationId: session.organizationId,
    brandId: brand.id,
    userId: session.userId,
    fields,
  });
  return Response.json({ campaign }, { status: 201 });
});
