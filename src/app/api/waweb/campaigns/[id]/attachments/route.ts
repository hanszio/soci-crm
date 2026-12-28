import { apiError } from "@/lib/api";
import { addAttachment } from "@/server/waweb/campaigns";
import { attachmentView, extensionCampaignRoute, tokenCampaign } from "@/server/waweb/http";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** Sube un adjunto (multipart, campo `file`) → 201 `{ attachment }`. */
export const POST = extensionCampaignRoute(async (auth, req, { params }: Params) => {
  const { id } = await tokenCampaign(auth, (await params).id);
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return apiError(422, "invalid", "Falta el archivo (campo `file`)");
  const attachment = await addAttachment(auth.organizationId, id, {
    data: Buffer.from(await file.arrayBuffer()),
    mimeType: file.type || "application/octet-stream",
    fileName: file.name || "archivo",
  });
  return Response.json({ attachment: attachmentView(attachment) }, { status: 201 });
});
