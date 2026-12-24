import { eq } from "drizzle-orm";
import { z } from "zod";
import { apiError, parseBody, withAuth } from "@/lib/api";
import {
  can,
  canSeeBrand,
  canSeeContact,
  resolveBrandParam,
} from "@/lib/auth/permissions";
import type { ContactHouseDto } from "@/lib/types";
import { getHouseProfile } from "@/server/contacts/house-profile";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import {
  getContactById,
  getContactStage,
  serializeContact,
} from "@/server/contacts";
import { upsertFicha } from "@/server/bot/ficha";
import { travellerPatchSchema } from "@/lib/traveller";
import { updateTraveller } from "@/server/traveller";
import { MAX_TAG_LEN, MAX_TAGS, normalizeTags } from "@/lib/tags";
import { CONTACT_RELATIONS } from "@/lib/relations";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export const GET = withAuth(async (session, req: Request, ctx: Params) => {
  const { id } = await ctx.params;
  const contact = await getContactById(session.organizationId, id);
  if (!contact || !(await canSeeContact(session, id))) {
    return apiError(404, "not_found", "Contacto no encontrado");
  }
  // 023: la etapa es la del lead de una marca: la pedida (`?brandId=`) o la
  // por defecto (la que el usuario ve, si está limitado).
  const brand = await resolveBrandParam(
    session,
    new URL(req.url).searchParams.get("brandId"),
    { fallback: true }
  );
  const stageRow = await getContactStage(session.organizationId, id, brand.id);

  // 10c — Sus tratos en todas las marcas. De una marca que el usuario no ve
  // viajan el nombre y el estado del trato; ni montos ni conversación.
  const amounts = can(session, "pipeline.amounts");
  const profile = await getHouseProfile(session.organizationId, id).catch(() => null);
  const house: ContactHouseDto = {
    isReturning: profile?.isReturning ?? false,
    inServiceWith: profile?.inServiceWith ?? null,
    deals: (profile?.leads ?? []).map((l) => {
      const base = {
        brand: l.brand,
        stage: { name: l.stage.name, kind: l.stage.kind },
        inServiceToday: l.inServiceToday,
        serviceStartDate: l.serviceStartDate,
        serviceEndDate: l.serviceEndDate,
      };
      if (!canSeeBrand(session, l.brand.id)) return base;
      return {
        ...base,
        leadId: l.leadId,
        conversationId: l.conversationId,
        ...(amounts ? { amountCents: l.amountCents, currency: l.currency } : {}),
      };
    }),
  };

  return Response.json({
    contact: serializeContact(contact),
    stage: stageRow
      ? {
          id: stageRow.stage.id,
          name: stageRow.stage.name,
          position: stageRow.stage.position,
          kind: stageRow.stage.kind,
        }
      : null,
    lead: stageRow ? { id: stageRow.lead.id } : null,
    house,
  });
});

const patchSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  notes: z.string().max(4000).nullable().optional(),
  archived: z.boolean().optional(),
  /**
   * Parche de la ficha: solo las claves que cambian. `null` borra una clave.
   * No es un reemplazo — el agente sigue escribiendo mientras el dueño
   * corrige, y mandar la ficha entera haría que el último en guardar le
   * borrara lo recién descubierto al otro.
   */
  ficha: z.record(z.unknown()).optional(),
  /** 024 — Parche del titular del File. Lo que escribe una persona manda sobre la IA. */
  traveller: travellerPatchSchema.optional(),
  /** 027 — Reemplaza las etiquetas (se guardan en minúsculas, sin repetir). */
  tags: z.array(z.string().trim().min(1).max(MAX_TAG_LEN)).max(MAX_TAGS).optional(),
  /** 028 — Etiqueta de relación; `null` la quita. */
  relation: z.enum(CONTACT_RELATIONS).nullable().optional(),
  /** 029 — Envío directo del asistente personal (sin confirmar). */
  assistantDirect: z.boolean().optional(),
});

export const PATCH = withAuth(async (session, req: Request, ctx: Params) => {
  const { id } = await ctx.params;
  const body = await parseBody(req, patchSchema);
  if (!body.ok) return body.response;
  if (!(await canSeeContact(session, id))) {
    return apiError(404, "not_found", "Contacto no encontrado");
  }

  // La ficha va por su propia puerta —la MISMA que usa el cerebro externo en
  // `PUT /api/bot/ficha`— para heredar el merge y las cotas. Escribirla aquí
  // con un `set` plano sería un segundo camino con otras reglas.
  if (body.data.ficha !== undefined) {
    const res = await upsertFicha({
      organizationId: session.organizationId,
      contactId: id,
      ficha: body.data.ficha,
    });
    if (!res) return apiError(404, "not_found", "Contacto no encontrado");
  }

  if (body.data.traveller !== undefined) {
    const res = await updateTraveller({
      organizationId: session.organizationId,
      contactId: id,
      patch: body.data.traveller,
      writer: "manual",
    });
    if (!res) return apiError(404, "not_found", "Contacto no encontrado");
  }

  const set: Record<string, unknown> = { updatedAt: new Date() };
  if (body.data.name !== undefined) set.name = body.data.name;
  if (body.data.notes !== undefined) set.notes = body.data.notes;
  if (body.data.archived !== undefined) {
    set.archivedAt = body.data.archived ? new Date() : null;
  }
  if (body.data.tags !== undefined) set.tags = normalizeTags(body.data.tags);
  if (body.data.relation !== undefined) set.relation = body.data.relation;
  if (body.data.assistantDirect !== undefined) set.assistantDirect = body.data.assistantDirect;

  const db = getDb();
  const updated = await db
    .update(schema.contact)
    .set(set)
    .where(
      scoped(
        schema.contact.organizationId,
        session.organizationId,
        eq(schema.contact.id, id)
      )
    )
    .returning();
  if (!updated[0]) return apiError(404, "not_found", "Contacto no encontrado");
  return Response.json({ contact: serializeContact(updated[0]) });
});
