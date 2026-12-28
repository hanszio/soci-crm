import { apiError } from "@/lib/api";
import { extensionCampaignRoute, tokenCampaign } from "@/server/waweb/http";
import { campaignSamples } from "@/server/waweb/preview";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** Tres textos de ejemplo (ver `campaignSamples`). */
export const POST = extensionCampaignRoute(async (auth, _req, { params }: Params) => {
  const campaign = await tokenCampaign(auth, (await params).id);
  if (campaign.bodies.length === 0) return apiError(422, "invalid", "Escribe al menos un texto");
  return Response.json({ samples: await campaignSamples(auth.organizationId, campaign) });
});
