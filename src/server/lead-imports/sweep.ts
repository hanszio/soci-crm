import { and, asc, eq, gte, inArray, isNotNull, lte, notInArray, or, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { isLang } from "@/lib/languages";
import { tripPhrase } from "@/lib/lead-csv";
import { TAG_SEGUIMIENTO } from "@/lib/tags";
import { emailEnabled, EmailSendError, sendLeadWelcomeEmail } from "@/server/email";
import { addTags } from "@/server/lead-imports/commit";
import {
  DAILY_CAP,
  nextEmailAttempt,
  randomPauseMs,
  SEND_WINDOW,
  startOfLocalDay,
  withinSendWindow,
  type LeadReason,
} from "@/server/lead-imports/decide";
import { loadBrandContext, type BrandContext } from "@/server/lead-imports/preview";
import {
  contactWroteToBrand,
  describeSendError,
  LeadSkip,
  sendLeadWhatsApp,
  type LeadWhatsAppInput,
} from "@/server/lead-imports/send";

/**
 * 027 — Barrido de envío de las importaciones (B3, C4). Corre cada 20 s en
 * el proceso (arrancado en `instrumentation-node.ts`) y a demanda desde
 * `POST /api/dev/lead-import-sweep` en el entorno de pruebas.
 *
 * Por marca y pasada: solo dentro de su horario (09:00–20:00 en su zona),
 * respetando la pausa aleatoria (20–60 s) desde el último envío y el tope
 * diario de plantillas (200). Revisa la baja y "ya escribió" JUSTO antes de
 * enviar. Cada envío se reclama antes de salir (al menos una vez → como mucho
 * una vez): un reinicio a mitad nunca duplica una plantilla de marketing.
 * Un fallo del correo no frena el WhatsApp ni al revés.
 *
 * Reloj, pausa, ventana, tope y los dos envíos son inyectables: los tests no
 * esperan ni tocan Meta.
 */

export type LeadSweepDeps = {
  now: () => Date;
  pauseMs: () => number;
  /** null = sin ventana horaria (pruebas). */
  window: { startHour: number; endHour: number } | null;
  dailyCap: number;
  /** Marca → instante (ms) desde el que puede volver a enviar. */
  nextAllowed: Map<string, number>;
  emailOn: () => boolean;
  sendWhatsApp: (input: LeadWhatsAppInput) => Promise<{ messageId: string }>;
  sendEmail: typeof sendLeadWelcomeEmail;
  /** Filas que se revisan por marca y pasada si ninguna llega a enviarse (saltos). */
  maxRowsPerBrand: number;
};

const g = globalThis as unknown as {
  __leadImportSweep?: { timer: ReturnType<typeof setInterval> | null; running: boolean };
  __leadImportNextAllowed?: Map<string, number>;
};

function sharedNextAllowed(): Map<string, number> {
  if (!g.__leadImportNextAllowed) g.__leadImportNextAllowed = new Map();
  return g.__leadImportNextAllowed;
}

export function defaultSweepDeps(): LeadSweepDeps {
  return {
    now: () => new Date(),
    pauseMs: () => randomPauseMs(),
    window: SEND_WINDOW,
    dailyCap: DAILY_CAP,
    nextAllowed: sharedNextAllowed(),
    emailOn: emailEnabled,
    sendWhatsApp: sendLeadWhatsApp,
    sendEmail: sendLeadWelcomeEmail,
    maxRowsPerBrand: 25,
  };
}

export type SweepRowOutcome = {
  rowId: string;
  importId: string;
  brandId: string;
  wa?: { status: string; reason: string | null };
  email?: { status: string; reason: string | null };
};

export type LeadSweepResult = {
  rows: SweepRowOutcome[];
  brands: { brandId: string; skipped?: "fuera_de_horario" | "pausa" }[];
  finished: string[];
};

export async function runLeadImportSweep(
  opts: { organizationId?: string; deps?: Partial<LeadSweepDeps> } = {}
): Promise<LeadSweepResult> {
  const deps: LeadSweepDeps = { ...defaultSweepDeps(), ...opts.deps };
  const db = getDb();
  const result: LeadSweepResult = { rows: [], brands: [], finished: [] };

  const active = await db
    .selectDistinct({ organizationId: schema.leadImport.organizationId, brandId: schema.leadImport.brandId })
    .from(schema.leadImport)
    .where(
      and(
        eq(schema.leadImport.status, "activo"),
        opts.organizationId ? eq(schema.leadImport.organizationId, opts.organizationId) : undefined
      )
    );

  const orgs = new Set<string>();
  for (const { organizationId, brandId } of active) {
    orgs.add(organizationId);
    try {
      await sweepBrand(organizationId, brandId, deps, result);
    } catch (err) {
      // Una marca con un dato raro no frena a las demás.
      console.error(`[leads] el barrido de la marca ${brandId} falló: ${err}`);
    }
  }
  for (const organizationId of orgs) {
    result.finished.push(...(await closeFinishedImports(organizationId)));
  }
  return result;
}

async function sweepBrand(
  organizationId: string,
  brandId: string,
  deps: LeadSweepDeps,
  result: LeadSweepResult
): Promise<void> {
  const now = deps.now();
  const ctx = await loadBrandContext(organizationId, brandId);
  if (deps.window && !withinSendWindow(now, ctx.brand.timezone, deps.window)) {
    result.brands.push({ brandId, skipped: "fuera_de_horario" });
    return;
  }
  const allowedAt = deps.nextAllowed.get(brandId);
  if (allowedAt !== undefined && allowedAt > now.getTime()) {
    result.brands.push({ brandId, skipped: "pausa" });
    return;
  }
  result.brands.push({ brandId });

  const capReached =
    (await sentToday(organizationId, brandId, startOfLocalDay(now, ctx.brand.timezone))) >= deps.dailyCap;
  const emailOn = deps.emailOn();
  const seen: string[] = [];

  for (let i = 0; i < deps.maxRowsPerBrand; i++) {
    const candidate = await nextCandidate(organizationId, brandId, now, capReached, emailOn, seen);
    if (!candidate) return;
    seen.push(candidate.row.id);
    const outcome = await processRow(candidate.row, candidate.imp, ctx, { capReached, emailOn, now }, deps);
    result.rows.push(outcome.summary);
    if (outcome.attempted) {
      deps.nextAllowed.set(brandId, now.getTime() + deps.pauseMs());
      return;
    }
  }
}

/** Plantillas de WhatsApp que ya salieron hoy (día local de la marca). */
async function sentToday(organizationId: string, brandId: string, since: Date): Promise<number> {
  const [row] = await getDb()
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.leadImportRow)
    .innerJoin(schema.leadImport, eq(schema.leadImport.id, schema.leadImportRow.importId))
    .where(
      scoped(
        schema.leadImportRow.organizationId,
        organizationId,
        eq(schema.leadImport.brandId, brandId),
        eq(schema.leadImportRow.waStatus, "enviado"),
        gte(schema.leadImportRow.sentAt, since)
      )
    );
  return row?.n ?? 0;
}

type RowRecord = typeof schema.leadImportRow.$inferSelect;
type ImportRecord = typeof schema.leadImport.$inferSelect;

async function nextCandidate(
  organizationId: string,
  brandId: string,
  now: Date,
  capReached: boolean,
  emailOn: boolean,
  exclude: string[]
): Promise<{ row: RowRecord; imp: ImportRecord } | null> {
  const r = schema.leadImportRow;
  const waDue = capReached ? undefined : eq(r.waStatus, "pendiente");
  const emailDue = emailOn
    ? and(
        eq(schema.leadImport.sendEmail, true),
        or(eq(r.emailStatus, "pendiente"), and(eq(r.emailStatus, "fallo"), isNotNull(r.nextAttemptAt), lte(r.nextAttemptAt, now)))
      )
    : undefined;
  if (!waDue && !emailDue) return null;
  const [hit] = await getDb()
    .select({ row: schema.leadImportRow, imp: schema.leadImport })
    .from(schema.leadImportRow)
    .innerJoin(schema.leadImport, eq(schema.leadImport.id, schema.leadImportRow.importId))
    .where(
      scoped(
        schema.leadImportRow.organizationId,
        organizationId,
        eq(schema.leadImport.brandId, brandId),
        eq(schema.leadImport.status, "activo"),
        or(waDue, emailDue),
        exclude.length ? notInArray(r.id, exclude) : undefined
      )
    )
    .orderBy(asc(r.createdAt), asc(r.id))
    .limit(1);
  return hit ?? null;
}

type RowPatch = Partial<typeof schema.leadImportRow.$inferInsert>;

async function patchRow(organizationId: string, rowId: string, patch: RowPatch): Promise<void> {
  await getDb()
    .update(schema.leadImportRow)
    .set({ ...patch, updatedAt: new Date() })
    .where(scoped(schema.leadImportRow.organizationId, organizationId, eq(schema.leadImportRow.id, rowId)));
}

async function processRow(
  row: RowRecord,
  imp: ImportRecord,
  ctx: BrandContext,
  state: { capReached: boolean; emailOn: boolean; now: Date },
  deps: LeadSweepDeps
): Promise<{ attempted: boolean; summary: SweepRowOutcome }> {
  const org = row.organizationId;
  const db = getDb();
  const summary: SweepRowOutcome = { rowId: row.id, importId: imp.id, brandId: imp.brandId };
  let attempted = false;

  const [contact] = row.contactId
    ? await db
        .select({
          id: schema.contact.id,
          optedOutAt: schema.contact.optedOutAt,
          emailOptedOutAt: schema.contact.emailOptedOutAt,
          email: schema.contact.email,
        })
        .from(schema.contact)
        .where(scoped(schema.contact.organizationId, org, eq(schema.contact.id, row.contactId)))
        .limit(1)
    : [];

  const waPending = row.waStatus === "pendiente" && !state.capReached;
  const emailDue =
    state.emailOn &&
    imp.sendEmail &&
    (row.emailStatus === "pendiente" ||
      (row.emailStatus === "fallo" && row.nextAttemptAt !== null && row.nextAttemptAt <= state.now));

  const skipWa = async (reason: LeadReason) => {
    await patchRow(org, row.id, { waStatus: "saltado", waReason: reason });
    summary.wa = { status: "saltado", reason };
  };
  const skipEmail = async (status: "saltado" | "no_aplica", reason: LeadReason) => {
    await patchRow(org, row.id, { emailStatus: status, emailReason: reason, nextAttemptAt: null });
    summary.email = { status, reason };
  };

  if (!contact) {
    if (waPending) await skipWa("sin_contacto");
    if (emailDue) await skipEmail("saltado", "sin_contacto");
    return { attempted, summary };
  }

  /* ---- WhatsApp ---- */
  if (waPending) {
    if (contact.optedOutAt) {
      await skipWa("baja");
    } else if (await contactWroteToBrand(org, contact.id, imp.brandId)) {
      // Escribió por su cuenta entre la importación y el envío: solo seguimiento.
      await skipWa("ya_escribio");
      await addTags(org, contact.id, [TAG_SEGUIMIENTO]);
    } else if (!imp.templateName) {
      await patchRow(org, row.id, { waStatus: "no_aplica", waReason: "sin_plantilla" });
      summary.wa = { status: "no_aplica", reason: "sin_plantilla" };
    } else {
      // Reclamo: se marca enviada ANTES de salir; si falla, vuelve a `fallo`.
      const claimed = await db
        .update(schema.leadImportRow)
        .set({ waStatus: "enviado", sentAt: state.now, updatedAt: new Date() })
        .where(
          scoped(
            schema.leadImportRow.organizationId,
            org,
            eq(schema.leadImportRow.id, row.id),
            eq(schema.leadImportRow.waStatus, "pendiente")
          )
        )
        .returning({ id: schema.leadImportRow.id });
      if (claimed[0]) {
        try {
          const res = await deps.sendWhatsApp({
            organizationId: org,
            brandId: imp.brandId,
            brandName: ctx.brand.name,
            agentName: ctx.agentName,
            brandLanguage: ctx.primaryLanguage,
            contactId: contact.id,
            templateName: imp.templateName,
            templateVars: imp.templateVars,
            data: row.data,
          });
          attempted = true;
          await patchRow(org, row.id, { waMessageId: res.messageId, waReason: null });
          summary.wa = { status: "enviado", reason: null };
        } catch (err) {
          if (err instanceof LeadSkip) {
            await patchRow(org, row.id, { waStatus: "saltado", waReason: err.reason, sentAt: null });
            summary.wa = { status: "saltado", reason: err.reason };
          } else {
            attempted = true;
            const reason = describeSendError(err);
            console.warn(`[leads] WhatsApp de la fila ${row.id} falló: ${reason}`);
            await patchRow(org, row.id, { waStatus: "fallo", waReason: reason, sentAt: null });
            summary.wa = { status: "fallo", reason };
          }
        }
      }
    }
  }

  /* ---- Correo (independiente del WhatsApp) ---- */
  if (emailDue) {
    const to = row.data.email ?? contact.email;
    if (contact.optedOutAt) {
      await skipEmail("saltado", "baja");
    } else if (contact.emailOptedOutAt) {
      await skipEmail("saltado", "baja_correo");
    } else if (!to) {
      await skipEmail("no_aplica", "sin_email");
    } else {
      const claimed = await db
        .update(schema.leadImportRow)
        .set({
          emailStatus: "enviado",
          attempts: sql`${schema.leadImportRow.attempts} + 1`,
          nextAttemptAt: null,
          updatedAt: new Date(),
        })
        .where(
          scoped(
            schema.leadImportRow.organizationId,
            org,
            eq(schema.leadImportRow.id, row.id),
            inArray(schema.leadImportRow.emailStatus, ["pendiente", "fallo"])
          )
        )
        .returning({ attempts: schema.leadImportRow.attempts });
      if (claimed[0]) {
        attempted = true;
        const lang = isLang(row.data.language) ? row.data.language : ctx.primaryLanguage;
        try {
          await deps.sendEmail({
            organizationId: org,
            brandId: imp.brandId,
            contactId: contact.id,
            to,
            lang,
            vars: {
              firstName: row.data.firstName,
              agentName: ctx.agentName,
              brandName: ctx.brand.name,
              trip: tripPhrase(row.data.days, lang),
              company: ctx.brand.address,
              platform: row.data.platform ?? null,
              formDate: row.data.createdTime ?? null,
              timezone: ctx.brand.timezone,
            },
          });
          await patchRow(org, row.id, { emailReason: null });
          summary.email = { status: "enviado", reason: null };
        } catch (err) {
          const e =
            err instanceof EmailSendError ? err : new EmailSendError("unknown", "Falló el envío del correo", true);
          const reason = e.code === "config" ? "sin_smtp" : e.message.slice(0, 300);
          const next = e.code === "config" ? null : nextEmailAttempt(state.now, claimed[0].attempts, e.retryable);
          console.warn(`[leads] correo de la fila ${row.id} falló (${e.code})`);
          await patchRow(org, row.id, { emailStatus: "fallo", emailReason: reason, nextAttemptAt: next });
          summary.email = { status: "fallo", reason };
        }
      }
    }
  }

  return { attempted, summary };
}

/** Importaciones activas sin nada pendiente (ni reintento de correo programado) → terminadas. */
async function closeFinishedImports(organizationId: string): Promise<string[]> {
  const rows = await getDb()
    .update(schema.leadImport)
    .set({ status: "terminado", updatedAt: new Date() })
    .where(
      scoped(
        schema.leadImport.organizationId,
        organizationId,
        eq(schema.leadImport.status, "activo"),
        sql`not exists (
          select 1 from lead_import_row r
          where r.import_id = ${schema.leadImport.id}
            and (r.wa_status = 'pendiente' or r.email_status = 'pendiente'
                 or (r.email_status = 'fallo' and r.next_attempt_at is not null))
        )`
      )
    )
    .returning({ id: schema.leadImport.id });
  return rows.map((r) => r.id);
}

/* ---------------- Tarea periódica ---------------- */

export const LEAD_SWEEP_EVERY_MS = 20_000;

/** Una pasada protegida contra solapes. Null si ya había una corriendo. */
export async function guardedLeadImportSweep(
  opts: { organizationId?: string; deps?: Partial<LeadSweepDeps> } = {}
): Promise<LeadSweepResult | null> {
  if (!g.__leadImportSweep) g.__leadImportSweep = { timer: null, running: false };
  const state = g.__leadImportSweep;
  if (state.running) return null;
  state.running = true;
  try {
    const r = await runLeadImportSweep(opts);
    const sent = r.rows.filter((x) => x.wa?.status === "enviado" || x.email?.status === "enviado").length;
    if (sent > 0) console.log(`[leads] barrido: ${sent} envío(s)`);
    return r;
  } catch (err) {
    console.error("[leads] barrido falló:", err);
    return null;
  } finally {
    state.running = false;
  }
}

export function startLeadImportSweep(): void {
  if (g.__leadImportSweep?.timer) return;
  const timer = setInterval(() => void guardedLeadImportSweep(), LEAD_SWEEP_EVERY_MS);
  timer.unref?.();
  g.__leadImportSweep = { timer, running: g.__leadImportSweep?.running ?? false };
}
