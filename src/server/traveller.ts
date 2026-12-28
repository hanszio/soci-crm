import { eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import {
  applyTravellerPatch,
  type TravellerField,
  type TravellerPatch,
  type TravellerState,
} from "@/lib/traveller";
import type { TravellerDto } from "@/lib/types";

/**
 * 024 — La ÚNICA puerta que escribe los datos del titular del File.
 * Lee con bloqueo de fila: el agente y el asesor pueden escribir a la vez y la
 * precedencia (lo manual manda) solo vale si ambos ven el mismo estado.
 */
export async function updateTraveller(input: {
  organizationId: string;
  contactId: string;
  patch: TravellerPatch;
  writer: "manual" | "ia";
}): Promise<{ contact: typeof schema.contact.$inferSelect; changed: TravellerField[] } | null> {
  const db = getDb();
  return db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(schema.contact)
      .where(
        scoped(
          schema.contact.organizationId,
          input.organizationId,
          eq(schema.contact.id, input.contactId)
        )
      )
      .for("update")
      .limit(1);
    const current = rows[0];
    if (!current) return null;

    const { update, changed } = applyTravellerPatch(
      travellerState(current),
      input.patch,
      input.writer
    );
    if (Object.keys(update).length === 0) return { contact: current, changed };

    const updated = await tx
      .update(schema.contact)
      .set({ ...update, updatedAt: sql`now()` })
      .where(
        scoped(
          schema.contact.organizationId,
          input.organizationId,
          eq(schema.contact.id, input.contactId)
        )
      )
      .returning();
    return { contact: updated[0] ?? current, changed };
  });
}

export function travellerState(c: typeof schema.contact.$inferSelect): TravellerState {
  return {
    treatment: c.treatment ?? null,
    firstName: c.firstName ?? null,
    lastName: c.lastName ?? null,
    nationality: c.nationality ?? null,
    nationalitySource: c.nationalitySource ?? null,
    email: c.email ?? null,
    preferredLanguage: c.preferredLanguage ?? null,
    traveller: c.traveller ?? null,
    travellerManual: c.travellerManual ?? null,
  };
}

export function serializeTraveller(c: typeof schema.contact.$inferSelect): TravellerDto {
  const s = travellerState(c);
  return {
    treatment: s.treatment,
    firstName: s.firstName,
    lastName: s.lastName,
    nationality: s.nationality,
    nationalitySource: s.nationalitySource,
    email: s.email,
    preferredLanguage: s.preferredLanguage,
    extra: s.traveller ?? {},
    manualFields: s.travellerManual ?? [],
  };
}
