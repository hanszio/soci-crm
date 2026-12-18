"use client";

import { useEffect, useRef } from "react";
import { createEventHub, useEventHub } from "@/components/events-provider";

export type EventHandlers = {
  onMessageNew?: (data: { conversationId: string; message: unknown }) => void;
  onMessageStatus?: (data: {
    conversationId: string;
    messageId: string;
    status: string;
    /** Motivo, presente solo cuando status = "failed". */
    error?: string | null;
  }) => void;
  onConversationUpdated?: (data: { conversation: unknown }) => void;
  /** Qué hace el agente en una conversación (esperando / pensando / nada). */
  onAgentActivity?: (data: { conversationId: string; activity: unknown }) => void;
  onLabRun?: (data: {
    runId: string;
    status: string;
    progress: { done: number; total: number };
    score?: number | null;
  }) => void;
  /** 015 — Algo cambió en la agenda (también cuando agenda la IA). */
  onBookingUpdated?: (data: { bookingId: string }) => void;
  /** Se llama tras RECONECTAR (no en la conexión inicial): catch-up con refetch. */
  onReconnect?: () => void;
  /** Tipos sin handler propio (p. ej. "operations.reminder"). */
  onEvent?: Record<string, (data: unknown) => void>;
};

/**
 * Suscripción SSE (contrato sse.md). Dentro del shell usa la conexión única de
 * `EventsProvider`; fuera de él abre la suya. EventSource reconecta solo; el
 * servidor no garantiza replay, así que al reconectar el consumidor debe
 * refetch con `since=` (onReconnect).
 */
export function useEvents(handlers: EventHandlers): void {
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;
  const shared = useEventHub();
  // Los tipos extra se fijan por sus nombres, no por la identidad del objeto.
  const extraTypes = Object.keys(handlers.onEvent ?? {}).sort().join("\n");

  useEffect(() => {
    const hub = shared ?? createEventHub();
    const h = () => handlersRef.current;
    const offs = [
      hub.subscribe("message.new", (d) => h().onMessageNew?.(d as never)),
      hub.subscribe("message.status", (d) => h().onMessageStatus?.(d as never)),
      hub.subscribe("conversation.updated", (d) =>
        h().onConversationUpdated?.(d as never)
      ),
      hub.subscribe("agent.activity", (d) => h().onAgentActivity?.(d as never)),
      hub.subscribe("lab.run", (d) => h().onLabRun?.(d as never)),
      hub.subscribe("booking.updated", (d) => h().onBookingUpdated?.(d as never)),
      hub.subscribeReconnect(() => h().onReconnect?.()),
      ...(extraTypes ? extraTypes.split("\n") : []).map((type) =>
        hub.subscribe(type, (d) => h().onEvent?.[type]?.(d))
      ),
    ];
    // Sin proveedor (tests, fuera del shell): conexión propia, como antes.
    const detach = shared ? null : hub.attach(new EventSource("/api/events"));

    return () => {
      for (const off of offs) off();
      detach?.();
    };
  }, [shared, extraTypes]);
}
