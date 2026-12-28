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
