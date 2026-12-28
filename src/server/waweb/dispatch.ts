import { and, asc, eq, gte, inArray, isNotNull, max, or, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import type { WaWebCampaignStatus, WaWebRecipientReason, WaWebRecipientStatus } from "@/lib/db/schema";
import { scoped } from "@/lib/db/tenant";
import { renderMessage } from "@/lib/waweb/compose";
import { withinSendWindow } from "@/server/lead-imports/decide";
import {
  CampaignError,
  waiting,
  type Campaign,
  type CampaignAttachment,
  type CampaignRecipient,
  type Tx,
} from "@/server/waweb/campaigns";

/**
 * Reclamar y reportar envíos. La extensión solo ejecuta: el horario, el tope,
 * las bajas, el texto y los frenos se deciden aquí.
 *
 * Orden de los candados: token → campaña → destinatario. El del token pone en
 * fila a dos pestañas de la misma persona, para que el tope no se pase aunque
 * corran campañas distintas.
 */

export const LEASE_MS = 5 * 60_000;
export const MAX_ATTEMPTS = 2;
export const MAX_CONSECUTIVE_FAILURES = 3;
const DAY_MS = 24 * 60 * 60_000;

/* ---------------- Reglas puras ---------------- */

export type NoSendReason = "fuera_de_horario" | "tope_diario" | "pausada" | "terminada" | "sin_pendientes";

/** Por qué no se puede enviar ahora, o null si se puede. La pausa entre envíos va aparte: `waitMs`. */
export function sendBlock(
  campaign: Pick<Campaign, "status" | "timezone" | "windowStartHour" | "windowEndHour" | "dailyCap">,
  now: Date,
  usedInLastDay: number
): NoSendReason | null {
  if (campaign.status === "pausada") return "pausada";
  if (campaign.status !== "activa") return "terminada";
  const window = { startHour: campaign.windowStartHour, endHour: campaign.windowEndHour };
  if (!withinSendWindow(now, campaign.timezone, window)) return "fuera_de_horario";
  return usedInLastDay >= campaign.dailyCap ? "tope_diario" : null;
}

/**
 * Lo que falta para cumplir la pausa mínima desde el último envío del token (0
 * = ya se puede). Red de seguridad: la extensión espera `delayMs` por su cuenta.
 */
export function waitMs(lastSentAt: Date | null, delayMinSec: number, now: Date): number {
  if (!lastSentAt) return 0;
  return Math.max(0, lastSentAt.getTime() + delayMinSec * 1000 - now.getTime());
}

/** Pausa al azar entre el mínimo y el máximo, ambos incluidos. */
export function pickDelayMs(minSec: number, maxSec: number, random: () => number = Math.random): number {
  return Math.round((minSec + random() * (maxSec - minSec)) * 1000);
}

/** `error` es cualquier fallo que puede salir bien al repetirlo. */
export type ReportOutcome = "enviado" | "fallido" | "error";

export type Transition = {
  status: WaWebRecipientStatus;
  reason: WaWebRecipientReason | null;
  attempts: number;
  /** Suma a los fallos seguidos (aunque se vaya a reintentar). */
  failure: boolean;
};

/** Qué le pasa a un destinatario en curso según lo que reportó la extensión. */
export function nextTransition(
  outcome: ReportOutcome,
  reason: string | null | undefined,
  attempts: number,
  campaignStatus: WaWebCampaignStatus
): Transition {
  if (outcome === "enviado") return { status: "enviado", reason: null, attempts, failure: false };
  if (outcome === "fallido" && (reason === "numero_invalido" || reason === "bloqueado")) {
    return { status: "fallido", reason, attempts, failure: true };
  }
  // Pausar a mitad de un envío no es un fallo ni gasta un intento.
  const paused = reason === "pausado_por_usuario";
  const used = paused ? Math.max(0, attempts - 1) : attempts;
  if (campaignStatus === "cancelada") {
    return { status: "omitido", reason: "cancelado", attempts: used, failure: !paused };
  }
  if (paused || used < MAX_ATTEMPTS) {
    return { status: "pendiente", reason: null, attempts: used, failure: !paused };
  }
  return { status: "fallido", reason: "error", attempts: used, failure: true };
}

/** Los fallos seguidos después de una transición, y si toca frenar la campaña. */
export function failureStreak(
  current: number,
  transition: Pick<Transition, "status" | "failure">
): { streak: number; pause: boolean } {
  const streak = transition.failure ? current + 1 : transition.status === "enviado" ? 0 : current;
  return { streak, pause: transition.failure && streak >= MAX_CONSECUTIVE_FAILURES };
}

/** El saludo no tiene saltos de línea: el primero siempre lo separa del cuerpo. */
export function packText(message: { greeting: string; body: string }): string {
  return `${message.greeting}\n${message.body}`;
}

/** Los mensajes de texto que hay que mandar, en orden. */
export function unpackTexts(packed: string, textMode: Campaign["textMode"]): string[] {
  if (textMode === "junto") return packed.trim() ? [packed.trim()] : [];
  const at = packed.indexOf("\n");
  return [packed.slice(0, at), packed.slice(at + 1)].map((t) => t.trim()).filter(Boolean);
}

/* ---------------- Reclamar ---------------- */

export type ClaimInput = {
  organizationId: string;
  brandId: string;
  tokenId: string;
  campaignId: string;
  now?: Date;
};

export type Claim =
  | {
      ok: true;
      recipient: { id: string; phone: string; name: string | null };
      /** Todo el texto; `texts` lo trae ya partido según `textMode`. */
      text: string;
      texts: string[];
      captionMode: Campaign["captionMode"];
      typingSim: boolean;
      attachments: Pick<CampaignAttachment, "id" | "kind" | "mimeType" | "fileName" | "fileSize">[];
      /** Espera antes del próximo reclamo. */
      delayMs: number;
    }
  | { ok: false; reason: NoSendReason }
  /** El último envío del token es muy reciente. */
  | { ok: false; reason: "espera"; retryAfterMs: number };

const r = schema.waWebCampaignRecipient;

/** Lanza `CampaignError("not_found")` si la campaña no es de la marca del token o sigue en borrador. */
export async function claimNext(input: ClaimInput): Promise<Claim> {
  const { organizationId, tokenId } = input;
  const now = input.now ?? new Date();
  return getDb().transaction(async (tx): Promise<Claim> => {
    await tx
      .select({ id: schema.waWebToken.id })
      .from(schema.waWebToken)
      .where(scoped(schema.waWebToken.organizationId, organizationId, eq(schema.waWebToken.id, tokenId)))
      .for("no key update");
    let campaign = await lockForToken(tx, input);

    if (campaign.status === "activa" && !(await hasOpen(tx, campaign))) {
      campaign = await finish(tx, campaign, now);
    }
    const { used, lastSentAt } = await lastDayOf(tx, organizationId, tokenId, now);
    const block = sendBlock(campaign, now, used);
    if (block) return { ok: false, reason: block };
    const retryAfterMs = waitMs(lastSentAt, campaign.delayMinSec, now);
    if (retryAfterMs > 0) return { ok: false, reason: "espera", retryAfterMs };

    const attachments = await tx
      .select({
        id: schema.waWebCampaignAttachment.id,
        kind: schema.waWebCampaignAttachment.kind,
        mimeType: schema.waWebCampaignAttachment.mimeType,
        fileName: schema.waWebCampaignAttachment.fileName,
        fileSize: schema.waWebCampaignAttachment.fileSize,
      })
      .from(schema.waWebCampaignAttachment)
      .where(
        scoped(
          schema.waWebCampaignAttachment.organizationId,
          organizationId,
          eq(schema.waWebCampaignAttachment.campaignId, campaign.id)
        )
      )
      .orderBy(asc(schema.waWebCampaignAttachment.position));

    for (;;) {
      const [recipient] = await tx
        .select()
        .from(r)
        .where(scoped(r.organizationId, organizationId, eq(r.campaignId, campaign.id), waiting(now)))
        .orderBy(asc(r.position))
        .limit(1)
        .for("update", { skipLocked: true });
      if (!recipient) {
        if (await hasOpen(tx, campaign)) return { ok: false, reason: "sin_pendientes" };
        await finish(tx, campaign, now);
        return { ok: false, reason: "terminada" };
      }

      // Se quedó en curso sin reporte y ya gastó sus intentos: no se insiste
      // con la misma persona cada vez que la pestaña se cae.
      if (recipient.attempts >= MAX_ATTEMPTS) {
        campaign = await settle(tx, campaign, recipient, {
          status: "fallido",
          reason: "error",
          attempts: recipient.attempts,
          failure: true,
        }, now);
        if (campaign.status !== "activa") return { ok: false, reason: "pausada" };
        continue;
      }
      // La baja pudo llegar después de cargar la lista.
      if (await optedOut(tx, recipient)) {
        campaign = await settle(tx, campaign, recipient, omit(recipient, "baja"), now);
        continue;
      }
      const packed =
        recipient.renderedText ??
        packText(
          renderMessage({
            greetings: campaign.greetings,
            bodies: campaign.bodies,
            vars: recipient.name ? { nombre: recipient.name, ...withoutName(recipient.vars) } : recipient.vars,
            now,
            timezone: campaign.timezone,
            seed: recipient.id,
          })
        );
      const texts = unpackTexts(packed, campaign.textMode);
      if (texts.length === 0 && attachments.length === 0) {
        campaign = await settle(tx, campaign, recipient, omit(recipient, "error"), now);
        continue;
      }

      await tx
        .update(r)
        .set({
          status: "en_curso",
          reason: null,
          leaseUntil: new Date(now.getTime() + LEASE_MS),
          claimedByToken: tokenId,
          renderedText: packed,
          attempts: recipient.attempts + 1,
        })
        .where(ownRecipient(recipient));
      return {
        ok: true,
        recipient: { id: recipient.id, phone: recipient.phone, name: recipient.name },
        text: packed.trim(),
        texts,
        captionMode: campaign.captionMode,
        typingSim: campaign.typingSim,
        attachments,
        delayMs: pickDelayMs(campaign.delayMinSec, campaign.delayMaxSec),
      };
    }
  });
}

/** El nombre elegido manda sobre una columna que también se llame «nombre». */
function withoutName(vars: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(vars).filter(([k]) => k !== "nombre"));
}

function omit(recipient: CampaignRecipient, reason: WaWebRecipientReason): Transition {
  return { status: "omitido", reason, attempts: recipient.attempts, failure: false };
}

function ownRecipient(recipient: CampaignRecipient) {
  return scoped(r.organizationId, recipient.organizationId, eq(r.id, recipient.id));
}

async function lockForToken(
  tx: Tx,
  input: Pick<ClaimInput, "organizationId" | "brandId" | "campaignId">
): Promise<Campaign> {
  const [campaign] = await tx
    .select()
    .from(schema.waWebCampaign)
    .where(
      scoped(
        schema.waWebCampaign.organizationId,
        input.organizationId,
        eq(schema.waWebCampaign.id, input.campaignId),
        eq(schema.waWebCampaign.brandId, input.brandId)
      )
    )
    .limit(1)
    .for("no key update");
  if (!campaign || campaign.status === "borrador") {
    throw new CampaignError("not_found", "La campaña no existe");
  }
  return campaign;
}

/** Enviados en 24 h por el token más lo que tiene en curso, y cuándo fue el último envío. */
async function lastDayOf(
  tx: Tx,
  organizationId: string,
  tokenId: string,
  now: Date
): Promise<{ used: number; lastSentAt: Date | null }> {
  const [row] = await tx
    .select({ used: sql<number>`count(*)::int`, lastSentAt: max(r.sentAt) })
    .from(r)
    .where(
      scoped(
        r.organizationId,
        organizationId,
        eq(r.claimedByToken, tokenId),
        or(
          and(eq(r.status, "enviado"), gte(r.sentAt, new Date(now.getTime() - DAY_MS))),
          and(eq(r.status, "en_curso"), gte(r.leaseUntil, now))
        )
      )
    );
  return row ?? { used: 0, lastSentAt: null };
}

/** ¿Alguna ficha de ese teléfono pidió la baja? No solo la enlazada: puede haber otra. */
async function optedOut(tx: Tx, recipient: CampaignRecipient): Promise<boolean> {
  const c = schema.contact;
  const [row] = await tx
    .select({ id: c.id })
    .from(c)
    .where(
      scoped(
        c.organizationId,
        recipient.organizationId,
        isNotNull(c.optedOutAt),
        or(
          recipient.contactId ? eq(c.id, recipient.contactId) : undefined,
          eq(c.phone, recipient.phone),
          eq(c.waIdentity, recipient.phone)
        )
      )
    )
    .limit(1);
  return Boolean(row);
}

async function hasOpen(tx: Tx, campaign: Campaign): Promise<boolean> {
  const [row] = await tx
    .select({ id: r.id })
    .from(r)
    .where(
      scoped(
        r.organizationId,
        campaign.organizationId,
        eq(r.campaignId, campaign.id),
        inArray(r.status, ["pendiente", "en_curso"])
      )
    )
    .limit(1);
  return Boolean(row);
}

async function patch(
  tx: Tx,
  campaign: Campaign,
  set: Partial<typeof schema.waWebCampaign.$inferInsert>,
  now: Date
): Promise<Campaign> {
  const [row] = await tx
    .update(schema.waWebCampaign)
    .set({ ...set, updatedAt: now })
    .where(scoped(schema.waWebCampaign.organizationId, campaign.organizationId, eq(schema.waWebCampaign.id, campaign.id)))
    .returning();
  return row!;
}

function finish(tx: Tx, campaign: Campaign, now: Date): Promise<Campaign> {
  return patch(tx, campaign, { status: "terminada", finishedAt: now }, now);
}

/** Aplica una transición al destinatario y a los contadores; frena la campaña si toca. */
async function settle(
  tx: Tx,
  campaign: Campaign,
  recipient: CampaignRecipient,
  t: Transition,
  now: Date
): Promise<Campaign> {
  await tx
    .update(r)
    .set({
      status: t.status,
      reason: t.reason,
      attempts: t.attempts,
      leaseUntil: null,
      ...(t.status === "enviado" ? { sentAt: now } : {}),
    })
    .where(ownRecipient(recipient));
  const { streak, pause } = failureStreak(campaign.consecutiveFailures, t);
  return patch(
    tx,
    campaign,
    {
      sent: campaign.sent + (t.status === "enviado" ? 1 : 0),
      failed: campaign.failed + (t.status === "fallido" ? 1 : 0),
      skipped: campaign.skipped + (t.status === "omitido" ? 1 : 0),
      consecutiveFailures: streak,
      ...(pause && campaign.status === "activa" ? { status: "pausada" as const } : {}),
    },
    now
  );
}

/* ---------------- Reportar ---------------- */

export type ReportInput = ClaimInput & {
  recipientId: string;
  outcome: ReportOutcome;
  /** `numero_invalido` y `bloqueado` con `fallido`; `pausado_por_usuario` con `error`. */
  reason?: string | null;
};

export type ReportResult =
  | { ok: true; recipientStatus: WaWebRecipientStatus; campaignStatus: WaWebCampaignStatus }
  /** Ese token no lo tiene en curso: otro lo reclamó o ya se cerró. */
  | { ok: false; reason: "no_reclamado" };

export async function reportResult(input: ReportInput): Promise<ReportResult> {
  const { organizationId, tokenId } = input;
  const now = input.now ?? new Date();
  return getDb().transaction(async (tx): Promise<ReportResult> => {
    let campaign = await lockForToken(tx, input);
    const [recipient] = await tx
      .select()
      .from(r)
      .where(
        scoped(
          r.organizationId,
          organizationId,
          eq(r.campaignId, campaign.id),
          eq(r.id, input.recipientId),
          eq(r.claimedByToken, tokenId)
        )
      )
      .limit(1)
      .for("update");
    // Reenvío del mismo reporte (se cortó la respuesta): no suma dos veces.
    if (recipient?.status === "enviado" && input.outcome === "enviado") {
      return { ok: true, recipientStatus: "enviado", campaignStatus: campaign.status };
    }
    if (recipient?.status !== "en_curso") return { ok: false, reason: "no_reclamado" };

    const transition = nextTransition(input.outcome, input.reason, recipient.attempts, campaign.status);
    campaign = await settle(tx, campaign, recipient, transition, now);
    // Incluso pausada: sin nada en cola no queda qué reanudar.
    if (campaign.status !== "cancelada" && !(await hasOpen(tx, campaign))) {
      campaign = await finish(tx, campaign, now);
    }
    return { ok: true, recipientStatus: transition.status, campaignStatus: campaign.status };
  });
}
