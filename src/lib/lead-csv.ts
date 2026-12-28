/**
 * 027 — Lectura del CSV de leads de Meta (formularios instantáneos).
 *
 * Módulo puro (sin base ni Node): decodifica el archivo, lo parsea, sugiere a
 * qué campo va cada columna y normaliza teléfono, país, días e idioma. El
 * servidor (`server/lead-imports`) decide después qué hacer con cada fila.
 *
 * Formato real visto en Meta: UTF-16 LE con BOM, separado por tabuladores,
 * cabeceras en el idioma del formulario (`nome_completo`, `país`…), teléfono
 * con prefijo `p:` y los id con prefijo (`l:`, `ag:`, `as:`, `c:`, `f:`).
 * También se acepta UTF-8 con coma o punto y coma.
 */

import { callingCodeForCountry, countriesFromPhone, countryFromText, normalizeCountryCode } from "@/lib/countries";
import type { Lang } from "@/lib/languages";

/* ---------------- Decodificar y parsear ---------------- */

export type CsvEncoding = "utf-16le" | "utf-16be" | "utf-8" | "windows-1252";
export type CsvDelimiter = "\t" | ";" | ",";

/** Bytes → texto. BOM primero; sin BOM, UTF-16 por los ceros intercalados; si no, UTF-8 (o Windows-1252 si no es UTF-8 válido). */
export function decodeCsv(bytes: Uint8Array): { text: string; encoding: CsvEncoding } {
  const b0 = bytes[0];
  const b1 = bytes[1];
  if (b0 === 0xff && b1 === 0xfe) {
    return { text: new TextDecoder("utf-16le").decode(bytes.subarray(2)), encoding: "utf-16le" };
  }
  if (b0 === 0xfe && b1 === 0xff) {
    return { text: new TextDecoder("utf-16be").decode(bytes.subarray(2)), encoding: "utf-16be" };
  }
  if (b0 === 0xef && b1 === 0xbb && bytes[2] === 0xbf) {
    return { text: new TextDecoder("utf-8").decode(bytes.subarray(3)), encoding: "utf-8" };
  }
  // Sin BOM: un texto en UTF-16 tiene ceros en la mitad de sus bytes.
  const sample = bytes.subarray(0, Math.min(bytes.length, 400));
  let zeroEven = 0;
  let zeroOdd = 0;
  for (let i = 0; i < sample.length; i++) {
    if (sample[i] === 0) {
      if (i % 2 === 0) zeroEven++;
      else zeroOdd++;
    }
  }
  const half = sample.length / 2;
  if (half > 0 && zeroOdd > half * 0.3) {
    return { text: new TextDecoder("utf-16le").decode(bytes), encoding: "utf-16le" };
  }
  if (half > 0 && zeroEven > half * 0.3) {
    return { text: new TextDecoder("utf-16be").decode(bytes), encoding: "utf-16be" };
  }
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(bytes), encoding: "utf-8" };
  } catch {
    return { text: new TextDecoder("windows-1252").decode(bytes), encoding: "windows-1252" };
  }
}

/** El separador que más aparece en la primera línea (fuera de comillas). */
export function detectDelimiter(text: string): CsvDelimiter {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  const counts: Record<CsvDelimiter, number> = { "\t": 0, ";": 0, ",": 0 };
  let quoted = false;
  for (const ch of firstLine) {
    if (ch === '"') quoted = !quoted;
    else if (!quoted && (ch === "\t" || ch === ";" || ch === ",")) counts[ch]++;
  }
  if (counts["\t"] >= counts[";"] && counts["\t"] >= counts[","] && counts["\t"] > 0) return "\t";
  return counts[";"] > counts[","] ? ";" : ",";
}

/** CSV RFC 4180: comillas dobles, `""` escapado, saltos de línea dentro de comillas. Descarta filas vacías. */
export function parseCsvText(text: string, delimiter: CsvDelimiter): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"' && field === "") {
      quoted = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

export type ParsedCsv = {
  encoding: CsvEncoding;
  delimiter: CsvDelimiter;
  headers: string[];
  rows: string[][];
};

/** Bytes → cabeceras + filas (las filas se rellenan al largo de las cabeceras). */
export function parseLeadCsv(bytes: Uint8Array): ParsedCsv {
  const { text, encoding } = decodeCsv(bytes);
  const clean = text.replace(/^\uFEFF/, "");
  const delimiter = detectDelimiter(clean);
  const all = parseCsvText(clean, delimiter);
  const headers = (all[0] ?? []).map((h) => h.trim());
  const rows = all.slice(1).map((r) => headers.map((_, i) => (r[i] ?? "").trim()));
  return { encoding, delimiter, headers, rows };
}

/* ---------------- Asignación de columnas ---------------- */

export const LEAD_FIELDS = [
  "fullName",
  "firstName",
  "lastName",
  "phone",
  "email",
  "country",
  "nationality",
  "days",
  "metaLeadId",
  "createdTime",
  "adId",
  "adName",
  "adsetId",
  "adsetName",
  "campaignId",
  "campaignName",
  "formId",
  "formName",
  "isOrganic",
  "platform",
  "leadStatus",
  /** Pregunta propia del formulario sin campo fijo: va a la ficha con su etiqueta. */
  "extra",
  "ignore",
] as const;
export type LeadField = (typeof LEAD_FIELDS)[number];
export type ColumnMapping = Record<string, LeadField>;

export function isLeadField(v: unknown): v is LeadField {
  return typeof v === "string" && (LEAD_FIELDS as readonly string[]).includes(v);
}

/** `Quantos_Dias_você?` → `quantos_dias_voce`. */
export function normalizeHeader(h: string): string {
  return h
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

/** Columnas fijas de Meta: por nombre exacto. */
const META_COLUMNS: Record<string, LeadField> = {
  id: "metaLeadId",
  lead_id: "metaLeadId",
  created_time: "createdTime",
  ad_id: "adId",
  ad_name: "adName",
  adset_id: "adsetId",
  adset_name: "adsetName",
  campaign_id: "campaignId",
  campaign_name: "campaignName",
  form_id: "formId",
  form_name: "formName",
  is_organic: "isOrganic",
  platform: "platform",
  lead_status: "leadStatus",
};

/** Sinónimos en portugués, español e inglés (ya normalizados). */
const SYNONYMS: Record<string, LeadField> = {
  full_name: "fullName",
  fullname: "fullName",
  name: "fullName",
  nome: "fullName",
  nome_completo: "fullName",
  nombre: "fullName",
  nombre_completo: "fullName",
  nombre_y_apellido: "fullName",
  nombres_y_apellidos: "fullName",
  first_name: "firstName",
  primeiro_nome: "firstName",
  nombres: "firstName",
  last_name: "lastName",
  sobrenome: "lastName",
  apellido: "lastName",
  apellidos: "lastName",
  phone: "phone",
  phone_number: "phone",
  telefone: "phone",
  telefono: "phone",
  numero_de_telefone: "phone",
  numero_de_telefono: "phone",
  celular: "phone",
  movil: "phone",
  mobile: "phone",
  whatsapp: "phone",
  numero_de_whatsapp: "phone",
  email: "email",
  e_mail: "email",
  mail: "email",
  correo: "email",
  correo_electronico: "email",
  pais: "country",
  country: "country",
  pais_de_residencia: "country",
  pais_de_residencia_actual: "country",
  country_of_residence: "country",
  nacionalidad: "nationality",
  nacionalidade: "nationality",
  nationality: "nationality",
};

const DAYS_TOKENS = new Set(["dias", "dia", "days", "day", "noites", "noches", "nights"]);

/** Sugerencia automática: Meta por nombre exacto, sinónimos, la pregunta de días por palabra clave; el resto a la ficha. */
export function suggestField(header: string): LeadField {
  const n = normalizeHeader(header);
  if (!n) return "ignore";
  const meta = META_COLUMNS[n];
  if (meta) return meta;
  const syn = SYNONYMS[n];
  if (syn) return syn;
  const tokens = n.split("_");
  if (tokens.some((t) => DAYS_TOKENS.has(t))) return "days";
  if (tokens.includes("email") || tokens.includes("correo")) return "email";
  if (tokens.some((t) => t === "telefone" || t === "telefono" || t === "whatsapp" || t === "phone")) return "phone";
  return "extra";
}

/** Asignación sugerida para todas las cabeceras; un campo fijo solo se asigna una vez (la primera). */
export function suggestMapping(headers: string[]): ColumnMapping {
  const out: ColumnMapping = {};
  const used = new Set<LeadField>();
  for (const h of headers) {
    let f = suggestField(h);
    if (f !== "extra" && f !== "ignore" && used.has(f)) f = "extra";
    used.add(f);
    out[h] = f;
  }
  return out;
}

/** Une una asignación guardada (o elegida) con la sugerida: lo guardado manda para las cabeceras que existen. */
export function mergeMapping(headers: string[], saved: Record<string, string> | null | undefined): ColumnMapping {
  const base = suggestMapping(headers);
  if (!saved) return base;
  for (const h of headers) {
    const v = saved[h];
    if (isLeadField(v)) base[h] = v;
  }
  return base;
}

/* ---------------- Idioma del formulario ---------------- */

const LANG_WORDS: Record<Lang, string[]> = {
  pt: ["nome", "telefone", "voce", "quantos", "quantas", "sobrenome", "cidade", "nacionalidade", "mais", "pretende", "qual", "seu", "sua", "quando", "pessoas", "viagem", "celular_com_ddd"],
  es: ["nombre", "telefono", "correo", "cuantos", "cuantas", "apellido", "apellidos", "ciudad", "nacionalidad", "usted", "cual", "tu", "su", "cuando", "personas", "viaje", "deseas", "desea"],
  en: ["first", "last", "country", "nationality", "how", "many", "days", "nights", "city", "want", "would", "your", "you", "when", "people", "trip", "travel", "traveling", "what"],
};
const LANG_NAMES: Record<Lang, string[]> = {
  pt: ["portugues", "portuguese", "brasil", "brazil", "pt", "br"],
  es: ["espanol", "spanish", "castellano", "es"],
  en: ["ingles", "english", "en", "usa"],
};

/**
 * Idioma del formulario por las palabras de sus preguntas (no las columnas
 * fijas de Meta, que siempre vienen en inglés) y por el nombre del
 * formulario. Null si no hay señal clara.
 */
export function detectFormLanguage(headers: string[], formNames: string[] = []): Lang | null {
  const score: Record<Lang, number> = { pt: 0, es: 0, en: 0 };
  const neutral = new Set(["email", "phone", "phone_number", "full_name", "e_mail"]);
  for (const h of headers) {
    const n = normalizeHeader(h);
    if (!n || META_COLUMNS[n] || neutral.has(n)) continue;
    const tokens = n.split("_");
    for (const lang of ["pt", "es", "en"] as const) {
      for (const t of tokens) if (LANG_WORDS[lang].includes(t)) score[lang] += 1;
    }
  }
  for (const name of formNames) {
    const tokens = normalizeHeader(name).split("_");
    for (const lang of ["pt", "es", "en"] as const) {
      for (const t of tokens) if (LANG_NAMES[lang].includes(t)) score[lang] += 3;
    }
  }
  const ranked = (Object.entries(score) as [Lang, number][]).sort((a, b) => b[1] - a[1]);
  const [best, second] = ranked;
  if (!best || best[1] === 0) return null;
  if (second && second[1] === best[1]) return null;
  return best[0];
}

const PT_COUNTRIES = new Set(["BR", "PT", "AO", "MZ", "CV"]);
const ES_COUNTRIES = new Set([
  "PE", "MX", "AR", "CL", "CO", "ES", "EC", "BO", "UY", "PY", "VE", "CR", "PA", "GT", "HN", "SV", "NI", "DO", "CU", "PR",
]);
const EN_COUNTRIES = new Set(["US", "GB", "CA", "AU", "NZ", "IE", "ZA", "SG", "IN"]);

/** Idioma probable por país (nacionalidad o residencia). */
export function languageForCountry(code: string | null | undefined): Lang | null {
  const c = normalizeCountryCode(code);
  if (!c) return null;
  if (PT_COUNTRIES.has(c)) return "pt";
  if (ES_COUNTRIES.has(c)) return "es";
  if (EN_COUNTRIES.has(c)) return "en";
  return null;
}

/** 1) idioma del formulario; 2) nacionalidad / país; 3) primer idioma de la marca. */
export function leadLanguage(input: {
  formLanguage: Lang | null;
  nationality: string | null;
  country: string | null;
  brandLanguage: Lang;
}): Lang {
  return (
    input.formLanguage ??
    languageForCountry(input.nationality) ??
    languageForCountry(input.country) ??
    input.brandLanguage
  );
}

/* ---------------- Valores ---------------- */

/** `l:1717…` → `1717…`; `ag:…`, `as:…`, `c:…`, `f:…` igual. */
export function stripMetaPrefix(v: string | null | undefined): string | null {
  const s = (v ?? "").trim();
  if (!s) return null;
  return s.replace(/^[a-z]{1,3}:/i, "") || null;
}

export type PhoneResult = { phone: string; reason?: undefined } | { phone: null; reason: "vacio" | "imposible" };

/**
 * Teléfono del CSV → dígitos con código de país (sin `+`), o el motivo por el
 * que no sirve. Quita `p:`; con `+` (o `00`) es internacional; sin él, si no
 * empieza con el prefijo del país de la fila, se le antepone (quitando el 0
 * troncal). Sin país y sin `+`, solo se acepta si el prefijo se reconoce.
 */
export function phoneFromCsv(raw: string | null | undefined, country: string | null | undefined): PhoneResult {
  let s = (raw ?? "").trim().replace(/^p:/i, "").trim();
  if (!s) return { phone: null, reason: "vacio" };
  let international = s.startsWith("+");
  if (!international && /^00\d/.test(s.replace(/\D/g, ""))) {
    international = true;
    s = s.replace(/^\D*00/, "");
  }
  let digits = s.replace(/\D/g, "");
  if (!digits) return { phone: null, reason: "vacio" };
  if (!international) {
    const cc = callingCodeForCountry(country);
    if (cc) {
      const startsWithCc = digits.startsWith(cc) && digits.length - cc.length >= 8;
      if (!startsWithCc) digits = cc + digits.replace(/^0+/, "");
    } else if (countriesFromPhone(digits).length === 0 || digits.length < 10 || !plausibleNanp(digits)) {
      return { phone: null, reason: "imposible" };
    }
  }
  if (digits.length < 8 || digits.length > 15) return { phone: null, reason: "imposible" };
  // México: Meta reporta 521… y la identidad usa 52… (misma regla que `normalizeMx`).
  if (/^521\d{10}$/.test(digits)) digits = `52${digits.slice(3)}`;
  return { phone: digits };
}

/** +1 (EE. UU., Canadá): 11 dígitos y el código de área no empieza con 0 ni 1. Otros prefijos: sin regla. */
function plausibleNanp(digits: string): boolean {
  if (!digits.startsWith("1")) return true;
  return digits.length === 11 && /^1[2-9]/.test(digits);
}

/** Email en minúsculas si tiene forma de email; si no, null. */
export function cleanEmail(raw: string | null | undefined): string | null {
  const e = (raw ?? "").trim().toLowerCase();
  if (!e || e.length > 160) return null;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : null;
}

/** País del CSV (ISO, nombre o gentilicio) → ISO. */
export function countryFromCsv(raw: string | null | undefined): string | null {
  const s = (raw ?? "").trim();
  if (!s) return null;
  return normalizeCountryCode(s) ?? countryFromText(s);
}

/** `-_de_4_a_7_dias` → `de 4 a 7 dias`. */
export function readableAnswer(raw: string | null | undefined): string | null {
  const s = (raw ?? "")
    .trim()
    .replace(/^[-_\s]+/, "")
    .replace(/_/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return s || null;
}

export type DaysAnswer =
  | { kind: "range"; min: number; max: number }
  | { kind: "more"; n: number }
  | { kind: "exact"; n: number };

/** "de 4 a 7 dias", "mais de 7 dias", "more than 7 days", "8" → forma estructurada; null si no se entiende. */
export function parseDays(raw: string | null | undefined): DaysAnswer | null {
  const s = (readableAnswer(raw) ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  if (!s) return null;
  const range = s.match(/(\d{1,3})\s*(?:a|-|to|ate|hasta|–)\s*(\d{1,3})/);
  if (range) {
    const min = Number(range[1]);
    const max = Number(range[2]);
    if (min > 0 && max >= min) return { kind: "range", min, max };
  }
  const more = s.match(/(?:mais de|mas de|more than|over|\+)\s*(\d{1,3})/) ?? s.match(/(\d{1,3})\s*\+/);
  if (more) return { kind: "more", n: Number(more[1]) };
  const exact = s.match(/^(?:de\s*)?(\d{1,3})(?:\s*(?:dias|dia|days|day|noites|noches|nights))?$/);
  if (exact) return { kind: "exact", n: Number(exact[1]) };
  return null;
}

/** Frase de viaje por idioma (textos.md): "uma viagem de 4 a 7 dias"… */
export function tripPhrase(days: string | null | undefined, lang: Lang): string {
  const d = parseDays(days);
  if (!d) {
    return lang === "pt" ? "uma viagem pelo Peru" : lang === "en" ? "a trip to Peru" : "un viaje por Perú";
  }
  if (d.kind === "range") {
    if (lang === "pt") return `uma viagem de ${d.min} a ${d.max} dias`;
    if (lang === "en") return `a ${d.min} to ${d.max} day trip`;
    return `un viaje de ${d.min} a ${d.max} días`;
  }
  if (d.kind === "more") {
    if (lang === "pt") return `uma viagem de mais de ${d.n} dias`;
    if (lang === "en") return `a trip of more than ${d.n} days`;
    return `un viaje de más de ${d.n} días`;
  }
  if (lang === "pt") return `uma viagem de ${d.n} ${d.n === 1 ? "dia" : "dias"}`;
  if (lang === "en") return `a ${d.n}-day trip`;
  return `un viaje de ${d.n} ${d.n === 1 ? "día" : "días"}`;
}

/** `ig` → `instagram`, `fb` → `facebook`. */
export function normalizePlatform(raw: string | null | undefined): string | null {
  const s = (raw ?? "").trim().toLowerCase();
  if (!s) return null;
  if (s === "ig" || s === "instagram") return "instagram";
  if (s === "fb" || s === "facebook") return "facebook";
  return s;
}

/** "MARIA DA SILVA" / "maria da silva" → "Maria da Silva"; lo que ya tiene mayúsculas mezcladas se respeta. */
export function tidyName(raw: string | null | undefined): string | null {
  const s = (raw ?? "").trim().replace(/\s+/g, " ");
  if (!s) return null;
  const mixed = s !== s.toLowerCase() && s !== s.toUpperCase();
  if (mixed) return s.slice(0, 120);
  const small = new Set(["da", "de", "do", "das", "dos", "del", "la", "e", "y"]);
  return s
    .toLowerCase()
    .split(" ")
    .map((w, i) => (i > 0 && small.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(" ")
    .slice(0, 120);
}

/** "Maria da Silva" → { first: "Maria", last: "da Silva" }. */
export function splitName(full: string | null): { first: string | null; last: string | null } {
  if (!full) return { first: null, last: null };
  const [first, ...rest] = full.split(" ");
  return { first: first || null, last: rest.join(" ") || null };
}

/* ---------------- Filas ---------------- */

export type LeadCsvRow = {
  /** Número de línea en el archivo (la cabecera es la 1). */
  line: number;
  name: string | null;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  /** Lo que venía en la columna de email cuando no parece un email. */
  emailInvalid: string | null;
  phone: string | null;
  phoneRaw: string | null;
  phoneProblem: "vacio" | "imposible" | null;
  country: string | null;
  nationality: string | null;
  /** Respuesta de días, legible ("de 4 a 7 dias"). */
  days: string | null;
  metaLeadId: string | null;
  createdTime: string | null;
  adId: string | null;
  adName: string | null;
  adsetId: string | null;
  adsetName: string | null;
  campaignId: string | null;
  campaignName: string | null;
  formId: string | null;
  formName: string | null;
  platform: string | null;
  isOrganic: boolean | null;
  /** Preguntas propias sin campo fijo: cabecera legible → respuesta legible. */
  extra: Record<string, string>;
  /** Sin teléfono utilizable ni email: no se importa. */
  invalid: boolean;
};

/** `quantos_dias_você_pretende_viajar?` → `Quantos dias você pretende viajar?` */
export function headerLabel(header: string): string {
  const s = header.replace(/_/g, " ").replace(/\s+/g, " ").trim();
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : header;
}

/** Filas del CSV → filas de lead según la asignación. */
export function buildLeadRows(parsed: Pick<ParsedCsv, "headers" | "rows">, mapping: ColumnMapping): LeadCsvRow[] {
  const index = (field: LeadField): number => parsed.headers.findIndex((h) => mapping[h] === field);
  const cols = Object.fromEntries(LEAD_FIELDS.map((f) => [f, index(f)])) as Record<LeadField, number>;
  const extraCols = parsed.headers
    .map((h, i) => ({ h, i }))
    .filter(({ h }) => mapping[h] === "extra");

  return parsed.rows.map((r, idx) => {
    const get = (f: LeadField): string | null => {
      const i = cols[f];
      if (i < 0) return null;
      const v = (r[i] ?? "").trim();
      return v || null;
    };
    const full = tidyName(get("fullName"));
    const firstCol = tidyName(get("firstName"));
    const lastCol = tidyName(get("lastName"));
    const split = splitName(full);
    const first = firstCol ?? split.first;
    const last = lastCol ?? split.last;
    const name = full ?? ([first, last].filter(Boolean).join(" ") || null);

    const country = countryFromCsv(get("country"));
    const nationality = countryFromCsv(get("nationality"));
    const phoneRaw = get("phone");
    const phone = phoneFromCsv(phoneRaw, country ?? nationality);
    const emailRaw = get("email");
    const email = cleanEmail(emailRaw);

    const extra: Record<string, string> = {};
    for (const { h, i } of extraCols) {
      const v = readableAnswer(r[i]);
      if (v) extra[headerLabel(h)] = v;
    }
    const organic = (get("isOrganic") ?? "").toLowerCase();

    return {
      line: idx + 2,
      name,
      firstName: first,
      lastName: last,
      email,
      emailInvalid: emailRaw && !email ? emailRaw : null,
      phone: phone.phone,
      phoneRaw,
      phoneProblem: phone.phone ? null : (phone.reason ?? "imposible"),
      country,
      nationality,
      days: readableAnswer(get("days")),
      metaLeadId: stripMetaPrefix(get("metaLeadId")),
      createdTime: get("createdTime"),
      adId: stripMetaPrefix(get("adId")),
      adName: get("adName"),
      adsetId: stripMetaPrefix(get("adsetId")),
      adsetName: get("adsetName"),
      campaignId: stripMetaPrefix(get("campaignId")),
      campaignName: get("campaignName"),
      formId: stripMetaPrefix(get("formId")),
      formName: get("formName"),
      platform: normalizePlatform(get("platform")),
      isOrganic: organic ? organic === "true" || organic === "1" || organic === "sim" || organic === "si" : null,
      extra,
      invalid: !phone.phone && !email,
    };
  });
}
