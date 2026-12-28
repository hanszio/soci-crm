import { eq } from "drizzle-orm";
import { apiError } from "@/lib/api";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { createItem } from "@/server/catalog/items";
import { extensionRoute, forbidTokenUnless } from "@/server/waweb/http";

export const dynamic = "force-dynamic";

/** Sube un PDF o una imagen (`file`) al catálogo de la marca del token. */
export const POST = extensionRoute(async (auth, req: Request) => {
  const denied = await forbidTokenUnless(auth, "catalog.manage", "Solo el dueño o un admin editan el catálogo");
  if (denied) return denied;
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return apiError(422, "invalid", "Falta el archivo (campo `file`)");
  const fileName = (file.name || "archivo").slice(0, 120);
  // Un tipo o un tamaño no admitido lo traduce `extensionRoute` (415/413).
  const created = await createItem({
    organizationId: auth.organizationId,
    title: fileName.replace(/\.[^.]+$/, "").trim() || fileName,
    file: {
      data: Buffer.from(await file.arrayBuffer()),
      mimeType: file.type || "application/octet-stream",
      fileName,
    },
  });
  // El alta guarda el archivo sin marca; aquí se le pone la del token.
  await getDb()
    .update(schema.catalogItem)
    .set({ brandId: auth.brandId })
    .where(scoped(schema.catalogItem.organizationId, auth.organizationId, eq(schema.catalogItem.id, created.id)));
  const { id, title, kind, fileSize } = created;
  return Response.json({ item: { id, title, kind, fileName, fileSize } }, { status: 201 });
});
