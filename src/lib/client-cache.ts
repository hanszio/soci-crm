import { useCallback, useEffect, useSyncExternalStore } from "react";

/**
 * Caché en memoria del navegador, stale-while-revalidate: volver a una
 * pantalla ya vista pinta al instante lo último que se trajo y lo revalida
 * por detrás. Vive solo en la pestaña (nada en disco) y se vacía al cerrar
 * sesión. Solo para componentes cliente: en el servidor el módulo es
 * compartido entre peticiones, así que ahí jamás se escribe.
 */

type Entry = {
  data?: unknown;
  error?: unknown;
  at: number;
  promise?: Promise<unknown>;
  /**
   * El pedido en vuelo salió ANTES de una escritura local: su respuesta aún
   * se guarda al llegar, pero un `refresh()` posterior no se cuelga de él
   * (traería el estado previo al cambio) y pide de nuevo.
   */
  superseded?: boolean;
};

const store = new Map<string, Entry>();
const listeners = new Map<string, Set<() => void>>();

const isBrowser = () => typeof window !== "undefined";

function notify(key: string) {
  listeners.get(key)?.forEach((l) => l());
}

function subscribeKey(key: string, cb: () => void): () => void {
  let set = listeners.get(key);
  if (!set) {
    set = new Set();
    listeners.set(key, set);
  }
  set.add(cb);
  return () => {
    set.delete(cb);
    if (set.size === 0) listeners.delete(key);
  };
}

/**
 * Pide `key` (una URL relativa) y guarda el JSON. Dos llamadas mientras hay
 * un pedido en vuelo comparten la misma promesa. Un fallo lanza, pero no
 * borra el dato anterior.
 */
export function fetchJson<T>(key: string): Promise<T> {
  const current = store.get(key);
  if (current?.promise && !current.superseded) return current.promise as Promise<T>;

  const promise = (async () => {
    const res = await fetch(key);
    if (!res.ok) throw new Error(`HTTP ${res.status} en ${key}`);
    return (await res.json()) as T;
  })();

  store.set(key, { data: current?.data, error: current?.error, at: current?.at ?? 0, promise });
  notify(key);

  promise.then(
    (data) => {
      // Si ya salió un pedido más nuevo (o se cerró sesión), esta respuesta
      // llegó tarde y se descarta.
      const cur = store.get(key);
      if (cur?.promise !== promise) return;
      if (cur.superseded) {
        // Salió antes de un cambio local (mutate/invalidate): traería el
        // estado previo y haría parpadear lo optimista. Se conserva el dato
        // actual; el próximo `refresh()` pide de nuevo.
        store.set(key, { data: cur.data, error: cur.error, at: cur.at });
      } else {
        store.set(key, { data, at: Date.now() });
      }
      notify(key);
    },
    (error: unknown) => {
      const cur = store.get(key);
      if (cur?.promise !== promise) return;
      if (cur.superseded) {
        store.set(key, { data: cur.data, error: cur.error, at: cur.at });
        notify(key);
        return;
      }
      store.set(key, { data: cur.data, at: cur.at, error });
      notify(key);
    }
  );
  return promise;
}

/** Escribe un valor local (optimista). El pedido en vuelo queda marcado como anterior al cambio. */
export function mutateKey<T>(
  key: string,
  updater: T | ((prev: T | undefined) => T | undefined)
) {
  const cur = store.get(key);
  const next =
    typeof updater === "function"
      ? (updater as (prev: T | undefined) => T | undefined)(cur?.data as T | undefined)
      : updater;
  if (next === undefined) return;
  store.set(key, {
    data: next,
    at: Date.now(),
    promise: cur?.promise,
    superseded: !!cur?.promise,
  });
  notify(key);
}

/** Marca como viejas las entradas cuya key empieza por `prefix` y revalida las que alguien mira. */
export function invalidate(prefix: string): void {
  for (const [key, entry] of store) {
    if (!key.startsWith(prefix)) continue;
    store.set(key, {
      data: entry.data,
      error: entry.error,
      at: 0,
      promise: entry.promise,
      superseded: !!entry.promise,
    });
    if (listeners.has(key)) void fetchJson(key).catch(() => undefined);
  }
}

/** Vacía todo (cerrar sesión). Las respuestas que aún viajan se descartan al llegar. */
export function clearClientCache(): void {
  const keys = [...store.keys()];
  store.clear();
  keys.forEach(notify);
}

/** Solo para pruebas: lee la entrada tal cual está guardada. */
export function peekClientCache(key: string): Entry | undefined {
  return store.get(key);
}

const noop = () => undefined;
const noSubscribe = () => noop;

export function useCachedJson<T>(
  key: string | null,
  opts?: { initialData?: T }
): {
  data: T | undefined;
  loading: boolean;
  error: unknown;
  refresh: () => Promise<T | undefined>;
  mutate: (updater: T | ((prev: T | undefined) => T | undefined)) => void;
} {
  const initialData = opts?.initialData;
  if (key && initialData !== undefined && isBrowser() && !store.has(key)) {
    store.set(key, { data: initialData, at: Date.now() });
  }

  const subscribe = useCallback(
    (cb: () => void) => (key ? subscribeKey(key, cb) : noop),
    [key]
  );
  const entry = useSyncExternalStore(
    key ? subscribe : noSubscribe,
    () => (key ? store.get(key) : undefined),
    // En el servidor no hay caché: se pinta como un primer montaje.
    () => undefined
  );

  // Un pedido por montaje o cambio de key; la deduplicación absorbe el doble
  // efecto de StrictMode.
  useEffect(() => {
    if (key) void fetchJson(key).catch(() => undefined);
  }, [key]);

  const refresh = useCallback(
    async (): Promise<T | undefined> =>
      key ? fetchJson<T>(key).catch(() => undefined) : undefined,
    [key]
  );
  const mutate = useCallback(
    (updater: T | ((prev: T | undefined) => T | undefined)) => {
      if (key) mutateKey<T>(key, updater);
    },
    [key]
  );

  const data = (entry?.data as T | undefined) ?? initialData;
  return {
    data,
    loading: data === undefined && !!entry?.promise,
    error: entry?.error,
    refresh,
    mutate,
  };
}
