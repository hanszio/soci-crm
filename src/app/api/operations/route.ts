import { forbidUnless, withAuth } from "@/lib/api";
import { getOperationsList } from "@/server/operations/list";

export const dynamic = "force-dynamic";

/** 025 — Cola de operaciones (ver `getOperationsList`). */
export const GET = withAuth(async (session) => {
  const denied = forbidUnless(session, "operations.view");
  if (denied) return denied;
  return Response.json(await getOperationsList(session));
});
