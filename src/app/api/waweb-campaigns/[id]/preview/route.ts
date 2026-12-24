import { apiError } from "@/lib/api";
import { campaignRoute, ownedCampaign } from "@/server/waweb/http";
import { campaignSamples } from "@/server/waweb/preview";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** Tres textos de ejemplo (ver `campaignSamples`). */
export const POST = campaignRoute(async (session, _req, { params }: Params) => {
  const campaign = await ownedCampaign(session, (await params).id);
  if (campaign.bodies.length === 0) return apiError(422, "invalid", "Escribe al menos un texto");
  return Response.json({ samples: await campaignSamples(session.organizationId, campaign) });
});
