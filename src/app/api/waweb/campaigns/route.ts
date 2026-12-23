import { getCampaign, listCampaigns } from "@/server/waweb/campaigns";
import { extensionRoute } from "@/server/waweb/http";

export const dynamic = "force-dynamic";

/** Campañas activas y pausadas de la marca del token, con sus conteos. */
export const GET = extensionRoute(async ({ organizationId, brandId }) => {
  const rows = await listCampaigns(organizationId, [brandId], ["activa", "pausada"]);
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
