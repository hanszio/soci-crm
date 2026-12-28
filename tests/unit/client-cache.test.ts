import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearClientCache,
  fetchJson,
  invalidate,
  mutateKey,
  peekClientCache,
} from "@/lib/client-cache";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("client-cache", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    clearClientCache();
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("dos pedidos simultáneos a la misma key comparten un solo fetch", async () => {
    fetchMock.mockResolvedValue(json({ n: 1 }));
    const [a, b] = await Promise.all([
      fetchJson<{ n: number }>("/api/x"),
      fetchJson<{ n: number }>("/api/x"),
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(a).toEqual({ n: 1 });
    expect(b).toBe(a);
    expect(peekClientCache("/api/x")?.data).toEqual({ n: 1 });
  });

  it("un error no borra el dato previo", async () => {
    fetchMock.mockResolvedValueOnce(json({ n: 1 }));
    await fetchJson("/api/x");
    fetchMock.mockResolvedValueOnce(json({ error: "boom" }, 500));
    await expect(fetchJson("/api/x")).rejects.toThrow(/500/);
    const entry = peekClientCache("/api/x");
    expect(entry?.data).toEqual({ n: 1 });
    expect(entry?.error).toBeInstanceOf(Error);

    fetchMock.mockRejectedValueOnce(new TypeError("network"));
    await expect(fetchJson("/api/x")).rejects.toThrow("network");
    expect(peekClientCache("/api/x")?.data).toEqual({ n: 1 });
  });

  it("tras resolver, un pedido nuevo vuelve a la red", async () => {
    fetchMock.mockResolvedValueOnce(json({ n: 1 })).mockResolvedValueOnce(json({ n: 2 }));
    await fetchJson("/api/x");
    await expect(fetchJson("/api/x")).resolves.toEqual({ n: 2 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("invalidate(prefix) marca viejas solo las keys del prefijo", async () => {
    fetchMock.mockImplementation(async (url: string) => json({ url }));
    await fetchJson("/api/contacts?q=a");
    await fetchJson("/api/contacts?q=b");
    await fetchJson("/api/brands");
    invalidate("/api/contacts");
    expect(peekClientCache("/api/contacts?q=a")?.at).toBe(0);
    expect(peekClientCache("/api/contacts?q=b")?.at).toBe(0);
    // El dato viejo sigue ahí para pintarse mientras se revalida.
    expect(peekClientCache("/api/contacts?q=a")?.data).toEqual({ url: "/api/contacts?q=a" });
    expect(peekClientCache("/api/brands")?.at).toBeGreaterThan(0);

    await fetchJson("/api/contacts?q=a");
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(peekClientCache("/api/contacts?q=a")?.at).toBeGreaterThan(0);
  });

  it("invalidate no se cuelga del pedido en vuelo: vuelve a pedir", async () => {
    let resolveFirst: (r: Response) => void = () => undefined;
    fetchMock
      .mockImplementationOnce(() => new Promise<Response>((r) => (resolveFirst = r)))
      .mockResolvedValueOnce(json({ n: 2 }));
    const first = fetchJson("/api/x");
    invalidate("/api/x");
    const second = fetchJson("/api/x");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await expect(second).resolves.toEqual({ n: 2 });
    resolveFirst(json({ n: 1 }));
    await first;
    // La respuesta vieja llegó tarde: no pisa la nueva.
    expect(peekClientCache("/api/x")?.data).toEqual({ n: 2 });
  });

  it("clearClientCache vacía todo y descarta lo que aún viaja", async () => {
    fetchMock.mockResolvedValueOnce(json({ n: 1 }));
    await fetchJson("/api/x");
    let resolveLate: (r: Response) => void = () => undefined;
    fetchMock.mockImplementationOnce(() => new Promise<Response>((r) => (resolveLate = r)));
    const late = fetchJson("/api/y");

    clearClientCache();
    expect(peekClientCache("/api/x")).toBeUndefined();
    expect(peekClientCache("/api/y")).toBeUndefined();

    resolveLate(json({ secreto: true }));
    await late;
    expect(peekClientCache("/api/y")).toBeUndefined();
  });

  it("la respuesta en vuelo previa a un mutate no pisa el valor optimista", async () => {
    fetchMock.mockResolvedValueOnce(json({ col: "a" }));
    await fetchJson("/api/board");
    let resolveOld: (r: Response) => void = () => undefined;
    fetchMock.mockImplementationOnce(() => new Promise<Response>((r) => (resolveOld = r)));
    const old = fetchJson("/api/board");

    mutateKey<{ col: string }>("/api/board", { col: "b" });
    resolveOld(json({ col: "a" }));
    await old;
    const entry = peekClientCache("/api/board");
    expect(entry?.data).toEqual({ col: "b" });
    expect(entry?.promise).toBeUndefined();

    fetchMock.mockResolvedValueOnce(json({ col: "c" }));
    await expect(fetchJson("/api/board")).resolves.toEqual({ col: "c" });
    expect(peekClientCache("/api/board")?.data).toEqual({ col: "c" });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("refresh tras mutate no se cuelga del pedido en vuelo", async () => {
    let resolveOld: (r: Response) => void = () => undefined;
    fetchMock
      .mockImplementationOnce(() => new Promise<Response>((r) => (resolveOld = r)))
      .mockResolvedValueOnce(json({ col: "nuevo" }));
    const old = fetchJson("/api/board");
    mutateKey<{ col: string }>("/api/board", { col: "optimista" });
    const fresh = fetchJson("/api/board");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await expect(fresh).resolves.toEqual({ col: "nuevo" });
    resolveOld(json({ col: "viejo" }));
    await old;
    expect(peekClientCache("/api/board")?.data).toEqual({ col: "nuevo" });
  });
});
