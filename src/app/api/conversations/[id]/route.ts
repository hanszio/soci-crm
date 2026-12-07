import { apiError, parseBody, withAuth } from "@/lib/api";
import { allowedBrandIds } from "@/lib/auth/permissions";
import { publish } from "@/server/events/bus";
import { maybeRunAgentTurn } from "@/server/ai/trigger";
import {
  brandRef,
  conversationPatchSchema,
  serializeConversation,
  getConversation,
  updateConversation,
} from "@/server/inbox/queries";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** 023 — Una conversación por id; la de una marca ajena es un 404. */
export const GET = withAuth(async (session, _req: Request, ctx: Params) => {
  const { id } = await ctx.params;
  const row = await getConversation(session.organizationId, id, allowedBrandIds(session));
  if (!row) return apiError(404, "not_found", "Conversación no encontrada");
  return Response.json({
    conversation: serializeConversation(row.conversation, row.contact, brandRef(row.brand)),
  });
});

export const PATCH = withAuth(async (session, req: Request, ctx: Params) => {
  const { id } = await ctx.params;
  const body = await parseBody(req, conversationPatchSchema);
  if (!body.ok) return body.response;

  // 023: antes de tocar nada, la conversación tiene que ser de sus marcas.
  const allowed = allowedBrandIds(session);
  if (allowed && !(await getConversation(session.organizationId, id, allowed))) {
    return apiError(404, "not_found", "Conversación no encontrada");
  }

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
    const dto = serializeConversation(row.conversation, row.contact, brandRef(row.brand));
    publish(session.organizationId, {
      type: "conversation.updated",
      data: { conversation: dto, brandId: row.conversation.brandId },
    });
    return Response.json({ conversation: dto });
  }
  return Response.json({ conversation: null });
});
