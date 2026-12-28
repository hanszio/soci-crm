import { afterEach, describe, expect, it, vi } from "vitest";
import { countriesFromPhone } from "@/lib/countries";
import { agendaForTurn } from "@/server/ai/pipeline";
import { buildAgentSystemPrompt } from "@/server/ai/prompts";
import {
  isWaWebMirror,
  mirrorIdentity,
  mirrorPhone,
  reconcile,
  replySchema,
  splitReplies,
  type StoredTurn,
} from "@/server/waweb/mirror";

const cli = (text: string) => ({ dir: "in" as const, text });
const out = (text: string) => ({ dir: "out" as const, text });
const ai = (text: string): StoredTurn => ({ dir: "out", text, ai: true });

const newSuffix = (stored: StoredTurn[], incoming: Parameters<typeof reconcile>[1]) =>
  reconcile(stored, incoming).fresh;

describe("reconcile: qué se inserta", () => {
  it("con el espejo vacío entra todo; sin mensajes no entra nada", () => {
    expect(newSuffix([], [cli("hola"), out("buenas")])).toEqual([cli("hola"), out("buenas")]);
    expect(newSuffix([cli("hola")], [])).toEqual([]);
    expect(newSuffix([], [])).toEqual([]);
  });

  it("lo repetido no se vuelve a guardar", () => {
    const chat = [cli("hola"), out("buenas"), cli("precio?")];
    expect(newSuffix(chat, chat)).toEqual([]);
    expect(newSuffix(chat, chat.slice(1))).toEqual([]);
  });

  it("solapamiento parcial: entra solo lo nuevo", () => {
    const stored = [cli("a"), out("b"), cli("c")];
    expect(newSuffix(stored, [out("b"), cli("c"), out("d"), cli("e")])).toEqual([out("d"), cli("e")]);
  });

  it("sin solapamiento entra todo", () => {
    expect(newSuffix([cli("a")], [cli("x"), out("y")])).toEqual([cli("x"), out("y")]);
  });

  it("el mismo texto en la otra dirección no coincide", () => {
    expect(newSuffix([cli("ok")], [out("ok")])).toEqual([out("ok")]);
  });

  it("mensajes iguales seguidos se cuentan", () => {
    expect(newSuffix([cli("ok")], [cli("ok"), cli("ok")])).toEqual([cli("ok")]);
    expect(newSuffix([cli("ok"), cli("ok")], [cli("ok"), cli("ok")])).toEqual([]);
    expect(newSuffix([cli("a"), cli("ok")], [cli("a"), cli("ok"), cli("ok")])).toEqual([cli("ok")]);
  });

  it("compara sin espacios al borde", () => {
    expect(newSuffix([cli("hola ")], [cli(" hola")])).toEqual([]);
  });

  it("un reintento no duplica aunque ya haya sugerencia guardada", () => {
    expect(newSuffix([cli("hola"), ai("R1")], [cli("hola")])).toEqual([]);
  });

  it("sugerencia enviada tal cual, editada o descartada", () => {
    const stored = [cli("hola"), ai("R1"), ai("R2")];
    expect(newSuffix(stored, [cli("hola"), out("R1"), out("R2"), cli("ok")])).toEqual([cli("ok")]);
    expect(newSuffix(stored, [cli("hola"), out("R1 editada"), cli("ok")])).toEqual([
      out("R1 editada"),
      cli("ok"),
    ]);
    expect(newSuffix(stored, [cli("hola"), cli("ok")])).toEqual([cli("ok")]);
  });

  it("lo escrito por una persona no es opcional", () => {
    expect(newSuffix([cli("hola"), out("manual")], [cli("hola")])).toEqual([cli("hola")]);
  });
});

describe("reconcile: qué sugerencias se borran", () => {
  const stored = [cli("hola"), ai("R1")];

  it("enviada tal cual: se queda", () => {
    expect(reconcile(stored, [cli("hola"), out("R1"), cli("ok")])).toEqual({ fresh: [cli("ok")], unsent: [] });
  });

  it("editada: entra la versión enviada y se borra la original", () => {
    expect(reconcile(stored, [cli("hola"), out("R1 editada")])).toEqual({
      fresh: [out("R1 editada")],
      unsent: [ai("R1")],
    });
  });

  it("ignorada y el cliente escribe otra vez: se borra", () => {
    expect(reconcile(stored, [cli("hola"), cli("¿siguen ahí?")])).toEqual({
      fresh: [cli("¿siguen ahí?")],
      unsent: [ai("R1")],
    });
  });

  it("reintento: no se borra nada", () => {
    expect(reconcile(stored, [cli("hola")])).toEqual({ fresh: [], unsent: [] });
  });

  it("de varias, se borran solo las que no se enviaron", () => {
    const dos = [cli("hola"), ai("R1"), ai("R2")];
    expect(reconcile(dos, [cli("hola"), out("R1"), cli("ok")]).unsent).toEqual([ai("R2")]);
    expect(reconcile(dos, [cli("hola"), out("R2"), cli("ok")]).unsent).toEqual([ai("R1")]);
  });

  it("no toca lo anterior a la transcripción ni lo escrito a mano", () => {
    const largo = [cli("a"), ai("vieja"), cli("b"), out("manual"), cli("c"), ai("R")];
    expect(reconcile(largo, [out("manual"), cli("c"), cli("d")]).unsent).toEqual([ai("R")]);
  });

  it("sin punto en común no borra: no se sabe si se envió", () => {
    expect(reconcile(stored, [cli("otra cosa")])).toEqual({ fresh: [cli("otra cosa")], unsent: [] });
  });
});

describe("splitReplies", () => {
  const items = [
    { id: "cat_1", title: "Camino Inca" },
    { id: "cat_2", title: "Camino Inca] corto" },
  ];

  it("separa textos y archivos en orden, con el caption como texto", () => {
    expect(splitReplies(["Hola", "[archivo: Camino Inca] Aquí va", "¿Cuántos son?"], items)).toEqual({
      replies: [{ text: "Hola" }, { text: "Aquí va" }, { text: "¿Cuántos son?" }],
      files: [{ id: "cat_1", title: "Camino Inca", url: "/api/waweb/files/cat_1" }],
    });
  });

  it("sin caption no hay texto vacío, y el título puede llevar corchete", () => {
    expect(splitReplies(["[archivo: Camino Inca] corto]"], items)).toEqual({
      replies: [],
      files: [{ id: "cat_2", title: "Camino Inca] corto", url: "/api/waweb/files/cat_2" }],
    });
  });

  it("un archivo que ya no está no filtra el marcador", () => {
    expect(splitReplies(["[archivo: Otro] Aquí va"], items)).toEqual({
      replies: [{ text: "Aquí va" }],
      files: [],
    });
  });
});

describe("identidad del espejo", () => {
  it("es estable, distinta por marca y sin la clave en claro", () => {
    const id = mirrorIdentity("br_1", "51999888777@c.us");
    expect(id).toMatch(/^waweb:[0-9a-f]{32}$/);
    expect(mirrorIdentity("br_1", "51999888777@c.us")).toBe(id);
    expect(mirrorIdentity("br_2", "51999888777@c.us")).not.toBe(id);
  });

  it("el teléfono no coincide con el de un contacto real, pero da el país", () => {
    expect(mirrorPhone("51999888777")).toBe("+51999888777");
    expect(countriesFromPhone(mirrorPhone("51999888777"))).toEqual(["PE"]);
    for (const raw of [undefined, "", "1234567", "1".repeat(16), "+51 999 888"]) {
      expect(mirrorPhone(raw)).toBeNull();
    }
  });
});

describe("replySchema", () => {
  const base = { chatKey: "k", chatTitle: "", messages: [cli("hola")] };
  it("acepta el mínimo y rechaza lo que se sale del contrato", () => {
    expect(replySchema.safeParse(base).success).toBe(true);
    for (const bad of [
      { ...base, chatKey: "" },
      { ...base, messages: [] },
      { ...base, messages: Array.from({ length: 31 }, () => cli("x")) },
      { ...base, messages: [cli("x".repeat(4001))] },
      { ...base, messages: [{ dir: "otro", text: "x" }] },
    ]) {
      expect(replySchema.safeParse(bad).success).toBe(false);
    }
  });
});

describe("agenda apagada en los espejos", () => {
  const mirror = mirrorIdentity("br_test", "chat");
  const profile = {
    id: "agp_1", organizationId: "org_1", brandId: "br_test", enabled: true, name: "Leo", tone: null,
    instructions: null, escalationRules: null, greeting: null, escalationMode: "cita" as const,
    delayMinSec: 10, delayMaxSec: 300, jevMode: "off" as const, humanPersona: false, formality: "usted" as const,
    playbook: "general" as const, warmth: "equilibrada" as const, guardMode: "shadow" as const,
    allowedDomains: [] as string[], maxReplyChars: 900, languages: ["es"] as ("es" | "en" | "pt")[],
    createdAt: new Date(), updatedAt: new Date(),
  };
  const promptFor = (waIdentity: string) =>
    buildAgentSystemPrompt({ profile, kb: [], stages: [], agenda: agendaForTurn({ operations: false, waIdentity }) });

  afterEach(() => vi.unstubAllEnvs());

  it("isWaWebMirror reconoce solo la identidad del espejo", () => {
    expect(isWaWebMirror(mirror)).toBe(true);
    for (const other of ["51987654321", "bsuid:waweb:1", "", null, undefined]) expect(isWaWebMirror(other)).toBe(false);
  });

  it("con AGENDA=on, el prompt del espejo no habla de agendar y el de un contacto real sí", () => {
    vi.stubEnv("AGENDA", "on");
    expect(promptFor("51987654321")).toMatch(/offer_slots[\s\S]*book_slot/);
    expect(promptFor(mirror)).not.toMatch(/offer_slots|book_slot|OFERTA VIGENTE|agend/i);
  });

  it("con la bandera apagada o en operaciones tampoco se agenda", () => {
    vi.stubEnv("AGENDA", "on");
    expect(agendaForTurn({ operations: true, waIdentity: null })).toBe(false);
    vi.stubEnv("AGENDA", "off");
    expect(agendaForTurn({ operations: false, waIdentity: "51987654321" })).toBe(false);
  });
});
