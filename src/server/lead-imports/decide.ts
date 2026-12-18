import { createHash } from "node:crypto";
import type { LeadSendStatus, LeadTemplateVar } from "@/lib/db/schema";
import type { Lang } from "@/lib/languages";

/**
 * 027 — Reglas puras de la importación de leads: qué recibe cada fila, la
 * llave idempotente, la ventana horaria, el tope diario, la variante de
 * plantilla y sus variables. Sin base: se prueban solas.
 */

/** Motivos que se guardan en `wa_reason` / `email_reason` (y la UI traduce). */
export const LEAD_REASONS = [
  "baja",
  "baja_correo",
  "ya_escribio",
  "sin_telefono",
  "sin_plantilla",
  "sin_nombre",
  "sin_email",
  "correo_apagado",
  "sin_smtp",
  "sin_contacto",
] as const;
export type LeadReason = (typeof LEAD_REASONS)[number];

export type ChannelDecision = { status: LeadSendStatus; reason: LeadReason | null };

export type RowAction =
  /** Se importa (contacto, lead, fila). */
  | "importar"
  /** Ya vino antes en este mismo archivo. */
  | "repetida"
  /** Ya se importó antes (misma llave en la empresa): no se toca ni se reenvía. */
  | "ya_importada"
  /** Sin teléfono utilizable ni email. */
  | "invalida";

export type RowDecisionInput = {
  invalid: boolean;
  duplicateInFile: boolean;
  alreadyImported: boolean;
  hasPhone: boolean;
  hasEmail: boolean;
  /** Baja de WhatsApp (`contact.opted_out_at`): no se le escribe por ningún lado. */
  optedOut: boolean;
  /** Baja de correo: solo el correo. */
  emailOptedOut: boolean;
  /** Tiene mensaje entrante en la marca: seguimiento, sin plantilla. */
  alreadyWrote: boolean;
  /** Se eligió plantilla de WhatsApp en la importación. */
  templateChosen: boolean;
  /** Correo: `ok` = sale; si no, por qué no aplica. */
  email: "ok" | "correo_apagado" | "sin_smtp";
};

export type RowDecision = { action: RowAction; wa: ChannelDecision; email: ChannelDecision };

const NA: ChannelDecision = { status: "no_aplica", reason: null };

/** Tabla del punto 2 del spec. */
export function decideRow(i: RowDecisionInput): RowDecision {
  if (i.invalid) return { action: "invalida", wa: NA, email: NA };
  if (i.duplicateInFile) return { action: "repetida", wa: NA, email: NA };
  if (i.alreadyImported) return { action: "ya_importada", wa: NA, email: NA };

  let wa: ChannelDecision;
  if (i.optedOut) wa = { status: "saltado", reason: "baja" };
  else if (!i.hasPhone) wa = { status: "no_aplica", reason: "sin_telefono" };
  else if (i.alreadyWrote) wa = { status: "saltado", reason: "ya_escribio" };
  else if (!i.templateChosen) wa = { status: "no_aplica", reason: "sin_plantilla" };
  else wa = { status: "pendiente", reason: null };

  let email: ChannelDecision;
  if (i.optedOut) email = { status: "saltado", reason: "baja" };
  else if (!i.hasEmail) email = { status: "no_aplica", reason: "sin_email" };
  else if (i.emailOptedOut) email = { status: "saltado", reason: "baja_correo" };
  else if (i.email !== "ok") email = { status: "no_aplica", reason: i.email };
  else email = { status: "pendiente", reason: null };

  return { action: "importar", wa, email };
}

/**
 * Llave idempotente de la fila: el id del lead de Meta; sin él, un hash de
 * teléfono, email, formulario y fecha (con prefijo para no chocar con un id).
 */
export function rowKeyOf(r: {
  metaLeadId: string | null;
  phone: string | null;
  email: string | null;
  formId: string | null;
  createdTime: string | null;
}): string {
  if (r.metaLeadId) return r.metaLeadId;
  const raw = [r.phone ?? "", r.email ?? "", r.formId ?? "", r.createdTime ?? ""].join("|");
  return `h:${createHash("sha1").update(raw).digest("hex")}`;
}

/* ---------------- Ventana horaria y tope ---------------- */

export const SEND_WINDOW = { startHour: 9, endHour: 20 } as const;
export const DAILY_CAP = 200;
export const PAUSE_MIN_MS = 20_000;
export const PAUSE_MAX_MS = 60_000;

/** Fecha y hora locales en una zona (sin dependencias). */
function localParts(now: Date, timezone: string): { y: number; m: number; d: number; h: number; min: number; s: number } {
  let fmt: Intl.DateTimeFormat;
  try {
    fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: "UTC",
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  }
  const parts = Object.fromEntries(fmt.formatToParts(now).map((p) => [p.type, p.value]));
  return {
    y: Number(parts.year),
    m: Number(parts.month),
    d: Number(parts.day),
    h: Number(parts.hour) % 24,
    min: Number(parts.minute),
    s: Number(parts.second),
  };
}

/** ¿Es hora de enviar en la zona de la marca? `[startHour, endHour)`. */
export function withinSendWindow(
  now: Date,
  timezone: string,
  window: { startHour: number; endHour: number } = SEND_WINDOW
): boolean {
  const { h } = localParts(now, timezone);
  return h >= window.startHour && h < window.endHour;
}

/** Medianoche local de hoy, como instante UTC: desde ahí cuenta el tope diario. */
export function startOfLocalDay(now: Date, timezone: string): Date {
  const p = localParts(now, timezone);
  const localAsUtc = Date.UTC(p.y, p.m - 1, p.d, p.h, p.min, p.s);
  const offset = localAsUtc - Math.floor(now.getTime() / 1000) * 1000;
  return new Date(Date.UTC(p.y, p.m - 1, p.d) - offset);
}

export function randomPauseMs(min = PAUSE_MIN_MS, max = PAUSE_MAX_MS): number {
  return Math.round(min + Math.random() * (max - min));
}

/** Reintentos del correo: 5 min, 30 min, 2 h; después queda en `fallo`. */
export const EMAIL_MAX_ATTEMPTS = 3;
const EMAIL_BACKOFF_MS = [5 * 60_000, 30 * 60_000, 2 * 60 * 60_000];

/** Próximo intento tras `attempts` fallidos, o null si ya no se reintenta. */
export function nextEmailAttempt(now: Date, attempts: number, retryable: boolean): Date | null {
  if (!retryable || attempts >= EMAIL_MAX_ATTEMPTS) return null;
  const wait = EMAIL_BACKOFF_MS[Math.max(0, attempts - 1)] ?? EMAIL_BACKOFF_MS[EMAIL_BACKOFF_MS.length - 1]!;
  return new Date(now.getTime() + wait);
}

/* ---------------- Plantilla de WhatsApp ---------------- */

export type TemplateOption = { id: string; name: string; language: string; status: string; body: string };

/**
 * Variante APROBADA de la plantilla en el idioma del lead (`pt`, `pt_BR`…);
 * si no hay, la del primer idioma de la marca; si tampoco, la primera
 * aprobada con ese nombre. Null si no hay ninguna aprobada.
 */
export function pickTemplateVariant(
  templates: TemplateOption[],
  name: string,
  lang: Lang,
  brandLanguage: Lang
): TemplateOption | null {
  const approved = templates.filter((t) => t.name === name && t.status === "approved");
  const byLang = (l: string) => approved.find((t) => t.language.toLowerCase().split(/[_-]/)[0] === l);
  return byLang(lang) ?? byLang(brandLanguage) ?? approved[0] ?? null;
}

/** Variables por defecto (textos.md): `{{1}}` nombre, `{{2}}` agente, `{{3}}` agencia, `{{4}}` viaje. */
export const DEFAULT_TEMPLATE_VARS: LeadTemplateVar[] = [
  { source: "firstName" },
  { source: "agentName" },
  { source: "brandName" },
  { source: "trip" },
];

export type TemplateVarContext = {
  firstName: string | null;
  agentName: string;
  brandName: string;
  trip: string;
};

/**
 * Valores de `{{1}}..{{n}}`. Sin configuración, los de fábrica; lo que sobre,
 * el nombre de la marca. Null si la plantilla pide el nombre y el lead no lo
 * tiene (no se manda "Olá, !").
 */
export function buildTemplateValues(
  vars: LeadTemplateVar[] | null | undefined,
  count: number,
  ctx: TemplateVarContext
): string[] | null {
  const config = vars && vars.length > 0 ? vars : DEFAULT_TEMPLATE_VARS;
  const values: string[] = [];
  for (let i = 0; i < count; i++) {
    const v = config[i] ?? { source: "brandName" as const };
    let value: string;
    switch (v.source) {
      case "firstName":
        if (!ctx.firstName?.trim()) return null;
        value = ctx.firstName.trim();
        break;
      case "agentName":
        value = ctx.agentName;
        break;
      case "brandName":
        value = ctx.brandName;
        break;
      case "trip":
        value = ctx.trip;
        break;
      case "literal":
        value = v.value;
        break;
    }
    values.push(value.trim() || ctx.brandName);
  }
  return values;
}
