import { describe, expect, it } from "vitest";
import {
  bubblePauseSec,
  MAX_BUBBLES,
  shouldSendNextBubble,
  splitBubbles,
  splitSentences,
} from "@/server/ai/bubbles";

/**
 * 022 — Ritmo humano. Lo que se fija: una respuesta corta sale entera, una
 * larga sale en 2 o 3 mensajes sin perder ni una letra, y nada se corta en
 * mitad de un monto, un enlace, una abreviatura o una lista.
 */

const joined = (parts: string[]) => parts.join(" ").replace(/\s+/g, " ").trim();
const flat = (text: string) => text.replace(/\s+/g, " ").trim();

describe("splitBubbles", () => {
  it("una respuesta corta sale entera", () => {
    const t = "Claro, el tour sale a las 4 a. m. y vuelve a las 6 p. m. ¿Para cuántas personas sería?";
    expect(splitBubbles(t)).toEqual([t]);
  });

  it("párrafos separados salen como mensajes separados", () => {
    const a = "El Camino Inca clásico dura 4 días y 3 noches, con campamentos en Wayllabamba, Pacaymayo y Wiñay Wayna.";
    const b = "Incluye guía bilingüe, porteadores, carpas, todas las comidas en ruta y la entrada a Machu Picchu.";
    const c = "¿Para qué fecha lo estás pensando? Así reviso los permisos disponibles.";
    const parts = splitBubbles(`${a}\n\n${b}\n\n${c}`);
    expect(parts).toEqual([a, b, c]);
  });

  it("nunca pasa de 3 mensajes y no pierde texto", () => {
    const paragraphs = Array.from({ length: 6 }, (_, i) => `Párrafo ${i + 1}: ${"detalle del recorrido ".repeat(5).trim()}.`);
    const text = paragraphs.join("\n\n");
    const parts = splitBubbles(text);
    expect(parts.length).toBeLessThanOrEqual(MAX_BUBBLES);
    expect(joined(parts)).toBe(flat(text));
  });

  it("un párrafo largo se parte por frases, no en mitad de una", () => {
    const text =
      "Salimos entre las 4 y las 5 de la madrugada para llegar antes que los grupos grandes. El recorrido toma todo el día y volvemos a Cusco entre las 5 y las 6 de la tarde. Incluye desayuno en el camino, guía y transporte ida y vuelta. Si prefieres no caminar, hay caballos para alquilar en el lugar.";
    const parts = splitBubbles(text);
    expect(parts.length).toBe(2);
    for (const p of parts) expect(/[.!?…]$/.test(p)).toBe(true);
    expect(joined(parts)).toBe(text);
  });

  it("un mensaje demasiado corto se pega al vecino", () => {
    const text = `¡Claro!\n\n${"El tour incluye transporte, guía y entradas. ".repeat(4).trim()}\n\n${"Se paga un adelanto y el saldo en Cusco. ".repeat(3).trim()}`;
    const parts = splitBubbles(text);
    expect(parts.length).toBe(2);
    expect(parts[0]?.startsWith("¡Claro!")).toBe(true);
  });

  it("una lista no se parte", () => {
    const text = `Horarios de salida de esta semana para el tour:\n- Lunes 4:00 a. m. desde tu hotel en el centro\n- Miércoles 4:30 a. m. desde tu hotel en el centro\n- Viernes 4:00 a. m. desde tu hotel en el centro\n- Domingo 5:00 a. m. desde tu hotel en el centro`;
    expect(splitBubbles(text)).toEqual([text]);
  });

  it("montos, decimales, enlaces y abreviaturas no cortan la frase", () => {
    const text =
      "El adelanto es de USD 120.50 por persona y se paga antes del viaje, sin excepción alguna para grupos. Nuestra oficina está en Av. Zaguán del Cielo Q-21 y atendemos todos los días hasta las 10 p. m. Puedes ver el itinerario completo en https://andeantreksmachupicchu.com/tour/camino-inca.html cuando quieras revisarlo con calma.";
    const parts = splitBubbles(text);
    expect(joined(parts)).toBe(text);
    const all = parts.join("\n");
    expect(parts.some((p) => p.includes("USD 120.50 por persona"))).toBe(true);
    expect(parts.some((p) => p.includes("Av. Zaguán del Cielo Q-21"))).toBe(true);
    expect(parts.some((p) => p.includes("https://andeantreksmachupicchu.com/tour/camino-inca.html"))).toBe(true);
    expect(all).not.toMatch(/\bAv\.\n/);
  });

  it("también parte inglés y portugués", () => {
    const en =
      "We leave between 4 and 5 in the morning to get there before the crowds. It is a full-day trip and we are back in Cusco around 6 pm. Breakfast, guide and round-trip transport are included. If you would rather not hike, there are horses for rent on site.";
    const pt =
      "Saímos entre 4h e 5h da madrugada para chegar antes das multidões. É um passeio de dia inteiro e voltamos a Cusco por volta das 18h. Inclui café da manhã, guia e transporte de ida e volta. Se preferir não caminhar, há cavalos para alugar no local.";
    expect(splitBubbles(en).length).toBe(2);
    expect(splitBubbles(pt).length).toBe(2);
    expect(joined(splitBubbles(en))).toBe(en);
  });
});

describe("splitSentences", () => {
  it("no corta en una numeración ni tras una abreviatura", () => {
    expect(splitSentences("Pasos 1. 2. y 3 del registro.")).toHaveLength(1);
    expect(splitSentences("Volvemos a las 6. Incluye desayuno.")).toHaveLength(2);
    expect(splitSentences("Estamos en Av. El Sol 123. Te esperamos.")).toEqual(["Estamos en Av. El Sol 123.", "Te esperamos."]);
  });
});

describe("bubblePauseSec", () => {
  it("queda entre 2 y 7 segundos, y crece con el largo", () => {
    expect(bubblePauseSec("Ok", () => 0)).toBe(2);
    expect(bubblePauseSec("x".repeat(2000), () => 1)).toBe(7);
    expect(bubblePauseSec("x".repeat(160), () => 0.5)).toBeGreaterThan(bubblePauseSec("x".repeat(60), () => 0.5));
  });
});

describe("shouldSendNextBubble", () => {
  it("envía si nada cambió", () => {
    expect(shouldSendNextBubble({ hasNewerInbound: false, aiEnabled: true, handedOff: false })).toBe("send");
  });
  it("el cliente escribió en medio: lo que falta no sale", () => {
    expect(shouldSendNextBubble({ hasNewerInbound: true, aiEnabled: true, handedOff: false })).toBe("interrupted");
  });
  it("un humano tomó la conversación: el agente calla", () => {
    expect(shouldSendNextBubble({ hasNewerInbound: false, aiEnabled: false, handedOff: false })).toBe("paused");
    expect(shouldSendNextBubble({ hasNewerInbound: true, aiEnabled: true, handedOff: true })).toBe("paused");
  });
});
