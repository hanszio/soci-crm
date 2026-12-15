/**
 * Aviso de espera: si el turno tarda, el cliente recibe un «un momento» corto
 * en vez de minutos de silencio con «escribiendo…».
 *
 * Reglas:
 * - Se arma justo antes de pedirle la respuesta al modelo y se desarma en
 *   cuanto sale cualquier mensaje del turno (o el turno termina).
 * - Sale como máximo UNA vez por turno y, además, no más de una vez cada
 *   `HOLD_COOLDOWN_MS` por conversación: en cada mensaje sería ruido.
 * - Nunca en el Laboratorio (`is_test`): ensuciaría las transcripciones que
 *   juzga el juez.
 *
 * In-process como el resto del trabajo de fondo: el estado vive en memoria.
 */

/** A partir de cuánto se avisa. */
export const HOLD_AFTER_MS = 12_000;
/** Cada cuánto, como mucho, por conversación. */
export const HOLD_COOLDOWN_MS = 10 * 60_000;

type Armed = { timer: ReturnType<typeof setTimeout> };

type HoldState = { armed: Map<string, Armed>; lastSent: Map<string, number> };
const g = globalThis as unknown as { __agentHold?: HoldState };

function state(): HoldState {
  g.__agentHold ??= { armed: new Map(), lastSent: new Map() };
  return g.__agentHold;
}

/**
 * Programa el aviso. `send` manda el texto; si falla, el turno sigue igual.
 * Devuelve false si no se armó (cooldown o ya armado).
 */
export function armHold(input: {
  conversationId: string;
  send: () => Promise<void>;
  afterMs?: number;
  now?: () => number;
}): boolean {
  const s = state();
  const now = input.now ?? Date.now;
  if (s.armed.has(input.conversationId)) return false;
  const last = s.lastSent.get(input.conversationId);
  if (last !== undefined && now() - last < HOLD_COOLDOWN_MS) return false;

  const timer = setTimeout(() => {
    // Si se desarmó justo antes de disparar, no sale nada.
    if (s.armed.get(input.conversationId)?.timer !== timer) return;
    s.armed.delete(input.conversationId);
    s.lastSent.set(input.conversationId, now());
    void input.send().catch((err) => {
      console.warn(`[agente] no pude mandar el aviso de espera: ${err instanceof Error ? err.name : "error"}`);
    });
  }, input.afterMs ?? HOLD_AFTER_MS);
  timer.unref?.();
  s.armed.set(input.conversationId, { timer });
  return true;
}

/** Cancela el aviso pendiente (ya salió la respuesta o el turno terminó). */
export function disarmHold(conversationId: string): void {
  const s = state();
  const armed = s.armed.get(conversationId);
  if (!armed) return;
  clearTimeout(armed.timer);
  s.armed.delete(conversationId);
}

/** Solo para tests. */
export function resetHolds(): void {
  const s = state();
  for (const a of s.armed.values()) clearTimeout(a.timer);
  s.armed.clear();
  s.lastSent.clear();
}
