import { eq } from "drizzle-orm";
import { serializeTraveller } from "@/server/traveller";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { apiError } from "@/lib/api";
import { getBrand, getDefaultBrand, listBrands } from "@/server/brands";
import { requireBotKey, resolveInstanceOrg } from "@/server/bot/auth";
import { serializeFicha } from "@/server/bot/ficha";
import { isWindowOpen, windowRemainingMs } from "@/server/inbox/window";

export const dynamic = "force-dynamic";

/**
 * Contexto conversacional para un cerebro externo (solo lectura).
 * GET /api/bot/context?identity=... | ?waIdentity=... | ?conversationId=...
 *
 * 023: el mismo contacto tiene una conversación y un lead por marca. Con
 * `identity`, `brandSlug` elige la marca; es obligatorio si el contacto tiene
 * más de una conversación (si falta, 409 `brand_required` con la lista). La
 * respuesta dice siempre de qué marca es (`brand`).
 *
 * `identity` es el nombre neutro (hay contactos que no son de WhatsApp).
 * `waIdentity` se mantiene aceptado y presente en la respuesta porque es
 * contrato publicado: hay cerebros externos en produccion que dependen de el.
 * No tiene fecha de retiro.
 *
 * NO devuelve el historial de mensajes: el bot lleva su propia memoria de la
 * conversación. Lo que aquí sale es lo que solo el CRM sabe — quién es la
 * persona, si un humano tomó el control y si la ventana de 24 h sigue abierta.
 */
export async function GET(req: Request) {
  const denied = requireBotKey(req);
  if (denied) return denied;

  const organizationId = await resolveInstanceOrg();
  if (!organizationId) {
    return apiError(409, "no_org", "La instancia aún no tiene organización");
  }

  const url = new URL(req.url);
  const waIdentity =
    url.searchParams.get("identity") ?? url.searchParams.get("waIdentity");
  const conversationId = url.searchParams.get("conversationId");
  if (!waIdentity && !conversationId) {
    return apiError(422, "invalid", "Falta identity (o waIdentity) o conversationId");
  }

  const db = getDb();

  let contact: typeof schema.contact.$inferSelect | undefined;
  let conversation: typeof schema.conversation.$inferSelect | undefined;

  if (conversationId) {
    const rows = await db
      .select({ conversation: schema.conversation, contact: schema.contact })
      .from(schema.conversation)
      .innerJoin(
        schema.contact,
        eq(schema.conversation.contactId, schema.contact.id)
      )
      .where(
        scoped(
          schema.conversation.organizationId,
          organizationId,
          eq(schema.conversation.id, conversationId)
        )
      )
      .limit(1);
    contact = rows[0]?.contact;
    conversation = rows[0]?.conversation;
  } else if (waIdentity) {
    const contacts = await db
      .select()
      .from(schema.contact)
      .where(
        scoped(
          schema.contact.organizationId,
          organizationId,
          eq(schema.contact.waIdentity, waIdentity)
        )
      )
      .limit(1);
    contact = contacts[0];
    if (contact) {
      const brands = await listBrands(organizationId);
      const slug = url.searchParams.get("brandSlug");
      // `brandId` se sigue aceptando junto al slug.
      const brandId = url.searchParams.get("brandId");
      const wanted =
        slug || brandId
          ? brands.find((b) => (slug ? b.slug === slug : b.id === brandId))
          : undefined;
      if ((slug || brandId) && !wanted) {
        return apiError(404, "brand_not_found", "La marca no existe en esta empresa");
      }
      // La conversación del Laboratorio jamás se resuelve por identidad: ese
      // camino es para el bot de producción, que nunca debe hablarle a un
      // cliente simulado.
      const convs = await db
        .select()
        .from(schema.conversation)
        .where(
          scoped(
            schema.conversation.organizationId,
            organizationId,
            eq(schema.conversation.contactId, contact.id),
            wanted ? eq(schema.conversation.brandId, wanted.id) : undefined,
            eq(schema.conversation.isTest, false)
          )
        );
      // Las de una marca archivada no obligan a nadie a elegir.
      const vivas = convs.filter((c) => brands.some((b) => b.id === c.brandId));
      if (vivas.length > 1) {
        return Response.json(
          {
            error: {
              code: "brand_required",
              message: "El contacto tiene conversaciones en varias marcas: indica brandSlug",
            },
            conversations: vivas.map((c) => {
              const { id, slug, name } = brands.find((b) => b.id === c.brandId)!;
              return { conversationId: c.id, brand: { id, slug, name } };
            }),
          },
          { status: 409 }
        );
      }
      conversation = vivas[0];
    }
  }

  if (!contact || !conversation) {
    return apiError(404, "not_found", "Conversación no encontrada");
  }

  const brand = await getBrand(
    organizationId,
    conversation.brandId ?? (await getDefaultBrand(organizationId)).id
  );
  const leadRows = await db
    .select({ lead: schema.lead, stage: schema.pipelineStage })
    .from(schema.lead)
    .innerJoin(
      schema.pipelineStage,
      eq(schema.lead.stageId, schema.pipelineStage.id)
    )
    .where(
      scoped(
        schema.lead.organizationId,
        organizationId,
        eq(schema.lead.contactId, contact.id),
        eq(schema.lead.brandId, brand.id)
      )
    )
    .limit(1);

  return Response.json({
    brand: { id: brand.id, slug: brand.slug, name: brand.name },
    contact: {
      id: contact.id,
      name: contact.name,
      /** Nombre neutro (014). Preferir este en clientes nuevos. */
      identity: contact.waIdentity,
      /** Alias heredado: sigue aqui para no romper bots ya desplegados. */
      waIdentity: contact.waIdentity,
      channel: contact.channel,
      phone: contact.phone,
      ficha: serializeFicha(contact),
      /** 024 — Titular del File del pasajero (aditivo). */
      traveller: serializeTraveller(contact),
    },
    conversation: {
      id: conversation.id,
      // Una sola verdad para el bot: si hay handoff, la IA está apagada
      // aunque el flag siga en true.
      aiEnabled: conversation.aiEnabled && !conversation.handoffAt,
      handoffAt: conversation.handoffAt?.toISOString() ?? null,
      windowOpen: isWindowOpen(conversation.lastInboundAt),
      windowRemainingMs: windowRemainingMs(conversation.lastInboundAt),
    },
    lead: leadRows[0]
      ? { id: leadRows[0].lead.id, stageName: leadRows[0].stage.name }
      : null,
  });
}
