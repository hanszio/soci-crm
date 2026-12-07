import type { lead as leadTable, ServiceReminderRecord } from "@/lib/db/schema";
import type { StageKind } from "@/lib/types";

/**
 * 025 — Reglas de tiempo del servicio vendido. Piezas puras (sin base de datos
 * ni reloj implícito): el barrido (`server/jobs/service-sweep.ts`) las usa y
 * los tests las fijan.
 *
 * Las fechas del servicio son días sin hora (`YYYY-MM-DD`). «Hoy» se calcula
 * en la zona horaria de la marca del lead: un viaje que empieza el 5 empieza el
 * 5 en Cusco aunque el servidor ya esté en el 6 (UTC).
 */

export const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** ¿Es un día válido del calendario (`2026-02-30` no lo es)? */
export function isIsoDay(value: string): boolean {
  if (!ISO_DAY.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** El día de `now` en `timezone`, como `YYYY-MM-DD`. Zona inválida ⇒ UTC. */
export function todayIn(timezone: string, now: Date = new Date()): string {
  try {
    // `en-CA` formatea como YYYY-MM-DD.
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

/** Días de `from` a `to` (positivo si `to` es posterior). */
export function daysBetween(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000);
}

/** `YYYY-MM-DD` más `days` días. */
export function addDays(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Umbrales de los avisos internos, en días antes del inicio. */
export const INTERNAL_REMINDER_DAYS = [7, 3, 1] as const;
export type InternalReminderKind = "interno_7d" | "interno_3d" | "interno_1d";

/**
 * El aviso interno que toca hoy, o null. Con faltan 5 días toca el de 7; con
 * 2, el de 3; con 1, el de 1. Si el lead recibió fecha tarde (faltan 2 días),
 * solo sale el aviso vigente: los anteriores ya no dicen nada útil.
 */
export function internalReminderDue(daysLeft: number): InternalReminderKind | null {
  if (daysLeft < 1) return null;
  const threshold = [...INTERNAL_REMINDER_DAYS].reverse().find((d) => daysLeft <= d);
  return threshold ? (`interno_${threshold}d` as InternalReminderKind) : null;
}

/** El recordatorio al cliente sale el día anterior al inicio. */
export function customerReminderDue(daysLeft: number): boolean {
  return daysLeft === 1;
}

export function hasReminder(
  sent: readonly ServiceReminderRecord[] | null | undefined,
  kind: ServiceReminderRecord["kind"]
): boolean {
  return (sent ?? []).some((r) => r.kind === kind);
}

/**
 * Qué hace el barrido con un lead hoy. Pura: recibe la etapa actual, las
 * fechas, el candado y el día local de su marca.
 */
export type SweepDecision = {
  move: "operation" | "closed" | null;
  /** El servicio además ya terminó: tras pasar a `operation`, sigue a `closed`. */
  then?: "closed";
  /** Días que faltan para el inicio (negativo si ya empezó); null sin fecha. */
  daysLeft: number | null;
};

export function decideSweep(input: {
  kind: StageKind;
  start: string | null;
  end: string | null;
  locked: boolean;
  today: string;
}): SweepDecision {
  const daysLeft = input.start ? daysBetween(input.today, input.start) : null;
  // Una persona lo movió a mano hacia atrás: el barrido ya no lo toca.
  if (input.locked) return { move: null, daysLeft };
  const ended = input.end !== null && input.end < input.today;
  if (input.kind === "won" && input.start !== null && input.start <= input.today) {
    return ended ? { move: "operation", then: "closed", daysLeft } : { move: "operation", daysLeft };
  }
  if (input.kind === "operation" && ended) return { move: "closed", daysLeft };
  return { move: null, daysLeft };
}

/** Orden de las etapas de servicio: lo que no es posventa vale 0. */
function serviceRank(kind: StageKind | null | undefined): number {
  if (kind === "operation") return 1;
  if (kind === "closed") return 2;
  return 0;
}

/**
 * ¿Una persona movió la tarjeta hacia atrás en el servicio (de «Finalizado» a
 * «En curso», o de cualquiera de las dos a una etapa de venta)? Entonces el
 * barrido no debe devolverla.
 */
export function isBackwardServiceMove(
  from: StageKind | null | undefined,
  to: StageKind
): boolean {
  return serviceRank(from) > serviceRank(to);
}

/** Datos del servicio tal como los ven la API del lead y la cola de operaciones. */
export function serviceDto(lead: typeof leadTable.$inferSelect) {
  return {
    startDate: lead.serviceStartDate,
    endDate: lead.serviceEndDate,
    details: lead.serviceDetails ?? null,
    remindersSent: lead.serviceRemindersSent ?? [],
    stageLocked: lead.serviceStageLocked,
  };
}
