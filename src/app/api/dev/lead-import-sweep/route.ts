import { z } from "zod";
import { mockGuard } from "@/lib/dev-guard";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { guardedLeadImportSweep, type LeadSweepResult } from "@/server/lead-imports/sweep";

export const dynamic = "force-dynamic";

/**
 * 027 — Corre el barrido de envío de leads para la empresa de la sesión
 * (solo entorno de pruebas). Por defecto sin ventana horaria ni pausa, para
 * que el self-test no espere; `untilIdle` repite pasadas hasta que no quede
 * nada que enviar (máx. 50).
 */
const bodySchema = z.object({
  window: z.boolean().default(false),
  pause: z.boolean().default(false),
  untilIdle: z.boolean().default(true),
});

const handler = withAuth(async (session, req: Request) => {
  if (session.role !== "owner" && session.role !== "admin") {
    return apiError(403, "forbidden", "Solo la dueña o un admin");
  }
  const body = await parseBody(req, bodySchema);
  if (!body.ok) return body.response;
  const deps = {
    ...(body.data.window === true ? {} : { window: null }),
    ...(body.data.pause === true ? {} : { pauseMs: () => 0, nextAllowed: new Map<string, number>() }),
  };
  const passes: LeadSweepResult[] = [];
  for (let i = 0; i < (body.data.untilIdle === false ? 1 : 50); i++) {
    const r = await guardedLeadImportSweep({ organizationId: session.organizationId, deps });
    if (!r) return apiError(409, "busy", "Hay un barrido en curso: reintenta en unos segundos");
    passes.push(r);
    if (r.rows.length === 0) break;
  }
  return Response.json({
    passes: passes.length,
    rows: passes.flatMap((p) => p.rows),
    finished: passes.flatMap((p) => p.finished),
  });
});

export async function POST(req: Request) {
  // El gate va antes que la sesión: en producción es 404 sin más.
  const guard = mockGuard();
  if (guard) return guard;
  return handler(req);
}
