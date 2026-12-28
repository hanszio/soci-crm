import { and, arrayOverlaps, desc, eq, gt, inArray, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { isWindowOpen, windowRemainingMs } from "@/server/inbox/window";
import { getAgentActivity } from "@/server/ai/status";
import type { BrandRefDto, ConversationDto, HouseDto } from "@/lib/types";
import { EMPTY_HOUSE, getHouseProfiles, houseFor } from "@/server/contacts/house-profile";
import { z } from "zod";

/**
 * 020 — Cuerpo aceptado por PATCH /api/conversations/[id]. `spam` solo admite
 * `false` («No es publicidad»): marcar a mano como publicidad queda fuera.
 */
export const conversationPatchSchema = z.object({
  aiEnabled: z.boolean().optional(),
  reactivate: z.boolean().optional(),
  markRead: z.boolean().optional(),
  spam: z.literal(false).optional(),
});
export type ConversationPatch = z.infer<typeof conversationPatchSchema>;

/**
 * Columnas que cambia un PATCH. Pura (sin base) para poder probarla.
 * `spam: false` limpia la marca y deja la exención: la conversación no
 * vuelve a marcarse sola aunque llegue otro mensaje parecido.
 */
export function buildConversationSet(
  patch: ConversationPatch,
  now: Date = new Date()
): Record<string, unknown> {
  const set: Record<string, unknown> = { updatedAt: now };
  if (patch.aiEnabled !== undefined) set.aiEnabled = patch.aiEnabled;
  if (patch.reactivate) {
    set.handoffAt = null;
    set.handoffReason = null;
    set.handoffSummary = null;
    set.aiEnabled = patch.aiEnabled ?? true;
  }
  if (patch.markRead) set.unreadCount = 0;
  if (patch.spam === false) {
    set.spamAt = null;
    set.spamRule = null;
    set.spamExempt = true;
  }
  return set;
}

/** 023 — La parte pública de una marca que viaja en los DTO. */
export function brandRef(b: typeof schema.brand.$inferSelect): BrandRefDto {
  return { id: b.id, name: b.name, color: b.color, logo: b.logo, transport: b.whatsappTransport };
}

/**
 * `brandIds`: `null`/ausente = todas las marcas; una lista = solo esas (lo
 * que devuelve `allowedBrandIds(session)`).
 */
export async function listConversations(
  organizationId: string,
  since?: Date,
  brandIds: string[] | null = null,
  /** 027 — Solo contactos con alguna de estas etiquetas (vacío = sin filtro). */
  tags: string[] = []
): Promise<ConversationDto[]> {
  const db = getDb();
  const previewSql = sql<string | null>`(
    select coalesce(m.text, m.type)
    from message m
    where m.conversation_id = ${schema.conversation.id}
    order by m.created_at desc
    limit 1
  )`;
  // 023: la etapa del lead de ESA marca; el contacto tiene uno por marca.
  const stageSql = sql<string | null>`(
    select s.name from lead l
    join pipeline_stage s on s.id = l.stage_id
    where l.contact_id = ${schema.contact.id}
      and l.brand_id = ${schema.conversation.brandId}
    limit 1
  )`;

  const rows = await db
    .select({
      conversation: schema.conversation,
      contact: schema.contact,
      brand: schema.brand,
      preview: previewSql,
      stageName: stageSql,
    })
    .from(schema.conversation)
    .innerJoin(
      schema.contact,
      eq(schema.conversation.contactId, schema.contact.id)
    )
    .innerJoin(schema.brand, eq(schema.brand.id, schema.conversation.brandId))
    .where(
      scoped(
        schema.conversation.organizationId,
        organizationId,
        eq(schema.conversation.isTest, false),
        since ? gt(schema.conversation.updatedAt, since) : undefined,
        brandIds ? inArray(schema.conversation.brandId, brandIds) : undefined,
        tags.length ? arrayOverlaps(schema.contact.tags, tags) : undefined
      )
    )
    .orderBy(desc(sql`coalesce(${schema.conversation.lastMessageAt}, ${schema.conversation.createdAt})`));

  // 10c — Cliente de la casa: los tratos de cada contacto en las otras
  // marcas, en una sola consulta para toda la lista. Si falla, la bandeja
  // carga igual, sin el distintivo.
  const houses = await getHouseProfiles(
    organizationId,
    rows.map((r) => r.contact.id)
  ).catch(() => null);

  return rows.map((r) =>
    serializeConversation(
      r.conversation,
      r.contact,
      brandRef(r.brand),
      r.preview,
      r.stageName,
      houseFor(houses?.get(r.contact.id), r.conversation.brandId)
    )
  );
}

/**
 * Una conversación de la empresa con su contacto y su marca. Con `brandIds`
 * (lista de marcas permitidas), una de otra marca se trata como inexistente.
 */
export async function getConversation(
  organizationId: string,
  conversationId: string,
  brandIds: string[] | null = null
) {
  const db = getDb();
  const rows = await db
    .select({
      conversation: schema.conversation,
      contact: schema.contact,
      brand: schema.brand,
    })
    .from(schema.conversation)
    .innerJoin(
      schema.contact,
      eq(schema.conversation.contactId, schema.contact.id)
    )
    .innerJoin(schema.brand, eq(schema.brand.id, schema.conversation.brandId))
    .where(
      scoped(
        schema.conversation.organizationId,
        organizationId,
        eq(schema.conversation.id, conversationId),
        brandIds ? inArray(schema.conversation.brandId, brandIds) : undefined
      )
    )
    .limit(1);
  return rows[0] ?? null;
}

export async function listMessages(
  organizationId: string,
  conversationId: string,
  since?: Date
) {
  const db = getDb();
  return db
    .select({ message: schema.message, media: schema.mediaAsset })
    .from(schema.message)
    .leftJoin(
      schema.mediaAsset,
      eq(schema.message.mediaAssetId, schema.mediaAsset.id)
    )
    .where(
      scoped(
        schema.message.organizationId,
        organizationId,
        eq(schema.message.conversationId, conversationId),
        since ? gt(schema.message.createdAt, since) : undefined
      )
    )
    .orderBy(schema.message.createdAt);
}

export function serializeConversation(
  c: typeof schema.conversation.$inferSelect,
  contact: typeof schema.contact.$inferSelect,
  brand: BrandRefDto,
  preview: string | null = null,
  stageName: string | null = null,
  house: HouseDto = EMPTY_HOUSE
): ConversationDto {
  return {
    id: c.id,
    brand,
    house,
    channel: c.channel,
    contact: {
      id: contact.id,
      name: contact.name,
      phone: contact.phone,
      optedOutAt: contact.optedOutAt?.toISOString() ?? null,
      nationality: contact.nationality ?? null,
      tags: contact.tags ?? [],
      relation: contact.relation ?? null,
    },
    stageName,
    spamAt: c.spamAt?.toISOString() ?? null,
    spamRule: c.spamRule,
    aiEnabled: c.aiEnabled,
    handoffAt: c.handoffAt?.toISOString() ?? null,
    handoffReason: c.handoffReason,
    handoffSummary: c.handoffSummary ?? null,
    lastInboundAt: c.lastInboundAt?.toISOString() ?? null,
    lastMessageAt: c.lastMessageAt?.toISOString() ?? null,
    unreadCount: c.unreadCount,
    // 028: por WhatsApp Web no hay ventana de 24 h.
    windowOpen: brand.transport === "web" || isWindowOpen(c.lastInboundAt),
    windowRemainingMs: brand.transport === "web" ? 0 : windowRemainingMs(c.lastInboundAt),
    preview,
    agentActivity: getAgentActivity(c.id),
  };
}

export async function updateConversation(
  organizationId: string,
  conversationId: string,
  patch: ConversationPatch
) {
  const db = getDb();
  const set = buildConversationSet(patch);

  const updated = await db
    .update(schema.conversation)
    .set(set)
    .where(
      and(
        eq(schema.conversation.organizationId, organizationId),
        eq(schema.conversation.id, conversationId)
      )
    )
    .returning();
  return updated[0] ?? null;
}
