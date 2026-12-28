import { claimNext } from "@/server/waweb/dispatch";
import { extensionRoute } from "@/server/waweb/http";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** Reclama el siguiente destinatario; `ok: false` trae el motivo para no enviar. */
export const POST = extensionRoute(async ({ organizationId, brandId, tokenId }, _req, { params }: Params) => {
  const { id } = await params;
  return Response.json(await claimNext({ organizationId, brandId, tokenId, campaignId: id }));
});
