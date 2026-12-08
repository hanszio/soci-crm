import { z } from "zod";
import { mockGuard } from "@/lib/dev-guard";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { runServiceSweep } from "@/server/jobs/service-sweep";
import { isIsoDay } from "@/server/leads/service-dates";

export const dynamic = "force-dynamic";

/**
 * 025 — Ejecuta el barrido de operaciones una vez, para la empresa de la
 * sesión (solo entorno de pruebas). `today` simula el día (`YYYY-MM-DD`) en
 * todas sus marcas; sin él, el día real en la zona de cada marca.
 */
const bodySchema = z.object({
  today: z.string().refine(isIsoDay, "Fecha inválida (YYYY-MM-DD)").optional(),
});

const handler = withAuth(async (session, req: Request) => {
  if (session.role !== "owner" && session.role !== "admin") {
    return apiError(403, "forbidden", "Solo la dueña o un admin");
  }
  const body = await parseBody(req, bodySchema);
  if (!body.ok) return body.response;
  const result = await runServiceSweep({
    organizationId: session.organizationId,
    today: body.data.today,
  });
  return Response.json(result);
});

export async function POST(req: Request) {
  // El gate va antes que la sesión: en producción es 404 sin más.
  const guard = mockGuard();
  if (guard) return guard;
  return handler(req);
}
