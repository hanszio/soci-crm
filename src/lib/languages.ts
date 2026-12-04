/**
 * 021 — Idiomas en que atiende el agente de una empresa.
 *
 * El primero de la lista es el idioma PRINCIPAL: en él están escritas las
 * instrucciones, las fichas y las frases propias del negocio. Los demás se
 * atienden traduciendo: el modelo redacta en el idioma del cliente y las
 * frases fijas salen de las variantes de fábrica de ese idioma.
 */
export const LANGUAGES = ["es", "en", "pt"] as const;
export type Lang = (typeof LANGUAGES)[number];

export const LANGUAGE_LABEL: Record<Lang, string> = {
  es: "Español",
  en: "Inglés",
  pt: "Portugués",
};

/** Cómo se nombra el idioma dentro del prompt (que está en español). */
export const LANGUAGE_IN_PROMPT: Record<Lang, string> = {
  es: "español neutro",
  en: "inglés",
  pt: "portugués de Brasil",
};

export function isLang(v: unknown): v is Lang {
  return typeof v === "string" && (LANGUAGES as readonly string[]).includes(v);
}

/** Lista limpia: sin repetidos ni valores ajenos; vacía ⇒ solo español. */
export function normalizeLanguages(raw: unknown): Lang[] {
  const out: Lang[] = [];
  if (Array.isArray(raw)) {
    for (const v of raw) if (isLang(v) && !out.includes(v)) out.push(v);
  }
  return out.length > 0 ? out : ["es"];
}
