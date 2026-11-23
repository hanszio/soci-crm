import { z } from "zod";
import { apiError, parseBody } from "@/lib/api";
import { requireBotKey, resolveInstanceOrg } from "@/server/bot/auth";
import { searchKnowledge } from "@/server/knowledge/search";

export const dynamic = "force-dynamic";

const schema = z.object({ query: z.string().trim().min(1).max(1200) });

/**
 * 019 — Búsqueda en el conocimiento documental para un cerebro externo.
 * POST /api/bot/knowledge/search {query} → {judged, passages[]}. El perfil
 * (`/api/bot/profile`) trae las fichas enteras; los documentos se consultan
 * por pregunta, igual que hace el agente interno.
 */
export async function POST(req: Request) {
  const denied = requireBotKey(req);
  if (denied) return denied;
  const organizationId = await resolveInstanceOrg();
  if (!organizationId) {
    return apiError(409, "no_org", "La instancia aún no tiene organización");
  }
  const body = await parseBody(req, schema);
  if (!body.ok) return body.response;
  return Response.json(await searchKnowledge(organizationId, body.data.query));
}
