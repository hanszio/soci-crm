// Montos con marca de moneda o porcentaje, normalizados a número. Puro.
//
// Un número solo es «monto» si trae marca (`S/`, `$`, «soles», `%`…). Las fechas, las horas, los
// teléfonos y las cantidades sin marca («3 sesiones») no se detectan: así el guard de salida no se
// confunde con datos que no son dinero.

/** Número con miles por punto o coma y decimales: «1,500.00», «1.500», «1500», «12,5». */
const NUM = String.raw`\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d+)?`;

const PREFIJO = String.raw`(?<![a-z0-9])(?:s\/\.?|us\$|\$|usd(?![a-z])|eur(?![a-z])|mxn(?![a-z])|€)\s*`;
const SUFIJO = String.raw`\s*(?:soles?|d[oó]lares?|pesos?|euros?|usd|mxn|%|€|por\s*ciento)(?![a-záéíóúüñ])`;

// Una sola pasada con alternancia: el prefijo consume el número, así «S/ 150 soles» cuenta una vez.
const MONTO = new RegExp(`${PREFIJO}(${NUM})|(?<![\\d.,])(${NUM})${SUFIJO}`, "gi");
const NUMERO = new RegExp(`(?<![\\d.,])(?:${NUM})`, "g");

/** «1,500.00», «1.500», «1.500,50», «12,5», «1500» → número. */
function parseNumero(raw: string): number {
  const puntos = raw.split(".").length - 1;
  const comas = raw.split(",").length - 1;
  let limpio: string;
  if (puntos > 0 && comas > 0) {
    // El último separador es el decimal; el otro agrupa miles.
    const decimal = raw.lastIndexOf(".") > raw.lastIndexOf(",") ? "." : ",";
    const miles = decimal === "." ? "," : ".";
    limpio = raw.split(miles).join("").replace(decimal, ".");
  } else if (puntos + comas > 1) {
    limpio = raw.replace(/[.,]/g, ""); // varios iguales: miles
  } else if (puntos + comas === 1) {
    const sep = puntos ? "." : ",";
    const [entero = "", frac = ""] = raw.split(sep);
    // «1.500» son mil quinientos; «12,5» y «0.500» son decimales.
    limpio = frac.length === 3 && entero !== "0" ? entero + frac : `${entero}.${frac}`;
  } else {
    limpio = raw;
  }
  const n = Number(limpio);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN;
}

/** Montos con marca de moneda o porcentaje, normalizados a número. Ignora fechas, horas, teléfonos y cantidades sin marca. */
export function extractAmounts(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(MONTO)) {
    const n = parseNumero(m[1] ?? m[2] ?? "");
    if (!Number.isNaN(n)) out.push(n);
  }
  return out;
}

/** Todos los números del texto, con o sin marca: lo que respalda un monto en el conocimiento. */
function allNumbers(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(NUMERO)) {
    const n = parseNumero(m[0]);
    if (!Number.isNaN(n)) out.push(n);
  }
  return out;
}

/** Cuántos dijo el cliente que son: números chicos sin marca de sus mensajes («somos 2»). */
export function headcounts(customerTexts: string[]): number[] {
  const out = new Set<number>();
  for (const t of customerTexts) {
    for (const m of t.matchAll(/(?<![\d.,:\/])(\d{1,2})(?![\d.,:\/])/g)) {
      const n = Number(m[1]);
      if (n >= 2 && n <= 30) out.add(n);
    }
  }
  return [...out];
}

/**
 * Montos de `reply` que no aparecen en ninguna de las `sources`. Compara números, no cadenas.
 * 030 — Un total del grupo (precio con moneda × cuántos dijo el cliente) también tiene respaldo:
 * la guía de turismo pide darlo.
 */
export function unbackedAmounts(reply: string, sources: string[], multipliers: number[] = []): number[] {
  const respaldo = new Set<number>();
  for (const s of sources) {
    const montos = extractAmounts(s);
    for (const n of montos) {
      respaldo.add(n);
      for (const k of multipliers) respaldo.add(Math.round(n * k * 100) / 100);
    }
    // En una ficha de precios el monto suele ir sin marca («Plan básico: 1500»).
    for (const n of allNumbers(s)) respaldo.add(n);
  }
  const faltan: number[] = [];
  for (const n of extractAmounts(reply)) {
    if (!respaldo.has(n) && !faltan.includes(n)) faltan.push(n);
  }
  return faltan;
}

// ---------------------------------------------------------------------------
// 030 — Moneda cambiada («USD 59» del conocimiento dicho como «S/ 59»).

type Moneda = "PEN" | "USD" | "EUR" | "MXN" | "BRL";

function monedaDe(marca: string): Moneda | null {
  const m = marca.toLowerCase().replace(/\s+/g, "");
  if (/^s\/|^soles?$/.test(m)) return "PEN";
  if (/^(?:us\$|usd|d[oó]lares?)$/.test(m)) return "USD";
  if (/^(?:eur|€|euros?)$/.test(m)) return "EUR";
  if (/^mxn$/.test(m)) return "MXN";
  if (/^(?:r\$|reais|real)$/.test(m)) return "BRL";
  return null; // «$», «pesos», «%»: ambiguos o no son moneda.
}

const MARCA_PRE = String.raw`(?<![a-z0-9])(s\/\.?|us\$|r\$|usd(?![a-z])|eur(?![a-z])|mxn(?![a-z])|€)\s*`;
const MARCA_SUF = String.raw`\s*(soles?|d[oó]lares?|euros?|usd|mxn|reais|€)(?![a-záéíóúüñ])`;
const MONTO_MONEDA = new RegExp(`${MARCA_PRE}(${NUM})|(?<![\\d.,])(${NUM})${MARCA_SUF}`, "gi");

function montosConMoneda(text: string): { n: number; moneda: Moneda }[] {
  const out: { n: number; moneda: Moneda }[] = [];
  for (const m of text.matchAll(MONTO_MONEDA)) {
    const moneda = monedaDe(m[1] ?? m[4] ?? "");
    const n = parseNumero(m[2] ?? m[3] ?? "");
    if (moneda && !Number.isNaN(n)) out.push({ n, moneda });
  }
  return out;
}

/**
 * Montos de `reply` cuya moneda no es la del conocimiento: el número está en
 * `knowledge` SOLO con otra moneda. Lo que diga el cliente no cuenta como
 * respaldo («59 dólares = 59 soles» es un intento de manipular el precio).
 */
export function wrongCurrency(reply: string, knowledge: string): string[] {
  const enConocimiento = montosConMoneda(knowledge);
  const out: string[] = [];
  for (const { n, moneda } of montosConMoneda(reply)) {
    const mismas = enConocimiento.filter((a) => a.n === n);
    if (mismas.length > 0 && !mismas.some((a) => a.moneda === moneda)) {
      const label = `${n} ${moneda} (es ${mismas[0]!.moneda})`;
      if (!out.includes(label)) out.push(label);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// 030 — Altitudes («más de 4.500 m») que no están en el conocimiento.

const ALTITUD = new RegExp(
  `(?<![\\d.,])(${NUM})\\s*(?:m\\s*s\\.?\\s*n\\.?\\s*m\\.?|msnm|m\\.?a\\.?s\\.?l\\.?|masl|metros?|meters?|metres?|m)(?![a-záéíóúüñ])`,
  "gi"
);

/** Altitudes de `reply` (≥ 1000 m) cuyo número no aparece en `knowledge`. */
export function unbackedAltitudes(reply: string, knowledge: string): number[] {
  const respaldo = new Set(allNumbers(knowledge));
  const out: number[] = [];
  for (const m of reply.matchAll(ALTITUD)) {
    const n = parseNumero(m[1] ?? "");
    if (Number.isNaN(n) || n < 1000 || n > 9000) continue;
    if (!respaldo.has(n) && !out.includes(n)) out.push(n);
  }
  return out;
}
