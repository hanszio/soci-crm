import { fetchPage } from "@/server/knowledge/fetch";
import { parseHtml, type Faq } from "@/server/knowledge/html";

/**
 * 019 — Recorrer el sitio de un negocio: desde la dirección que dio el dueño,
 * siguiendo enlaces del mismo origen, a lo ancho, con topes de páginas y de
 * tiempo. No sigue archivos, parámetros de consulta, paneles ni las versiones
 * en otro idioma.
 */
export const CRAWL_MAX_PAGES = 40;
const CRAWL_CONCURRENCY = 3;
const CRAWL_BUDGET_MS = 90_000;

const SKIP_EXTENSIONS =
  /\.(pdf|jpe?g|png|gif|webp|svg|ico|bmp|avif|mp4|mp3|mov|avi|webm|zip|rar|gz|7z|css|js|mjs|json|xml|rss|atom|txt|csv|xlsx?|docx?|pptx?|woff2?|ttf|eot|map)$/i;
const SKIP_PATHS = /^\/(wp-admin|wp-json|wp-login|wp-content|wp-includes|xmlrpc|feed|cdn-cgi|cart|carrito|checkout|mi-cuenta|my-account|login|admin|tag|author|comments)(\/|\.|$)/i;

export type CrawledPage = { url: string; title: string; text: string; faqs: Faq[] };
export type CrawlResult = {
  pages: CrawledPage[];
  failed: { url: string; error: string }[];
  truncated: boolean;
  /** La dirección final de la página de partida (tras redirecciones). */
  startUrl: string;
};

/** Clave de una página: origen + ruta sin barra final ni mayúsculas en el host. */
export function pageKey(input: string): string | null {
  try {
    const url = new URL(input);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    return `${url.protocol}//${url.host.toLowerCase()}${path}`;
  } catch {
    return null;
  }
}

/** La dirección tal como se guarda: sin fragmento ni consulta. */
export function canonicalUrl(input: string): string {
  const url = new URL(input);
  url.hash = "";
  url.search = "";
  return url.toString();
}

export function isCrawlable(link: string, origin: string): boolean {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return false;
  }
  if (url.origin !== origin) return false;
  if (url.search) return false;
  if (SKIP_EXTENSIONS.test(url.pathname)) return false;
  if (SKIP_PATHS.test(url.pathname)) return false;
  return true;
}

export async function crawlSite(
  startUrl: string,
  opts: { maxPages?: number; follow?: boolean } = {}
): Promise<CrawlResult> {
  const maxPages = opts.follow === false ? 1 : Math.min(opts.maxPages ?? CRAWL_MAX_PAGES, CRAWL_MAX_PAGES);
  const deadline = Date.now() + CRAWL_BUDGET_MS;
  const pages: CrawledPage[] = [];
  const failed: { url: string; error: string }[] = [];
  const seen = new Set<string>();
  const skipped = new Set<string>();
  const queue: string[] = [];
  let origin = new URL(startUrl).origin;
  let siteLang: string | null = null;
  let truncated = false;
  let finalStart = canonicalUrl(startUrl);

  const enqueue = (link: string) => {
    const key = pageKey(link);
    if (!key || seen.has(key) || skipped.has(key)) return;
    if (!isCrawlable(link, origin)) return;
    seen.add(key);
    queue.push(link);
  };

  const visit = async (link: string, isStart: boolean) => {
    try {
      const fetched = await fetchPage(link);
      if (isStart) {
        // La primera página manda: si redirige (http → https, sin www → con
        // www), el sitio es el destino.
        origin = new URL(fetched.url).origin;
        finalStart = canonicalUrl(fetched.url);
        const key = pageKey(fetched.url);
        if (key) seen.add(key);
      } else if (new URL(fetched.url).origin !== origin) {
        return;
      }
      if (!fetched.isHtml) {
        const text = fetched.html.trim();
        if (text) pages.push({ url: canonicalUrl(fetched.url), title: new URL(fetched.url).pathname, text, faqs: [] });
        return;
      }
      const parsed = parseHtml(fetched.html, fetched.url);
      if (isStart) siteLang = parsed.lang;
      // Otra lengua que la del sitio: es una traducción, no conocimiento nuevo.
      else if (siteLang && parsed.lang && parsed.lang !== siteLang) return;
      for (const alt of parsed.alternates) {
        const key = pageKey(alt);
        if (key) skipped.add(key);
      }
      if (parsed.text.trim()) {
        pages.push({ url: canonicalUrl(fetched.url), title: parsed.title, text: parsed.text, faqs: parsed.faqs });
      }
      if (opts.follow !== false) {
        for (const next of parsed.links) {
          const key = pageKey(next);
          if (key && skipped.has(key)) continue;
          enqueue(next);
        }
      }
    } catch (err) {
      failed.push({ url: link, error: err instanceof Error ? err.message : "error" });
      // Si ni la primera página se pudo leer, el error es del alta entera.
      if (isStart) throw err;
    }
  };

  const startKey = pageKey(startUrl);
  if (startKey) seen.add(startKey);
  await visit(startUrl, true);

  while (queue.length > 0) {
    if (pages.length + failed.length >= maxPages || Date.now() > deadline) {
      truncated = true;
      break;
    }
    const room = maxPages - (pages.length + failed.length);
    const batch = queue.splice(0, Math.min(CRAWL_CONCURRENCY, room));
    // Las traducciones se descubren al leer cada página: se filtra otra vez.
    await Promise.all(
      batch.filter((link) => !skipped.has(pageKey(link) ?? "")).map((link) => visit(link, false))
    );
  }
  return { pages, failed, truncated, startUrl: finalStart };
}
