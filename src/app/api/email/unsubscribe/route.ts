import { applyEmailUnsubscribe, unsubscribePageUrl, verifyUnsubscribeToken } from "@/server/email/unsubscribe";

export const dynamic = "force-dynamic";

/**
 * 027 — Baja de correo SIN sesión (pública a propósito: la pide quien recibió
 * el correo). Es la URL de la cabecera `List-Unsubscribe`.
 *
 * POST `?token=` → baja (RFC 8058: el cliente de correo manda
 *      `List-Unsubscribe=One-Click`; el formulario de `/u/<token>` también
 *      llega aquí). Desde un formulario redirige a `/u/<token>?ok=1`; si no,
 *      200 `{ ok: true }`. Token inválido: 400.
 * GET  `?token=` → no da de baja (los antivirus y las vistas previas abren
 *      enlaces): redirige a la página de confirmación.
 *
 * No depende de la bandera `EMAIL`: una baja tiene que funcionar aunque
 * después se apague el conector.
 */

async function tokenFrom(req: Request): Promise<string | null> {
  const fromQuery = new URL(req.url).searchParams.get("token");
  if (fromQuery) return fromQuery;
  const type = req.headers.get("content-type") ?? "";
  if (type.includes("application/x-www-form-urlencoded") || type.includes("multipart/form-data")) {
    const form = await req.formData().catch(() => null);
    const t = form?.get("token");
    return typeof t === "string" ? t : null;
  }
  return null;
}

export async function POST(req: Request) {
  const token = await tokenFrom(req);
  const payload = token ? verifyUnsubscribeToken(token) : null;
  if (!token || !payload) {
    return Response.json({ error: { code: "invalid_token", message: "Enlace no válido" } }, { status: 400 });
  }
  await applyEmailUnsubscribe(payload);
  const fromForm = (req.headers.get("accept") ?? "").includes("text/html");
  if (fromForm) {
    return new Response(null, { status: 303, headers: { Location: `${unsubscribePageUrl(token)}?ok=1` } });
  }
  return Response.json({ ok: true });
}

export async function GET(req: Request) {
  const token = new URL(req.url).searchParams.get("token");
  if (!token || !verifyUnsubscribeToken(token)) {
    return Response.json({ error: { code: "invalid_token", message: "Enlace no válido" } }, { status: 400 });
  }
  return new Response(null, { status: 303, headers: { Location: unsubscribePageUrl(token) } });
}
