// Regla de publicidad y envíos masivos, sin modelo: decide con el contenido y con contadores.
// Origen de la idea y del esquema de puntos: cuentas-Ailink/crm-whatsapp-ia (MIT), `lib/spam.ts`.
// Las listas están adaptadas a Latinoamérica y a Soci (multi-empresa, identidades de contacto).
// Es puro: no toca disco, red ni reloj, y nunca registra el texto de un mensaje.

/** Identidades distintas con el mismo texto en una hora (de la misma empresa). */
export const SENDERS_FOR_MASS = 3;
/** Mensajes de una identidad en un minuto. */
export const MESSAGES_FOR_BURST = 8;
/** Puntos de contenido a partir de los cuales el mensaje es publicidad. */
export const CONTENT_THRESHOLD = 3;
/** Un texto corto pueden escribirlo dos clientes («hola, ¿sigue disponible?»). */
export const MIN_CHARS_FOR_MASS = 40;
/** Puntos de contenido mínimos para marcar «masivo»: un mensaje prellenado (botón de la web) lo envían muchos clientes reales. */
export const MASS_MIN_CONTENT_SCORE = 1;

export type SpamRule = "masivo" | "rafaga" | "contenido";
export type SpamVerdict =
  | { spam: false; score: number }
  | { spam: true; rule: SpamRule; score: number };

const MAX_HOOK_POINTS = 3;

/** Minúsculas, sin acentos y con los espacios colapsados. */
export function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

// Acortadores e invitaciones a grupos: esconden el destino o sacan la charla de aquí.
const SHORTENER_DOMAINS = [
  "bit.ly",
  "tinyurl.com",
  "t.co",
  "cutt.ly",
  "is.gd",
  "rb.gy",
  "ow.ly",
  "rebrand.ly",
  "shorturl.at",
  "tiny.cc",
  "s.id",
  "t.me",
  "telegram.me",
  "chat.whatsapp.com",
  "discord.gg",
  "whatsapp.com/channel",
];

const RISKY_TLDS = new Set([
  "xyz", "top", "click", "loan", "win", "bid", "icu", "buzz", "rest",
  "monster", "cfd", "sbs", "cyou", "quest", "zip", "mov", "work", "gq", "tk",
]);

// Enlaces que manda un cliente normal en Latinoamérica: no puntúan.
const NORMAL_DOMAINS = [
  "google.com", "goo.gl", "g.page", "maps.apple.com", "waze.com",
  "instagram.com", "facebook.com", "fb.com", "fb.me", "tiktok.com", "linkedin.com",
  "x.com", "twitter.com", "youtube.com", "youtu.be", "wa.me", "api.whatsapp.com",
  "mercadolibre.com", "mercadopago.com", "inmuebles24.com", "vivanuncios.com.mx",
  "metroscubicos.com", "lamudi.com.mx", "fincaraiz.com.co", "properati.com",
  "paypal.com", "paypal.me", "stripe.com", "dropbox.com", "drive.google.com",
  "pinterest.com", "behance.net", "canva.com",
];

// Terminaciones de dominio reales que se aceptan cuando el enlace va «pelado» (sin http ni www).
const BARE_TLD = /\.(com|net|org|io|me|co|mx|ar|cl|pe|ec|bo|uy|py|ve|gt|sv|hn|ni|cr|pa|do|cu|es|ly|gl|app|info|biz|xyz|top|click|loan|win|bid|icu|buzz|rest|monster|cfd|sbs|cyou|quest|zip|mov|work)$/;

// Frases gancho concretas. «oferta», «gratis», «promoción» o «descuento» sueltas NO están:
// también las escribe un cliente normal. Terminan en «*» las que son raíz de una palabra.
const HOOKS = [
  "gana dinero",
  "ganar dinero",
  "ganancias garantizadas",
  "ingresos extra",
  "ingresos pasivos",
  "desde casa",
  "inversion garantizada",
  "rentabilidad garantizada",
  "has sido seleccionad*",
  "has ganado",
  "haz clic aqui",
  "haz click aqui",
  "click aqui",
  "clic aqui",
  "pulsa aqui",
  "criptomoneda*",
  "bitcoin",
  "forex",
  "trading",
  "prestamo inmediato",
  "prestamo rapido",
  "credito inmediato",
  "sin aval",
  "sin buro",
  "casino en linea",
  "apuestas deportivas",
  "unete a nuestro grupo",
  "unete al grupo",
  "oferta exclusiva",
  "oferta limitada",
  "solo por hoy",
];

// Ofertas de servicios de agencia que nadie pidió.
const AGENCY_PHRASES = [
  "somos una agencia",
  "somos una empresa de marketing",
  "le ofrecemos posicionamiento",
  "te ofrecemos posicionamiento",
  "posicionamiento web",
  "posicionamiento seo",
  "aumente sus seguidores",
  "aumenta tus seguidores",
  "comprar seguidores",
  "disenamos su pagina web",
  "disenamos tu pagina web",
  "disenamos su sitio web",
  "leads calificados",
  "marketing digital para su negocio",
];

function phraseRegex(phrase: string): RegExp {
  const stem = phrase.endsWith("*");
  const body = (stem ? phrase.slice(0, -1) : phrase).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![a-z0-9])${body}${stem ? "" : "(?![a-z0-9])"}`);
}

const HOOK_REGEXES = HOOKS.map(phraseRegex);
const AGENCY_REGEXES = AGENCY_PHRASES.map(phraseRegex);
// «30 % de descuento», «hasta 50% dto.»: así escriben los anuncios, no los clientes.
const DISCOUNT_PERCENT = /\d+\s*%\s*(de\s+)?(descuento|dto)/;

const isUnder = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

type Link = { host: string; path: string };

function extractLinks(text: string): Link[] {
  const links: Link[] = [];
  const re = /(?:https?:\/\/)?(?:www\.)?((?:[a-z0-9-]+\.)+[a-z]{2,})(?::\d+)?(\/[^\s]*)?/gi;
  for (const m of text.matchAll(re)) {
    const host = (m[1] ?? "").toLowerCase();
    const path = m[2] ?? "";
    const explicit = /^(https?:\/\/|www\.)/i.test(m[0]);
    // «Sra.García» o «P-101.Precio» no son enlaces: lleva esquema/www, o ruta, o una terminación real.
    if (host && (explicit || path || BARE_TLD.test(host))) links.push({ host, path });
  }
  return links;
}

function cleanDomain(value: unknown): string {
  if (typeof value !== "string") return "";
  return value
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .split(/[/?#:]/)[0] ?? "";
}

/** Puntuación por contenido: acortadores, invitaciones a grupos, dominios de riesgo y frases gancho. Puro. */
export function contentScore(text: string, opts?: { normalDomains?: string[] }): number {
  const normal = normalizeText(text);
  const own = (Array.isArray(opts?.normalDomains) ? opts.normalDomains : []).map(cleanDomain).filter(Boolean);
  let score = 0;

  for (const { host, path } of extractLinks(normal)) {
    if (own.some((d) => isUnder(host, d))) continue;
    const full = `${host}${path}`;
    if (SHORTENER_DOMAINS.some((d) => (d.includes("/") ? full.startsWith(d) : isUnder(host, d)))) {
      score += 2;
      continue;
    }
    if (NORMAL_DOMAINS.some((d) => isUnder(host, d))) continue;
    const tld = host.split(".").pop() ?? "";
    if (RISKY_TLDS.has(tld)) score += 2;
  }

  let hooks = HOOK_REGEXES.filter((re) => re.test(normal)).length;
  if (DISCOUNT_PERCENT.test(normal)) hooks += 1;
  score += Math.min(hooks, MAX_HOOK_POINTS);
  score += AGENCY_REGEXES.filter((re) => re.test(normal)).length;

  return score;
}

/** Decide con el contenido y con los contadores de la ventana. Puro. Prioridad: masivo, ráfaga, contenido. */
export function decideSpam(input: {
  text: string;
  distinctSenders: number;
  burstCount: number;
  normalDomains?: string[];
}): SpamVerdict {
  const score = contentScore(input.text, { normalDomains: input.normalDomains });
  if (
    input.distinctSenders >= SENDERS_FOR_MASS &&
    normalizeText(input.text).length >= MIN_CHARS_FOR_MASS &&
    score >= MASS_MIN_CONTENT_SCORE
  ) {
    return { spam: true, rule: "masivo", score };
  }
  if (input.burstCount >= MESSAGES_FOR_BURST) return { spam: true, rule: "rafaga", score };
  if (score >= CONTENT_THRESHOLD) return { spam: true, rule: "contenido", score };
  return { spam: false, score };
}
