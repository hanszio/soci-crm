import { apiError } from "@/lib/api";
import { removeAttachment } from "@/server/waweb/campaigns";
import { campaignRoute, ownedCampaign } from "@/server/waweb/http";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string; aid: string }> };

export const DELETE = campaignRoute(async (session, _req, { params }: Params) => {
  const { id, aid } = await params;
  await ownedCampaign(session, id);
  const removed = await removeAttachment(session.organizationId, id, aid);
  return removed ? Response.json({ ok: true }) : apiError(404, "not_found", "No encontrado");
});
