import { z } from "zod";
import { apiError } from "@/lib/api";
import { LEAD_FIELDS } from "@/lib/lead-csv";
import { MAX_FILE_BYTES } from "@/server/lead-imports/preview";

/**
 * 027 — Lectura del `multipart/form-data` de las rutas de importación:
 * `file` (el CSV) + `options` (JSON). Errores como Response 422/413.
 */

const templateVarSchema = z.union([
  z.object({ source: z.enum(["firstName", "agentName", "brandName", "trip"]) }),
  z.object({ source: z.literal("literal"), value: z.string().trim().min(1).max(200) }),
]);

export const leadImportOptionsSchema = z.object({
  brandId: z.string().trim().min(1).optional(),
  /** Cabecera → campo (`LEAD_FIELDS`). Sin ella: la guardada para ese formulario o la sugerida. */
  mapping: z.record(z.enum(LEAD_FIELDS)).optional(),
  /** Nombre de la plantilla aprobada (la variante por idioma se elige al enviar). Null/ausente = sin WhatsApp. */
  templateName: z.string().trim().min(1).max(512).nullish(),
  /** Fuente de `{{1}}..{{n}}`; vacío = nombre, agente, marca, viaje. */
  templateVars: z.array(templateVarSchema).max(10).optional(),
  sendEmail: z.boolean().optional(),
  extraTags: z.array(z.string().max(60)).max(10).optional(),
});
export type LeadImportOptions = z.infer<typeof leadImportOptionsSchema>;

export async function readLeadImportForm(
  req: Request
): Promise<
  | { ok: true; bytes: Uint8Array; fileName: string; options: LeadImportOptions }
  | { ok: false; response: Response }
> {
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return { ok: false, response: apiError(422, "invalid_body", "Envía el archivo como multipart/form-data (campo `file`)") };
  }
  const file = form.get("file");
  if (!file || typeof file === "string") {
    return { ok: false, response: apiError(422, "invalid_body", "Falta el archivo (campo `file`)") };
  }
  if (file.size > MAX_FILE_BYTES) {
    return { ok: false, response: apiError(413, "too_large", "El archivo pesa más de 5 MB") };
  }
  const rawOptions = form.get("options");
  let options: unknown = {};
  if (typeof rawOptions === "string" && rawOptions.trim()) {
    try {
      options = JSON.parse(rawOptions);
    } catch {
      return { ok: false, response: apiError(422, "invalid_body", "`options` debe ser JSON válido") };
    }
  }
  // Atajo: `brandId` también puede venir como campo suelto.
  const brandField = form.get("brandId");
  if (typeof brandField === "string" && brandField && options && typeof options === "object") {
    options = { brandId: brandField, ...(options as Record<string, unknown>) };
  }
  const parsed = leadImportOptionsSchema.safeParse(options);
  if (!parsed.success) {
    const detail = parsed.error.issues.map((i) => `${i.path.join(".") || "options"}: ${i.message}`).join("; ");
    return { ok: false, response: apiError(422, "invalid_body", detail) };
  }
  return {
    ok: true,
    bytes: new Uint8Array(await file.arrayBuffer()),
    fileName: file.name || "leads.csv",
    options: parsed.data,
  };
}
