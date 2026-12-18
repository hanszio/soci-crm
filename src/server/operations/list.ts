import { and, asc, eq, inArray, isNotNull, or } from "drizzle-orm";
import { allowedBrandIds, can } from "@/lib/auth/permissions";
import type { SessionContext } from "@/lib/auth/session";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { brandRef } from "@/server/inbox/queries";
import { getHouseProfiles, houseFor } from "@/server/contacts/house-profile";
import { daysBetween, serviceDto, todayIn } from "@/server/leads/service-dates";

/** Horizonte de «próximos»: los que empiezan de hoy a 7 días. */
const UPCOMING_DAYS = 7;

/**
 * 025 — Cola de operaciones: los leads con el servicio en curso (`operation`)
 * y los vendidos que empiezan en los próximos 7 días (en el día de su marca),
 * cada uno con su marca, su contacto, su conversación y los datos del
 * servicio. Solo de las marcas del usuario. Los montos no viajan salvo que el
 * rol los vea (operaciones no). La sirven `/api/operations` y la página de
 * Operaciones (datos iniciales); el permiso `operations.view` lo chequea quien
 * llama.
 */
export async function getOperationsList(session: SessionContext) {
  const allowed = allowedBrandIds(session);
  const amounts = can(session, "pipeline.amounts");

  const rows = await getDb()
    .select({
      lead: schema.lead,
      stage: schema.pipelineStage,
      contact: schema.contact,
      brand: schema.brand,
      conversationId: schema.conversation.id,
    })
    .from(schema.lead)
    .innerJoin(schema.pipelineStage, eq(schema.pipelineStage.id, schema.lead.stageId))
    .innerJoin(schema.contact, eq(schema.contact.id, schema.lead.contactId))
    .innerJoin(schema.brand, eq(schema.brand.id, schema.lead.brandId))
    .leftJoin(
      schema.conversation,
      and(
        eq(schema.conversation.contactId, schema.lead.contactId),
        eq(schema.conversation.brandId, schema.lead.brandId),
        eq(schema.conversation.isTest, false)
      )
    )
    .where(
      scoped(
        schema.lead.organizationId,
        session.organizationId,
        or(
          eq(schema.pipelineStage.kind, "operation"),
          and(eq(schema.pipelineStage.kind, "won"), isNotNull(schema.lead.serviceStartDate))
        ),
        allowed ? inArray(schema.lead.brandId, allowed) : undefined
      )
    )
    .orderBy(asc(schema.lead.serviceStartDate));

  // 10c — El viajero que cotiza en otra marca: operaciones lo ve en su fila
  // («cotizando en …»), con nombre y estado del trato pero sin montos.
  const houses = await getHouseProfiles(
    session.organizationId,
    rows.map((r) => r.contact.id)
  ).catch(() => null);
  const quotingIn = (r: (typeof rows)[number]) =>
    (houses?.get(r.contact.id)?.leads ?? [])
      .filter((l) => l.brand.id !== r.lead.brandId && l.stage.kind === "open")
      .map((l) => ({ ...l.brand, stageName: l.stage.name }));

  const toDto = (r: (typeof rows)[number], daysLeft: number | null) => ({
    id: r.lead.id,
    stage: { id: r.stage.id, name: r.stage.name, kind: r.stage.kind },
    brand: brandRef(r.brand),
    contact: {
      id: r.contact.id,
      name: r.contact.name,
      phone: r.contact.phone,
      nationality: r.contact.nationality,
    },
    conversationId: r.conversationId,
    service: serviceDto(r.lead),
    daysLeft,
    house: houseFor(houses?.get(r.contact.id), r.lead.brandId),
    quotingIn: quotingIn(r),
    ...(amounts ? { amountCents: r.lead.amountCents, currency: r.lead.currency } : {}),
  });

  const inProgress = [];
  const upcoming = [];
  for (const r of rows) {
    const today = todayIn(r.brand.timezone);
    const daysLeft = r.lead.serviceStartDate ? daysBetween(today, r.lead.serviceStartDate) : null;
    if (r.stage.kind === "operation") {
      inProgress.push(toDto(r, daysLeft));
    } else if (daysLeft !== null && daysLeft >= 0 && daysLeft <= UPCOMING_DAYS) {
      upcoming.push(toDto(r, daysLeft));
    }
  }
  return { inProgress, upcoming };
}
