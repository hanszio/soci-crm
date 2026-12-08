import { describe, expect, it } from "vitest";
import {
  addDays,
  customerReminderDue,
  daysBetween,
  decideSweep,
  hasReminder,
  internalReminderDue,
  isBackwardServiceMove,
  isIsoDay,
  todayIn,
} from "@/server/leads/service-dates";
import { restrictToOperations } from "@/server/ai/turn-guard";
import { buildAgentSystemPrompt, OPERATIONS_MODE } from "@/server/ai/prompts";
import { can } from "@/lib/auth/permissions";
import { isSoldKind } from "@/lib/types";
import { SEED_STAGES } from "@/server/auth/on-signup";
import { defaultVariants, REPLY_KEYS } from "@/server/replies/keys";

/**
 * 025 — Operaciones y posventa: reglas de tiempo del barrido, el candado del
 * movimiento manual, el modo operaciones del agente y el rol.
 */

describe("fechas del servicio", () => {
  it("«hoy» se lee en la zona de la marca, no en la del servidor", () => {
    // 03:00 UTC del 6 = todavía el 5 en Lima (UTC-5).
    const now = new Date("2026-12-06T03:00:00Z");
    expect(todayIn("America/Lima", now)).toBe("2026-12-05");
    expect(todayIn("UTC", now)).toBe("2026-12-06");
    expect(todayIn("Zona/Inventada", now)).toBe("2026-12-06");
  });
  it("días entre fechas y suma de días", () => {
    expect(daysBetween("2026-12-05", "2026-12-12")).toBe(7);
    expect(daysBetween("2026-12-05", "2026-12-04")).toBe(-1);
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });
  it("valida días del calendario", () => {
    expect(isIsoDay("2026-02-28")).toBe(true);
    expect(isIsoDay("2026-02-30")).toBe(false);
    expect(isIsoDay("26-2-1")).toBe(false);
  });
});

describe("avisos", () => {
  it("toca el aviso del umbral vigente (7, 3 o 1 día)", () => {
    expect(internalReminderDue(9)).toBeNull();
    expect(internalReminderDue(7)).toBe("interno_7d");
    expect(internalReminderDue(5)).toBe("interno_7d");
    expect(internalReminderDue(3)).toBe("interno_3d");
    expect(internalReminderDue(2)).toBe("interno_3d");
    expect(internalReminderDue(1)).toBe("interno_1d");
    expect(internalReminderDue(0)).toBeNull();
  });
  it("al cliente solo el día anterior", () => {
    expect(customerReminderDue(1)).toBe(true);
    expect(customerReminderDue(2)).toBe(false);
    expect(customerReminderDue(0)).toBe(false);
  });
  it("reconoce un aviso ya emitido", () => {
    const sent = [{ kind: "interno_7d" as const, at: "x", forStart: "2026-12-12" }];
    expect(hasReminder(sent, "interno_7d")).toBe(true);
    expect(hasReminder(sent, "cliente_1d")).toBe(false);
    expect(hasReminder(null, "cliente_1d")).toBe(false);
  });
});

describe("decisión del barrido", () => {
  const base = { start: "2026-12-05", end: null, locked: false, today: "2026-12-05" };
  it("vendido cuyo inicio es hoy → operation", () => {
    expect(decideSweep({ ...base, kind: "won" }).move).toBe("operation");
  });
  it("vendido con inicio mañana no se mueve y faltan 1 día", () => {
    const d = decideSweep({ ...base, kind: "won", start: "2026-12-06" });
    expect(d.move).toBeNull();
    expect(d.daysLeft).toBe(1);
  });
  it("en curso con fin ya pasado → closed; con fin hoy sigue en curso", () => {
    expect(decideSweep({ ...base, kind: "operation", end: "2026-12-04" }).move).toBe("closed");
    expect(decideSweep({ ...base, kind: "operation", end: "2026-12-05" }).move).toBeNull();
  });
  it("vendido cuyo servicio ya empezó y terminó → operation y luego closed", () => {
    const d = decideSweep({ ...base, kind: "won", start: "2026-12-01", end: "2026-12-03" });
    expect(d).toMatchObject({ move: "operation", then: "closed" });
  });
  it("con candado no mueve nada", () => {
    expect(decideSweep({ ...base, kind: "won", locked: true }).move).toBeNull();
  });
  it("las etapas abiertas o perdidas no se mueven", () => {
    expect(decideSweep({ ...base, kind: "open" }).move).toBeNull();
    expect(decideSweep({ ...base, kind: "lost" }).move).toBeNull();
  });
});

describe("candado del movimiento manual", () => {
  it("volver de en curso o finalizado a una etapa anterior es hacia atrás", () => {
    expect(isBackwardServiceMove("operation", "won")).toBe(true);
    expect(isBackwardServiceMove("closed", "operation")).toBe(true);
    expect(isBackwardServiceMove("closed", "open")).toBe(true);
  });
  it("avanzar o moverse entre etapas de venta no lo es", () => {
    expect(isBackwardServiceMove("won", "operation")).toBe(false);
    expect(isBackwardServiceMove("operation", "closed")).toBe(false);
    expect(isBackwardServiceMove("open", "won")).toBe(false);
    expect(isBackwardServiceMove(null, "won")).toBe(false);
  });
});

describe("etapas", () => {
  it("vendido = won, operation y closed", () => {
    expect(["won", "operation", "closed"].every((k) => isSoldKind(k as "won"))).toBe(true);
    expect(isSoldKind("open")).toBe(false);
    expect(isSoldKind("lost")).toBe(false);
  });
  it("las etapas iniciales traen En curso y Finalizado después de la ganada", () => {
    const kinds = SEED_STAGES.map((s) => s.kind);
    expect(kinds.indexOf("operation")).toBe(kinds.indexOf("won") + 1);
    expect(kinds.indexOf("closed")).toBe(kinds.indexOf("operation") + 1);
    expect(SEED_STAGES.find((s) => s.kind === "operation")?.name).toBe("En curso");
    expect(SEED_STAGES.find((s) => s.kind === "closed")?.name).toBe("Finalizado");
  });
});

describe("modo operaciones del agente", () => {
  it("no vende ni agenda: archivo u horarios pasan a una persona", () => {
    expect(restrictToOperations({ action: "send_product", itemId: "it_1" }).action).toBe("handoff");
    expect(restrictToOperations({ action: "offer_slots" }).action).toBe("handoff");
  });
  it("no mueve el trato: queda su respuesta", () => {
    expect(restrictToOperations({ action: "move_stage", stage: "Interesado", reply: "Listo" })).toEqual({
      action: "reply",
      text: "Listo",
    });
    expect(restrictToOperations({ action: "move_stage", stage: "Interesado" })).toEqual({ action: "none" });
  });
  it("lo demás pasa igual", () => {
    expect(restrictToOperations({ action: "reply", text: "El recojo es a las 5" })).toEqual({
      action: "reply",
      text: "El recojo es a las 5",
    });
  });

  const profile = {
    id: "ap_1",
    organizationId: "org_1",
    brandId: "br_1",
    enabled: true,
    name: "Ana",
    tone: null,
    instructions: null,
    escalationRules: null,
    greeting: null,
    escalationMode: "cita",
    formality: "usted",
  } as unknown as Parameters<typeof buildAgentSystemPrompt>[0]["profile"];
  const catalog = [{ id: "it_1", title: "Tour Valle Sagrado", description: "precio y fechas" }] as unknown as NonNullable<
    Parameters<typeof buildAgentSystemPrompt>[0]["catalog"]
  >;

  it("el prompt de operaciones trae la instrucción de derivar y no las etapas", () => {
    const p = buildAgentSystemPrompt({ profile, kb: [], stages: [{ name: "Interesado" }], agenda: true, operations: true, catalog: [] });
    expect(p).toContain(OPERATIONS_MODE);
    expect(p).toContain("deriva a una persona");
    expect(p).not.toContain("Etapas del pipeline disponibles");
    expect(p).not.toContain("TU OBJETIVO en cada conversación es llegar a una cita");
    expect(p).not.toContain('"action":"move_stage"');
  });
  it("sin el modo, el prompt de siempre", () => {
    const p = buildAgentSystemPrompt({ profile, kb: [], stages: [{ name: "Interesado" }], catalog });
    expect(p).not.toContain("MODO OPERACIONES");
    expect(p).toContain("Etapas del pipeline disponibles: Interesado");
  });
});

describe("rol operaciones", () => {
  it("ve la cola de operaciones y no el embudo ni los montos", () => {
    const s = { role: "operaciones" };
    expect(can(s, "operations.view")).toBe(true);
    expect(can(s, "pipeline.view")).toBe(false);
    expect(can(s, "pipeline.amounts")).toBe(false);
  });
});

describe("recordatorio del servicio en el banco", () => {
  it("clave con 5 variantes por trato e idioma, firmadas por la marca", () => {
    expect(REPLY_KEYS).toContain("recordatorio_servicio");
    for (const [f, lang] of [["usted", "es"], ["tu", "es"], ["usted", "en"], ["usted", "pt"]] as const) {
      const v = defaultVariants(f, lang).recordatorio_servicio;
      expect(v).toHaveLength(5);
      for (const t of v) expect(t).toContain("{negocio}");
    }
  });
});
