/**
 * 019 — De una página HTML a lo que el conocimiento necesita: el texto con sus
 * títulos, los enlaces para seguir recorriendo, las preguntas frecuentes que
 * la página publique como datos estructurados y sus versiones en otros
 * idiomas (para no indexarlas). PURO y sin dependencias: no es un navegador,
 * es un lector de páginas de negocio (WordPress, Wix, sitios estáticos).
 */

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
  aacute: "á", eacute: "é", iacute: "í", oacute: "ó", uacute: "ú", ntilde: "ñ", uuml: "ü",
  Aacute: "Á", Eacute: "É", Iacute: "Í", Oacute: "Ó", Uacute: "Ú", Ntilde: "Ñ", Uuml: "Ü",
  iquest: "¿", iexcl: "¡", ordm: "º", ordf: "ª", deg: "°", middot: "·", bull: "•",
  ndash: "–", mdash: "—", hellip: "…", laquo: "«", raquo: "»",
  lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", copy: "©", reg: "®", trade: "™", euro: "€",
};

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (whole, body: string) => {
    if (body[0] === "#") {
      const code = body[1]?.toLowerCase() === "x" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return whole;
      try {
        return String.fromCodePoint(code);
      } catch {
        return whole;
      }
    }
    return NAMED_ENTITIES[body] ?? whole;
  });
}

const stripTags = (html: string): string => decodeEntities(html.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();

/** Bloques que nunca son contenido del negocio. */
const DROP_BLOCKS = ["script", "style", "noscript", "svg", "template", "iframe", "form", "nav", "header", "footer", "aside", "select"];

function dropBlocks(html: string, tags: string[]): string {
  let out = html;
  for (const tag of tags) {
    out = out.replace(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}\\s*>`, "gi"), " ");
  }
  return out;
}

export type Faq = { question: string; answer: string };

export type ParsedPage = {
  title: string;
  /** Idioma declarado (`es`, `en`…), en minúsculas y sin región. */
  lang: string | null;
  /** Texto con los títulos como líneas `## Título`. */
  text: string;
  /** Enlaces absolutos, sin fragmento, en el orden en que aparecen. */
  links: string[];
  /** Versiones de esta página en OTRO idioma. */
  alternates: string[];
  faqs: Faq[];
};

function resolveUrl(href: string, base: string): string | null {
  const raw = decodeEntities(href).trim();
  if (!raw || /^(mailto:|tel:|javascript:|data:|#|whatsapp:|sms:)/i.test(raw)) return null;
  try {
    const url = new URL(raw, base);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    url.hash = "";
    return url.toString();
  } catch {
    return null;
  }
}

function attr(tag: string, name: string): string | null {
  const m = tag.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
  return m ? (m[1] ?? m[2] ?? m[3] ?? "") : null;
}

/** Recorre el JSON-LD buscando `FAQPage` (suelto, en lista o dentro de `@graph`). */
function collectFaqs(node: unknown, out: Faq[], depth = 0): void {
  if (!node || depth > 8) return;
  if (Array.isArray(node)) {
    for (const item of node) collectFaqs(item, out, depth + 1);
    return;
  }
  if (typeof node !== "object") return;
  const obj = node as Record<string, unknown>;
  const type = obj["@type"];
  const isFaq = type === "FAQPage" || (Array.isArray(type) && type.includes("FAQPage"));
  if (isFaq) {
    const entities = Array.isArray(obj.mainEntity) ? obj.mainEntity : obj.mainEntity ? [obj.mainEntity] : [];
    for (const entity of entities as Record<string, unknown>[]) {
      const question = typeof entity?.name === "string" ? stripTags(entity.name) : "";
      const accepted = entity?.acceptedAnswer;
      const first = (Array.isArray(accepted) ? accepted[0] : accepted) as Record<string, unknown> | undefined;
      const answer = typeof first?.text === "string" ? stripTags(first.text) : "";
      if (question && answer) out.push({ question, answer });
    }
  }
  if (obj["@graph"]) collectFaqs(obj["@graph"], out, depth + 1);
}

export function parseHtml(html: string, baseUrl: string): ParsedPage {
  const htmlTag = html.match(/<html\b[^>]*>/i)?.[0] ?? "";
  const lang = (attr(htmlTag, "lang") ?? "").toLowerCase().split(/[-_]/)[0] || null;

  // Datos estructurados y enlaces alternos salen del documento entero, antes
  // de tirar nada.
  const faqs: Faq[] = [];
  for (const m of html.matchAll(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      collectFaqs(JSON.parse(m[1]!.trim()), faqs);
    } catch {
      // JSON-LD roto: la página sigue sirviendo por su texto.
    }
  }
  const seenQuestions = new Set<string>();
  const uniqueFaqs = faqs.filter((f) => {
    const key = f.question.toLowerCase();
    if (seenQuestions.has(key)) return false;
    seenQuestions.add(key);
    return true;
  });

  const alternates: string[] = [];
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    const tag = m[0];
    if (!/\brel\s*=\s*["']?alternate/i.test(tag)) continue;
    const hreflang = (attr(tag, "hreflang") ?? "").toLowerCase();
    if (!hreflang || hreflang === "x-default") continue;
    if (lang && hreflang.split(/[-_]/)[0] === lang) continue;
    const url = resolveUrl(attr(tag, "href") ?? "", baseUrl);
    if (url) alternates.push(url);
  }

  const rawTitle = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "";
  const h1 = html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? "";

  const links: string[] = [];
  const seenLinks = new Set<string>();
  for (const m of html.matchAll(/<a\b[^>]*>/gi)) {
    const url = resolveUrl(attr(m[0], "href") ?? "", baseUrl);
    if (url && !seenLinks.has(url)) {
      seenLinks.add(url);
      links.push(url);
    }
  }

  // El contenido: lo que hay dentro de <main> o <article> si existe; si no, el
  // <body> sin cabecera, menú ni pie.
  let body = html.replace(/<!--[\s\S]*?-->/g, " ");
  body = body.match(/<body\b[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? body;
  const main = body.match(/<main\b[^>]*>([\s\S]*)<\/main>/i)?.[1] ?? body.match(/<article\b[^>]*>([\s\S]*)<\/article>/i)?.[1];
  body = dropBlocks(main ?? body, DROP_BLOCKS);

  body = body.replace(/<h([1-4])\b[^>]*>([\s\S]*?)<\/h\1\s*>/gi, (_w, _level, inner: string) => {
    const heading = stripTags(inner);
    return heading ? `\n## ${heading}\n` : "\n";
  });
  body = body
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|ul|ol|section|article|tr|td|th|summary|details|blockquote|h5|h6|dt|dd|figcaption|address)\s*>/gi, "\n")
    .replace(/<(li)\b[^>]*>/gi, "\n")
    .replace(/<[^>]*>/g, " ");

  const lines: string[] = [];
  let previous = "";
  for (const raw of decodeEntities(body).split("\n")) {
    const line = raw.replace(/[ \t ​]+/g, " ").trim();
    // Líneas repetidas seguidas (carruseles, textos duplicados para móvil).
    if (!line || line === previous) continue;
    lines.push(line);
    previous = line;
  }

  const title = stripTags(rawTitle).split(/\s+[–—|·]\s+/)[0]?.trim() || stripTags(h1) || baseUrl;
  return { title: title.slice(0, 200), lang, text: lines.join("\n"), links, alternates, faqs: uniqueFaqs };
}
