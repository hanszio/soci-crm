import { parseWaWebFlag, waWebEnabled } from "@/server/waweb/flag";

/**
 * 029 — Asistente personal por MCP. Va encima de la extensión de WhatsApp Web
 * (`WA_WEB_EXT`): sin ella no hay cola que lo ejecute. Apagado, `/api/waweb/asistente`
 * responde 404 (ADR-001).
 */
export function assistantEnabled(): boolean {
  return waWebEnabled() && parseWaWebFlag(process.env.ASISTENTE_MCP);
}
