import type { Lang } from "@/lib/languages";

/**
 * Correcciones deterministas de redacción, después del modelo.
 *
 * El prompt pide español neutro y no mezclar idiomas, pero un modelo pequeño
 * igual escribe «¿para cuándo pensás viajar?» o «an asesor will confirm». Son
 * pocas formas, siempre las mismas: se corrigen aquí en vez de confiar en que
 * el modelo obedezca. Solo tocan palabras sueltas; nunca cambian un dato.
 */

/** Voseo → tú. Incluye la forma sin tilde que el modelo a veces escribe. */
const VOSEO: [RegExp, string][] = [
  [/\bpens[aá]s\b/gi, "piensas"],
  [/\bquer[eé]s\b/gi, "quieres"],
  [/\bten[eé]s\b/gi, "tienes"],
  [/\bpod[eé]s\b/gi, "puedes"],
  [/\bprefer[ií]s\b/gi, "prefieres"],
  [/\bven[ií]s\b/gi, "vienes"],
  [/\bsab[eé]s\b/gi, "sabes"],
  [/\bviaj[aá]s\b/gi, "viajas"],
  [/\bnecesit[aá]s\b/gi, "necesitas"],
  [/\bbusc[aá]s\b/gi, "buscas"],
  [/\bcontame\b/gi, "cuéntame"],
  [/\bdecime\b/gi, "dime"],
  [/\bavisame\b/gi, "avísame"],
  [/\bfijate\b/gi, "fíjate"],
  [/\bescribime\b/gi, "escríbeme"],
  [/\bconfirmame\b/gi, "confírmame"],
  [/\bmir[aá]\b(?=[,:!])/gi, "mira"],
];

/**
 * Formas sin tilde que SÍ existen en español de tú o son otra palabra: no se
 * tocan aunque la regla de arriba las alcance ("tú viajas", "tú buscas").
 */
const VALID_UNACCENTED = new Set(["viajas", "necesitas", "buscas", "sabes", "mira"]);

function keepCase(original: string, replacement: string): string {
  return original[0] === original[0]?.toUpperCase()
    ? replacement.charAt(0).toUpperCase() + replacement.slice(1)
    : replacement;
}

export function neutralizeVoseo(text: string): string {
  let out = text;
  for (const [pattern, replacement] of VOSEO) {
    out = out.replace(pattern, (match) =>
      VALID_UNACCENTED.has(match.toLowerCase()) ? match : keepCase(match, replacement)
    );
  }
  return out;
}

/** Palabras del español del negocio que se cuelan en una respuesta traducida. */
const LEAKS: Partial<Record<Lang, [RegExp, string][]>> = {
  en: [
    [/\basesor(?:a)?\b/gi, "advisor"],
    [/\basesor[ea]s\b/gi, "advisors"],
  ],
  pt: [
    [/\basesor(?:a)?\b/gi, "consultor"],
    [/\basesor[ea]s\b/gi, "consultores"],
    [/\bdatos de pago\b/gi, "dados de pagamento"],
    [/\bdados de pago\b/gi, "dados de pagamento"],
  ],
};

export function fixLeakedTerms(text: string, language: Lang): string {
  let out = text;
  for (const [pattern, replacement] of LEAKS[language] ?? []) {
    out = out.replace(pattern, (match) => keepCase(match, replacement));
  }
  return out;
}

/** ¿El negocio pidió expresamente hablar de vos? Entonces no se corrige. */
export function wantsVoseo(profile: { tone?: string | null; instructions?: string | null }): boolean {
  return /\bvos(?:eo)?\b/i.test(`${profile.tone ?? ""}\n${profile.instructions ?? ""}`);
}

/** La corrección que toca según idioma y trato. */
export function polishWording(
  text: string,
  ctx: { language: Lang; formality: string; voseo: boolean }
): string {
  if (ctx.language === "es") return ctx.formality === "tu" && !ctx.voseo ? neutralizeVoseo(text) : text;
  return fixLeakedTerms(text, ctx.language);
}
