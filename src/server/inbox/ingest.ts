import { normalizeLanguages } from "@/lib/languages";
import { resolveLanguage } from "@/server/ai/language";
import { and, eq, inArray, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import { normalizeMx } from "@/lib/meta/client";
import { publish } from "@/server/events/bus";
import { getCredentialsByPhoneNumberId } from "@/server/whatsapp/credentials";
import { ensureAssetAvailable } from "@/server/whatsapp/media";
import type { Channel } from "@/lib/channels";
import type {
  WebhookMediaPayload,
  WebhookMessage,
  WebhookReferral,
  WebhookValue,
} from "@/server/inbox/webhook";
import {
  getOrCreateContactByIdentity,
  resolveIdentity,
  type ResolvedIdentity,
} from "@/server/inbox/identity";
import { applyStatusUpdate } from "@/server/inbox/status";
import { atribucionEnabled } from "@/server/attribution/flag";
import { recordAttribution } from "@/server/attribution/store";
import { onLeadActivity } from "@/server/inbox/lead-activity";
import { maybeRunAgentTurn } from "@/server/ai/trigger";
import { applyHandoff } from "@/server/ai/handoff";
import { decideInbound } from "@/server/guard/inbound";
import { decideSpam, type SpamVerdict } from "@/server/guard/spam";
import { getSpamWindow } from "@/server/guard/spam-window";
import { logGuardEvent } from "@/server/guard/log";
import { cancelQueued } from "@/server/jobs/queue";
import { hasActiveBooking } from "@/server/agenda/service";
import { getBranding } from "@/server/branding";
import { loadSay } from "@/server/replies/bank";
import { sendText } from "@/server/inbox/send";
import { getDefaultBrand } from "@/server/brands";
import { houseBeforeActivity, noteHouseArrival } from "@/server/contacts/house-profile";
import { brandTransport } from "@/server/waweb/transport";
import { decideRelation } from "@/lib/relations";

/** Tipos de contenido soportados; el resto se ignora sin error. */
const SUPPORTED_TYPES = new Set([
  "text",
  "image",
  "audio",
  "video",
  "document",
  "sticker",
  "location",
  "contacts",
]);

/** Tipos con archivo binario en Graph (008). */
const BINARY_MEDIA_TYPES = new Set([
  "image",
  "video",
  "audio",
  "document",
  "sticker",
] as const);

type MediaInput = {
  kind: (typeof schema.mediaAsset.$inferSelect)["kind"];
  waMediaId: string | null;
  mimeType: string | null;
  fileName: string | null;
  caption: string | null;
  payload: unknown;
  fetchStatus: "available" | "pending";
};

/**
 * 008 — Extrae el adjunto de un mensaje del webhook (entrante o echo).
 * Tolerante: payload incompleto → null (el mensaje se conserva sin adjunto).
 */
export function mediaInputFrom(msg: WebhookMessage): MediaInput | null {
  if (msg.type === "location" && msg.location) {
    const { latitude, longitude } = msg.location;
    if (typeof latitude !== "number" || typeof longitude !== "number") {
      return null;
    }
    return {
      kind: "location",
      waMediaId: null,
      mimeType: null,
      fileName: null,
      caption: null,
      payload: msg.location,
      fetchStatus: "available",
    };
  }
  if (msg.type === "contacts" && Array.isArray(msg.contacts) && msg.contacts.length) {
    return {
      kind: "contacts",
      waMediaId: null,
      mimeType: null,
      fileName: null,
      caption: null,
      payload: msg.contacts,
      fetchStatus: "available",
    };
  }
  if ((BINARY_MEDIA_TYPES as Set<string>).has(msg.type)) {
    const media = msg[msg.type as "image" | "video" | "audio" | "document" | "sticker"] as
      | WebhookMediaPayload
      | undefined;
    if (!media?.id) return null;
    return {
      kind: msg.type as MediaInput["kind"],
      waMediaId: media.id,
      mimeType: media.mime_type ?? null,
      fileName: media.filename ?? null,
      caption: media.caption ?? null,
      payload: null,
      fetchStatus: "pending",
    };
  }
  return null;
}

/**
 * Crea el media_asset de un mensaje recién insertado y dispara la descarga en
 * segundo plano si hay binario. Jamás lanza hacia el webhook (FR-013).
 */
async function attachMediaAsset(
  organizationId: string,
  messageId: string,
  media: MediaInput
): Promise<typeof schema.mediaAsset.$inferSelect | null> {
  try {
    const db = getDb();
    const inserted = await db
      .insert(schema.mediaAsset)
      .values({
        id: newId("mediaAsset"),
        organizationId,
        kind: media.kind,
        waMediaId: media.waMediaId,
        mimeType: media.mimeType,
        fileName: media.fileName,
        caption: media.caption,
        payload: media.payload ?? null,
        fetchStatus: media.fetchStatus,
      })
      .returning();
    const asset = inserted[0];
    if (!asset) return null;
    await db
      .update(schema.message)
      .set({ mediaAssetId: asset.id })
      .where(eq(schema.message.id, messageId));
    if (asset.fetchStatus === "pending") {
      // Descarga in-process, sin bloquear la ingesta; on-demand reintenta.
      void ensureAssetAvailable(organizationId, asset.id).catch(() => {});
    }
    return asset;
  } catch (err) {
    console.warn(`[media] no se pudo registrar el adjunto de ${messageId}:`, err);
    return null;
  }
}

/**
 * Alta/resolución de contacto por teléfono (alta manual / seeds). La ingesta
 * del webhook usa `getOrCreateContactByIdentity` (003) — este helper deriva la
 * identidad del teléfono normalizado y delega ahí.
 */
export async function getOrCreateContact(
  organizationId: string,
  phone: string,
  name?: string | null
) {
  const normalized = normalizeMx(phone);
  return getOrCreateContactByIdentity(organizationId, {
    identity: normalized,
    phone: normalized,
    waUserId: null,
    profileName: name ?? null,
  });
}

/**
 * 023 — La conversación vive en una marca: se crea con ella y se busca por
 * ella. Desde 0024 la llave es una conversación real por (contacto, marca):
 * `conversation_org_contact_brand_real_uq`.
 */
export async function getOrCreateConversation(
  organizationId: string,
  contactId: string,
  brandId: string,
  opts?: { channel?: Channel; threadRef?: string | null }
) {
  const db = getDb();
  const channel = opts?.channel ?? "whatsapp";
  // 028: por WhatsApp Web el número es el de una persona; el automático nace
  // apagado y se enciende chat por chat.
  const webBrand = channel === "whatsapp" && (await brandTransport(organizationId, brandId)) === "web";
  const inserted = await db
    .insert(schema.conversation)
    .values({
      id: newId("conversation"),
      organizationId,
      brandId,
      contactId,
      ...(webBrand ? { aiEnabled: false } : {}),
      channel,
      channelThreadRef: opts?.threadRef ?? null,
    })
    .onConflictDoNothing({
      target: [
        schema.conversation.organizationId,
        schema.conversation.contactId,
        schema.conversation.brandId,
      ],
      where: sql`"is_test" = false`,
    })
    .returning();
  if (inserted[0]) return inserted[0];

  const rows = await db
    .select()
    .from(schema.conversation)
    .where(
      scoped(
        schema.conversation.organizationId,
        organizationId,
        eq(schema.conversation.contactId, contactId),
        eq(schema.conversation.brandId, brandId),
        eq(schema.conversation.isTest, false)
      )
    )
    .limit(1);
  const existing = rows[0];
  if (!existing) throw new Error("conversación no encontrada tras upsert");
  // 014: el hilo de la plataforma puede aparecer despues (o cambiar); se
  // guarda en cuanto se conoce para poder responder.
  if (opts?.threadRef && existing.channelThreadRef !== opts.threadRef) {
    await db
      .update(schema.conversation)
      .set({ channelThreadRef: opts.threadRef, updatedAt: new Date() })
      .where(eq(schema.conversation.id, existing.id));
    existing.channelThreadRef = opts.threadRef;
  }
  return existing;
}

/**
 * 023 — Marca de una credencial de canal (WhatsApp, Instagram, Messenger).
 * Una fila anterior al relleno de 0023 cae en la marca por defecto.
 */
export async function brandOfCredentials(creds: {
  organizationId: string;
  brandId: string | null;
}): Promise<string> {
  return creds.brandId ?? (await getDefaultBrand(creds.organizationId)).id;
}

/**
 * Procesa el `value` de un cambio `messages` del webhook: mensajes entrantes
 * (idempotentes por wa_message_id) y actualizaciones de estado.
 */
export async function processMessagesValue(value: WebhookValue): Promise<void> {
  const phoneNumberId = value.metadata?.phone_number_id;
  if (!phoneNumberId) return;

  const credentials = await getCredentialsByPhoneNumberId(phoneNumberId);
  if (!credentials) {
    // Caso típico: webhook/override configurado ANTES de guardar la conexión
    // en el wizard — el evento llega pero no hay a qué organización enrutarlo.
    console.warn(
      `[webhook] evento para phone_number_id desconocido (${phoneNumberId}): ` +
        "guarda la conexión en Configuración → WhatsApp para recibir mensajes"
    );
    return;
  }

  const organizationId = credentials.organizationId;

  for (const status of value.statuses ?? []) {
    await applyStatusUpdate(organizationId, status);
  }

  for (const msg of value.messages ?? []) {
    if (!SUPPORTED_TYPES.has(msg.type)) continue; // reacciones, etc.: ignorar
    const resolved = resolveIdentity(msg, value.contacts);
    if (!resolved) {
      // Mensaje sin NINGUNA identidad utilizable (ni teléfono ni BSUID):
      // registrar y descartar — jamás reventar el webhook (003).
      console.warn(
        `[webhook] mensaje ${msg.id} sin identidad utilizable (sin from ni from_user_id): descartado`
      );
      continue;
    }
    await ingestInboundMessage({
      organizationId,
      brandId: credentials.brandId,
      identity: resolved,
      waMessageId: msg.id,
      type: msg.type,
      text: msg.text?.body ?? null,
      timestamp: msg.timestamp,
      media: mediaInputFrom(msg),
      referral: msg.referral ?? null,
    });
  }
}

/**
 * 008 — Echoes de coexistence (`smb_message_echoes`): mensajes que el dueño
 * envió A MANO desde la app de WhatsApp Business del teléfono. Se registran
 * como salientes `origin='manual'` y pausan la IA (decisión del dueño
 * 2026-08-04). JAMÁS tocan la ventana de 24 h ni disparan al agente.
 */
export async function processEchoesValue(value: WebhookValue): Promise<void> {
  const phoneNumberId = value.metadata?.phone_number_id;
  if (!phoneNumberId) return;

  const credentials = await getCredentialsByPhoneNumberId(phoneNumberId);
  if (!credentials) {
    console.warn(
      `[webhook] echo para phone_number_id desconocido (${phoneNumberId}): descartado`
    );
    return;
  }

  // Meta documenta `message_echoes`; parser tolerante a `messages` (R1).
  const echoes = value.message_echoes ?? value.messages ?? [];
  for (const echo of echoes) {
    if (!SUPPORTED_TYPES.has(echo.type)) continue;
    if (!echo.to) {
      console.warn(`[webhook] echo ${echo.id} sin destinatario: descartado`);
      continue;
    }
    try {
      await ingestManualEcho(
        credentials.organizationId,
        credentials.brandId,
        echo
      );
    } catch (err) {
      // Un echo malformado jamás tumba el webhook (edge case del spec).
      console.error(`[webhook] error procesando echo ${echo.id}:`, err);
    }
  }
}

async function ingestManualEcho(
  organizationId: string,
  brandId: string,
  echo: WebhookMessage
): Promise<void> {
  const identity = normalizeMx(echo.to!);
  await recordManualOutbound({
    organizationId,
    brandId,
    identity: { identity, phone: identity, waUserId: null, profileName: null },
    waMessageId: echo.id,
    type: echo.type,
    text: echo.text?.body ?? null,
    timestamp: echo.timestamp,
    media: mediaInputFrom(echo),
  });
}

/**
 * Un mensaje que el negocio mandó por fuera de Soci: a mano desde el teléfono
 * (echo de coexistence, 008) o desde WhatsApp Web (028). Se registra como
 * saliente y, salvo `pause: false`, pausa la IA de esa conversación (decisión
 * del dueño 2026-08-04). JAMÁS toca la ventana de 24 h ni dispara al agente.
 * Devuelve false si ya estaba registrado (mismo `wa_message_id`).
 */
export async function recordManualOutbound(input: {
  organizationId: string;
  brandId: string;
  identity: ResolvedIdentity;
  waMessageId: string;
  type: string;
  text: string | null;
  timestamp: string;
  media?: MediaInput | null;
  /** 014/028: hilo en la plataforma (el chat de WhatsApp Web). */
  threadRef?: string | null;
  /** 028: `operator` para los envíos de una campaña, que no pausan la IA. */
  origin?: "manual" | "operator";
  pause?: boolean;
}): Promise<boolean> {
  const db = getDb();
  const { organizationId } = input;

  const { contact } = await getOrCreateContactByIdentity(organizationId, input.identity);
  const conversation = await getOrCreateConversation(organizationId, contact.id, input.brandId, {
    threadRef: input.threadRef ?? null,
  });

  const waTimestamp = toDate(input.timestamp);

  // Idempotencia dura: los mensajes ya registrados (o echoes repetidos) no
  // duplican efectos — mismo wa_message_id → sin inserción ni handoff extra.
  const inserted = await db
    .insert(schema.message)
    .values({
      id: newId("message"),
      organizationId,
      conversationId: conversation.id,
      waMessageId: input.waMessageId,
      direction: "out",
      type: input.type,
      text: input.text,
      status: "sent",
      origin: input.origin ?? "manual",
      waTimestamp,
    })
    .onConflictDoNothing({ target: [schema.message.waMessageId] })
    .returning();
  const message = inserted[0];
  if (!message) return false; // duplicado

  const asset = input.media
    ? await attachMediaAsset(organizationId, message.id, input.media)
    : null;

  // Solo lastMessageAt: un mensaje del negocio NUNCA abre la ventana de 24 h.
  await db
    .update(schema.conversation)
    .set({ lastMessageAt: waTimestamp, updatedAt: new Date() })
    .where(eq(schema.conversation.id, conversation.id));

  if (input.pause !== false) {
    // Pausa automática de la IA, idempotente y atómica (solo si no hay handoff).
    const paused = await db
      .update(schema.conversation)
      .set({
        aiEnabled: false,
        handoffAt: new Date(),
        handoffReason: "manual_reply",
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(schema.conversation.id, conversation.id),
          sql`${schema.conversation.handoffAt} is null`
        )
      )
      .returning();
    if (paused[0]) {
      console.log(
        `[ingest] respuesta manual del dueño en ${conversation.id} — IA pausada (manual_reply)`
      );
    }
  }

  publish(organizationId, {
    type: "message.new",
    data: {
      conversationId: conversation.id,
      message: serializeMessage(message, asset),
    },
  });
  publish(organizationId, {
    type: "conversation.updated",
    data: { conversation: { id: conversation.id } },
  });
  return true;
}

/** 026 — Un mensaje del historial de la app, ya traducido por la coexistencia. */
export type HistoryImportMessage = {
  waMessageId: string;
  direction: "in" | "out";
  type: string;
  text: string | null;
  /** Unix en segundos, tal como lo manda Meta. */
  timestamp: string;
  status: "sent" | "delivered" | "read" | "failed";
  media: MediaInput | null;
};

/**
 * 026 — Importa los mensajes de UN chat del historial de la app WhatsApp
 * Business (webhook `history`). Es pasado, no conversación en vivo: cada
 * mensaje entra con su fecha original, deduplicado por `wa_message_id`, y SIN
 * efectos: no se llama a `onLeadActivity`, ni a las reglas de entrada, ni al
 * agente; no se tocan `unreadCount` ni `lastInboundAt` (la ventana de 24 h no
 * se abre). Solo `lastMessageAt` avanza si el mensaje es más reciente.
 */
export async function importHistoryThread(input: {
  organizationId: string;
  brandId: string;
  identity: ResolvedIdentity;
  messages: HistoryImportMessage[];
}): Promise<{ inserted: number; conversationId: string }> {
  const db = getDb();
  const { organizationId } = input;

  const { contact } = await getOrCreateContactByIdentity(
    organizationId,
    input.identity
  );
  const conversation = await getOrCreateConversation(
    organizationId,
    contact.id,
    input.brandId,
    { channel: contact.channel }
  );
  if (input.messages.length === 0) {
    return { inserted: 0, conversationId: conversation.id };
  }

  const byWaId = new Map(input.messages.map((m) => [m.waMessageId, m]));
  let inserted = 0;
  let newest: Date | null = null;
  const rows = [...byWaId.values()];
  // Lotes acotados: un chat de seis meses puede traer miles de mensajes.
  for (let i = 0; i < rows.length; i += 500) {
    const batch = rows.slice(i, i + 500);
    const created = await db
      .insert(schema.message)
      .values(
        batch.map((m) => ({
          id: newId("message"),
          organizationId,
          conversationId: conversation.id,
          waMessageId: m.waMessageId,
          direction: m.direction,
          type: m.type,
          text: m.text,
          status: m.status,
          // En entrantes el origen no se usa; en salientes, la app del teléfono.
          origin: "manual" as const,
          waTimestamp: toDate(m.timestamp),
          // La fecha de alta también es la original: la bandeja ordena por ella.
          createdAt: toDate(m.timestamp),
        }))
      )
      .onConflictDoNothing({ target: [schema.message.waMessageId] })
      .returning();
    inserted += created.length;
    for (const message of created) {
      const ts = message.waTimestamp ?? message.createdAt;
      if (!newest || ts > newest) newest = ts;
      const media = byWaId.get(message.waMessageId ?? "")?.media;
      if (media) await attachMediaAsset(organizationId, message.id, media);
    }
  }

  if (newest) {
    await db
      .update(schema.conversation)
      .set({
        lastMessageAt: sql`greatest(coalesce(${schema.conversation.lastMessageAt}, ${newest.toISOString()}::timestamp), ${newest.toISOString()}::timestamp)`,
        updatedAt: new Date(),
      })
      .where(
        scoped(
          schema.conversation.organizationId,
          organizationId,
          eq(schema.conversation.id, conversation.id)
        )
      );
    publish(organizationId, {
      type: "conversation.updated",
      data: { conversation: { id: conversation.id } },
    });
  }
  return { inserted, conversationId: conversation.id };
}

/**
 * 026 — Webhook `history` con el adjunto de un `media_placeholder` ya
 * importado: se le cuelga el archivo al mensaje existente. Si el mensaje aún
 * no existe, no hay a qué colgarlo y se ignora.
 */
export async function attachHistoryMedia(
  organizationId: string,
  msg: WebhookMessage
): Promise<boolean> {
  const media = mediaInputFrom(msg);
  if (!media) return false;
  const db = getDb();
  const [existing] = await db
    .select({ id: schema.message.id, mediaAssetId: schema.message.mediaAssetId })
    .from(schema.message)
    .where(
      scoped(
        schema.message.organizationId,
        organizationId,
        eq(schema.message.waMessageId, msg.id)
      )
    )
    .limit(1);
  if (!existing || existing.mediaAssetId) return false;
  await db
    .update(schema.message)
    .set({ type: msg.type })
    .where(
      scoped(
        schema.message.organizationId,
        organizationId,
        eq(schema.message.id, existing.id)
      )
    );
  return Boolean(await attachMediaAsset(organizationId, existing.id, media));
}

export async function ingestInboundMessage(input: {
  organizationId: string;
  /** 023: marca del número (o cuenta) por el que entró el mensaje. */
  brandId: string;
  identity: ResolvedIdentity;
  waMessageId: string;
  type: string;
  text: string | null;
  timestamp: string;
  media?: MediaInput | null;
  /** 014: hilo en la plataforma de origen (Zernio); null en WhatsApp. */
  threadRef?: string | null;
  /** 016: origen del anuncio, si el mensaje vino de uno. */
  referral?: WebhookReferral | null;
}): Promise<boolean> {
  const db = getDb();
  const { organizationId } = input;

  const { contact } = await getOrCreateContactByIdentity(
    organizationId,
    input.identity
  );
  const conversation = await getOrCreateConversation(
    organizationId,
    contact.id,
    input.brandId,
    { channel: contact.channel, threadRef: input.threadRef ?? null }
  );

  // 016 — Si el mensaje viene de un anuncio, capturar su origen ANTES del
  // dedup de mensaje: es idempotente por sí mismo (el primer referral gana) y
  // así un reintento de Meta que llegue con el referral no lo pierde por
  // haberse cortado antes en el dedup. Solo con la bandera encendida: una
  // instancia que no atribuye no guarda identificadores de clic (ADR-001).
  if (input.referral && atribucionEnabled()) {
    await recordAttribution({
      organizationId,
      contactId: contact.id,
      conversationId: conversation.id,
      referral: input.referral,
    });
  }

  const waTimestamp = toDate(input.timestamp);

  // Idempotencia dura: mismo wa_message_id → sin efectos adicionales.
  const inserted = await db
    .insert(schema.message)
    .values({
      id: newId("message"),
      organizationId,
      conversationId: conversation.id,
      waMessageId: input.waMessageId,
      direction: "in",
      type: input.type,
      text: input.text,
      status: "delivered",
      waTimestamp,
    })
    .onConflictDoNothing({ target: [schema.message.waMessageId] })
    .returning();
  const message = inserted[0];
  if (!message) return false; // duplicado

  const asset = input.media
    ? await attachMediaAsset(organizationId, message.id, input.media)
    : null;

  await db
    .update(schema.conversation)
    .set({
      lastInboundAt: waTimestamp,
      lastMessageAt: waTimestamp,
      unreadCount: sql`${schema.conversation.unreadCount} + 1`,
      updatedAt: new Date(),
    })
    .where(eq(schema.conversation.id, conversation.id));

  // 10c — Cliente de la casa: la foto previa dice si el lead de esta marca
  // nace ahora. Best-effort: jamás tumba la ingesta.
  const house = await houseBeforeActivity(organizationId, contact.id).catch(() => null);
  await onLeadActivity(organizationId, contact.id, input.brandId, waTimestamp);
  if (house) {
    await noteHouseArrival({
      organizationId,
      contactId: contact.id,
      brandId: input.brandId,
      conversationId: conversation.id,
      before: house,
    }).catch((err) => console.warn(`[casa] no pude anotar la llegada: ${err}`));
  }

  publish(organizationId, {
    type: "message.new",
    data: {
      conversationId: conversation.id,
      message: serializeMessage(message, asset),
    },
  });
  publish(organizationId, {
    type: "conversation.updated",
    data: { conversation: { id: conversation.id } },
  });

  // 020 — Reglas de entrada. Un fallo aquí jamás tumba la ingesta: ante
  // cualquier error se sigue al turno como antes.
  let runTurn = true;
  try {
    runTurn = await applyInboundRules({
      organizationId,
      contact,
      conversation,
      text: input.text,
      hasReferral: Boolean(input.referral),
    });
  } catch (err) {
    console.error("[guard] reglas de entrada fallaron:", err instanceof Error ? err.name : "error");
  }
  if (!runTurn) return true;

  // 028 — La etiqueta de relación decide si el agente conversa: a un
  // bloqueado no se le contesta, un conflicto o un amigo pasan a una persona,
  // un postulante recibe la respuesta fija. Después de las reglas de 020 (baja, borrado) y antes del LLM.
  if (contact.relation) {
    const handled = await applyRelation({
      organizationId,
      contact,
      conversationId: conversation.id,
      text: input.text,
    }).catch((err) => {
      console.error("[relacion] falló:", err instanceof Error ? err.name : "error");
      return false;
    });
    if (handled) return true;
  }

  await maybeRunAgentTurn(conversation.id);
  return true;
}

/** 028 — Ejecuta lo que pide la etiqueta de relación. true = el turno ya quedó resuelto (sin agente). */
async function applyRelation(input: {
  organizationId: string;
  contact: typeof schema.contact.$inferSelect;
  conversationId: string;
  text: string | null;
}): Promise<boolean> {
  const db = getDb();
  const [conv] = await db
    .select({ aiEnabled: schema.conversation.aiEnabled, handoffAt: schema.conversation.handoffAt })
    .from(schema.conversation)
    .where(eq(schema.conversation.id, input.conversationId))
    .limit(1);
  const [replied] = await db
    .select({ id: schema.message.id })
    .from(schema.message)
    .where(
      scoped(
        schema.message.organizationId,
        input.organizationId,
        eq(schema.message.conversationId, input.conversationId),
        eq(schema.message.aiGenerated, true)
      )
    )
    .limit(1);
  const decision = decideRelation(input.contact.relation, input.text, { alreadyReplied: Boolean(replied) });
  switch (decision.kind) {
    case "turn":
      return false;
    case "silent":
      return true;
    case "handoff":
      if (!conv?.handoffAt) await applyHandoff(input.conversationId, input.organizationId, "relacion");
      return true;
    case "fixed":
      // Con el automático apagado o con una persona a cargo, tampoco el texto fijo.
      if (conv?.aiEnabled && !conv.handoffAt) {
        await sendText({
          conversationId: input.conversationId,
          organizationId: input.organizationId,
          text: decision.text,
          aiGenerated: true,
        });
      }
      return true;
  }
}

/**
 * 020 — Junta los hechos, decide con `decideInbound` y ejecuta. Devuelve si
 * el turno del agente debe programarse. Nunca registra el texto del mensaje.
 */
async function applyInboundRules(input: {
  organizationId: string;
  contact: typeof schema.contact.$inferSelect;
  conversation: typeof schema.conversation.$inferSelect;
  text: string | null;
  hasReferral: boolean;
}): Promise<boolean> {
  const db = getDb();
  const { organizationId, contact, conversation, text } = input;

  const profileRows = await db
    .select({
      guardMode: schema.agentProfile.guardMode,
      enabled: schema.agentProfile.enabled,
      formality: schema.agentProfile.formality,
      name: schema.agentProfile.name,
      languages: schema.agentProfile.languages,
    })
    .from(schema.agentProfile)
    // 024: un perfil por marca; se toma el de la marca de la conversación.
    .where(
      scoped(
        schema.agentProfile.organizationId,
        organizationId,
        eq(schema.agentProfile.brandId, conversation.brandId)
      )
    )
    .limit(1);
  const profile = profileRows[0];
  const guardMode = profile?.guardMode ?? "shadow";
  const languages = normalizeLanguages(profile?.languages);
  // Sin agente encendido nadie automático contesta: la frase no sale.
  const humanInCharge =
    !conversation.aiEnabled || conversation.handoffAt !== null || !profile?.enabled;

  let spam: SpamVerdict | null = null;
  let spamExempt = conversation.spamExempt;
  const evaluable = text !== null && text.trim() !== "";
  if (evaluable && guardMode !== "off" && !conversation.spamAt) {
    if (!spamExempt) {
      spamExempt = await isSpamExempt({
        organizationId,
        contactId: contact.id,
        conversationId: conversation.id,
        hasReferral: input.hasReferral,
      });
    }
    if (!spamExempt) {
      const counts = getSpamWindow().record({
        organizationId,
        identity: contact.waIdentity,
        text,
        now: Date.now(),
      });
      spam = decideSpam({ text, ...counts });
    }
  }

  const decision = decideInbound({
    text,
    guardMode,
    humanInCharge,
    contactOptedOut: contact.optedOutAt !== null,
    conversationSpam: conversation.spamAt !== null,
    spamExempt,
    spam,
  });

  const notifyConversation = () =>
    publish(organizationId, {
      type: "conversation.updated",
      data: { conversation: { id: conversation.id } },
    });
  const saySafely = async (key: "baja_confirmada" | "borrar_datos_recibido") => {
    try {
      const branding = await getBranding(organizationId, conversation.brandId).catch(() => null);
      const say = await loadSay({
        organizationId,
        brandId: conversation.brandId,
        formality: profile?.formality ?? "usted",
        usedTexts: [],
        slots: { agente: profile?.name, negocio: branding?.name },
        // 021 — la confirmación sale en el idioma en que la pidieron.
        language: resolveLanguage({ text, stored: conversation.language, allowed: languages }),
        primaryLanguage: languages[0],
      });
      await sendText({
        conversationId: conversation.id,
        organizationId,
        text: say(key),
        aiGenerated: true,
      });
    } catch (err) {
      // La frase es cortesía: si no sale, la regla se aplica igual.
      console.error(`[guard] no se pudo enviar ${key}:`, err instanceof Error ? err.name : "error");
    }
  };
  const markOptOut = async () => {
    await db
      .update(schema.contact)
      .set({ optedOutAt: new Date(), optedOutSource: "cliente", updatedAt: new Date() })
      .where(
        and(eq(schema.contact.id, contact.id), eq(schema.contact.organizationId, organizationId))
      );
    await logGuardEvent({
      organizationId,
      conversationId: conversation.id,
      kind: "optout",
      rule: "cliente",
      applied: true,
    });
  };
  const cancelPendingTurns = async () => {
    await cancelQueued("agent_turn", conversation.id);
    await cancelQueued("agent_typing", conversation.id);
    await cancelQueued("agent_bubble", conversation.id);
  };

  switch (decision.kind) {
    case "opt_out": {
      // Primero la frase: con la baja puesta, el envío del agente se rechaza.
      if (decision.reply) await saySafely("baja_confirmada");
      await markOptOut();
      await cancelPendingTurns();
      notifyConversation();
      return false;
    }
    case "data_deletion": {
      if (decision.reply) await saySafely("borrar_datos_recibido");
      if (decision.alsoOptOut) await markOptOut();
      await applyHandoff(conversation.id, organizationId, "borrar_datos");
      await cancelPendingTurns();
      await logGuardEvent({
        organizationId,
        conversationId: conversation.id,
        kind: "deletion",
        applied: true,
      });
      return false;
    }
    case "spam": {
      await db
        .update(schema.conversation)
        .set({ spamAt: new Date(), spamRule: decision.rule, updatedAt: new Date() })
        .where(
          and(
            eq(schema.conversation.id, conversation.id),
            eq(schema.conversation.organizationId, organizationId)
          )
        );
      await cancelPendingTurns();
      await logGuardEvent({
        organizationId,
        conversationId: conversation.id,
        kind: "spam",
        rule: decision.rule,
        applied: true,
        detail: { score: spam?.score ?? null },
      });
      notifyConversation();
      return false;
    }
    case "courtesy_while_opted_out":
    case "already_spam":
      return false;
    case "continue": {
      if (decision.shadow) {
        await logGuardEvent({
          organizationId,
          conversationId: conversation.id,
          kind: "spam",
          rule: decision.shadow.rule,
          applied: false,
          detail: { score: spam?.score ?? null },
        });
      }
      if (decision.clearOptOut) {
        await db
          .update(schema.contact)
          .set({ optedOutAt: null, optedOutSource: null, updatedAt: new Date() })
          .where(
            and(eq(schema.contact.id, contact.id), eq(schema.contact.organizationId, organizationId))
          );
        await logGuardEvent({
          organizationId,
          conversationId: conversation.id,
          kind: "optout",
          rule: "levantada",
          applied: true,
        });
      }
      return true;
    }
  }
}

/**
 * 020 — Exenciones de la regla de publicidad: el mensaje viene de un anuncio,
 * el contacto tiene atribución o una cita activa, o alguien del negocio ya le
 * escribió (operador, app del teléfono o plantilla).
 */
async function isSpamExempt(input: {
  organizationId: string;
  contactId: string;
  conversationId: string;
  hasReferral: boolean;
}): Promise<boolean> {
  if (input.hasReferral) return true;
  const db = getDb();
  const attribution = await db
    .select({ id: schema.adAttribution.id })
    .from(schema.adAttribution)
    .where(
      scoped(
        schema.adAttribution.organizationId,
        input.organizationId,
        eq(schema.adAttribution.contactId, input.contactId)
      )
    )
    .limit(1);
  if (attribution[0]) return true;
  if (await hasActiveBooking(input.organizationId, input.contactId)) return true;
  const businessOutbound = await db
    .select({ id: schema.message.id })
    .from(schema.message)
    .where(
      scoped(
        schema.message.organizationId,
        input.organizationId,
        and(
          eq(schema.message.conversationId, input.conversationId),
          eq(schema.message.direction, "out"),
          inArray(schema.message.origin, ["operator", "manual", "template"])
        )
      )
    )
    .limit(1);
  return businessOutbound.length > 0;
}

function toDate(timestamp: string): Date {
  const n = Number(timestamp);
  if (Number.isFinite(n) && n > 0) return new Date(n * 1000);
  return new Date();
}

export function serializeMessage(
  m: typeof schema.message.$inferSelect,
  media: typeof schema.mediaAsset.$inferSelect | null = null
) {
  return {
    id: m.id,
    conversationId: m.conversationId,
    direction: m.direction,
    type: m.type,
    text: m.text,
    status: m.status,
    /** Motivo del fallo, ya traducido a algo accionable (`describeSendError`). */
    error: m.error,
    aiGenerated: m.aiGenerated,
    origin: m.origin,
    media: media
      ? {
          assetId: media.id,
          kind: media.kind,
          mimeType: media.mimeType,
          fileName: media.fileName,
          fileSize: media.fileSize,
          caption: media.caption,
          fetchStatus: media.fetchStatus,
          payload: media.payload,
        }
      : null,
    createdAt: (m.waTimestamp ?? m.createdAt).toISOString(),
  };
}
