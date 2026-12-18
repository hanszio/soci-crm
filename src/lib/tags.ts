/**
 * 027 — Etiquetas de contacto. Se guardan en minúsculas, sin espacios de más
 * y sin repetir: así el filtro (`tags && array[...]`) no depende de cómo las
 * escribió cada quien.
 */

export const MAX_TAGS = 30;
export const MAX_TAG_LEN = 40;

/** Etiquetas que pone la importación de leads (027). */
export const TAG_FORMULARIO = "formulario";
export const TAG_SEGUIMIENTO = "seguimiento";

export function normalizeTag(raw: string): string | null {
  const t = raw.trim().replace(/\s+/g, " ").toLowerCase().slice(0, MAX_TAG_LEN).trim();
  return t || null;
}

export function normalizeTags(raw: readonly string[] | null | undefined): string[] {
  const out: string[] = [];
  for (const r of raw ?? []) {
    const t = normalizeTag(r);
    if (t && !out.includes(t)) out.push(t);
    if (out.length >= MAX_TAGS) break;
  }
  return out;
}

/** `?tags=formulario,seguimiento` → lista limpia (vacía = sin filtro). */
export function parseTagsParam(raw: string | null | undefined): string[] {
  return normalizeTags((raw ?? "").split(","));
}
