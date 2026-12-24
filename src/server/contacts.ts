import { eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { getDefaultBrand } from "@/server/brands";
import { effectiveSource } from "@/server/contact-source";
import type { FichaDto, PriorityValue } from "@/lib/types";
import { serializeTraveller } from "@/server/traveller";

export function serializeContact(
  c: typeof schema.contact.$inferSelect,
  stageName: string | null = null,
  priority: PriorityValue | null = null
) {
  return {
    id: c.id,
    name: c.name,
    phone: c.phone,
    notes: c.notes,
    stageName,
    archivedAt: c.archivedAt?.toISOString() ?? null,
    optedOutAt: c.optedOutAt?.toISOString() ?? null,
    source: effectiveSource(c.source),
    priority,
    // Viaja siempre, aunque esté vacía: la pantalla necesita distinguir "aún
    // no la han llenado" de "este contacto no la trae".
    ficha: (c.ficha as FichaDto | null) ?? {},
    traveller: serializeTraveller(c),
    // 027 — Etiquetas (filtro en Contactos, Pipeline y Bandeja) y baja de correo.
    tags: c.tags ?? [],
    relation: c.relation ?? null,
    assistantDirect: c.assistantDirect,
    emailOptedOutAt: c.emailOptedOutAt?.toISOString() ?? null,
  };
}

export async function getContactById(
  organizationId: string,
  contactId: string
) {
  const db = getDb();
  const rows = await db
    .select()
    .from(schema.contact)
    .where(
      scoped(
        schema.contact.organizationId,
        organizationId,
        eq(schema.contact.id, contactId)
      )
    )
    .limit(1);
  return rows[0] ?? null;
}

/**
 * Etapa actual del lead del contacto en una marca (si existe). 023: el contacto
 * tiene un lead por marca; sin `brandId`, el de la marca por defecto.
 */
export async function getContactStage(
  organizationId: string,
  contactId: string,
  brandId?: string
) {
  const db = getDb();
  const marca = brandId ?? (await getDefaultBrand(organizationId)).id;
  const rows = await db
    .select({ stage: schema.pipelineStage, lead: schema.lead })
    .from(schema.lead)
    .innerJoin(
      schema.pipelineStage,
      eq(schema.lead.stageId, schema.pipelineStage.id)
    )
    .where(
      scoped(
        schema.lead.organizationId,
        organizationId,
        eq(schema.lead.contactId, contactId),
        eq(schema.lead.brandId, marca)
      )
    )
    .limit(1);
  return rows[0] ?? null;
}
