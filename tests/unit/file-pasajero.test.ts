import { describe, expect, it } from "vitest";
import {
  countriesFromPhone,
  countryFlag,
  countryFromText,
  countryName,
  normalizeCountryCode,
  searchCountries,
} from "@/lib/countries";
import {
  applyTravellerPatch,
  sanitizeAiTraveller,
  travellerDisplayName,
  travellerPatchSchema,
  tripFromDetails,
  tripStatusForStage,
  type TravellerState,
} from "@/lib/traveller";
import { AgentAction } from "@/server/ai/actions";
import { renderTravellerFile } from "@/server/ai/prompts";

const EMPTY: TravellerState = {
  treatment: null,
  firstName: null,
  lastName: null,
  nationality: null,
  nationalitySource: null,
  email: null,
  preferredLanguage: null,
  traveller: null,
  travellerManual: null,
};

describe("países", () => {
  it("nombre en español, bandera y código", () => {
    expect(countryName("BR")).toBe("Brasil");
    expect(countryName("PE")).toBe("Perú");
    expect(countryFlag("BR")).toBe("🇧🇷");
    expect(normalizeCountryCode(" br ")).toBe("BR");
    expect(normalizeCountryCode("ZZ")).toBeNull();
  });

  it("busca sin acentos y prioriza el inicio", () => {
    expect(searchCountries("peru")[0]?.code).toBe("PE");
    expect(searchCountries("bra")[0]?.code).toBe("BR");
    expect(searchCountries("us").some((c) => c.code === "US")).toBe(true);
  });

  it("el teléfono solo sugiere, con prefijos compartidos", () => {
    expect(countriesFromPhone("5511987654321")).toEqual(["BR"]);
    expect(countriesFromPhone("14155550123")).toEqual(["US", "CA"]);
    expect(countriesFromPhone("51960696316")).toEqual(["PE"]);
    expect(countriesFromPhone("591")).toEqual([]);
    expect(countriesFromPhone(null)).toEqual([]);
  });

  it("entiende lo que diría el modelo", () => {
    expect(countryFromText("Brasil")).toBe("BR");
    expect(countryFromText("Brazil")).toBe("BR");
    expect(countryFromText("brasileño")).toBe("BR");
    expect(countryFromText("Estados Unidos")).toBe("US");
    expect(countryFromText("gb")).toBe("GB");
    expect(countryFromText("Narnia")).toBeNull();
  });
});

describe("titular: precedencia asesor vs IA", () => {
  it("la IA llena lo vacío y marca la fuente `cliente`", () => {
    const { update, changed } = applyTravellerPatch(EMPTY, { nationality: "BR", firstName: "José" }, "ia");
    expect(update).toMatchObject({ nationality: "BR", nationalitySource: "cliente", firstName: "José" });
    expect(changed.sort()).toEqual(["firstName", "nationality"]);
    expect(update.travellerManual).toBeUndefined();
  });

  it("lo que escribió una persona manda: la IA no lo pisa", () => {
    const state: TravellerState = {
      ...EMPTY,
      nationality: "AR",
      nationalitySource: "manual",
      firstName: "Pepe",
      travellerManual: ["firstName", "nationality"],
    };
    const { update, changed } = applyTravellerPatch(state, { nationality: "BR", firstName: "José", email: "j@x.com" }, "ia");
    expect(update).toEqual({ email: "j@x.com" });
    expect(changed).toEqual(["email"]);
  });

  it("la IA nunca borra", () => {
    const state = { ...EMPTY, email: "a@b.com" };
    expect(applyTravellerPatch(state, { email: null }, "ia").update).toEqual({});
  });

  it("el asesor escribe, marca manual y puede borrar", () => {
    const set = applyTravellerPatch({ ...EMPTY, nationality: "BR", nationalitySource: "cliente" }, { nationality: "PT" }, "manual");
    expect(set.update).toMatchObject({ nationality: "PT", nationalitySource: "manual", travellerManual: ["nationality"] });

    const state: TravellerState = { ...EMPTY, nationality: "PT", nationalitySource: "manual", travellerManual: ["nationality"] };
    const cleared = applyTravellerPatch(state, { nationality: null }, "manual");
    expect(cleared.update).toMatchObject({ nationality: null, nationalitySource: null, travellerManual: null });
  });

  it("aceptar la sugerencia del teléfono queda como `telefono`", () => {
    const { update } = applyTravellerPatch(EMPTY, { nationality: "BR", nationalitySource: "telefono" }, "manual");
    expect(update.nationalitySource).toBe("telefono");
  });

  it("salud y preferencias viven en el jsonb y se fusionan", () => {
    const state: TravellerState = { ...EMPTY, traveller: { dieta: "vegana" } };
    const { update } = applyTravellerPatch(state, { alergias: "maní" }, "ia");
    expect(update.traveller).toEqual({ dieta: "vegana", alergias: "maní" });
  });

  it("el esquema valida país y email", () => {
    expect(travellerPatchSchema.safeParse({ nationality: "xx" }).success).toBe(false);
    expect(travellerPatchSchema.safeParse({ nationality: "br" }).data?.nationality).toBe("BR");
    expect(travellerPatchSchema.safeParse({ email: "no-es-email" }).success).toBe(false);
    expect(travellerPatchSchema.safeParse({ email: " A@B.com " }).data?.email).toBe("a@b.com");
  });

  it("nombre para mostrar", () => {
    expect(travellerDisplayName({ name: "Jose WA", treatment: "sr", firstName: "José", lastName: "Silva" })).toBe("Sr. José Silva");
    expect(travellerDisplayName({ name: "Jose WA" })).toBe("Jose WA");
  });
});

describe("IA: campo `traveller` en las acciones", () => {
  it("cualquier acción lo acepta y uno raro no la invalida", () => {
    const ok = AgentAction.safeParse({ action: "reply", text: "Hola", traveller: { nationality: "Brasil" } });
    expect(ok.success).toBe(true);
    const weird = AgentAction.safeParse({ action: "none", traveller: "no es objeto" });
    expect(weird.success).toBe(true);
  });

  it("sanea lo que propone el modelo", () => {
    expect(sanitizeAiTraveller({ nationality: "Brazil", treatment: "Sr.", email: "malo", dieta: "vegetariana" })).toEqual({
      nationality: "BR",
      treatment: "sr",
      dieta: "vegetariana",
    });
    expect(sanitizeAiTraveller({ nationality: "Narnia" })).toBeNull();
    expect(sanitizeAiTraveller(null)).toBeNull();
    expect(sanitizeAiTraveller(["BR"])).toBeNull();
  });

  it("el resumen del File para el prompt", () => {
    expect(
      renderTravellerFile({
        treatment: "sr",
        firstName: "José",
        lastName: null,
        nationalityName: "Brasil",
        email: null,
        extra: { dieta: "vegana" },
      })
    ).toBe("File del pasajero (ya registrado, no lo vuelvas a preguntar): trato: Sr. José · nacionalidad: Brasil · dieta: vegana.");
    expect(
      renderTravellerFile({ treatment: null, firstName: null, lastName: null, nationalityName: null, email: null, extra: {} })
    ).toBeNull();
  });
});

describe("viajes", () => {
  it("estado según la etapa", () => {
    expect(tripStatusForStage("won")).toBe("confirmado");
    expect(tripStatusForStage("operation")).toBe("confirmado");
    expect(tripStatusForStage("closed")).toBe("realizado");
    expect(tripStatusForStage("lost")).toBe("cancelado");
    expect(tripStatusForStage("open")).toBeNull();
  });

  it("título y pasajeros desde los datos libres", () => {
    expect(tripFromDetails({ Tour: "Camino Inca 4 días", Pasajeros: "4", Recojo: "Hotel" })).toEqual({
      title: "Camino Inca 4 días",
      pax: 4,
    });
    expect(tripFromDetails({ pax: 2 })).toEqual({ title: null, pax: 2 });
    expect(tripFromDetails({ Pasajeros: "dos" })).toEqual({ title: null, pax: null });
    expect(tripFromDetails(null)).toEqual({ title: null, pax: null });
  });
});
