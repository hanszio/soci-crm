import { afterEach, describe, expect, it } from "vitest";
import { assistantCanReach, decideRelation } from "@/lib/relations";
import { assistantEnabled } from "@/server/assistant/flag";
import { phoneHint, sendPolicy } from "@/server/assistant/service";
import { buildWriterPrompt, cleanDraft } from "@/server/assistant/writer";

describe("029 — asistente personal", () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
  });

  it("solo se enciende con WA_WEB_EXT y ASISTENTE_MCP", () => {
    process.env.WA_WEB_EXT = "";
    process.env.ASISTENTE_MCP = "on";
    expect(assistantEnabled()).toBe(false);
    process.env.WA_WEB_EXT = "on";
    expect(assistantEnabled()).toBe(true);
    process.env.ASISTENTE_MCP = "";
    expect(assistantEnabled()).toBe(false);
  });

  it("familia y bloqueados no existen para el asistente; el resto confirma salvo envío directo", () => {
    expect(sendPolicy({ relation: "familia", assistantDirect: true })).toBe("oculto");
    expect(sendPolicy({ relation: "bloqueado", assistantDirect: false })).toBe("oculto");
    expect(sendPolicy({ relation: "cliente_amigo", assistantDirect: false })).toBe("confirmar");
    expect(sendPolicy({ relation: null, assistantDirect: false })).toBe("confirmar");
    expect(sendPolicy({ relation: "amigo", assistantDirect: true })).toBe("directo");
    expect(assistantCanReach("familia")).toBe(false);
    expect(assistantCanReach(null)).toBe(true);
  });

  it("el agente de Soci no le contesta a la familia", () => {
    expect(decideRelation("familia", "hola hijo")).toEqual({ kind: "silent" });
  });

  it("del teléfono solo salen los últimos cuatro dígitos", () => {
    expect(phoneHint("+51 984 123 456")).toBe("…3456");
    expect(phoneHint(null)).toBeNull();
    expect(phoneHint("12")).toBeNull();
  });

  it("limpia lo que el modelo agrega alrededor del mensaje", () => {
    expect(cleanDraft('Mensaje: "Herminia, yapéame porfa"')).toBe("Herminia, yapéame porfa");
    expect(cleanDraft("«ya, gracias»")).toBe("ya, gracias");
    expect(cleanDraft("```json\n{}\n```")).toBeNull();
    expect(cleanDraft("   ")).toBeNull();
    expect(cleanDraft('{"action":"reply","text":"ya, gracias"}')).toBe("ya, gracias");
    expect(cleanDraft('{"action":"handoff"}')).toBeNull();
    expect(cleanDraft("x".repeat(2001))).toBeNull();
  });

  it("el prompt lleva instrucción, estilo, trato y chat", () => {
    const prompt = buildWriterPrompt({
      instruction: "dile que me yapee",
      contactName: "Herminia",
      relationTone: "De tú.",
      clientFile: null,
      samples: ["weno, un feibor"],
      chat: [
        { de: "contacto", texto: "Mañana no vengo" },
        { de: "yo", texto: "Cuídamelo" },
      ],
    });
    expect(prompt).toContain("INSTRUCCIÓN: dile que me yapee");
    expect(prompt).toContain("- weno, un feibor");
    expect(prompt).toContain("TRATO CON ESTE CONTACTO: De tú.");
    expect(prompt).toContain("CONTACTO: Mañana no vengo");
    expect(prompt).toContain("YO: Cuídamelo");
    expect(prompt).toMatch(/contraseñas/);
  });
});
