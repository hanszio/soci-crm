import { eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import type { Lang } from "@/lib/languages";
import { emailMockEnabled } from "@/server/email/flag";
import { createMockTransport } from "@/server/email/mock";
import { loadBrandEmailForSend } from "@/server/email/settings";
import { createSmtpTransport, type SmtpConfig } from "@/server/email/smtp";
import { getEmailTexts, renderEmail, type EmailVars } from "@/server/email/templates";
import { EmailSendError, type EmailTransport } from "@/server/email/transport";
import { createUnsubscribeToken, unsubscribeHeaders, unsubscribePageUrl } from "@/server/email/unsubscribe";

/**
 * 027 — Puerta del conector de correo para el resto del sistema. El dominio
 * pide "manda el correo de bienvenida a este lead" y no sabe de SMTP.
 */

export { emailEnabled, emailDisabledResponse, emailMockEnabled } from "@/server/email/flag";
export { EmailSendError } from "@/server/email/transport";

/** SMTP real o, en el entorno de pruebas con `EMAIL_MOCK`, el outbox en memoria. */
export function transportFor(brandId: string, smtp: SmtpConfig): EmailTransport {
  return emailMockEnabled() ? createMockTransport(brandId) : createSmtpTransport(smtp);
}

/** `https://wa.me/<dígitos>` del número de la marca; null sin número conectado. */
export async function brandWhatsAppUrl(organizationId: string, brandId: string): Promise<string | null> {
  const [row] = await getDb()
    .select({ display: schema.metaCredentials.displayPhoneNumber })
    .from(schema.metaCredentials)
    .where(scoped(schema.metaCredentials.organizationId, organizationId, eq(schema.metaCredentials.brandId, brandId)))
    .limit(1);
  const digits = (row?.display ?? "").replace(/\D/g, "");
  return digits.length >= 8 ? `https://wa.me/${digits}` : null;
}

/**
 * Correo de bienvenida a un lead de formulario. Lanza `EmailSendError` si la
 * marca no tiene correo listo (`config`) o el servidor falla; quien llama
 * decide si reintenta (`retryable`).
 */
export async function sendLeadWelcomeEmail(input: {
  organizationId: string;
  brandId: string;
  contactId: string;
  to: string;
  lang: Lang;
  vars: EmailVars;
  /** Para pruebas: transporte inyectado. */
  transport?: EmailTransport;
}): Promise<{ messageId: string }> {
  const config = await loadBrandEmailForSend(input.organizationId, input.brandId);
  if (!config) {
    throw new EmailSendError("config", "La marca no tiene correo configurado o está desactivado", false);
  }
  const texts = await getEmailTexts(input.organizationId, input.brandId, "lead_bienvenida", input.lang);
  const token = createUnsubscribeToken({
    organizationId: input.organizationId,
    contactId: input.contactId,
    lang: input.lang,
  });
  const rendered = renderEmail({
    texts,
    lang: input.lang,
    vars: input.vars,
    waUrl: await brandWhatsAppUrl(input.organizationId, input.brandId),
    unsubscribeUrl: unsubscribePageUrl(token),
  });
  const transport = input.transport ?? transportFor(input.brandId, config.smtp);
  return transport.send({
    from: config.from,
    to: input.to,
    replyTo: config.replyTo,
    subject: rendered.subject,
    text: rendered.text,
    html: rendered.html,
    headers: unsubscribeHeaders(token),
  });
}

/** Prueba de envío desde Ajustes: un correo corto al destinatario indicado. */
export async function sendTestEmail(input: {
  organizationId: string;
  brandId: string;
  brandName: string;
  to: string;
}): Promise<{ messageId: string }> {
  const config = await loadBrandEmailForSend(input.organizationId, input.brandId);
  if (!config) {
    throw new EmailSendError("config", "Guarda y activa el correo de la marca antes de probarlo", false);
  }
  const transport = transportFor(input.brandId, config.smtp);
  const text = `Prueba de correo de ${input.brandName}: si lees esto, el envío funciona.`;
  return transport.send({
    from: config.from,
    to: input.to,
    replyTo: config.replyTo,
    subject: `Prueba de correo — ${input.brandName}`,
    text,
    html: `<p>${text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)}</p>`,
  });
}
