import { afterEach, describe, expect, it, vi } from "vitest";
import { dayLabelInTz, labelInTz, slotAtWord, timeInTz, zoneNote } from "@/lib/time/slots";
import { armHold, disarmHold, HOLD_COOLDOWN_MS, resetHolds } from "@/server/ai/hold";
import { renderMissingModalityRule } from "@/server/ai/prompts";
import { DEFAULT_VARIANTS } from "@/server/replies/keys";

describe("etiquetas de horarios en el idioma del cliente", () => {
  const tz = "America/Lima";
  const now = new Date("2026-12-14T20:00:00Z"); // lunes 14, 15:00 en Lima
  const slot = "2026-12-15T14:00:00Z"; // martes 15, 09:00 en Lima

  it("español por defecto (sin cambios para quien no pasa idioma)", () => {
    expect(dayLabelInTz(slot, tz, now)).toBe("mañana martes, 15 de diciembre");
    expect(timeInTz(slot, tz)).toBe("09:00");
    expect(slotAtWord()).toBe("a las");
  });

  it("inglés: tomorrow + día en inglés + at", () => {
    const day = dayLabelInTz(slot, tz, now, "en");
    expect(day.startsWith("tomorrow ")).toBe(true);
    expect(day).toMatch(/Tuesday/);
    expect(day).toMatch(/December/);
    expect(slotAtWord("en")).toBe("at");
    expect(labelInTz(slot, tz, "en")).toMatch(/Tue/);
  });

  it("portugués: amanhã + às", () => {
    expect(dayLabelInTz(slot, tz, now, "pt").startsWith("amanhã ")).toBe(true);
    expect(slotAtWord("pt")).toBe("às");
  });

  it("nota de zona horaria por idioma", () => {
    expect(zoneNote(tz)).toBe("(hora de Lima)");
    expect(zoneNote(tz, "en")).toBe("(Lima time)");
    expect(zoneNote("America/Mexico_City", "pt")).toBe("(horário de Mexico City)");
  });
});

describe("aviso de espera («un momento»)", () => {
  afterEach(() => {
    resetHolds();
    vi.useRealTimers();
  });

  it("sale una vez si el turno tarda, y no se repite dentro del enfriamiento", async () => {
    vi.useFakeTimers();
    let t = 0;
    const send = vi.fn(async () => {});
    expect(armHold({ conversationId: "cv_1", send, afterMs: 5000, now: () => t })).toBe(true);
    vi.advanceTimersByTime(5000);
    expect(send).toHaveBeenCalledTimes(1);
    disarmHold("cv_1");
    t = HOLD_COOLDOWN_MS - 1;
    expect(armHold({ conversationId: "cv_1", send, afterMs: 5000, now: () => t })).toBe(false);
    t = HOLD_COOLDOWN_MS + 1;
    expect(armHold({ conversationId: "cv_1", send, afterMs: 5000, now: () => t })).toBe(true);
  });

  it("no sale si la respuesta llega antes", () => {
    vi.useFakeTimers();
    const send = vi.fn(async () => {});
    armHold({ conversationId: "cv_2", send, afterMs: 5000 });
    vi.advanceTimersByTime(4000);
    disarmHold("cv_2");
    vi.advanceTimersByTime(5000);
    expect(send).not.toHaveBeenCalled();
  });

  it("hay frases de fábrica", () => {
    expect(DEFAULT_VARIANTS.un_momento.length).toBeGreaterThan(1);
  });
});

describe("modalidad que el negocio no tiene", () => {
  it("sin videollamada, la regla dice qué hay en su lugar", () => {
    const rule = renderMissingModalityRule(["presencial", "llamada"]);
    expect(rule).toMatch(/Meet/);
    expect(rule).toMatch(/en persona o una llamada/);
  });

  it("con videollamada no hace falta la regla", () => {
    expect(renderMissingModalityRule(["llamada", "videollamada"])).toBeNull();
  });
});
