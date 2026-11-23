import { apiError, parseBody, withAuth } from "@/lib/api";
import { publish } from "@/server/events/bus";
import { maybeRunAgentTurn } from "@/server/ai/trigger";
import {
  conversationPatchSchema,
  serializeConversation,
  getConversation,
  updateConversation,
} from "@/server/inbox/queries";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export const PATCH = withAuth(async (session, req: Request, ctx: Params) => {
  const { id } = await ctx.params;
  const body = await parseBody(req, conversationPatchSchema);
  if (!body.ok) return body.response;

  const updated = await updateConversation(session.organizationId, id, body.data);
  if (!updated) return apiError(404, "not_found", "Conversación no encontrada");

  // 020: «No es publicidad» — el mensaje que quedó sin respuesta se atiende
  // ya, con el mismo enganche que usa la ingesta (respeta aiEnabled/handoff).
  if (body.data.spam === false) {
    await maybeRunAgentTurn(id).catch((err) =>
      console.error("[inbox] no se pudo programar el turno tras «No es publicidad»", err)
    );
  }

  const row = await getConversation(session.organizationId, id);
  if (row) {
    const dto = serializeConversation(row.conversation, row.contact);
    publish(session.organizationId, {
      type: "conversation.updated",
      data: { conversation: dto },
    });
    return Response.json({ conversation: dto });
  }
  return Response.json({ conversation: null });
});
