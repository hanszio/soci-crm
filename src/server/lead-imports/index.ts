import { asc, desc, eq, inArray, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import type { LeadRowData, LeadSendStatus } from "@/lib/db/schema";
import { scoped } from "@/lib/db/tenant";

/**
 * 027 — Importaciones de leads de formulario: lectura para la API (lista,
 * detalle con filas), pausa y reintento. La lectura del archivo está en
 * `preview.ts`, la confirmación en `commit.ts` y el envío en `sweep.ts`.
 */

export { analyzeLeadFile, LeadImportError, previewLeadImport, MAX_FILE_BYTES, MAX_ROWS } from "@/server/lead-imports/preview";
export { commitLeadImport } from "@/server/lead-imports/commit";
export { guardedLeadImportSweep, runLeadImportSweep, startLeadImportSweep } from "@/server/lead-imports/sweep";

type ImportRow = typeof schema.leadImport.$inferSelect;
type StatusCounts = Record<LeadSendStatus, number>;

export type LeadImportDto = {
  id: string;
  brand: { id: string; name: string };
  fileName: string;
  formLanguage: "es" | "en" | "pt" | null;
  templateName: string | null;
  sendEmail: boolean;
  extraTags: string[];
  status: "activo" | "pausado" | "terminado";
  total: number;
  created: number;
  existing: number;
  invalid: number;
  /** Filas guardadas (las que se trabajan). */
  rows: number;
  wa: StatusCounts;
  email: StatusCounts;
  createdAt: string;
  updatedAt: string;
};

export type LeadImportRowDto = {
  id: string;
  rowKey: string;
  contactId: string | null;
  data: LeadRowData;
  wa: { status: LeadSendStatus; reason: string | null; messageId: string | null; sentAt: string | null };
  email: { status: LeadSendStatus; reason: string | null; attempts: number; nextAttemptAt: string | null };
  createdAt: string;
  updatedAt: string;
};

const emptyCounts = (): StatusCounts => ({ pendiente: 0, enviado: 0, saltado: 0, fallo: 0, no_aplica: 0 });

async function countsByImport(organizationId: string, importIds: string[]) {
  const out = new Map<string, { rows: number; wa: StatusCounts; email: StatusCounts }>();
  if (importIds.length === 0) return out;
  const r = schema.leadImportRow;
  const rows = await getDb()
    .select({
      importId: r.importId,
      wa: r.waStatus,
      email: r.emailStatus,
      n: sql<number>`count(*)::int`,
    })
    .from(r)
    .where(scoped(r.organizationId, organizationId, inArray(r.importId, importIds)))
    .groupBy(r.importId, r.waStatus, r.emailStatus);
  for (const row of rows) {
    const c = out.get(row.importId) ?? { rows: 0, wa: emptyCounts(), email: emptyCounts() };
    c.rows += row.n;
    c.wa[row.wa] += row.n;
    c.email[row.email] += row.n;
    out.set(row.importId, c);
  }
  return out;
}

function toDto(
  imp: ImportRow,
  brand: { id: string; name: string },
  counts: { rows: number; wa: StatusCounts; email: StatusCounts } | undefined
): LeadImportDto {
  return {
    id: imp.id,
    brand,
    fileName: imp.fileName,
    formLanguage: imp.formLanguage,
    templateName: imp.templateName,
    sendEmail: imp.sendEmail,
    extraTags: imp.extraTags,
    status: imp.status,
    total: imp.total,
    created: imp.created,
    existing: imp.existing,
    invalid: imp.invalid,
    rows: counts?.rows ?? 0,
    wa: counts?.wa ?? emptyCounts(),
    email: counts?.email ?? emptyCounts(),
    createdAt: imp.createdAt.toISOString(),
    updatedAt: imp.updatedAt.toISOString(),
  };
}

/** `brandIds`: null = todas; si no, solo esas (lo que ve el usuario). */
export async function listLeadImports(
  organizationId: string,
  brandIds: string[] | null,
  limit = 50
): Promise<LeadImportDto[]> {
  const rows = await getDb()
    .select({ imp: schema.leadImport, brandName: schema.brand.name })
    .from(schema.leadImport)
    .innerJoin(schema.brand, eq(schema.brand.id, schema.leadImport.brandId))
    .where(
      scoped(
        schema.leadImport.organizationId,
        organizationId,
        brandIds ? inArray(schema.leadImport.brandId, brandIds) : undefined
      )
    )
    .orderBy(desc(schema.leadImport.createdAt))
    .limit(limit);
  const counts = await countsByImport(
    organizationId,
    rows.map((r) => r.imp.id)
  );
  return rows.map((r) => toDto(r.imp, { id: r.imp.brandId, name: r.brandName }, counts.get(r.imp.id)));
}

export async function getLeadImport(
  organizationId: string,
  importId: string
): Promise<{ import: LeadImportDto; rows: LeadImportRowDto[] } | null> {
  const [hit] = await getDb()
    .select({ imp: schema.leadImport, brandName: schema.brand.name })
    .from(schema.leadImport)
    .innerJoin(schema.brand, eq(schema.brand.id, schema.leadImport.brandId))
    .where(scoped(schema.leadImport.organizationId, organizationId, eq(schema.leadImport.id, importId)))
    .limit(1);
  if (!hit) return null;
  const rows = await getDb()
    .select()
    .from(schema.leadImportRow)
    .where(
      scoped(schema.leadImportRow.organizationId, organizationId, eq(schema.leadImportRow.importId, importId))
    )
    .orderBy(asc(schema.leadImportRow.createdAt), asc(schema.leadImportRow.id));
  const counts = await countsByImport(organizationId, [importId]);
  return {
    import: toDto(hit.imp, { id: hit.imp.brandId, name: hit.brandName }, counts.get(importId)),
    rows: rows.map((r) => ({
      id: r.id,
      rowKey: r.rowKey,
      contactId: r.contactId,
      data: r.data,
      wa: {
        status: r.waStatus,
        reason: r.waReason,
        messageId: r.waMessageId,
        sentAt: r.sentAt?.toISOString() ?? null,
      },
      email: {
        status: r.emailStatus,
        reason: r.emailReason,
        attempts: r.attempts,
        nextAttemptAt: r.nextAttemptAt?.toISOString() ?? null,
      },
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    })),
  };
}

/** Marca de una importación (para validar el acceso del usuario). Null si no es de la empresa. */
export async function brandOfLeadImport(organizationId: string, importId: string): Promise<string | null> {
  const [row] = await getDb()
    .select({ brandId: schema.leadImport.brandId })
    .from(schema.leadImport)
    .where(scoped(schema.leadImport.organizationId, organizationId, eq(schema.leadImport.id, importId)))
    .limit(1);
  return row?.brandId ?? null;
}

/** Pausar o reanudar. Reanudar una terminada la reabre (el barrido la vuelve a cerrar si no queda nada). */
export async function setLeadImportStatus(
  organizationId: string,
  importId: string,
  status: "activo" | "pausado"
): Promise<boolean> {
  const rows = await getDb()
    .update(schema.leadImport)
    .set({ status, updatedAt: new Date() })
    .where(scoped(schema.leadImport.organizationId, organizationId, eq(schema.leadImport.id, importId)))
    .returning({ id: schema.leadImport.id });
  return rows.length > 0;
}

/**
 * Reintentar solo lo que falló: `fallo` → `pendiente` (el correo con sus
 * intentos en cero) y la importación vuelve a `activo`. Devuelve cuántas
 * filas se reabrieron por canal.
 */
export async function retryLeadImport(
  organizationId: string,
  importId: string,
  channel: "whatsapp" | "email" | "all"
): Promise<{ whatsapp: number; email: number }> {
  const db = getDb();
  const r = schema.leadImportRow;
  let whatsapp = 0;
  let email = 0;
  if (channel !== "email") {
    const rows = await db
      .update(r)
      .set({ waStatus: "pendiente", waReason: null, sentAt: null, updatedAt: new Date() })
      .where(scoped(r.organizationId, organizationId, eq(r.importId, importId), eq(r.waStatus, "fallo")))
      .returning({ id: r.id });
    whatsapp = rows.length;
  }
  if (channel !== "whatsapp") {
    const rows = await db
      .update(r)
      .set({ emailStatus: "pendiente", emailReason: null, attempts: 0, nextAttemptAt: null, updatedAt: new Date() })
      .where(scoped(r.organizationId, organizationId, eq(r.importId, importId), eq(r.emailStatus, "fallo")))
      .returning({ id: r.id });
    email = rows.length;
  }
  if (whatsapp + email > 0) await setLeadImportStatus(organizationId, importId, "activo");
  return { whatsapp, email };
}
