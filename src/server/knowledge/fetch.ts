import { assertSafeUrl, UnsafeUrlError } from "@/server/knowledge/ssrf";

/**
 * 019 — Bajar UNA página con todos los topes puestos: tiempo, tamaño, tipo de
 * contenido y redirecciones revalidadas una por una (un 302 hacia
 * 169.254.169.254 es el truco clásico para saltarse la validación inicial).
 */
export const FETCH_TIMEOUT_MS = 10_000;
export const FETCH_MAX_BYTES = 2 * 1024 * 1024;
const MAX_REDIRECTS = 5;

export class FetchPageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FetchPageError";
  }
}

export type FetchedPage = { url: string; html: string; isHtml: boolean };

async function readCapped(res: Response): Promise<Uint8Array> {
  const reader = res.body?.getReader();
  if (!reader) return new Uint8Array();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > FETCH_MAX_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw new FetchPageError("La página pesa más de 2 MB");
    }
    parts.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

export async function fetchPage(input: string): Promise<FetchedPage> {
  let current = input;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const url = await assertSafeUrl(current);
    let res: Response;
    try {
      res = await fetch(url, {
        redirect: "manual",
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        headers: {
          "user-agent": "SociCRM-Conocimiento/1.0 (+indexa el sitio a pedido de su dueño)",
          accept: "text/html,application/xhtml+xml,text/plain;q=0.8",
          "accept-language": "es,en;q=0.5",
        },
      });
    } catch (err) {
      if (err instanceof UnsafeUrlError) throw err;
      const name = err instanceof Error ? err.name : "";
      throw new FetchPageError(
        name === "TimeoutError" ? "El sitio tardó demasiado en responder" : "No se pudo conectar con el sitio"
      );
    }
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      await res.body?.cancel().catch(() => undefined);
      if (!location) throw new FetchPageError(`El sitio respondió ${res.status} sin destino`);
      current = new URL(location, url).toString();
      continue;
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new FetchPageError(`El sitio respondió ${res.status}`);
    }
    const type = (res.headers.get("content-type") ?? "").toLowerCase();
    const isHtml = type.includes("html");
    if (!isHtml && !type.startsWith("text/plain")) {
      await res.body?.cancel().catch(() => undefined);
      throw new FetchPageError("Esa dirección no es una página web (es un archivo)");
    }
    let bytes: Uint8Array;
    try {
      bytes = await readCapped(res);
    } catch (err) {
      if (err instanceof FetchPageError) throw err;
      throw new FetchPageError("La descarga de la página se cortó");
    }
    const charset = type.match(/charset=([^;]+)/)?.[1]?.trim().replace(/["']/g, "") || "utf-8";
    let html: string;
    try {
      html = new TextDecoder(charset, { fatal: false }).decode(bytes);
    } catch {
      html = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    }
    return { url: url.toString(), html, isHtml };
  }
  throw new FetchPageError("El sitio redirige demasiadas veces");
}
