import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import type { LeadImportMapping } from "@/lib/db/schema";
import { scoped } from "@/lib/db/tenant";
import { normalizeLanguages, type Lang } from "@/lib/languages";
import {
  buildLeadRows,
  detectFormLanguage,
  languageForCountry,
  leadLanguage,
  mergeMapping,
  parseLeadCsv,
  type ColumnMapping,
  type CsvDelimiter,
  type CsvEncoding,
  type LeadCsvRow,
} from "@/lib/lead-csv";
import { getBrand, type Brand } from "@/server/brands";
import { emailEnabled } from "@/server/email/flag";
import { brandEmailReady } from "@/server/email/settings";
import { EMAIL_PREFIX } from "@/server/inbox/identity";
import { decideRow, rowKeyOf, type RowDecision } from "@/server/lead-imports/decide";

/**
 * 027 — Lectura y vista previa de una importación (B1). `analyzeLeadFile`
 * no escribe nada: la usan la vista previa y, de nuevo, la confirmación
 * (`commit.ts`), que así decide con el estado de la base de ese momento.
 */

export const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_ROWS = 5000;

export class LeadImportError extends Error {
  code: "empty" | "too_large" | "too_many_rows" | "no_contact_columns" | "not_found" | "invalid";
  constructor(code: LeadImportError["code"], message: string) {
    super(message);
    this.name = "LeadImportError";
    this.code = code;
  }
}

export type BrandContext = {
  brand: Brand;
  agentName: string;
  languages: Lang[];
  primaryLanguage: Lang;
};

export async function loadBrandContext(organizationId: string, brandId: string): Promise<BrandContext> {
  const brand = await getBrand(organizationId, brandId);
  const [profile] = await getDb()
    .select({ name: schema.agentProfile.name, languages: schema.agentProfile.languages })
    .from(schema.agentProfile)
    .where(scoped(schema.agentProfile.organizationId, organizationId, eq(schema.agentProfile.brandId, brandId)))
    .limit(1);
  const languages = normalizeLanguages(profile?.languages);
  return {
    brand,
    agentName: profile?.name?.trim() || brand.name,
    languages,
    primaryLanguage: languages[0] ?? "es",
  };
}

/** Asignación guardada de la última importación de la marca con alguno de estos formularios. */
async function savedMapping(
  organizationId: string,
  brandId: string,
  formIds: string[]
): Promise<Record<string, string> | null> {
  if (formIds.length === 0) return null;
  const recent = await getDb()
    .select({ mapping: schema.leadImport.mapping })
    .from(schema.leadImport)
    .where(scoped(schema.leadImport.organizationId, organizationId, eq(schema.leadImport.brandId, brandId)))
    .orderBy(desc(schema.leadImport.createdAt))
    .limit(30);
  const hit = recent.find((r) => (r.mapping.formIds ?? []).some((id) => formIds.includes(id)));
  return hit?.mapping.columns ?? null;
}

export type AnalyzedRow = LeadCsvRow & {
  rowKey: string | null;
  language: Lang;
  /** El idioma salió del formulario o del país (no del de la marca por descarte). */
  languageKnown: boolean;
  contactId: string | null;
  decision: RowDecision;
};

export type LeadFileAnalysis = {
  encoding: CsvEncoding;
  delimiter: CsvDelimiter;
  headers: string[];
  mapping: ColumnMapping;
  mappingSource: "guardada" | "sugerida" | "elegida";
  formIds: string[];
  formNames: string[];
  formLanguage: Lang | null;
  brand: BrandContext;
  /** Cómo saldría el correo con la configuración actual. */
  email: { flag: boolean; configured: boolean; willSend: boolean };
  rows: AnalyzedRow[];
};

export type AnalyzeOptions = {
  organizationId: string;
  brandId: string;
  bytes: Uint8Array;
  /** Asignación elegida en pantalla; sin ella, la guardada o la sugerida. */
  mapping?: Record<string, string> | null;
  templateName?: string | null;
  /** El usuario quiere correo (además, hace falta la bandera y el SMTP de la marca). */
  sendEmail?: boolean;
};

export async function analyzeLeadFile(opts: AnalyzeOptions): Promise<LeadFileAnalysis> {
  if (opts.bytes.length === 0) throw new LeadImportError("empty", "El archivo está vacío");
  if (opts.bytes.length > MAX_FILE_BYTES) {
    throw new LeadImportError("too_large", "El archivo pesa más de 5 MB");
  }
  const brand = await loadBrandContext(opts.organizationId, opts.brandId);
  const parsed = parseLeadCsv(opts.bytes);
  if (parsed.headers.length === 0 || parsed.rows.length === 0) {
    throw new LeadImportError("empty", "El archivo no tiene filas");
  }
  if (parsed.rows.length > MAX_ROWS) {
    throw new LeadImportError("too_many_rows", `El archivo tiene más de ${MAX_ROWS} filas`);
  }

  // Formularios del archivo (para recuperar la asignación y el idioma).
  const provisional = mergeMapping(parsed.headers, null);
  const formIdIdx = parsed.headers.findIndex((h) => provisional[h] === "formId");
  const formNameIdx = parsed.headers.findIndex((h) => provisional[h] === "formName");
  const formIds = unique(parsed.rows.map((r) => (formIdIdx >= 0 ? (r[formIdIdx] ?? "").replace(/^f:/i, "") : "")));
  const formNames = unique(parsed.rows.map((r) => (formNameIdx >= 0 ? r[formNameIdx] ?? "" : "")));

  let mappingSource: LeadFileAnalysis["mappingSource"] = "sugerida";
  let chosen: Record<string, string> | null = null;
  if (opts.mapping && Object.keys(opts.mapping).length > 0) {
    chosen = opts.mapping;
    mappingSource = "elegida";
  } else {
    chosen = await savedMapping(opts.organizationId, opts.brandId, formIds);
    if (chosen) mappingSource = "guardada";
  }
  const mapping = mergeMapping(parsed.headers, chosen);
  const mapped = Object.values(mapping);
  if (!mapped.includes("phone") && !mapped.includes("email")) {
    throw new LeadImportError(
      "no_contact_columns",
      "No encontré una columna de teléfono ni de email: asígnalas a mano"
    );
  }

  const questionHeaders = parsed.headers.filter((h) => mapping[h] !== "ignore");
  const formLanguage = detectFormLanguage(questionHeaders, formNames);
  const csvRows = buildLeadRows(parsed, mapping);

  // Correo: bandera + que el usuario lo pida + SMTP de la marca listo.
  const flag = emailEnabled();
  const configured = flag ? await brandEmailReady(opts.organizationId, opts.brandId) : false;
  const emailMode: "ok" | "correo_apagado" | "sin_smtp" = !flag || !opts.sendEmail
    ? "correo_apagado"
    : configured
      ? "ok"
      : "sin_smtp";

  const lookups = await lookupContacts(opts.organizationId, opts.brandId, csvRows);

  const seen = new Set<string>();
  const rows: AnalyzedRow[] = csvRows.map((r) => {
    const rowKey = r.invalid ? null : rowKeyOf(r);
    const duplicateInFile = rowKey !== null && seen.has(rowKey);
    if (rowKey) seen.add(rowKey);
    const contact = lookups.find(r);
    const derived = formLanguage ?? languageForCountry(r.nationality) ?? languageForCountry(r.country);
    const language = leadLanguage({
      formLanguage,
      nationality: r.nationality,
      country: r.country,
      brandLanguage: brand.primaryLanguage,
    });
    const decision = decideRow({
      invalid: r.invalid,
      duplicateInFile,
      alreadyImported: rowKey !== null && lookups.importedKeys.has(rowKey),
      hasPhone: Boolean(r.phone),
      hasEmail: Boolean(r.email),
      optedOut: Boolean(contact?.optedOutAt),
      emailOptedOut: Boolean(contact?.emailOptedOutAt),
      alreadyWrote: contact ? lookups.wrote.has(contact.id) : false,
      templateChosen: Boolean(opts.templateName),
      email: emailMode,
    });
    return {
      ...r,
      rowKey,
      language,
      languageKnown: derived !== null,
      contactId: contact?.id ?? null,
      decision,
    };
  });

  return {
    encoding: parsed.encoding,
    delimiter: parsed.delimiter,
    headers: parsed.headers,
    mapping,
    mappingSource,
    formIds,
    formNames,
    formLanguage,
    brand,
    email: { flag, configured, willSend: emailMode === "ok" },
    rows,
  };
}

function unique(values: string[]): string[] {
  return [...new Set(values.map((v) => v.trim()).filter(Boolean))];
}

type ContactHit = {
  id: string;
  waIdentity: string;
  phone: string | null;
  email: string | null;
  optedOutAt: Date | null;
  emailOptedOutAt: Date | null;
};

/**
 * Contactos ya existentes (por teléfono; si no, por email), quién ya escribió
 * a la marca y qué filas ya se importaron. Pocas consultas para todo el archivo.
 */
async function lookupContacts(organizationId: string, brandId: string, rows: LeadCsvRow[]) {
  const db = getDb();
  const phones = [...new Set(rows.map((r) => r.phone).filter((p): p is string => Boolean(p)))];
  const emails = [...new Set(rows.map((r) => r.email).filter((e): e is string => Boolean(e)))];
  const keys = rows.filter((r) => !r.invalid).map((r) => rowKeyOf(r));

  const contacts: ContactHit[] =
    phones.length || emails.length
      ? await db
          .select({
            id: schema.contact.id,
            waIdentity: schema.contact.waIdentity,
            phone: schema.contact.phone,
            email: schema.contact.email,
            optedOutAt: schema.contact.optedOutAt,
            emailOptedOutAt: schema.contact.emailOptedOutAt,
          })
          .from(schema.contact)
          .where(
            scoped(
              schema.contact.organizationId,
              organizationId,
              eq(schema.contact.channel, "whatsapp"),
              or(
                phones.length ? inArray(schema.contact.waIdentity, phones) : undefined,
                phones.length ? inArray(schema.contact.phone, phones) : undefined,
                emails.length ? inArray(sql`lower(${schema.contact.email})`, emails) : undefined,
                emails.length ? inArray(schema.contact.waIdentity, emails.map((e) => EMAIL_PREFIX + e)) : undefined
              )
            )
          )
          .orderBy(schema.contact.createdAt)
      : [];

  const byPhone = new Map<string, ContactHit>();
  const byEmail = new Map<string, ContactHit>();
  for (const c of contacts) {
    for (const p of [c.waIdentity, c.phone]) if (p && !byPhone.has(p)) byPhone.set(p, c);
    const e = c.email?.toLowerCase() ?? (c.waIdentity.startsWith(EMAIL_PREFIX) ? c.waIdentity.slice(EMAIL_PREFIX.length) : null);
    if (e && !byEmail.has(e)) byEmail.set(e, c);
  }

  const ids = contacts.map((c) => c.id);
  const wrote = new Set<string>(
    ids.length
      ? (
          await db
            .selectDistinct({ contactId: schema.conversation.contactId })
            .from(schema.message)
            .innerJoin(schema.conversation, eq(schema.conversation.id, schema.message.conversationId))
            .where(
              scoped(
                schema.conversation.organizationId,
                organizationId,
                and(
                  eq(schema.conversation.brandId, brandId),
                  eq(schema.conversation.isTest, false),
                  inArray(schema.conversation.contactId, ids),
                  eq(schema.message.direction, "in")
                )
              )
            )
        ).map((r) => r.contactId)
      : []
  );

  const importedKeys = new Set<string>(
    keys.length
      ? (
          await db
            .select({ rowKey: schema.leadImportRow.rowKey })
            .from(schema.leadImportRow)
            .where(
              scoped(schema.leadImportRow.organizationId, organizationId, inArray(schema.leadImportRow.rowKey, keys))
            )
        ).map((r) => r.rowKey)
      : []
  );

  return {
    wrote,
    importedKeys,
    find(r: LeadCsvRow): ContactHit | undefined {
      return (r.phone ? byPhone.get(r.phone) : undefined) ?? (r.email ? byEmail.get(r.email) : undefined);
    },
  };
}

/* ---------------- Respuesta de la vista previa ---------------- */

export type PreviewRowDto = {
  line: number;
  rowKey: string | null;
  name: string | null;
  phone: string | null;
  phoneRaw: string | null;
  phoneProblem: "vacio" | "imposible" | null;
  email: string | null;
  emailInvalid: string | null;
  country: string | null;
  nationality: string | null;
  days: string | null;
  language: Lang;
  formName: string | null;
  campaignName: string | null;
  createdTime: string | null;
  contactId: string | null;
  action: RowDecision["action"];
  /** Qué pasará por cada canal (estado + motivo). */
  send: { wa: RowDecision["wa"]; email: RowDecision["email"] };
};

export type PreviewSummary = {
  total: number;
  toImport: number;
  invalid: number;
  repeated: number;
  alreadyImported: number;
  newContacts: number;
  existingContacts: number;
  wa: Record<string, number>;
  email: Record<string, number>;
};

export function summarize(rows: AnalyzedRow[]): PreviewSummary {
  const s: PreviewSummary = {
    total: rows.length,
    toImport: 0,
    invalid: 0,
    repeated: 0,
    alreadyImported: 0,
    newContacts: 0,
    existingContacts: 0,
    wa: {},
    email: {},
  };
  for (const r of rows) {
    const a = r.decision.action;
    if (a === "invalida") s.invalid++;
    else if (a === "repetida") s.repeated++;
    else if (a === "ya_importada") s.alreadyImported++;
    else {
      s.toImport++;
      if (r.contactId) s.existingContacts++;
      else s.newContacts++;
      const wa = r.decision.wa.reason ?? r.decision.wa.status;
      const em = r.decision.email.reason ?? r.decision.email.status;
      s.wa[wa] = (s.wa[wa] ?? 0) + 1;
      s.email[em] = (s.email[em] ?? 0) + 1;
    }
  }
  return s;
}

/** Plantillas aprobadas de la marca, agrupadas por nombre con sus idiomas (para elegir en pantalla). */
export async function approvedTemplateNames(
  organizationId: string,
  brandId: string
): Promise<{ name: string; languages: string[] }[]> {
  const rows = await getDb()
    .select({ name: schema.template.name, language: schema.template.language })
    .from(schema.template)
    .where(
      scoped(
        schema.template.organizationId,
        organizationId,
        eq(schema.template.brandId, brandId),
        eq(schema.template.status, "approved")
      )
    );
  const map = new Map<string, string[]>();
  for (const r of rows) map.set(r.name, [...(map.get(r.name) ?? []), r.language]);
  return [...map].map(([name, languages]) => ({ name, languages: languages.sort() }));
}

export async function previewLeadImport(opts: AnalyzeOptions) {
  const analysis = await analyzeLeadFile(opts);
  const templates = await approvedTemplateNames(opts.organizationId, opts.brandId);
  return {
    file: { encoding: analysis.encoding, delimiter: analysis.delimiter === "\t" ? "tab" : analysis.delimiter },
    headers: analysis.headers,
    mapping: analysis.mapping,
    mappingSource: analysis.mappingSource,
    formIds: analysis.formIds,
    formNames: analysis.formNames,
    formLanguage: analysis.formLanguage,
    brand: {
      id: analysis.brand.brand.id,
      name: analysis.brand.brand.name,
      timezone: analysis.brand.brand.timezone,
      agentName: analysis.brand.agentName,
      languages: analysis.brand.languages,
    },
    email: analysis.email,
    templates,
    summary: summarize(analysis.rows),
    rows: analysis.rows.map(toPreviewRow),
  };
}

export function toPreviewRow(r: AnalyzedRow): PreviewRowDto {
  return {
    line: r.line,
    rowKey: r.rowKey,
    name: r.name,
    phone: r.phone,
    phoneRaw: r.phoneRaw,
    phoneProblem: r.phoneProblem,
    email: r.email,
    emailInvalid: r.emailInvalid,
    country: r.country,
    nationality: r.nationality,
    days: r.days,
    language: r.language,
    formName: r.formName,
    campaignName: r.campaignName,
    createdTime: r.createdTime,
    contactId: r.contactId,
    action: r.decision.action,
    send: { wa: r.decision.wa, email: r.decision.email },
  };
}

/** Lo que se guarda como asignación de la importación. */
export function mappingToSave(a: LeadFileAnalysis): LeadImportMapping {
  return { columns: a.mapping, formIds: a.formIds };
}
