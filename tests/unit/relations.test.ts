import { describe, expect, it } from "vitest";
import { decideRelation, POSTULANTE_REPLY, RELATION_TONE } from "@/lib/relations";

describe("etiqueta de relación (028)", () => {
  it("sin etiqueta o de cliente, turno normal", () => {
    expect(decideRelation(null, "hola")).toEqual({ kind: "turn" });
    expect(decideRelation("cliente_amigo", "bro qué fue")).toEqual({ kind: "turn" });
    expect(decideRelation("proveedor", "te paso la factura")).toEqual({ kind: "turn" });
  });

  it("bloqueado no se responde; conflicto y amigo pasan a una persona", () => {
    expect(decideRelation("bloqueado", "hola?")).toEqual({ kind: "silent" });
    expect(decideRelation("conflicto", "necesito hablar")).toEqual({ kind: "handoff" });
    expect(decideRelation("amigo", "vamos por unas chelas?")).toEqual({ kind: "handoff" });
  });

  it("postulante: texto fijo una vez, después una persona", () => {
    expect(decideRelation("postulante", "te mando mi CV")).toEqual({ kind: "fixed", text: POSTULANTE_REPLY });
    expect(decideRelation("postulante", "¿lo vieron?", { alreadyReplied: true })).toEqual({ kind: "handoff" });
  });

  it("difusor: cadenas y enlaces no; preguntas de trabajo sí", () => {
    expect(decideRelation("difusor", "Bendiciones para este día 🙏")).toEqual({ kind: "silent" });
    expect(decideRelation("difusor", "https://www.facebook.com/share/v/16yh")).toEqual({ kind: "silent" });
    expect(decideRelation("difusor", "Mira esto? https://fb.com/x")).toEqual({ kind: "silent" });
    expect(decideRelation("difusor", "¿Cuánto cuesta una página web?")).toEqual({ kind: "turn" });
    expect(decideRelation("difusor", "quiero el precio de los anuncios")).toEqual({ kind: "turn" });
  });

  it("cada etiqueta de trato tiene su indicación", () => {
    expect(RELATION_TONE.cliente_formal).toMatch(/usted/);
    expect(RELATION_TONE.cliente_amigo).toMatch(/serio/);
    expect(RELATION_TONE.bloqueado).toBeUndefined();
  });
});
