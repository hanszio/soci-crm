import { and, desc, eq, inArray } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { TRIP_STATUS_LABEL } from "@/lib/traveller";
import type { FileEventDto, TripDto } from "@/lib/types";

/**
 * 024 — Lo que el File muestra además del titular: viajes e historial.
 *
 * El historial NO tiene tabla propia: se arma al leer con lo que el CRM ya
 * registra (conversaciones, bitácora de etapas, citas, viajes y anuncio de
 * origen). Las notas del agente no llevan fecha: se ven en "Notas internas".
 *
 * `visibleBrandIds` null = todas; si el usuario está limitado a ciertas marcas
 * (023), lo de otras marcas no viaja.
 */
export async function getContactFile(input: {
  organizationId: string;
  contactId: string;
  visibleBrandIds: string[] | null;
  showAmounts: boolean;
  createdAt: Date;
}): Promise<{ trips: TripDto[]; history: FileEventDto[] }> {
  const db = getDb();
  const org = input.organizationId;
  const brandVisible = (id: string | null | undefined) =>
    !input.visibleBrandIds || (id ? input.visibleBrandIds.includes(id) : true);

  const brands = await db
    .select({ id: schema.brand.id, name: schema.brand.name, color: schema.brand.color })
    .from(schema.brand)
    .where(scoped(schema.brand.organizationId, org));
  const brandOf = (id: string | null | undefined) => brands.find((b) => b.id === id) ?? null;
  const multiBrand = brands.length > 1;

  const [tripRows, conversations, stageEvents, bookings, ads] = await Promise.all([
    db
      .select()
      .from(schema.trip)
      .where(scoped(schema.trip.organizationId, org, eq(schema.trip.contactId, input.contactId)))
      .orderBy(desc(schema.trip.startDate)),
    db
      .select({
        id: schema.conversation.id,
        brandId: schema.conversation.brandId,
        createdAt: schema.conversation.createdAt,
      })
      .from(schema.conversation)
      .where(
        scoped(
          schema.conversation.organizationId,
          org,
          and(
            eq(schema.conversation.contactId, input.contactId),
            eq(schema.conversation.isTest, false)
          )
        )
      ),
    db
      .select({
        at: schema.leadStageEvent.occurredAt,
        from: schema.leadStageEvent.fromStageName,
        to: schema.leadStageEvent.toStageName,
        leadId: schema.leadStageEvent.leadId,
      })
      .from(schema.leadStageEvent)
      .where(
        scoped(
          schema.leadStageEvent.organizationId,
          org,
          eq(schema.leadStageEvent.contactId, input.contactId)
        )
      )
      .orderBy(desc(schema.leadStageEvent.occurredAt))
      .limit(60),
    db
      .select({
        at: schema.booking.scheduledAt,
        status: schema.booking.status,
        brandId: schema.booking.brandId,
        modality: schema.booking.modality,
      })
      .from(schema.booking)
      .where(
        scoped(
          schema.booking.organizationId,
          org,
          and(eq(schema.booking.contactId, input.contactId), eq(schema.booking.kind, "session"))
        )
      )
      .orderBy(desc(schema.booking.scheduledAt))
      .limit(30),
    db
      .select({
        at: schema.adAttribution.createdAt,
        headline: schema.adAttribution.headline,
        sourceType: schema.adAttribution.sourceType,
      })
      .from(schema.adAttribution)
      .where(
        scoped(
          schema.adAttribution.organizationId,
          org,
          eq(schema.adAttribution.contactId, input.contactId)
        )
      )
      .limit(10),
  ]);

  // Marca de cada lead, para filtrar la bitácora de etapas por marca visible.
  const leadIds = [...new Set(stageEvents.map((e) => e.leadId))];
  const leadBrand = new Map<string, string>();
  if (leadIds.length) {
    const rows = await db
      .select({ id: schema.lead.id, brandId: schema.lead.brandId })
      .from(schema.lead)
      .where(scoped(schema.lead.organizationId, org, inArray(schema.lead.id, leadIds)));
    for (const r of rows) leadBrand.set(r.id, r.brandId);
  }

  const trips: TripDto[] = tripRows
    .filter((t) => brandVisible(t.brandId))
    .map((t) => ({
      id: t.id,
      brand: brandOf(t.brandId),
      leadId: t.leadId,
      title: t.title,
      startDate: t.startDate,
      endDate: t.endDate,
      pax: t.pax,
      ...(input.showAmounts ? { amountCents: t.amountCents, currency: t.currency } : {}),
      status: t.status,
      details: t.details ?? null,
    }));

  const history: FileEventDto[] = [];
  history.push({ at: input.createdAt.toISOString(), kind: "contacto", text: "Primer contacto" });
  for (const c of conversations) {
    if (!brandVisible(c.brandId)) continue;
    const b = brandOf(c.brandId);
    history.push({
      at: c.createdAt.toISOString(),
      kind: "conversacion",
      text: multiBrand && b ? `Escribió a ${b.name}` : "Inició conversación",
      brand: multiBrand ? b : null,
    });
  }
  for (const e of stageEvents) {
    const bId = leadBrand.get(e.leadId);
    if (!brandVisible(bId)) continue;
    history.push({
      at: e.at.toISOString(),
      kind: "etapa",
      text: e.from ? `${e.from} → ${e.to}` : `Entró al embudo en ${e.to}`,
      brand: multiBrand ? brandOf(bId) : null,
    });
  }
  for (const b of bookings) {
    if (!brandVisible(b.brandId)) continue;
    history.push({
      at: b.at.toISOString(),
      kind: "cita",
      text: `Cita (${b.status})`,
      brand: multiBrand ? brandOf(b.brandId) : null,
    });
  }
  for (const t of trips) {
    history.push({
      at: `${t.startDate}T12:00:00.000Z`,
      kind: "viaje",
      text: `${t.title ?? "Viaje"} · ${TRIP_STATUS_LABEL[t.status]}`,
      brand: multiBrand ? t.brand : null,
    });
  }
  for (const a of ads) {
    history.push({
      at: a.at.toISOString(),
      kind: "anuncio",
      text: a.headline ? `Llegó por el anuncio «${a.headline}»` : "Llegó por un anuncio",
    });
  }
  history.sort((a, b) => b.at.localeCompare(a.at));
  return { trips, history: history.slice(0, 120) };
}
