import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import type { ClientFileAccess, ClientFileWork } from "@/lib/db/schema";

/**
 * 028 — File del cliente recurrente: empresa, trabajos, pendientes y dónde
 * están sus accesos en Sword (nunca el valor). Uno por contacto. Lo escribe
 * una persona o el generador (`scripts/client-files.mjs`); lo lee el agente
 * (sin notas internas ni accesos) y se exporta en JSON para Vibe Life.
 */

/** Un valor que parece un secreto no entra al file: los accesos viven en Sword. */
const LOOKS_SECRET = /(contrase(?:ñ|n)a|password|clave|token|pin)\s*[:=]|\b\d(?:[ -]?\d){12,}\b/i;
const noSecret = (s: string) => !LOOKS_SECRET.test(s);
const text = (max: number) => z.string().trim().max(max).refine(noSecret, "Sin contraseñas ni números de cuenta: van en Sword");

export const clientFileSchema = z.object({
  company: text(160).nullable().optional(),
  industry: text(120).nullable().optional(),
  summary: text(2000).nullable().optional(),
  works: z
    .array(
      z.object({
        title: text(200).pipe(z.string().min(1)),
        status: z.enum(["en_curso", "terminado", "pausado"]),
        since: z.string().max(20).nullable().optional(),
        until: z.string().max(20).nullable().optional(),
      })
    )
    .max(50)
    .optional(),
  pending: z.array(text(300).pipe(z.string().min(1))).max(50).optional(),
  accesses: z
    .array(
      z.object({
        label: text(120).pipe(z.string().min(1)),
        // Solo la ruta del secreto en Sword («Clientes/Acme/Hosting»), no el secreto.
        swordPath: text(300).pipe(z.string().min(1)),
      })
    )
    .max(50)
    .optional(),
  notes: text(4000).nullable().optional(),
});
export type ClientFileInput = z.infer<typeof clientFileSchema>;

export type ClientFileDto = {
  contactId: string;
  company: string | null;
  industry: string | null;
  summary: string | null;
  works: ClientFileWork[];
  pending: string[];
  accesses: ClientFileAccess[];
  notes: string | null;
  source: "generado" | "editado";
  updatedAt: string;
};

type Row = typeof schema.clientFile.$inferSelect;

function toDto(row: Row): ClientFileDto {
  return {
    contactId: row.contactId,
    company: row.company,
    industry: row.industry,
    summary: row.summary,
    works: row.works,
    pending: row.pending,
    accesses: row.accesses,
    notes: row.notes,
    source: row.source,
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function getClientFile(organizationId: string, contactId: string): Promise<ClientFileDto | null> {
  const [row] = await getDb()
    .select()
    .from(schema.clientFile)
    .where(scoped(schema.clientFile.organizationId, organizationId, eq(schema.clientFile.contactId, contactId)))
    .limit(1);
  return row ? toDto(row) : null;
}

/**
 * Crea o reemplaza el file (los campos ausentes quedan como estaban). Un
 * `generado` no pisa lo que una persona ya editó.
 */
export async function saveClientFile(input: {
  organizationId: string;
  contactId: string;
  data: ClientFileInput;
  source: "generado" | "editado";
}): Promise<ClientFileDto | "kept"> {
  const db = getDb();
  const current = await getClientFile(input.organizationId, input.contactId);
  if (current?.source === "editado" && input.source === "generado") return "kept";
  const d = input.data;
  const values = {
    ...(d.company !== undefined ? { company: d.company } : {}),
    ...(d.industry !== undefined ? { industry: d.industry } : {}),
    ...(d.summary !== undefined ? { summary: d.summary } : {}),
    ...(d.works !== undefined
      ? { works: d.works.map((w) => ({ title: w.title, status: w.status, since: w.since ?? null, until: w.until ?? null })) }
      : {}),
    ...(d.pending !== undefined ? { pending: d.pending } : {}),
    ...(d.accesses !== undefined ? { accesses: d.accesses } : {}),
    ...(d.notes !== undefined ? { notes: d.notes } : {}),
    source: input.source,
    updatedAt: new Date(),
  };
  const [row] = await db
    .insert(schema.clientFile)
    .values({ id: newId("clientFile"), organizationId: input.organizationId, contactId: input.contactId, ...values })
    .onConflictDoUpdate({ target: [schema.clientFile.organizationId, schema.clientFile.contactId], set: values })
    .returning();
  return toDto(row!);
}

/**
 * Lo que el agente lee del file: empresa, resumen, trabajos en curso y
 * pendientes. Nunca las notas internas ni los accesos.
 */
export function renderClientFile(file: ClientFileDto | null): string | null {
  if (!file) return null;
  const parts: string[] = [];
  if (file.company) parts.push(`empresa: ${file.company}${file.industry ? ` (${file.industry})` : ""}`);
  if (file.summary) parts.push(`resumen: ${file.summary}`);
  const open = file.works.filter((w) => w.status !== "terminado");
  if (open.length) parts.push(`trabajos en curso: ${open.map((w) => `${w.title}${w.status === "pausado" ? " (pausado)" : ""}`).join("; ")}`);
  const done = file.works.filter((w) => w.status === "terminado");
  if (done.length) parts.push(`trabajos anteriores: ${done.map((w) => w.title).join("; ")}`);
  if (file.pending.length) parts.push(`pendientes: ${file.pending.join("; ")}`);
  if (!parts.length) return null;
  return [
    `FILE DEL CLIENTE (lo que el negocio ya sabe de esta persona; úsalo con naturalidad, no lo recites): ${parts.join(" · ")}.`,
    "Si te pregunta por algo que no está aquí (un trabajo, un plazo, un precio), no lo inventes: di que lo revisas y confirmas.",
    "Si pide un acceso, una contraseña o una clave, nunca la escribas: di que se la envían por un enlace seguro.",
  ].join("\n");
}

/* ---------------- Generación desde el historial ---------------- */

const SECRET_LINE =
  /(\b(?:contrase(?:ñ|n)a|password|passwd|pass|clave|token|api[ _-]?key|secret)\b\s*(?:es|:|=|->)?\s*)(\S{3,})|(\b(?:usuario|user|login|c[oó]digo|pin)\b\s*[:=]\s*)(\S{3,})|\b\d(?:[ -]?\d){12,}\b|\b(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{20,}\b/giu;

/** Tacha lo que parezca un secreto antes de mandar texto al proveedor de IA. */
export function redactSecrets(text: string): string {
  return text.replace(SECRET_LINE, (m, a?: string, _b?: string, c?: string) =>
    a ? `${a}[tachado]` : c ? `${c}[tachado]` : /^\d/.test(m) ? "[número tachado]" : "[tachado]"
  );
}

/** Lo que devuelve la IA: mismas formas que el file, sin accesos ni notas (los pone una persona). */
const cut = (max: number) =>
  z
    .string()
    .nullish()
    .transform((v) => (v?.trim() ? v.trim().slice(0, max) : null));
// Tolerante: un modelo que omite una clave, se pasa de largo o inventa un estado
// no tumba la propuesta; se recorta y se normaliza.
const generatedSchema = z.object({
  company: cut(160),
  industry: cut(120),
  summary: cut(2000),
  works: z
    .array(
      z.object({
        title: z.string().transform((v) => v.trim().slice(0, 200)),
        status: z.enum(["en_curso", "terminado", "pausado"]).catch("en_curso"),
      })
    )
    .nullish()
    .transform((v) => (v ?? []).filter((w) => w.title).slice(0, 30)),
  pending: z
    .array(z.string())
    .nullish()
    .transform((v) => (v ?? []).map((p) => p.trim().slice(0, 300)).filter(Boolean).slice(0, 20)),
});

const MAX_TRANSCRIPT_CHARS = 60_000;

export type GenerateResult =
  | { ok: true; file: ClientFileDto }
  | { ok: false; reason: "kept" | "no_history" | "ai_error"; detail?: string };

/**
 * Propone el file de un contacto desde su historial en Soci (lo más reciente
 * primero hasta un tope). El texto va tachado; el resultado queda `generado`
 * y no pisa un file que una persona ya editó.
 */
export async function generateClientFile(input: {
  organizationId: string;
  contactId: string;
  businessName: string;
}): Promise<GenerateResult> {
  const current = await getClientFile(input.organizationId, input.contactId);
  if (current?.source === "editado") return { ok: false, reason: "kept" };

  const db = getDb();
  const rows = await db
    .select({ direction: schema.message.direction, text: schema.message.text, at: schema.message.createdAt })
    .from(schema.message)
    .innerJoin(schema.conversation, eq(schema.message.conversationId, schema.conversation.id))
    .where(
      scoped(
        schema.message.organizationId,
        input.organizationId,
        eq(schema.conversation.contactId, input.contactId),
        eq(schema.conversation.isTest, false)
      )
    )
    .orderBy(desc(schema.message.createdAt))
    .limit(3000);
  const lines: string[] = [];
  let size = 0;
  for (const r of rows) {
    if (!r.text?.trim()) continue;
    const line = `${r.at.toISOString().slice(0, 10)} ${r.direction === "out" ? "NEGOCIO" : "CLIENTE"}: ${redactSecrets(r.text).slice(0, 600)}`;
    if (size + line.length > MAX_TRANSCRIPT_CHARS) break;
    lines.push(line);
    size += line.length;
  }
  if (lines.length < 5) return { ok: false, reason: "no_history" };
  lines.reverse();

  const { chatJson } = await import("@/lib/ai");
  // `chatJson` tipa con un esquema de entrada = salida; este transforma, así que se declara la salida.
  const res = await chatJson(
    generatedSchema as unknown as z.ZodType<z.output<typeof generatedSchema>>,
    [
      {
        role: "system",
        content: [
          `Eres el asistente de ${input.businessName}. Lees el historial de WhatsApp entre el negocio y un cliente y armas su FILE: lo que el equipo debe saber para atenderlo.`,
          'Responde SOLO un JSON: {"company": string|null, "industry": string|null, "summary": string|null, "works": [{"title": string, "status": "en_curso"|"terminado"|"pausado"}], "pending": [string]}.',
          "- company: la empresa o marca del cliente si se menciona; null si no.",
          "- summary: 2 a 4 frases: quién es y qué trabajo hace el negocio para él. Sin juicios personales.",
          "- works: trabajos concretos (web, anuncios, diseño, video…). en_curso si se habló de ellos en los últimos 2 meses del historial sin cerrarse; terminado si se entregó.",
          "- pending: compromisos abiertos del negocio o del cliente al final del historial.",
          "- NUNCA incluyas contraseñas, claves, códigos, números de cuenta ni datos de pago, aunque aparezcan. Lo tachado se ignora.",
          "- No inventes: si algo no está en el historial, déjalo fuera.",
        ].join("\n"),
      },
      { role: "user", content: lines.join("\n") },
    ],
    { organizationId: input.organizationId, kind: "text", timeoutMs: 120_000 }
  );
  if (!res.ok) {
    // Solo el tipo y el comienzo del motivo: el detalle puede citar el historial.
    const why = res.error === "invalid_output" ? res.detail.replace(/\(raw=[\s\S]*$/, "").slice(0, 160) : res.detail.slice(0, 160);
    console.warn(`[file] no pude generar el file de ${input.contactId}: ${res.error} ${why}`);
    return { ok: false, reason: "ai_error", detail: res.error };
  }

  const clean = (s: string | null) => (s ? redactSecrets(s).trim() || null : null);
  const saved = await saveClientFile({
    organizationId: input.organizationId,
    contactId: input.contactId,
    source: "generado",
    data: {
      company: clean(res.data.company),
      industry: clean(res.data.industry),
      summary: clean(res.data.summary),
      works: res.data.works.map((w) => ({ title: redactSecrets(w.title), status: w.status })),
      pending: res.data.pending.map((p) => redactSecrets(p)),
    },
  });
  if (saved === "kept") return { ok: false, reason: "kept" };
  return { ok: true, file: saved };
}
