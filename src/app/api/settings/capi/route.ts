import { z } from "zod";
import { apiError, forbidUnless, parseBody, withAuth } from "@/lib/api";
import { resolveBrandParam } from "@/lib/auth/permissions";
import {
  atribucionDisabledResponse,
  atribucionEnabled,
} from "@/server/attribution/flag";
import {
  deleteCapiSettings,
  getCapiSettingsView,
  saveCapiSettings,
  stageBelongsToOrg,
} from "@/server/attribution/settings";
import { getCredentialsByBrand } from "@/server/whatsapp/credentials";

export const dynamic = "force-dynamic";

/**
 * 016 — La conexión del negocio con su dataset de Meta.
 *
 * Sin la bandera `ATRIBUCION` esto no existe: 404, no 403 — no hay nada que
 * revelar sobre un endpoint que esta instancia no tiene.
 *
 * 023: un dataset por marca (`?brandId=`).
 */

export const GET = withAuth(async (session, req: Request) => {
  if (!atribucionEnabled()) return atribucionDisabledResponse();
  // Sin `?brandId=`, la marca por defecto (la pantalla sin selector).
  const { id: brandId } = await resolveBrandParam(
    session,
    new URL(req.url).searchParams.get("brandId"),
    { fallback: true }
  );
  const capi = await getCapiSettingsView(session.organizationId, brandId);
  return Response.json({ capi });
});

const putSchema = z.object({
  datasetId: z.string().trim().min(1),
  /**
   * Omitirlo reusa el token del negocio que ya conectó WhatsApp: es el mismo
   * token que autoriza publicar en su dataset, y pedirlo otra vez solo
   * consigue que alguien pegue un secreto en un chat.
   */
  token: z.string().trim().min(1).optional(),
  /** La etapa que ESTE negocio considera "lead calificado"; null lo apaga. */
  qualifiedStageId: z.string().trim().min(1).nullish(),
  /** 023: marca del dataset; también puede venir como `?brandId=`. */
  brandId: z.string().trim().min(1).optional(),
});

export const PUT = withAuth(async (session, req: Request) => {
  if (!atribucionEnabled()) return atribucionDisabledResponse();
  const denied = forbidUnless(session, "ads.manage", "Solo el dueño o un admin configuran los anuncios");
  if (denied) return denied;

  const body = await parseBody(req, putSchema);
  if (!body.ok) return body.response;

  // 023: con varias marcas, la marca es obligatoria.
  const { id: brandId } = await resolveBrandParam(
    session,
    new URL(req.url).searchParams.get("brandId") ?? body.data.brandId
  );

  let token = body.data.token;
  if (!token) {
    const credentials = await getCredentialsByBrand(
      session.organizationId,
      brandId
    );
    if (!credentials) {
      return apiError(
        409,
        "sin_whatsapp",
        "No hay conexión de WhatsApp de la cual reusar el token: pega uno explícito"
      );
    }
    token = credentials.token;
  }

  const qualifiedStageId = body.data.qualifiedStageId ?? null;
  if (
    qualifiedStageId &&
    !(await stageBelongsToOrg(session.organizationId, qualifiedStageId))
  ) {
    return apiError(
      422,
      "etapa_invalida",
      "Esa etapa no es de este negocio"
    );
  }

  await saveCapiSettings({
    organizationId: session.organizationId,
    brandId,
    datasetId: body.data.datasetId,
    token,
    qualifiedStageId,
  });
  return Response.json({ ok: true });
});

export const DELETE = withAuth(async (session, req: Request) => {
  if (!atribucionEnabled()) return atribucionDisabledResponse();
  const denied = forbidUnless(session, "ads.manage", "Solo el dueño o un admin configuran los anuncios");
  if (denied) return denied;
  const { id: brandId } = await resolveBrandParam(
    session,
    new URL(req.url).searchParams.get("brandId")
  );
  await deleteCapiSettings(session.organizationId, brandId);
  return Response.json({ ok: true });
});
