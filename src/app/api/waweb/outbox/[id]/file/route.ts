import { apiError } from "@/lib/api";
import { outboxFile } from "@/server/waweb/channel";
import { extensionRoute } from "@/server/waweb/http";
import { readMediaFile } from "@/server/whatsapp/media";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** 028 — El archivo de un envío de la cola, para adjuntarlo en WhatsApp Web. */
export const GET = extensionRoute(async (auth, _req, { params }: Params) => {
  const file = await outboxFile(auth, (await params).id);
  if (!file) return apiError(404, "not_found", "Archivo no encontrado");
  const data = await readMediaFile(auth.organizationId, file.assetId);
  const name = encodeURIComponent(file.fileName);
  return new Response(new Uint8Array(data), {
    headers: {
      "content-type": file.mimeType,
      "content-disposition": `attachment; filename="${name}"; filename*=UTF-8''${name}`,
      "cache-control": "private, max-age=0",
      "x-content-type-options": "nosniff",
    },
  });
});
