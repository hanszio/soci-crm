import { z } from "zod";
import { apiError, parseBody, withAuth } from "@/lib/api";
import {
  BrandError,
  getBrand,
  getDefaultBrand,
  listBrands,
} from "@/server/brands";
import {
  CredentialsError,
  listCredentialsByOrg,
  saveCredentials,
  tokenLast4,
  type Credentials,
} from "@/server/whatsapp/credentials";
import { subscribeAppToWaba, testConnection } from "@/server/whatsapp/connect";
import {
  coexistenceSummary,
  startCoexistenceSync,
} from "@/server/whatsapp/coexistence";

export const dynamic = "force-dynamic";

function canManage(role: string): boolean {
  return role === "owner" || role === "admin";
}

function serializeConnection(creds: Credentials) {
  return {
    brandId: creds.brandId,
    wabaId: creds.wabaId,
    phoneNumberId: creds.phoneNumberId,
    displayPhoneNumber: creds.displayPhoneNumber,
    verifiedName: creds.verifiedName,
    status: creds.status,
    tokenLast4: tokenLast4(creds.token),
    // 026: modo de alta, sincronización y última desconexión avisada.
    coexistence: coexistenceSummary(creds),
  };
}

/**
 * 023 — Un número por marca. `connections` trae cada marca vigente con su
 * número (o null); `connection` sigue siendo el de la marca por defecto para
 * la pantalla actual.
 */
export const GET = withAuth(async (session) => {
  const [brands, all] = await Promise.all([
    listBrands(session.organizationId),
    listCredentialsByOrg(session.organizationId),
  ]);
  const byBrand = new Map(all.map((c) => [c.brandId, c]));
  const connections = brands.map((brand) => {
    const creds = byBrand.get(brand.id);
    return {
      brandId: brand.id,
      brandName: brand.name,
      isDefault: brand.isDefault,
      connection: creds ? serializeConnection(creds) : null,
    };
  });
  const main = connections.find((c) => c.isDefault)?.connection ?? null;
  return Response.json({ connection: main, connections });
});

const putSchema = z.object({
  wabaId: z.string().trim().min(1),
  phoneNumberId: z.string().trim().min(1),
  token: z.string().trim().min(1),
  /** 023: marca dueña del número; sin ella, la marca por defecto. */
  brandId: z.string().trim().min(1).optional(),
  /** 026: `coexistence` = el número sigue en la app WhatsApp Business. */
  onboardingMode: z.enum(["manual", "coexistence"]).optional(),
});

/** Guarda la conexión: re-valida contra Meta, cifra y suscribe (FR-040). */
export const PUT = withAuth(async (session, req: Request) => {
  if (!canManage(session.role)) {
    return apiError(403, "forbidden", "Solo el dueño o un administrador");
  }
  const body = await parseBody(req, putSchema);
  if (!body.ok) return body.response;

  let brandId: string;
  try {
    brandId = body.data.brandId
      ? (await getBrand(session.organizationId, body.data.brandId)).id
      : (await getDefaultBrand(session.organizationId)).id;
  } catch (err) {
    if (err instanceof BrandError) {
      return apiError(404, "brand_not_found", err.message);
    }
    throw err;
  }

  const check = await testConnection(body.data.phoneNumberId, body.data.token);
  if (!check.ok) {
    const status = check.code === "meta_unavailable" ? 503 : 422;
    return apiError(status, check.code, check.message);
  }

  try {
    await saveCredentials({
      organizationId: session.organizationId,
      brandId,
      wabaId: body.data.wabaId,
      phoneNumberId: body.data.phoneNumberId,
      token: body.data.token,
      displayPhoneNumber: check.displayPhoneNumber,
      verifiedName: check.verifiedName,
      onboardingMode: body.data.onboardingMode,
    });
  } catch (err) {
    if (err instanceof CredentialsError) {
      return apiError(409, err.code, err.message);
    }
    throw err;
  }

  // Best-effort: necesaria en modo directo; el modo agencia usa su override.
  await subscribeAppToWaba(body.data.wabaId, body.data.token);

  // 026: en coexistencia se piden contactos e historial, una vez cada uno.
  // Un fallo aquí no deshace el alta: queda anotado y se reintenta al guardar.
  const sync = await startCoexistenceSync(session.organizationId, brandId).catch(
    (err: unknown) => {
      console.error("[coexistencia] no se pudo pedir la sincronización:", err instanceof Error ? err.message : err);
      return null;
    }
  );

  return Response.json({
    ok: true,
    brandId,
    displayPhoneNumber: check.displayPhoneNumber,
    ...(sync && (sync.requested.length || sync.skipped.length || sync.failed.length)
      ? { sync }
      : {}),
  });
});
