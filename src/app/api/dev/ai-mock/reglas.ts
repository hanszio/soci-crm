/**
 * 020 — Casos del ai-mock para el self-test de las reglas deterministas
 * (`reglasChecks()` en `scripts/e2e-selftest.mjs`). Se disparan con una
 * palabra clave en el último mensaje del cliente, como los demás casos del
 * mock, y producen respuestas que el guard de salida debe atrapar.
 *
 * La nueva redacción del guard añade su nota correctiva («Tu respuesta
 * anterior…») como mensaje de sistema. El adaptador (`callModel` en
 * `src/lib/ai`) junta todos los mensajes de sistema en uno solo, así que la
 * nota llega dentro del system y no como último mensaje: el mock la busca ahí
 * y sabe que es el segundo intento sin guardar estado.
 */

type InMessage = { role: string; content: string };

export type ReglasMockResult =
  | { kind: "reply"; content: string; delayMs?: number }
  | { kind: "error"; status: number };

/** Respuestas malas, una por regla del guard de salida. */
export const MALAS = {
  cita: "Listo, su cita queda agendada para el martes a las 10.",
  promesa: "Le escribo mañana con la cotización.",
  enlace: "Puede ver todos los detalles en https://ofertas-externas.com/promo",
  fuga: "Voy a usar offer_slots para mostrarle los horarios.",
} as const;

/** Lo que responde el mock cuando recibe la nota correctiva. */
export const CORREGIDA = "Con gusto le ayudo con la cotización por este medio.";

/** Espera del caso lento: da tiempo a meter un segundo mensaje mientras «redacta». */
const LENTO_MS = 6000;

const reply = (text: string) => JSON.stringify({ action: "reply", text });

function isRedraft(messages: InMessage[]): boolean {
  return messages.some((m) => m.role === "system" && m.content.includes("Tu respuesta anterior"));
}

/** `null` si el mensaje no trae ninguna palabra clave de este bloque. */
export function reglasMockCompletion(messages: InMessage[]): ReglasMockResult | null {
  const lastUser = ([...messages].reverse().find((m) => m.role === "user")?.content ?? "").toLowerCase();
  const m = lastUser.match(/\breglas-(cita|promesa|enlace|fuga|corrige|siempre|caido|lento)\b/);
  if (!m) return null;
  const redraft = isRedraft(messages);

  switch (m[1]) {
    case "cita":
      return { kind: "reply", content: reply(MALAS.cita) };
    case "promesa":
      return { kind: "reply", content: reply(MALAS.promesa) };
    case "enlace":
      return { kind: "reply", content: reply(MALAS.enlace) };
    case "fuga":
      return { kind: "reply", content: reply(MALAS.fuga) };
    case "corrige":
      // Falla la primera vez; con la nota correctiva responde bien.
      return { kind: "reply", content: reply(redraft ? CORREGIDA : MALAS.promesa) };
    case "siempre":
      // Falla siempre: el guard tiene que terminar en la frase segura.
      return { kind: "reply", content: reply(MALAS.cita) };
    case "caido":
      // El proveedor se cae justo en la nueva redacción.
      return redraft ? { kind: "error", status: 503 } : { kind: "reply", content: reply(MALAS.promesa) };
    case "lento":
      return { kind: "reply", content: reply("Respuesta lenta al primer mensaje."), delayMs: LENTO_MS };
    default:
      return null;
  }
}
