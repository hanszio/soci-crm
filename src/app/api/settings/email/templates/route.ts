import { z } from "zod";
import { forbidUnless, parseBody, withAuth } from "@/lib/api";
import { resolveBrandParam } from "@/lib/auth/permissions";
import { LANGUAGES } from "@/lib/languages";
import { EMAIL_TEMPLATE_KEYS } from "@/server/email/defaults";
import { emailDisabledResponse, emailEnabled } from "@/server/email/flag";
import { listEmailTemplates, resetEmailTemplate, saveEmailTemplate } from "@/server/email/templates";

export const dynamic = "force-dynamic";

/**
 * 027 — Textos de correo de la marca (conector `EMAIL`; apagado → 404).
 *
 * GET    `?brandId=` → `{ templates: [{ key, language, subject, body, isDefault }] }`
 *        (un registro por clave e idioma; sin texto propio, el de fábrica).
 * PUT    `{ brandId?, key, language, subject, body }` → `{ templates }`.
 * DELETE `?brandId=&key=&language=` → vuelve al de fábrica; `{ templates }`.
 *
 * Variables: `{{nombre}}`/`{{nome}}`/`{{name}}`, `{{agente}}`, `{{agencia}}`,
 * `{{viaje}}`/`{{viagem}}`/`{{trip}}`, `{{empresa}}`. Una línea `[ texto ]`
 * es el botón al WhatsApp de la marca. El pie con la baja lo pone el sistema.
 */

const MESSAGE = "Solo el dueño o un admin configuran el correo";

export const GET = withAuth(async (session, req: Request) => {
  if (!emailEnabled()) return emailDisabledResponse();
  const denied = forbidUnless(session, "brands.manage", MESSAGE);
  if (denied) return denied;
  const brand = await resolveBrandParam(session, new URL(req.url).searchParams.get("brandId"), { fallback: true });
  return Response.json({ brandId: brand.id, templates: await listEmailTemplates(session.organizationId, brand.id) });
});

const putSchema = z.object({
  brandId: z.string().trim().min(1).optional(),
  key: z.enum(EMAIL_TEMPLATE_KEYS),
  language: z.enum(LANGUAGES),
  subject: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(10_000),
});

export const PUT = withAuth(async (session, req: Request) => {
  if (!emailEnabled()) return emailDisabledResponse();
  const denied = forbidUnless(session, "brands.manage", MESSAGE);
  if (denied) return denied;
  const body = await parseBody(req, putSchema);
  if (!body.ok) return body.response;
  const brand = await resolveBrandParam(session, body.data.brandId);
  await saveEmailTemplate({ organizationId: session.organizationId, brandId: brand.id, ...body.data });
  return Response.json({ templates: await listEmailTemplates(session.organizationId, brand.id) });
});

const deleteSchema = z.object({ key: z.enum(EMAIL_TEMPLATE_KEYS), language: z.enum(LANGUAGES) });

export const DELETE = withAuth(async (session, req: Request) => {
  if (!emailEnabled()) return emailDisabledResponse();
  const denied = forbidUnless(session, "brands.manage", MESSAGE);
  if (denied) return denied;
  const url = new URL(req.url);
  const parsed = deleteSchema.safeParse({ key: url.searchParams.get("key"), language: url.searchParams.get("language") });
  if (!parsed.success) {
    return Response.json({ error: { code: "invalid_body", message: "Indica key y language" } }, { status: 422 });
  }
  const brand = await resolveBrandParam(session, url.searchParams.get("brandId"));
  await resetEmailTemplate({ organizationId: session.organizationId, brandId: brand.id, ...parsed.data });
  return Response.json({ templates: await listEmailTemplates(session.organizationId, brand.id) });
});
