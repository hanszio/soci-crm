import { asc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import type { ServiceReminderRecord } from "@/lib/db/schema";
import { scoped } from "@/lib/db/tenant";
import { isLang, normalizeLanguages, type Lang } from "@/lib/languages";
import { countVariables } from "@/lib/templates";
import type { StageKind } from "@/lib/types";
import { publish } from "@/server/events/bus";
import { sendText } from "@/server/inbox/send";
import { isWindowOpen } from "@/server/inbox/window";
import {
  customerReminderDue,
  decideSweep,
  hasReminder,
  internalReminderDue,
  todayIn,
} from "@/server/leads/service-dates";
import { moveLeadToStage } from "@/server/leads/stage-history";
import { loadSay } from "@/server/replies/bank";
import { sendTemplate } from "@/server/whatsapp/templates";

/**
 * 025 — Barrido de operaciones. Corre en el poller cada 10 minutos (y a
 * demanda desde `POST /api/dev/service-sweep` en el entorno de pruebas).
 *
 * - Lead en `won` cuyo inicio ya llegó (en el día de su marca) → `operation`.
 * - Lead en `operation` cuyo fin ya pasó → `closed`.
 * - Avisos internos a 7, 3 y 1 día del inicio (evento SSE + registro).
 * - Recordatorio al cliente el día anterior: texto si la ventana está abierta,
 *   plantilla de la marca si está cerrada; sin plantilla, no se envía y queda
 *   anotado. Jamás en conversaciones de prueba ni a un contacto con baja.
 *
 * Idempotente: mover pasa por la puerta única (mover a la etapa donde ya está
 * no registra nada) y cada aviso se reclama con un update condicional ANTES de
 * enviarse, así que dos barridos simultáneos no lo duplican. Sin trabajos por
 * lead: cada pasada recorre lo que tiene fecha.
 */

export type SweepResult = {
  moved: { leadId: string; to: "operation" | "closed" }[];
  reminders: {
    leadId: string;
    kind: ServiceReminderRecord["kind"];
    via?: "texto" | "plantilla";
    skipped?: string;
  }[];
};

export async function runServiceSweep(
  opts: {
    /** Día simulado (`YYYY-MM-DD`) para todas las marcas. Solo pruebas. */
    today?: string;
    /** Solo esta empresa. Sin él, todas las de la instancia. */
    organizationId?: string;
    now?: Date;
  } = {}
): Promise<SweepResult> {
  const result: SweepResult = { moved: [], reminders: [] };
  const db = getDb();
  const orgs = opts.organizationId
    ? [{ id: opts.organizationId }]
    : await db.select({ id: schema.organization.id }).from(schema.organization);
  for (const org of orgs) {
    try {
      await sweepOrganization(org.id, opts, result);
    } catch (err) {
      // Una empresa con un dato raro no frena a las demás.
      console.error(`[operaciones] el barrido de ${org.id} falló: ${err}`);
    }
  }
  return result;
}

async function sweepOrganization(
  organizationId: string,
  opts: { today?: string; now?: Date },
  result: SweepResult
): Promise<void> {
  const db = getDb();
  const stages = await db
    .select({ id: schema.pipelineStage.id, kind: schema.pipelineStage.kind })
    .from(schema.pipelineStage)
    .where(scoped(schema.pipelineStage.organizationId, organizationId))
    .orderBy(asc(schema.pipelineStage.position));
  const operationStage = stages.find((s) => s.kind === "operation");
  const closedStage = stages.find((s) => s.kind === "closed");

  const rows = await db
    .select({
      lead: schema.lead,
      kind: schema.pipelineStage.kind,
      brand: schema.brand,
    })
    .from(schema.lead)
    .innerJoin(schema.pipelineStage, eq(schema.pipelineStage.id, schema.lead.stageId))
    .innerJoin(schema.brand, eq(schema.brand.id, schema.lead.brandId))
    .where(
      scoped(
        schema.lead.organizationId,
        organizationId,
        isNotNull(schema.lead.serviceStartDate),
        inArray(schema.pipelineStage.kind, ["won", "operation"])
      )
    );

  for (const row of rows) {
    const { lead, brand } = row;
    const today = opts.today ?? todayIn(brand.timezone, opts.now);
    const decision = decideSweep({
      kind: row.kind as StageKind,
      start: lead.serviceStartDate,
      end: lead.serviceEndDate,
      locked: lead.serviceStageLocked,
      today,
    });

    const steps: ("operation" | "closed")[] = [];
    if (decision.move) steps.push(decision.move);
    if (decision.then) steps.push(decision.then);
    let moved = false;
    for (const to of steps) {
      const stage = to === "operation" ? operationStage : closedStage;
      if (!stage) continue;
      const res = await moveLeadToStage({
        organizationId,
        leadId: lead.id,
        toStageId: stage.id,
        source: "sistema",
      });
      if (res.ok && res.changed) {
        moved = true;
        result.moved.push({ leadId: lead.id, to });
      }
    }
    if (moved) await notifyConversation(organizationId, lead.contactId, lead.brandId);

    // Los avisos son de lo que aún no empieza.
    if (row.kind !== "won" || moved || decision.daysLeft === null || !lead.serviceStartDate) continue;
    const daysLeft = decision.daysLeft;
    const internal = internalReminderDue(daysLeft);
    if (internal && !hasReminder(lead.serviceRemindersSent, internal)) {
      const record: ServiceReminderRecord = {
        kind: internal,
        at: new Date().toISOString(),
        forStart: lead.serviceStartDate,
      };
      if (await claimReminder(organizationId, lead.id, lead.serviceStartDate, record)) {
        result.reminders.push({ leadId: lead.id, kind: internal });
        publish(organizationId, {
          type: "operations.reminder",
          data: { leadId: lead.id, brandId: lead.brandId, daysLeft },
        });
      }
    }
    if (customerReminderDue(daysLeft) && !hasReminder(lead.serviceRemindersSent, "cliente_1d")) {
      const outcome = await remindCustomer(organizationId, lead, brand);
      if (outcome) result.reminders.push({ leadId: lead.id, kind: "cliente_1d", ...outcome });
    }
  }
}

/**
 * Anota el aviso solo si aún no estaba (y si la fecha no cambió entretanto).
 * Devuelve si este barrido lo ganó: solo entonces se emite o se envía.
 */
async function claimReminder(
  organizationId: string,
  leadId: string,
  forStart: string,
  record: ServiceReminderRecord
): Promise<boolean> {
  const rows = await getDb()
    .update(schema.lead)
    .set({
      serviceRemindersSent: sql`${schema.lead.serviceRemindersSent} || ${JSON.stringify([record])}::jsonb`,
    })
    .where(
      scoped(
        schema.lead.organizationId,
        organizationId,
        eq(schema.lead.id, leadId),
        eq(schema.lead.serviceStartDate, forStart),
        sql`not (${schema.lead.serviceRemindersSent} @> ${JSON.stringify([{ kind: record.kind }])}::jsonb)`
      )
    )
    .returning({ id: schema.lead.id });
  return rows.length > 0;
}

/** Corrige el registro de un aviso ya reclamado (p. ej. el envío falló). */
async function markReminder(
  organizationId: string,
  leadId: string,
  kind: ServiceReminderRecord["kind"],
  patch: Partial<ServiceReminderRecord>
): Promise<void> {
  await getDb()
    .update(schema.lead)
    .set({
      serviceRemindersSent: sql`(
        select coalesce(jsonb_agg(case when e->>'kind' = ${kind} then e || ${JSON.stringify(patch)}::jsonb else e end), '[]'::jsonb)
        from jsonb_array_elements(${schema.lead.serviceRemindersSent}) e
      )`,
    })
    .where(scoped(schema.lead.organizationId, organizationId, eq(schema.lead.id, leadId)));
}

type LeadRow = typeof schema.lead.$inferSelect;
type BrandRow = typeof schema.brand.$inferSelect;

/** La conversación REAL del contacto en la marca (jamás una de prueba). */
async function realConversation(organizationId: string, contactId: string, brandId: string) {
  const [row] = await getDb()
    .select({ conversation: schema.conversation, contact: schema.contact })
    .from(schema.conversation)
    .innerJoin(schema.contact, eq(schema.contact.id, schema.conversation.contactId))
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
  return row ?? null;
}

async function notifyConversation(organizationId: string, contactId: string, brandId: string) {
  const row = await realConversation(organizationId, contactId, brandId).catch(() => null);
  if (!row) return;
  publish(organizationId, {
    type: "conversation.updated",
    data: { conversation: { id: row.conversation.id }, brandId },
  });
}

/**
 * Recordatorio del día anterior. Decide primero por dónde sale (o por qué no),
 * lo reclama y recién entonces envía: un fallo del envío queda anotado, no se
 * reintenta en el siguiente barrido.
 */
async function remindCustomer(
  organizationId: string,
  lead: LeadRow,
  brand: BrandRow
): Promise<{ via?: "texto" | "plantilla"; skipped?: string } | null> {
  const start = lead.serviceStartDate!;
  const base = { kind: "cliente_1d" as const, at: new Date().toISOString(), forStart: start };
  const claim = async (extra: Partial<ServiceReminderRecord>) =>
    claimReminder(organizationId, lead.id, start, { ...base, ...extra });

  const row = await realConversation(organizationId, lead.contactId, lead.brandId);
  if (!row) return (await claim({ skipped: "sin_conversacion" })) ? { skipped: "sin_conversacion" } : null;
  if (row.contact.optedOutAt) return (await claim({ skipped: "baja" })) ? { skipped: "baja" } : null;

  const conversation = row.conversation;
  const textAllowed = conversation.channel !== "whatsapp" || isWindowOpen(conversation.lastInboundAt);

  if (textAllowed) {
    if (!(await claim({ via: "texto" }))) return null;
    try {
      const text = await reminderText(organizationId, brand, conversation.language);
      await sendText({ organizationId, conversationId: conversation.id, text, aiGenerated: true });
      return { via: "texto" };
    } catch (err) {
      console.warn(`[operaciones] no pude enviar el recordatorio de ${lead.id}: ${err}`);
      await markReminder(organizationId, lead.id, "cliente_1d", { skipped: "error" }).catch(() => undefined);
      return { via: "texto", skipped: "error" };
    }
  }

  // Ventana cerrada: solo con la plantilla que la marca configuró para esto.
  const template = brand.serviceReminderTemplate
    ? (
        await getDb()
          .select()
          .from(schema.template)
          .where(
            scoped(
              schema.template.organizationId,
              organizationId,
              eq(schema.template.brandId, brand.id),
              eq(schema.template.name, brand.serviceReminderTemplate),
              eq(schema.template.status, "approved")
            )
          )
          .limit(1)
      )[0]
    : undefined;
  if (!template) return (await claim({ skipped: "sin_plantilla" })) ? { skipped: "sin_plantilla" } : null;
  if (!(await claim({ via: "plantilla" }))) return null;
  try {
    // {{1}} nombre del cliente, {{2}} la marca, {{3}} la fecha; lo que sobre, la marca.
    const values = [row.contact.name.trim() || brand.name, brand.name, start];
    const count = countVariables(template.body);
    const variables = Array.from({ length: count }, (_, i) => values[i] ?? brand.name);
    await sendTemplate({ organizationId, conversationId: conversation.id, templateId: template.id, variables });
    return { via: "plantilla" };
  } catch (err) {
    console.warn(`[operaciones] no pude enviar la plantilla de recordatorio de ${lead.id}: ${err}`);
    await markReminder(organizationId, lead.id, "cliente_1d", { skipped: "error" }).catch(() => undefined);
    return { via: "plantilla", skipped: "error" };
  }
}

/** La frase del banco en el idioma de la conversación, firmada por la marca. */
async function reminderText(organizationId: string, brand: BrandRow, stored: string | null): Promise<string> {
  const [profile] = await getDb()
    .select({ formality: schema.agentProfile.formality, languages: schema.agentProfile.languages })
    .from(schema.agentProfile)
    .where(scoped(schema.agentProfile.organizationId, organizationId, eq(schema.agentProfile.brandId, brand.id)))
    .limit(1);
  const languages = normalizeLanguages(profile?.languages);
  const primary: Lang = languages[0] ?? "es";
  const language: Lang = isLang(stored) ? stored : primary;
  const say = await loadSay({
    organizationId,
    brandId: brand.id,
    formality: profile?.formality ?? "usted",
    usedTexts: [],
    slots: { negocio: brand.name },
    language,
    primaryLanguage: primary,
  });
  return say("recordatorio_servicio");
}

/* ---------------- Tarea periódica del poller ---------------- */

export const SERVICE_SWEEP_EVERY_MS = 10 * 60 * 1000;

type SweepState = { timer: ReturnType<typeof setInterval>; running: boolean };
const g = globalThis as unknown as { __serviceSweep?: SweepState };

/** Una pasada protegida contra solapes (un barrido lento no se apila). */
export async function guardedServiceSweep(): Promise<void> {
  const state = g.__serviceSweep;
  if (!state || state.running) return;
  state.running = true;
  try {
    const r = await runServiceSweep();
    if (r.moved.length || r.reminders.length) {
      console.log(`[operaciones] barrido: ${r.moved.length} movido(s), ${r.reminders.length} aviso(s)`);
    }
  } catch (err) {
    console.error("[operaciones] barrido falló:", err);
  } finally {
    state.running = false;
  }
}

export function startServiceSweep(): void {
  if (g.__serviceSweep) return;
  const timer = setInterval(() => void guardedServiceSweep(), SERVICE_SWEEP_EVERY_MS);
  timer.unref?.();
  g.__serviceSweep = { timer, running: false };
  // Primera pasada poco después del arranque, no en medio de él.
  setTimeout(() => void guardedServiceSweep(), 60_000).unref?.();
}
