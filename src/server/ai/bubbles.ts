/**
 * 022 — Ritmo humano: una respuesta larga sale en 1 a 3 mensajes cortos, con
 * una pausa entre ellos, como escribe una persona por WhatsApp.
 *
 * Piezas puras (sin base de datos ni red). La entrega vive en
 * `server/jobs/bubbles.ts`: cada mensaje pendiente es un trabajo de la cola,
 * así que la pausa no bloquea al trabajador y sobrevive a un redeploy.
 *
 * Lo que NO se parte: respuestas cortas, listas (horarios, pasos), y nada en
 * mitad de una frase, un monto, un enlace o una abreviatura.
 */

/** Por debajo de esto la respuesta ya es un mensaje de chat: sale entera. */
export const SPLIT_MIN_CHARS = 220;
export const MAX_BUBBLES = 3;
/** Un mensaje más corto que esto se pega al vecino: un "Claro." suelto es ruido. */
const MIN_BUBBLE_CHARS = 60;

const LIST_LINE = /^\s*(?:[-•*·]|\d{1,2}[.)])\s+/;
/** Abreviaturas tras las que un punto no cierra frase. */
const ABBREVIATIONS = new Set([
  "av", "jr", "sr", "sra", "srta", "dr", "dra", "ud", "uds", "aprox", "tel", "núm", "num", "no", "nro",
  "etc", "ej", "pág", "pag", "mr", "mrs", "ms", "st", "vs", "approx", "inc",
]);

function isList(paragraph: string): boolean {
  const lines = paragraph.split("\n").filter((l) => l.trim().length > 0);
  return lines.length > 1 && lines.filter((l) => LIST_LINE.test(l)).length >= 2;
}

/**
 * Parte un párrafo en frases. Un corte solo vale tras `.`, `!`, `?` o `…`
 * seguido de espacio y de un inicio de frase; nunca dentro de un número
 * ("120.50" no tiene espacio; "1. 2." es numeración) ni tras una abreviatura.
 */
export function splitSentences(paragraph: string): string[] {
  const out: string[] = [];
  let start = 0;
  const re = /[.!?…]+["')\]]*\s+(?=[A-ZÁÉÍÓÚÑÜ¿¡"'(\d\p{Extended_Pictographic}])/gu;
  for (let m = re.exec(paragraph); m !== null; m = re.exec(paragraph)) {
    const before = paragraph.slice(start, m.index);
    const lastWord = (before.match(/([\p{L}\d]+)$/u)?.[1] ?? "").toLowerCase();
    const endsWithDot = paragraph[m.index] === ".";
    const nextChar = paragraph[m.index + m[0].length] ?? "";
    // "Av. El Sol" no cierra frase; "4. 5 días" tampoco (numeración o decimal mal escrito).
    if (endsWithDot && (ABBREVIATIONS.has(lastWord) || (/^\d+$/.test(lastWord) && /\d/.test(nextChar)))) continue;
    out.push(paragraph.slice(start, m.index + m[0].length).trim());
    start = m.index + m[0].length;
  }
  const rest = paragraph.slice(start).trim();
  if (rest) out.push(rest);
  return out;
}

/** Junta piezas vecinas hasta dejar como mucho `max`, lo más parejas posible. */
function pack(pieces: string[], max: number, joiner: string, minChars = MIN_BUBBLE_CHARS): string[] {
  const groups = pieces.map((p) => p);
  const merge = (i: number) => {
    groups.splice(i, 2, `${groups[i]}${joiner}${groups[i + 1]}`);
  };
  // Primero lo demasiado corto, pegado a su vecino más corto.
  for (let i = 0; i < groups.length && groups.length > 1; ) {
    if ((groups[i] ?? "").length >= minChars) {
      i++;
      continue;
    }
    const prev = i > 0 ? (groups[i - 1] ?? "").length : Infinity;
    const next = i < groups.length - 1 ? (groups[i + 1] ?? "").length : Infinity;
    merge(prev <= next ? i - 1 : i);
    i = 0;
  }
  while (groups.length > max) {
    let best = 0;
    let bestLen = Infinity;
    for (let i = 0; i < groups.length - 1; i++) {
      const len = (groups[i] ?? "").length + (groups[i + 1] ?? "").length;
      if (len < bestLen) {
        bestLen = len;
        best = i;
      }
    }
    merge(best);
  }
  return groups;
}

/**
 * Los mensajes en que sale una respuesta. Devuelve siempre al menos uno; con
 * uno solo, la respuesta sale como antes.
 */
export function splitBubbles(text: string): string[] {
  const clean = text.trim();
  if (clean.length < SPLIT_MIN_CHARS) return [clean];
  const paragraphs = clean
    .split(/\n\s*\n+/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (paragraphs.length > 1) return pack(paragraphs, MAX_BUBBLES, "\n\n");
  const only = paragraphs[0] ?? clean;
  if (isList(only) || only.includes("\n")) return [clean];
  const sentences = splitSentences(only);
  if (sentences.length < 2) return [clean];
  return pack(sentences, Math.min(MAX_BUBBLES, clean.length > 420 ? 3 : 2), " ");
}

/**
 * 030 — Ritmo de chat (WhatsApp Web): una idea por mensaje, como escribe una
 * persona. Más fino que `splitBubbles`: parte desde respuestas cortas y deja
 * frases sueltas de una línea («Te paso los datos en un momento.»). Lo que no
 * se parte es lo mismo: listas, ni a mitad de frase, monto o abreviatura.
 */
export const CHAT_SPLIT_MIN_CHARS = 60;
export const CHAT_MAX_BUBBLES = 4;
/** Una pieza más corta que esto («Claro.», «¡Genial!») va pegada a su vecina. */
const CHAT_MIN_BUBBLE_CHARS = 20;

export function splitChatBubbles(text: string): string[] {
  const clean = text.trim();
  if (clean.length < CHAT_SPLIT_MIN_CHARS) return [clean];
  const pieces = clean
    .split(/\n\s*\n+/)
    .map((p) => p.trim())
    .filter(Boolean)
    .flatMap((p) => (isList(p) || p.includes("\n") ? [p] : splitSentences(p)));
  if (pieces.length < 2) return [clean];
  return pack(pieces, CHAT_MAX_BUBBLES, " ", CHAT_MIN_BUBBLE_CHARS);
}

/**
 * Pausa antes del siguiente mensaje: lo que tarda alguien en escribirlo, con
 * tope — el cliente ya está esperando el resto.
 */
export function bubblePauseSec(next: string, rng: () => number = Math.random): number {
  const typing = 1.5 + next.length / 45;
  const jitter = 0.85 + 0.3 * rng();
  return Math.round(Math.min(7, Math.max(2, typing * jitter)) * 10) / 10;
}

/** ¿Sigue teniendo sentido enviar lo que falta? */
export function shouldSendNextBubble(state: {
  hasNewerInbound: boolean;
  aiEnabled: boolean;
  handedOff: boolean;
}): "send" | "interrupted" | "paused" {
  if (!state.aiEnabled || state.handedOff) return "paused";
  if (state.hasNewerInbound) return "interrupted";
  return "send";
}
