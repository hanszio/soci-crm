import { normalizeForIntent } from "@/server/guard/normalize";

/**
 * 030 — Dos reglas deterministas del traspaso en modo persona.
 *
 * 1. `asksIfBot`: el cliente pregunta si habla con un bot, una IA o una
 *    persona. El agente NO contesta (ni afirma ser humano ni lo niega): la
 *    conversación pasa a la persona real, que contesta ella misma. Así la
 *    respuesta humana es de verdad humana.
 * 2. `handoffTopic`: de qué trata un traspaso, para la notificación de la
 *    extensión (cotización, descuento, pago/operaciones…).
 *
 * Corren sobre el texto normalizado (minúsculas, sin acentos).
 */

const MAX_LEN = 600;

const BOT_QUESTION: readonly RegExp[] = [
  // es
  String.raw`\b(?:eres|sos|es|estoy hablando con|hablo con|me contesta|me responde|me atiende)\s+(?:un|una|el|la)?\s*(?:bot|robot|ia|inteligencia artificial|maquina|chatbot|asistente virtual|programa|contestadora)\b`,
  String.raw`\b(?:bot|robot|ia|chatbot|maquina)\s+o\s+(?:una\s+)?(?:persona|humano|humana|real)\b`,
  String.raw`\b(?:persona|humano|humana)\s+o\s+(?:un\s+|una\s+)?(?:bot|robot|ia|chatbot|maquina)\b`,
  String.raw`\b(?:eres|sos|es usted)\s+(?:una\s+)?(?:persona|humano|humana)\s+(?:real|de verdad)\b`,
  String.raw`\b(?:eres|sos|es usted)\s+real\b`,
  String.raw`\bes (?:un|una) (?:bot|ia|robot|respuesta automatica)\b`,
  String.raw`\b(?:respuestas?|mensajes?) automatic[oa]s?\?`,
  // en
  String.raw`\b(?:are you|is this|am i (?:talking|chatting|speaking) (?:to|with))\s+(?:a|an)?\s*(?:bot|robot|ai|chatbot|machine|real person|human|automated)\b`,
  String.raw`\b(?:bot|ai|robot)\s+or\s+(?:a\s+)?(?:human|person|real)\b`,
  String.raw`\b(?:human|person)\s+or\s+(?:a\s+|an\s+)?(?:bot|ai|robot)\b`,
  // pt
  String.raw`\b(?:voce e|vc e|e voce|estou falando com|to falando com|falo com)\s+(?:um|uma|o|a)?\s*(?:bot|robo|ia|inteligencia artificial|maquina|chatbot|pessoa real|humano|humana)\b`,
  String.raw`\b(?:bot|robo|ia)\s+ou\s+(?:uma\s+)?(?:pessoa|humano|humana|real)\b`,
  String.raw`\b(?:pessoa|humano|humana)\s+ou\s+(?:um\s+)?(?:bot|robo|ia)\b`,
].map((p) => new RegExp(p, "u"));

function prepare(text: string): string | null {
  if (typeof text !== "string" || text.length === 0 || text.length > MAX_LEN) return null;
  const n = normalizeForIntent(text);
  return n === "" ? null : n.replace(/\bvc\b/gu, "voce");
}

/** El cliente pregunta si habla con un bot o con una persona. */
export function asksIfBot(text: string): boolean {
  const n = prepare(text);
  return n !== null && BOT_QUESTION.some((re) => re.test(n));
}

export const HANDOFF_TOPICS = ["bot", "hostil", "descuento", "operaciones", "cotizacion", "persona", "dato", "otro"] as const;
export type HandoffTopic = (typeof HANDOFF_TOPICS)[number];

const TOPIC_RULES: readonly [HandoffTopic, RegExp][] = [
  ["descuento", /\b(?:descuento|rebaja|precio especial|mas barato|discount|cheaper|better price|desconto|mais barato)\b/u],
  // Un pago YA hecho (no «los datos de pago», que salen en toda cotización).
  [
    "operaciones",
    /\b(?:comprobante|voucher|captura del (?:pago|deposito|yape)|ya (?:te |le |les )?(?:pague|pago|pagamos|deposite|deposito|depositamos|transferi|transfirio|transferimos|yapee|yapeo|hice el (?:pago|deposito|yape))|(?:dice|indica|afirma|asegura|menciona|reporta|informa) (?:que )?(?:ya )?(?:pago|deposito|transfirio|yapeo|haber pagado|haber depositado)|pago (?:realizado|hecho|por yape|por plin)|(?:realizo|hizo|envio|mando) el (?:pago|deposito|adelanto|yape)|(?:already|just) paid|i (?:have )?(?:paid|sent the (?:deposit|payment))|ja paguei|ja fiz o (?:pagamento|pix)|comprovante)\b/u,
  ],
  [
    "cotizacion",
    /\b(?:cotiza|presupuesto|reserv|book|quote|orcamento|cotacao|formulario|precio|price|pricing|preco)\w*|\b(?:cuanto (?:cuesta|sale|seria|es|cobran)|how much|quanto (?:custa|fica|e|sai))\b/u,
  ],
  ["persona", /\b(?:hablar con|persona real|alguien real|talk to|speak to|falar com)\b/u],
  ["dato", /\b(?:confirm|revis|verific|averigu|check|disponibilidad|availability|disponibilidade)\w*/u],
];

/**
 * De qué trata el traspaso. `reason` es el motivo del sistema; `text`, el
 * reporte y lo último del cliente. El orden importa: un descuento o un pago
 * hecho ganan a una cotización.
 */
export function handoffTopic(reason: string, text: string): HandoffTopic {
  if (reason === "pregunta_bot") return "bot";
  if (reason === "cliente") return "persona";
  if (reason === "hostilidad") return "hostil";
  return topicOf(text) ?? "otro";
}

/**
 * El tema de un traspaso en un chat con historia: manda lo último que dijo el
 * cliente; el reporte (que acumula pedidos viejos) solo desempata.
 */
export function handoffTopicFor(reason: string, summary: string | null, customerTexts: string[]): HandoffTopic {
  const fixed = handoffTopic(reason, "");
  if (fixed !== "otro") return fixed;
  return topicOf(customerTexts.slice(-3).join("\n")) ?? topicOf(summary ?? "") ?? "otro";
}

function topicOf(text: string): HandoffTopic | null {
  // «No hay cotización ni pago pendiente» no es un tema: se quita lo negado.
  const n = normalizeForIntent(text.slice(0, 4000)).replace(/\bno (?:hay|hubo|pidio|pide|tiene|quiere)\b[^.\n]*/gu, " ");
  for (const [topic, re] of TOPIC_RULES) if (re.test(n)) return topic;
  return null;
}
