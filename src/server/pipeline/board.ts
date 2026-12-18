import { and, arrayOverlaps, asc, eq, inArray } from "drizzle-orm";
import { allowedBrandIds, can } from "@/lib/auth/permissions";
import type { SessionContext } from "@/lib/auth/session";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { getBranding } from "@/server/branding";
import { brandRef } from "@/server/inbox/queries";
import { getHouseProfiles, houseFor } from "@/server/contacts/house-profile";

/**
 * Datos completos del kanban: etapas ordenadas + tarjetas con su contacto.
 * La sirven `/api/pipeline/board` y la página del Pipeline (datos iniciales);
 * el permiso `pipeline.view` lo chequea quien llama.
 */
export async function getPipelineBoard(
  session: SessionContext,
  /** 027 — Solo tarjetas de contactos con alguna de estas etiquetas (vacío = todas). */
  opts: { tags?: string[] } = {}
) {
  const tags = opts.tags ?? [];
  const db = getDb();
  // 023: solo los leads de las marcas del usuario; los montos, si su rol los ve.
  const allowed = allowedBrandIds(session);
  const amounts = can(session, "pipeline.amounts");

  const stages = await db
    .select()
    .from(schema.pipelineStage)
    .where(scoped(schema.pipelineStage.organizationId, session.organizationId))
    .orderBy(asc(schema.pipelineStage.position));

  const leads = await db
    .select({
      lead: schema.lead,
      contact: schema.contact,
      brand: schema.brand,
      conversationId: schema.conversation.id,
    })
    .from(schema.lead)
    .innerJoin(schema.contact, eq(schema.lead.contactId, schema.contact.id))
    .innerJoin(schema.brand, eq(schema.brand.id, schema.lead.brandId))
    // 023 — La tarjeta abre la conversación de SU marca: el mismo contacto
    // puede tener una conversación (y un lead) en cada marca de la empresa.
    .leftJoin(
      schema.conversation,
      and(
        eq(schema.conversation.contactId, schema.contact.id),
        eq(schema.conversation.brandId, schema.lead.brandId),
        eq(schema.conversation.isTest, false)
      )
    )
    .where(
      scoped(
        schema.lead.organizationId,
        session.organizationId,
        allowed ? inArray(schema.lead.brandId, allowed) : undefined,
        tags.length ? arrayOverlaps(schema.contact.tags, tags) : undefined
      )
    )
    .orderBy(asc(schema.lead.position));

  // La moneda del negocio viaja con el tablero: el cliente suma sus columnas y
  // necesita saber cuál es la única sumable, sin adivinarla ni pedirla aparte.
  const { currency } = await getBranding(session.organizationId);
  // 10c — Cliente de la casa: sus tratos en las otras marcas (sin montos: lo
  // ve igual quien solo tiene acceso a la marca de la tarjeta).
  const houses = await getHouseProfiles(
    session.organizationId,
    leads.map((r) => r.contact.id)
  ).catch(() => null);

  return {
    currency,
    stages: stages.map((s) => ({
      id: s.id,
      name: s.name,
      position: s.position,
      kind: s.kind,
    })),
    leads: leads.map((r) => ({
      id: r.lead.id,
      stageId: r.lead.stageId,
      position: r.lead.position,
      lastActivityAt: r.lead.lastActivityAt?.toISOString() ?? null,
      amountCents: amounts ? r.lead.amountCents : null,
      currency: amounts ? r.lead.currency : null,
      priority: r.lead.priority,
      contact: {
        id: r.contact.id,
        name: r.contact.name,
        phone: r.contact.phone,
        nationality: r.contact.nationality,
        tags: r.contact.tags ?? [],
      },
      conversationId: r.conversationId,
      brand: brandRef(r.brand),
      house: houseFor(houses?.get(r.contact.id), r.lead.brandId),
    })),
  };
}
