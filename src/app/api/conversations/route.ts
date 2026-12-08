import { forbidUnless, withAuth } from "@/lib/api";
import { allowedBrandIds } from "@/lib/auth/permissions";
import { listConversations } from "@/server/inbox/queries";

export const dynamic = "force-dynamic";

export const GET = withAuth(async (session, req: Request) => {
  const denied = forbidUnless(session, "inbox.view");
  if (denied) return denied;
  const url = new URL(req.url);
  const sinceParam = url.searchParams.get("since");
  const since = sinceParam ? new Date(sinceParam) : undefined;
  const conversations = await listConversations(
    session.organizationId,
    since && !Number.isNaN(since.getTime()) ? since : undefined,
    // 023: solo las conversaciones de las marcas del usuario.
    allowedBrandIds(session)
  );
  return Response.json({ conversations });
});
