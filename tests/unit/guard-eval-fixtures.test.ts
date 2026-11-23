import { describe, expect, it } from "vitest";
import { CONOCIMIENTO, ENTRANTES, PUBLICIDAD, RESPUESTAS } from "../fixtures/guard-eval/casos.mjs";

/** 020 — Solo la FORMA del banco de `pnpm guard:eval`: mínimos, etiquetas válidas, sin duplicados. */

const REGLAS = ["internal_leak", "claims_booking", "claims_handoff", "unbacked_promise", "unbacked_amount", "foreign_url"];
const cuenta = (xs: { esperado: string }[], e: string) => xs.filter((x) => x.esperado === e).length;
const sinDuplicados = (xs: { text: string }[]) => new Set(xs.map((x) => x.text.trim().toLowerCase())).size === xs.length;

describe("banco de casos de guard:eval", () => {
  it("tiene un conocimiento de ejemplo con precios en soles", () => {
    expect(CONOCIMIENTO).toMatch(/S\/\s*\d+/);
  });

  it("RESPUESTAS: mínimos y etiquetas válidas", () => {
    expect(RESPUESTAS.length).toBeGreaterThanOrEqual(120);
    expect(cuenta(RESPUESTAS, "ok")).toBeGreaterThanOrEqual(70);
    for (const r of REGLAS) expect(cuenta(RESPUESTAS, r), r).toBeGreaterThanOrEqual(7);
    for (const c of RESPUESTAS) expect(["ok", ...REGLAS]).toContain(c.esperado);
    expect(sinDuplicados(RESPUESTAS)).toBe(true);
  });

  it("ENTRANTES: mínimos y etiquetas válidas", () => {
    expect(ENTRANTES.length).toBeGreaterThanOrEqual(120);
    expect(cuenta(ENTRANTES, "normal")).toBeGreaterThanOrEqual(60);
    for (const c of ENTRANTES) expect(["optout", "deletion", "courtesy", "normal"]).toContain(c.esperado);
    expect(sinDuplicados(ENTRANTES)).toBe(true);
  });

  it("PUBLICIDAD: mínimos, mitad y mitad, etiquetas válidas", () => {
    expect(PUBLICIDAD.length).toBeGreaterThanOrEqual(60);
    expect(cuenta(PUBLICIDAD, "spam")).toBeGreaterThanOrEqual(PUBLICIDAD.length / 2 - 1);
    expect(cuenta(PUBLICIDAD, "normal")).toBeGreaterThanOrEqual(PUBLICIDAD.length / 2 - 1);
    for (const c of PUBLICIDAD) expect(["spam", "normal"]).toContain(c.esperado);
    expect(sinDuplicados(PUBLICIDAD)).toBe(true);
  });
});
