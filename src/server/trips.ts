import { and, desc, eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import { tripFromDetails, tripStatusForStage, type TripStatus } from "@/lib/traveller";

/**
 * 024 — Viajes del pasajero.
 *
 * El lead es la oportunidad activa con una marca (uno por contacto y marca);
 * el viaje es lo que queda en el File cuando se vende. Se sincroniza desde la
 * puerta única de etapas (`moveLeadToStage`) y desde la edición de fechas del
 * servicio, así que un tercer camino no tiene que acordarse de nada.
 */

type Db = ReturnType<typeof getDb>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type LeadRow = typeof schema.lead.$inferSelect;
export type TripRow = typeof schema.trip.$inferSelect;

export async function syncTripForLead(
  db: Db | Tx,
  lead: LeadRow,
  stageKind: string | null | undefined
): Promise<void> {
  const status = tripStatusForStage(stageKind);
  if (!lead.serviceStartDate) {
    if (status === "cancelado") await cancelOpenTrips(db, lead);
    return;
  }

  const mine = await db
    .select()
    .from(schema.trip)
    .where(
      scoped(schema.trip.organizationId, lead.organizationId, eq(schema.trip.leadId, lead.id))
    );
  const sameStart = mine.find((t) => t.startDate === lead.serviceStartDate);
  // Reprogramar un viaje confirmado mueve ESE viaje; uno realizado no se toca.
  const openOther = mine.find(
    (t) => t.status === "confirmado" && t.startDate !== lead.serviceStartDate
  );

  if (status === null) return; // etapa abierta: el viaje (si hay) queda como está
  if (status === "cancelado") {
    await cancelOpenTrips(db, lead);
    return;
  }

  const { title, pax } = tripFromDetails(lead.serviceDetails);
  const fields = {
    brandId: lead.brandId,
    title,
    startDate: lead.serviceStartDate,
    endDate: lead.serviceEndDate,
    pax,
    amountCents: lead.amountCents,
    currency: lead.currency,
    status: status as TripStatus,
    details: lead.serviceDetails ?? null,
    updatedAt: new Date(),
  };

  const target = sameStart ?? openOther;
  if (target) {
    // Un viaje ya realizado no vuelve a "confirmado" por mover la tarjeta atrás.
    if (target.status === "realizado" && status === "confirmado") {
      return;
    }
    await db
      .update(schema.trip)
      .set(fields)
      .where(
        scoped(schema.trip.organizationId, lead.organizationId, eq(schema.trip.id, target.id))
      );
    return;
  }

  await db
    .insert(schema.trip)
    .values({
      id: newId("trip"),
      organizationId: lead.organizationId,
      contactId: lead.contactId,
      leadId: lead.id,
      ...fields,
    })
    .onConflictDoNothing();
}

async function cancelOpenTrips(db: Db | Tx, lead: LeadRow): Promise<void> {
  await db
    .update(schema.trip)
    .set({ status: "cancelado", updatedAt: new Date() })
    .where(
      scoped(
        schema.trip.organizationId,
        lead.organizationId,
        and(eq(schema.trip.leadId, lead.id), eq(schema.trip.status, "confirmado"))
      )
    );
}

/** Viajes de un contacto, el más reciente primero. */
export async function listTripsForContact(
  organizationId: string,
  contactId: string
): Promise<TripRow[]> {
  const db = getDb();
  return db
    .select()
    .from(schema.trip)
    .where(scoped(schema.trip.organizationId, organizationId, eq(schema.trip.contactId, contactId)))
    .orderBy(desc(schema.trip.startDate));
}
