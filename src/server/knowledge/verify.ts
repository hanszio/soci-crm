import { systemOne, type NoulAnswer } from "@/lib/typesafe";

/**
 * 019 — Jev revisa lo que el LLM va a decir.
 *
 * El prompt le prohíbe inventar, pero un LLM igual puede afirmar un precio, un
 * plazo o una dirección que nadie le dio. Antes de enviar una respuesta de
 * texto se le pregunta a Jev UNA cosa: ¿afirma algún dato concreto del negocio
 * que no está en el conocimiento que se le entregó? (patrón "verify and
 * escalate", https://docs.typesafe.ai/cookbooks/citation_check.md).
 *
 * El umbral es alto a propósito: bloquear una respuesta buena cuesta más que
 * dejar pasar una frase vaga. Se midió con `pnpm rag:eval`.
 */
export const UNSUPPORTED_THRESHOLD = 0.85;

/**
 * ¿En modo `on` se reemplaza la respuesta sin respaldo, o solo se registra?
 * Se enciende cuando la medición (`pnpm rag:eval`) da la precisión necesaria.
 */
export const VERIFY_APPLIES = true;

/** Lo que cabe en el `state` sin acercarse al límite por pregunta de Jev (32k tokens). */
const KNOWLEDGE_BUDGET_CHARS = 40_000;

export type Verification = { unsupported: number; blocked: boolean };

export function buildVerifyState(input: { knowledge: string; question: string; reply: string }): Record<string, unknown> {
  return {
    conocimiento: input.knowledge.slice(0, KNOWLEDGE_BUDGET_CHARS),
    pregunta_cliente: input.question.slice(0, 1200),
    respuesta_asistente: input.reply.slice(0, 2000),
  };
}

export const VERIFY_QUESTION = {
  type: "noul" as const,
  instructions:
    "¿La `respuesta_asistente` afirma como cierto algún dato concreto del negocio —un precio o monto, un plazo, una dirección, un teléfono, un horario, un requisito, un servicio que ofrece o una promesa de resultado— que NO aparece en `conocimiento`? Responde que no si la respuesta solo saluda, pregunta, ofrece agendar o confirmar con el equipo, o repite datos que sí están en `conocimiento` aunque sea con otras palabras.",
};

/** Null si Jev no respondió: sin veredicto, la respuesta sale como siempre. */
export async function verifyReply(input: {
  organizationId: string;
  knowledge: string;
  question: string;
  reply: string;
  threshold?: number;
}): Promise<Verification | null> {
  const res = await systemOne({
    state: buildVerifyState(input),
    questions: { sin_respaldo: VERIFY_QUESTION },
    organizationId: input.organizationId,
  }).catch(() => null);
  if (!res || !res.ok) return null;
  const answer = res.answers.sin_respaldo;
  if (answer?.type !== "noul") return null;
  const unsupported = (answer as NoulAnswer).noul;
  return { unsupported, blocked: unsupported >= (input.threshold ?? UNSUPPORTED_THRESHOLD) };
}
