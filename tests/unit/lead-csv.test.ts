import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildLeadRows,
  decodeCsv,
  detectFormLanguage,
  leadLanguage,
  mergeMapping,
  parseCsvText,
  parseDays,
  parseLeadCsv,
  phoneFromCsv,
  readableAnswer,
  stripMetaPrefix,
  suggestField,
  suggestMapping,
  tidyName,
  tripPhrase,
} from "@/lib/lead-csv";

/**
 * 027 — Lectura del CSV de leads de Meta. El fixture es SINTÉTICO (datos
 * inventados) con la forma del archivo real: UTF-16 LE con BOM, tabuladores,
 * cabeceras en portugués, `p:` en el teléfono y algunos sin `+55`.
 */

const FIXTURE = path.resolve(import.meta.dirname, "..", "fixtures", "meta-leads-pt.csv");
const bytes = new Uint8Array(readFileSync(FIXTURE));

describe("decodificar y parsear", () => {
  it("lee UTF-16 LE con BOM y tabuladores", () => {
    const parsed = parseLeadCsv(bytes);
    expect(parsed.encoding).toBe("utf-16le");
    expect(parsed.delimiter).toBe("\t");
    expect(parsed.headers).toContain("quantos_dias_você_pretende_viajar?");
    expect(parsed.headers).toContain("país");
    expect(parsed.rows).toHaveLength(8);
    expect(parsed.rows[0]?.[0]).toBe("l:1000000000000001");
  });

  it("acepta UTF-8 con BOM y punto y coma, y comillas RFC 4180", () => {
    const text = '\uFEFFnombre;telefono;correo\r\n"Pérez; Juan";+51 984 000 001;"a""b@example.com"\r\n';
    const parsed = parseLeadCsv(new TextEncoder().encode(text));
    expect(parsed.encoding).toBe("utf-8");
    expect(parsed.delimiter).toBe(";");
    expect(parsed.headers).toEqual(["nombre", "telefono", "correo"]);
    expect(parsed.rows[0]).toEqual(["Pérez; Juan", "+51 984 000 001", 'a"b@example.com']);
  });

  it("UTF-16 sin BOM se detecta por los ceros", () => {
    const raw = Buffer.from("name,phone\r\nAna,+5511900000001\r\n", "utf16le");
    expect(decodeCsv(new Uint8Array(raw)).encoding).toBe("utf-16le");
  });

  it("Windows-1252 cuando no es UTF-8 válido", () => {
    const raw = new Uint8Array([0x6e, 0x6f, 0x6d, 0x65, 0x0a, 0x4a, 0x6f, 0xe3, 0x6f]); // "nome\nJoão" en latin1
    const { text, encoding } = decodeCsv(raw);
    expect(encoding).toBe("windows-1252");
    expect(text).toContain("João");
  });

  it("saltos de línea dentro de comillas y filas vacías", () => {
    const rows = parseCsvText('a,b\n"x\ny",z\n\n', ",");
    expect(rows).toEqual([["a", "b"], ["x\ny", "z"]]);
  });
});

describe("asignación de columnas", () => {
  it("cabeceras de Meta en portugués", () => {
    const parsed = parseLeadCsv(bytes);
    const m = suggestMapping(parsed.headers);
    expect(m["nome_completo"]).toBe("fullName");
    expect(m["phone"]).toBe("phone");
    expect(m["email"]).toBe("email");
    expect(m["país"]).toBe("country");
    expect(m["quantos_dias_você_pretende_viajar?"]).toBe("days");
    expect(m["id"]).toBe("metaLeadId");
    expect(m["form_name"]).toBe("formName");
    expect(m["lead_status"]).toBe("leadStatus");
  });

  it("sinónimos en español e inglés", () => {
    expect(suggestField("Nombre completo")).toBe("fullName");
    expect(suggestField("full_name")).toBe("fullName");
    expect(suggestField("Teléfono")).toBe("phone");
    expect(suggestField("phone_number")).toBe("phone");
    expect(suggestField("Celular")).toBe("phone");
    expect(suggestField("WhatsApp")).toBe("phone");
    expect(suggestField("Correo electrónico")).toBe("email");
    expect(suggestField("E-mail")).toBe("email");
    expect(suggestField("Nacionalidad")).toBe("nationality");
    expect(suggestField("nacionalidade")).toBe("nationality");
    expect(suggestField("Country")).toBe("country");
    expect(suggestField("¿Cuántos días deseas viajar?")).toBe("days");
    expect(suggestField("how_many_days_do_you_want_to_travel?")).toBe("days");
    expect(suggestField("quantas_noites?")).toBe("days");
    expect(suggestField("¿Con quién viajas?")).toBe("extra");
  });

  it("un campo fijo repetido pasa a la ficha; lo guardado manda", () => {
    expect(suggestMapping(["phone", "telefone"])).toEqual({ phone: "phone", telefone: "extra" });
    const merged = mergeMapping(["nome", "obs"], { obs: "ignore", nada: "phone" });
    expect(merged).toEqual({ nome: "fullName", obs: "ignore" });
  });
});

describe("idioma del formulario", () => {
  it("portugués por las preguntas y el nombre del formulario", () => {
    const parsed = parseLeadCsv(bytes);
    expect(detectFormLanguage(parsed.headers, ["Formulario Portugues"])).toBe("pt");
    expect(detectFormLanguage(parsed.headers)).toBe("pt");
  });

  it("español e inglés", () => {
    expect(detectFormLanguage(["nombre_completo", "telefono", "¿cuántos días deseas viajar?"])).toBe("es");
    expect(detectFormLanguage(["full_name", "phone_number", "email", "how_many_days_do_you_want_to_travel?"])).toBe("en");
    expect(detectFormLanguage(["full_name", "phone_number", "email"], ["Form English"])).toBe("en");
  });

  it("sin señal clara: null (las columnas fijas de Meta no cuentan)", () => {
    expect(detectFormLanguage(["full_name", "email", "phone", "ad_name", "campaign_name"])).toBeNull();
  });

  it("el idioma del formulario manda sobre el país (residentes de EE. UU. que llenaron en portugués)", () => {
    expect(leadLanguage({ formLanguage: "pt", nationality: null, country: "US", brandLanguage: "es" })).toBe("pt");
    expect(leadLanguage({ formLanguage: null, nationality: "BR", country: "US", brandLanguage: "es" })).toBe("pt");
    expect(leadLanguage({ formLanguage: null, nationality: null, country: "US", brandLanguage: "es" })).toBe("en");
    expect(leadLanguage({ formLanguage: null, nationality: null, country: "JP", brandLanguage: "es" })).toBe("es");
  });
});

describe("valores", () => {
  it("teléfono: quita p:, respeta +, completa el código del país", () => {
    expect(phoneFromCsv("p:+5511900000001", "BR")).toEqual({ phone: "5511900000001" });
    expect(phoneFromCsv("p:5511900000002", "BR")).toEqual({ phone: "5511900000002" });
    expect(phoneFromCsv("p:(11) 90000-0003", "BR")).toEqual({ phone: "5511900000003" });
    expect(phoneFromCsv("p:11900000004", "BR")).toEqual({ phone: "5511900000004" });
    expect(phoneFromCsv("p:+15550000005", "US")).toEqual({ phone: "15550000005" });
    expect(phoneFromCsv("0051984000001", null)).toEqual({ phone: "51984000001" });
    expect(phoneFromCsv("984 000 001", "PE")).toEqual({ phone: "51984000001" });
    expect(phoneFromCsv("+52 1 55 1234 5678", "MX")).toEqual({ phone: "525512345678" });
  });

  it("teléfono imposible o vacío", () => {
    expect(phoneFromCsv("", "BR")).toEqual({ phone: null, reason: "vacio" });
    expect(phoneFromCsv("p:", "BR")).toEqual({ phone: null, reason: "vacio" });
    expect(phoneFromCsv("p:123", "BR")).toEqual({ phone: null, reason: "imposible" });
    expect(phoneFromCsv("11900000004", null)).toEqual({ phone: null, reason: "imposible" });
  });

  it("prefijos de id de Meta", () => {
    expect(stripMetaPrefix("l:1717736119959785")).toBe("1717736119959785");
    expect(stripMetaPrefix("ag:120")).toBe("120");
    expect(stripMetaPrefix("as:1")).toBe("1");
    expect(stripMetaPrefix("f:9")).toBe("9");
    expect(stripMetaPrefix("")).toBeNull();
  });

  it("respuestas codificadas y frase de viaje (textos.md)", () => {
    expect(readableAnswer("-_de_4_a_7_dias")).toBe("de 4 a 7 dias");
    expect(parseDays("-_de_1_a_3_dias")).toEqual({ kind: "range", min: 1, max: 3 });
    expect(parseDays("-_mais_de_7_dias")).toEqual({ kind: "more", n: 7 });
    expect(parseDays("8 días")).toEqual({ kind: "exact", n: 8 });
    expect(parseDays("no sé")).toBeNull();

    expect(tripPhrase("-_de_1_a_3_dias", "pt")).toBe("uma viagem de 1 a 3 dias");
    expect(tripPhrase("-_de_4_a_7_dias", "es")).toBe("un viaje de 4 a 7 días");
    expect(tripPhrase("-_de_4_a_7_dias", "en")).toBe("a 4 to 7 day trip");
    expect(tripPhrase("-_mais_de_7_dias", "pt")).toBe("uma viagem de mais de 7 dias");
    expect(tripPhrase("-_mais_de_7_dias", "es")).toBe("un viaje de más de 7 días");
    expect(tripPhrase("-_mais_de_7_dias", "en")).toBe("a trip of more than 7 days");
    expect(tripPhrase(null, "pt")).toBe("uma viagem pelo Peru");
    expect(tripPhrase(null, "es")).toBe("un viaje por Perú");
    expect(tripPhrase("tal vez", "en")).toBe("a trip to Peru");
  });

  it("nombres en mayúsculas o minúsculas se ordenan; los mixtos se respetan", () => {
    expect(tidyName("BRUNO TESTE")).toBe("Bruno Teste");
    expect(tidyName("carla da teste")).toBe("Carla da Teste");
    expect(tidyName("McDonald Ana")).toBe("McDonald Ana");
  });
});

describe("filas del fixture", () => {
  const parsed = parseLeadCsv(bytes);
  const rows = buildLeadRows(parsed, suggestMapping(parsed.headers));

  it("normaliza cada fila", () => {
    const [ana, bruno, carla, diego, elisa, fabio, repetida, gabi] = rows;
    expect(ana).toMatchObject({
      line: 2,
      name: "Ana Teste Souza",
      firstName: "Ana",
      lastName: "Teste Souza",
      email: "ana.teste@example.com",
      phone: "5511900000001",
      country: "BR",
      nationality: null,
      days: "de 4 a 7 dias",
      metaLeadId: "1000000000000001",
      adId: "120200000000000001",
      campaignId: "120200000000000003",
      formId: "900000000000001",
      formName: "Formulario Portugues",
      platform: "instagram",
      isOrganic: false,
      invalid: false,
    });
    expect(bruno?.name).toBe("Bruno Teste");
    expect(carla?.phone).toBe("5511900000003");
    expect(diego?.phone).toBe("5511900000004");
    expect(elisa).toMatchObject({ phone: "15550000005", country: "US" });
    expect(fabio).toMatchObject({ phone: null, phoneProblem: "vacio", email: "fabio.teste@example.com", invalid: false });
    expect(repetida?.metaLeadId).toBe(ana?.metaLeadId);
    expect(gabi).toMatchObject({ phone: null, email: null, invalid: true });
  });

  it("lead_status y columnas ignoradas no van a la ficha; preguntas propias sí", () => {
    const m = { ...suggestMapping(parsed.headers), "quantos_dias_você_pretende_viajar?": "extra" as const };
    const [first] = buildLeadRows(parsed, m);
    expect(first?.days).toBeNull();
    expect(first?.extra).toEqual({ "Quantos dias você pretende viajar?": "de 4 a 7 dias" });
  });
});
