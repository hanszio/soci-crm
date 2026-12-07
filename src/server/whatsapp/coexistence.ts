import { and, eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { MetaApiError, normalizeMx } from "@/lib/meta/client";
import {
  HISTORY_DECLINED_CODE,
  SMB_SYNC_TYPES,
  SYNC_WINDOW_MS,
  historyStatus,
  parseAccountUpdate,
  parseHistoryValue,
  parseStateSyncValue,
  requestSmbAppData,
  type HistoryMessage,
  type HistoryThread,
  type SmbSyncType,
} from "@/lib/meta/coexistence";
import { decryptSecret } from "@/lib/crypto";
import type { WebhookMessage } from "@/server/inbox/webhook";
import {
  BSUID_PREFIX,
  getOrCreateContactByIdentity,
  type ResolvedIdentity,
} from "@/server/inbox/identity";
import {
  attachHistoryMedia,
  importHistoryThread,
  mediaInputFrom,
  type HistoryImportMessage,
} from "@/server/inbox/ingest";

/**
 * 026 — Coexistencia con la app WhatsApp Business.
 *
 * El número sigue en la app del teléfono y además en la API. Tras el alta hay
 * 24 horas para pedirle a Meta, UNA vez cada una, la sincronización de
 * contactos (`smb_app_state_sync`) y la del historial (`history`); los datos
 * llegan después por webhook. Aquí vive el disparo de esas peticiones, la
 * lectura de esos webhooks y la reacción a la desconexión (`account_update`).
 *
 * El historial es pasado: se importa sin disparar al agente, sin abrir la
 * ventana de 24 h, sin contar como no leído y sin crear leads.
 */

type SyncStep = {
  status: "requesting" | "requested" | "failed" | "expired" | "declined" | "done";
  at: string;
  requestId?: string | null;
  error?: string;
  code?: number | null;
  /** Solo historial: avance 0–100 que informa Meta. */
  progress?: number;
  /** Mensajes importados hasta ahora (historial) o contactos recibidos. */
  count?: number;
};

export type CoexistenceSyncState = {
  /** Primer guardado del número en modo coexistencia. */
  onboardedAt?: string;
  /** Hasta cuándo se pueden pedir las sincronizaciones (alta + 24 h). */
  deadlineAt?: string;
  contacts?: SyncStep;
  history?: SyncStep;
  /** Última desconexión avisada por Meta; se borra al reconectar. */
  disconnection?: {
    event: "PARTNER_REMOVED" | "ACCOUNT_OFFBOARDED";
    reason: string | null;
    initiatedBy: string | null;
    at: string;
  } | null;
};

const STEP_KEY: Record<SmbSyncType, "contacts" | "history"> = {
  smb_app_state_sync: "contacts",
  history: "history",
};

type CredRow = typeof schema.metaCredentials.$inferSelect;

function stateOf(row: Pick<CredRow, "syncState">): CoexistenceSyncState {
  const s = row.syncState;
  return s && typeof s === "object" ? (s as CoexistenceSyncState) : {};
}

/** Mezcla `patch` en el `sync_state` de una fila (nivel superior). */
async function mergeState(
  row: Pick<CredRow, "id" | "organizationId">,
  patch: Partial<CoexistenceSyncState>,
  extra: Partial<Pick<CredRow, "syncedAt" | "status">> = {}
): Promise<void> {
  const db = getDb();
  await db
    .update(schema.metaCredentials)
    .set({
      syncState: sql`coalesce(${schema.metaCredentials.syncState}, '{}'::jsonb) || ${JSON.stringify(patch)}::jsonb`,
      ...extra,
      updatedAt: new Date(),
    })
    .where(
      scoped(
        schema.metaCredentials.organizationId,
        row.organizationId,
        eq(schema.metaCredentials.id, row.id)
      )
    );
}

async function credRowByBrand(
  organizationId: string,
  brandId: string
): Promise<CredRow | null> {
  const db = getDb();
  const [row] = await db
    .select()
    .from(schema.metaCredentials)
    .where(
      scoped(
        schema.metaCredentials.organizationId,
        organizationId,
        eq(schema.metaCredentials.brandId, brandId)
      )
    )
    .limit(1);
  return row ?? null;
}

/** Enrutamiento del webhook: global por número, como la ingesta. */
async function credRowByPhoneNumberId(phoneNumberId: string): Promise<CredRow | null> {
  const db = getDb();
  const [row] = await db
    .select()
    .from(schema.metaCredentials)
    .where(eq(schema.metaCredentials.phoneNumberId, phoneNumberId))
    .limit(1);
  return row ?? null;
}

export type SyncStartResult = {
  /** Tipos pedidos a Meta en esta llamada. */
  requested: SmbSyncType[];
  /** Tipos que no se pidieron porque ya se habían pedido (o vencieron). */
  skipped: SmbSyncType[];
  failed: { syncType: SmbSyncType; message: string }[];
  deadlineAt: string | null;
};

/**
 * Pide a Meta las dos sincronizaciones de una marca en coexistencia, una sola
 * vez cada una: un tipo ya pedido no se vuelve a pedir aunque se guarde la
 * credencial de nuevo; uno que falló se reintenta al guardar, dentro del
 * plazo. El reclamo es atómico (UPDATE condicional) para que dos guardados
 * simultáneos no lo pidan dos veces. Jamás lanza: la sincronización es un
 * extra del alta, no la condición para que el número funcione.
 */
export async function startCoexistenceSync(
  organizationId: string,
  brandId: string,
  now: Date = new Date()
): Promise<SyncStartResult> {
  const result: SyncStartResult = { requested: [], skipped: [], failed: [], deadlineAt: null };
  const db = getDb();
  const row = await credRowByBrand(organizationId, brandId);
  if (!row || row.onboardingMode !== "coexistence") return result;

  // Arranca el plazo de 24 h en el primer guardado en coexistencia.
  if (!stateOf(row).onboardedAt) {
    await db
      .update(schema.metaCredentials)
      .set({
        syncState: sql`coalesce(${schema.metaCredentials.syncState}, '{}'::jsonb) || ${JSON.stringify({
          onboardedAt: now.toISOString(),
          deadlineAt: new Date(now.getTime() + SYNC_WINDOW_MS).toISOString(),
        })}::jsonb`,
        updatedAt: new Date(),
      })
      .where(
        scoped(
          schema.metaCredentials.organizationId,
          organizationId,
          and(
            eq(schema.metaCredentials.id, row.id),
            sql`(${schema.metaCredentials.syncState} -> 'onboardedAt') is null`
          )
        )
      );
  }
  const fresh = (await credRowByBrand(organizationId, brandId)) ?? row;
  const state = stateOf(fresh);
  result.deadlineAt = state.deadlineAt ?? null;
  const expired = state.deadlineAt ? now.getTime() > Date.parse(state.deadlineAt) : false;

  const token = decryptSecret({
    cipher: fresh.tokenCipher,
    iv: fresh.tokenIv,
    tag: fresh.tokenTag,
  });

  for (const syncType of SMB_SYNC_TYPES) {
    const key = STEP_KEY[syncType];
    const previous = state[key];
    if (previous && previous.status !== "failed") {
      result.skipped.push(syncType);
      continue;
    }
    if (expired) {
      await mergeState(fresh, { [key]: { status: "expired", at: now.toISOString() } });
      result.skipped.push(syncType);
      continue;
    }
    // Reclamo atómico: solo uno gana el derecho a llamar a Meta.
    const claimed = await db
      .update(schema.metaCredentials)
      .set({
        syncState: sql`coalesce(${schema.metaCredentials.syncState}, '{}'::jsonb) || ${JSON.stringify({
          [key]: { status: "requesting", at: now.toISOString() },
        })}::jsonb`,
        updatedAt: new Date(),
      })
      .where(
        scoped(
          schema.metaCredentials.organizationId,
          organizationId,
          and(
            eq(schema.metaCredentials.id, fresh.id),
            sql`((${schema.metaCredentials.syncState} -> ${key}) is null or (${schema.metaCredentials.syncState} -> ${key} ->> 'status') = 'failed')`
          )
        )
      )
      .returning({ id: schema.metaCredentials.id });
    if (!claimed[0]) {
      result.skipped.push(syncType);
      continue;
    }
    try {
      const { requestId } = await requestSmbAppData(fresh.phoneNumberId, token, syncType);
      await mergeState(fresh, {
        [key]: { status: "requested", at: new Date().toISOString(), requestId },
      });
      result.requested.push(syncType);
    } catch (err) {
      const message = err instanceof Error ? err.message : "error desconocido";
      const code = err instanceof MetaApiError ? err.code : null;
      await mergeState(fresh, {
        [key]: { status: "failed", at: new Date().toISOString(), error: message, code },
      });
      result.failed.push({ syncType, message });
      console.warn(`[coexistencia] ${syncType} falló para ${fresh.phoneNumberId}: ${message}`);
    }
  }
  return result;
}

/* ---------- Webhooks ---------- */

function digits(s: string | null | undefined): string | null {
  const d = (s ?? "").replace(/\D/g, "");
  return d ? normalizeMx(d) : null;
}

/** Identidad del cliente de un chat del historial (teléfono o BSUID). */
export function threadIdentity(thread: HistoryThread): ResolvedIdentity | null {
  const phone = digits(thread.waId);
  if (phone) {
    return { identity: phone, phone, waUserId: thread.userId, profileName: thread.username };
  }
  if (thread.userId) {
    return {
      identity: `${BSUID_PREFIX}${thread.userId}`,
      phone: null,
      waUserId: thread.userId,
      profileName: thread.username,
    };
  }
  return null;
}

/**
 * ¿Lo escribió el cliente o el negocio? Meta pone `from_user_id` solo en lo
 * que manda el cliente; si no viene, se compara `from` con el teléfono del
 * cliente o, sin él, con el número del negocio.
 */
export function historyDirection(
  msg: HistoryMessage,
  clientPhone: string | null,
  businessPhone: string | null
): "in" | "out" {
  if (msg.from_user_id) return "in";
  const from = digits(msg.from);
  if (from && clientPhone) return from === clientPhone ? "in" : "out";
  if (from && businessPhone) return from === businessPhone ? "out" : "in";
  return "out";
}

export function toImportMessage(
  msg: HistoryMessage,
  clientPhone: string | null,
  businessPhone: string | null
): HistoryImportMessage {
  const direction = historyDirection(msg, clientPhone, businessPhone);
  return {
    waMessageId: msg.id,
    direction,
    type: msg.type,
    text: msg.text?.body ?? null,
    timestamp: msg.timestamp,
    // Lo del cliente ya está en el teléfono del negocio: entregado.
    status: direction === "in" ? "delivered" : historyStatus(msg.history_context?.status),
    media: mediaInputFrom(msg as unknown as WebhookMessage),
  };
}

export type HistoryWebhookResult = {
  imported: number;
  threads: number;
  declined: boolean;
  done: boolean;
};

/**
 * Webhook `history`: importa el historial de chats en la marca del número.
 * Re-entregas de Meta no duplican (dedup por `wa_message_id`). El código
 * 2593109 (el negocio no compartió el historial) se registra sin fallar.
 */
export async function processHistoryValue(value: unknown): Promise<HistoryWebhookResult> {
  const out: HistoryWebhookResult = { imported: 0, threads: 0, declined: false, done: false };
  const parsed = parseHistoryValue(value);
  if (!parsed.phoneNumberId) return out;
  const row = await credRowByPhoneNumberId(parsed.phoneNumberId);
  if (!row) {
    console.warn(
      `[coexistencia] historial para phone_number_id desconocido (${parsed.phoneNumberId}): descartado`
    );
    return out;
  }
  const businessPhone = digits(parsed.displayPhoneNumber ?? row.displayPhoneNumber);
  if (parsed.skipped > 0) {
    console.warn(`[coexistencia] ${parsed.skipped} mensaje(s) del historial sin forma mínima: omitidos`);
  }

  let maxProgress: number | null = null;
  for (const chunk of parsed.chunks) {
    const declined = chunk.errors.find((e) => e.code === HISTORY_DECLINED_CODE);
    if (declined) {
      out.declined = true;
      console.log(
        `[coexistencia] ${row.phoneNumberId}: el negocio no compartió el historial (${HISTORY_DECLINED_CODE})`
      );
      continue;
    }
    for (const e of chunk.errors) {
      console.warn(`[coexistencia] error en historial de ${row.phoneNumberId}: ${e.code ?? "?"} ${e.title ?? ""}`);
    }
    if (chunk.progress !== null) maxProgress = Math.max(maxProgress ?? 0, chunk.progress);
    for (const thread of chunk.threads) {
      const identity = threadIdentity(thread);
      if (!identity) {
        console.warn("[coexistencia] chat del historial sin identidad del cliente: omitido");
        continue;
      }
      try {
        const res = await importHistoryThread({
          organizationId: row.organizationId,
          brandId: row.brandId,
          identity,
          messages: thread.messages.map((m) => toImportMessage(m, identity.phone, businessPhone)),
        });
        out.imported += res.inserted;
        out.threads++;
      } catch (err) {
        // Un chat que falla no tumba el resto del lote.
        console.error("[coexistencia] no se pudo importar un chat del historial:", err instanceof Error ? err.message : err);
      }
    }
  }

  for (const msg of parsed.mediaMessages) {
    try {
      await attachHistoryMedia(row.organizationId, msg as unknown as WebhookMessage);
    } catch (err) {
      console.error("[coexistencia] adjunto del historial:", err instanceof Error ? err.message : err);
    }
  }

  const prev = stateOf(row).history;
  const now = new Date().toISOString();
  if (out.declined) {
    await mergeState(
      row,
      { history: { ...prev, status: "declined", at: now, code: HISTORY_DECLINED_CODE } as SyncStep },
      { syncedAt: new Date() }
    );
  } else if (out.imported > 0 || maxProgress !== null) {
    out.done = maxProgress === 100;
    const progress = Math.max(prev?.progress ?? 0, maxProgress ?? 0);
    await mergeState(
      row,
      {
        history: {
          ...prev,
          status: out.done || prev?.status === "done" ? "done" : (prev?.status ?? "requested"),
          at: now,
          progress,
          count: (prev?.count ?? 0) + out.imported,
        } as SyncStep,
      },
      out.done ? { syncedAt: new Date() } : {}
    );
  }
  return out;
}

/** ¿El nombre del contacto es el de respaldo (nadie lo puso)? */
function isFallbackName(name: string, phone: string | null): boolean {
  return name === "Contacto de WhatsApp" || (phone !== null && name === phone);
}

/**
 * Webhook `smb_app_state_sync`: los contactos de la agenda de la app. `add`
 * crea o completa el contacto (el nombre solo reemplaza al de respaldo: lo
 * que escribió el operador se respeta); `remove` no borra nada del CRM.
 */
export async function processStateSyncValue(value: unknown): Promise<{ upserted: number }> {
  const parsed = parseStateSyncValue(value);
  if (!parsed.phoneNumberId) return { upserted: 0 };
  const row = await credRowByPhoneNumberId(parsed.phoneNumberId);
  if (!row) {
    console.warn(
      `[coexistencia] contactos para phone_number_id desconocido (${parsed.phoneNumberId}): descartados`
    );
    return { upserted: 0 };
  }
  const db = getDb();
  let upserted = 0;
  for (const c of parsed.contacts) {
    if (c.action !== "add") continue;
    const phone = digits(c.phone);
    const identity = phone ?? (c.userId ? `${BSUID_PREFIX}${c.userId}` : null);
    if (!identity) continue;
    try {
      const { contact, isNew } = await getOrCreateContactByIdentity(row.organizationId, {
        identity,
        phone,
        waUserId: c.userId,
        profileName: c.fullName,
      });
      if (!isNew && c.fullName && isFallbackName(contact.name, contact.phone)) {
        await db
          .update(schema.contact)
          .set({ name: c.fullName, updatedAt: new Date() })
          .where(
            scoped(schema.contact.organizationId, row.organizationId, eq(schema.contact.id, contact.id))
          );
      }
      upserted++;
    } catch (err) {
      console.error("[coexistencia] contacto de la app:", err instanceof Error ? err.message : err);
    }
  }
  const prev = stateOf(row).contacts;
  await mergeState(row, {
    contacts: {
      ...prev,
      status: "done",
      at: new Date().toISOString(),
      count: (prev?.count ?? 0) + upserted,
    } as SyncStep,
  });
  return { upserted };
}

/**
 * Webhook `account_update`: el cliente desconectó el número desde la app
 * (`PARTNER_REMOVED`) o Meta lo dio de baja (`ACCOUNT_OFFBOARDED`) → la
 * credencial pasa a `reconnect_required` y la pantalla de WhatsApp lo avisa.
 * `ACCOUNT_RECONNECTED` → vuelve a `connected`, solo si fue este aviso el que
 * la desconectó (un token vencido no se arregla con este evento).
 */
export async function processAccountUpdateValue(
  entryId: string | null,
  value: unknown
): Promise<{ updated: number }> {
  const update = parseAccountUpdate(entryId, value);
  if (!update?.wabaId) return { updated: 0 };
  const db = getDb();
  // Enrutamiento global por WABA (como las plantillas): puede haber varios
  // números de la misma WABA.
  const rows = await db
    .select()
    .from(schema.metaCredentials)
    .where(eq(schema.metaCredentials.wabaId, update.wabaId));
  let updated = 0;
  for (const row of rows) {
    if (update.event === "ACCOUNT_RECONNECTED") {
      if (!stateOf(row).disconnection) continue;
      await mergeState(row, { disconnection: null }, { status: "connected" });
    } else {
      await mergeState(
        row,
        {
          disconnection: {
            event: update.event,
            reason: update.reason,
            initiatedBy: update.initiatedBy,
            at: new Date().toISOString(),
          },
        },
        { status: "reconnect_required" }
      );
    }
    updated++;
    console.log(`[coexistencia] ${update.event} en ${row.phoneNumberId}`);
  }
  return { updated };
}

/** Resumen para la pantalla de WhatsApp (sin secretos). */
export function coexistenceSummary(row: Pick<CredRow, "onboardingMode" | "syncState" | "syncedAt">) {
  const s = stateOf(row);
  return {
    onboardingMode: row.onboardingMode,
    deadlineAt: s.deadlineAt ?? null,
    contacts: s.contacts?.status ?? null,
    history: s.history?.status ?? null,
    historyProgress: s.history?.progress ?? null,
    syncedAt: row.syncedAt ? row.syncedAt.toISOString() : null,
    disconnection: s.disconnection ?? null,
  };
}
