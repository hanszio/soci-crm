import { z } from "zod";
import { parseBody } from "@/lib/api";
import { cancelCampaign, pauseCampaign, resumeCampaign, startCampaign } from "@/server/waweb/campaigns";
import { campaignRoute, ownedCampaign } from "@/server/waweb/http";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const stateSchema = z.object({
  action: z.enum(["start", "pause", "resume", "cancel"]),
  consent: z.boolean().optional(),
});

/** `start` exige `consent: true`. Una transición que no toca da 409. */
export const POST = campaignRoute(async (session, req, { params }: Params) => {
  const { id } = await ownedCampaign(session, (await params).id);
  const body = await parseBody(req, stateSchema);
  if (!body.ok) return body.response;
  const { organizationId, userId } = session;
  const { action, consent } = body.data;
  const campaign =
    action === "start"
      ? await startCampaign({ organizationId, campaignId: id, userId, consent })
      : await { pause: pauseCampaign, resume: resumeCampaign, cancel: cancelCampaign }[action](organizationId, id);
  return Response.json({ campaign });
});
