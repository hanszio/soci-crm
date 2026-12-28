import { arrayOverlaps, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { normalizeCountryCode } from "@/lib/countries";

/** 024 — Mismo valor que usa el filtro del cliente para "sin nacionalidad". */
const NO_NATIONALITY = "__none";
import {
  allowedBrandIds,
  contactInBrands,
  resolveBrandParam,
} from "@/lib/auth/permissions";
import { z } from "zod";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import { normalizeMx } from "@/lib/meta/client";
import { digitsOnly, normalizeText } from "@/lib/search";
import { CONTACT_RELATIONS, type ContactRelation } from "@/lib/relations";
import { parseTagsParam } from "@/lib/tags";

import { serializeContact } from "@/server/contacts";
import { createLeadForContact } from "@/server/inbox/lead-activity";

export const dynamic = "force-dynamic";

/**
 * Búsqueda tolerante en SQL, espejo de `matchesQuery` del cliente:
 * - nombre sin acentos ni mayúsculas (`translate`, sin depender de la
 *   extensión `unaccent`, que exigiría privilegios en la BD);
 * - teléfono por DÍGITOS, para poder teclearlo como se ve ("+52 462 134…").
 */
const UNACCENT_FROM = "áàäâãéèëêíìïîóòöôõúùüûñçÁÀÄÂÃÉÈËÊÍÌÏÎÓÒÖÔÕÚÙÜÛÑÇ";
const UNACCENT_TO = "aaaaaeeeeiiiiooooouuuuncAAAAAEEEEIIIIOOOOOUUUUNC";

export const GET = withAuth(async (session, req: Request) => {
  const url = new URL(req.url);
  const q = url.searchParams.get("q")?.trim();
  const stage = url.searchParams.get("stage")?.trim();
  const includeArchived = url.searchParams.get("archived") === "true";
  // 024 — Filtros por nacionalidad (ISO, `__none` = sin registrar) y por marca.
  const nationalityParam = (url.searchParams.get("nationality") ?? "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
  const wantNone = nationalityParam.includes(NO_NATIONALITY);
  const wantCodes = nationalityParam.map(normalizeCountryCode).filter((x): x is string => !!x);
  // 027 — Etiquetas (`?tags=formulario,seguimiento`): basta con una.
  const tagsParam = parseTagsParam(url.searchParams.get("tags"));
  // 028: `?relations=cliente_amigo,proveedor` (basta con una).
  const relationsParam = (url.searchParams.get("relations") ?? "")
    .split(",")
    .map((r) => r.trim())
    .filter((r): r is ContactRelation => (CONTACT_RELATIONS as readonly string[]).includes(r));
  const brandParam = (url.searchParams.get("brands") ?? "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);

  const db = getDb();
  // 023: un usuario limitado a ciertas marcas solo ve los contactos que tienen
  // lead o conversación en ellas, y la etapa que ve es la de esas marcas.
  const allowed = allowedBrandIds(session);

  // Etapa de cada contacto en una consulta aparte: una subconsulta
  // correlacionada aquí choca con el `id` de `lead` ("column reference id is
  // ambiguous"), y un join duplicaría contactos con más de un lead.
  // Con varias marcas, el contacto tiene un lead por marca: manda el de
  // actividad más reciente (el orden ascendente deja ganar al último).
  const leadStages = await db
    .select({
      contactId: schema.lead.contactId,
      stageName: schema.pipelineStage.name,
      priority: schema.lead.priority,
    })
    .from(schema.lead)
    .innerJoin(
      schema.pipelineStage,
      eq(schema.pipelineStage.id, schema.lead.stageId)
    )
    .where(
      scoped(
        schema.lead.organizationId,
        session.organizationId,
        allowed ? inArray(schema.lead.brandId, allowed) : undefined
      )
    )
    .orderBy(
      sql`coalesce(${schema.lead.lastActivityAt}, ${schema.lead.updatedAt}) asc`
    );
  const stageByContact = new Map(
    leadStages.map((r) => [r.contactId, r.stageName])
  );
  const priorityByContact = new Map(
    leadStages.map((r) => [r.contactId, r.priority])
  );

  const qDigits = q ? digitsOnly(q) : "";
  // El patrón viaja normalizado igual que la columna, y con los comodines de
  // LIKE escapados para que un "%" tecleado no liste todo.
  const qLike = q ? normalizeText(q).replace(/[\\%_]/g, "\\$&") : "";
  const search =
    q && q.length > 0
      ? or(
          sql`lower(translate(${schema.contact.name}, ${UNACCENT_FROM}, ${UNACCENT_TO}))
              like ${`%${qLike}%`}`,
          // Un dígito suelto barrería el directorio entero: mínimo 3.
          qDigits.length >= 3
            ? sql`regexp_replace(coalesce(${schema.contact.phone}, ''), '\\D', '', 'g')
                  like ${`%${qDigits}%`}`
            : undefined
        )
      : undefined;

  // El filtro de etapa se aplica ANTES del límite: si no, un contacto de la
  // etapa buscada podría quedar fuera por el corte de 200. Se compara con la
  // etapa que se muestra (la del lead más reciente), no con cualquiera.
  const stageContactIds = stage
    ? [...stageByContact].filter(([, s]) => s === stage).map(([id]) => id)
    : null;
  if (stageContactIds?.length === 0) return Response.json({ contacts: [] });

  // Marcas pedidas: solo las que el usuario puede ver.
  const brandIds = brandParam.length
    ? brandParam.filter((id) => !allowed || allowed.includes(id))
    : null;
  if (brandIds && brandIds.length === 0) return Response.json({ contacts: [], nationalities: {} });

  const base = [
    search,
    stageContactIds ? inArray(schema.contact.id, stageContactIds) : undefined,
    allowed ? contactInBrands(allowed) : undefined,
    brandIds ? contactInBrands(brandIds) : undefined,
    includeArchived ? undefined : isNull(schema.contact.archivedAt),
    relationsParam.length ? inArray(schema.contact.relation, relationsParam) : undefined,
  ];
  const tagsCond = tagsParam.length ? arrayOverlaps(schema.contact.tags, tagsParam) : undefined;
  const nationalityCond =
    wantCodes.length || wantNone
      ? or(
          wantCodes.length ? inArray(schema.contact.nationality, wantCodes) : undefined,
          wantNone ? isNull(schema.contact.nationality) : undefined
        )
      : undefined;

  const tagUnnest = db
    .select({ tag: sql<string>`unnest(${schema.contact.tags})`.as("tag") })
    .from(schema.contact)
    .where(scoped(schema.contact.organizationId, session.organizationId, ...base, nationalityCond))
    .as("tag_rows");
  const [rows, natRows, tagRows] = await Promise.all([
    db
      .select()
      .from(schema.contact)
      .where(scoped(schema.contact.organizationId, session.organizationId, ...base, tagsCond, nationalityCond))
      .orderBy(desc(schema.contact.updatedAt))
      .limit(200),
    // Conteo por nacionalidad con los MISMOS filtros salvo la nacionalidad:
    // el selector muestra cuántos hay de cada país en lo que se está mirando.
    db
      .select({ nationality: schema.contact.nationality, n: sql<number>`count(*)::int` })
      .from(schema.contact)
      .where(scoped(schema.contact.organizationId, session.organizationId, ...base, tagsCond))
      .groupBy(schema.contact.nationality),
    // 027 — Conteo por etiqueta con los mismos filtros salvo las etiquetas
    // (y la nacionalidad, como el de países): el selector enseña qué hay.
    db
      .select({ tag: tagUnnest.tag, n: sql<number>`count(*)::int` })
      .from(tagUnnest)
      .groupBy(tagUnnest.tag),
  ]);
  const nationalities: Record<string, number> = {};
  for (const r of natRows) nationalities[r.nationality ?? NO_NATIONALITY] = r.n;
  const tags: Record<string, number> = {};
  for (const r of tagRows) tags[r.tag] = r.n;

  const contacts = rows
    .filter((c) => includeArchived || !c.archivedAt)
    .map((c) =>
      serializeContact(
        c,
        stageByContact.get(c.id) ?? null,
        priorityByContact.get(c.id) ?? null
      )
    );
  return Response.json({ contacts, nationalities, tags });
});

const createSchema = z.object({
  name: z.string().trim().min(1).max(120),
  /**
   * EXIGE código de país. Un número local crearía un contacto que jamás casaría
   * con los mensajes entrantes —Meta siempre manda la identidad completa— y el
   * dueño acabaría con dos fichas de la misma persona. No se asume un país:
   * diez dígitos son válidos en varios, y asumir mal produce un número
   * silenciosamente equivocado.
   */
  phone: z
    .string()
    .trim()
    .regex(/^\d{7,15}$/, "Teléfono en dígitos, con código de país (ej. 5215512345678)"),
  notes: z.string().max(4000).optional(),
  source: z.enum(["anuncio", "organico", "referido", "conocido", "otro"]).optional(),
  /** Etapa inicial del lead; si no viene, la primera abierta del tablero. */
  stageId: z.string().min(1).optional(),
  /** 023: marca del lead que nace con el contacto; por defecto, la principal. */
  brandId: z.string().trim().min(1).optional(),
});

export const POST = withAuth(async (session, req: Request) => {
  const body = await parseBody(req, createSchema);
  if (!body.ok) return body.response;

  // 023 — La marca se valida ANTES de crear el contacto: una marca ajena (o
  // que el usuario no ve) no debe dejar un contacto huérfano sin lead. Sin
  // marca, la por defecto (o la única que el usuario ve).
  const { id: brandId } = await resolveBrandParam(session, body.data.brandId, {
    fallback: true,
  });

  const db = getDb();
  // 003: la identidad WhatsApp se deriva del teléfono normalizado.
  const phone = normalizeMx(body.data.phone);
  const inserted = await db
    .insert(schema.contact)
    .values({
      id: newId("contact"),
      organizationId: session.organizationId,
      name: body.data.name,
      phone,
      waIdentity: phone,
      notes: body.data.notes ?? null,
      source: body.data.source ?? null,
    })
    // El canal entra en el target porque entra en el índice único desde 014
    // (`contact_org_channel_identity_uq`). Postgres exige que el ON CONFLICT
    // nombre EXACTAMENTE las columnas de un índice existente: sin `channel`,
    // el alta manual falla con "no unique or exclusion constraint matching".
    .onConflictDoNothing({
      target: [
        schema.contact.organizationId,
        schema.contact.channel,
        schema.contact.waIdentity,
      ],
    })
    .returning();
  if (!inserted[0]) {
    return apiError(409, "duplicate", "Ya existe un contacto con ese teléfono");
  }

  // Y su lead: un contacto sin lead es invisible en el Pipeline, que es la
  // pantalla donde se trabaja el embudo. Dar de alta a alguien y no verlo ahí
  // es la mitad de la función.
  const lead = await createLeadForContact({
    organizationId: session.organizationId,
    contactId: inserted[0].id,
    brandId,
    stageId: body.data.stageId,
    source: "dueno",
    actorUserId: session.userId,
  });
  if (!lead) {
    return apiError(
      422,
      "no_stage",
      "El tablero no tiene etapas abiertas donde colocar al prospecto"
    );
  }

  return Response.json(
    { contact: serializeContact(inserted[0]), lead: { id: lead.id } },
    { status: 201 }
  );
});
