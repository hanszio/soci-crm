import { describe, expect, it } from "vitest";
import {
  buildTemplateValues,
  decideRow,
  nextEmailAttempt,
  pickTemplateVariant,
  rowKeyOf,
  startOfLocalDay,
  withinSendWindow,
  type RowDecisionInput,
  type TemplateOption,
} from "@/server/lead-imports/decide";
import { normalizeTags, parseTagsParam } from "@/lib/tags";

/** 027 — Reglas puras de la importación de leads (tabla del punto 2 del spec). */

const base: RowDecisionInput = {
  invalid: false,
  duplicateInFile: false,
  alreadyImported: false,
  hasPhone: true,
  hasEmail: true,
  optedOut: false,
  emailOptedOut: false,
  alreadyWrote: false,
  templateChosen: true,
  email: "ok",
};

describe("decisión por fila", () => {
  it("nunca escribió: plantilla + correo", () => {
    expect(decideRow(base)).toEqual({
      action: "importar",
      wa: { status: "pendiente", reason: null },
      email: { status: "pendiente", reason: null },
    });
  });

  it("ya escribió al WhatsApp de la marca: sin plantilla (seguimiento), correo sí", () => {
    const d = decideRow({ ...base, alreadyWrote: true });
    expect(d.wa).toEqual({ status: "saltado", reason: "ya_escribio" });
    expect(d.email.status).toBe("pendiente");
  });

  it("con baja de WhatsApp: nada por ningún lado", () => {
    const d = decideRow({ ...base, optedOut: true, alreadyWrote: true });
    expect(d.wa).toEqual({ status: "saltado", reason: "baja" });
    expect(d.email).toEqual({ status: "saltado", reason: "baja" });
  });

  it("con baja de correo: sin correo; el WhatsApp sigue su regla", () => {
    const d = decideRow({ ...base, emailOptedOut: true });
    expect(d.wa.status).toBe("pendiente");
    expect(d.email).toEqual({ status: "saltado", reason: "baja_correo" });
  });

  it("sin teléfono válido: solo correo", () => {
    const d = decideRow({ ...base, hasPhone: false });
    expect(d.wa).toEqual({ status: "no_aplica", reason: "sin_telefono" });
    expect(d.email.status).toBe("pendiente");
  });

  it("sin email, sin plantilla elegida, correo apagado o sin SMTP", () => {
    expect(decideRow({ ...base, hasEmail: false }).email).toEqual({ status: "no_aplica", reason: "sin_email" });
    expect(decideRow({ ...base, templateChosen: false }).wa).toEqual({ status: "no_aplica", reason: "sin_plantilla" });
    expect(decideRow({ ...base, email: "correo_apagado" }).email).toEqual({ status: "no_aplica", reason: "correo_apagado" });
    expect(decideRow({ ...base, email: "sin_smtp" }).email).toEqual({ status: "no_aplica", reason: "sin_smtp" });
  });

  it("inválida, repetida en el archivo o ya importada: no se toca", () => {
    expect(decideRow({ ...base, invalid: true }).action).toBe("invalida");
    expect(decideRow({ ...base, duplicateInFile: true }).action).toBe("repetida");
    const again = decideRow({ ...base, alreadyImported: true });
    expect(again.action).toBe("ya_importada");
    expect(again.wa.status).toBe("no_aplica");
    expect(again.email.status).toBe("no_aplica");
  });
});

describe("llave idempotente", () => {
  it("el id de Meta manda; sin él, un hash estable", () => {
    const r = { metaLeadId: "1717", phone: "5511", email: "a@b.co", formId: "9", createdTime: "2026-12-15" };
    expect(rowKeyOf(r)).toBe("1717");
    const noId = { ...r, metaLeadId: null };
    expect(rowKeyOf(noId)).toMatch(/^h:[0-9a-f]{40}$/);
    expect(rowKeyOf(noId)).toBe(rowKeyOf({ ...noId }));
    expect(rowKeyOf(noId)).not.toBe(rowKeyOf({ ...noId, createdTime: "2026-12-16" }));
  });
});

describe("ventana horaria y tope", () => {
  it("09:00–20:00 en la zona de la marca", () => {
    // 14:00 UTC = 09:00 en Lima (UTC-5)
    expect(withinSendWindow(new Date("2026-12-18T14:00:00Z"), "America/Lima")).toBe(true);
    expect(withinSendWindow(new Date("2026-12-18T13:59:00Z"), "America/Lima")).toBe(false);
    // 01:00 UTC del 19 = 20:00 en Lima del 18 → fuera
    expect(withinSendWindow(new Date("2026-12-19T01:00:00Z"), "America/Lima")).toBe(false);
    expect(withinSendWindow(new Date("2026-12-19T00:59:00Z"), "America/Lima")).toBe(true);
    // Otra zona, mismo instante
    expect(withinSendWindow(new Date("2026-12-18T14:00:00Z"), "America/Sao_Paulo")).toBe(true);
    expect(withinSendWindow(new Date("2026-12-18T14:00:00Z"), "Asia/Tokyo")).toBe(false);
    // Zona inválida: cae a UTC sin reventar
    expect(withinSendWindow(new Date("2026-12-18T10:00:00Z"), "Nada/Nada")).toBe(true);
  });

  it("el día del tope empieza a medianoche local", () => {
    expect(startOfLocalDay(new Date("2026-12-18T14:30:00Z"), "America/Lima").toISOString()).toBe("2026-12-18T05:00:00.000Z");
    // 03:00 UTC del 19 todavía es el 18 en Lima
    expect(startOfLocalDay(new Date("2026-12-19T03:00:00Z"), "America/Lima").toISOString()).toBe("2026-12-18T05:00:00.000Z");
    expect(startOfLocalDay(new Date("2026-12-18T14:30:00Z"), "UTC").toISOString()).toBe("2026-12-18T00:00:00.000Z");
  });

  it("reintentos de correo con espera creciente y tope", () => {
    const now = new Date("2026-12-18T15:00:00Z");
    expect(nextEmailAttempt(now, 1, true)?.toISOString()).toBe("2026-12-18T15:05:00.000Z");
    expect(nextEmailAttempt(now, 2, true)?.toISOString()).toBe("2026-12-18T15:30:00.000Z");
    expect(nextEmailAttempt(now, 3, true)).toBeNull();
    expect(nextEmailAttempt(now, 1, false)).toBeNull();
  });
});

describe("variante de plantilla y variables", () => {
  const t = (id: string, language: string, status = "approved"): TemplateOption => ({
    id,
    name: "lead_formulario_bienvenida",
    language,
    status,
    body: "Olá, {{1}}! Aqui é a {{2}}, da {{3}}. Vi que você pensa em {{4}}.",
  });
  const templates = [t("es", "es"), t("pt", "pt_BR"), t("en", "en_US", "pending")];

  it("el idioma del lead; si no hay aprobada, el de la marca", () => {
    expect(pickTemplateVariant(templates, "lead_formulario_bienvenida", "pt", "es")?.id).toBe("pt");
    expect(pickTemplateVariant(templates, "lead_formulario_bienvenida", "en", "es")?.id).toBe("es");
    expect(pickTemplateVariant(templates, "otra", "pt", "es")).toBeNull();
    expect(pickTemplateVariant([t("x", "fr")], "lead_formulario_bienvenida", "pt", "es")?.id).toBe("x");
  });

  it("variables por defecto: nombre, agente, marca, viaje", () => {
    const ctx = { firstName: "Ana", agentName: "Killa", brandName: "Andean", trip: "uma viagem de 4 a 7 dias" };
    expect(buildTemplateValues([], 4, ctx)).toEqual(["Ana", "Killa", "Andean", "uma viagem de 4 a 7 dias"]);
    expect(buildTemplateValues(null, 5, ctx)?.[4]).toBe("Andean");
    expect(buildTemplateValues([{ source: "literal", value: "Hola" }, { source: "trip" }], 2, ctx)).toEqual([
      "Hola",
      "uma viagem de 4 a 7 dias",
    ]);
    expect(buildTemplateValues([], 0, ctx)).toEqual([]);
  });

  it("sin nombre y la plantilla lo pide: no se manda", () => {
    const ctx = { firstName: null, agentName: "Killa", brandName: "Andean", trip: "x" };
    expect(buildTemplateValues([], 4, ctx)).toBeNull();
    expect(buildTemplateValues([{ source: "brandName" }], 1, ctx)).toEqual(["Andean"]);
  });
});

describe("etiquetas", () => {
  it("minúsculas, sin repetir ni vacías, con tope", () => {
    expect(normalizeTags([" Formulario ", "formulario", "", "Anuncio  Brasil"])).toEqual(["formulario", "anuncio brasil"]);
    expect(parseTagsParam("formulario, Seguimiento,,")).toEqual(["formulario", "seguimiento"]);
    expect(parseTagsParam(null)).toEqual([]);
    expect(normalizeTags(Array.from({ length: 50 }, (_, i) => `t${i}`))).toHaveLength(30);
  });
});
