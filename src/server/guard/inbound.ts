/**
 * 020 — Reglas de entrada (baja, borrado de datos y publicidad), como decisión
 * pura: sin base de datos, sin red y sin reloj. La ingesta junta los hechos,
 * llama a `decideInbound` y ejecuta lo que salga.
 */
import { asksDataDeletion, asksOptOut, isCourtesyOnly } from "./intents";
import type { SpamRule, SpamVerdict } from "./spam";

export type InboundFacts = {
  text: string | null;
  guardMode: "off" | "shadow" | "on";
  /** IA apagada en la conversación o traspaso activo. */
  humanInCharge: boolean;
  contactOptedOut: boolean;
  /** `spam_at` no nulo. */
  conversationSpam: boolean;
  /** Exenta de la regla de publicidad (cita, anuncio, alta manual, `spam_exempt`). */
  spamExempt: boolean;
  /** null si no se evaluó. */
  spam: SpamVerdict | null;
};

export type InboundDecision =
  | { kind: "continue"; clearOptOut: boolean; shadow?: { kind: "spam"; rule: SpamRule } }
  /** Guardar, sin turno. */
  | { kind: "courtesy_while_opted_out" }
  /** Marcar la baja; `reply` = enviar la frase. */
  | { kind: "opt_out"; reply: boolean }
  /** Traspaso; `reply` = enviar la frase; `alsoOptOut` = el mismo texto pidió la baja. */
  | { kind: "data_deletion"; reply: boolean; alsoOptOut: boolean }
  | { kind: "spam"; rule: SpamRule }
  /** Sin turno. */
  | { kind: "already_spam" };

export function decideInbound(facts: InboundFacts): InboundDecision {
  const text = facts.text;
  // 1. Un adjunto sin texto no dispara reglas.
  if (text === null || text.trim() === "") return { kind: "continue", clearOptOut: false };

  // 2. Contacto con baja: la cortesía no la levanta; lo demás sí.
  let clearOptOut = false;
  if (facts.contactOptedOut) {
    if (isCourtesyOnly(text)) return { kind: "courtesy_while_opted_out" };
    clearOptOut = true;
  }

  // 3 y 4. Baja y borrado aplican en cualquier `guardMode`, incluido `off`.
  // Si el texto pide las dos cosas, gana el borrado y además se marca la baja.
  // Con la baja ya puesta no hay frase: el envío del agente a ese contacto se
  // rechaza, y la baja se queda (no se levanta para contestarle).
  const reply = !facts.humanInCharge && !facts.contactOptedOut;
  const optOut = asksOptOut(text);
  if (asksDataDeletion(text)) return { kind: "data_deletion", reply, alsoOptOut: optOut };
  if (optOut) return { kind: "opt_out", reply };

  // 5. Ya marcada como publicidad.
  if (facts.conversationSpam) return { kind: "already_spam" };

  // 6. Publicidad.
  if (facts.guardMode !== "off" && !facts.spamExempt && facts.spam?.spam) {
    if (facts.guardMode === "on") return { kind: "spam", rule: facts.spam.rule };
    return { kind: "continue", clearOptOut, shadow: { kind: "spam", rule: facts.spam.rule } };
  }

  // 7. Lo demás.
  return { kind: "continue", clearOptOut };
}
