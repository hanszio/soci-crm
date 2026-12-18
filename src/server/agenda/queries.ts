import { desc, eq, inArray, isNull, or } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { partsInTz } from "@/lib/time/slots";
import { getSettings } from "@/server/agenda/settings";
import { getDefaultBrand } from "@/server/brands";

/** 015 — Listado de citas para la UI, con la hora en la zona del negocio. */

export type BookingListItem = {
  id: string;
  kind: "session" | "block";
  status: "agendada" | "realizada" | "no_show" | "cancelada";
  source: "manual" | "ai";
  scheduledAtUtc: string;
  durationMinutes: number;
  date: string;
  time: string;
  weekday: string;
  contact: { id: string; name: string; nationality: string | null } | null;
  /** 023/024 — Marca de la cita (para el filtro de marca). */
  brandId: string;
  conversationId: string | null;
  modality: "presencial" | "llamada" | "videollamada";
  /** Con qué conector nació la entrega de esta cita. */
  connector: string | null;
  meetingLink: string | null;
  /** El proveedor falló al crear la reunión: se puede reintentar. */
  linkPending: boolean;
  isTest: boolean;
  notes: string | null;
};

/**
 * `allowedBrandIds`: null = todas; una lista = solo las citas de esas marcas
 * (lo que devuelve `allowedBrandIds(session)`). Una cita sin marca cuenta como
 * de la marca por defecto.
 */
export async function listBookings(
  organizationId: string,
  allowedBrandIds: string[] | null = null
): Promise<BookingListItem[]> {
  const db = getDb();
  const fallback = (await getDefaultBrand(organizationId)).id;
  const brandCond = allowedBrandIds
    ? or(
        inArray(schema.booking.brandId, allowedBrandIds.length ? allowedBrandIds : ["__none__"]),
        allowedBrandIds.includes(fallback) ? isNull(schema.booking.brandId) : undefined
      )
    : undefined;
  const rows = await db
    .select({
      booking: schema.booking,
      contactId: schema.contact.id,
      contactName: schema.contact.name,
      contactNationality: schema.contact.nationality,
    })
    .from(schema.booking)
    .leftJoin(schema.contact, eq(schema.booking.contactId, schema.contact.id))
    .where(scoped(schema.booking.organizationId, organizationId, brandCond))
    .orderBy(desc(schema.booking.scheduledAt))
    .limit(200);

  // 023: cada cita se muestra en la zona horaria de la agenda de su marca.
  const timezones = new Map<string, string>();
  for (const r of rows) {
    const brandId = r.booking.brandId ?? fallback;
    if (timezones.has(brandId)) continue;
    timezones.set(brandId, (await getSettings(organizationId, brandId)).timezone);
  }

  return rows.map((r) => {
    const scheduledAtUtc = r.booking.scheduledAt.toISOString();
    const parts = partsInTz(
      scheduledAtUtc,
      timezones.get(r.booking.brandId ?? fallback)!
    );
    return {
      id: r.booking.id,
      kind: r.booking.kind,
      status: r.booking.status,
      source: r.booking.source,
      scheduledAtUtc,
      durationMinutes: r.booking.durationMinutes,
      date: parts.date,
      time: parts.time,
      weekday: parts.weekday,
      contact: r.contactId
        ? { id: r.contactId, name: r.contactName ?? "", nationality: r.contactNationality ?? null }
        : null,
      brandId: r.booking.brandId ?? fallback,
      conversationId: r.booking.conversationId,
      modality: r.booking.modality ?? "videollamada",
      connector: r.booking.connector,
      meetingLink: r.booking.meetingLink,
      linkPending: r.booking.linkPending,
      isTest: r.booking.isTest,
      notes: r.booking.notes,
    };
  });
}
