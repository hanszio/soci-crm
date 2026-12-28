import { z } from "zod";
import { apiError, forbidUnless, parseBody, withAuth } from "@/lib/api";
import { resolveBrandParam } from "@/lib/auth/permissions";
import { emailDisabledResponse, emailEnabled, EmailSendError, sendTestEmail } from "@/server/email";
import {
  deleteBrandEmail,
  EmailSettingsError,
  getBrandEmailView,
  saveBrandEmail,
} from "@/server/email/settings";

export const dynamic = "force-dynamic";

/**
 * 027 — Correo de la marca (conector opcional `EMAIL`; apagado → 404).
 *
 * GET    `?brandId=` → `{ email: BrandEmailView | null }` (la contraseña nunca
 *        viaja: solo `hasPassword`).
 * PUT    `{ brandId?, host, port, secure, username, password?, fromName,
 *        fromEmail, replyTo?, enabled }` → `{ email }`. Sin `password` se
 *        conserva la guardada.
 * POST   `{ brandId?, to }` → prueba de envío: `{ ok: true }` o 502.
 * DELETE `?brandId=` → `{ ok: true }`.
 */

const MESSAGE = "Solo el dueño o un admin configuran el correo";

export const GET = withAuth(async (session, req: Request) => {
  if (!emailEnabled()) return emailDisabledResponse();
  const denied = forbidUnless(session, "brands.manage", MESSAGE);
  if (denied) return denied;
  const brand = await resolveBrandParam(session, new URL(req.url).searchParams.get("brandId"), { fallback: true });
  return Response.json({ brandId: brand.id, email: await getBrandEmailView(session.organizationId, brand.id) });
});

const putSchema = z.object({
  brandId: z.string().trim().min(1).optional(),
  host: z
    .string()
    .trim()
    .min(1)
    .max(253)
    .regex(/^[a-zA-Z0-9.-]+$/, "Servidor inválido (ej. smtp.tudominio.com)"),
  port: z.coerce.number().int().min(1).max(65535),
  secure: z.boolean(),
  username: z.string().trim().min(1).max(254),
  password: z.string().min(1).max(500).optional(),
  fromName: z.string().trim().min(1).max(120),
  fromEmail: z.string().trim().toLowerCase().email().max(254),
  replyTo: z.string().trim().toLowerCase().email().max(254).nullish(),
  enabled: z.boolean().default(true),
});

export const PUT = withAuth(async (session, req: Request) => {
  if (!emailEnabled()) return emailDisabledResponse();
  const denied = forbidUnless(session, "brands.manage", MESSAGE);
  if (denied) return denied;
  const body = await parseBody(req, putSchema);
  if (!body.ok) return body.response;
  const brand = await resolveBrandParam(session, new URL(req.url).searchParams.get("brandId") ?? body.data.brandId);
  try {
    const email = await saveBrandEmail(session.organizationId, brand.id, {
      ...body.data,
      enabled: body.data.enabled ?? true,
    });
    return Response.json({ email });
  } catch (err) {
    if (err instanceof EmailSettingsError) return apiError(422, err.code, err.message);
    throw err;
  }
});

const testSchema = z.object({
  brandId: z.string().trim().min(1).optional(),
  to: z.string().trim().toLowerCase().email().max(254),
});

export const POST = withAuth(async (session, req: Request) => {
  if (!emailEnabled()) return emailDisabledResponse();
  const denied = forbidUnless(session, "brands.manage", MESSAGE);
  if (denied) return denied;
  const body = await parseBody(req, testSchema);
  if (!body.ok) return body.response;
  const brand = await resolveBrandParam(session, body.data.brandId);
  try {
    await sendTestEmail({
      organizationId: session.organizationId,
      brandId: brand.id,
      brandName: brand.name,
      to: body.data.to,
    });
    return Response.json({ ok: true });
  } catch (err) {
    if (err instanceof EmailSendError) {
      return apiError(err.code === "config" ? 409 : 502, `email_${err.code}`, err.message);
    }
    throw err;
  }
});

export const DELETE = withAuth(async (session, req: Request) => {
  if (!emailEnabled()) return emailDisabledResponse();
  const denied = forbidUnless(session, "brands.manage", MESSAGE);
  if (denied) return denied;
  const brand = await resolveBrandParam(session, new URL(req.url).searchParams.get("brandId"));
  await deleteBrandEmail(session.organizationId, brand.id);
  return Response.json({ ok: true });
});
