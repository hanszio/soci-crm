import { and, eq, isNull, sql } from "drizzle-orm";
import { countryName } from "@/lib/countries";
import { getDb, schema } from "@/lib/db";
import type { LeadRowData, LeadTemplateVar } from "@/lib/db/schema";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import { normalizeTags, TAG_FORMULARIO, TAG_SEGUIMIENTO } from "@/lib/tags";
import type { TravellerPatch } from "@/lib/traveller";
import { upsertFicha } from "@/server/bot/ficha";
import { EMAIL_PREFIX, getOrCreateContactByIdentity } from "@/server/inbox/identity";
import { createLeadForContact } from "@/server/inbox/lead-activity";
import { updateTraveller } from "@/server/traveller";
import { analyzeLeadFile, mappingToSave, summarize, type AnalyzedRow } from "@/server/lead-imports/preview";

/**
 * 027 — Confirmar una importación (B2). Vuelve a leer el archivo con el
 * estado actual de la base y, por cada fila válida:
 * contacto (nuevo o existente) con `source = anuncio`, etiquetas, datos del
 * File y ficha; un lead en la primera etapa de la marca (si no tenía); y la
 * fila con lo que hay que enviarle. El envío lo hace el barrido (`sweep.ts`).
 *
 * Idempotente: la fila es única por (empresa, llave); una ya importada no se
 * toca, así que subir dos veces el mismo CSV no duplica ni reenvía nada.
 */

export type CommitInput = {
  organizationId: string;
  brandId: string;
  userId: string | null;
  fileName: string;
  bytes: Uint8Array;
  mapping?: Record<string, string> | null;
  templateName?: string | null;
  templateVars?: LeadTemplateVar[] | null;
  sendEmail?: boolean;
  extraTags?: string[];
};

export type CommitResult = {
  importId: string;
  total: number;
  created: number;
  existing: number;
  invalid: number;
  /** Repetidas en el archivo o ya importadas antes: no se tocaron. */
  skipped: number;
  /** Filas guardadas (lo que el barrido trabajará). */
  rows: number;
};

export async function commitLeadImport(input: CommitInput): Promise<CommitResult> {
  const analysis = await analyzeLeadFile({
    organizationId: input.organizationId,
    brandId: input.brandId,
    bytes: input.bytes,
    mapping: input.mapping,
    templateName: input.templateName,
    sendEmail: input.sendEmail,
  });
  const db = getDb();
  const extraTags = normalizeTags(input.extraTags);
  const summary = summarize(analysis.rows);

  const [created] = await db
    .insert(schema.leadImport)
    .values({
      id: newId("leadImport"),
      organizationId: input.organizationId,
      brandId: input.brandId,
      fileName: input.fileName.slice(0, 200) || "leads.csv",
      formLanguage: analysis.formLanguage,
      mapping: mappingToSave(analysis),
      templateName: input.templateName || null,
      templateVars: input.templateVars ?? [],
      sendEmail: analysis.email.willSend,
      extraTags,
      status: "activo",
      total: summary.total,
      invalid: summary.invalid,
      createdBy: input.userId,
    })
    .returning({ id: schema.leadImport.id });
  const importId = created!.id;

  let newContacts = 0;
  let existingContacts = 0;
  let saved = 0;
  for (const row of analysis.rows) {
    if (row.decision.action !== "importar" || !row.rowKey) continue;
    // Otra importación simultánea pudo ganarla: se comprueba antes de tocar el contacto.
    const [taken] = await db
      .select({ id: schema.leadImportRow.id })
      .from(schema.leadImportRow)
      .where(
        scoped(schema.leadImportRow.organizationId, input.organizationId, eq(schema.leadImportRow.rowKey, row.rowKey))
      )
      .limit(1);
    if (taken) continue;

    const { contactId, isNew } = await upsertLeadContact(input.organizationId, row, analysis.formLanguage !== null);
    const tags = [TAG_FORMULARIO, ...extraTags];
    if (row.decision.wa.reason === "ya_escribio") tags.push(TAG_SEGUIMIENTO);
    await addTags(input.organizationId, contactId, tags);
    await createLeadForContact({
      organizationId: input.organizationId,
      contactId,
      brandId: input.brandId,
      source: "dueno",
      actorUserId: input.userId,
      at: new Date(),
    });

    const inserted = await db
      .insert(schema.leadImportRow)
      .values({
        id: newId("leadImportRow"),
        organizationId: input.organizationId,
        importId,
        rowKey: row.rowKey,
        contactId,
        data: rowData(row),
        waStatus: row.decision.wa.status,
        waReason: row.decision.wa.reason,
        emailStatus: row.decision.email.status,
        emailReason: row.decision.email.reason,
      })
      .onConflictDoNothing({ target: [schema.leadImportRow.organizationId, schema.leadImportRow.rowKey] })
      .returning({ id: schema.leadImportRow.id });
    if (!inserted[0]) continue;
    saved++;
    if (isNew) newContacts++;
    else existingContacts++;
  }

  // Sin nada que enviar, la importación nace terminada.
  const pending = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.leadImportRow)
    .where(
      scoped(
        schema.leadImportRow.organizationId,
        input.organizationId,
        eq(schema.leadImportRow.importId, importId),
        sql`(${schema.leadImportRow.waStatus} = 'pendiente' or ${schema.leadImportRow.emailStatus} = 'pendiente')`
      )
    );
  await db
    .update(schema.leadImport)
    .set({
      created: newContacts,
      existing: existingContacts,
      status: (pending[0]?.n ?? 0) > 0 ? "activo" : "terminado",
      updatedAt: new Date(),
    })
    .where(scoped(schema.leadImport.organizationId, input.organizationId, eq(schema.leadImport.id, importId)));

  return {
    importId,
    total: summary.total,
    created: newContacts,
    existing: existingContacts,
    invalid: summary.invalid,
    skipped: summary.total - summary.invalid - saved,
    rows: saved,
  };
}

/** Lo que se guarda de la fila (alimenta los textos del envío y la atribución del origen). */
function rowData(r: AnalyzedRow): LeadRowData {
  return {
    line: r.line,
    name: r.name,
    firstName: r.firstName,
    lastName: r.lastName,
    email: r.email,
    phone: r.phone,
    country: r.country,
    nationality: r.nationality,
    days: r.days,
    language: r.language,
    metaLeadId: r.metaLeadId,
    createdTime: r.createdTime,
    campaignId: r.campaignId,
    campaignName: r.campaignName,
    adsetId: r.adsetId,
    adsetName: r.adsetName,
    adId: r.adId,
    adName: r.adName,
    formId: r.formId,
    formName: r.formName,
    platform: r.platform,
    extra: Object.keys(r.extra).length ? r.extra : undefined,
  };
}

/** Nombres que pone el sistema cuando no sabe cómo se llama (se reemplazan por el del formulario). */
function isPlaceholderName(name: string, phone: string | null): boolean {
  const n = name.trim();
  return !n || n === phone || /^\+?\d[\d\s-]*$/.test(n) || n.startsWith("Contacto de ");
}

/** Respuestas del formulario sin campo fijo, con su etiqueta (van a la ficha). */
function formAnswers(row: AnalyzedRow): Record<string, string> {
  const out: Record<string, string> = {};
  if (row.country) out["País de residencia"] = countryName(row.country);
  if (row.days) out["Días de viaje"] = row.days;
  if (row.formName) out["Formulario"] = row.formName;
  if (row.campaignName) out["Campaña"] = row.campaignName;
  if (row.adName) out["Anuncio"] = row.adName;
  for (const [k, v] of Object.entries(row.extra)) out[k] = v;
  return out;
}

/**
 * Contacto de la fila: por teléfono (misma identidad que el webhook); si no,
 * por email; si no existe, se crea (identidad `email:` cuando no hay teléfono).
 */
async function upsertLeadContact(
  organizationId: string,
  row: AnalyzedRow,
  formLanguageKnown: boolean
): Promise<{ contactId: string; isNew: boolean }> {
  const db = getDb();
  let contact: typeof schema.contact.$inferSelect | null = null;
  let isNew = false;

  if (row.contactId) {
    const [found] = await db
      .select()
      .from(schema.contact)
      .where(scoped(schema.contact.organizationId, organizationId, eq(schema.contact.id, row.contactId)))
      .limit(1);
    contact = found ?? null;
  }
  if (!contact) {
    const identity = row.phone ?? `${EMAIL_PREFIX}${row.email}`;
    const res = await getOrCreateContactByIdentity(organizationId, {
      identity,
      phone: row.phone,
      waUserId: null,
      profileName: row.name,
    });
    contact = res.contact;
    isNew = res.isNew;
  }

  const set: Partial<typeof schema.contact.$inferInsert> = {};
  if (!contact.source) set.source = "anuncio";
  if (row.name && isPlaceholderName(contact.name, contact.phone)) set.name = row.name;
  // Encontrado por email y sin teléfono: el del formulario permite escribirle por WhatsApp.
  if (row.phone && !contact.phone) set.phone = row.phone;
  if (contact.archivedAt) set.archivedAt = null;
  if (Object.keys(set).length) {
    await db
      .update(schema.contact)
      .set({ ...set, updatedAt: new Date() })
      .where(scoped(schema.contact.organizationId, organizationId, eq(schema.contact.id, contact.id)));
  }

  // File del pasajero: como escritor `ia` (no pisa lo que escribió una persona).
  const patch: TravellerPatch = {};
  if (row.firstName) patch.firstName = row.firstName;
  if (row.lastName) patch.lastName = row.lastName;
  if (row.email) patch.email = row.email;
  if (row.nationality) patch.nationality = row.nationality;
  if (row.languageKnown || formLanguageKnown) patch.preferredLanguage = row.language;
  if (Object.keys(patch).length) {
    await updateTraveller({ organizationId, contactId: contact.id, patch, writer: "ia" });
  }
  // Respuestas sin campo fijo: por la puerta única de esos datos (`upsertFicha`).
  const answers = formAnswers(row);
  if (Object.keys(answers).length) await upsertFicha({ organizationId, contactId: contact.id, ficha: answers });

  // País de residencia: sugerencia de nacionalidad solo si está vacía (no la fija).
  if (row.country && !row.nationality) {
    await db
      .update(schema.contact)
      .set({ nationality: row.country, nationalitySource: "telefono", updatedAt: new Date() })
      .where(
        scoped(
          schema.contact.organizationId,
          organizationId,
          and(eq(schema.contact.id, contact.id), isNull(schema.contact.nationality))
        )
      );
  }

  return { contactId: contact.id, isNew };
}

/** Suma etiquetas sin repetir (y sin pisar las que ya tenía). */
export async function addTags(organizationId: string, contactId: string, tags: string[]): Promise<void> {
  const clean = normalizeTags(tags);
  if (clean.length === 0) return;
  const arr = sql`array[${sql.join(
    clean.map((t) => sql`${t}`),
    sql`, `
  )}]::text[]`;
  await getDb()
    .update(schema.contact)
    .set({
      tags: sql`(select coalesce(array_agg(distinct t order by t), '{}'::text[]) from unnest(${schema.contact.tags} || ${arr}) as t)`,
      updatedAt: new Date(),
    })
    .where(scoped(schema.contact.organizationId, organizationId, eq(schema.contact.id, contactId)));
}
