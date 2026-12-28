import { notFound, redirect } from "next/navigation";
import { can } from "@/lib/auth/permissions";
import { getSessionOrNull } from "@/lib/auth/session";
import { emailEnabled } from "@/server/email/flag";

export const dynamic = "force-dynamic";

/**
 * 027 — Ajustes → Correo solo existe con la bandera `EMAIL` y es del dueño y
 * los admins (`brands.manage`, como el API). Los chequeos viven en el layout
 * del segmento y no en la página, para que esta no se suspenda.
 */
export default async function EmailSettingsLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  if (!emailEnabled()) notFound();
  const session = await getSessionOrNull();
  if (!session || !can(session, "brands.manage")) redirect("/settings");
  return children;
}
