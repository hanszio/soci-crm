import { publish } from "@/server/events/bus";
import type { AgentActivityDto } from "@/lib/types";

/**
 * Qué está haciendo el agente en cada conversación, para que el panel lo
 * muestre en vivo: esperando su turno (retraso humano), pensando la
 * respuesta, o nada.
 *
 * In-process y en memoria, como la cola y el bus: es un indicador de
 * pantalla, no un dato de negocio. Si el servidor reinicia, todo vuelve a
 * "idle" y el siguiente mensaje lo reconstruye.
 */

/** waiting: encolado, responde en `until` tras el retraso humano; thinking: redactando. */
export type AgentActivity = AgentActivityDto;

type StatusState = Map<string, AgentActivity>;
const g = globalThis as unknown as { __agentActivity?: StatusState };

function map(): StatusState {
  g.__agentActivity ??= new Map();
  return g.__agentActivity;
}

export function getAgentActivity(conversationId: string): AgentActivity {
  return map().get(conversationId) ?? { state: "idle" };
}

export function setAgentActivity(
  organizationId: string,
  conversationId: string,
  activity: AgentActivity
): void {
  if (activity.state === "idle") map().delete(conversationId);
  else map().set(conversationId, activity);
  publish(organizationId, {
    type: "agent.activity",
    data: { conversationId, activity },
  });
}
