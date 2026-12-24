import { z } from "zod";
import { apiError, parseBody } from "@/lib/api";
import { brandTransport, claimOutbox, OUTBOX_LEASE_MS } from "@/server/waweb/channel";
import { extensionRoute } from "@/server/waweb/http";

export const dynamic = "force-dynamic";

const claimSchema = z.object({ max: z.number().int().min(1).max(5).default(3) });

/** 028 — Toma los próximos envíos de la marca del token. */
export const POST = extensionRoute(async (auth, req) => {
  if ((await brandTransport(auth.organizationId, auth.brandId)) !== "web") {
    return apiError(409, "not_channel", "La marca no atiende por WhatsApp Web");
  }
  const body = await parseBody(req, claimSchema);
  if (!body.ok) return body.response;
  return Response.json({ leaseMs: OUTBOX_LEASE_MS, items: await claimOutbox(auth, body.data.max ?? 3) });
});
