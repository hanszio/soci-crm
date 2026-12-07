import { redirect } from "next/navigation";
import { OperationsClient } from "@/components/operations/operations-client";
import { can } from "@/lib/auth/permissions";
import { getSessionOrNull } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export default async function OperationsPage() {
  const session = await getSessionOrNull();
  if (!session || !can(session, "operations.view")) redirect("/inbox");
  return <OperationsClient />;
}
