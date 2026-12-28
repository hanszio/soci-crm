import { describe, expect, it } from "vitest";
import { splitChatBubbles } from "@/server/ai/bubbles";
import { checkOutbound, promisesFollowUp } from "@/server/ai/output-guard";
import { personaFollowUp } from "@/server/ai/turn-guard";
import { renderHumanPersona } from "@/server/ai/prompts";
import { renderTranscript } from "@/server/ai/handoff-summary";

describe("030 — respuestas por partes en WhatsApp Web", () => {
  it("parte una respuesta corta de dos ideas en dos mensajes", () => {
    expect(
      splitChatBubbles("Para reservar necesitas completar un formulario que te envío, y hacer un adelanto. Te paso todos los datos en un momento.")
    ).toEqual([
      "Para reservar necesitas completar un formulario que te envío, y hacer un adelanto.",
      "Te paso todos los datos en un momento.",
    ]);
  });

  it("deja entera una respuesta muy corta", () => {
    expect(splitChatBubbles("¡Perfecto! ¿Para qué fecha?")).toEqual(["¡Perfecto! ¿Para qué fecha?"]);
  });

  it("pega una pieza mínima a su vecina", () => {
    const parts = splitChatBubbles("Claro. Aceptamos Yape, Plin, transferencia bancaria y efectivo en soles.");
    expect(parts).toEqual(["Claro. Aceptamos Yape, Plin, transferencia bancaria y efectivo en soles."]);
  });

  it("no pasa de cuatro mensajes y no pierde texto", () => {
    const text =
      "Perfecto, llegan el 13 y salen el 14. Sí, aceptamos Yape, Plin, transferencia bancaria y efectivo. Con tarjeta hay un recargo por comisión.\n\nPara la cotización exacta te preparo todo por aquí. ¿Me das tu correo o seguimos por WhatsApp?";
    const parts = splitChatBubbles(text);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.length).toBeLessThanOrEqual(4);
    expect(parts.join(" ").replace(/\s+/g, " ")).toBe(text.replace(/\s+/g, " "));
  });

  it("no parte una lista", () => {
    const text = "Los turnos son:\n- Mañana: 7:00 a.m.\n- Tarde: 1:00 p.m.";
    expect(splitChatBubbles(text)).toEqual([text]);
  });
});

describe("030 — modo persona: lo pendiente es traspaso", () => {
  it.each([
    "Perfecto, te preparo la cotización y te la paso por aquí.",
    "Déjame revisar la disponibilidad para el 14.",
    "Para reservar necesitas un formulario. Te paso todos los datos en un momento.",
    "El precio te lo confirma un asesor por aquí.",
    "Un asesor te envía todo por aquí.",
    "Voy a cotizarte el tour con tren.",
  ])("detecta «%s»", (text) => {
    expect(promisesFollowUp(text)).toBe(true);
  });

  it.each([
    "Sí, aceptamos Yape, Plin y transferencia.",
    "¿Te preparo la cotización?",
    "El tour incluye transporte, guía y almuerzo.",
    "No te envío nada todavía: primero dime la fecha.",
  ])("no confunde «%s»", (text) => {
    expect(promisesFollowUp(text)).toBe(false);
  });

  it("convierte la respuesta en traspaso con la misma frase", () => {
    const action = personaFollowUp({ action: "reply", text: "Te preparo la cotización y te la paso por aquí." });
    expect(action).toMatchObject({ action: "handoff", farewell: "Te preparo la cotización y te la paso por aquí." });
  });

  it("deja igual lo que no promete nada", () => {
    const action = { action: "reply" as const, text: "¿Para qué fecha sería?" };
    expect(personaFollowUp(action)).toBe(action);
  });

  it("con traspaso real, la promesa en primera persona tiene respaldo", () => {
    const ctx = {
      knowledge: "",
      customerTexts: [],
      executed: { booked: false, cancelled: false, handoff: true },
      capabilities: { reminders: false },
      allowedDomains: [],
      meetingHosts: [],
      maxChars: 900,
    };
    const text = "Perfecto, te escribo en un rato con la cotización.";
    expect(checkOutbound(text, ctx).ok).toBe(false);
    expect(checkOutbound(text, { ...ctx, humanPersona: true }).ok).toBe(true);
  });

  it("fuera del modo persona «te lo confirma un asesor» sigue permitido", () => {
    const ctx = {
      knowledge: "",
      customerTexts: [],
      executed: { booked: false, cancelled: false, handoff: false },
      capabilities: { reminders: false },
      allowedDomains: [],
      meetingHosts: [],
      maxChars: 900,
    };
    expect(checkOutbound("El precio te lo confirma un asesor; ¿para qué fecha sería?", ctx).ok).toBe(true);
  });
});

describe("030 — prompt y reporte", () => {
  it("la persona habla en primera persona y sin «un asesor»", () => {
    const block = renderHumanPersona("Herminia");
    expect(block).toContain("eres Herminia");
    expect(block).toContain("primera persona");
    expect(block).toContain("Nunca hables de «un asesor»");
  });

  it("la transcripción del reporte nombra a la persona y salta vacíos", () => {
    expect(
      renderTranscript(
        [
          { direction: "in", text: "hola  buenas" },
          { direction: "out", text: null },
          { direction: "out", text: "¡Hola! ¿En qué te ayudo?" },
        ],
        "Herminia"
      )
    ).toBe("Cliente: hola buenas\nHerminia: ¡Hola! ¿En qué te ayudo?");
  });
});

describe("030 — frase de la persona", () => {
  it("revisar_persona existe en todo trato e idioma, sin «equipo» ni «asesor»", async () => {
    const { defaultVariants } = await import("@/server/replies/keys");
    for (const [formality, language] of [["usted", "es"], ["tu", "es"], ["tu", "en"], ["tu", "pt"]] as const) {
      const phrases = defaultVariants(formality, language).revisar_persona;
      expect(phrases.length).toBeGreaterThan(0);
      for (const p of phrases) expect(p).not.toMatch(/equipo|asesor|team|advisor|equipe|consultor/i);
    }
  });
});

describe("030 — pregunta sincera por bot", () => {
  it("la persona no miente: ante «¿eres un bot?» pasa a la persona", async () => {
    const { renderHumanPersona } = await import("@/server/ai/prompts");
    const text = renderHumanPersona("Herminia");
    expect(text).toMatch(/NO afirmes ser humana/);
    expect(text).toMatch(/handoff/);
  });
});
