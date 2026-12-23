import { z } from "zod";
import { parseBody } from "@/lib/api";
import { reportResult } from "@/server/waweb/dispatch";
import { extensionRoute } from "@/server/waweb/http";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const reportSchema = z.object({
  recipientId: z.string().min(1).max(64),
  outcome: z.enum(["enviado", "fallido", "error"]),
  reason: z.string().max(40).nullish(),
});

/** Resultado de un envío reclamado por este token. */
export const POST = extensionRoute(async ({ organizationId, brandId, tokenId }, req, { params }: Params) => {
  const { id } = await params;
  const body = await parseBody(req, reportSchema);
  if (!body.ok) return body.response;
  return Response.json(
    await reportResult({ organizationId, brandId, tokenId, campaignId: id, ...body.data })
  );
});
