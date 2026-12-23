import { z } from "zod";
import { parseBody } from "@/lib/api";
import { deleteCampaign, updateCampaign } from "@/server/waweb/campaigns";
import { attachmentView, campaignRoute, ownedCampaign } from "@/server/waweb/http";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** Detalle con adjuntos y conteo de destinatarios por estado. */
export const GET = campaignRoute(async (session, _req, { params }: Params) => {
  const { attachments, ...campaign } = await ownedCampaign(session, (await params).id);
  return Response.json({ campaign: { ...campaign, attachments: attachments.map(attachmentView) } });
});

// Los campos los valida `updateCampaign` sobre el conjunto completo.
const patchSchema = z.object({}).passthrough();

/** Edita campos; solo en borrador o pausada (409 si no). */
export const PATCH = campaignRoute(async (session, req, { params }: Params) => {
  const { id } = await ownedCampaign(session, (await params).id);
  const body = await parseBody(req, patchSchema);
  if (!body.ok) return body.response;
  return Response.json({ campaign: await updateCampaign(session.organizationId, id, body.data) });
});

/** Solo en borrador. */
export const DELETE = campaignRoute(async (session, _req, { params }: Params) => {
  const { id } = await ownedCampaign(session, (await params).id);
  await deleteCampaign(session.organizationId, id);
  return Response.json({ ok: true });
});
