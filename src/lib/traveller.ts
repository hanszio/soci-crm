import { z } from "zod";
import { countryFromText, normalizeCountryCode } from "./countries";

/**
 * 024 — Datos del titular del File del pasajero.
 *
 * Dos escritores: el asesor (manda) y la IA (solo con lo que el cliente dijo).
 * La regla que los reconcilia vive aquí, pura, para poder probarla sin BD:
 * lo que escribió una persona queda marcado en `travellerManual` y la IA ya
 * no lo pisa. La nacionalidad lleva además su propia fuente.
 */

export const TREATMENT_OPTIONS = ["sr", "sra", "srta", "dr", "dra"] as const;
export type Treatment = (typeof TREATMENT_OPTIONS)[number];

export const TREATMENT_LABEL: Record<Treatment, string> = {
  sr: "Sr.",
  sra: "Sra.",
  srta: "Srta.",
  dr: "Dr.",
  dra: "Dra.",
};

export const TRAVELLER_LANGS = ["es", "en", "pt"] as const;
export type TravellerLang = (typeof TRAVELLER_LANGS)[number];

/** Campos de salud y preferencias (jsonb `traveller`). */
export const EXTRA_FIELDS = ["dieta", "alergias", "condicionFisica", "preferencias"] as const;
export type ExtraField = (typeof EXTRA_FIELDS)[number];
export const EXTRA_LABEL: Record<ExtraField, string> = {
  dieta: "Dieta",
  alergias: "Alergias",
  condicionFisica: "Condición física",
  preferencias: "Preferencias",
};

/** Todos los campos editables del titular, con el nombre que usa el API. */
export const TRAVELLER_FIELDS = [
  "treatment",
  "firstName",
  "lastName",
  "nationality",
  "email",
  "preferredLanguage",
  ...EXTRA_FIELDS,
] as const;
export type TravellerField = (typeof TRAVELLER_FIELDS)[number];

const shortText = (max: number) =>
  z
    .string()
    .transform((s) => s.trim())
    .pipe(z.string().max(max));

/** Lo que llega del asesor o de la IA. `null` borra; ausente no toca. */
export const travellerPatchSchema = z
  .object({
    treatment: z.enum(TREATMENT_OPTIONS).nullable(),
    firstName: shortText(80).nullable(),
    lastName: shortText(80).nullable(),
    nationality: z
      .string()
      .nullable()
      .transform((v, ctx) => {
        if (v === null || v.trim() === "") return null;
        const code = normalizeCountryCode(v);
        if (!code) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: "País inválido" });
          return z.NEVER;
        }
        return code;
      }),
    /** Solo manual: el asesor aceptó la sugerencia por teléfono. */
    nationalitySource: z.enum(["manual", "telefono"]).optional(),
    email: z
      .string()
      .nullable()
      .transform((v, ctx) => {
        if (v === null || v.trim() === "") return null;
        const e = v.trim().toLowerCase();
        if (!z.string().email().safeParse(e).success || e.length > 160) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Email inválido" });
          return z.NEVER;
        }
        return e;
      }),
    preferredLanguage: z.enum(TRAVELLER_LANGS).nullable(),
    dieta: shortText(300).nullable(),
    alergias: shortText(300).nullable(),
    condicionFisica: shortText(300).nullable(),
    preferencias: shortText(500).nullable(),
  })
  .partial();
export type TravellerPatch = z.infer<typeof travellerPatchSchema>;

/** Estado guardado del titular (las columnas de `contact`). */
export type TravellerState = {
  treatment: Treatment | null;
  firstName: string | null;
  lastName: string | null;
  nationality: string | null;
  nationalitySource: "cliente" | "manual" | "telefono" | null;
  email: string | null;
  preferredLanguage: TravellerLang | null;
  traveller: Partial<Record<ExtraField, string>> | null;
  travellerManual: string[] | null;
};

export type TravellerUpdate = Partial<Omit<TravellerState, never>>;

/**
 * Aplica un parche y devuelve SOLO las columnas que cambian (vacío = nada que
 * guardar). `writer` decide la precedencia:
 * - `manual`: escribe todo y marca cada campo como manual.
 * - `ia`: escribe solo campos vacíos o que no marcó una persona; nunca borra.
 */
export function applyTravellerPatch(
  current: TravellerState,
  patch: TravellerPatch,
  writer: "manual" | "ia"
): { update: TravellerUpdate; changed: TravellerField[] } {
  const manual = new Set(current.travellerManual ?? []);
  const update: TravellerUpdate = {};
  const changed: TravellerField[] = [];
  const extra: Partial<Record<ExtraField, string>> = { ...(current.traveller ?? {}) };
  let extraTouched = false;

  for (const field of TRAVELLER_FIELDS) {
    if (!(field in patch)) continue;
    const value = (patch as Record<string, unknown>)[field] as string | null | undefined;
    if (value === undefined) continue;

    if (writer === "ia") {
      if (value === null || value === "") continue; // la IA no borra
      if (manual.has(field)) continue; // lo que escribió una persona manda
      if (field === "nationality" && current.nationalitySource === "manual") continue;
    }

    const isExtra = (EXTRA_FIELDS as readonly string[]).includes(field);
    const prev = isExtra
      ? extra[field as ExtraField] ?? null
      : (current[field as keyof TravellerState] as string | null);
    const next = value === "" ? null : value;
    if (prev === next) {
      if (writer === "manual" && !manual.has(field) && next !== null) {
        manual.add(field);
      }
      continue;
    }

    if (isExtra) {
      if (next === null) delete extra[field as ExtraField];
      else extra[field as ExtraField] = next;
      extraTouched = true;
    } else {
      (update as Record<string, unknown>)[field] = next;
    }
    if (field === "nationality") {
      update.nationalitySource =
        next === null ? null : writer === "ia" ? "cliente" : patch.nationalitySource ?? "manual";
    }
    if (writer === "manual") {
      if (next === null) manual.delete(field);
      else manual.add(field);
    }
    changed.push(field);
  }

  if (extraTouched) update.traveller = Object.keys(extra).length ? extra : null;
  if (writer === "manual") {
    const list = [...manual].sort();
    const before = [...(current.travellerManual ?? [])].sort();
    if (list.join(",") !== before.join(",")) update.travellerManual = list.length ? list : null;
  }
  return { update, changed };
}

/** "Sr. José Pérez" para saludos y cabeceras; cae al nombre de WhatsApp. */
export function travellerDisplayName(input: {
  name: string;
  treatment?: Treatment | null;
  firstName?: string | null;
  lastName?: string | null;
}): string {
  const full = [input.firstName, input.lastName].filter(Boolean).join(" ").trim();
  const base = full || input.name;
  return input.treatment ? `${TREATMENT_LABEL[input.treatment]} ${base}` : base;
}

/* ---------------- Viajes ---------------- */

export const TRIP_STATUS_LABEL = {
  confirmado: "Confirmado",
  realizado: "Realizado",
  cancelado: "Cancelado",
} as const;
export type TripStatus = keyof typeof TRIP_STATUS_LABEL;

/** Estado del viaje según el tipo de etapa del lead; null = no crea viaje. */
export function tripStatusForStage(kind: string | null | undefined): TripStatus | null {
  if (kind === "won" || kind === "operation") return "confirmado";
  if (kind === "closed") return "realizado";
  if (kind === "lost") return "cancelado";
  return null;
}

/** Título y pasajeros a partir de los datos libres del servicio. */
export function tripFromDetails(details: Record<string, unknown> | null | undefined): {
  title: string | null;
  pax: number | null;
} {
  let title: string | null = null;
  let pax: number | null = null;
  for (const [key, raw] of Object.entries(details ?? {})) {
    const k = key.toLowerCase();
    const v = typeof raw === "number" ? String(raw) : typeof raw === "string" ? raw.trim() : "";
    if (!v) continue;
    if (!title && /^(tour|servicio|paquete|programa)/.test(k)) title = v.slice(0, 160);
    if (pax === null && /^(pasajeros|pax|personas|viajeros)/.test(k) && /^\d{1,3}$/.test(v)) {
      pax = Number(v);
    }
  }
  return { title, pax };
}

/**
 * Lo que propone el agente (`traveller` en su acción) → parche seguro.
 * Tolerante: el modelo puede mandar nombres de país, mayúsculas raras o campos
 * de más; lo que no se entienda se descarta sin tumbar el turno.
 */
export function sanitizeAiTraveller(raw: unknown): TravellerPatch | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const str = (k: string, max: number) => {
    const v = r[k];
    if (typeof v !== "string") return undefined;
    const t = v.trim();
    return t && t.length <= max ? t : undefined;
  };
  const out: Record<string, unknown> = {};
  const treatment = str("treatment", 10)?.toLowerCase().replace(/\.$/, "");
  if (treatment && (TREATMENT_OPTIONS as readonly string[]).includes(treatment)) {
    out.treatment = treatment;
  }
  const first = str("firstName", 80);
  if (first) out.firstName = first;
  const last = str("lastName", 80);
  if (last) out.lastName = last;
  const nat = countryFromText(r.nationality);
  if (nat) out.nationality = nat;
  const email = str("email", 160);
  if (email) out.email = email;
  const lang = str("preferredLanguage", 5)?.toLowerCase();
  if (lang && (TRAVELLER_LANGS as readonly string[]).includes(lang)) out.preferredLanguage = lang;
  for (const f of EXTRA_FIELDS) {
    const v = str(f, f === "preferencias" ? 500 : 300);
    if (v) out[f] = v;
  }
  if (Object.keys(out).length === 0) return null;
  const parsed = travellerPatchSchema.safeParse(out);
  if (parsed.success) return parsed.data;
  // Un campo inválido (p. ej. email mal escrito) no invalida el resto.
  const keep: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(out)) {
    if (travellerPatchSchema.safeParse({ [k]: v }).success) keep[k] = v;
  }
  const again = travellerPatchSchema.safeParse(keep);
  return again.success && Object.keys(keep).length ? again.data : null;
}
