import { eq } from "drizzle-orm";
import { apiError } from "@/lib/api";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { waWebDisabledResponse, waWebEnabled } from "@/server/waweb/flag";
import { authorizeExtension } from "@/server/waweb/http";

export const dynamic = "force-dynamic";

/** A qué marca y empresa apunta el token: el «Probar conexión» de la extensión. */
export async function GET(req: Request): Promise<Response> {
  if (!waWebEnabled()) return waWebDisabledResponse();
  try {
    const auth = await authorizeExtension(req);
    if (auth instanceof Response) return auth;
    const db = getDb();
    const [brand] = await db
      .select({ id: schema.brand.id, name: schema.brand.name })
      .from(schema.brand)
      .where(
        scoped(schema.brand.organizationId, auth.organizationId, eq(schema.brand.id, auth.brandId))
      )
      .limit(1);
    const [organization] = await db
      .select({ id: schema.organization.id, name: schema.organization.name })
      .from(schema.organization)
      .where(scoped(schema.organization.id, auth.organizationId))
      .limit(1);
    if (!brand || !organization) return apiError(401, "unauthorized", "Token inválido o revocado");
    return Response.json({ brand, organization });
  } catch (err) {
    console.error("[waweb] falló la consulta:", err instanceof Error ? err.name : "error");
    return apiError(500, "internal", "Error interno");
  }
}
