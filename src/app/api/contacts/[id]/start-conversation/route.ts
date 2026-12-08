import { eq } from "drizzle-orm";
import { z } from "zod";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { canSeeContact, resolveBrandParam } from "@/lib/auth/permissions";
import { getContactById } from "@/server/contacts";
import { getOrCreateConversation } from "@/server/inbox/ingest";
import { SendError } from "@/server/inbox/send";
import { isWindowOpen } from "@/server/inbox/window";
import {
  brandOfTemplate,
  sendTemplate,
  TemplateError,
  templateErrorStatus,
} from "@/server/whatsapp/templates";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const bodySchema = z.object({
  templateId: z.string().min(1),
  variables: z.array(z.string().trim().max(500)).max(10).optional(),
  /** 023: marca desde la que se escribe; por defecto, la principal. */
  brandId: z.string().trim().min(1).optional(),
});

/**
 * Abre la conversación con un contacto que NUNCA ha escrito (capturado
 * a mano). WhatsApp solo permite iniciar con plantilla aprobada; esa es una
 * regla de Meta, no del CRM.
 *
 * La conversación se crea AQUÍ y no al capturar el contacto: un hilo vacío
 * ensuciaría la Bandeja y rompería su orden por último mensaje.
 */
export const POST = withAuth(async (session, req: Request, ctx: Params) => {
  const { id } = await ctx.params;
  const contact = await getContactById(session.organizationId, id);
  if (!contact || !(await canSeeContact(session, id))) {
    return apiError(404, "not_found", "Contacto no encontrado");
  }
  if (!contact.phone && !contact.waIdentity) {
    return apiError(422, "no_identity", "Este contacto no tiene a dónde escribir");
  }

  const body = await parseBody(req, bodySchema);
  if (!body.ok) return body.response;

  // 023 — Se escribe desde UNA marca: la indicada o la marca por defecto (la
  // única que el usuario ve, si está limitado). Una marca ajena es un 404. La
  // plantilla tiene que ser de esa misma marca (su número es el único que
  // puede enviarla); nunca se cruza en silencio a otra.
  const { id: brandId } = await resolveBrandParam(session, body.data.brandId, {
    fallback: true,
  });
  const templateBrandId = await brandOfTemplate(
    session.organizationId,
    body.data.templateId
  );
  if (!templateBrandId) {
    return apiError(404, "not_found", "Plantilla no encontrada");
  }
  if (templateBrandId !== brandId) {
    return apiError(
      422,
      "template_brand_mismatch",
      "La plantilla es de otra marca: elige una plantilla de la marca desde la que escribes"
    );
  }

  const db = getDb();
  const existing = await db
    .select({ id: schema.conversation.id, lastInboundAt: schema.conversation.lastInboundAt })
    .from(schema.conversation)
    .where(
      scoped(
        schema.conversation.organizationId,
        session.organizationId,
        eq(schema.conversation.contactId, id),
        eq(schema.conversation.brandId, brandId),
        eq(schema.conversation.isTest, false)
      )
    )
    .limit(1);

  // Gastar una plantilla teniendo la ventana abierta es tirar dinero y
  // reputación de plantilla: se avisa en vez de enviarla.
  if (existing[0] && isWindowOpen(existing[0].lastInboundAt)) {
    return apiError(
      409,
      "window_open",
      "Esta persona te escribió hace menos de 24 h: puedes responderle directo desde la Bandeja, sin plantilla"
    );
  }

  const conversation =
    existing[0] ??
    (await getOrCreateConversation(session.organizationId, id, brandId));

  try {
    const result = await sendTemplate({
      organizationId: session.organizationId,
      conversationId: conversation.id,
      templateId: body.data.templateId,
      variables: body.data.variables,
    });
    return Response.json({
      messageId: result.messageId,
      conversationId: conversation.id,
    });
  } catch (err) {
    if (err instanceof TemplateError) {
      return apiError(templateErrorStatus(err), err.code, err.message);
    }
    if (err instanceof SendError) {
      return apiError(409, err.code, err.message);
    }
    throw err;
  }
});
