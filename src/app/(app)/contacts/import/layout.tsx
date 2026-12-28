import { redirect } from "next/navigation";
import { can } from "@/lib/auth/permissions";
import { getSessionOrNull } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

/**
 * 027 — Importar leads es del dueño y los admins (`ads.manage`, como el API),
 * también por la URL. El chequeo vive en el layout del segmento y no en la
 * página para que esta no se suspenda (ver `pipeline/layout.tsx`).
 */
export default async function ImportLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const session = await getSessionOrNull();
  if (!session || !can(session, "ads.manage")) redirect("/contacts");
  return children;
}
