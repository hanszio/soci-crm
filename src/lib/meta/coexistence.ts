import { z } from "zod";
import { graphRequest } from "@/lib/meta/client";

/**
 * 026 — Coexistencia con la app WhatsApp Business: cliente Graph de
 * `smb_app_data` y lectores tolerantes de los webhooks `history`,
 * `smb_app_state_sync` y `account_update`. Módulo puro (sin BD).
 *
 * Fuentes (leídas el 2026-12-07):
 * - https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users/
 * - https://developers.facebook.com/docs/whatsapp/cloud-api/webhooks/reference/history
 * - https://developers.facebook.com/docs/whatsapp/cloud-api/webhooks/reference/smb_app_state_sync
 * - https://developers.facebook.com/docs/whatsapp/cloud-api/webhooks/reference/account_update
 *
 * Los lectores ignoran lo desconocido y aceptan campos ausentes: un cambio
 * menor de Meta degrada a «no se importó ese elemento», jamás a un webhook
 * caído.
 */

export type SmbSyncType = "smb_app_state_sync" | "history";

/** Orden en que Meta pide correrlas: primero contactos, luego historial. */
export const SMB_SYNC_TYPES: readonly SmbSyncType[] = [
  "smb_app_state_sync",
  "history",
];

/** Plazo para pedir ambas sincronizaciones tras el alta. */
export const SYNC_WINDOW_MS = 24 * 60 * 60 * 1000;

/** El negocio no compartió el historial desde la app. */
export const HISTORY_DECLINED_CODE = 2593109;

/**
 * `POST /<PHONE_NUMBER_ID>/smb_app_data`. Cada tipo se puede pedir una sola
 * vez por alta; la respuesta solo dice que Meta aceptó la petición (los datos
 * llegan después por webhook). `request_id` se guarda para soporte.
 */
export async function requestSmbAppData(
  phoneNumberId: string,
  token: string,
  syncType: SmbSyncType
): Promise<{ requestId: string | null }> {
  const res = await graphRequest<{ request_id?: unknown }>(
    `${phoneNumberId}/smb_app_data`,
    {
      method: "POST",
      token,
      body: { messaging_product: "whatsapp", sync_type: syncType },
    }
  );
  return {
    requestId: typeof res?.request_id === "string" ? res.request_id : null,
  };
}

/* ---------- Lectores de webhooks ---------- */

/** Timestamp Unix que Meta manda a veces como texto y a veces como número. */
const unixTs = z
  .union([z.string(), z.number()])
  .transform((v) => String(v));

const metadataSchema = z
  .object({
    display_phone_number: z.string().optional(),
    phone_number_id: z.string().optional(),
  })
  .optional();

const errorSchema = z.object({
  code: z.number().optional(),
  title: z.string().optional(),
  message: z.string().optional(),
  error_data: z.object({ details: z.string().optional() }).optional(),
});

/**
 * Un mensaje del historial. Conserva los campos no listados (`image`,
 * `document`, …) porque el contenido viaja bajo una llave con el nombre del
 * tipo y lo lee `mediaInputFrom` de la ingesta.
 */
const historyMessageSchema = z
  .object({
    id: z.string().min(1),
    timestamp: unixTs,
    type: z.string().default("text"),
    from: z.string().optional(),
    from_user_id: z.string().optional(),
    to: z.string().optional(),
    text: z.object({ body: z.string() }).optional(),
    history_context: z.object({ status: z.string().optional() }).optional(),
  })
  .passthrough();

export type HistoryMessage = z.infer<typeof historyMessageSchema>;

const threadSchema = z.object({
  /** Teléfono del cliente; Meta lo omite si no lo tiene. */
  id: z.string().optional(),
  context: z
    .object({
      wa_id: z.string().optional(),
      user_id: z.string().optional(),
      username: z.string().optional(),
    })
    .optional(),
  messages: z.array(z.unknown()).default([]),
});

const historyChunkSchema = z.object({
  metadata: z
    .object({
      phase: z.number().optional(),
      chunk_order: z.number().optional(),
      progress: z.number().optional(),
    })
    .optional(),
  threads: z.array(z.unknown()).default([]),
  errors: z.array(errorSchema).optional(),
});

export type HistoryThread = {
  /** Teléfono del cliente (wa_id), si Meta lo manda. */
  waId: string | null;
  /** BSUID del cliente, si Meta lo manda. */
  userId: string | null;
  username: string | null;
  messages: HistoryMessage[];
};

export type HistoryChunk = {
  phase: number | null;
  chunkOrder: number | null;
  /** 0–100; 100 = la sincronización terminó. */
  progress: number | null;
  threads: HistoryThread[];
  errors: z.infer<typeof errorSchema>[];
};

export type ParsedHistory = {
  phoneNumberId: string | null;
  displayPhoneNumber: string | null;
  chunks: HistoryChunk[];
  /**
   * Mensajes sueltos bajo `value.messages`: el webhook que trae el adjunto de
   * un `media_placeholder` de las últimas dos semanas.
   */
  mediaMessages: HistoryMessage[];
  /** Mensajes descartados por no tener la forma mínima (id + timestamp). */
  skipped: number;
};

function parseMessages(raw: unknown[]): { ok: HistoryMessage[]; skipped: number } {
  const ok: HistoryMessage[] = [];
  let skipped = 0;
  for (const item of raw) {
    const r = historyMessageSchema.safeParse(item);
    if (r.success) ok.push(r.data);
    else skipped++;
  }
  return { ok, skipped };
}

/** Lee el `value` de un webhook `history`. Nunca lanza. */
export function parseHistoryValue(value: unknown): ParsedHistory {
  const v = (value ?? {}) as Record<string, unknown>;
  const meta = metadataSchema.safeParse(v.metadata);
  const out: ParsedHistory = {
    phoneNumberId: (meta.success && meta.data?.phone_number_id) || null,
    displayPhoneNumber:
      (meta.success && meta.data?.display_phone_number) || null,
    chunks: [],
    mediaMessages: [],
    skipped: 0,
  };
  const history = Array.isArray(v.history) ? v.history : [];
  for (const rawChunk of history) {
    const chunk = historyChunkSchema.safeParse(rawChunk);
    if (!chunk.success) continue;
    const threads: HistoryThread[] = [];
    for (const rawThread of chunk.data.threads) {
      const t = threadSchema.safeParse(rawThread);
      if (!t.success) continue;
      const msgs = parseMessages(t.data.messages);
      out.skipped += msgs.skipped;
      threads.push({
        waId: t.data.context?.wa_id ?? t.data.id ?? null,
        userId: t.data.context?.user_id ?? null,
        username: t.data.context?.username ?? null,
        messages: msgs.ok,
      });
    }
    out.chunks.push({
      phase: chunk.data.metadata?.phase ?? null,
      chunkOrder: chunk.data.metadata?.chunk_order ?? null,
      progress: chunk.data.metadata?.progress ?? null,
      threads,
      errors: chunk.data.errors ?? [],
    });
  }
  if (Array.isArray(v.messages)) {
    const msgs = parseMessages(v.messages);
    out.mediaMessages = msgs.ok;
    out.skipped += msgs.skipped;
  }
  return out;
}

const stateSyncItemSchema = z.object({
  type: z.string().optional(),
  action: z.string().optional(),
  contact: z
    .object({
      full_name: z.string().optional(),
      first_name: z.string().optional(),
      phone_number: z.string().optional(),
      user_id: z.string().optional(),
      username: z.string().optional(),
    })
    .optional(),
  metadata: z.object({ timestamp: unixTs.optional() }).optional(),
});

export type StateSyncContact = {
  action: "add" | "remove";
  fullName: string | null;
  phone: string | null;
  userId: string | null;
};

/** Lee el `value` de un webhook `smb_app_state_sync` (contactos). Nunca lanza. */
export function parseStateSyncValue(value: unknown): {
  phoneNumberId: string | null;
  contacts: StateSyncContact[];
} {
  const v = (value ?? {}) as Record<string, unknown>;
  const meta = metadataSchema.safeParse(v.metadata);
  const contacts: StateSyncContact[] = [];
  const items = Array.isArray(v.state_sync) ? v.state_sync : [];
  for (const raw of items) {
    const r = stateSyncItemSchema.safeParse(raw);
    if (!r.success || !r.data.contact) continue;
    if (r.data.type && r.data.type !== "contact") continue;
    const action = r.data.action === "remove" ? "remove" : r.data.action === "add" ? "add" : null;
    if (!action) continue;
    const c = r.data.contact;
    contacts.push({
      action,
      fullName: c.full_name?.trim() || c.first_name?.trim() || null,
      phone: c.phone_number?.replace(/\D/g, "") || null,
      userId: c.user_id ?? null,
    });
  }
  return {
    phoneNumberId: (meta.success && meta.data?.phone_number_id) || null,
    contacts,
  };
}

export type AccountUpdateEvent =
  | "PARTNER_REMOVED"
  | "ACCOUNT_OFFBOARDED"
  | "ACCOUNT_RECONNECTED";

const ACCOUNT_EVENTS = new Set<string>([
  "PARTNER_REMOVED",
  "ACCOUNT_OFFBOARDED",
  "ACCOUNT_RECONNECTED",
]);

/**
 * Lee un `account_update` de los que importan a la coexistencia. La WABA va
 * en `value.waba_info.waba_id` (PARTNER_REMOVED) o, si falta, en `entry.id`.
 * Otros eventos de `account_update` → null (se ignoran).
 */
export function parseAccountUpdate(
  entryId: string | null,
  value: unknown
): {
  event: AccountUpdateEvent;
  wabaId: string | null;
  reason: string | null;
  initiatedBy: string | null;
} | null {
  const v = (value ?? {}) as Record<string, unknown>;
  const event = typeof v.event === "string" ? v.event : "";
  if (!ACCOUNT_EVENTS.has(event)) return null;
  const waba = (v.waba_info ?? {}) as Record<string, unknown>;
  const info = (v.disconnection_info ?? {}) as Record<string, unknown>;
  return {
    event: event as AccountUpdateEvent,
    wabaId:
      (typeof waba.waba_id === "string" && waba.waba_id) || entryId || null,
    reason: typeof info.reason === "string" ? info.reason : null,
    initiatedBy:
      typeof info.initiated_by === "string" ? info.initiated_by : null,
  };
}

/** Estado de un mensaje del historial → estado del CRM. */
export function historyStatus(
  status: string | undefined
): "sent" | "delivered" | "read" | "failed" {
  switch ((status ?? "").toUpperCase()) {
    case "DELIVERED":
      return "delivered";
    case "READ":
    case "PLAYED":
      return "read";
    case "ERROR":
      return "failed";
    default:
      // SENT, PENDING o desconocido: se registró como enviado desde la app.
      return "sent";
  }
}
