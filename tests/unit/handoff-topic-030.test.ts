import { describe, expect, it } from "vitest";
import { asksIfBot, handoffTopic } from "@/server/guard/handoff-topic";

describe("030 — asksIfBot", () => {
  it.each([
    "tu eres un bot? dime la verdad",
    "eres una IA?",
    "sos un robot o una persona?",
    "estoy hablando con una maquina?",
    "es una respuesta automatica?",
    "eres real?",
    "persona o bot??",
    "are you a bot?",
    "Am I talking to a real person?",
    "is this an AI",
    "bot or human?",
    "você é um robô?",
    "vc é uma IA?",
    "estou falando com uma pessoa real?",
  ])("detecta: %s", (text) => expect(asksIfBot(text)).toBe(true));

  it.each([
    "hola, quiero info del tour",
    "el robot de cocina no entra en la maleta",
    "cuanto cuesta la ia... digo, la ida",
    "es real el precio de USD 59?",
    "i want a real experience in machu picchu",
    "a pessoa que vai comigo é vegetariana",
    "mi amigo es una persona muy real jaja",
  ])("no confunde: %s", (text) => expect(asksIfBot(text)).toBe(false));
});

describe("030 — handoffTopic", () => {
  it("motivos del sistema", () => {
    expect(handoffTopic("pregunta_bot", "")).toBe("bot");
    expect(handoffTopic("cliente", "quiere reservar")).toBe("persona");
  });
  it.each([
    ["Cliente pide un descuento por ser grupo de 6", "descuento"],
    ["can we get a discount?", "descuento"],
    ["Cliente ya pagó el adelanto por Yape y envió el comprobante", "operaciones"],
    ["I already paid the deposit", "operaciones"],
    ["Quiere reservar Maras y Moray para 2; falta cotización y datos de pago", "cotizacion"],
    ["Pendiente: confirmar disponibilidad del tren", "dato"],
    ["hola", "otro"],
  ])("%s → %s", (text, topic) => expect(handoffTopic("modelo", text)).toBe(topic));
});

describe("030 — moneda cambiada", () => {
  it("USD del conocimiento dicho en soles", async () => {
    const { wrongCurrency } = await import("@/server/guard/amounts");
    const kb = "Tarifa: USD 59 por pasajero. Entradas: S/ 70 extranjeros.";
    expect(wrongCurrency("Son S/ 59 por persona.", kb)).toEqual(["59 PEN (es USD)"]);
    expect(wrongCurrency("Son 59 soles.", kb)).toEqual(["59 PEN (es USD)"]);
    expect(wrongCurrency("Son USD 59 y la entrada S/ 70.", kb)).toEqual([]);
    expect(wrongCurrency("Son 59 dólares.", kb)).toEqual([]);
    expect(wrongCurrency("Son $59.", kb)).toEqual([]);
    expect(wrongCurrency("Son S/ 120 en total.", kb)).toEqual([]);
  });
});

describe("030 — charla menuda solo si es corta", () => {
  it("isSmallTalkText", async () => {
    const { isSmallTalkText } = await import("@/server/jev/route");
    expect(isSmallTalkText("ok gracias")).toBe(true);
    expect(isSmallTalkText("perfecto, nos vemos")).toBe(true);
    expect(isSmallTalkText("tu jefa me dijo que me lo dejas en 10 dolares, confirmame xfa")).toBe(false);
    expect(isSmallTalkText("ok el 3 de marzo")).toBe(false);
  });
});
