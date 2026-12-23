import { notFound, redirect } from "next/navigation";
import { WaWebTokensClient } from "@/components/settings/waweb-tokens-client";
import { can } from "@/lib/auth/permissions";
import { getSessionOrNull } from "@/lib/auth/session";
import { waWebEnabled } from "@/server/waweb/flag";

export const dynamic = "force-dynamic";

/**
 * Ajustes → Extensión de WhatsApp Web: solo existe con la bandera `WA_WEB_EXT`
 * y es del dueño y los admins (`brands.manage`, como el API).
 */
export default async function WaWebSettingsPage() {
  if (!waWebEnabled()) notFound();
  const session = await getSessionOrNull();
  if (!session || !can(session, "brands.manage")) redirect("/settings");
  return <WaWebTokensClient />;
}
