// 030 — Horarios de la ficha equivocada. Puro: sin base de datos ni red.
//
// El caso real: preguntaron por «cuatrimoto a Maras y Moray» y el agente ofreció el turno de tarde
// del tour de la Laguna Piuray, que sí lo tiene. Revisar contra TODO el conocimiento no lo detecta
// (esas horas existen); hay que revisar contra la ficha del tour del que se está hablando.
//
// Cómo se elige la ficha: por las palabras distintivas de su pregunta («moray», «piuray»…) que
// aparecen en lo último de la conversación. Solo cuenta un ganador claro; sin él, no se revisa.

const SIN_ACENTOS = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "");

/** Palabras de un título de ficha que no distinguen un tour de otro. */
const GENERICAS = new Set([
  "tour", "tours", "full", "day", "dias", "dia", "noche", "noches", "precio", "precios", "horario",
  "horarios", "itinerario", "itinerarios", "incluye", "que", "como", "cual", "cuales", "para", "desde",
  "hasta", "con", "del", "los", "las", "una", "uno", "por", "sus", "este", "esta", "tienen", "ofrecen",
  "tipos", "hay", "trekking", "caminata", "visita", "excursion", "laguna", "lagunas", "valle",
]);

/** Palabras distintivas de un texto (≥ 4 letras, sin genéricas), en singular aproximado. */
function palabras(text: string): Set<string> {
  const out = new Set<string>();
  for (const w of SIN_ACENTOS(text).match(/[a-z]{4,}/g) ?? []) {
    if (GENERICAS.has(w)) continue;
    out.add(w.endsWith("s") ? w.slice(0, -1) : w);
  }
  return out;
}

export type Ficha = { question: string | null; answer: string | null };

/**
 * La ficha de la que se está hablando: la que más palabras distintivas de su pregunta comparte
 * con `context` (lo último del cliente y la respuesta). Puntaje ≥ 2 (una palabra única vale 2) y ventaja clara.
 */
export function focusFicha(fichas: Ficha[], context: string[]): Ficha | null {
  const vistas = palabras(context.join(" "));
  const candidatas = fichas.filter((f) => f.question && f.answer);
  // Una palabra que solo tiene una ficha («piuray») la identifica sola: vale doble.
  const frecuencia = new Map<string, number>();
  for (const f of candidatas) for (const w of palabras(f.question!)) frecuencia.set(w, (frecuencia.get(w) ?? 0) + 1);
  let best: Ficha | null = null;
  let bestScore = 0;
  let second = 0;
  for (const f of candidatas) {
    let score = 0;
    for (const w of palabras(f.question!)) if (vistas.has(w)) score += frecuencia.get(w) === 1 ? 2 : 1;
    if (score > bestScore) {
      second = bestScore;
      bestScore = score;
      best = f;
    } else if (score > second) {
      second = score;
    }
  }
  return best && bestScore >= 2 && bestScore > second ? best : null;
}

/**
 * Horas del texto como minutos en reloj de 12 h («1:00 p.m.» y «13:00» → 60; «6:40» → 400).
 * Sin sufijo solo cuenta con minutos («6:40»), para no tomar «2 personas» por una hora.
 */
export function extractTimes(text: string): number[] {
  const t = SIN_ACENTOS(text);
  const out: number[] = [];
  const re = /(?<![\d:])(\d{1,2})(?::(\d{2}))?\s*(a\.?\s?m\.?|p\.?\s?m\.?|hrs?\b|horas?\b|h\b)?/g;
  for (const m of t.matchAll(re)) {
    const [, hh, mm, suf] = m;
    if (!mm && !suf) continue;
    if (suf && /^hora/.test(suf) && !mm) continue; // «6 horas» es duración
    const h = Number(hh);
    const min = mm ? Number(mm) : 0;
    if (h > 23 || min > 59) continue;
    const key = (h % 12) * 60 + min;
    if (!out.includes(key)) out.push(key);
  }
  return out;
}

/**
 * Horas de `reply` que no están en la ficha en foco ni las dijo el cliente. Vacío si no hay ficha
 * en foco o la respuesta no da horas.
 */
export function foreignTimes(reply: string, focus: Ficha | null, customerTexts: string[]): number[] {
  if (!focus) return [];
  const own = new Set([
    ...extractTimes(`${focus.question ?? ""}\n${focus.answer ?? ""}`),
    ...customerTexts.flatMap(extractTimes),
  ]);
  return extractTimes(reply).filter((t) => !own.has(t));
}

export const formatTime = (key: number) => `${Math.floor(key / 60) || 12}:${String(key % 60).padStart(2, "0")}`;
