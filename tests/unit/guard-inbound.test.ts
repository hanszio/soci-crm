import { describe, expect, it } from "vitest";
import { decideInbound, type InboundDecision, type InboundFacts } from "@/server/guard/inbound";

/** 020 (T07) — Reglas de entrada como decisión pura: cada rama de `decideInbound`. */

const base: InboundFacts = {
  text: "¿cuánto cuesta el plan?",
  guardMode: "on",
  humanInCharge: false,
  contactOptedOut: false,
  conversationSpam: false,
  spamExempt: false,
  spam: null,
};

const SPAM = { spam: true as const, rule: "contenido" as const, score: 5 };
const NOT_SPAM = { spam: false as const, score: 0 };

const cases: { name: string; facts: Partial<InboundFacts>; expected: InboundDecision }[] = [
  // 1. Sin texto
  { name: "mensaje sin texto (adjunto)", facts: { text: null }, expected: { kind: "continue", clearOptOut: false } },
  { name: "texto vacío", facts: { text: "   " }, expected: { kind: "continue", clearOptOut: false } },
  {
    name: "sin texto con baja: no la levanta",
    facts: { text: null, contactOptedOut: true },
    expected: { kind: "continue", clearOptOut: false },
  },
  // 2. Contacto con baja
  {
    name: "cortesía con baja: sin turno",
    facts: { text: "gracias", contactOptedOut: true },
    expected: { kind: "courtesy_while_opted_out" },
  },
  {
    name: "texto sustantivo con baja: la levanta",
    facts: { contactOptedOut: true },
    expected: { kind: "continue", clearOptOut: true },
  },
  {
    name: "texto sustantivo con baja y publicidad en shadow: la levanta y registra",
    facts: { contactOptedOut: true, guardMode: "shadow", spam: SPAM },
    expected: { kind: "continue", clearOptOut: true, shadow: { kind: "spam", rule: "contenido" } },
  },
  {
    name: "pide la baja otra vez con baja: sin frase",
    facts: { text: "no me escriban más", contactOptedOut: true },
    expected: { kind: "opt_out", reply: false },
  },
  // 3. Baja
  { name: "baja con el agente a cargo", facts: { text: "no me escriban más" }, expected: { kind: "opt_out", reply: true } },
  {
    name: "baja con persona a cargo: marca sin frase",
    facts: { text: "no me escriban más", humanInCharge: true },
    expected: { kind: "opt_out", reply: false },
  },
  {
    name: "baja con guardMode off: aplica igual",
    facts: { text: "no me escriban más", guardMode: "off" },
    expected: { kind: "opt_out", reply: true },
  },
  {
    name: "baja en conversación ya marcada como publicidad: gana la baja",
    facts: { text: "no me escriban más", conversationSpam: true },
    expected: { kind: "opt_out", reply: true },
  },
  // 4. Borrado
  {
    name: "borrado con el agente a cargo",
    facts: { text: "borren mis datos" },
    expected: { kind: "data_deletion", reply: true, alsoOptOut: false },
  },
  {
    name: "borrado con persona a cargo: sin frase",
    facts: { text: "borren mis datos", humanInCharge: true },
    expected: { kind: "data_deletion", reply: false, alsoOptOut: false },
  },
  {
    name: "borrado con guardMode off: aplica igual",
    facts: { text: "borren mis datos", guardMode: "off" },
    expected: { kind: "data_deletion", reply: true, alsoOptOut: false },
  },
  {
    name: "baja y borrado en el mismo mensaje: gana el borrado y marca la baja",
    facts: { text: "borren mis datos y no me escriban más" },
    expected: { kind: "data_deletion", reply: true, alsoOptOut: true },
  },
  {
    name: "borrado con baja ya puesta: sin frase, no la levanta",
    facts: { text: "borren mis datos", contactOptedOut: true },
    expected: { kind: "data_deletion", reply: false, alsoOptOut: false },
  },
  // 5. Ya marcada como publicidad
  { name: "conversación ya marcada", facts: { conversationSpam: true }, expected: { kind: "already_spam" } },
  {
    name: "conversación ya marcada con guardMode off: sigue sin turno",
    facts: { conversationSpam: true, guardMode: "off" },
    expected: { kind: "already_spam" },
  },
  // 6. Publicidad
  { name: "publicidad en on: marca", facts: { spam: SPAM }, expected: { kind: "spam", rule: "contenido" } },
  {
    name: "publicidad masiva en on: marca con su regla",
    facts: { spam: { spam: true, rule: "masivo", score: 1 } },
    expected: { kind: "spam", rule: "masivo" },
  },
  {
    name: "publicidad en shadow: sigue y registra",
    facts: { guardMode: "shadow", spam: SPAM },
    expected: { kind: "continue", clearOptOut: false, shadow: { kind: "spam", rule: "contenido" } },
  },
  {
    name: "publicidad con guardMode off: no se evalúa",
    facts: { guardMode: "off", spam: SPAM },
    expected: { kind: "continue", clearOptOut: false },
  },
  {
    name: "conversación exenta: sigue aunque parezca publicidad",
    facts: { spamExempt: true, spam: SPAM },
    expected: { kind: "continue", clearOptOut: false },
  },
  {
    name: "publicidad no evaluada (null): sigue",
    facts: { spam: null },
    expected: { kind: "continue", clearOptOut: false },
  },
  // 7. Lo demás
  { name: "mensaje normal", facts: { spam: NOT_SPAM }, expected: { kind: "continue", clearOptOut: false } },
  {
    name: "mensaje normal con persona a cargo",
    facts: { humanInCharge: true, spam: NOT_SPAM },
    expected: { kind: "continue", clearOptOut: false },
  },
];

describe("decideInbound (020, reglas de entrada)", () => {
  it.each(cases)("$name", ({ facts, expected }) => {
    expect(decideInbound({ ...base, ...facts })).toEqual(expected);
  });
});
