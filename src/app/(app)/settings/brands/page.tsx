import { redirect } from "next/navigation";
import { BrandsClient } from "@/components/settings/brands-client";
import { can } from "@/lib/auth/permissions";
import { getSessionOrNull } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export default async function BrandsSettingsPage() {
  const session = await getSessionOrNull();
  if (!session || !can(session, "brands.manage")) redirect("/settings");
  return <BrandsClient />;
}
