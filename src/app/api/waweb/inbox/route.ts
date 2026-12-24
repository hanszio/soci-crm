import { apiError, parseBody } from "@/lib/api";
import { brandTransport, inboxSchema, ingestFromExtension } from "@/server/waweb/channel";
import { extensionRoute } from "@/server/waweb/http";

export const dynamic = "force-dynamic";

/** 028 — Lo que la extensión vio en WhatsApp Web (entrantes y lo que Hans escribió a mano). */
export const POST = extensionRoute(async (auth, req) => {
  if ((await brandTransport(auth.organizationId, auth.brandId)) !== "web") {
    return apiError(409, "not_channel", "La marca no atiende por WhatsApp Web");
  }
  const body = await parseBody(req, inboxSchema);
  if (!body.ok) return body.response;
  return Response.json(await ingestFromExtension(auth, body.data));
});
