import { redirect } from "next/navigation";
import { can } from "@/lib/auth/permissions";
import { getSessionOrNull } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

/**
 * Solo quien puede ver operaciones entra, también por la URL. El chequeo vive
 * en el layout del segmento y no en la página: así la página no se suspende y
 * React no retiene el esqueleto de `loading.tsx` (~300 ms).
 */
export default async function OperationsLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const session = await getSessionOrNull();
  if (!session || !can(session, "operations.view")) redirect("/inbox");
  return children;
}
