import { apiError } from "@/lib/api";
import { getSendableItem, readItemFile } from "@/server/catalog/items";
import { waWebDisabledResponse, waWebEnabled } from "@/server/waweb/flag";
import { authorizeExtension } from "@/server/waweb/http";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** Descarga de un archivo activo del catálogo de la marca del token. */
export async function GET(req: Request, { params }: Params): Promise<Response> {
  if (!waWebEnabled()) return waWebDisabledResponse();
  try {
    const auth = await authorizeExtension(req);
    if (auth instanceof Response) return auth;
    const { id } = await params;
    const item = await getSendableItem(auth.organizationId, id, auth.brandId);
    if (!item) return apiError(404, "not_found", "Archivo no encontrado");
    const data = await readItemFile(item);
    const name = encodeURIComponent(item.fileName);
    return new Response(new Uint8Array(data), {
      headers: {
        "content-type": item.mimeType,
        "content-disposition": `attachment; filename="${name}"; filename*=UTF-8''${name}`,
        "cache-control": "private, max-age=0",
        "x-content-type-options": "nosniff",
      },
    });
  } catch (err) {
    console.error("[waweb] falló la descarga:", err instanceof Error ? err.name : "error");
    return apiError(500, "internal", "Error interno");
  }
}
