/**
 * 021 — En qué idioma escribe el cliente. Puro y sin modelo: palabras
 * frecuentes de cada idioma y un par de señales de escritura (¿, ñ, ã, ç).
 *
 * Decide solo cuando hay ventaja clara. Con un «ok», un número o un nombre
 * propio devuelve null, y quien llama conserva el idioma que la conversación
 * ya traía: el idioma es pegajoso, no cambia por un mensaje ambiguo.
 */
import { type Lang } from "@/lib/languages";

const WORDS: Record<Lang, string> = {
  es:
    "hola buenas buenos dias tardes noches gracias quiero quisiera necesito puedo puede pueden tienen tiene hay cuanto cuanta cuantos cuesta precio " +
    "cual cuales donde cuando como que para por con sin una unos unas los las del el es son esta estan estoy somos soy mi mis su sus nos me te se " +
    "pero porque tambien muy mas y o de en al lo le si no informacion info personas fecha viaje salida incluye reservar quiero saber favor " +
    "ustedes usted nosotros ellos desde hasta entre sobre hacer tengo tenemos vamos ir mañana hoy semana mes dias dia noche",
  en:
    "hello hi hey good morning afternoon evening thanks thank you please want would like need can could do does did is are am was were have has had " +
    "how much many what which where when why who the a an and or of in on at to for with without from about this that these those there it its " +
    "my your our their we they he she i me us them be been will price cost tour trip book booking available people date day days night information " +
    "info know tell send looking interested not no yes any some more very also but because",
  pt:
    "ola oi bom boa dia tarde noite obrigado obrigada quero queria gostaria preciso posso pode podem tem ha quanto quanta quantos custa preco " +
    "qual quais onde quando como que para por com sem um uma uns umas os as do da dos das no na nos nas ao aos e ou de em o a eh sao esta estao estou " +
    "somos sou meu minha meus minhas seu sua nos me te se mas porque tambem muito mais nao sim informacao informacoes pessoas data viagem saida inclui " +
    "reservar saber favor voce voces eles desde ate entre sobre fazer tenho temos vamos ir amanha hoje semana mes dias noites passeio",
};

const SETS: Record<Lang, Set<string>> = {
  es: new Set(WORDS.es.split(" ")),
  en: new Set(WORDS.en.split(" ")),
  pt: new Set(WORDS.pt.split(" ")),
};

/** Señales de escritura que casi no se comparten entre los tres idiomas. */
const MARKS: { lang: Lang; re: RegExp; weight: number }[] = [
  { lang: "es", re: /[¿¡ñ]/g, weight: 2 },
  { lang: "pt", re: /[ãõç]|ção|ções|nh[aeo]|lh[aeo]/g, weight: 2 },
  { lang: "en", re: /\b\w+(?:'s|'m|'re|'ve|'ll|n't)\b|\bth\w+|\w+ing\b/g, weight: 1 },
];

function strip(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "");
}

/**
 * El idioma del texto entre los `allowed`, o null si no hay ventaja clara.
 * Con un solo idioma permitido no hay nada que decidir.
 */
export function detectLanguage(text: string | null | undefined, allowed: readonly Lang[]): Lang | null {
  if (allowed.length <= 1) return allowed[0] ?? null;
  if (typeof text !== "string" || text.length === 0 || text.length > 4000) return null;
  const lower = text.toLowerCase();
  const scores: Record<Lang, number> = { es: 0, en: 0, pt: 0 };
  for (const m of MARKS) scores[m.lang] += (lower.match(m.re)?.length ?? 0) * m.weight;
  const words = strip(lower).split(/[^a-z']+/).filter((w) => w.length > 0);
  for (const w of words) {
    const hits = allowed.filter((l) => SETS[l].has(w));
    // Una palabra de un solo idioma pesa el doble que una compartida.
    for (const l of hits) scores[l] += hits.length === 1 ? 2 : 1;
  }
  const ranked = [...allowed].sort((a, b) => scores[b] - scores[a]);
  const best = ranked[0]!;
  const second = ranked[1]!;
  if (scores[best] < 2) return null;
  if (scores[best] - scores[second] < 2) return null;
  return best;
}

/**
 * Idioma del turno: el detectado en el último mensaje; si no decide, el que la
 * conversación ya traía; si no hay, el principal del negocio.
 */
export function resolveLanguage(input: {
  text: string | null | undefined;
  stored: string | null | undefined;
  allowed: readonly Lang[];
}): Lang {
  const primary = input.allowed[0] ?? "es";
  const detected = detectLanguage(input.text, input.allowed);
  if (detected) return detected;
  const stored = input.allowed.find((l) => l === input.stored);
  return stored ?? primary;
}
