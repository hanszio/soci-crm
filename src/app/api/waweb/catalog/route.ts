import { listActiveItems } from "@/server/catalog/items";
import { extensionRoute } from "@/server/waweb/http";

export const dynamic = "force-dynamic";

/** Lo que se puede enviar desde la extensión: catálogo activo de la marca del token y el compartido. */
export const GET = extensionRoute(async ({ organizationId, brandId }) => {
  const rows = await listActiveItems(organizationId, brandId);
  const items = rows.map(({ id, title, kind, fileName, fileSize }) => ({ id, title, kind, fileName, fileSize }));
  return Response.json({ items });
});
