import { apiError, forbidUnless, withAuth } from "@/lib/api";
import { waWebDisabledResponse, waWebEnabled } from "@/server/waweb/flag";
import { revokeWaWebToken } from "@/server/waweb/tokens";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const revoke = withAuth(async (session, _req: Request, { params }: Params) => {
  const denied = forbidUnless(
    session,
    "brands.manage",
    "Solo el dueño o un admin administran los tokens de la extensión"
  );
  if (denied) return denied;
  const { id } = await params;
  const revoked = await revokeWaWebToken(session.organizationId, id);
  return revoked ? Response.json({ ok: true }) : apiError(404, "not_found", "No encontrado");
});

/** Revoca el token (la fila se conserva). `WA_WEB_EXT` apagada → 404. */
export async function DELETE(req: Request, context: Params): Promise<Response> {
  return waWebEnabled() ? revoke(req, context) : waWebDisabledResponse();
}
