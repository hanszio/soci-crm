import { asc, eq } from "drizzle-orm";
import { mockGuard } from "@/lib/dev-guard";
import { withAuth } from "@/lib/api";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";

export const dynamic = "force-dynamic";

/**
 * 020 — Lectura de `guard_event` para el self-test (solo entorno de pruebas).
 * Devuelve SOLO `kind`, `rule`, `applied`, `detail` y `conversationId` de la
 * empresa de la sesión, en orden de llegada. `?conversationId=` filtra.
 */
const handler = withAuth(async (session, req: Request) => {
  const conversationId = new URL(req.url).searchParams.get("conversationId");
  const rows = await getDb()
    .select({
      kind: schema.guardEvent.kind,
      rule: schema.guardEvent.rule,
      applied: schema.guardEvent.applied,
      detail: schema.guardEvent.detail,
      conversationId: schema.guardEvent.conversationId,
    })
    .from(schema.guardEvent)
    .where(
      scoped(
        schema.guardEvent.organizationId,
        session.organizationId,
        conversationId ? eq(schema.guardEvent.conversationId, conversationId) : undefined
      )
    )
    .orderBy(asc(schema.guardEvent.createdAt));
  return Response.json({ events: rows });
});

export async function GET(req: Request) {
  // El gate va antes que la sesión: en producción es 404 sin más.
  const guard = mockGuard();
  if (guard) return guard;
  return handler(req);
}
