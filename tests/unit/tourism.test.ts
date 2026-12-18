import { describe, expect, it } from "vitest";
import { renderWarmth, resolveOrigin, TOURISM_PLAYBOOK } from "@/server/ai/tourism";

describe("026 — procedencia del cliente", () => {
  it("lo que dijo el cliente manda sobre el teléfono", () => {
    expect(resolveOrigin({ nationality: "de", phoneCountries: ["PE"] })).toEqual({
      country: "DE",
      region: "europa",
      certainty: "dicha",
    });
  });

  it("el teléfono es solo pista, y solo si apunta a una región", () => {
    expect(resolveOrigin({ phoneCountries: ["BR"] })?.certainty).toBe("probable");
    // +1: EEUU y Canadá, misma región → sirve.
    expect(resolveOrigin({ phoneCountries: ["US", "CA"] })?.region).toBe("norteamerica");
    expect(resolveOrigin({ phoneCountries: [] })).toBeNull();
    expect(resolveOrigin({ nationality: null })).toBeNull();
  });
});

describe("026 — bloque de calidez", () => {
  it("sin rubro, calidez por defecto ni origen: el prompt no cambia", () => {
    expect(renderWarmth({ warmth: "equilibrada", playbook: "general" })).toBeNull();
  });

  it("la cortesía siempre es el piso", () => {
    const out = renderWarmth({ warmth: "sobria", playbook: "turismo" })!;
    expect(out).toContain("cortesía es el piso");
    expect(out).toContain("cortés y profesional");
  });

  it("una marca cálida baja la efusividad con un viajero europeo", () => {
    const out = renderWarmth({ warmth: "calida", playbook: "turismo", origin: { nationality: "DE" } })!;
    expect(out).toContain("baja un poco la efusividad");
    expect(out).toContain("el cliente dijo de dónde es");
  });

  it("una marca sobria sube la calidez con un viajero costarricense", () => {
    const out = renderWarmth({ warmth: "sobria", playbook: "turismo", origin: { phoneCountries: ["CR"] } })!;
    expect(out).toContain("súbele un poco la calidez");
    expect(out).toContain("no se lo menciones");
  });

  it("los extremos no se pasan: una marca cálida con un viajero cálido se queda igual", () => {
    const out = renderWarmth({ warmth: "calida", playbook: "turismo", origin: { nationality: "CR" } })!;
    expect(out).toContain("mantén la calidez del negocio");
  });

  it("el oficio es referencia, no voz ni fuente de datos", () => {
    expect(TOURISM_PLAYBOOK).toContain("NO son la voz de este negocio");
    expect(TOURISM_PLAYBOOK).toContain("SOLO se dicen si están escritos");
  });
});

describe("026 — Jev no pega fichas largas", () => {
  it("una ficha corta va directa; el detalle completo de un tour lo redacta el modelo", async () => {
    const { fichaFitsDirect, DIRECT_FICHA_MAX_CHARS } = await import("@/server/ai/pipeline");
    expect(fichaFitsDirect("Atendemos de lunes a domingo, de 9:00 a.m. a 10:00 p.m.")).toBe(true);
    expect(fichaFitsDirect("x".repeat(DIRECT_FICHA_MAX_CHARS + 1))).toBe(false);
  });
});
