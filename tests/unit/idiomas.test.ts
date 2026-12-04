import { describe, expect, it } from "vitest";
import { normalizeLanguages, type Lang } from "@/lib/languages";
import { detectLanguage, resolveLanguage } from "@/server/ai/language";
import { matchesHandoffIntent } from "@/server/ai/handoff";
import { ensureGreeting, pickGreetingFor } from "@/server/ai/policy";
import { asksOptOut } from "@/server/guard/intents";
import { makeSay } from "@/server/replies/bank";
import { defaultVariants, REPLY_KEYS } from "@/server/replies/keys";

/** 021 — El agente atiende en el idioma del cliente. */

const TRES: Lang[] = ["es", "en", "pt"];

describe("normalizeLanguages", () => {
  it("vacío, nulo o basura ⇒ solo español", () => {
    expect(normalizeLanguages(undefined)).toEqual(["es"]);
    expect(normalizeLanguages([])).toEqual(["es"]);
    expect(normalizeLanguages(["fr", 3])).toEqual(["es"]);
  });
  it("conserva el orden y quita repetidos", () => {
    expect(normalizeLanguages(["en", "es", "en"])).toEqual(["en", "es"]);
  });
});

describe("detectLanguage", () => {
  const casos: [string, Lang][] = [
    ["Hola, quiero información del Camino Inca para 2 personas", "es"],
    ["cuanto cuesta el tour a machu picchu?", "es"],
    ["¿Tienen salidas en agosto?", "es"],
    ["Hi, I'd like information about the Inca Trail for 2 people", "en"],
    ["how much is the rainbow mountain tour?", "en"],
    ["Hello! Do you have availability in August?", "en"],
    ["I want to book", "en"],
    ["Olá, gostaria de informações sobre a Trilha Inca para 2 pessoas", "pt"],
    ["quanto custa o passeio para machu picchu?", "pt"],
    ["Oi, vocês têm saídas em agosto?", "pt"],
    ["Bom dia, quero reservar", "pt"],
  ];
  for (const [texto, lang] of casos) {
    it(`«${texto}» → ${lang}`, () => expect(detectLanguage(texto, TRES)).toBe(lang));
  }

  it("lo ambiguo no decide", () => {
    for (const t of ["ok", "👍", "2", "Machu Picchu", ""]) {
      expect(detectLanguage(t, TRES)).toBeNull();
    }
  });

  it("con un solo idioma no hay nada que detectar", () => {
    expect(detectLanguage("Hello, how much is it?", ["es"])).toBe("es");
  });

  it("no elige un idioma que el negocio no atiende", () => {
    expect(detectLanguage("Olá, quanto custa o passeio?", ["es", "en"])).not.toBe("pt");
  });
});

describe("resolveLanguage", () => {
  it("el idioma es pegajoso: un «ok» no lo cambia", () => {
    expect(resolveLanguage({ text: "ok", stored: "en", allowed: TRES })).toBe("en");
  });
  it("un mensaje claro en otro idioma sí lo cambia", () => {
    expect(resolveLanguage({ text: "mejor hablemos en español, cuanto cuesta el tour?", stored: "en", allowed: TRES })).toBe("es");
  });
  it("sin nada que decida, el principal", () => {
    expect(resolveLanguage({ text: "ok", stored: null, allowed: ["pt", "es"] })).toBe("pt");
  });
  it("un idioma guardado que el negocio ya no atiende se ignora", () => {
    expect(resolveLanguage({ text: "ok", stored: "pt", allowed: ["es", "en"] })).toBe("es");
  });
});

describe("frases fijas por idioma", () => {
  it("inglés y portugués traen todas las claves", () => {
    for (const lang of ["en", "pt"] as const) {
      const v = defaultVariants("tu", lang);
      for (const k of REPLY_KEYS) expect(v[k].length, `${lang}.${k}`).toBeGreaterThan(0);
    }
  });
  it("español sigue dependiendo del trato", () => {
    expect(defaultVariants("tu")).not.toBe(defaultVariants("usted"));
    expect(defaultVariants("tu", "es")).toBe(defaultVariants("tu"));
  });
  it("makeSay habla en el idioma pedido y llena las ranuras", () => {
    const say = makeSay({}, "tu", [], { negocio: "Andean Treks" }, () => 0, "en");
    expect(say("pasar_a_asesor")).toMatch(/advisor/i);
    expect(say("fuera_de_tema")).toContain("Andean Treks");
    const dizer = makeSay({}, "tu", [], {}, () => 0, "pt");
    expect(dizer("pasar_a_asesor")).toMatch(/consultor/i);
  });
});

describe("saludo por idioma", () => {
  const base = { raw: "¡Hola! Soy Killa, de Andean Treks", primary: "es" as Lang, agent: "Killa", business: "Andean Treks" };
  it("en el idioma principal usa el saludo del negocio", () => {
    expect(pickGreetingFor({ ...base, language: "es" }, () => 0)).toBe("¡Hola! Soy Killa, de Andean Treks");
  });
  it("en otro idioma usa el de fábrica con el nombre del agente y del negocio", () => {
    const en = pickGreetingFor({ ...base, language: "en" }, () => 0)!;
    expect(en).toContain("Killa");
    expect(en).toContain("Andean Treks");
    expect(en).toMatch(/^Hi/);
    expect(pickGreetingFor({ ...base, language: "pt" }, () => 0)).toMatch(/^Olá/);
  });
  it("sin saludo configurado no saluda en ningún idioma", () => {
    expect(pickGreetingFor({ ...base, raw: "", language: "en" })).toBeNull();
  });
  it("no saluda dos veces si el modelo ya puso su «Hello»", () => {
    const g = "Hi! I'm Killa from Andean Treks";
    expect(ensureGreeting("Hello! The trek takes 4 days.", g)).toBe(`${g}\nThe trek takes 4 days.`);
    expect(ensureGreeting("Olá! A trilha dura 4 dias.", "Olá! Sou Killa, da Andean Treks")).toBe(
      "Olá! Sou Killa, da Andean Treks\nA trilha dura 4 dias."
    );
  });
});

describe("pedir una persona, en inglés y portugués", () => {
  it("matchea con verbo de contacto + persona", () => {
    for (const t of ["Can I talk to a human?", "I want to speak with an agent please", "is there a real person?", "Quero falar com um atendente", "posso conversar com alguém?"]) {
      expect(matchesHandoffIntent(t), t).toBe(true);
    }
  });
  it("no matchea al contar viajeros", () => {
    for (const t of ["we are 4 people", "two persons, one child", "somos 4 pessoas", "is the guide a local person?"]) {
      expect(matchesHandoffIntent(t), t).toBe(false);
    }
  });
});

describe("baja en inglés y portugués", () => {
  it("la reconoce", () => {
    for (const t of ["stop messaging me", "Please don't message me again", "unsubscribe", "remove me from your list", "não me mandem mais mensagens", "pare de me escrever", "não quero mais receber mensagens"]) {
      expect(asksOptOut(t), t).toBe(true);
    }
  });
  it("no confunde una consulta de viaje con una baja", () => {
    for (const t of ["where does the bus stop?", "can I stop at the market?", "do not include the train", "não quero o trem, só o ônibus", "send me the itinerary", "we stop for lunch?"]) {
      expect(asksOptOut(t), t).toBe(false);
    }
  });
});
