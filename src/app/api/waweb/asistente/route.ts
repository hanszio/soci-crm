import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { apiError } from "@/lib/api";
import { checkRateLimit } from "@/lib/rate-limit";
import { assistantEnabled } from "@/server/assistant/flag";
import { buildAssistantServer } from "@/server/assistant/mcp";
import { authorizeExtension, forbidTokenUnless } from "@/server/waweb/http";

export const dynamic = "force-dynamic";

const RATE_LIMIT = { windowMs: 60_000, max: 60 };

/**
 * 029 — MCP del asistente personal (Streamable HTTP, sin sesión). Se conecta
 * con un token de la extensión cuyo dueño es dueño o admin de la empresa:
 * `Authorization: Bearer soci_wwt_…`. Guía: docs/asistente-mcp.md.
 */
async function handle(req: Request): Promise<Response> {
  if (!assistantEnabled()) return new Response(null, { status: 404 });
  try {
    const auth = await authorizeExtension(req);
    if (auth instanceof Response) return auth;
    const denied = await forbidTokenUnless(auth, "brands.manage", "Solo el dueño o un admin usan el asistente");
    if (denied) return denied;
    if (!checkRateLimit(`asistente:${auth.tokenId}`, RATE_LIMIT).allowed) {
      return apiError(429, "rate_limited", "Demasiados pedidos; espera un minuto");
    }
    const server = buildAssistantServer({
      organizationId: auth.organizationId,
      brandId: auth.brandId,
      tokenId: auth.tokenId,
    });
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    await server.connect(transport);
    return await transport.handleRequest(req);
  } catch (err) {
    console.error("[asistente] falló el pedido:", err instanceof Error ? err.name : "error");
    return apiError(500, "internal", "Error interno");
  }
}

export const POST = handle;
export const GET = handle;
export const DELETE = handle;
