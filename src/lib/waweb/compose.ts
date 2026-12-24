/**
 * Armado del texto de una campaña de WhatsApp Web. Módulo puro (sin base ni
 * Node): lo usan el servidor al reclamar un destinatario y la vista previa.
 *
 * - Spintax `{hola|buenas}`, anidable. `\{`, `\}`, `\|` y `\\` son literales.
 * - Variables `{{nombre}}`, `{{primer_nombre}}`, `{{saludo_hora}}` y cualquier
 *   columna del CSV, sin distinguir mayúsculas, tildes, espacios ni guiones.
 * - El sorteo depende solo de la semilla: la misma semilla da el mismo texto.
 */

type Node = string | { variable: string } | { options: Node[][] };

export const BUILTIN_VARIABLES = ["nombre", "primer_nombre", "saludo_hora"] as const;

/** Marca el lugar de una variable vacía hasta limpiar los espacios que deja. */
const EMPTY = "\u0000";
const VARIABLE = /\{\{\s*([^{}|\\]*?)\s*\}\}/y;

/** `Días de Viaje` y `dias_de_viaje` son la misma variable. */
export function variableKey(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "_")
    .replace(/^_+|_+$/g, "");
}

/** Nunca lanza: una llave sin cerrar se anota en `errors` y se cierra al final. */
function parse(text: string): { nodes: Node[]; errors: string[] } {
  const errors: string[] = [];
  let i = 0;

  function sequence(depth: number): Node[] {
    const nodes: Node[] = [];
    let literal = "";
    const flush = () => {
      if (literal) nodes.push(literal);
      literal = "";
    };
    while (i < text.length) {
      const ch = text[i]!;
      if (ch === "\\" && /[{}|\\]/.test(text[i + 1] ?? "")) {
        literal += text[i + 1];
        i += 2;
        continue;
      }
      if (ch === "{") {
        VARIABLE.lastIndex = i;
        const variable = VARIABLE.exec(text);
        flush();
        if (variable) {
          i += variable[0].length;
          if (variable[1]) nodes.push({ variable: variable[1] });
          else errors.push("Hay una variable vacía: {{}}");
        } else {
          i++;
          nodes.push(group(depth + 1));
        }
        continue;
      }
      if (depth > 0 && (ch === "|" || ch === "}")) break;
      if (ch === "}") errors.push("Hay una llave de cierre «}» sin abrir");
      literal += ch;
      i++;
    }
    flush();
    return nodes;
  }

  function group(depth: number): Node {
    const options = [sequence(depth)];
    while (text[i] === "|") {
      i++;
      options.push(sequence(depth));
    }
    if (text[i] === "}") i++;
    else errors.push("Hay una llave «{» sin cerrar");
    return { options };
  }

  const nodes = sequence(0);
  return { nodes, errors };
}

/**
 * Errores de una plantilla (vacío = correcta). Con `columns`, avisa también de
 * las variables que no son de fábrica ni una de esas columnas. Siempre avisa de
 * `{nombre}` con una sola llave: es spintax de una opción y saldría la palabra
 * «nombre» tal cual en vez del dato.
 */
export function validateTemplate(text: string, columns?: readonly string[]): string[] {
  const { nodes, errors } = parse(text);
  const wellFormed = errors.length === 0;
  const variables = new Set([...BUILTIN_VARIABLES, ...(columns ?? [])].map(variableKey));
  const visit = (list: Node[]): void => {
    for (const node of list) {
      if (typeof node === "string") continue;
      if ("options" in node) {
        const only = node.options.length === 1 && node.options[0]!.length === 1 ? node.options[0]![0] : null;
        if (wellFormed && typeof only === "string" && variables.has(variableKey(only))) {
          errors.push(`¿Quisiste decir {{${only.trim()}}}? Las variables van con doble llave`);
        }
        node.options.forEach(visit);
      } else if (columns && !variables.has(variableKey(node.variable))) {
        errors.push(`Variable desconocida: {{${node.variable}}}`);
      }
    }
  };
  visit(nodes);
  return [...new Set(errors)];
}

/** PRNG determinista: hash FNV-1a de la semilla + mulberry32. */
export function seededRandom(seed: string): () => number {
  let state = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    state = Math.imul(state ^ seed.charCodeAt(i), 0x01000193);
  }
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** De 5 a 11 «buenos días», de 12 a 18 «buenas tardes», el resto «buenas noches». */
export function timeGreeting(now: Date, timezone: string): string {
  const hour = Number(
    new Intl.DateTimeFormat("en-US", { timeZone: timezone, hourCycle: "h23", hour: "2-digit" }).format(now)
  );
  if (hour >= 5 && hour < 12) return "buenos días";
  if (hour >= 12 && hour < 19) return "buenas tardes";
  return "buenas noches";
}

/** Quita lo que deja una variable vacía: «Hola {{nombre}}, …» → «Hola, …». */
function cleanEmpty(text: string): string {
  return text
    .replace(/\u0000(?:[ \t]*\u0000)+/g, EMPTY)
    .replace(/^\u0000[ \t]*(?:[,;:.][ \t]*)?/gm, "")
    .replace(/[ \t]*\u0000(?=[ \t]*(?:[,.;:!?)]|$))[ \t]*/gm, "")
    .replace(/([ \t])\u0000[ \t]*/g, "$1")
    .replace(/\u0000/g, "");
}

export type RenderInput = {
  greetings: readonly string[];
  bodies: readonly string[];
  vars: Readonly<Record<string, string>>;
  now: Date;
  timezone: string;
  seed: string;
};

export type RenderedMessage = {
  /** Siempre en una sola línea. */
  greeting: string;
  body: string;
  /** Saludo, salto de línea y cuerpo (o solo el que tenga texto). */
  text: string;
};

export function renderMessage(input: RenderInput): RenderedMessage {
  const random = seededRandom(input.seed);
  const pick = <T,>(list: readonly T[]): T | undefined => list[Math.floor(random() * list.length)];

  const vars = new Map<string, string>();
  for (const [name, value] of Object.entries(input.vars)) {
    const key = variableKey(name);
    // El valor entra como texto: unas llaves en el CSV no son spintax.
    const clean = value.replace(/\p{Cc}+/gu, " ").trim();
    if (key && !vars.get(key)) vars.set(key, clean);
  }
  if (!vars.get("primer_nombre")) {
    vars.set("primer_nombre", vars.get("nombre")?.split(/\s+/)[0] ?? "");
  }
  vars.set("saludo_hora", timeGreeting(input.now, input.timezone));

  const expand = (nodes: Node[]): string =>
    nodes
      .map((node) => {
        if (typeof node === "string") return node;
        if ("options" in node) return expand(pick(node.options) ?? []);
        return vars.get(variableKey(node.variable)) || EMPTY;
      })
      .join("");
  const render = (template: string | undefined) =>
    cleanEmpty(expand(parse((template ?? "").replaceAll(EMPTY, "")).nodes)).trim();

  const greeting = render(pick(input.greetings)).replace(/\s*\n\s*/g, " ");
  const body = render(pick(input.bodies));
  return { greeting, body, text: [greeting, body].filter(Boolean).join("\n") };
}
