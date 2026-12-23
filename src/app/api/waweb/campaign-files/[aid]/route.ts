import { apiError } from "@/lib/api";
import { getAttachment } from "@/server/waweb/campaigns";
import { extensionRoute } from "@/server/waweb/http";
import { readMediaFile } from "@/server/whatsapp/media";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ aid: string }> };

/** Descarga de un adjunto de una campaña de la marca del token. */
export const GET = extensionRoute(async ({ organizationId, brandId }, _req, { params }: Params) => {
  const attachment = await getAttachment(organizationId, brandId, (await params).aid);
  if (!attachment) return apiError(404, "not_found", "Archivo no encontrado");
  const data = await readMediaFile(organizationId, attachment.id);
  const name = encodeURIComponent(attachment.fileName);
  return new Response(new Uint8Array(data), {
    headers: {
      "content-type": attachment.mimeType,
      "content-disposition": `attachment; filename="${name}"; filename*=UTF-8''${name}`,
      "cache-control": "private, max-age=0",
      "x-content-type-options": "nosniff",
    },
  });
});
