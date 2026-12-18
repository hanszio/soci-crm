"use client";

import { createContext, createElement, useContext, useEffect, useState } from "react";

/** Lo mínimo de `EventSource` que usa el reparto (permite probarlo con un falso). */
export type EventSourceLike = {
  addEventListener(type: string, listener: (ev: Event) => void): void;
  onerror: ((ev: Event) => unknown) | null;
  onopen: ((ev: Event) => unknown) | null;
  close(): void;
};

export type EventHub = {
  /** Suscribe un handler a un tipo de evento SSE. Devuelve la desuscripción. */
  subscribe(type: string, handler: (data: unknown) => void): () => void;
  /** Se llama tras RECONECTAR (no en la conexión inicial). */
  subscribeReconnect(handler: () => void): () => void;
  /** Conecta el registro a una fuente; devuelve la función que la cierra. */
  attach(source: EventSourceLike): () => void;
};

/** Tipos que el servidor emite hoy; cualquier otro se registra al suscribirse. */
export const KNOWN_EVENT_TYPES = [
  "message.new",
  "message.status",
  "conversation.updated",
  "agent.activity",
  "lab.run",
  "booking.updated",
  "operations.reminder",
] as const;

/**
 * Registro de suscriptores independiente de React: las suscripciones pueden
 * llegar antes de que exista la conexión (los efectos de los hijos corren antes
 * que el del proveedor) y se conservan al reconectar.
 */
export function createEventHub(): EventHub {
  const handlers = new Map<string, Set<(data: unknown) => void>>();
  const reconnectHandlers = new Set<() => void>();
  let source: EventSourceLike | null = null;
  const listened = new Set<string>();

  const listen = (type: string) => {
    if (!source || listened.has(type)) return;
    listened.add(type);
    source.addEventListener(type, (ev) => {
      let data: unknown;
      try {
        data = JSON.parse((ev as MessageEvent).data as string);
      } catch {
        return; // evento malformado: ignorar
      }
      for (const h of [...(handlers.get(type) ?? [])]) {
        try {
          h(data);
        } catch {
          // un consumidor que falla no corta el reparto a los demás
        }
      }
    });
  };

  return {
    subscribe(type, handler) {
      let set = handlers.get(type);
      if (!set) {
        set = new Set();
        handlers.set(type, set);
      }
      set.add(handler);
      listen(type);
      return () => {
        handlers.get(type)?.delete(handler);
      };
    },
    subscribeReconnect(handler) {
      reconnectHandlers.add(handler);
      return () => {
        reconnectHandlers.delete(handler);
      };
    },
    attach(next) {
      source = next;
      listened.clear();
      let hadError = false;
      next.onerror = () => {
        hadError = true;
      };
      next.onopen = () => {
        if (!hadError) return;
        hadError = false;
        for (const h of [...reconnectHandlers]) {
          try {
            h();
          } catch {
            // ídem: no cortar a los demás
          }
        }
      };
      for (const type of KNOWN_EVENT_TYPES) listen(type);
      for (const type of handlers.keys()) listen(type);
      return () => {
        next.close();
        if (source === next) {
          source = null;
          listened.clear();
        }
      };
    },
  };
}

const EventsContext = createContext<EventHub | null>(null);

/** El registro del proveedor, o null fuera de él (tests, páginas sin shell). */
export function useEventHub(): EventHub | null {
  return useContext(EventsContext);
}

/**
 * Una sola conexión SSE para toda la app: vive en el shell y no se cierra al
 * cambiar de sección. Los componentes se suscriben con `useEvents`.
 */
export function EventsProvider({ children }: { children: React.ReactNode }) {
  const [hub] = useState(createEventHub);

  useEffect(() => hub.attach(new EventSource("/api/events")), [hub]);

  return createElement(EventsContext.Provider, { value: hub }, children);
}
