import { z } from "zod";
import { apiError, forbidUnless, parseBody, withAuth } from "@/lib/api";
import { AUDIENCES } from "@/lib/db/schema";
import { publicSource } from "@/server/knowledge/api";
import { deleteSource, setSourceAudience } from "@/server/knowledge/sources";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** 025 — Cambiar a quién sirve el documento. */
const patchSchema = z.object({ audience: z.enum(AUDIENCES) });

export const PATCH = withAuth(async (session, req: Request, ctx: Params) => {
  const denied = forbidUnless(session, "knowledge.manage", "Solo el dueño o un admin editan el conocimiento");
  if (denied) return denied;
  const { id } = await ctx.params;
  const body = await parseBody(req, patchSchema);
  if (!body.ok) return body.response;
  const source = await setSourceAudience(session.organizationId, id, body.data.audience);
  if (!source) return apiError(404, "not_found", "Documento no encontrado");
  return Response.json({ source: publicSource(source) });
});

export const DELETE = withAuth(async (session, _req: Request, ctx: Params) => {
  const denied = forbidUnless(session, "knowledge.manage", "Solo el dueño o un admin editan el conocimiento");
  if (denied) return denied;
  const { id } = await ctx.params;
  const deleted = await deleteSource(session.organizationId, id);
  if (!deleted) return apiError(404, "not_found", "Documento no encontrado");
  return Response.json({ deleted: true });
});
