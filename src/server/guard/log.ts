import { getDb } from "@/lib/db";
import { guardEvent, type GuardEventKind } from "@/lib/db/schema";
import { newId } from "@/lib/db/ids";

export type GuardEventInput = {
  organizationId: string;
  conversationId?: string | null;
  kind: GuardEventKind;
  rule?: string | null;
  applied: boolean;
  /** Nunca texto de mensajes ni datos personales: solo contadores, puntuaciones y nombres de regla. */
  detail?: Record<string, string | number | boolean | null>;
};

/**
 * Registra una decisión del guard. Es de mejor esfuerzo: cualquier error se
 * avisa y se traga; un fallo del registro jamás tumba un turno.
 */
export async function logGuardEvent(input: GuardEventInput): Promise<void> {
  try {
    await getDb().insert(guardEvent).values({
      id: newId("guardEvent"),
      organizationId: input.organizationId,
      conversationId: input.conversationId ?? null,
      kind: input.kind,
      rule: input.rule ?? null,
      applied: input.applied,
      detail: input.detail ?? null,
    });
  } catch (err) {
    // Solo el tipo de error: el mensaje del driver puede traer valores de la fila.
    console.warn("[guard] no se pudo registrar el evento", err instanceof Error ? err.name : "error");
  }
}
