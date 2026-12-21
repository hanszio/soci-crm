import { describe, expect, it } from "vitest";
import {
  durationOf,
  isPlainRequest,
  matchByDuration,
  prioritize,
  renderDurationMatch,
  requestedDuration,
} from "@/server/catalog/match";

const AD_PT = "Olá! Gostaria de saber mais sobre o pacote de 7 dias e 6 noites no Peru. 🇵🇪";

const TITLES = [
  "Paquete Cusco 7D-6N — Español",
  "Cusco Package 7D-6N — English",
  "Pacote Cusco 7D-6N — Português",
  "Pacote Cusco 4D-3N (City Tour, Vale VIP e Machu Picchu) — Português",
  "Inca Jungle 4D-3N — Português",
  "Trilha Inca 4D-3N — Português",
  "Pacote Arequipa, Puno e Cusco 8D-7N — Português",
  "Pacote Peru (Arequipa - Cusco - Puno) - 9D-8N — Português",
  "Pacote Peru (Lima - Ica - Cusco) - 9D-8N — Português",
  "Rota Mística 4 em 1 - Full Day — Português",
];
const items = TITLES.map((title, i) => ({ id: `cat_${i}`, title }));
const exact = (text: string, lang: "es" | "en" | "pt" = "pt") =>
  matchByDuration(items, text, lang, "es")?.exact.map((i) => i.title);

describe("requestedDuration", () => {
  it.each([
    [AD_PT, 7, 6],
    ["Hola, quiero info del paquete de 7 días y 6 noches", 7, 6],
    ["Hi! I'd like to know more about the 7 days and 6 nights package", 7, 6],
    ["info del 7D/6N", 7, 6],
    ["7 días / 6 noches", 7, 6],
    ["o pacote de sete dias", 7, null],
    ["tienen un tour de 4 días?", 4, null],
    ["the 7-day package", 7, null],
  ])("«%s»", (text, days, nights) => {
    expect(requestedDuration(text)).toEqual({ days, nights });
  });

  it.each([
    "viajo en 7 días, tienen tours?",
    "hace 7 días pedí un paquete",
    "um pacote daqui a 7 dias",
    "un paquete de 4 a 7 días",
    "paquete de 4 días o de 7 días",
    "estaré 7 días en Cusco",
    "tour de 1 día",
    "hola",
  ])("no es un pedido: «%s»", (text) => {
    expect(requestedDuration(text)).toBeNull();
  });
});

describe("durationOf", () => {
  it("lee el título, y un full day no tiene duración", () => {
    expect(durationOf("Pacote Peru - 19D-18N — Português")).toEqual({ days: 19, nights: 18 });
    expect(durationOf("Rota Mística 4 em 1 - Full Day — Português")).toBeNull();
  });
});

describe("matchByDuration", () => {
  it("el texto del anuncio encuentra un solo archivo, en el idioma del cliente", () => {
    expect(exact(AD_PT)).toEqual(["Pacote Cusco 7D-6N — Português"]);
    expect(exact("paquete de 7 días y 6 noches", "es")).toEqual(["Paquete Cusco 7D-6N — Español"]);
    expect(exact("the 7 days and 6 nights package", "en")).toEqual(["Cusco Package 7D-6N — English"]);
  });

  it("sin archivo en su idioma, va el del idioma principal", () => {
    const es = [items[0]!];
    expect(matchByDuration(es, AD_PT, "pt", "es")?.exact).toEqual(es);
  });

  it("entre varios de igual duración desempata con lo que escribió", () => {
    expect(exact("pacote de 4 dias")).toEqual(["Pacote Cusco 4D-3N (City Tour, Vale VIP e Machu Picchu) — Português"]);
    expect(exact("a trilha inca de 4 dias")).toEqual(["Trilha Inca 4D-3N — Português"]);
    expect(exact("pacote de 9 dias")).toHaveLength(2);
    expect(exact("pacote de 9 dias com Lima e Ica")).toEqual(["Pacote Peru (Lima - Ica - Cusco) - 9D-8N — Português"]);
  });

  it("sin esa duración no hay exacto: van los más cercanos", () => {
    const m = matchByDuration(items.slice(3), AD_PT, "pt", "es")!;
    expect(m.exact).toEqual([]);
    expect(m.nearest.map((i) => i.title)).toEqual(["Pacote Arequipa, Puno e Cusco 8D-7N — Português"]);
    const hint = renderDurationMatch(m, new Set())!;
    expect(hint).toContain("NO hay un archivo con esa duración");
    expect(hint).toContain("8D-7N");
  });

  it("un catálogo sin duraciones no opina", () => {
    expect(matchByDuration([{ id: "a", title: "Lista de precios" }], AD_PT, "pt", "es")).toBeNull();
  });
});

describe("isPlainRequest", () => {
  it("el anuncio sale directo; con otra pregunta contesta el modelo", () => {
    expect(isPlainRequest(AD_PT)).toBe(true);
    expect(isPlainRequest("Quero o pacote de 7 dias, quanto custa para 2 pessoas")).toBe(false);
    expect(isPlainRequest("paquete de 7 días, ¿incluye vuelos?")).toBe(false);
    expect(isPlainRequest("paquete de 7 días para marzo")).toBe(false);
  });
});

describe("prompt", () => {
  it("pide enviar el exacto una sola vez y lo pone primero", () => {
    const m = matchByDuration(items, AD_PT, "pt", "es");
    expect(renderDurationMatch(m, new Set())).toContain('id="cat_2"');
    expect(renderDurationMatch(m, new Set(["cat_2"]))).toContain("ya se lo enviaste");
    expect(prioritize(items, m)[0]!.id).toBe("cat_2");
    expect(prioritize(items, m)).toHaveLength(items.length);
    expect(prioritize(items, null)).toBe(items);
  });
});
