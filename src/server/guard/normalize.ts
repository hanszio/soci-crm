/**
 * 020 — Normalización de texto para los detectores de intención.
 * Pura: sin base de datos, sin red, sin estado.
 */

const PROTEGE_ENIE = ""; // área de uso privado: no aparece en texto real

/**
 * Minúsculas, sin acentos (conserva la ñ), espacios colapsados, sin
 * caracteres de control ni de ancho cero.
 */
export function normalizeForIntent(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\t\n\v\f\r]/g, " ")
    .replace(/[\p{Cc}\p{Cf}]/gu, "") // control y formato (ancho cero, guion blando, marcas bidi)
    .normalize("NFC")
    .replace(/ñ/g, PROTEGE_ENIE)
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(new RegExp(PROTEGE_ENIE, "g"), "ñ")
    .replace(/\s+/gu, " ")
    .trim();
}
