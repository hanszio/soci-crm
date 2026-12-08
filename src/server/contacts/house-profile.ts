import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import type { BrandRefDto, HouseDto, StageKind } from "@/lib/types";
import { publish } from "@/server/events/bus";
import { todayIn } from "@/server/leads/service-dates";

/**
 * 023 paso 10c — Cliente de la casa.
 *
 * El mismo contacto puede tener un trato en cada marca de la empresa. Cuando
 * ya tiene historia con una y escribe (o cotiza) en otra, el sistema lo sabe:
 * la pantalla lo marca, operaciones se entera si está en pleno servicio, y el
 * agente no le vuelve a pedir lo que ya se sabe. Lo comercial NO se mezcla:
 * de las otras marcas solo viajan nombre, color y tipo de etapa (y, a quien
 * puede verlos, montos). El catálogo y el conocimiento siguen siendo los de la
 * marca de la conversación: este módulo no los toca.
 */

/* ============================================================
 * Ajuste por empresa: qué puede decir el agente
 * ============================================================ */

/**
 * `interno` (por defecto): el agente usa lo que sabe, pero no nombra a las
 * otras marcas. `abierto`: puede decir que la marca es del mismo grupo y
 * tratarlo como cliente del grupo.
 */
export const HOUSE_RECOGNITION_MODES = ["interno", "abierto"] as const;
export type HouseRecognition = (typeof HOUSE_RECOGNITION_MODES)[number];
export const DEFAULT_HOUSE_RECOGNITION: HouseRecognition = "interno";

export function isHouseRecognition(value: unknown): value is HouseRecognition {
  return (
    typeof value === "string" &&
    (HOUSE_RECOGNITION_MODES as readonly string[]).includes(value)
  );
}

/** Mismo formato que `server/branding.ts`: JSON de Better Auth en texto. */
function parseMetadata(metadata: string | null): Record<string, unknown> {
  if (!metadata) return {};
  try {
    const parsed = JSON.parse(metadata) as unknown;
    return typeof parsed === "object" && parsed !== null
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export async function getHouseRecognition(
  organizationId: string
): Promise<HouseRecognition> {
  const [row] = await getDb()
    .select({ metadata: schema.organization.metadata })
    .from(schema.organization)
    .where(eq(schema.organization.id, organizationId))
    .limit(1);
  const value = parseMetadata(row?.metadata ?? null).houseRecognition;
  return isHouseRecognition(value) ? value : DEFAULT_HOUSE_RECOGNITION;
}

export async function saveHouseRecognition(
  organizationId: string,
  mode: HouseRecognition
): Promise<void> {
  const db = getDb();
  const [row] = await db
    .select({ metadata: schema.organization.metadata })
    .from(schema.organization)
    .where(eq(schema.organization.id, organizationId))
    .limit(1);
  // Lee-modifica-escribe: el resto de la metadata (la identidad de la
  // empresa, por ejemplo) se conserva tal cual.
  const meta = parseMetadata(row?.metadata ?? null);
  meta.houseRecognition = mode;
  await db
    .update(schema.organization)
    .set({ metadata: JSON.stringify(meta) })
    .where(eq(schema.organization.id, organizationId));
}

/* ============================================================
 * Perfil de la casa
 * ============================================================ */

/** Un trato del contacto en una marca. */
export type HouseLead = {
  leadId: string;
  brand: BrandRefDto;
  stage: { id: string; name: string; kind: StageKind };
  serviceStartDate: string | null;
  serviceEndDate: string | null;
  /** Hoy (en el día de SU marca) el servicio está en curso. */
  inServiceToday: boolean;
  amountCents: number | null;
  currency: string | null;
  /** Conversación real del contacto en esa marca, si la hay. */
  conversationId: string | null;
  /** Idioma en que se le atiende en esa marca (021), si se sabe. */
  language: string | null;
  createdAt: Date;
};

export type HouseProfile = {
  contactId: string;
  leads: HouseLead[];
  /** Tiene tratos en más de una marca de la empresa. */
  isReturning: boolean;
  /** Marca con la que está en servicio hoy, o null. */
  inServiceWith: string | null;
  /** Marcas con las que tiene trato, en orden de llegada. */
  brands: string[];
};

/**
 * ¿El servicio está en curso hoy? `operation` lo dice la etapa; un vendido
 * (`won`) cuyas fechas ya cubren hoy también, aunque el barrido aún no lo haya
 * movido. Lo finalizado (`closed`) ya no.
 */
export function isInServiceToday(input: {
  kind: StageKind;
  start: string | null;
  end: string | null;
  today: string;
}): boolean {
  if (input.kind === "operation") return true;
  if (input.kind !== "won" || !input.start) return false;
  const end = input.end ?? input.start;
  return input.start <= input.today && input.today <= end;
}

/** Arma el perfil desde los tratos ya leídos. Pura: los tests la fijan. */
export function summarizeHouse(contactId: string, leads: HouseLead[]): HouseProfile {
  const brands: string[] = [];
  for (const l of leads) if (!brands.includes(l.brand.id)) brands.push(l.brand.id);
  return {
    contactId,
    leads,
    isReturning: brands.length > 1,
    inServiceWith: leads.find((l) => l.inServiceToday)?.brand.id ?? null,
    brands,
  };
}

/**
 * Lo que la fila o la tarjeta de UNA marca dice de las otras. Sin montos ni
 * conversaciones: eso puede verlo un vendedor limitado a esta marca.
 */
export function houseFor(profile: HouseProfile | null | undefined, brandId: string): HouseDto {
  const others = (profile?.leads ?? []).filter((l) => l.brand.id !== brandId);
  return {
    isReturning: others.length > 0,
    inService: others.some((l) => l.inServiceToday),
    otherBrands: others.map((l) => ({
      id: l.brand.id,
      name: l.brand.name,
      color: l.brand.color,
      stageKind: l.stage.kind,
    })),
  };
}

export const EMPTY_HOUSE: HouseDto = { isReturning: false, inService: false, otherBrands: [] };

/**
 * Perfiles de varios contactos en UNA consulta: sus leads en todas las marcas,
 * cada uno con su marca, su etapa y su conversación real.
 */
export async function getHouseProfiles(
  organizationId: string,
  contactIds: string[],
  now: Date = new Date()
): Promise<Map<string, HouseProfile>> {
  const ids = [...new Set(contactIds)];
  const out = new Map<string, HouseProfile>();
  if (ids.length === 0) return out;

  // A propósito recorre TODAS las marcas del contacto: es lo que se quiere
  // saber. Cada fila lleva su marca y la conversación es la de ESA marca.
  const rows = await getDb()
    .select({
      lead: schema.lead,
      brand: schema.brand,
      stage: schema.pipelineStage,
      conversationId: schema.conversation.id,
      language: schema.conversation.language,
    })
    .from(schema.lead)
    .innerJoin(schema.brand, eq(schema.brand.id, schema.lead.brandId))
    .innerJoin(schema.pipelineStage, eq(schema.pipelineStage.id, schema.lead.stageId))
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
        organizationId,
        inArray(schema.lead.contactId, ids),
        isNull(schema.brand.archivedAt)
      )
    )
    .orderBy(asc(schema.lead.createdAt));

  const byContact = new Map<string, HouseLead[]>();
  for (const r of rows) {
    const list = byContact.get(r.lead.contactId) ?? [];
    list.push({
      leadId: r.lead.id,
      brand: { id: r.brand.id, name: r.brand.name, color: r.brand.color, logo: r.brand.logo },
      stage: { id: r.stage.id, name: r.stage.name, kind: r.stage.kind },
      serviceStartDate: r.lead.serviceStartDate,
      serviceEndDate: r.lead.serviceEndDate,
      inServiceToday: isInServiceToday({
        kind: r.stage.kind,
        start: r.lead.serviceStartDate,
        end: r.lead.serviceEndDate,
        today: todayIn(r.brand.timezone, now),
      }),
      amountCents: r.lead.amountCents,
      currency: r.lead.currency,
      conversationId: r.conversationId,
      language: r.language,
      createdAt: r.lead.createdAt,
    });
    byContact.set(r.lead.contactId, list);
  }
  for (const id of ids) out.set(id, summarizeHouse(id, byContact.get(id) ?? []));
  return out;
}

export async function getHouseProfile(
  organizationId: string,
  contactId: string,
  now: Date = new Date()
): Promise<HouseProfile> {
  const map = await getHouseProfiles(organizationId, [contactId], now);
  return map.get(contactId) ?? summarizeHouse(contactId, []);
}

/* ============================================================
 * Llegada de un cliente de la casa (ingesta)
 * ============================================================ */

/**
 * Foto del contacto ANTES de anotar la actividad del mensaje: con ella se sabe
 * si el lead de esta marca es nuevo. Se toma antes porque después ya no hay
 * forma de distinguir «nació ahora» de «ya existía».
 */
export async function houseBeforeActivity(
  organizationId: string,
  contactId: string
): Promise<HouseProfile> {
  return getHouseProfile(organizationId, contactId);
}

/**
 * Tras anotar la actividad: si el lead de esta marca acaba de nacer y el
 * contacto ya tenía trato en otra, su evento de nacimiento queda con origen
 * `cliente_de_la_casa`; y si está en servicio con otra marca, operaciones de
 * esa marca recibe el aviso. Best-effort: quien llama no debe caerse por esto.
 */
export async function noteHouseArrival(input: {
  organizationId: string;
  contactId: string;
  brandId: string;
  conversationId: string;
  before: HouseProfile;
}): Promise<{ marked: boolean; alerted: string[] }> {
  const { organizationId, contactId, brandId, before } = input;
  const others = before.leads.filter((l) => l.brand.id !== brandId);
  if (others.length === 0) return { marked: false, alerted: [] };
  const db = getDb();

  let marked = false;
  const hadLead = before.leads.some((l) => l.brand.id === brandId);
  if (!hadLead) {
    const [lead] = await db
      .select({ id: schema.lead.id })
      .from(schema.lead)
      .where(
        scoped(
          schema.lead.organizationId,
          organizationId,
          eq(schema.lead.contactId, contactId),
          eq(schema.lead.brandId, brandId)
        )
      )
      .limit(1);
    if (lead) {
      // El nacimiento del lead (`from_stage_id` nulo) cambia de origen: no es
      // un prospecto que llegó de la nada sino alguien que ya es de la casa.
      const updated = await db
        .update(schema.leadStageEvent)
        .set({ source: "cliente_de_la_casa" })
        .where(
          scoped(
            schema.leadStageEvent.organizationId,
            organizationId,
            eq(schema.leadStageEvent.leadId, lead.id),
            isNull(schema.leadStageEvent.fromStageId)
          )
        )
        .returning({ id: schema.leadStageEvent.id });
      marked = updated.length > 0;
      publish(organizationId, {
        type: "conversation.updated",
        data: {
          conversation: {
            id: input.conversationId,
            house: { origin: "cliente_de_la_casa", leadId: lead.id },
          },
          brandId,
        },
      });
    }
  }

  // Operaciones de la marca con la que está de viaje se entera de que su
  // cliente está escribiendo a otra. Va a la marca del servicio (su cola),
  // sin datos de la conversación de la otra marca.
  const alerted: string[] = [];
  for (const l of others) {
    if (!l.inServiceToday) continue;
    alerted.push(l.brand.id);
    publish(organizationId, {
      type: "conversation.updated",
      data: {
        conversation: {
          id: l.conversationId,
          house: { quotingBrandId: brandId, leadId: l.leadId },
        },
        brandId: l.brand.id,
      },
    });
  }
  return { marked, alerted };
}

/* ============================================================
 * Agente: bloque «Cliente conocido»
 * ============================================================ */

/** Lo que el prompt del agente recibe del cliente de la casa. */
export type KnownCustomer = {
  name: string | null;
  /** Idioma en que se le atendió antes (021), si se sabe. */
  language: string | null;
  /** Servicio en curso con otra marca: hasta qué día (o null sin fecha). */
  inService: { until: string | null; brandName: string } | null;
  /** Nombres de las otras marcas (solo se dicen en modo `abierto`). */
  otherBrandNames: string[];
  mode: HouseRecognition;
};

/**
 * El cliente conocido de una conversación, o null si no tiene trato en otra
 * marca. Solo datos de contacto y del servicio: nada del catálogo ni del
 * conocimiento de las otras marcas.
 */
export function knownCustomerFor(input: {
  profile: HouseProfile;
  brandId: string;
  contactName: string | null;
  mode: HouseRecognition;
}): KnownCustomer | null {
  const others = input.profile.leads.filter((l) => l.brand.id !== input.brandId);
  if (others.length === 0) return null;
  const serving = others.find((l) => l.inServiceToday) ?? null;
  return {
    name: input.contactName,
    language: others.find((l) => l.language)?.language ?? null,
    inService: serving
      ? { until: serving.serviceEndDate ?? serving.serviceStartDate, brandName: serving.brand.name }
      : null,
    otherBrandNames: [...new Set(others.map((l) => l.brand.name))],
    mode: input.mode,
  };
}
