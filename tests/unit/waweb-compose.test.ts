import { describe, expect, it } from "vitest";
import { renderMessage, timeGreeting, validateTemplate, variableKey } from "@/lib/waweb/compose";

const NOON = new Date("2026-12-22T17:00:00Z"); // 12:00 en Lima

function render(body: string, vars: Record<string, string> = {}, seed = "s1") {
  return renderMessage({ greetings: [], bodies: [body], vars, now: NOON, timezone: "America/Lima", seed }).text;
}
/** Todos los textos que salen con muchas semillas. */
function outcomes(body: string, vars: Record<string, string> = {}): string[] {
  return [...new Set(Array.from({ length: 300 }, (_, i) => render(body, vars, `r${i}`)))].sort();
}

describe("spintax", () => {
  it("elige una de las opciones, y salen todas", () => {
    expect(outcomes("{hola|buenas|qué tal}!")).toEqual(["buenas!", "hola!", "qué tal!"]);
  });

  it("admite grupos anidados, también pegados a la llave de afuera", () => {
    expect(outcomes("{a|b {c|d}}")).toEqual(["a", "b c", "b d"]);
    expect(outcomes("{{a|b}|c}")).toEqual(["a", "b", "c"]);
  });

  it("admite opciones vacías", () => {
    expect(outcomes("ya{|!}")).toEqual(["ya", "ya!"]);
  });

  it("respeta lo escapado", () => {
    expect(outcomes("\\{a|b\\} y {x\\|y|z}")).toEqual(["{a|b} y x|y", "{a|b} y z"]);
  });

  it("no lanza con llaves mal cerradas", () => {
    expect(() => render("{a|b")).not.toThrow();
    expect(render("a} b")).toBe("a} b");
  });
});

describe("variables", () => {
  it("reemplaza sin distinguir mayúsculas, tildes ni separadores", () => {
    expect(render("{{CIUDAD}} {{Dias de Viaje}}", { Ciudad: "Cusco", "días_de_viaje": "4" })).toBe("Cusco 4");
    expect(variableKey(" Días de Viaje ")).toBe("dias_de_viaje");
  });

  it("deduce el primer nombre", () => {
    expect(render("Hola {{primer_nombre}} ({{nombre}})", { nombre: "Ana María Ríos" })).toBe(
      "Hola Ana (Ana María Ríos)"
    );
  });

  it("una variable que falta no deja espacios sueltos", () => {
    expect(render("Hola {{nombre}}, qué tal")).toBe("Hola, qué tal");
    expect(render("¡Hola {{nombre}}!")).toBe("¡Hola!");
    expect(render("{{nombre}}, te escribo")).toBe("te escribo");
    expect(render("Tu viaje {{x}} sigue")).toBe("Tu viaje sigue");
    expect(render("Hola {{nombre}} {{x}}\nLínea dos")).toBe("Hola\nLínea dos");
  });

  it("no toca los espacios que escribió la persona", () => {
    expect(render("Hola :)  ok", { nombre: "Ana" })).toBe("Hola :)  ok");
  });

  it("el valor entra literal: sus llaves no son spintax ni variables", () => {
    expect(outcomes("{{nota}}", { nota: "{a|b} {{nombre}}", nombre: "Ana" })).toEqual(["{a|b} {{nombre}}"]);
  });

  it("funciona dentro de una opción", () => {
    expect(outcomes("{Hola {{nombre}}|Buenas}", { nombre: "Ana" })).toEqual(["Buenas", "Hola Ana"]);
  });
});

describe("saludo_hora", () => {
  it.each([
    ["04:59", "buenas noches"],
    ["05:00", "buenos días"],
    ["11:59", "buenos días"],
    ["12:00", "buenas tardes"],
    ["18:59", "buenas tardes"],
    ["19:00", "buenas noches"],
    ["00:00", "buenas noches"],
  ])("a las %s dice «%s»", (time, expected) => {
    expect(timeGreeting(new Date(`2026-12-22T${time}:00-05:00`), "America/Lima")).toBe(expected);
  });

  it("usa la zona horaria pedida", () => {
    expect(timeGreeting(NOON, "Asia/Tokyo")).toBe("buenas noches");
    expect(render("{{saludo_hora}}")).toBe("buenas tardes");
  });
});

describe("renderMessage", () => {
  const input = {
    greetings: ["Hola {{nombre}}", "{Buenas|Qué tal}\n{{nombre}}"],
    bodies: ["Uno {a|b|c}", "Dos {d|e|f}"],
    vars: { nombre: "Ana" },
    now: NOON,
    timezone: "America/Lima",
  };

  it("la misma semilla da siempre el mismo texto y otras lo varían", () => {
    expect(renderMessage({ ...input, seed: "wcr_1" })).toEqual(renderMessage({ ...input, seed: "wcr_1" }));
    const texts = new Set(Array.from({ length: 200 }, (_, i) => renderMessage({ ...input, seed: `wcr_${i}` }).text));
    expect(texts.size).toBe(18);
  });

  it("une saludo y cuerpo con un salto, y el saludo queda en una línea", () => {
    for (let i = 0; i < 50; i++) {
      const m = renderMessage({ ...input, seed: `${i}` });
      expect(m.greeting).not.toContain("\n");
      expect(m.text).toBe(`${m.greeting}\n${m.body}`);
    }
  });

  it("sin saludo, el texto es solo el cuerpo", () => {
    expect(renderMessage({ ...input, greetings: [], bodies: ["x"], seed: "a" })).toEqual({
      greeting: "",
      body: "x",
      text: "x",
    });
  });
});

describe("validateTemplate", () => {
  it("acepta lo correcto", () => {
    expect(validateTemplate("{Hola|Buenas} {{nombre}} \\{ok\\}")).toEqual([]);
    expect(validateTemplate("{{Días}} {{primer_nombre}}", ["dias"])).toEqual([]);
  });

  it("avisa de llaves sin pareja y variables vacías", () => {
    expect(validateTemplate("{a|b")).toHaveLength(1);
    expect(validateTemplate("{{nombre}")).toHaveLength(1);
    expect(validateTemplate("a}")).toHaveLength(1);
    expect(validateTemplate("{{ }}")).toHaveLength(1);
  });

  it("solo con columnas avisa de las variables desconocidas, también en opciones", () => {
    expect(validateTemplate("{{ciudad}}")).toEqual([]);
    expect(validateTemplate("{x|{{ciudad}}}", ["pais"])).toEqual(["Variable desconocida: {{ciudad}}"]);
  });

  it("avisa de una variable escrita con una sola llave", () => {
    expect(validateTemplate("Hola {nombre} 👋")).toEqual(["¿Quisiste decir {{nombre}}? Las variables van con doble llave"]);
    expect(validateTemplate("Desde {Ciudad}", ["ciudad"])).toEqual(["¿Quisiste decir {{Ciudad}}? Las variables van con doble llave"]);
    expect(validateTemplate("{nombre|amigo}")).toEqual([]);
    expect(validateTemplate("{hola}")).toEqual([]);
  });
});
