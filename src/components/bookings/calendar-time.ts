/**
 * Utilidades de fecha para las vistas de calendario de Citas.
 *
 * Todo se calcula en la zona horaria de la agenda (no la del navegador): un
 * operador en Madrid que mira la agenda de Cusco ve las horas de Cusco. Las
 * fechas "de calendario" viajan como ISO `YYYY-MM-DD`, sin hora, para que
 * sumar días nunca cruce un cambio de horario.
 */

export type CalendarView = "lista" | "dia" | "semana" | "mes";

export const CALENDAR_VIEWS: CalendarView[] = ["lista", "dia", "semana", "mes"];

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDate(value: string | null | undefined): value is string {
  if (!value || !ISO_DATE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

function partsOf(date: Date, tz: string): Record<string, string> {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const out: Record<string, string> = {};
  for (const p of parts) out[p.type] = p.value;
  return out;
}

/** Día de calendario (`YYYY-MM-DD`) de un instante, en la zona dada. */
export function dayIsoInTz(instant: Date | string, tz: string): string {
  const p = partsOf(new Date(instant), tz);
  return `${p.year}-${p.month}-${p.day}`;
}

/** Minutos desde la medianoche local de un instante, en la zona dada. */
export function minutesOfDayInTz(instant: Date | string, tz: string): number {
  const p = partsOf(new Date(instant), tz);
  return Number(p.hour) * 60 + Number(p.minute);
}

/** Desfase de la zona respecto a UTC (minutos) en ese instante. */
function offsetMinutes(date: Date, tz: string): number {
  const p = partsOf(date, tz);
  const asUtc = Date.UTC(
    Number(p.year),
    Number(p.month) - 1,
    Number(p.day),
    Number(p.hour),
    Number(p.minute),
    Number(p.second)
  );
  return Math.round((asUtc - date.getTime()) / 60000);
}

/**
 * Instante UTC de una hora "de pared" en la zona dada: `2026-12-18` + 600 min
 * en America/Lima → `2026-12-18T15:00:00.000Z`. Dos pasadas para cubrir los
 * días con cambio de horario.
 */
export function wallTimeToUtc(dayIso: string, minutes: number, tz: string): string {
  const [y, m, d] = dayIso.split("-").map(Number) as [number, number, number];
  const naive = Date.UTC(y, m - 1, d, 0, minutes);
  let guess = naive - offsetMinutes(new Date(naive), tz) * 60000;
  guess = naive - offsetMinutes(new Date(guess), tz) * 60000;
  return new Date(guess).toISOString();
}

export function addDays(dayIso: string, days: number): string {
  const d = new Date(`${dayIso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function addMonths(dayIso: string, months: number): string {
  const d = new Date(`${dayIso}T00:00:00Z`);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  // 31 ene + 1 mes = 28/29 feb, no 3 mar.
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d.toISOString().slice(0, 10);
}

/** 0 = lunes … 6 = domingo (la semana empieza el lunes, como en Perú/MX/ES). */
export function weekdayIndex(dayIso: string): number {
  return (new Date(`${dayIso}T00:00:00Z`).getUTCDay() + 6) % 7;
}

export function startOfWeek(dayIso: string): string {
  return addDays(dayIso, -weekdayIndex(dayIso));
}

export function startOfMonth(dayIso: string): string {
  return `${dayIso.slice(0, 7)}-01`;
}

/** Los días que muestra la cuadrícula del mes: semanas completas lun–dom. */
export function monthGrid(dayIso: string): string[] {
  const first = startOfMonth(dayIso);
  const start = startOfWeek(first);
  const next = addMonths(first, 1);
  const days: string[] = [];
  for (let d = start; days.length < 42; d = addDays(d, 1)) {
    if (d >= next && weekdayIndex(d) === 0) break;
    days.push(d);
  }
  return days;
}

/** Los días visibles de una vista (la lista no tiene rango). */
export function visibleDays(view: CalendarView, dayIso: string): string[] {
  if (view === "dia") return [dayIso];
  if (view === "semana") {
    const start = startOfWeek(dayIso);
    return Array.from({ length: 7 }, (_, i) => addDays(start, i));
  }
  if (view === "mes") return monthGrid(dayIso);
  return [];
}

/** Moverse un período hacia delante (+1) o atrás (-1) según la vista. */
export function shiftPeriod(view: CalendarView, dayIso: string, dir: 1 | -1): string {
  if (view === "mes") return addMonths(dayIso, dir);
  if (view === "semana") return addDays(dayIso, 7 * dir);
  return addDays(dayIso, dir);
}

const MONTHS = [
  "enero", "febrero", "marzo", "abril", "mayo", "junio",
  "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre",
];
const MONTHS_SHORT = MONTHS.map((m) => m.slice(0, 3));
export const WEEKDAYS_SHORT = ["lun", "mar", "mié", "jue", "vie", "sáb", "dom"];
const WEEKDAYS = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"];

function ymd(dayIso: string): [number, number, number] {
  return dayIso.split("-").map(Number) as [number, number, number];
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** "Diciembre 2026" · "14 – 20 dic 2026" · "Viernes 18 de diciembre". */
export function periodTitle(view: CalendarView, dayIso: string): string {
  const [y, m, d] = ymd(dayIso);
  if (view === "mes") return `${capitalize(MONTHS[m - 1]!)} ${y}`;
  if (view === "semana") {
    const start = startOfWeek(dayIso);
    const end = addDays(start, 6);
    const [, sm, sd] = ymd(start);
    const [ey, em, ed] = ymd(end);
    return sm === em
      ? `${sd} – ${ed} ${MONTHS_SHORT[em - 1]} ${ey}`
      : `${sd} ${MONTHS_SHORT[sm - 1]} – ${ed} ${MONTHS_SHORT[em - 1]} ${ey}`;
  }
  return `${capitalize(WEEKDAYS[weekdayIndex(dayIso)]!)} ${d} de ${MONTHS[m - 1]} ${y}`;
}

export function dayNumber(dayIso: string): number {
  return ymd(dayIso)[2];
}

export function formatMinutes(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export type WeeklyHours = Partial<
  Record<"mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun", { start: string; end: string }[]>
>;

const WEEK_KEYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

/** Franjas de atención de un día, en minutos locales. */
export function openRanges(hours: WeeklyHours, dayIso: string): [number, number][] {
  const key = WEEK_KEYS[weekdayIndex(dayIso)]!;
  return (hours[key] ?? []).map((r) => [toMinutes(r.start), toMinutes(r.end)]);
}

/**
 * Rango de horas a dibujar en Día/Semana: el horario de atención con una hora
 * de margen, ampliado si hay citas fuera de él. Por defecto 08:00–20:00.
 */
export function hourWindow(
  hours: WeeklyHours,
  days: string[],
  eventMinutes: [number, number][]
): [number, number] {
  let lo = Infinity;
  let hi = -Infinity;
  for (const d of days) {
    for (const [s, e] of openRanges(hours, d)) {
      lo = Math.min(lo, s);
      hi = Math.max(hi, e);
    }
  }
  for (const [s, e] of eventMinutes) {
    lo = Math.min(lo, s);
    hi = Math.max(hi, e);
  }
  if (!Number.isFinite(lo)) {
    lo = 8 * 60;
    hi = 20 * 60;
  }
  const start = Math.max(0, Math.floor(lo / 60) * 60 - 60);
  const end = Math.min(24 * 60, Math.ceil(hi / 60) * 60 + 60);
  return [start, end];
}
