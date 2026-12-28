import type { Lang } from "@/lib/languages";

/**
 * Pedido de un paquete por su duración («pacote de 7 dias e 6 noites»), que es
 * justo el texto que traen los anuncios Click-to-WhatsApp. Se resuelve por
 * código y no por el modelo: con el catálogo a la vista, el modelo llegó a
 * ofrecer «paquetes de 7 días» que en realidad eran de 8 y 9.
 *
 * Todo aquí es puro: el turno decide qué hacer con el resultado.
 */

export type Duration = { days: number; nights: number | null };

export type MatchableItem = { id: string; title: string };

export type DurationMatch<T extends MatchableItem> = {
  requested: Duration;
  /** Archivos con esa duración, en el idioma del cliente si los hay. */
  exact: T[];
  /** Sin coincidencia exacta: los de duración más parecida. */
  nearest: T[];
};

const WORD_NUMBERS: Record<string, number> = {
  dos: 2, dois: 2, two: 2, tres: 3, three: 3, cuatro: 4, quatro: 4, four: 4, cinco: 5, five: 5,
  seis: 6, six: 6, siete: 7, sete: 7, seven: 7, ocho: 8, oito: 8, eight: 8, nueve: 9, nove: 9,
  nine: 9, diez: 10, dez: 10, ten: 10,
};

const NUM = `(\\d{1,2}|${Object.keys(WORD_NUMBERS).join("|")})`;
const DAY = "(?:dias?|days?)";
const NIGHT = "(?:noches?|noites?|nights?)";

const PAIR = new RegExp(`\\b${NUM}[\\s-]*${DAY}[\\s,/&+y-]*(?:e|y|and|con|com|with)?\\s*${NUM}[\\s-]*${NIGHT}\\b`);
const SHORT = /\b(\d{1,2})\s*d\s*[-/ ]?\s*(\d{1,2})\s*n\b/;
const SINGLE = new RegExp(`\\b${NUM}[\\s-]*${DAY}\\b`, "g");

/** Palabras que convierten «7 días» en un pedido de programa. */
const PRODUCT =
  /\b(paquetes?|pacotes?|packages?|itinerarios?|itinerary|itineraries|roteiros?|programas?|programs?|tours?|treks?|trilhas?|planes|plan|plano|excursion(?:es)?|excurs(?:ao|oes))\b/;
/** «en 7 días», «hace 7 días», «de 4 a 7 días»: plazo o rango, no un programa. */
const NOT_A_LENGTH =
  /(?:\b(?:en|em|in|dentro de|hace|ha|faz|daqui a|within|after|tras|proximos?|next|ultimos?|last)\s*|\d\s*(?:a|-|o|ou|or|to|y|e)\s*)$/;

function fold(text: string): string {
  return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

function toNumber(raw: string): number {
  return WORD_NUMBERS[raw] ?? Number(raw);
}

/** Duración que dice un título: «Pacote Cusco 7D-6N», «7 días / 6 noches». */
export function durationOf(title: string): Duration | null {
  const text = fold(title);
  const m = text.match(SHORT) ?? text.match(PAIR);
  return m ? { days: toNumber(m[1]!), nights: toNumber(m[2]!) } : null;
}

/** Duración que PIDE un mensaje, o null si no pide un programa con duración. */
export function requestedDuration(message: string): Duration | null {
  const text = fold(message);
  const pair = text.match(SHORT) ?? text.match(PAIR);
  if (pair) return { days: toNumber(pair[1]!), nights: toNumber(pair[2]!) };
  if (!PRODUCT.test(text)) return null;
  const found = [...text.matchAll(SINGLE)].filter((m) => !NOT_A_LENGTH.test(text.slice(0, m.index)));
  const days = [...new Set(found.map((m) => toNumber(m[1]!)))];
  // Dos duraciones distintas en un mensaje: que lo resuelva la conversación.
  return days.length === 1 && days[0]! >= 2 ? { days: days[0]!, nights: null } : null;
}

/** Idioma que declara el título («… — Português»). Null si no lo dice. */
export function languageOf(title: string): Lang | null {
  const text = fold(title);
  if (/\bportugues\b/.test(text)) return "pt";
  if (/\b(english|ingles)\b/.test(text)) return "en";
  if (/\b(espanol|spanish)\b/.test(text)) return "es";
  return null;
}

/** Los del idioma del cliente; si no hay, los que no declaran idioma; si no, el principal. */
function inLanguage<T extends MatchableItem>(items: T[], language: Lang, primary: Lang): T[] {
  for (const wanted of [language, null, primary]) {
    const found = items.filter((it) => languageOf(it.title) === wanted);
    if (found.length > 0) return found;
  }
  return items;
}

const STOP = new Set(["para", "con", "com", "the", "and", "los", "las", "dias", "dia", "days", "noches", "noites", "nights", "full", "day"]);
const PACKAGE = /\b(paquetes?|pacotes?|packages?)\b/;

function words(text: string): Set<string> {
  return new Set(fold(text).match(/[a-z]{3,}/g)?.filter((w) => !STOP.has(w) && !PACKAGE.test(w)) ?? []);
}

/** Entre varios de igual duración, los que mejor calzan con lo que escribió. */
function narrow<T extends MatchableItem>(items: T[], message: string): T[] {
  if (items.length < 2) return items;
  const asked = words(message);
  const scored = items.map((it) => ({ it, hits: [...words(it.title)].filter((w) => asked.has(w)).length }));
  const best = Math.max(...scored.map((s) => s.hits));
  let left = best > 0 ? scored.filter((s) => s.hits === best).map((s) => s.it) : items;
  if (left.length > 1 && PACKAGE.test(fold(message))) {
    const packages = left.filter((it) => PACKAGE.test(fold(it.title)));
    if (packages.length > 0) left = packages;
  }
  return left;
}

export function matchByDuration<T extends MatchableItem>(
  items: T[],
  message: string,
  language: Lang,
  primary: Lang
): DurationMatch<T> | null {
  const requested = requestedDuration(message);
  if (!requested) return null;
  const timed = items.flatMap((it) => {
    const duration = durationOf(it.title);
    return duration ? [{ it, duration }] : [];
  });
  // Un catálogo sin duraciones (un estudio contable, una imprenta) no opina.
  if (timed.length === 0) return null;

  const same = timed.filter(
    ({ duration }) =>
      duration.days === requested.days && (requested.nights === null || duration.nights === requested.nights)
  );
  if (same.length > 0) {
    return { requested, exact: narrow(inLanguage(same.map((s) => s.it), language, primary), message), nearest: [] };
  }
  const gap = Math.min(...timed.map(({ duration }) => Math.abs(duration.days - requested.days)));
  const near = timed.filter(({ duration }) => Math.abs(duration.days - requested.days) === gap).map((s) => s.it);
  return { requested, exact: [], nearest: inLanguage(near, language, primary) };
}

/**
 * ¿El mensaje es SOLO el pedido del programa (el texto del anuncio)? Entonces
 * el archivo sale sin pasar por el modelo. Si además pregunta algo (precio,
 * fechas, personas), contesta el modelo y el archivo va igual.
 */
export function isPlainRequest(message: string): boolean {
  const text = fold(message);
  if (text.length > 220 || text.includes("?")) return false;
  return !/\b(precios?|precos?|prices?|cuestan?|custam?|costs?|cuanto|quanto|how much|valor(?:es)?|desconto|descuento|discount|reservar|book|personas|pessoas|people|pax|ninos?|criancas?|children|kids|enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre|janeiro|fevereiro|marco|maio|junho|julho|setembro|outubro|novembro|dezembro|january|february|march|april|june|july|august|september|october|november|december)\b/.test(
    text
  );
}

/** Lo que el modelo tiene que saber de la duración pedida. */
export function renderDurationMatch(match: DurationMatch<MatchableItem> | null, sentIds: Set<string>): string | null {
  if (!match) return null;
  const { days, nights } = match.requested;
  const asked = `${days} días${nights === null ? "" : ` y ${nights} noches`}`;
  const list = (items: MatchableItem[]) => items.map((it) => `- id="${it.id}" · ${it.title}`).join("\n");
  if (match.exact.length === 1) {
    const it = match.exact[0]!;
    return sentIds.has(it.id)
      ? `DURACIÓN PEDIDA: ${asked}. Es «${it.title}», y ya se lo enviaste: no lo repitas; responde lo que pregunte.`
      : `DURACIÓN PEDIDA: ${asked}. El programa es «${it.title}»: envíalo ahora con send_product (id="${it.id}"). No ofrezcas otros programas ni preguntes cuál quiere.`;
  }
  if (match.exact.length > 1) {
    return `DURACIÓN PEDIDA: ${asked}. Hay ${match.exact.length} programas con esa duración; pregunta cuál le interesa nombrando solo estos:\n${list(match.exact)}`;
  }
  return `DURACIÓN PEDIDA: ${asked}. NO hay un archivo con esa duración. Nunca digas que otro programa dura ${days} días. Si el CONOCIMIENTO trae uno de esa duración, responde con esos datos; si no, dilo con naturalidad y ofrece lo más cercano, con su duración real:\n${list(match.nearest)}`;
}

/** El que se pidió va primero: el contenido de los archivos entra al prompt con tope. */
export function prioritize<T extends MatchableItem>(items: T[], match: DurationMatch<T> | null): T[] {
  if (!match) return items;
  const first = match.exact.length > 0 ? match.exact : match.nearest;
  const ids = new Set(first.map((it) => it.id));
  return [...first, ...items.filter((it) => !ids.has(it.id))];
}
