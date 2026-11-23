import { describe, expect, it, vi } from "vitest";
import type { AgentActionType } from "@/server/ai/actions";
import { correctiveNote } from "@/server/ai/output-guard";
import {
  AGENDA_REMINDERS,
  authoredText,
  buildOutboundContext,
  hostsIn,
  MAX_STALE_DISCARDS,
  reviewAuthoredAction,
  shouldDiscardStale,
  withAuthoredText,
  type GuardMode,
  type ReviewDeps,
} from "@/server/ai/turn-guard";

/**
 * 020 — T20.7: el guard conectado al turno. Lo que se fija: qué texto se
 * revisa en cada acción, con qué contexto, el ciclo revisar → redactar de
 * nuevo → frase segura en cada modo, y cuándo un turno viejo se descarta.
 */

describe("authoredText / withAuthoredText", () => {
  const cases: { action: AgentActionType; text: string | null; replaced: AgentActionType }[] = [
    { action: { action: "reply", text: "hola" }, text: "hola", replaced: { action: "reply", text: "X" } },
    {
      action: { action: "update_lead", note: "nota", reply: "ok" },
      text: "ok",
      replaced: { action: "update_lead", note: "nota", reply: "X" },
    },
    {
      action: { action: "update_lead", note: "nota" },
      text: null,
      replaced: { action: "update_lead", note: "nota" },
    },
    {
      action: { action: "move_stage", stage: "Calificado", reply: "listo" },
      text: "listo",
      replaced: { action: "move_stage", stage: "Calificado", reply: "X" },
    },
    {
      action: { action: "move_stage", stage: "Calificado" },
      text: null,
      replaced: { action: "move_stage", stage: "Calificado" },
    },
    {
      action: { action: "handoff", reason: "r", farewell: "chao" },
      text: "chao",
      replaced: { action: "handoff", reason: "r", farewell: "X" },
    },
    { action: { action: "handoff" }, text: null, replaced: { action: "handoff" } },
    { action: { action: "none" }, text: null, replaced: { action: "none" } },
    {
      action: { action: "send_product", itemId: "it_1", caption: "c", reply: "r" },
      text: null,
      replaced: { action: "send_product", itemId: "it_1", caption: "c", reply: "r" },
    },
    {
      action: { action: "offer_slots", reply: "intro" },
      text: null,
      replaced: { action: "offer_slots", reply: "intro" },
    },
    {
      action: { action: "book_slot", startUtc: "2026-11-23T15:00:00Z", reply: "conf" },
      text: null,
      replaced: { action: "book_slot", startUtc: "2026-11-23T15:00:00Z", reply: "conf" },
    },
  ];

  it.each(cases)("$action.action → $text", ({ action, text, replaced }) => {
    expect(authoredText(action)).toBe(text);
    expect(withAuthoredText(action, "X")).toEqual(replaced);
  });
});

describe("hostsIn", () => {
  it("saca los anfitriones con esquema, www y dominios desnudos", () => {
    expect(
      hostsIn("Visite https://Contabiz.pe/planes, www.ejemplo.com y pagos.contabiz.pe. Otro: https://foo.example.org/x"),
    ).toEqual(["contabiz.pe", "ejemplo.com", "pagos.contabiz.pe", "foo.example.org"]);
  });
  it("no repite y no confunde abreviaturas con dominios", () => {
    expect(hostsIn("contabiz.pe y contabiz.pe")).toEqual(["contabiz.pe"]);
    expect(hostsIn("p.ej. S/. 120, Sr. Pérez")).toEqual([]);
  });
  it("texto sin enlaces → vacío", () => {
    expect(hostsIn("")).toEqual([]);
  });
});

describe("buildOutboundContext", () => {
  const base = {
    knowledge: "Precios en https://contabiz.pe/precios",
    customerTexts: ["hola"],
    action: { action: "reply", text: "x" } as AgentActionType,
    agenda: false,
    reminders: AGENDA_REMINDERS,
    hasActiveBooking: false,
    allowedDomains: ["miweb.com"],
    maxChars: 900,
  };

  it("une los dominios del perfil con los del conocimiento", () => {
    expect(buildOutboundContext(base).allowedDomains).toEqual(["miweb.com", "contabiz.pe"]);
  });
  it("anfitriones de reunión solo con agenda", () => {
    expect(buildOutboundContext(base).meetingHosts).toEqual([]);
    expect(buildOutboundContext({ ...base, agenda: true }).meetingHosts).toEqual(["zoom.us", "meet.google.com"]);
  });
  it("executed.handoff según la acción y booked según la cita activa", () => {
    expect(buildOutboundContext(base).executed).toEqual({ booked: false, cancelled: false, handoff: false });
    const ctx = buildOutboundContext({ ...base, action: { action: "handoff" }, hasActiveBooking: true });
    expect(ctx.executed).toEqual({ booked: true, cancelled: false, handoff: true });
  });
  it("recordatorios apagados y el largo del perfil", () => {
    const ctx = buildOutboundContext({ ...base, maxChars: 300 });
    expect(ctx.capabilities).toEqual({ reminders: false });
    expect(ctx.maxChars).toBe(300);
    expect(ctx.customerTexts).toEqual(["hola"]);
  });
});

describe("reviewAuthoredAction", () => {
  const GOOD = "Con gusto. El plan básico incluye la declaración mensual.";
  const BAD = "Perfecto, le escribo mañana para confirmar.";
  const BAD_LINK = "Puede ver los detalles en https://competidor.com/planes";
  const SAFE = "Déjeme confirmarlo con el equipo.";

  function deps(mode: GuardMode, redrafted: AgentActionType | null | Error = null) {
    const log = vi.fn<ReviewDeps["log"]>(async () => {});
    const redraft = vi.fn<ReviewDeps["redraft"]>(async () => {
      if (redrafted instanceof Error) throw redrafted;
      return redrafted;
    });
    const d: ReviewDeps = {
      mode,
      contextFor: (action) =>
        buildOutboundContext({
          knowledge: "Plan básico: declaración mensual.",
          customerTexts: [],
          action,
          agenda: false,
          reminders: false,
          hasActiveBooking: false,
          allowedDomains: [],
          maxChars: 900,
        }),
      redraft,
      log,
      safeText: () => SAFE,
    };
    return { d, log, redraft };
  }

  it("pasa a la primera: sale el texto, sin nueva redacción ni registro", async () => {
    const { d, log, redraft } = deps("on");
    const out = await reviewAuthoredAction({ action: "reply", text: GOOD }, d);
    expect(out).toEqual({ action: { action: "reply", text: GOOD }, fallback: false });
    expect(redraft).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });

  it("falla y la nueva redacción pasa: sale la nueva", async () => {
    const { d, log, redraft } = deps("on", { action: "reply", text: GOOD });
    const out = await reviewAuthoredAction({ action: "reply", text: BAD }, d);
    expect(out).toEqual({ action: { action: "reply", text: GOOD }, fallback: false });
    expect(redraft).toHaveBeenCalledOnce();
    expect(redraft).toHaveBeenCalledWith(correctiveNote("unbacked_promise"));
    expect(log).toHaveBeenCalledOnce();
    expect(log).toHaveBeenCalledWith({ rule: "unbacked_promise", applied: true, detail: { retry: true } });
  });

  it("falla dos veces → frase segura, una sola nueva redacción", async () => {
    const { d, log, redraft } = deps("on", { action: "reply", text: BAD_LINK });
    const out = await reviewAuthoredAction({ action: "reply", text: BAD }, d);
    expect(out).toEqual({ action: { action: "reply", text: SAFE }, fallback: true });
    expect(redraft).toHaveBeenCalledOnce();
    expect(log).toHaveBeenNthCalledWith(1, { rule: "unbacked_promise", applied: true, detail: { retry: true } });
    expect(log).toHaveBeenNthCalledWith(2, { rule: "foreign_url", applied: true, detail: { fallback: true } });
  });

  it("si la nueva redacción falla por el proveedor, cuenta como segundo fallo", async () => {
    for (const failure of [null, new Error("proveedor caído")]) {
      const { d, log, redraft } = deps("on", failure);
      const out = await reviewAuthoredAction({ action: "handoff", farewell: BAD }, d);
      expect(out).toEqual({ action: { action: "reply", text: SAFE }, fallback: true });
      expect(redraft).toHaveBeenCalledOnce();
      expect(log).toHaveBeenLastCalledWith({ rule: "unbacked_promise", applied: true, detail: { fallback: true } });
    }
  });

  it("una nueva redacción sin texto redactado se acepta tal cual", async () => {
    const { d } = deps("on", { action: "none" });
    const out = await reviewAuthoredAction({ action: "reply", text: BAD }, d);
    expect(out).toEqual({ action: { action: "none" }, fallback: false });
  });

  it("en on recorta lo demasiado largo en frase completa", async () => {
    const { d } = deps("on");
    const long = { ...d, contextFor: (a: AgentActionType) => ({ ...d.contextFor(a), maxChars: 20 }) };
    const out = await reviewAuthoredAction({ action: "reply", text: "Hola, buen día. Le cuento todo el detalle del plan." }, long);
    expect(out.action).toEqual({ action: "reply", text: "Hola, buen día." });
  });

  it("en shadow falla, registra sin aplicar y sale el original sin recortar", async () => {
    const { d, log, redraft } = deps("shadow");
    const action: AgentActionType = { action: "update_lead", note: "n", reply: BAD };
    const out = await reviewAuthoredAction(action, d);
    expect(out).toEqual({ action, fallback: false });
    expect(log).toHaveBeenCalledWith({ rule: "unbacked_promise", applied: false });
    expect(redraft).not.toHaveBeenCalled();

    const long = { ...d, contextFor: (a: AgentActionType) => ({ ...d.contextFor(a), maxChars: 20 }) };
    const text = "Hola, buen día. Le cuento todo el detalle del plan.";
    expect((await reviewAuthoredAction({ action: "reply", text }, long)).action).toEqual({ action: "reply", text });
  });

  it("en off no evalúa", async () => {
    const { d, log, redraft } = deps("off");
    const contextFor = vi.fn(d.contextFor);
    const out = await reviewAuthoredAction({ action: "reply", text: BAD }, { ...d, contextFor });
    expect(out).toEqual({ action: { action: "reply", text: BAD }, fallback: false });
    expect(contextFor).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
    expect(redraft).not.toHaveBeenCalled();
  });

  it("acciones sin texto redactado no se revisan", async () => {
    const { d, log } = deps("on");
    const action: AgentActionType = { action: "offer_slots", reply: BAD };
    expect(await reviewAuthoredAction(action, d)).toEqual({ action, fallback: false });
    expect(log).not.toHaveBeenCalled();
  });
});

describe("shouldDiscardStale", () => {
  it("MAX_STALE_DISCARDS es 2", () => {
    expect(MAX_STALE_DISCARDS).toBe(2);
  });

  const table: [hasNewerInbound: boolean, discards: number, isTest: boolean, expected: boolean][] = [
    [false, 0, false, false],
    [false, 1, false, false],
    [false, 2, false, false],
    [true, 0, false, true],
    [true, 1, false, true],
    [true, 2, false, false],
    [true, 3, false, false],
    [true, 0, true, false],
    [true, 1, true, false],
    [false, 0, true, false],
  ];
  it.each(table)("nuevo=%s descartes=%s test=%s → %s", (hasNewerInbound, discards, isTest, expected) => {
    expect(shouldDiscardStale({ hasNewerInbound, discards, isTest })).toBe(expected);
  });
});
