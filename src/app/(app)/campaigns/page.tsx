import { notFound, redirect } from "next/navigation";
import { CampaignList } from "@/components/campaigns/campaign-list";
import { can } from "@/lib/auth/permissions";
import { getSessionOrNull } from "@/lib/auth/session";
import { waWebEnabled } from "@/server/waweb/flag";

export const dynamic = "force-dynamic";

/** Campañas de WhatsApp Web: solo con `WA_WEB_EXT` y con `brands.manage`, como el API. */
export default async function CampaignsPage() {
  if (!waWebEnabled()) notFound();
  const session = await getSessionOrNull();
  if (!session || !can(session, "brands.manage")) redirect("/inbox");
  return <CampaignList />;
}
