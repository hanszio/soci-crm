import { apiError } from "@/lib/api";
import { removeAttachment } from "@/server/waweb/campaigns";
import { extensionCampaignRoute, tokenCampaign } from "@/server/waweb/http";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string; aid: string }> };

export const DELETE = extensionCampaignRoute(async (auth, _req, { params }: Params) => {
  const { id, aid } = await params;
  await tokenCampaign(auth, id);
  const removed = await removeAttachment(auth.organizationId, id, aid);
  return removed ? Response.json({ ok: true }) : apiError(404, "not_found", "No encontrado");
});
