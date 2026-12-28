import { rm } from "node:fs/promises";
import { and, arrayOverlaps, asc, desc, eq, exists, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/lib/db";
import type { WaWebCampaignStatus, WaWebRecipientStatus } from "@/lib/db/schema";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import { parseLeadCsv, suggestMapping, type ParsedCsv } from "@/lib/lead-csv";
import { normalizeMx } from "@/lib/meta/client";
import { normalizeTag, normalizeTags } from "@/lib/tags";
import { validateTemplate } from "@/lib/waweb/compose";
import { getBrand } from "@/server/brands";
import { recordLeadsCreated } from "@/server/leads/stage-history";
import { MediaValidationError, mediaFilePath, saveMediaFile, validateOutgoing } from "@/server/whatsapp/media";

/**
 * Campañas de WhatsApp Web: alta, destinatarios, adjuntos y estados. El envío
 * (reclamar y reportar) vive en `dispatch.ts`.
 *
 * Quien llama ya validó la marca contra la sesión. Todo lo que cambia una
 * campaña toma primero el candado de su fila: así una edición, un inicio y un
 * reclamo simultáneos se ordenan en vez de pisarse.
 */

export type Campaign = typeof schema.waWebCampaign.$inferSelect;
export type CampaignRecipient = typeof schema.waWebCampaignRecipient.$inferSelect;
export type CampaignAttachment = typeof schema.waWebCampaignAttachment.$inferSelect;
export type Tx = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

export const MAX_CSV_BYTES = 5 * 1024 * 1024;
export const MAX_CSV_ROWS = 5000;
export const MAX_ATTACHMENTS = 10;
/** El tope de la extensión (`MAX_FILE_BYTES` del service worker): más grande, no saldría. */
export const MAX_ATTACHMENT_BYTES = 45 * 1024 * 1024;
const CHUNK = 500;

export class CampaignError extends Error {
  code: "not_found" | "invalid" | "bad_state" | "consent_required";
  constructor(code: CampaignError["code"], message: string) {
    super(message);
    this.name = "CampaignError";
    this.code = code;
  }
}

/* ---------------- Datos de la campaña ---------------- */

const template = (max: number) =>
  z
    .string()
    .trim()
    .min(1, "Hay un texto vacío")
    .max(max, `El texto no puede pasar de ${max} caracteres`)
    .superRefine((text, ctx) => {
      for (const message of validateTemplate(text)) ctx.addIssue({ code: "custom", message });
    });

function isTimezone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

const fieldsSchema = z.object({
  name: z.string().trim().min(1, "Ponle un nombre a la campaña").max(80),
  greetings: z.array(template(500)).max(20),
  bodies: z.array(template(4000)).max(20),
  textMode: z.enum(["junto", "separado"]),
  captionMode: z.enum(["texto_aparte", "comentario_del_primer_adjunto"]),
  delayMinSec: z.number().int().min(20, "La pausa mínima es de 20 segundos").max(7200),
  delayMaxSec: z.number().int().max(7200),
  typingSim: z.boolean(),
  dailyCap: z.number().int().min(1).max(200, "El tope diario máximo es 200"),
  windowStartHour: z.number().int().min(0).max(23),
  windowEndHour: z.number().int().min(1).max(24),
  timezone: z.string().refine(isTimezone, "Zona horaria desconocida"),
  defaultCountryCode: z
    .string()
    .trim()
    .regex(/^\+?[1-9]\d{0,3}$/, "El código de país son de 1 a 4 dígitos, por ejemplo 51")
    .transform((code) => code.replace("+", ""))
    .nullable(),
});

/** Lo que se puede escribir de una campaña; todo opcional salvo el nombre al crearla. */
export type CampaignFields = z.infer<typeof fieldsSchema>;

const DEFAULTS: Omit<CampaignFields, "name" | "timezone"> = {
  greetings: [],
  bodies: [],
  textMode: "junto",
  captionMode: "texto_aparte",
  delayMinSec: 45,
  delayMaxSec: 120,
  typingSim: true,
  dailyCap: 40,
  windowStartHour: 9,
  windowEndHour: 20,
  // La marca no guarda su país: no hay de dónde sugerirlo.
  defaultCountryCode: null,
};

/** Valida el conjunto completo: los límites cruzados no se pueden mirar campo a campo. */
export function parseCampaignFields(raw: unknown): CampaignFields {
  const parsed = fieldsSchema
    .refine((f) => f.delayMaxSec >= f.delayMinSec, "La pausa máxima no puede ser menor que la mínima")
    .refine((f) => f.windowEndHour > f.windowStartHour, "El horario debe terminar después de empezar")
    .safeParse(raw);
  if (!parsed.success) {
    throw new CampaignError("invalid", parsed.error.issues[0]?.message ?? "Datos inválidos");
  }
  return parsed.data;
}

function defined<T extends object>(patch: T): Partial<T> {
  return Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) as Partial<T>;
}

function ownCampaign(organizationId: string, campaignId: string) {
  return scoped(schema.waWebCampaign.organizationId, organizationId, eq(schema.waWebCampaign.id, campaignId));
}

function ofCampaign(organizationId: string, campaignId: string) {
  return scoped(
    schema.waWebCampaignRecipient.organizationId,
    organizationId,
    eq(schema.waWebCampaignRecipient.campaignId, campaignId)
  );
}

const notFound = () => new CampaignError("not_found", "La campaña no existe");

/** La fila con candado hasta el final de la transacción. */
async function lockCampaign(
  tx: Tx,
  organizationId: string,
  campaignId: string,
  allowed: readonly WaWebCampaignStatus[]
): Promise<Campaign> {
  const [row] = await tx
    .select()
    .from(schema.waWebCampaign)
    .where(ownCampaign(organizationId, campaignId))
    .limit(1)
    .for("no key update");
  if (!row) throw notFound();
  assertStatus(row, allowed);
  return row;
}

function assertStatus(campaign: Campaign, allowed: readonly WaWebCampaignStatus[]): void {
  if (!allowed.includes(campaign.status)) {
    throw new CampaignError("bad_state", `No se puede hacer con la campaña ${campaign.status}`);
  }
}

const EDITABLE = ["borrador", "pausada"] as const;

async function readCampaign(organizationId: string, campaignId: string): Promise<Campaign> {
  const [row] = await getDb()
    .select()
    .from(schema.waWebCampaign)
    .where(ownCampaign(organizationId, campaignId))
    .limit(1);
  if (!row) throw notFound();
  return row;
}

async function patchCampaign(
  tx: Tx,
  campaign: Campaign,
  patch: Partial<typeof schema.waWebCampaign.$inferInsert>
): Promise<Campaign> {
  const [row] = await tx
    .update(schema.waWebCampaign)
    .set({ ...patch, updatedAt: new Date() })
    .where(ownCampaign(campaign.organizationId, campaign.id))
    .returning();
  return row!;
}

export async function createCampaign(input: {
  organizationId: string;
  brandId: string;
  userId: string | null;
  fields: Partial<CampaignFields>;
}): Promise<Campaign> {
  const brand = await getBrand(input.organizationId, input.brandId);
  const fields = parseCampaignFields({
    ...DEFAULTS,
    timezone: isTimezone(brand.timezone) ? brand.timezone : "America/Lima",
    ...defined(input.fields),
  });
  const [row] = await getDb()
    .insert(schema.waWebCampaign)
    .values({
      ...fields,
      id: newId("waWebCampaign"),
      organizationId: input.organizationId,
      brandId: brand.id,
      createdBy: input.userId,
    })
    .returning();
  return row!;
}

export async function updateCampaign(
  organizationId: string,
  campaignId: string,
  patch: Partial<CampaignFields>
): Promise<Campaign> {
  return getDb().transaction(async (tx) => {
    const campaign = await lockCampaign(tx, organizationId, campaignId, EDITABLE);
    const fields = parseCampaignFields({ ...campaign, ...defined(patch) });
    if (patch.greetings !== undefined || patch.bodies !== undefined) {
      // Lo que quedó en cola con el texto anterior se vuelve a armar al reclamarlo.
      await tx
        .update(schema.waWebCampaignRecipient)
        .set({ renderedText: null })
        .where(and(ofCampaign(organizationId, campaignId), waiting(new Date())));
    }
    return patchCampaign(tx, campaign, fields);
  });
}

/** Lo que nadie tiene tomado: pendiente, o en curso con el arriendo vencido. */
export function waiting(now: Date) {
  const r = schema.waWebCampaignRecipient;
  return or(eq(r.status, "pendiente"), and(eq(r.status, "en_curso"), lt(r.leaseUntil, now)));
}

/** Solo en borrador: después, la campaña es el registro de lo que se envió. */
export async function deleteCampaign(organizationId: string, campaignId: string): Promise<void> {
  const files = await getDb().transaction(async (tx) => {
    await lockCampaign(tx, organizationId, campaignId, ["borrador"]);
    const attachments = await tx
      .select({ id: schema.waWebCampaignAttachment.id })
      .from(schema.waWebCampaignAttachment)
      .where(
        scoped(
          schema.waWebCampaignAttachment.organizationId,
          organizationId,
          eq(schema.waWebCampaignAttachment.campaignId, campaignId)
        )
      );
    await tx.delete(schema.waWebCampaign).where(ownCampaign(organizationId, campaignId));
    return attachments;
  });
  for (const { id } of files) await removeFile(organizationId, id);
}

/** `brandIds`: marcas visibles para quien pregunta. */
export async function listCampaigns(
  organizationId: string,
  brandIds: string[] | "all",
  statuses?: readonly WaWebCampaignStatus[]
): Promise<Campaign[]> {
  if (brandIds !== "all" && brandIds.length === 0) return [];
  return getDb()
    .select()
    .from(schema.waWebCampaign)
    .where(
      scoped(
        schema.waWebCampaign.organizationId,
        organizationId,
        brandIds === "all" ? undefined : inArray(schema.waWebCampaign.brandId, brandIds),
        statuses ? inArray(schema.waWebCampaign.status, [...statuses]) : undefined
      )
    )
    .orderBy(desc(schema.waWebCampaign.createdAt));
}

export type CampaignDetail = Campaign & {
  attachments: CampaignAttachment[];
  counts: Record<WaWebRecipientStatus, number>;
};

/** `null` si no existe o es de una marca que quien pregunta no ve. */
export async function getCampaign(
  organizationId: string,
  brandIds: string[] | "all",
  campaignId: string
): Promise<CampaignDetail | null> {
  const db = getDb();
  const [campaign] = await db
    .select()
    .from(schema.waWebCampaign)
    .where(ownCampaign(organizationId, campaignId))
    .limit(1);
  if (!campaign || (brandIds !== "all" && !brandIds.includes(campaign.brandId))) return null;
  const rows = await db
    .select({ status: schema.waWebCampaignRecipient.status, n: sql<number>`count(*)::int` })
    .from(schema.waWebCampaignRecipient)
    .where(ofCampaign(organizationId, campaignId))
    .groupBy(schema.waWebCampaignRecipient.status);
  const counts = { pendiente: 0, en_curso: 0, enviado: 0, fallido: 0, omitido: 0 };
  for (const { status, n } of rows) counts[status] = n;
  return { ...campaign, attachments: await listAttachments(organizationId, campaignId), counts };
}

export async function listRecipients(
  organizationId: string,
  campaignId: string,
  opts: { status?: WaWebRecipientStatus; limit: number; offset: number }
): Promise<CampaignRecipient[]> {
  const r = schema.waWebCampaignRecipient;
  return getDb()
    .select()
    .from(r)
    .where(and(ofCampaign(organizationId, campaignId), opts.status ? eq(r.status, opts.status) : undefined))
    .orderBy(asc(r.position))
    .limit(opts.limit)
    .offset(opts.offset);
}

/* ---------------- Destinatarios ---------------- */

export type RecipientMapping = {
  /** Cabecera de la columna del teléfono. */
  phone: string;
  /** Cabecera de la columna del nombre. */
  name?: string | null;
};

export type ImportCounts = {
  /** Filas leídas (o contactos encontrados por etiqueta). */
  read: number;
  /** Quedaron pendientes de envío. */
  added: number;
  /** Sin un teléfono utilizable: no se guardan. */
  invalid: number;
  duplicated: number;
  optedOut: number;
};

export type ResolvedPhone = {
  /** Solo dígitos, de 8 a 15. */
  phone: string;
  /** `falta`: parece un número local y no hay código de país con que completarlo. */
  countryCode: "incluido" | "completado" | "falta";
};

/**
 * Teléfono del archivo → solo dígitos, o null si no sirve. Con 10 dígitos o
 * menos se toma por local y se le antepone `defaultCountryCode`, salvo que ya
 * empiece con él y le queden 8 o más (misma regla que `phoneFromCsv`). Con `+`
 * o `00` ya es internacional y no se toca.
 *
 * La notación científica de Excel (`5.19E+10`) perdió cifras: sería el número
 * de otra persona.
 */
export function resolvePhone(
  raw: string | null | undefined,
  defaultCountryCode: string | null = null
): ResolvedPhone | null {
  const s = (raw ?? "").trim().replace(/^p:/i, "").trim();
  if (/\de[+-]?\d/i.test(s)) return null;
  const all = s.replace(/\D/g, "");
  const international = s.startsWith("+") || all.startsWith("00");
  const digits = all.replace(/^00/, "");
  if (digits.length < 8) return null;
  let phone = digits;
  let countryCode: ResolvedPhone["countryCode"] = "incluido";
  if (!international && digits.length <= 10) {
    const cc = defaultCountryCode;
    if (!cc) countryCode = "falta";
    else if (!(digits.startsWith(cc) && digits.length - cc.length >= 8)) {
      phone = cc + digits.replace(/^0+/, "");
      countryCode = "completado";
    }
  }
  phone = normalizeMx(phone);
  return /^\d{8,15}$/.test(phone) ? { phone, countryCode } : null;
}

/** El nombre de respaldo de un contacto es su teléfono: eso no es un nombre. */
function realName(name: string | null | undefined): string | null {
  const n = (name ?? "").trim();
  return !n || /^\+?[\d\s-]+$/.test(n) || n.startsWith("Contacto de ") ? null : n.slice(0, 120);
}

function readCsv(bytes: Uint8Array): ParsedCsv {
  if (bytes.byteLength > MAX_CSV_BYTES) throw new CampaignError("invalid", "El archivo pasa de 5 MB");
  // Es `decodeCsv` + `detectDelimiter` + `parseCsvText`, con las filas parejas.
  const csv = parseLeadCsv(bytes);
  if (csv.headers.length === 0 || csv.rows.length === 0) {
    throw new CampaignError("invalid", "El archivo no tiene filas");
  }
  if (csv.rows.length > MAX_CSV_ROWS) {
    throw new CampaignError("invalid", `El archivo pasa de ${MAX_CSV_ROWS} filas`);
  }
  return csv;
}

export type CsvPreview = {
  headers: string[];
  suggested: { phone: string | null; name: string | null };
  sample: string[][];
  rows: number;
  /** Filas según su teléfono, en la columna elegida (o la sugerida); null si no hay ninguna. */
  phones: {
    invalid: number;
    /** Quedarían sin código de país: el mensaje podría no llegar o llegarle a otro. */
    withoutCountryCode: number;
    /** Se completarían con `defaultCountryCode`. */
    completed: number;
  } | null;
};

export function previewCsv(
  bytes: Uint8Array,
  opts: { phone?: string | null; defaultCountryCode?: string | null } = {}
): CsvPreview {
  const { headers, rows } = readCsv(bytes);
  const fields = suggestMapping(headers);
  const headerOf = (field: string) => headers.find((h) => fields[h] === field) ?? null;
  const suggestedPhone = headerOf("phone");
  const phoneAt = headers.indexOf(opts.phone ?? suggestedPhone ?? "");
  const resolved = rows.map((row) => resolvePhone(row[phoneAt], opts.defaultCountryCode));
  const count = (kind: ResolvedPhone["countryCode"]) => resolved.filter((p) => p?.countryCode === kind).length;
  return {
    headers,
    suggested: { phone: suggestedPhone, name: headerOf("fullName") ?? headerOf("firstName") },
    sample: rows.slice(0, 5),
    rows: rows.length,
    phones:
      phoneAt < 0
        ? null
        : {
            invalid: resolved.filter((p) => p === null).length,
            withoutCountryCode: count("falta"),
            completed: count("completado"),
          },
  };
}

type Candidate = {
  phone: string;
  name: string | null;
  vars: Record<string, string>;
  contactId: string;
  optedOut: boolean;
};

export async function importRecipients(
  organizationId: string,
  campaignId: string,
  bytes: Uint8Array,
  mapping: RecipientMapping,
  userId: string | null = null
): Promise<ImportCounts> {
  const { headers, rows } = readCsv(bytes);
  const phoneAt = headers.indexOf(mapping.phone);
  const nameAt = mapping.name ? headers.indexOf(mapping.name) : -1;
  if (phoneAt < 0) throw new CampaignError("invalid", "Elige la columna del teléfono");
  if (mapping.name && nameAt < 0) throw new CampaignError("invalid", "La columna del nombre no existe");

  const campaign = await readCampaign(organizationId, campaignId);
  assertStatus(campaign, EDITABLE);
  const tag = campaignTag(campaign.name);
  const already = await phonesOf(getDb(), campaign);

  const fresh = new Map<string, { name: string | null; vars: Record<string, string> }>();
  const repeated: string[] = [];
  let invalid = 0;
  for (const row of rows) {
    const phone = resolvePhone(row[phoneAt], campaign.defaultCountryCode)?.phone;
    if (!phone) invalid++;
    else if (already.has(phone) || fresh.has(phone)) repeated.push(phone);
    else {
      fresh.set(phone, {
        name: nameAt < 0 ? null : realName(row[nameAt]),
        vars: Object.fromEntries(
          headers.flatMap((h, i) => (h && row[i] ? [[h.slice(0, 80), row[i].slice(0, 500)]] : []))
        ),
      });
    }
  }

  const people = [...fresh].map(([phone, { name }]) => ({ phone, name }));
  const candidates: Candidate[] = [];
  for (let i = 0; i < people.length; i += CHUNK) {
    const batch = people.slice(i, i + CHUNK);
    const contacts = await upsertContacts(organizationId, batch, tag);
    await createLeads(campaign, [...new Set([...contacts.values()].map((c) => c.id))], userId);
    for (const { phone, name } of batch) {
      const contact = contacts.get(phone)!;
      candidates.push({
        phone,
        name: name ?? realName(contact.name),
        vars: fresh.get(phone)!.vars,
        contactId: contact.id,
        optedOut: contact.optedOutAt !== null,
      });
    }
  }
  return { read: rows.length, invalid, ...(await saveRecipients(campaign, candidates, repeated)) };
}

/** `campaña:<nombre>`; sin comas, porque el filtro de etiquetas las usa de separador. */
export function campaignTag(name: string): string {
  return normalizeTag(`campaña:${name.replaceAll(",", " ")}`)!;
}

type ContactRef = Pick<
  typeof schema.contact.$inferSelect,
  "id" | "phone" | "waIdentity" | "name" | "optedOutAt"
>;

/**
 * Contacto de cada teléfono, creando los que faltan. Es
 * `getOrCreateContactByIdentity` por lotes, con su mismo criterio: coincide por
 * identidad o por teléfono, gana el más antiguo y un archivado se reactiva.
 */
async function upsertContacts(
  organizationId: string,
  people: { phone: string; name: string | null }[],
  tag: string
): Promise<Map<string, ContactRef>> {
  const db = getDb();
  const c = schema.contact;
  const columns = { id: c.id, phone: c.phone, waIdentity: c.waIdentity, name: c.name, optedOutAt: c.optedOutAt };
  const byPhone = new Map<string, ContactRef>();
  const find = async (phones: string[]) => {
    const wanted = new Set(phones);
    const rows = await db
      .select(columns)
      .from(c)
      .where(
        scoped(
          c.organizationId,
          organizationId,
          eq(c.channel, "whatsapp"),
          or(inArray(c.waIdentity, phones), inArray(c.phone, phones))
        )
      )
      .orderBy(asc(c.createdAt));
    for (const row of rows) {
      for (const key of [row.waIdentity, row.phone]) {
        if (key && wanted.has(key) && !byPhone.has(key)) byPhone.set(key, row);
      }
    }
  };

  await find(people.map((p) => p.phone));
  const missing = people.filter((p) => !byPhone.has(p.phone));
  const created = new Set<string>();
  if (missing.length > 0) {
    const inserted = await db
      .insert(c)
      .values(
        missing.map(({ phone, name }) => ({
          id: newId("contact"),
          organizationId,
          waIdentity: phone,
          phone,
          name: name ?? phone,
          tags: [tag],
        }))
      )
      .onConflictDoNothing({
        target: [schema.contact.organizationId, schema.contact.channel, schema.contact.waIdentity],
      })
      .returning(columns);
    for (const row of inserted) {
      byPhone.set(row.waIdentity, row);
      created.add(row.id);
    }
    // Los que otro proceso creó entre la búsqueda y el alta.
    const raced = missing.filter((p) => !byPhone.has(p.phone)).map((p) => p.phone);
    if (raced.length > 0) await find(raced);
  }

  const existing = [...new Set([...byPhone.values()].map((row) => row.id))].filter((id) => !created.has(id));
  if (existing.length > 0) {
    // El nombre del archivo solo reemplaza al de respaldo, nunca a uno real.
    const names = new Map<string, string>();
    for (const { phone, name } of people) {
      const row = byPhone.get(phone)!;
      if (name && !created.has(row.id) && !realName(row.name)) names.set(row.id, name);
    }
    const cases = [...names].map(([id, name]) => sql`when ${id} then ${name}`);
    await db
      .update(c)
      .set({
        tags: sql`case when ${tag} = any(${c.tags}) then ${c.tags} else array_append(${c.tags}, ${tag}) end`,
        // Sin teléfono solo pudo coincidir por identidad, que es el teléfono.
        phone: sql`coalesce(${c.phone}, ${c.waIdentity})`,
        archivedAt: null,
        updatedAt: new Date(),
        ...(cases.length > 0
          ? { name: sql`case ${c.id} ${sql.join(cases, sql` `)} else ${c.name} end` }
          : {}),
      })
      .where(scoped(c.organizationId, organizationId, inArray(c.id, existing)));
  }
  return byPhone;
}

/**
 * Lead en la primera etapa abierta para quien no lo tenía en la marca: es
 * `createLeadForContact` por lotes. El evento de nacimiento sigue saliendo por
 * `recordLeadsCreated`, en la única puerta de la bitácora de etapas.
 */
async function createLeads(campaign: Campaign, contactIds: string[], userId: string | null): Promise<void> {
  const { organizationId, brandId } = campaign;
  const db = getDb();
  const [stage] = await db
    .select({ id: schema.pipelineStage.id })
    .from(schema.pipelineStage)
    .where(scoped(schema.pipelineStage.organizationId, organizationId, eq(schema.pipelineStage.kind, "open")))
    .orderBy(asc(schema.pipelineStage.position))
    .limit(1);
  if (!stage || contactIds.length === 0) return;
  const [last] = await db
    .select({ position: sql<number>`coalesce(max(${schema.lead.position}), -1)::int` })
    .from(schema.lead)
    .where(scoped(schema.lead.organizationId, organizationId, eq(schema.lead.stageId, stage.id)));
  const at = new Date();
  const leads = await db
    .insert(schema.lead)
    .values(
      contactIds.map((contactId, i) => ({
        id: newId("lead"),
        organizationId,
        brandId,
        contactId,
        stageId: stage.id,
        position: (last?.position ?? -1) + 1 + i,
        lastActivityAt: at,
      }))
    )
    .onConflictDoNothing({ target: [schema.lead.contactId, schema.lead.brandId] })
    .returning({ id: schema.lead.id, contactId: schema.lead.contactId });

  await recordLeadsCreated({
    organizationId,
    stageId: stage.id,
    leads,
    occurredAt: at,
    actorUserId: userId,
    source: "dueno",
  });
}

/** Contactos de la marca (con lead o conversación en ella) que tengan alguna de las etiquetas. */
export async function addRecipientsByTags(
  organizationId: string,
  campaignId: string,
  tags: string[]
): Promise<ImportCounts> {
  const wanted = normalizeTags(tags);
  if (wanted.length === 0) throw new CampaignError("invalid", "Elige al menos una etiqueta");
  const campaign = await readCampaign(organizationId, campaignId);
  assertStatus(campaign, EDITABLE);

  const db = getDb();
  const hasLead = db
    .select({ id: schema.lead.id })
    .from(schema.lead)
    .where(
      scoped(
        schema.lead.organizationId,
        organizationId,
        eq(schema.lead.contactId, schema.contact.id),
        eq(schema.lead.brandId, campaign.brandId)
      )
    );
  const hasConversation = db
    .select({ id: schema.conversation.id })
    .from(schema.conversation)
    .where(
      scoped(
        schema.conversation.organizationId,
        organizationId,
        eq(schema.conversation.contactId, schema.contact.id),
        eq(schema.conversation.brandId, campaign.brandId),
        eq(schema.conversation.isTest, false)
      )
    );
  const contacts = await db
    .select({
      id: schema.contact.id,
      phone: schema.contact.phone,
      name: schema.contact.name,
      optedOutAt: schema.contact.optedOutAt,
    })
    .from(schema.contact)
    .where(
      scoped(
        schema.contact.organizationId,
        organizationId,
        eq(schema.contact.channel, "whatsapp"),
        isNull(schema.contact.archivedAt),
        isNotNull(schema.contact.phone),
        arrayOverlaps(schema.contact.tags, wanted),
        or(exists(hasLead), exists(hasConversation))
      )
    )
    .orderBy(asc(schema.contact.createdAt), asc(schema.contact.id))
    .limit(MAX_CSV_ROWS + 1);
  if (contacts.length > MAX_CSV_ROWS) {
    throw new CampaignError("invalid", `Esas etiquetas suman más de ${MAX_CSV_ROWS} contactos`);
  }

  const already = await phonesOf(db, campaign);
  const candidates: Candidate[] = [];
  const repeated: string[] = [];
  let invalid = 0;
  for (const c of contacts) {
    // Sin completar: el teléfono de un contacto ya es su identidad de WhatsApp.
    const phone = resolvePhone(c.phone)?.phone;
    if (!phone) invalid++;
    else if (already.has(phone)) repeated.push(phone);
    else {
      already.add(phone);
      candidates.push({
        phone,
        name: realName(c.name),
        vars: {},
        contactId: c.id,
        optedOut: c.optedOutAt !== null,
      });
    }
  }
  return { read: contacts.length, invalid, ...(await saveRecipients(campaign, candidates, repeated)) };
}

async function phonesOf(db: Pick<Tx, "select">, campaign: Campaign): Promise<Set<string>> {
  const rows = await db
    .select({ phone: schema.waWebCampaignRecipient.phone })
    .from(schema.waWebCampaignRecipient)
    .where(ofCampaign(campaign.organizationId, campaign.id));
  return new Set(rows.map((r) => r.phone));
}

/**
 * Escribe los destinatarios con la campaña bloqueada. Los repetidos dejan una
 * sola fila de registro por teléfono: volver a subir el mismo archivo no la
 * multiplica.
 */
async function saveRecipients(
  stale: Campaign,
  candidates: Candidate[],
  repeated: string[]
): Promise<Pick<ImportCounts, "added" | "duplicated" | "optedOut">> {
  const { organizationId, brandId, id: campaignId } = stale;
  const r = schema.waWebCampaignRecipient;
  return getDb().transaction(async (tx) => {
    const campaign = await lockCampaign(tx, organizationId, campaignId, EDITABLE);
    // Otra carga pudo entrar mientras se resolvían los contactos.
    const taken = await phonesOf(tx, campaign);
    const fresh = candidates.filter((c) => !taken.has(c.phone));
    const duplicates = [...repeated, ...candidates.filter((c) => taken.has(c.phone)).map((c) => c.phone)];
    const noted = await tx
      .select({ phone: r.phone })
      .from(r)
      .where(and(ofCampaign(organizationId, campaignId), eq(r.reason, "duplicado")));
    const notedPhones = new Set(noted.map((n) => n.phone));
    const newDuplicates = [...new Set(duplicates)].filter((phone) => !notedPhones.has(phone));

    const [last] = await tx
      .select({ position: sql<number>`coalesce(max(${r.position}), -1)::int` })
      .from(r)
      .where(ofCampaign(organizationId, campaignId));
    let position = (last?.position ?? -1) + 1;
    const base = () => ({
      id: newId("waWebCampaignRecipient"),
      organizationId,
      brandId,
      campaignId,
      position: position++,
    });
    const rows: (typeof r.$inferInsert)[] = [
      ...fresh.map(({ optedOut, ...c }) => ({
        ...base(),
        ...c,
        ...(optedOut ? { status: "omitido" as const, reason: "baja" as const } : {}),
      })),
      ...newDuplicates.map((phone) => ({
        ...base(),
        phone,
        status: "omitido" as const,
        reason: "duplicado" as const,
      })),
    ];
    for (let i = 0; i < rows.length; i += CHUNK) {
      await tx.insert(r).values(rows.slice(i, i + CHUNK));
    }
    const optedOut = fresh.filter((c) => c.optedOut).length;
    await patchCampaign(tx, campaign, {
      total: campaign.total + rows.length,
      skipped: campaign.skipped + optedOut + newDuplicates.length,
    });
    return { added: fresh.length - optedOut, duplicated: duplicates.length, optedOut };
  });
}

/* ---------------- Adjuntos ---------------- */

export async function listAttachments(organizationId: string, campaignId: string): Promise<CampaignAttachment[]> {
  return getDb()
    .select()
    .from(schema.waWebCampaignAttachment)
    .where(
      scoped(
        schema.waWebCampaignAttachment.organizationId,
        organizationId,
        eq(schema.waWebCampaignAttachment.campaignId, campaignId)
      )
    )
    .orderBy(asc(schema.waWebCampaignAttachment.position));
}

/** Adjunto de una campaña de esa marca (el archivo se lee con `readMediaFile(org, id)`). */
export async function getAttachment(
  organizationId: string,
  brandId: string,
  attachmentId: string
): Promise<CampaignAttachment | null> {
  const [row] = await getDb()
    .select()
    .from(schema.waWebCampaignAttachment)
    .where(
      scoped(
        schema.waWebCampaignAttachment.organizationId,
        organizationId,
        eq(schema.waWebCampaignAttachment.brandId, brandId),
        eq(schema.waWebCampaignAttachment.id, attachmentId)
      )
    )
    .limit(1);
  return row ?? null;
}

/** Lanza `MediaValidationError` si el tipo o el tamaño no se pueden enviar. */
export async function addAttachment(
  organizationId: string,
  campaignId: string,
  file: { data: Buffer; mimeType: string; fileName: string }
): Promise<CampaignAttachment> {
  if (file.data.byteLength > MAX_ATTACHMENT_BYTES) {
    throw new MediaValidationError("too_large", "La extensión envía archivos de hasta 45 MB");
  }
  const outgoing = validateOutgoing(file.mimeType, file.data.byteLength);
  if (file.data.byteLength === 0) throw new CampaignError("invalid", "El archivo está vacío");
  assertStatus(await readCampaign(organizationId, campaignId), EDITABLE);

  const id = newId("waWebCampaignAttachment");
  const storagePath = await saveMediaFile(organizationId, id, file.data);
  try {
    return await getDb().transaction(async (tx) => {
      const campaign = await lockCampaign(tx, organizationId, campaignId, EDITABLE);
      const a = schema.waWebCampaignAttachment;
      const [current] = await tx
        .select({ n: sql<number>`count(*)::int`, last: sql<number>`coalesce(max(${a.position}), -1)::int` })
        .from(a)
        .where(scoped(a.organizationId, organizationId, eq(a.campaignId, campaignId)));
      if ((current?.n ?? 0) >= MAX_ATTACHMENTS) {
        throw new CampaignError("invalid", `Una campaña lleva hasta ${MAX_ATTACHMENTS} adjuntos`);
      }
      const [row] = await tx
        .insert(a)
        .values({
          id,
          organizationId,
          brandId: campaign.brandId,
          campaignId,
          kind: file.mimeType === "application/pdf" ? "pdf" : outgoing,
          mimeType: file.mimeType,
          fileName: file.fileName.trim().slice(0, 200) || "archivo",
          fileSize: file.data.byteLength,
          storagePath,
          position: (current?.last ?? -1) + 1,
        })
        .returning();
      return row!;
    });
  } catch (err) {
    await removeFile(organizationId, id);
    throw err;
  }
}

/** `false` si no existe en la campaña. */
export async function removeAttachment(
  organizationId: string,
  campaignId: string,
  attachmentId: string
): Promise<boolean> {
  const removed = await getDb().transaction(async (tx) => {
    await lockCampaign(tx, organizationId, campaignId, EDITABLE);
    return tx
      .delete(schema.waWebCampaignAttachment)
      .where(
        scoped(
          schema.waWebCampaignAttachment.organizationId,
          organizationId,
          eq(schema.waWebCampaignAttachment.campaignId, campaignId),
          eq(schema.waWebCampaignAttachment.id, attachmentId)
        )
      )
      .returning({ id: schema.waWebCampaignAttachment.id });
  });
  if (removed.length === 0) return false;
  await removeFile(organizationId, attachmentId);
  return true;
}

async function removeFile(organizationId: string, attachmentId: string): Promise<void> {
  await rm(mediaFilePath(organizationId, attachmentId), { force: true }).catch(() => {
    console.warn("[waweb] no se pudo borrar el archivo del adjunto", attachmentId);
  });
}

/* ---------------- Estados ---------------- */

/** `consent`: la persona marcó la casilla de consentimiento en este pedido. */
export async function startCampaign(input: {
  organizationId: string;
  campaignId: string;
  userId: string | null;
  consent?: boolean;
}): Promise<Campaign> {
  const { organizationId, campaignId } = input;
  return getDb().transaction(async (tx) => {
    const campaign = await lockCampaign(tx, organizationId, campaignId, ["borrador"]);
    if (!campaign.consentAt && !input.consent) {
      throw new CampaignError(
        "consent_required",
        "Confirma que estas personas te dieron su número o ya son clientes"
      );
    }
    requireBody(campaign);
    const [pending] = await tx
      .select({ id: schema.waWebCampaignRecipient.id })
      .from(schema.waWebCampaignRecipient)
      .where(and(ofCampaign(organizationId, campaignId), eq(schema.waWebCampaignRecipient.status, "pendiente")))
      .limit(1);
    if (!pending) throw new CampaignError("invalid", "La campaña no tiene destinatarios pendientes");
    const now = new Date();
    return patchCampaign(tx, campaign, {
      status: "activa",
      startedAt: now,
      ...(campaign.consentAt ? {} : { consentAt: now, consentBy: input.userId }),
    });
  });
}

function requireBody(campaign: Campaign): void {
  if (campaign.bodies.length === 0) throw new CampaignError("invalid", "Escribe al menos un texto");
}

export async function pauseCampaign(organizationId: string, campaignId: string): Promise<Campaign> {
  return getDb().transaction(async (tx) => {
    const campaign = await lockCampaign(tx, organizationId, campaignId, ["activa"]);
    return patchCampaign(tx, campaign, { status: "pausada" });
  });
}

export async function resumeCampaign(organizationId: string, campaignId: string): Promise<Campaign> {
  return getDb().transaction(async (tx) => {
    const campaign = await lockCampaign(tx, organizationId, campaignId, ["pausada"]);
    requireBody(campaign);
    return patchCampaign(tx, campaign, { status: "activa", consecutiveFailures: 0 });
  });
}

/** Lo que alguien tiene en curso termina y se reporta; lo demás queda omitido. */
export async function cancelCampaign(organizationId: string, campaignId: string): Promise<Campaign> {
  return getDb().transaction(async (tx) => {
    const campaign = await lockCampaign(tx, organizationId, campaignId, ["borrador", "activa", "pausada"]);
    const now = new Date();
    const cancelled = await tx
      .update(schema.waWebCampaignRecipient)
      .set({ status: "omitido", reason: "cancelado", leaseUntil: null })
      .where(and(ofCampaign(organizationId, campaignId), waiting(now)))
      .returning({ id: schema.waWebCampaignRecipient.id });
    return patchCampaign(tx, campaign, {
      status: "cancelada",
      finishedAt: now,
      skipped: campaign.skipped + cancelled.length,
    });
  });
}
