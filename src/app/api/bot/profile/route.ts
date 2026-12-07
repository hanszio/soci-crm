import { asc, eq, isNull, or } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { apiError } from "@/lib/api";
import { scoped } from "@/lib/db/tenant";
import { getDefaultBrand, listBrands } from "@/server/brands";
import { requireBotKey, resolveInstanceOrg } from "@/server/bot/auth";
import { serializeBotProfile } from "@/server/bot/profile";

export const dynamic = "force-dynamic";

/**
 * Perfil del agente + knowledge base para un cerebro externo.
 * GET /api/bot/profile → {profile, kb, resources}. Sin caché: cada consulta
 * refleja lo que el dueño dejó en la UI al momento (el TTL vive del lado del
 * bot, que es quien sabe cada cuánto le conviene releer).
 *
 * 023: `?brandSlug=` elige la marca (sin él, la de por defecto). Salen su
 * perfil y sus fichas más las compartidas, nunca las de otra marca.
 */
export async function GET(req: Request) {
  const denied = requireBotKey(req);
  if (denied) return denied;

  const organizationId = await resolveInstanceOrg();
  if (!organizationId) {
    return apiError(409, "no_org", "La instancia aún no tiene organización");
  }

  const slug = new URL(req.url).searchParams.get("brandSlug");
  const brand = slug
    ? (await listBrands(organizationId)).find((b) => b.slug === slug)
    : await getDefaultBrand(organizationId);
  if (!brand) {
    return apiError(404, "brand_not_found", "La marca no existe en esta empresa");
  }

  const db = getDb();
  const profiles = await db
    .select()
    .from(schema.agentProfile)
    .where(
      scoped(
        schema.agentProfile.organizationId,
        organizationId,
        eq(schema.agentProfile.brandId, brand.id)
      )
    )
    .limit(1);
  const profile = profiles[0];
  if (!profile) {
    // Condición esperada (instancia sin perfil): el bot cae a su brief local.
    return apiError(404, "no_profile", "La instancia no tiene perfil de agente");
  }

  const kb = await db
    .select()
    .from(schema.kbEntry)
    .where(
      scoped(
        schema.kbEntry.organizationId,
        organizationId,
        or(eq(schema.kbEntry.brandId, brand.id), isNull(schema.kbEntry.brandId))
      )
    )
    .orderBy(asc(schema.kbEntry.createdAt));

  return Response.json(serializeBotProfile(profile, kb));
}
