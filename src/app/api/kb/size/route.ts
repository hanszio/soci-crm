import { asc, eq, isNull, or } from "drizzle-orm";
import { withAuth } from "@/lib/api";
import { resolveBrandParam } from "@/lib/auth/permissions";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { renderKb } from "@/server/ai/prompts";

export const dynamic = "force-dynamic";

/**
 * Tamaño estimado del knowledge base (FR-020). v1 inyecta el KB completo al
 * prompt; umbral de aviso heurístico: ~24.000 caracteres (≈6k tokens).
 */
const WARN_CHARS = 24_000;

export const GET = withAuth(async (session, req: Request) => {
  // 023: lo que entra al prompt de UNA marca: sus fichas más las compartidas.
  const brand = await resolveBrandParam(
    session,
    new URL(req.url).searchParams.get("brandId"),
    { fallback: true }
  );
  const db = getDb();
  const entries = await db
    .select()
    .from(schema.kbEntry)
    .where(
      scoped(
        schema.kbEntry.organizationId,
        session.organizationId,
        or(eq(schema.kbEntry.brandId, brand.id), isNull(schema.kbEntry.brandId))
      )
    )
    .orderBy(asc(schema.kbEntry.createdAt));
  const chars = renderKb(entries).length;
  return Response.json({
    chars,
    warnAt: WARN_CHARS,
    warning: chars >= WARN_CHARS,
  });
});
