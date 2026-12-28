/**
 * Extensión de Chrome «Soci para WhatsApp Web»: lee el chat abierto en
 * WhatsApp Web y le pide la respuesta al agente de una marca de Soci.
 *
 * Es un módulo opcional (ADR-001): el código viaja siempre y la migración se
 * aplica siempre, pero sin `WA_WEB_EXT` la superficie no existe en la
 * instancia y responde 404.
 */

/** Valores que cuentan como "encendida". Cualquier otra cosa, apagada. */
const ON_VALUES = new Set(["on", "1", "true", "si", "sí", "yes"]);

export function parseWaWebFlag(raw: string | undefined): boolean {
  return ON_VALUES.has((raw ?? "").trim().toLowerCase());
}

/** Lee `process.env` directo, sin `getEnv()`, igual que `agendaEnabled()`. */
export function waWebEnabled(): boolean {
  return parseWaWebFlag(process.env.WA_WEB_EXT);
}

/** 404 y no 403: apagada, la superficie no existe y no hay nada que revelar. */
export function waWebDisabledResponse(): Response {
  return new Response(null, { status: 404 });
}
