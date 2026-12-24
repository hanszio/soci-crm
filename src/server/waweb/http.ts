import { eq } from "drizzle-orm";
import { apiError, forbidUnless, withAuth } from "@/lib/api";
import { allowedBrandIds, can, type Action } from "@/lib/auth/permissions";
import type { SessionContext } from "@/lib/auth/session";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { checkRateLimit } from "@/lib/rate-limit";
import { CampaignError, getCampaign, type CampaignAttachment, type CampaignDetail } from "@/server/waweb/campaigns";
import { waWebDisabledResponse, waWebEnabled } from "@/server/waweb/flag";
import { licenseMessage, olderActiveTokens, tokenLicenseProblem } from "@/server/waweb/license";
import { authenticateWaWeb } from "@/server/waweb/tokens";
import { MediaValidationError } from "@/server/whatsapp/media";

/**
 * Envoltorios HTTP de las campañas de WhatsApp Web: bandera, autenticación y
 * traducción de errores, igual para todas sus rutas.
 */

const CAMPAIGN_STATUS = { not_found: 404, invalid: 422, bad_state: 409, consent_required: 422 } as const;

function campaignErrorResponse(err: unknown): Response | null {
  if (err instanceof CampaignError) return apiError(CAMPAIGN_STATUS[err.code], err.code, err.message);
  if (err instanceof MediaValidationError) {
    return apiError(err.code === "too_large" ? 413 : 415, err.code, err.message);
  }
  return null;
}

/** Ruta de Soci: la bandera se mira antes de autenticar, y exige `brands.manage`. */
export function campaignRoute<Args extends unknown[]>(
  handler: (session: SessionContext, req: Request, ...args: Args) => Promise<Response>
): (req: Request, ...args: Args) => Promise<Response> {
  const inner = withAuth(async (session, req: Request, ...args: Args) => {
    const denied = forbidUnless(session, "brands.manage", "Solo el dueño o un admin administran las campañas");
    if (denied) return denied;
    try {
      return await handler(session, req, ...args);
    } catch (err) {
      const response = campaignErrorResponse(err);
      if (response) return response;
      throw err;
    }
  });
  return async (req, ...args) => (waWebEnabled() ? inner(req, ...args) : waWebDisabledResponse());
}

export function visibleBrands(session: SessionContext): string[] | "all" {
  return allowedBrandIds(session) ?? "all";
}

/** La campaña, o `CampaignError("not_found")` si no existe o es de una marca que no se ve. */
export async function ownedCampaign(session: SessionContext, id: string): Promise<CampaignDetail> {
  const campaign = await getCampaign(session.organizationId, visibleBrands(session), id);
  if (!campaign) throw new CampaignError("not_found", "La campaña no existe");
  return campaign;
}

/** La ruta del archivo en disco no sale del servidor. */
export function attachmentView({ id, kind, mimeType, fileName, fileSize, position }: CampaignAttachment) {
  return { id, kind, mimeType, fileName, fileSize, position };
}

export type WaWebAuth = NonNullable<Awaited<ReturnType<typeof authenticateWaWeb>>>;

const RATE_LIMIT = { windowMs: 60_000, max: 120 };

/**
 * Puerta de todas las rutas `/api/waweb/*`: token válido, licencia vigente y
 * puesto dentro de la licencia.
 * Devuelve la identidad, o la respuesta (401/402) con la que hay que cortar.
 */
export async function authorizeExtension(req: Request): Promise<WaWebAuth | Response> {
  const auth = await authenticateWaWeb(req);
  if (!auth) return apiError(401, "unauthorized", "Token inválido o revocado");
  // Sin licencia no hay puestos que contar.
  const older = auth.license ? await olderActiveTokens(auth.organizationId, auth.tokenId) : 0;
  const problem = tokenLicenseProblem(auth.license, older);
  if (problem) {
    return Response.json({ error: "license", message: licenseMessage(problem) }, { status: 402 });
  }
  return auth;
}

/**
 * El token actúa con el rol ACTUAL de su dueño: `null` si puede, o el 403.
 * Sin dueño, o con un dueño que ya no está en la empresa, no puede.
 */
export async function forbidTokenUnless(auth: WaWebAuth, action: Action, message: string): Promise<Response | null> {
  if (auth.userId) {
    const [member] = await getDb()
      .select({ role: schema.member.role })
      .from(schema.member)
      .where(scoped(schema.member.organizationId, auth.organizationId, eq(schema.member.userId, auth.userId)))
      .limit(1);
    if (member && can(member, action)) return null;
  }
  return apiError(403, "forbidden", message);
}

/** Ruta de la extensión: solo el Bearer del token. */
export function extensionRoute<Args extends unknown[]>(
  handler: (auth: WaWebAuth, req: Request, ...args: Args) => Promise<Response>
): (req: Request, ...args: Args) => Promise<Response> {
  return async (req, ...args) => {
    if (!waWebEnabled()) return waWebDisabledResponse();
    try {
      const auth = await authorizeExtension(req);
      if (auth instanceof Response) return auth;
      if (!checkRateLimit(`waweb-campaign:${auth.tokenId}`, RATE_LIMIT).allowed) {
        return apiError(429, "rate_limited", "Demasiados pedidos; espera un minuto");
      }
      return await handler(auth, req, ...args);
    } catch (err) {
      const response = campaignErrorResponse(err);
      if (response) return response;
      // Solo el tipo: el error de una consulta trae datos de los clientes.
      console.error("[waweb] falló la campaña:", err instanceof Error ? err.name : "error");
      return apiError(500, "internal", "Error interno");
    }
  };
}

/**
 * Ruta de la extensión que crea o edita campañas: además del token, su dueño
 * debe poder administrarlas en Soci (`brands.manage`, como `/campaigns`).
 */
export function extensionCampaignRoute<Args extends unknown[]>(
  handler: (auth: WaWebAuth, req: Request, ...args: Args) => Promise<Response>
): (req: Request, ...args: Args) => Promise<Response> {
  return extensionRoute(async (auth, req, ...args: Args) => {
    const denied = await forbidTokenUnless(auth, "brands.manage", "Solo el dueño o un admin crean campañas");
    if (denied) return denied;
    return handler(auth, req, ...args);
  });
}

/** La campaña de la marca del token, o `CampaignError("not_found")`. */
export async function tokenCampaign(auth: WaWebAuth, id: string): Promise<CampaignDetail> {
  const campaign = await getCampaign(auth.organizationId, [auth.brandId], id);
  if (!campaign) throw new CampaignError("not_found", "La campaña no existe");
  return campaign;
}
