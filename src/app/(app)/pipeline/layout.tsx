import { redirect } from "next/navigation";
import { can } from "@/lib/auth/permissions";
import { getSessionOrNull } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

/**
 * 023: el rol operaciones no ve el embudo, tampoco entrando por la URL.
 * El chequeo vive en el layout del segmento y no en la página: así la página
 * no se suspende, React no retiene el esqueleto de `loading.tsx` (~300 ms) y,
 * al volver, el tablero sale de la caché del cliente al instante.
 */
export default async function PipelineLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const session = await getSessionOrNull();
  if (!session || !can(session, "pipeline.view")) redirect("/inbox");
  return children;
}
