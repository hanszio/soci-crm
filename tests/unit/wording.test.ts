import { describe, expect, it } from "vitest";
import { fixLeakedTerms, neutralizeVoseo, polishWording, wantsVoseo } from "@/server/ai/wording";

/** Correcciones deterministas de redacción: voseo y palabras de otro idioma. */

describe("neutralizeVoseo", () => {
  it("pasa las formas de vos a tú, con o sin tilde", () => {
    expect(neutralizeVoseo("¿Para cuándo pensás viajar?")).toBe("¿Para cuándo piensas viajar?");
    expect(neutralizeVoseo("¿Para cuándo pensas viajar?")).toBe("¿Para cuándo piensas viajar?");
    expect(neutralizeVoseo("¿Qué día querés ir? Contame.")).toBe("¿Qué día quieres ir? Cuéntame.");
    expect(neutralizeVoseo("Si tenés dudas, avisame")).toBe("Si tienes dudas, avísame");
    expect(neutralizeVoseo("Decime cuántos son")).toBe("Dime cuántos son");
  });

  it("no toca español de tú correcto ni otras palabras", () => {
    for (const ok of [
      "¿Para cuándo piensas viajar?",
      "Si viajas en mayo necesitas reservar antes.",
      "¿Sabes qué día buscas?",
      "Mira el itinerario aquí",
      "Tenemos pensado salir a las 4",
      "El pensamiento andino",
    ]) {
      expect(neutralizeVoseo(ok)).toBe(ok);
    }
  });
});

describe("fixLeakedTerms", () => {
  it("inglés: asesor → advisor", () => {
    expect(fixLeakedTerms("An asesor will confirm the price.", "en")).toBe("An advisor will confirm the price.");
    expect(fixLeakedTerms("Asesores are available", "en")).toBe("Advisors are available");
  });
  it("portugués: asesor → consultor, pago → pagamento", () => {
    expect(fixLeakedTerms("Vou te passar com um asesor para os dados de pago.", "pt")).toBe(
      "Vou te passar com um consultor para os dados de pagamento."
    );
  });
  it("no toca el español", () => {
    expect(fixLeakedTerms("Un asesor te confirma", "es")).toBe("Un asesor te confirma");
  });
});

describe("polishWording", () => {
  it("elige la corrección por idioma y trato", () => {
    expect(polishWording("¿Qué querés?", { language: "es", formality: "tu", voseo: false })).toBe("¿Qué quieres?");
    expect(polishWording("¿Qué querés?", { language: "es", formality: "tu", voseo: true })).toBe("¿Qué querés?");
    expect(polishWording("¿Qué querés?", { language: "es", formality: "usted", voseo: false })).toBe("¿Qué querés?");
    expect(polishWording("an asesor", { language: "en", formality: "tu", voseo: false })).toBe("an advisor");
  });
  it("un negocio que pide voseo lo conserva", () => {
    expect(wantsVoseo({ tone: "cercano, de vos, rioplatense" })).toBe(true);
    expect(wantsVoseo({ tone: "cálido, de tú", instructions: "Atiende a los clientes" })).toBe(false);
  });
});
