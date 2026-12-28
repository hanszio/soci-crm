import { describe, expect, it, vi } from "vitest";
import { createEventHub, type EventSourceLike } from "@/components/events-provider";

/** EventSource falso: guarda los listeners por tipo y permite emitir. */
function fakeSource() {
  const listeners = new Map<string, ((ev: Event) => void)[]>();
  const source: EventSourceLike & {
    emit(type: string, data: string): void;
    closed: boolean;
    count(type: string): number;
  } = {
    onerror: null,
    onopen: null,
    closed: false,
    addEventListener(type, listener) {
      listeners.set(type, [...(listeners.get(type) ?? []), listener]);
    },
    close() {
      this.closed = true;
    },
    emit(type, data) {
      for (const l of listeners.get(type) ?? []) l({ data } as unknown as Event);
    },
    count(type) {
      return listeners.get(type)?.length ?? 0;
    },
  };
  return source;
}

describe("createEventHub", () => {
  it("reparte un evento a todos los suscriptores de su tipo", () => {
    const hub = createEventHub();
    const src = fakeSource();
    const a = vi.fn();
    const b = vi.fn();
    const other = vi.fn();
    hub.subscribe("message.new", a); // antes de conectar
    hub.attach(src);
    hub.subscribe("message.new", b); // después de conectar
    hub.subscribe("lab.run", other);
    src.emit("message.new", JSON.stringify({ conversationId: "cv_1" }));
    expect(a).toHaveBeenCalledWith({ conversationId: "cv_1" });
    expect(b).toHaveBeenCalledWith({ conversationId: "cv_1" });
    expect(other).not.toHaveBeenCalled();
    // un solo listener por tipo en la fuente, no uno por suscriptor
    expect(src.count("message.new")).toBe(1);
  });

  it("registra tipos desconocidos al suscribirse", () => {
    const hub = createEventHub();
    const src = fakeSource();
    hub.attach(src);
    const h = vi.fn();
    hub.subscribe("custom.thing", h);
    src.emit("custom.thing", "{\"x\":1}");
    expect(h).toHaveBeenCalledWith({ x: 1 });
  });

  it("ignora eventos malformados y deja de llamar tras desuscribir", () => {
    const hub = createEventHub();
    const src = fakeSource();
    hub.attach(src);
    const h = vi.fn();
    const off = hub.subscribe("operations.reminder", h);
    src.emit("operations.reminder", "no-json");
    expect(h).not.toHaveBeenCalled();
    off();
    src.emit("operations.reminder", "{}");
    expect(h).not.toHaveBeenCalled();
  });

  it("onReconnect solo tras un error, nunca en la conexión inicial", () => {
    const hub = createEventHub();
    const src = fakeSource();
    const r = vi.fn();
    hub.subscribeReconnect(r);
    hub.attach(src);
    src.onopen?.(new Event("open"));
    expect(r).not.toHaveBeenCalled();
    src.onerror?.(new Event("error"));
    src.onopen?.(new Event("open"));
    expect(r).toHaveBeenCalledTimes(1);
    src.onopen?.(new Event("open"));
    expect(r).toHaveBeenCalledTimes(1);
  });

  it("cerrar la conexión llama close en la fuente", () => {
    const hub = createEventHub();
    const src = fakeSource();
    const detach = hub.attach(src);
    detach();
    expect(src.closed).toBe(true);
  });
});
