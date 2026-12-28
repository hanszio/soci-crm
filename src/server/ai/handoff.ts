import { eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { publish } from "@/server/events/bus";

/**
 * Patrón de RESPALDO de intención de escalado (FR-022). Se evalúa sobre el
 * mensaje del cliente ANTES del LLM: si matchea, el handoff ocurre aunque el
 * modelo no lo detecte. Diseñado para exigir un verbo de contacto cerca del
 * objeto humano — "somos 4 personas" NO matchea (test unitario).
 */
export const HANDOFF_BACKUP_REGEX =
  /(hablar|comunicar|contactar)[\s\S]{0,40}?(asesor|humano|persona|alguien)|un asesor|atenci[oó]n humana/i;

/**
 * 021 — El mismo respaldo en inglés y portugués, con la misma exigencia: un
 * verbo de contacto cerca del objeto humano («we are 4 people» NO matchea).
 */
export const HANDOFF_BACKUP_REGEX_I18N =
  /\b(talk|speak|chat)\b[\s\S]{0,30}?\b(human|person|agent|advisor|someone|somebody|representative)\b|\b(real|live) (person|human|agent)\b|\b(falar|conversar)\b[\s\S]{0,30}?\b(atendente|humano|pessoa|consultor|algu[eé]m|agente)\b|\batendimento humano\b/i;

export function matchesHandoffIntent(text: string): boolean {
  return HANDOFF_BACKUP_REGEX.test(text) || HANDOFF_BACKUP_REGEX_I18N.test(text);
}

/** Motivos que pone el sistema (`borrar_datos`: 020, FR-8). */
export type HandoffReason =
  | "cliente"
  | "modelo"
  | "error"
  | "ventana"
  | "cita_agendada"
  | "borrar_datos"
  | "pais_restringido"
  | "relacion"
  | "hostilidad"
  /** 030 — Preguntó si habla con un bot: contesta la persona, no el agente. */
  | "pregunta_bot";

/**
 * Pasa la conversación a una persona. Vivía en `pipeline.ts`; se movió aquí
 * para que la ingesta (020) lo use sin un ciclo de imports
 * (ingest → pipeline → send → ingest). Mismo comportamiento.
 */
export async function applyHandoff(
  conversationId: string,
  organizationId: string,
  reason: HandoffReason,
  /** 030 — Reporte para quien sigue. Omitido, queda el anterior (si había). */
  summary?: string | null
): Promise<void> {
  const db = getDb();
  const clean = summary?.trim().slice(0, 2000) || null;
  const updated = await db
    .update(schema.conversation)
    .set({
      handoffAt: new Date(),
      handoffReason: reason,
      ...(clean ? { handoffSummary: clean } : {}),
      updatedAt: new Date(),
    })
    .where(eq(schema.conversation.id, conversationId))
    .returning();
  if (!updated[0]) return;
  publish(organizationId, {
    type: "conversation.updated",
    data: {
      conversation: { id: conversationId, handoffReason: reason },
    },
  });
}
