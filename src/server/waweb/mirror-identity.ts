/**
 * Prefijo de los contactos espejo de WhatsApp Web. Vive aparte de `mirror.ts`
 * para que el turno del agente (`pipeline.ts`) lo use sin un ciclo de imports.
 */
export const MIRROR_PREFIX = "waweb:";

/** ¿Es el contacto espejo de un chat de WhatsApp Web? */
export function isWaWebMirror(waIdentity: string | null | undefined): boolean {
  return waIdentity?.startsWith(MIRROR_PREFIX) ?? false;
}
