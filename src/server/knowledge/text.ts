/**
 * 019 — Texto en español para la búsqueda léxica: normalizar, partir en
 * palabras y reducirlas a una raíz aproximada. Todo PURO: la calidad de la
 * recuperación se prueba con tests unitarios, sin base de datos ni red.
 *
 * No es un analizador lingüístico: es lo justo para que "declaraciones",
 * "declaración" y "declaracion" (WhatsApp casi nunca lleva tildes) caigan en
 * la misma raíz, y para que "¿cuánto cobran?" encuentre "honorarios".
 */

/** minúsculas, sin tildes ni diéresis; la ñ se conserva (año ≠ ano). */
export function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/ñ/g, "\u0001")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\u0001/g, "ñ");
}

const STOPWORDS = new Set(
  (
    "a al algo algun alguna algunas alguno algunos ante antes aqui asi aun aunque cada como con contra cual cuales " +
    "de del desde durante e el ella ellas ello ellos en entre era eran eres es esa esas ese eso esos esta estaba estan " +
    "estar estas este esto estos fue fueron ha han has hasta hay la las le les lo los mas me mi mis mucha muchas mucho " +
    "muchos muy nada ni no nos nosotros o os otra otras otro otros para pero poco por porque que quien quienes se sea " +
    "ser si sin sobre son soy su sus tambien tanto te ti tu tus un una unas uno unos usted ustedes y ya yo " +
    // Relleno de chat: saluda o enmarca, no dice de qué trata la pregunta.
    "hola buenas buenos buen dia dias tarde tardes noche noches gracias favor porfa porfavor ok oye disculpe disculpa " +
    "quiero quisiera queria necesito saber consulta consultar pregunta preguntar decir dime digame informacion info " +
    "tienen tiene tengo puede pueden puedo podria podrian hacen hace hacer seria " +
    // Acuses: cierran un tema, no abren una búsqueda.
    "listo lista perfecto genial excelente entendido okey okay dale bueno bien claro"
  ).split(" ")
);

/**
 * Sufijos de derivación, de mayor a menor. Reducir de más es aceptable aquí:
 * BM25 trae candidatos y, con Jev encendido, cada uno se juzga después.
 */
const DERIVED = [
  "amientos", "imientos", "amiento", "imiento",
  "aciones", "iciones", "uciones", "acion", "icion", "ucion",
  "adores", "adoras", "adora", "ador",
  "idades", "idad", "mente",
  "ables", "ibles", "able", "ible",
  "istas", "ista",
  "ando", "iendo", "ados", "adas", "idos", "idas", "ado", "ada", "ido", "ida",
  "arias", "arios", "aria", "ario",
];
const VERB_ENDINGS = ["an", "en", "ar", "er", "ir"];
const MIN_STEM = 3;

/** Raíz aproximada: derivación, luego plural, luego terminación verbal o vocal final. */
export function stem(word: string): string {
  if (word.length <= MIN_STEM || /\d/.test(word)) return word;
  for (const suffix of DERIVED) {
    if (word.endsWith(suffix) && word.length - suffix.length >= MIN_STEM) {
      return word.slice(0, word.length - suffix.length);
    }
  }
  let out = word;
  if (out.endsWith("es") && out.length - 2 >= MIN_STEM) out = out.slice(0, -2);
  else if (out.endsWith("s") && out.length - 1 >= MIN_STEM) out = out.slice(0, -1);
  if (out.length <= MIN_STEM) return out;
  for (const ending of VERB_ENDINGS) {
    if (out.endsWith(ending) && out.length - ending.length >= MIN_STEM + 1) {
      return out.slice(0, out.length - ending.length);
    }
  }
  if (/[aeo]$/.test(out) && out.length - 1 >= MIN_STEM) out = out.slice(0, -1);
  return out;
}

/** Palabras con contenido, ya normalizadas y reducidas. */
/** "E.I.R.L." y "S.A.C." se buscan como se escriben en un chat: "eirl", "sac". */
const DOTTED_ACRONYM = /(?<![a-z0-9ñ])(?:[a-zñ]\.){2,}/g;

/** Palabras sueltas, ya normalizadas, sin vacías. */
export function words(text: string): string[] {
  return normalize(text)
    .replace(DOTTED_ACRONYM, (m) => m.replace(/\./g, ""))
    .split(/[^a-z0-9ñ]+/)
    .filter((w) => w.length >= 2 && !STOPWORDS.has(w));
}

/**
 * Las raíces de una palabra. Casi siempre una; dos cuando termina como un
 * verbo en "nosotros" ("necesitamos", "ofrecemos"): los sitios hablan así y
 * el cliente pregunta "necesito", "ofrecen". Sin diccionario no se sabe si
 * "préstamos" es verbo o sustantivo, así que se guardan las dos lecturas.
 */
export function stems(word: string): string[] {
  const base = stem(word);
  // Raíz de 5 letras o más: "reclamos" y "extremos" no son verbos.
  const verb = word.match(/^(.{5,})[aei]mos$/)?.[1];
  return verb && verb !== base ? [base, verb] : [base];
}

export function tokenize(text: string): string[] {
  return words(text).flatMap(stems);
}

/**
 * Familias de palabras con las que la gente pregunta lo mismo. Solo amplían la
 * CONSULTA (con menos peso que lo que el cliente escribió): "cuánto cobran"
 * también busca "honorarios", "precio", "tarifa". Son del comercio en general,
 * no de un rubro.
 */
const CONCEPTS: string[][] = [
  ["precio", "precios", "costo", "costos", "cuesta", "cuestan", "cobran", "cobra", "cobro", "vale", "valen", "tarifa", "tarifas", "honorarios", "honorario", "cotizacion", "presupuesto", "pagar", "cuanto"],
  ["donde", "ubicacion", "ubicados", "ubicado", "direccion", "queda", "quedan", "local", "oficina", "sede", "sedes", "llegar", "encuentran"],
  ["horario", "horarios", "atienden", "atencion", "abren", "cierran", "abierto", "hora", "horas"],
  ["telefono", "numero", "celular", "correo", "email", "whatsapp", "contacto", "contactar", "llamar"],
  ["requisitos", "requisito", "documentos", "documento", "papeles", "piden"],
  // Sin "trabajan": su raíz es la de "trabajadores" y traía servicios a preguntas de planilla.
  ["servicios", "servicio", "ofrecen", "dedican", "brindan"],
].map((group) => [...new Set(group.map((w) => stem(normalize(w))))]);

const CONCEPT_OF = new Map<string, string[]>();
for (const group of CONCEPTS) for (const term of group) CONCEPT_OF.set(term, group);

export type QueryTerm = { term: string; weight: number };

/** Peso de un término agregado por familia frente a uno que el cliente escribió. */
const EXPANSION_WEIGHT = 0.4;

/** La consulta como términos con peso: lo escrito vale 1; lo ampliado, menos. */
export function queryTerms(text: string): QueryTerm[] {
  const weights = new Map<string, number>();
  // "cuanto" y "donde" no dicen nada como palabra, pero delatan la familia.
  const raw = normalize(text)
    .replace(DOTTED_ACRONYM, (m) => m.replace(/\./g, ""))
    .split(/[^a-z0-9ñ]+/)
    .filter((w) => w.length >= 2);
  for (const word of raw) {
    const term = stem(word);
    const family = CONCEPT_OF.get(term);
    if (!STOPWORDS.has(word) && !(family && (word === "cuanto" || word === "donde"))) {
      for (const t of stems(word)) weights.set(t, 1);
    }
    if (family) {
      for (const sibling of family) {
        if (!weights.has(sibling)) weights.set(sibling, EXPANSION_WEIGHT);
      }
    }
  }
  return [...weights].map(([term, weight]) => ({ term, weight }));
}

/** ¿Cuántas palabras con contenido trae el texto? (un "y eso?" no trae ninguna). */
export function contentWordCount(text: string): number {
  return new Set(words(text).map(stem)).size;
}
