import { z } from "zod";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { can, resolveBrandParam } from "@/lib/auth/permissions";
import { embeddedSignupConfig, getEnv } from "@/lib/env";
import { graphRequest, MetaApiError } from "@/lib/meta/client";
import { startCoexistenceSync } from "@/server/whatsapp/coexistence";
import { newTwoStepPin } from "@/server/whatsapp/pin";
import { testConnection } from "@/server/whatsapp/connect";
import {
  CredentialsError,
  saveCredentials,
} from "@/server/whatsapp/credentials";

/**
 * 026 — Alta con Embedded Signup. Detrás de `WA_EMBEDDED_SIGNUP`: apagada, la
 * ruta no existe (404). Dos modos:
 * - `coexistence`: el número sigue en la app WhatsApp Business. NO se llama a
 *   `/register` (ya está registrado) y se pide el historial.
 * - `new` (027): número nuevo, solo de la API. Hay que registrarlo con un PIN
 *   de dos pasos de 6 dígitos que Soci genera y guarda cifrado; sin registro
 *   Meta da el alta por fallida (plazo: 14 días).
 * El código, el token, el PIN y el secreto de la app no van al cliente ni a logs.
 */
export const dynamic = "force-dynamic";

const disabled = () => new Response(null, { status: 404 });

const getConfig = withAuth(async (session, _req: Request) => {
  void _req;
  const config = embeddedSignupConfig();
  if (!config || !can(session, "whatsapp.manage")) return disabled();
  // Solo identificadores públicos: el secreto se queda aquí.
  return Response.json({
    appId: config.appId,
    configId: config.configId,
    graphVersion: getEnv().META_GRAPH_API_VERSION,
  });
});

export async function GET(req: Request) {
  // La bandera se mira antes que la sesión: apagada, 404 para cualquiera.
  return embeddedSignupConfig() ? getConfig(req) : disabled();
}

const bodySchema = z.object({
  code: z.string().trim().min(1),
  wabaId: z.string().trim().regex(/^[\w-]+$/),
  phoneNumberId: z.string().trim().regex(/^[\w-]+$/).optional(),
  brandId: z.string().trim().min(1).optional(),
  mode: z.enum(["coexistence", "new"]).default("coexistence"),
});


/** Canje del código (vive pocos minutos) por el token de negocio. */
async function exchangeCode(
  code: string,
  appId: string,
  appSecret: string
): Promise<string> {
  const env = getEnv();
  const query = new URLSearchParams({
    client_id: appId,
    client_secret: appSecret,
    code,
  });
  // La URL lleva el secreto: ni ella ni el error de `fetch` se registran.
  const res = await fetch(
    `${env.META_GRAPH_BASE_URL}/${env.META_GRAPH_API_VERSION}/oauth/access_token?${query}`
  ).catch(() => null);
  if (!res || res.status >= 500) {
    throw new MetaApiError("Meta no está disponible; intenta de nuevo", {
      status: res?.status ?? 0,
    });
  }
  const json = (await res.json().catch(() => null)) as {
    access_token?: string;
  } | null;
  if (!res.ok || !json?.access_token) {
    throw new MetaApiError(
      "Meta no aceptó el código del alta (vence en pocos minutos). Vuelve a intentarlo.",
      { status: 422 }
    );
  }
  return json.access_token;
}

/** Si el evento no trajo el número, se pide a la cuenta. */
async function findPhoneNumberId(
  wabaId: string,
  token: string,
  mode: "coexistence" | "new"
) {
  const res = await graphRequest<{
    data?: { id: string; is_on_biz_app?: boolean }[];
  }>(`${wabaId}/phone_numbers?fields=id,is_on_biz_app`, { token });
  const all = res.data ?? [];
  // Coexistencia: el de la app. Nuevo: el que NO está en la app.
  const preferred = all.filter((n) => (mode === "coexistence" ? n.is_on_biz_app : !n.is_on_biz_app));
  const candidates = preferred.length ? preferred : all;
  // Con varios no se adivina: se perdería la sincronización del correcto.
  return candidates.length === 1 ? candidates[0]!.id : null;
}

const connect = withAuth(async (session, req: Request) => {
  const config = embeddedSignupConfig();
  if (!config) return disabled();
  if (!can(session, "whatsapp.manage")) {
    return apiError(403, "forbidden", "Solo el dueño o un administrador");
  }
  const body = await parseBody(req, bodySchema);
  if (!body.ok) return body.response;
  const brand = await resolveBrandParam(session, body.data.brandId, {
    fallback: true,
  });
  const { wabaId } = body.data;
  const mode = body.data.mode ?? "coexistence";
  const pin = mode === "new" ? newTwoStepPin() : undefined;

  let token: string;
  let phoneNumberId: string | null;
  try {
    token = await exchangeCode(body.data.code, config.appId, config.appSecret);
    phoneNumberId =
      body.data.phoneNumberId ?? (await findPhoneNumberId(wabaId, token, mode));
    // Sin la suscripción no llegan mensajes ni historial: si falla, no se guarda.
    await graphRequest(`${wabaId}/subscribed_apps`, { method: "POST", token });
    // 027: un número nuevo no sirve en la Cloud API hasta registrarlo.
    if (mode === "new" && phoneNumberId && pin) {
      await graphRequest(`${phoneNumberId}/register`, {
        method: "POST",
        token,
        body: { messaging_product: "whatsapp", pin },
      });
    }
  } catch (err) {
    if (err instanceof MetaApiError) {
      const unavailable = err.status === 0 || err.status >= 500;
      return apiError(
        unavailable ? 503 : 422,
        unavailable ? "meta_unavailable" : "meta_error",
        err.message
      );
    }
    throw err;
  }
  if (!phoneNumberId) {
    return apiError(
      422,
      "number_not_found",
      "Meta no indicó qué número se dio de alta en esa cuenta"
    );
  }

  const check = await testConnection(phoneNumberId, token);
  if (!check.ok) {
    const status = check.code === "meta_unavailable" ? 503 : 422;
    return apiError(status, check.code, check.message);
  }

  try {
    await saveCredentials({
      organizationId: session.organizationId,
      brandId: brand.id,
      wabaId,
      phoneNumberId,
      token,
      displayPhoneNumber: check.displayPhoneNumber,
      verifiedName: check.verifiedName,
      onboardingMode: mode === "new" ? "embedded" : "coexistence",
      ...(pin ? { pin } : {}),
    });
  } catch (err) {
    if (err instanceof CredentialsError) {
      return apiError(409, err.code, err.message);
    }
    throw err;
  }

  // Un fallo aquí no deshace el alta: queda anotado en el estado.
  // El historial solo existe en coexistencia: un número nuevo no trae nada.
  const sync = mode === "new" ? null : await startCoexistenceSync(session.organizationId, brand.id).catch(
    (err: unknown) => {
      console.error("[coexistencia] no se pudo pedir la sincronización:", err instanceof Error ? err.message : err);
      return null;
    }
  );

  return Response.json({
    ok: true,
    brandId: brand.id,
    displayPhoneNumber: check.displayPhoneNumber,
    ...(sync ? { sync } : {}),
  });
});

export async function POST(req: Request) {
  return embeddedSignupConfig() ? connect(req) : disabled();
}
