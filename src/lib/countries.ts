/**
 * 024 — Países para la nacionalidad del pasajero.
 *
 * Se guarda el código ISO 3166-1 alfa-2 (`PE`, `BR`…); el nombre sale de
 * `Intl.DisplayNames` en el momento de mostrarlo, así que no hay tabla de
 * nombres que mantener ni dependencia nueva. La bandera es el emoji regional.
 */

const ISO_CODES =
  "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ " +
  "CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR " +
  "GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP " +
  "KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT " +
  "MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW " +
  "SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG " +
  "UM US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW";

export const COUNTRY_CODES: readonly string[] = ISO_CODES.split(" ");
const CODE_SET = new Set(COUNTRY_CODES);

export function isCountryCode(value: unknown): value is string {
  return typeof value === "string" && CODE_SET.has(value);
}

/** Normaliza lo que llegue (` br `, `Br`) a un código válido o null. */
export function normalizeCountryCode(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const code = value.trim().toUpperCase();
  return CODE_SET.has(code) ? code : null;
}

let displayNames: Intl.DisplayNames | null = null;
function names(): Intl.DisplayNames | null {
  if (displayNames) return displayNames;
  try {
    displayNames = new Intl.DisplayNames(["es"], { type: "region" });
  } catch {
    displayNames = null;
  }
  return displayNames;
}

/** `BR` → `Brasil`. Si el entorno no tiene los nombres, devuelve el código. */
export function countryName(code: string): string {
  if (code === "XK") return "Kosovo";
  try {
    return names()?.of(code) ?? code;
  } catch {
    return code;
  }
}

/** `BR` → 🇧🇷 */
export function countryFlag(code: string): string {
  if (!/^[A-Z]{2}$/.test(code)) return "";
  return String.fromCodePoint(...[...code].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
}

export function countryLabel(code: string): string {
  return `${countryFlag(code)} ${countryName(code)}`.trim();
}

/** Quita acentos y mayúsculas para buscar ("peru" encuentra "Perú"). */
export function foldText(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

export type CountryOption = { code: string; name: string; flag: string };

let sortedCache: CountryOption[] | null = null;
export function countryOptions(): CountryOption[] {
  if (sortedCache) return sortedCache;
  sortedCache = COUNTRY_CODES.map((code) => ({
    code,
    name: countryName(code),
    flag: countryFlag(code),
  })).sort((a, b) => a.name.localeCompare(b.name, "es"));
  return sortedCache;
}

/** Busca por nombre (sin acentos) o por código exacto. */
export function searchCountries(query: string, limit = 12): CountryOption[] {
  const q = foldText(query);
  const all = countryOptions();
  if (!q) return all.slice(0, limit);
  const starts: CountryOption[] = [];
  const contains: CountryOption[] = [];
  for (const c of all) {
    const n = foldText(c.name);
    if (c.code.toLowerCase() === q || n.startsWith(q)) starts.push(c);
    else if (n.includes(q)) contains.push(c);
  }
  return [...starts, ...contains].slice(0, limit);
}

/**
 * Prefijos telefónicos → país. Solo SUGIERE: un turista puede escribir desde
 * un chip peruano o vivir fuera de su país. Los prefijos compartidos devuelven
 * varios candidatos (+1 → Estados Unidos y Canadá).
 */
const CALLING_CODES: Record<string, string[]> = {
  "1": ["US", "CA"],
  "7": ["RU", "KZ"],
  "20": ["EG"], "27": ["ZA"], "30": ["GR"], "31": ["NL"], "32": ["BE"], "33": ["FR"],
  "34": ["ES"], "36": ["HU"], "39": ["IT"], "40": ["RO"], "41": ["CH"], "43": ["AT"],
  "44": ["GB"], "45": ["DK"], "46": ["SE"], "47": ["NO"], "48": ["PL"], "49": ["DE"],
  "51": ["PE"], "52": ["MX"], "53": ["CU"], "54": ["AR"], "55": ["BR"], "56": ["CL"],
  "57": ["CO"], "58": ["VE"], "60": ["MY"], "61": ["AU"], "62": ["ID"], "63": ["PH"],
  "64": ["NZ"], "65": ["SG"], "66": ["TH"], "81": ["JP"], "82": ["KR"], "84": ["VN"],
  "86": ["CN"], "90": ["TR"], "91": ["IN"], "92": ["PK"], "93": ["AF"], "94": ["LK"],
  "95": ["MM"], "98": ["IR"],
  "212": ["MA"], "213": ["DZ"], "216": ["TN"], "234": ["NG"], "254": ["KE"],
  "351": ["PT"], "352": ["LU"], "353": ["IE"], "354": ["IS"], "356": ["MT"], "357": ["CY"],
  "358": ["FI"], "359": ["BG"], "370": ["LT"], "371": ["LV"], "372": ["EE"], "380": ["UA"],
  "385": ["HR"], "386": ["SI"], "420": ["CZ"], "421": ["SK"],
  "502": ["GT"], "503": ["SV"], "504": ["HN"], "505": ["NI"], "506": ["CR"], "507": ["PA"],
  "509": ["HT"], "591": ["BO"], "593": ["EC"], "595": ["PY"], "598": ["UY"],
  "852": ["HK"], "886": ["TW"], "971": ["AE"], "972": ["IL"], "974": ["QA"], "966": ["SA"],
};

/** Teléfono normalizado (solo dígitos, con código de país) → candidatos. */
export function countriesFromPhone(phone: string | null | undefined): string[] {
  if (!phone) return [];
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 8) return [];
  for (const len of [3, 2, 1]) {
    const hit = CALLING_CODES[digits.slice(0, len)];
    if (hit) return hit;
  }
  return [];
}

/**
 * 027 — Prefijo telefónico de un país (`BR` → `55`). Null si no está en la
 * tabla. Con prefijo compartido (+1) da el mismo para todos sus países.
 */
export function callingCodeForCountry(code: string | null | undefined): string | null {
  const iso = normalizeCountryCode(code);
  if (!iso) return null;
  for (const [prefix, countries] of Object.entries(CALLING_CODES)) {
    if (countries.includes(iso)) return prefix;
  }
  return null;
}

/** El prefijo con el que se dedujo la sugerencia (para decir "por el +55"). */
export function callingCodeOf(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, "");
  for (const len of [3, 2, 1]) {
    if (CALLING_CODES[digits.slice(0, len)]) return digits.slice(0, len);
  }
  return null;
}

/** Gentilicios frecuentes en turismo (lo que el cliente suele decir). */
const DEMONYMS: Record<string, string> = {
  peruano: "PE", peruana: "PE", brasileno: "BR", brasilena: "BR", brazilian: "BR",
  argentino: "AR", argentina: "AR", chileno: "CL", chilena: "CL", colombiano: "CO",
  colombiana: "CO", mexicano: "MX", mexicana: "MX", espanol: "ES", espanola: "ES",
  spanish: "ES", estadounidense: "US", american: "US", usa: "US", eeuu: "US",
  "estados unidos": "US", canadiense: "CA", canadian: "CA", frances: "FR", francesa: "FR",
  french: "FR", aleman: "DE", alemana: "DE", german: "DE", italiano: "IT", italiana: "IT",
  italian: "IT", ingles: "GB", inglesa: "GB", british: "GB", uk: "GB", england: "GB",
  inglaterra: "GB", australiano: "AU", australiana: "AU", australian: "AU",
  boliviano: "BO", boliviana: "BO", ecuatoriano: "EC", ecuatoriana: "EC",
  uruguayo: "UY", uruguaya: "UY", japones: "JP", japonesa: "JP", japanese: "JP",
  chino: "CN", china: "CN", chinese: "CN", coreano: "KR", coreana: "KR", korean: "KR",
  holandes: "NL", holandesa: "NL", dutch: "NL", suizo: "CH", suiza: "CH", swiss: "CH",
  portugues: "PT", portuguesa: "PT", portuguese: "PT", israeli: "IL", indio: "IN",
  india: "IN", indian: "IN", ruso: "RU", rusa: "RU", russian: "RU",
};

let lookup: Map<string, string> | null = null;
function textLookup(): Map<string, string> {
  if (lookup) return lookup;
  lookup = new Map(Object.entries(DEMONYMS));
  let en: Intl.DisplayNames | null = null;
  try {
    en = new Intl.DisplayNames(["en"], { type: "region" });
  } catch {
    en = null;
  }
  for (const code of COUNTRY_CODES) {
    lookup.set(foldText(countryName(code)), code);
    const english = en?.of(code);
    if (english) lookup.set(foldText(english), code);
  }
  return lookup;
}

/**
 * Lo que diga el modelo ("BR", "Brasil", "Brazil", "brasileño") → código ISO.
 * Null si no se reconoce: mejor no guardar que guardar mal.
 */
export function countryFromText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const direct = normalizeCountryCode(value);
  if (direct) return direct;
  return textLookup().get(foldText(value)) ?? null;
}
