import { apiError, parseBody } from "@/lib/api";
import { checkRateLimit } from "@/lib/rate-limit";
import { waWebDisabledResponse, waWebEnabled } from "@/server/waweb/flag";
import { authorizeExtension } from "@/server/waweb/http";
import { replyForChat, replySchema } from "@/server/waweb/mirror";

export const dynamic = "force-dynamic";

const RATE_LIMIT = { windowMs: 60_000, max: 30 };

/**
 * Qué respondería el agente de la marca del token al chat abierto en WhatsApp
 * Web (`WA_WEB_EXT`; apagada → 404). No envía nada: solo devuelve la respuesta.
 */
export async function POST(req: Request): Promise<Response> {
  if (!waWebEnabled()) return waWebDisabledResponse();
  try {
    const auth = await authorizeExtension(req);
    if (auth instanceof Response) return auth;
    if (!checkRateLimit(`waweb:${auth.tokenId}`, RATE_LIMIT).allowed) {
      return apiError(429, "rate_limited", "Demasiados pedidos; espera un minuto");
    }
    const body = await parseBody(req, replySchema);
    if (!body.ok) return body.response;
    const result = await replyForChat(auth, body.data);
    if (result === "busy") {
      return apiError(409, "busy", "El agente ya está respondiendo este chat");
    }
    return Response.json(result);
  } catch (err) {
    // Solo el tipo: el error de una consulta trae sus parámetros, que aquí son
    // los mensajes del cliente.
    console.error("[waweb] falló la respuesta:", err instanceof Error ? err.name : "error");
    return apiError(500, "internal", "Error interno");
  }
}
