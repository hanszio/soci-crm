import { unlink } from "node:fs/promises";
import { serializeTraveller } from "@/server/traveller";
import { listTripsForContact } from "@/server/trips";
import { eq, gte, inArray } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { logGuardEvent } from "@/server/guard/log";
import { cancelQueued } from "@/server/jobs/queue";
import { cancelBooking } from "@/server/agenda/service";
import { mediaFilePath } from "@/server/whatsapp/media";

/**
 * 020 (FR-7, FR-9, FR-10) — Privacidad del contacto: descarga de todo lo que
 * el CRM guarda, borrado definitivo y baja manual.
 *
 * 023 — Aquí, y solo aquí, lead y conversación se buscan por contacto SIN
 * marca: los datos de la persona son suyos en todas las marcas de la empresa,
 * y la descarga y el borrado los recorren todos (sin límite de uno). Es una
 * excepción justificada de `tests/unit/brand-lookup-guard.test.ts`.
 */

export type ContactExport = {
  exportedAt: string;
  contact: Record<string, unknown>;
  /** El primer lead; se conserva por compatibilidad con descargas previas. */
  lead: Record<string, unknown> | null;
  /** 023: todos los leads del contacto, uno por marca. */
  leads: Record<string, unknown>[];
  stageHistory: Record<string, unknown>[];
  /** 024 — Viajes del File del pasajero. */
  trips: Record<string, unknown>[];
  conversations: {
    id: string;
    channel: string;
    createdAt: string;
    messages: Record<string, unknown>[];
  }[];
  bookings: Record<string, unknown>[];
  attribution: Record<string, unknown>[];
  /** Adjuntos: metadatos y la ruta de la API para descargarlos (`/api/media/<id>`). */
  media: {
    id: string;
    kind: string;
    mimeType: string | null;
    fileName: string | null;
    url: string;
  }[];
};

export type PurgeResult = {
  conversations: number;
  messages: number;
  media: number;
  bookingsCancelled: number;
};

async function findContact(organizationId: string, contactId: string) {
  const rows = await getDb()
    .select()
    .from(schema.contact)
    .where(
      scoped(
        schema.contact.organizationId,
        organizationId,
        eq(schema.contact.id, contactId)
      )
    )
    .limit(1);
  return rows[0] ?? null;
}

/** Todo lo que el CRM guarda del contacto, sin conversaciones de prueba. */
export async function exportContact(
  organizationId: string,
  contactId: string
): Promise<ContactExport | null> {
  const contact = await findContact(organizationId, contactId);
  if (!contact) return null;
  const db = getDb();

  const leadRows = await db
    .select()
    .from(schema.lead)
    .where(
      scoped(
        schema.lead.organizationId,
        organizationId,
        eq(schema.lead.contactId, contactId)
      )
    );

  const stageHistory = await db
    .select()
    .from(schema.leadStageEvent)
    .where(
      scoped(
        schema.leadStageEvent.organizationId,
        organizationId,
        eq(schema.leadStageEvent.contactId, contactId)
      )
    );

  const convs = await db
    .select()
    .from(schema.conversation)
    .where(
      scoped(
        schema.conversation.organizationId,
        organizationId,
        eq(schema.conversation.contactId, contactId),
        eq(schema.conversation.isTest, false)
      )
    );
  const convIds = convs.map((c) => c.id);

  const messages = convIds.length
    ? await db
        .select()
        .from(schema.message)
        .where(
          scoped(
            schema.message.organizationId,
            organizationId,
            inArray(schema.message.conversationId, convIds)
          )
        )
    : [];

  const mediaIds = [
    ...new Set(
      messages.map((m) => m.mediaAssetId).filter((v): v is string => !!v)
    ),
  ];
  const assets = mediaIds.length
    ? await db
        .select()
        .from(schema.mediaAsset)
        .where(
          scoped(
            schema.mediaAsset.organizationId,
            organizationId,
            inArray(schema.mediaAsset.id, mediaIds)
          )
        )
    : [];

  const bookings = await db
    .select()
    .from(schema.booking)
    .where(
      scoped(
        schema.booking.organizationId,
        organizationId,
        eq(schema.booking.contactId, contactId),
        eq(schema.booking.isTest, false)
      )
    );

  const attribution = await db
    .select()
    .from(schema.adAttribution)
    .where(
      scoped(
        schema.adAttribution.organizationId,
        organizationId,
        eq(schema.adAttribution.contactId, contactId)
      )
    );

  // Se omiten referencias internas del conector (externalRef, connector):
  // no son datos de la persona y pueden apuntar a cuentas del negocio.
  const bookingDtos = bookings.map((b) => ({
    id: b.id,
    kind: b.kind,
    status: b.status,
    modality: b.modality,
    scheduledAt: b.scheduledAt.toISOString(),
    durationMinutes: b.durationMinutes,
    meetingLink: b.meetingLink,
    notes: b.notes,
    createdAt: b.createdAt.toISOString(),
  }));

  return {
    exportedAt: new Date().toISOString(),
    contact: {
      id: contact.id,
      channel: contact.channel,
      identity: contact.waIdentity,
      phone: contact.phone,
      name: contact.name,
      notes: contact.notes,
      ficha: contact.ficha ?? {},
      traveller: serializeTraveller(contact),
      source: contact.source,
      optedOutAt: contact.optedOutAt?.toISOString() ?? null,
      optedOutSource: contact.optedOutSource,
      archivedAt: contact.archivedAt?.toISOString() ?? null,
      createdAt: contact.createdAt.toISOString(),
      updatedAt: contact.updatedAt.toISOString(),
    },
    lead: leadRows[0] ? { ...leadRows[0] } : null,
    leads: leadRows.map((l) => ({ ...l })),
    stageHistory: stageHistory.map((e) => ({ ...e })),
    trips: (await listTripsForContact(organizationId, contact.id)).map((t) => ({ ...t })),
    conversations: convs.map((c) => ({
      id: c.id,
      channel: c.channel,
      createdAt: c.createdAt.toISOString(),
      messages: messages
        .filter((m) => m.conversationId === c.id)
        .map((m) => ({
          id: m.id,
          direction: m.direction,
          type: m.type,
          text: m.text,
          transcript: m.transcript,
          status: m.status,
          origin: m.origin,
          mediaAssetId: m.mediaAssetId,
          createdAt: m.createdAt.toISOString(),
        })),
    })),
    bookings: bookingDtos,
    attribution: attribution.map((a) => ({ ...a })),
    media: assets.map((a) => ({
      id: a.id,
      kind: a.kind,
      mimeType: a.mimeType,
      fileName: a.fileName,
      url: `/api/media/${a.id}`,
    })),
  };
}

/**
 * Borra de forma definitiva al contacto y todo lo suyo. Devuelve `null` si no
 * es de la empresa. El conector de la agenda que falle no detiene el borrado.
 */
export async function purgeContact(
  organizationId: string,
  contactId: string
): Promise<PurgeResult | null> {
  const contact = await findContact(organizationId, contactId);
  if (!contact) return null;
  const db = getDb();

  const convs = await db
    .select({ id: schema.conversation.id })
    .from(schema.conversation)
    .where(
      scoped(
        schema.conversation.organizationId,
        organizationId,
        eq(schema.conversation.contactId, contactId)
      )
    );
  const convIds = convs.map((c) => c.id);

  // 1. Trabajos pendientes.
  for (const id of convIds) {
    await cancelQueued("agent_turn", id);
    await cancelQueued("agent_typing", id);
    await cancelQueued("agent_bubble", id);
  }

  // 2. Citas activas futuras (el servicio avisa al conector; si falla, sigue).
  const upcoming = await db
    .select({ id: schema.booking.id })
    .from(schema.booking)
    .where(
      scoped(
        schema.booking.organizationId,
        organizationId,
        eq(schema.booking.contactId, contactId),
        eq(schema.booking.status, "agendada"),
        gte(schema.booking.scheduledAt, new Date())
      )
    );
  let bookingsCancelled = 0;
  for (const b of upcoming) {
    try {
      await cancelBooking({ organizationId, bookingId: b.id });
      bookingsCancelled++;
    } catch (err) {
      console.warn(
        "[privacidad] no se pudo cancelar una cita en el conector:",
        err instanceof Error ? err.name : "error"
      );
    }
  }

  // 3. Adjuntos: solo los que referencian únicamente mensajes de este
  //    contacto (una imagen de catálogo o un reenvío puede compartir fila).
  const messages = convIds.length
    ? await db
        .select({ mediaAssetId: schema.message.mediaAssetId })
        .from(schema.message)
        .where(
          scoped(
            schema.message.organizationId,
            organizationId,
            inArray(schema.message.conversationId, convIds)
          )
        )
    : [];
  const candidateIds = [
    ...new Set(
      messages.map((m) => m.mediaAssetId).filter((v): v is string => !!v)
    ),
  ];
  const own = new Set(convIds);
  const referencedElsewhere = candidateIds.length
    ? await db
        .select({
          conversationId: schema.message.conversationId,
          mediaAssetId: schema.message.mediaAssetId,
        })
        .from(schema.message)
        .where(
          scoped(
            schema.message.organizationId,
            organizationId,
            inArray(schema.message.mediaAssetId, candidateIds)
          )
        )
    : [];
  const shared = new Set(
    referencedElsewhere
      .filter((m) => !own.has(m.conversationId))
      .map((m) => m.mediaAssetId)
  );
  const mediaIds = candidateIds.filter((id) => !shared.has(id));

  // 4. Una sola transacción: el contacto cae con todo lo que cuelga de él; lo
  //    que no tiene llave foránea (decisiones del turno, trabajos) y los
  //    adjuntos propios se borran aquí mismo.
  await db.transaction(async (tx) => {
    if (convIds.length) {
      await tx
        .delete(schema.turnDecision)
        .where(
          scoped(
            schema.turnDecision.organizationId,
            organizationId,
            inArray(schema.turnDecision.conversationId, convIds)
          )
        );
      await tx
        .delete(schema.agentJob)
        .where(
          scoped(
            schema.agentJob.organizationId,
            organizationId,
            inArray(schema.agentJob.conversationId, convIds)
          )
        );
    }
    await tx
      .delete(schema.contact)
      .where(
        scoped(
          schema.contact.organizationId,
          organizationId,
          eq(schema.contact.id, contactId)
        )
      );
    if (mediaIds.length) {
      await tx
        .delete(schema.mediaAsset)
        .where(
          scoped(
            schema.mediaAsset.organizationId,
            organizationId,
            inArray(schema.mediaAsset.id, mediaIds)
          )
        );
    }
  });

  // Archivos del disco: solo DESPUÉS de que la transacción confirmó.
  for (const assetId of mediaIds) {
    try {
      await unlink(mediaFilePath(organizationId, assetId));
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== "ENOENT") {
        console.warn("[privacidad] no se pudo borrar un archivo de adjunto");
      }
    }
  }

  const result: PurgeResult = {
    conversations: convIds.length,
    messages: messages.length,
    media: mediaIds.length,
    bookingsCancelled,
  };

  // 5. Sin nombre, teléfono ni id del contacto.
  await logGuardEvent({
    organizationId,
    kind: "purge",
    applied: true,
    detail: {
      conversations: result.conversations,
      messages: result.messages,
      media: result.media,
    },
  });
  return result;
}

/** Marca o quita la baja de un contacto a mano. */
export async function setOptOut(
  organizationId: string,
  contactId: string,
  optedOut: boolean
): Promise<{ optedOutAt: string | null } | null> {
  const now = new Date();
  const rows = await getDb()
    .update(schema.contact)
    .set(
      optedOut
        ? { optedOutAt: now, optedOutSource: "manual", updatedAt: now }
        : { optedOutAt: null, optedOutSource: null, updatedAt: now }
    )
    .where(
      scoped(
        schema.contact.organizationId,
        organizationId,
        eq(schema.contact.id, contactId)
      )
    )
    .returning({ optedOutAt: schema.contact.optedOutAt });
  const row = rows[0];
  if (!row) return null;
  await logGuardEvent({
    organizationId,
    kind: "optout",
    rule: "manual",
    applied: true,
    detail: { optedOut },
  });
  return { optedOutAt: row.optedOutAt?.toISOString() ?? null };
}
