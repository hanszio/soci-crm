/**
 * 028 — Etiqueta de relación de un contacto: la pone una persona y decide si
 * el agente conversa y con qué trato. Pura (sin base), para el navegador y las pruebas.
 */

export const CONTACT_RELATIONS = [
  "cliente_formal",
  "cliente_confianza",
  "cliente_amigo",
  "proveedor",
  "proveedor_amigo",
  "equipo",
  "conflicto",
  "amigo",
  "postulante",
  "difusor",
  "bloqueado",
  "familia",
] as const;
export type ContactRelation = (typeof CONTACT_RELATIONS)[number];

export const RELATION_LABEL: Record<ContactRelation, string> = {
  cliente_formal: "Cliente formal",
  cliente_confianza: "Cliente de confianza",
  cliente_amigo: "Cliente-amigo",
  proveedor: "Proveedor",
  proveedor_amigo: "Proveedor-amigo",
  equipo: "Equipo",
  conflicto: "Conflicto",
  amigo: "Amigo (no cliente)",
  postulante: "Postulante",
  difusor: "Difusor",
  bloqueado: "Bloqueado",
  familia: "Familia (privado)",
};

/** Trato que se le pide al agente según la etiqueta (null = el de siempre). */
export const RELATION_TONE: Partial<Record<ContactRelation, string>> = {
  cliente_formal: "Trátalo de usted, con cortesía y sin jerga.",
  cliente_confianza: "Trátalo de tú, cercano y claro, sin jerga.",
  cliente_amigo:
    "Hay confianza de amigos: de tú, relajado, puedes usar la jerga y el humor de los mensajes anteriores. Con plazos, pagos y accesos sé igual de serio y preciso.",
  proveedor:
    "Es un proveedor: trato formal. No aceptes pedidos, precios ni pagos en nombre del negocio; di que lo revisas y confirmas.",
  proveedor_amigo:
    "Es un proveedor con confianza de amigos: de tú y relajado. Igual no aceptes pedidos, precios ni pagos; di que lo revisas y confirmas.",
  equipo: "Es parte del equipo: corto y práctico. Temas de pagos, horarios o contratos los ve la persona a cargo.",
};

/** Respuesta fija para un postulante (sin LLM). */
export const POSTULANTE_REPLY = "¡Gracias por escribirnos! Recibimos tu mensaje y tu CV; lo revisamos y te escribimos.";

export type RelationDecision =
  /** Turno normal del agente. */
  | { kind: "turn" }
  /** No se responde nada ni se avisa. */
  | { kind: "silent" }
  /** No se responde: pasa a una persona (handoff). */
  | { kind: "handoff" }
  /** Se responde con un texto fijo, una sola vez, sin LLM. */
  | { kind: "fixed"; text: string };

const LINK = /https?:\/\/|www\./i;

/** Lo que el agente hace con un mensaje entrante según la etiqueta del contacto. */
export function decideRelation(
  relation: ContactRelation | null | undefined,
  text: string | null,
  opts: { alreadyReplied?: boolean } = {}
): RelationDecision {
  switch (relation) {
    case "bloqueado":
    case "familia":
      return { kind: "silent" };
    case "conflicto":
    case "amigo":
      return { kind: "handoff" };
    case "postulante":
      return opts.alreadyReplied ? { kind: "handoff" } : { kind: "fixed", text: POSTULANTE_REPLY };
    case "difusor": {
      // Cadenas y enlaces reenviados no se contestan; una pregunta sí (puede volverse cliente).
      const t = text?.trim() ?? "";
      const asks = t.includes("?") || /\b(cu[aá]nto|precio|cotiza|informaci[oó]n)\b/i.test(t);
      return asks && !LINK.test(t) ? { kind: "turn" } : { kind: "silent" };
    }
    default:
      return { kind: "turn" };
  }
}

/**
 * 029 — Chats que el asistente personal (MCP) no lee ni escribe: lo privado
 * queda fuera de Soci aunque la extensión lo haya visto.
 */
export function assistantCanReach(relation: ContactRelation | null | undefined): boolean {
  return relation !== "familia" && relation !== "bloqueado";
}
