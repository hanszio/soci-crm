import { forbidUnless, withAuth } from "@/lib/api";
import { reindexSource } from "@/server/knowledge/sources";
import { knowledgeErrorResponse, publicSource } from "@/server/knowledge/api";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export const POST = withAuth(async (session, _req: Request, ctx: Params) => {
  const denied = forbidUnless(session, "knowledge.manage", "Solo el dueño o un admin editan el conocimiento");
  if (denied) return denied;
  const { id } = await ctx.params;
  try {
    const source = await reindexSource(session.organizationId, id);
    return Response.json({ source: publicSource(source) }, { status: source.status === "ready" ? 200 : 202 });
  } catch (err) {
    const response = knowledgeErrorResponse(err);
    if (response) return response;
    throw err;
  }
});
