import { z } from "zod";
import { apiError, forbidUnless, parseBody, withAuth } from "@/lib/api";
import { resolveBrandParam } from "@/lib/auth/permissions";
import { CONNECTOR_ORDER } from "@/lib/agenda-connectors";
import { agendaDisabledResponse, agendaEnabled } from "@/server/agenda/flag";
import {
  CalendarSettingsError,
  getSettings,
  upsertSettings,
} from "@/server/agenda/settings";

export const dynamic = "force-dynamic";

/**
 * 015 — La configuración de la agenda del negocio.
 *
 * Una instancia sin configurar responde 200 con los defaults, no 404: la
 * agenda ya es usable el día que se enciende.
 *
 * Jamás devuelve credenciales de un conector — esas viven en su propio
 * endpoint y solo salen como últimos 4 dígitos.
 */
export const GET = withAuth(async (session, req: Request) => {
  if (!agendaEnabled()) return agendaDisabledResponse();
  // 023: una agenda por marca (`?brandId=`); sin ella, la por defecto.
  const { id: brandId } = await resolveBrandParam(
    session,
    new URL(req.url).searchParams.get("brandId"),
    { fallback: true }
  );
  const settings = await getSettings(session.organizationId, brandId);
  return Response.json({ settings });
});

const intervalSchema = z.object({
  start: z.string(),
  end: z.string(),
});

const putSchema = z.object({
  weeklyHours: z.record(z.string(), z.array(intervalSchema)).optional(),
  slotMinutes: z.number().optional(),
  bufferMinutes: z.number().optional(),
  minNoticeHours: z.number().optional(),
  maxDaysAhead: z.number().optional(),
  timezone: z.string().optional(),
  // El catálogo manda: un conector que no existe se rechaza aquí, y el
  // servicio lo vuelve a comprobar por si el llamador no es esta ruta.
  connector: z
    .string()
    .refine((v) => (CONNECTOR_ORDER as readonly string[]).includes(v), {
      message: "Conector desconocido",
    })
    .optional(),
  meetingLink: z.string().nullish(),
  // Se normaliza en el servicio: lo desconocido se descarta, lo vacío cae al
  // default. Aquí solo se exige la forma.
  modalities: z.array(z.string()).optional(),
  address: z.string().nullish(),
});

/**
 * Guarda lo que se pueda salvar: los enteros fuera de rango se recortan y los
 * intervalos mal escritos se descartan, en vez de tumbar el horario entero por
 * una celda. Lo que sí se rechaza es lo que rompería el motor después: una
 * zona horaria que el runtime no conoce, o un conector inexistente.
 */
export const PUT = withAuth(async (session, req: Request) => {
  if (!agendaEnabled()) return agendaDisabledResponse();
  const denied = forbidUnless(session, "calendar.manage", "Solo el dueño o un admin editan la agenda");
  if (denied) return denied;
  // 023: con varias marcas, `?brandId=` es obligatorio.
  const { id: brandId } = await resolveBrandParam(
    session,
    new URL(req.url).searchParams.get("brandId")
  );
  const body = await parseBody(req, putSchema);
  if (!body.ok) return body.response;

  try {
    const settings = await upsertSettings(session.organizationId, brandId, {
      ...body.data,
      // `undefined` = no lo tocaron; `null` = lo vaciaron a propósito.
      meetingLink:
        body.data.meetingLink === undefined ? undefined : body.data.meetingLink,
      address: body.data.address === undefined ? undefined : body.data.address,
    });
    return Response.json({ settings });
  } catch (err) {
    if (err instanceof CalendarSettingsError) {
      return apiError(422, "invalid_body", err.message);
    }
    throw err;
  }
});
