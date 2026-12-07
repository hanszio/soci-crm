import { redirect } from "next/navigation";
import { PipelineClient } from "@/components/pipeline/pipeline-client";
import { can } from "@/lib/auth/permissions";
import { getSessionOrNull } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export default async function PipelinePage() {
  // 023: el rol operaciones no ve el embudo, tampoco entrando por la URL.
  const session = await getSessionOrNull();
  if (!session || !can(session, "pipeline.view")) redirect("/inbox");
  return <PipelineClient />;
}
