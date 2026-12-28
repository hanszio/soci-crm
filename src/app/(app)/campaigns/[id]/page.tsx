import { notFound, redirect } from "next/navigation";
import { CampaignView } from "@/components/campaigns/campaign-view";
import { can } from "@/lib/auth/permissions";
import { getSessionOrNull } from "@/lib/auth/session";
import { waWebEnabled } from "@/server/waweb/flag";

export const dynamic = "force-dynamic";

/** `/campaigns/new` crea; `/campaigns/<id>` edita el borrador o muestra el avance. */
export default async function CampaignPage({ params }: { params: Promise<{ id: string }> }) {
  if (!waWebEnabled()) notFound();
  const session = await getSessionOrNull();
  if (!session || !can(session, "brands.manage")) redirect("/inbox");
  return <CampaignView id={(await params).id} />;
}
