import { EventEmitter } from "node:events";

/**
 * Bus de eventos in-process por organización (contrato sse.md).
 * Publicar SIEMPRE después del commit de BD. Una instancia = un proceso,
 * así que un EventEmitter es suficiente (sin colas externas — Constitución II).
 */

/**
 * 023 — Los eventos que llevan conversación pueden llevar su `brandId`. Quien
 * lo sabe al publicar lo pone; si falta, `/api/events` lo averigua antes de
 * decidir si el suscriptor (limitado a ciertas marcas) lo puede ver.
 */
export type SseEvent =
  | {
      type: "message.new";
      data: { conversationId: string; message: unknown; brandId?: string };
    }
  | {
      type: "message.status";
      data: {
        conversationId: string;
        messageId: string;
        status: string;
        /** Motivo del fallo, presente solo cuando status = "failed". */
        error?: string | null;
        brandId?: string;
      };
    }
  | {
      type: "conversation.updated";
      data: { conversation: unknown; brandId?: string };
    }
  /** 025 — aviso interno del servicio (7, 3 o 1 día antes del inicio). */
  | {
      type: "operations.reminder";
      data: { leadId: string; brandId: string; daysLeft: number };
    }
  /** Qué hace el agente en una conversación (esperando / pensando / nada). */
  | {
      type: "agent.activity";
      data: { conversationId: string; activity: unknown; brandId?: string };
    }
  /** 015 — algo cambió en la agenda: la pantalla de Citas se refresca sola. */
  | { type: "booking.updated"; data: { bookingId: string } }
  | {
      type: "lab.run";
      data: {
        runId: string;
        status: string;
        progress: { done: number; total: number };
        score?: number | null;
      };
    };

/** Id de la conversación que lleva el evento, si lleva una. */
export function eventConversationId(event: SseEvent): string | null {
  switch (event.type) {
    case "message.new":
    case "message.status":
    case "agent.activity":
      return event.data.conversationId;
    case "conversation.updated": {
      const c = event.data.conversation as { id?: unknown } | null;
      return c && typeof c.id === "string" ? c.id : null;
    }
    default:
      return null;
  }
}

/** Marca declarada en el evento (sin averiguar nada). */
export function eventBrandId(event: SseEvent): string | null {
  switch (event.type) {
    case "message.new":
    case "message.status":
    case "conversation.updated":
    case "agent.activity":
      return event.data.brandId ?? null;
    case "operations.reminder":
      return event.data.brandId;
    default:
      return null;
  }
}

const globalForBus = globalThis as unknown as { __voceroBus?: EventEmitter };

function getBus(): EventEmitter {
  if (!globalForBus.__voceroBus) {
    const bus = new EventEmitter();
    bus.setMaxListeners(200);
    globalForBus.__voceroBus = bus;
  }
  return globalForBus.__voceroBus;
}

export function publish(organizationId: string, event: SseEvent): void {
  getBus().emit(`org:${organizationId}`, event);
}

export function subscribe(
  organizationId: string,
  listener: (event: SseEvent) => void
): () => void {
  const bus = getBus();
  const channel = `org:${organizationId}`;
  bus.on(channel, listener);
  return () => bus.off(channel, listener);
}
