import { z } from "zod";
import { apiError, parseBody } from "@/lib/api";
import { createCampaign, getCampaign, listCampaigns } from "@/server/waweb/campaigns";
import { extensionCampaignRoute, extensionRoute } from "@/server/waweb/http";

export const dynamic = "force-dynamic";

/** Campañas en borrador, activas y pausadas de la marca del token, con sus conteos. */
export const GET = extensionRoute(async ({ organizationId, brandId }) => {
  const rows = await listCampaigns(organizationId, [brandId], ["borrador", "activa", "pausada"]);
  const details = await Promise.all(rows.map((row) => getCampaign(organizationId, [brandId], row.id)));
  const campaigns = details.flatMap((c) =>
    c
      ? [
          {
            id: c.id,
            name: c.name,
            status: c.status,
            total: c.total,
            sent: c.sent,
            failed: c.failed,
            skipped: c.skipped,
            counts: c.counts,
            dailyCap: c.dailyCap,
            windowStartHour: c.windowStartHour,
            windowEndHour: c.windowEndHour,
            timezone: c.timezone,
            delayMinSec: c.delayMinSec,
            delayMaxSec: c.delayMaxSec,
          },
        ]
      : []
  );
  return Response.json({ campaigns });
});

// Los campos los valida `createCampaign`; aquí solo que venga un objeto.
const createSchema = z.object({}).passthrough();

/** Crea una campaña en borrador en la marca del token → 201 `{ campaign }`. */
export const POST = extensionCampaignRoute(async (auth, req) => {
  const body = await parseBody(req, createSchema);
  if (!body.ok) return body.response;
  if (typeof body.data.name !== "string") return apiError(422, "invalid", "Ponle un nombre a la campaña");
  const campaign = await createCampaign({
    organizationId: auth.organizationId,
    brandId: auth.brandId,
    userId: auth.userId,
    fields: body.data,
  });
  return Response.json({ campaign }, { status: 201 });
});
