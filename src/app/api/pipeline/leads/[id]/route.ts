import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { allowedBrandIds, can, type Action } from "@/lib/auth/permissions";
import type { SessionContext } from "@/lib/auth/session";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { publish } from "@/server/events/bus";
import { moveLeadToStage } from "@/server/leads/stage-history";
import { syncTripForLead } from "@/server/trips";
import { getBranding } from "@/server/branding";
import { getDefaultBrand } from "@/server/brands";
import { brandRef } from "@/server/inbox/queries";
import { isIsoDay, serviceDto } from "@/server/leads/service-dates";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * 023 — El lead con su contacto, etapa, marca y la conversación de su marca.
 * Uno de una marca que el usuario no ve se trata como inexistente.
 */
async function findLead(session: SessionContext, id: string) {
  const allowed = allowedBrandIds(session);
  const [row] = await getDb()
    .select({
      lead: schema.lead,
      contact: schema.contact,
      stage: schema.pipelineStage,
      brand: schema.brand,
      conversationId: schema.conversation.id,
    })
    .from(schema.lead)
    .innerJoin(schema.contact, eq(schema.contact.id, schema.lead.contactId))
    .innerJoin(schema.pipelineStage, eq(schema.pipelineStage.id, schema.lead.stageId))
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
        eq(schema.lead.id, id),
        allowed ? inArray(schema.lead.brandId, allowed) : undefined
      )
    )
    .limit(1);
  return row ?? null;
}

const VIEW: Action = "pipeline.view";
/** 025 — Operaciones ve el lead (sin montos) y edita solo los datos del servicio. */
const OPERATIONS: Action = "operations.view";

function canViewLead(session: SessionContext): boolean {
  return can(session, VIEW) || can(session, OPERATIONS);
}

export const GET = withAuth(async (session, _req: Request, ctx: Params) => {
  if (!canViewLead(session)) return apiError(403, "forbidden", "No tienes permiso para esto");
  const { id } = await ctx.params;
  const row = await findLead(session, id);
  if (!row) return apiError(404, "not_found", "Lead no encontrado");
  const amounts = can(session, "pipeline.amounts");
  return Response.json({
    lead: {
      id: row.lead.id,
      stageId: row.lead.stageId,
      stage: { id: row.stage.id, name: row.stage.name, kind: row.stage.kind },
      position: row.lead.position,
      lastActivityAt: row.lead.lastActivityAt?.toISOString() ?? null,
      amountCents: amounts ? row.lead.amountCents : null,
      currency: amounts ? row.lead.currency : null,
      priority: row.lead.priority,
      service: serviceDto(row.lead),
      contact: { id: row.contact.id, name: row.contact.name, phone: row.contact.phone },
      conversationId: row.conversationId,
      brand: brandRef(row.brand),
    },
  });
});

const isoDay = z.string().refine(isIsoDay, "Fecha inválida (YYYY-MM-DD)");

const patchSchema = z.object({
  /**
   * Opcionales desde que el lead tiene monto: capturar dinero es un gesto
   * distinto de mover la tarjeta, y exigir la etapa para guardar un importe
   * obligaría al cliente a reenviar dónde estaba —con el riesgo de moverlo sin
   * querer si el tablero venía desfasado—. Sin `stageId` no se mueve nada.
   */
  stageId: z.string().min(1).optional(),
  position: z.number().int().min(0).optional(),
  /**
   * Obligatorio al ENTRAR a una etapa perdida. No se valida aquí sino en la
   * puerta: la regla es del dominio, no de esta ruta, y hay más caminos que
   * mueven tarjetas.
   */
  lossReason: z
    .enum([
      "precio",
      "no_es_perfil",
      "sin_presupuesto",
      "eligio_otro",
      "nunca_contesto",
      "otro",
    ])
    .optional(),
  lossNote: z.string().max(500).optional(),
  /**
   * Monto en centavos enteros. `null` explícito lo borra; ausente lo deja como
   * estaba — capturar el monto y mover la tarjeta son dos gestos distintos y
   * uno no debe pisar al otro.
   */
  amountCents: z.number().int().min(0).max(1_000_000_000_00).nullable().optional(),
  currency: z.string().length(3).nullable().optional(),
  /** `null` explícito la quita; ausente la deja como estaba. */
  priority: z.enum(["alta", "media", "baja"]).nullable().optional(),
  /**
   * 025 — Fechas del servicio (días, sin hora) y datos libres. `null` borra.
   * Cambiar la fecha de inicio quita el candado del barrido y los avisos ya
   * emitidos: la cuenta regresiva vuelve a empezar.
   */
  serviceStartDate: isoDay.nullable().optional(),
  serviceEndDate: isoDay.nullable().optional(),
  serviceDetails: z.record(z.string(), z.unknown()).nullable().optional(),
});

const SERVICE_FIELDS = ["serviceStartDate", "serviceEndDate", "serviceDetails"] as const;

export const PATCH = withAuth(async (session, req: Request, ctx: Params) => {
  if (!canViewLead(session)) return apiError(403, "forbidden", "No tienes permiso para esto");
  const { id } = await ctx.params;
  const body = await parseBody(req, patchSchema);
  if (!body.ok) return body.response;

  // 025: sin el embudo (rol operaciones) solo se tocan los datos del servicio.
  if (!can(session, VIEW)) {
    const ajenos = Object.keys(body.data).filter(
      (k) => !(SERVICE_FIELDS as readonly string[]).includes(k)
    );
    if (ajenos.length > 0) {
      return apiError(403, "forbidden", "Tu rol solo edita los datos del servicio");
    }
  }

  // 023: un lead de una marca ajena no existe para este usuario.
  const touchesService = SERVICE_FIELDS.some((k) => body.data[k] !== undefined);
  const current =
    allowedBrandIds(session) || touchesService ? await findLead(session, id) : null;
  if ((allowedBrandIds(session) || touchesService) && !current) {
    return apiError(404, "not_found", "Lead no encontrado");
  }
  if (body.data.amountCents !== undefined && !can(session, "pipeline.amounts")) {
    return apiError(403, "forbidden", "Tu rol no ve ni edita montos");
  }

  // El monto viaja en el MISMO update que el movimiento: capturarlo mientras
  // se arrastra la tarjeta no debe costar dos viajes ni dejar un estado a
  // medias si el segundo falla.
  const extra: Record<string, unknown> = {};
  if (body.data.amountCents !== undefined) {
    extra.amountCents = body.data.amountCents;
    // Sin monto no hay moneda que guardar: dejarla apuntando a un importe
    // borrado haría que el tablero contara un lead que ya no tiene número.
    extra.currency =
      body.data.amountCents === null
        ? null
        : (body.data.currency ?? (await getBranding(session.organizationId)).currency);
  }

  if (touchesService && current) {
    const start =
      body.data.serviceStartDate !== undefined
        ? body.data.serviceStartDate
        : current.lead.serviceStartDate;
    const end =
      body.data.serviceEndDate !== undefined
        ? body.data.serviceEndDate
        : current.lead.serviceEndDate;
    if (start && end && end < start) {
      return apiError(422, "invalid_dates", "El fin del servicio no puede ser antes del inicio");
    }
    if (body.data.serviceStartDate !== undefined) {
      extra.serviceStartDate = body.data.serviceStartDate;
      if (body.data.serviceStartDate !== current.lead.serviceStartDate) {
        extra.serviceStageLocked = false;
        extra.serviceRemindersSent = [];
      }
    }
    if (body.data.serviceEndDate !== undefined) extra.serviceEndDate = body.data.serviceEndDate;
    if (body.data.serviceDetails !== undefined) extra.serviceDetails = body.data.serviceDetails;
  }

  if (body.data.priority !== undefined) {
    extra.priority = body.data.priority;
    // La fecha acompaña al valor: sirve para saber si la decisión es de hoy o
    // de hace tres semanas, que es lo que vuelve útil mirarla.
    extra.priorityUpdatedAt = body.data.priority === null ? null : new Date();
  }

  // Sin etapa: solo se actualizan los campos del lead. No pasa por la puerta
  // de la bitácora porque no hay movimiento que registrar — y el guardarraíl
  // sigue contento: aquí jamás se escribe `stageId`.
  if (!body.data.stageId) {
    if (Object.keys(extra).length === 0) {
      return apiError(422, "nothing_to_update", "No hay nada que actualizar");
    }
    const db = getDb();
    const updated = await db
      .update(schema.lead)
      .set({ ...extra, updatedAt: new Date() })
      .where(
        scoped(
          schema.lead.organizationId,
          session.organizationId,
          eq(schema.lead.id, id)
        )
      )
      .returning();
    if (!updated[0]) return apiError(404, "not_found", "Lead no encontrado");
    // 024 — Cambiar fechas o datos del servicio de un trato vendido actualiza su viaje.
    if (touchesService || body.data.amountCents !== undefined) {
      await syncTripForLead(db, updated[0], current?.stage?.kind ?? (await stageKindOf(updated[0].stageId, session.organizationId)));
    }
    return Response.json({ lead: updated[0] });
  }

  const res = await moveLeadToStage({
    organizationId: session.organizationId,
    leadId: id,
    toStageId: body.data.stageId,
    position: body.data.position,
    actorUserId: session.userId,
    source: "dueno",
    lossReason: body.data.lossReason ?? null,
    lossNote: body.data.lossNote ?? null,
    extra,
  });

  if (!res.ok) {
    if (res.reason === "lead_not_found") {
      return apiError(404, "not_found", "Lead no encontrado");
    }
    if (res.reason === "stage_not_found") {
      return apiError(422, "invalid_stage", "Etapa inexistente");
    }
    // El tablero abre su diálogo con este código: perder un trato sin decir
    // por qué deja el embudo sin la mitad que importa.
    return apiError(
      422,
      "loss_reason_required",
      "Falta el motivo de la pérdida"
    );
  }

  const db = getDb();
  // Notifica a la bandeja para que la etapa se refleje en vivo (panel de
  // detalles y punto de etapa de la lista) sin recargar. 023: la conversación
  // de la marca del lead, no cualquiera del contacto.
  const brandId =
    res.lead.brandId ?? (await getDefaultBrand(session.organizationId)).id;
  const convRows = await db
    .select({ id: schema.conversation.id })
    .from(schema.conversation)
    .where(
      scoped(
        schema.conversation.organizationId,
        session.organizationId,
        eq(schema.conversation.contactId, res.lead.contactId),
        eq(schema.conversation.brandId, brandId),
        eq(schema.conversation.isTest, false)
      )
    )
    .limit(1);
  if (convRows[0]) {
    publish(session.organizationId, {
      type: "conversation.updated",
      data: { conversation: { id: convRows[0].id }, brandId },
    });
  }

  return Response.json({ lead: res.lead });
});

async function stageKindOf(stageId: string, organizationId: string): Promise<string | null> {
  const rows = await getDb()
    .select({ kind: schema.pipelineStage.kind })
    .from(schema.pipelineStage)
    .where(scoped(schema.pipelineStage.organizationId, organizationId, eq(schema.pipelineStage.id, stageId)))
    .limit(1);
  return rows[0]?.kind ?? null;
}
