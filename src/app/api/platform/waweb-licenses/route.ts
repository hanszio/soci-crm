import { z } from "zod";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { listOrganizations } from "@/server/orgs/create";
import { isPlatformOwner } from "@/server/orgs/platform";
import { waWebDisabledResponse, waWebEnabled } from "@/server/waweb/flag";
import { getLicense, saveLicense, seatsUsed } from "@/server/waweb/license";

export const dynamic = "force-dynamic";

/**
 * Licencias de la extensión de WhatsApp Web (`WA_WEB_EXT`; apagada → 404).
 * Solo el propietario de la plataforma; para el resto la ruta no existe (404).
 *
 * GET → `{ licenses: [{ organizationId, name, slug, license, seatsUsed }] }`,
 *       una fila por empresa (`license` null si no tiene).
 * PUT `{ organizationId, seats, validUntil, notes? }` → `{ license }`.
 */

const list = withAuth(async (session) => {
  if (!(await isPlatformOwner(session))) return apiError(404, "not_found", "No encontrado");
  const licenses = await Promise.all(
    (await listOrganizations()).map(async ({ id, name, slug }) => ({
      organizationId: id,
      name,
      slug,
      license: await getLicense(id),
      seatsUsed: await seatsUsed(id),
    }))
  );
  return Response.json({ licenses });
});

const putSchema = z.object({
  organizationId: z.string().trim().min(1),
  seats: z.number().int().min(1).max(1000),
  /** ISO 8601; null es sin vencimiento. */
  validUntil: z.string().datetime({ offset: true }).nullable(),
  notes: z.string().trim().max(500).nullish(),
});

const save = withAuth(async (session, req: Request) => {
  if (!(await isPlatformOwner(session))) return apiError(404, "not_found", "No encontrado");
  const body = await parseBody(req, putSchema);
  if (!body.ok) return body.response;
  const { organizationId, seats, validUntil, notes } = body.data;
  if (!(await listOrganizations()).some((o) => o.id === organizationId)) {
    return apiError(404, "not_found", "La empresa no existe");
  }
  const license = await saveLicense({
    organizationId,
    seats,
    validUntil: validUntil ? new Date(validUntil) : null,
    notes,
  });
  return Response.json({ license });
});

// La bandera se mira antes de autenticar: apagada, la ruta no existe.
export async function GET(): Promise<Response> {
  return waWebEnabled() ? list() : waWebDisabledResponse();
}

export async function PUT(req: Request): Promise<Response> {
  return waWebEnabled() ? save(req) : waWebDisabledResponse();
}
