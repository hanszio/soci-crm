import { and, eq, gte } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import type { LeadRowData, LeadTemplateVar } from "@/lib/db/schema";
import { scoped } from "@/lib/db/tenant";
import type { Lang } from "@/lib/languages";
import { tripPhrase } from "@/lib/lead-csv";
import { countVariables } from "@/lib/templates";
import { getOrCreateConversation } from "@/server/inbox/ingest";
import { SendError } from "@/server/inbox/send";
import {
  buildTemplateValues,
  pickTemplateVariant,
  type LeadReason,
} from "@/server/lead-imports/decide";
import { sendTemplate, TemplateError } from "@/server/whatsapp/templates";

/**
 * 027 — Envío de una fila por WhatsApp: elige la variante aprobada de la
 * plantilla en el idioma del lead, arma sus variables y la manda por la
 * conversación de la marca (`sendTemplate` ya cuida sandbox, baja y marca).
 */

/** No se envía, pero no es un fallo (baja, ya escribió, sin nombre…). */
export class LeadSkip extends Error {
  reason: LeadReason;
  constructor(reason: LeadReason) {
    super(reason);
    this.name = "LeadSkip";
    this.reason = reason;
  }
}

/** ¿El contacto escribió alguna vez al WhatsApp de esta marca? (incluye historial importado) */
export async function contactWroteToBrand(
  organizationId: string,
  contactId: string,
  brandId: string,
  since?: Date
): Promise<boolean> {
  const [row] = await getDb()
    .select({ id: schema.message.id })
    .from(schema.message)
    .innerJoin(schema.conversation, eq(schema.conversation.id, schema.message.conversationId))
    .where(
      scoped(
        schema.conversation.organizationId,
        organizationId,
        and(
          eq(schema.conversation.contactId, contactId),
          eq(schema.conversation.brandId, brandId),
          eq(schema.conversation.isTest, false),
          eq(schema.message.direction, "in"),
          since ? gte(schema.message.createdAt, since) : undefined
        )
      )
    )
    .limit(1);
  return Boolean(row);
}

export type LeadWhatsAppInput = {
  organizationId: string;
  brandId: string;
  brandName: string;
  agentName: string;
  brandLanguage: Lang;
  contactId: string;
  templateName: string;
  templateVars: LeadTemplateVar[];
  data: LeadRowData;
};

/** Devuelve el id interno del mensaje; `LeadSkip` si no corresponde; otro error = fallo. */
export async function sendLeadWhatsApp(input: LeadWhatsAppInput): Promise<{ messageId: string; templateId: string }> {
  const templates = await getDb()
    .select({
      id: schema.template.id,
      name: schema.template.name,
      language: schema.template.language,
      status: schema.template.status,
      body: schema.template.body,
    })
    .from(schema.template)
    .where(
      scoped(
        schema.template.organizationId,
        input.organizationId,
        eq(schema.template.brandId, input.brandId),
        eq(schema.template.name, input.templateName)
      )
    );
  const variant = pickTemplateVariant(templates, input.templateName, input.data.language, input.brandLanguage);
  if (!variant) throw new LeadSkip("sin_plantilla");

  // Las variables van en el idioma de la VARIANTE que sale (puede no ser el del lead).
  const variantLang = (variant.language.toLowerCase().split(/[_-]/)[0] ?? input.data.language) as Lang;
  const lang: Lang = ["es", "en", "pt"].includes(variantLang) ? variantLang : input.data.language;
  const values = buildTemplateValues(input.templateVars, countVariables(variant.body), {
    firstName: input.data.firstName,
    agentName: input.agentName,
    brandName: input.brandName,
    trip: tripPhrase(input.data.days, lang),
  });
  if (!values) throw new LeadSkip("sin_nombre");

  const conversation = await getOrCreateConversation(input.organizationId, input.contactId, input.brandId);
  try {
    const res = await sendTemplate({
      organizationId: input.organizationId,
      conversationId: conversation.id,
      templateId: variant.id,
      variables: values,
    });
    return { messageId: res.messageId, templateId: variant.id };
  } catch (err) {
    if (err instanceof SendError && err.code === "opted_out") throw new LeadSkip("baja");
    throw err;
  }
}

/** Texto apto para guardar en `wa_reason` (sin detalles internos). */
export function describeSendError(err: unknown): string {
  if (err instanceof TemplateError || err instanceof SendError) return `${err.code}: ${err.message}`.slice(0, 300);
  return "error: no se pudo enviar";
}
