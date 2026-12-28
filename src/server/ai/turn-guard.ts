// 020 — Guard del turno: piezas puras que conectan la revisión determinista de
// la respuesta redactada (FR-1..FR-5) y la comprobación de «turno fresco»
// (FR-16, FR-17) con `runAgentTurn`. Sin base de datos ni red: lo que necesita
// efectos (nueva redacción, registro) llega inyectado.

import type { AgentActionType } from "@/server/ai/actions";
import {
  checkOutbound,
  correctiveNote,
  promisesFollowUp,
  type OutboundContext,
  type OutboundRule,
} from "@/server/ai/output-guard";

import type { Ficha } from "@/server/guard/schedule";

export type GuardMode = "off" | "shadow" | "on";

/**
 * Los recordatorios de cita aún no existen: ninguna promesa de recordatorio
 * está respaldada. Se conectará a la capacidad del conector de agenda cuando
 * alguno envíe recordatorios de verdad.
 */
export const AGENDA_REMINDERS = false;

/** Anfitriones de reunión que puede entregar la agenda (Zoom, Google Meet). */
const MEETING_HOSTS = ["zoom.us", "meet.google.com"];

// ---------------------------------------------------------------------------
// Texto redactado por el modelo
// ---------------------------------------------------------------------------

/** El texto redactado de una acción, o null si no trae. */
export function authoredText(action: AgentActionType): string | null {
  switch (action.action) {
    case "reply":
      return action.text;
    case "update_lead":
    case "move_stage":
      return action.reply ?? null;
    case "handoff":
      return action.farewell ?? null;
    default:
      // Las acciones de agenda y de archivo arman su texto en el motor o el
      // banco; `none` no dice nada.
      return null;
  }
}

/** La misma acción con el texto sustituido. */
export function withAuthoredText(action: AgentActionType, text: string): AgentActionType {
  switch (action.action) {
    case "reply":
      return { ...action, text };
    case "update_lead":
    case "move_stage":
      return action.reply === undefined ? action : { ...action, reply: text };
    case "handoff":
      return action.farewell === undefined ? action : { ...action, farewell: text };
    default:
      return action;
  }
}

// ---------------------------------------------------------------------------
// Contexto de la revisión
// ---------------------------------------------------------------------------

const TLD =
  "com|net|org|pe|mx|co|es|io|app|ar|cl|ec|bo|uy|py|ve|ee|gl|be|gg|sh|info|biz|me|ly|link|dev|ai|shop|store|online|site|xyz|lat|gob|edu|gov|tv|cc|us|br|pa|cr|gt|hn|ni|sv|do|pr|cu|tk";
const LABEL = String.raw`[a-z0-9](?:[a-z0-9-]*[a-z0-9])?`;
// Con esquema o `www.` vale cualquier dominio; sin ellos, solo con un TLD conocido
// (así «p.ej.» o «S/.» no pasan por anfitriones).
const URL_RE = new RegExp(
  String.raw`\b(?:https?:\/\/|www\.)((?:${LABEL}\.)+[a-z]{2,})|(?<![a-z0-9@._-])((?:${LABEL}\.)+(?:${TLD}))(?![a-z0-9-])`,
  "gi",
);

/** Anfitriones de las URL que aparecen en un texto. */
export function hostsIn(text: string): string[] {
  const hosts: string[] = [];
  for (const m of text.matchAll(URL_RE)) {
    const host = (m[1] ?? m[2] ?? "").toLowerCase().replace(/^www\./, "");
    if (host && !hosts.includes(host)) hosts.push(host);
  }
  return hosts;
}

export function buildOutboundContext(input: {
  /** La misma cadena de conocimiento que revisa Jev. */
  knowledge: string;
  /** Textos entrantes del historial. */
  customerTexts: string[];
  action: AgentActionType;
  agenda: boolean;
  reminders: boolean;
  /** El contacto ya tiene una cita activa: recordarla es cierto. */
  hasActiveBooking: boolean;
  allowedDomains: string[];
  maxChars: number;
  /** 030 — Agente en modo persona. */
  humanPersona?: boolean;
  /** 030 — La ficha del tour del que se habla (`focusFicha`). */
  focusFicha?: Ficha | null;
}): OutboundContext {
  const allowed = [...input.allowedDomains];
  for (const host of hostsIn(input.knowledge)) if (!allowed.includes(host)) allowed.push(host);
  return {
    knowledge: input.knowledge,
    customerTexts: input.customerTexts,
    executed: {
      booked: input.hasActiveBooking,
      // Las acciones que agendan o cancelan no pasan por esta revisión.
      cancelled: false,
      handoff: input.action.action === "handoff",
    },
    capabilities: { reminders: input.reminders },
    allowedDomains: allowed,
    meetingHosts: input.agenda ? [...MEETING_HOSTS] : [],
    maxChars: input.maxChars,
    humanPersona: input.humanPersona === true,
    focusFicha: input.focusFicha ?? null,
  };
}

// ---------------------------------------------------------------------------
// 030 — Modo persona
// ---------------------------------------------------------------------------

/**
 * En modo persona no hay «un asesor» que siga después: quien promete preparar
 * la cotización o enviar el formulario es la misma persona, desde el sistema.
 * Una respuesta que deja algo así pendiente se convierte en traspaso, con la
 * misma frase como despedida, para que la persona lo vea y no quede colgado.
 */
export function personaFollowUp(action: AgentActionType): AgentActionType {
  if (action.action !== "reply" || !promisesFollowUp(action.text)) return action;
  return {
    action: "handoff",
    reason: "dejó algo pendiente para seguir",
    farewell: action.text,
    ...(action.traveller !== undefined ? { traveller: action.traveller } : {}),
  };
}

// ---------------------------------------------------------------------------
// Revisar → redactar de nuevo → frase segura
// ---------------------------------------------------------------------------

export type ReviewEvent = {
  rule: OutboundRule;
  applied: boolean;
  detail?: Record<string, boolean>;
};

export type ReviewDeps = {
  mode: GuardMode;
  /** El contexto depende de la acción (un traspaso real respalda «le paso con un asesor»). */
  contextFor: (action: AgentActionType) => OutboundContext;
  /** Una nueva redacción con la nota correctiva. `null` si el proveedor falló. */
  redraft: (note: string) => Promise<AgentActionType | null>;
  /** Registro de mejor esfuerzo: solo la regla y banderas, nunca el texto. */
  log: (event: ReviewEvent) => Promise<void>;
  /** La frase `respuesta_segura` del banco. */
  safeText: () => string;
};

export type ReviewOutcome = {
  action: AgentActionType;
  /** Salió la frase segura: la respuesta del modelo se descartó. */
  fallback: boolean;
};

/**
 * Revisa el texto que redactó el modelo. En `off` no evalúa; en `shadow`
 * registra y deja pasar el original; en `on` aplica: como mucho UNA nueva
 * redacción y, si vuelve a fallar, la frase segura.
 */
export async function reviewAuthoredAction(
  action: AgentActionType,
  deps: ReviewDeps,
): Promise<ReviewOutcome> {
  const keep: ReviewOutcome = { action, fallback: false };
  if (deps.mode !== "shadow" && deps.mode !== "on") return keep;
  const text = authoredText(action);
  if (text === null) return keep;

  const first = checkOutbound(text, deps.contextFor(action));
  if (first.ok) {
    return deps.mode === "on" ? { action: withAuthoredText(action, first.text), fallback: false } : keep;
  }
  if (deps.mode === "shadow") {
    await deps.log({ rule: first.rule, applied: false });
    return keep;
  }

  await deps.log({ rule: first.rule, applied: true, detail: { retry: true } });
  let rule = first.rule;
  // Un fallo del proveedor en la nueva redacción cuenta como segundo fallo.
  const second = await deps.redraft(correctiveNote(first.rule)).catch(() => null);
  if (second) {
    const secondText = authoredText(second);
    if (secondText === null) return { action: second, fallback: false };
    const again = checkOutbound(secondText, deps.contextFor(second));
    if (again.ok) return { action: withAuthoredText(second, again.text), fallback: false };
    rule = again.rule;
  }
  await deps.log({ rule, applied: true, detail: { fallback: true } });
  return { action: { action: "reply", text: deps.safeText() }, fallback: true };
}

// ---------------------------------------------------------------------------
// Turno fresco
// ---------------------------------------------------------------------------

export const MAX_STALE_DISCARDS = 2;

/** Descartar lo redactado porque entró un mensaje nuevo mientras el modelo redactaba. */
export function shouldDiscardStale(input: {
  hasNewerInbound: boolean;
  discards: number;
  isTest: boolean;
}): boolean {
  if (input.isTest) return false;
  return input.hasNewerInbound && input.discards < MAX_STALE_DISCARDS;
}

// ---------------------------------------------------------------------------
// 025 — Modo operaciones
// ---------------------------------------------------------------------------

/**
 * Con el servicio en curso el agente no vende ni agenda ni mueve el trato:
 * enviar un archivo del catálogo u ofrecer/reservar horarios pasa a una
 * persona; mover de etapa se reduce a su respuesta (si trae). Lo demás pasa
 * tal cual. Pura: el turno la aplica a la acción final.
 */
export function restrictToOperations(action: AgentActionType): AgentActionType {
  switch (action.action) {
    case "send_product":
    case "offer_slots":
    case "book_slot":
      return { action: "handoff", reason: "operaciones: pedido fuera de la logística del servicio" };
    case "move_stage":
      return action.reply ? { action: "reply", text: action.reply } : { action: "none" };
    default:
      return action;
  }
}
