import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 023 paso 10c — Cliente de la casa: el contacto con historia en una marca
 * que escribe a otra. Se reconoce sin mezclar lo comercial: a la fila de una
 * marca solo llegan nombre, color y estado de los tratos de las otras (nunca
 * montos), y al agente solo nombre, idioma y servicio en curso.
 */

/** Respuestas de cada `select()` en orden. */
const selectRows: unknown[][] = [];
const updates: { set: Record<string, unknown> }[] = [];
let updateReturning: unknown[] = [];
const published: { type: string; data: Record<string, unknown> }[] = [];

function makeChain(rows: unknown[]) {
  const chain: Record<string, unknown> = {};
  for (const m of ["from", "where", "orderBy", "innerJoin", "leftJoin"]) chain[m] = () => chain;
  chain.limit = () => Promise.resolve(rows);
  chain.then = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
    Promise.resolve(rows).then(res, rej);
  return chain;
}

vi.mock("@/lib/db", () => ({
  getDb: () => ({
    select: () => makeChain(selectRows.shift() ?? []),
    update: () => ({
      set: (v: Record<string, unknown>) => {
        updates.push({ set: v });
        const where = () => {
          const p = Promise.resolve(undefined) as Promise<unknown> & {
            returning: () => Promise<unknown[]>;
          };
          p.returning = () => Promise.resolve(updateReturning);
          return p;
        };
        return { where };
      },
    }),
  }),
  schema: new Proxy(
    {},
    { get: (_t, table) => new Proxy({}, { get: (_x, col) => `${String(table)}.${String(col)}` }) }
  ),
}));

vi.mock("@/server/events/bus", () => ({
  publish: (_org: string, ev: { type: string; data: Record<string, unknown> }) => {
    published.push(ev);
  },
}));

const {
  getHouseRecognition,
  houseFor,
  isInServiceToday,
  knownCustomerFor,
  noteHouseArrival,
  saveHouseRecognition,
  summarizeHouse,
} = await import("@/server/contacts/house-profile");
const { buildAgentSystemPrompt, KNOWN_CUSTOMER_MARKER, renderKnownCustomer } = await import(
  "@/server/ai/prompts"
);
type HouseLead = import("@/server/contacts/house-profile").HouseLead;

const UNO = { id: "br_1", name: "Andes Uno", color: "#0d5bff", logo: null };
const DOS = { id: "br_2", name: "Selva Dos", color: null, logo: null };

function lead(over: Partial<HouseLead> & { brand: HouseLead["brand"] }): HouseLead {
  return {
    leadId: `lead_${over.brand.id}`,
    stage: { id: "st", name: "Nuevo", kind: "open" },
    serviceStartDate: null,
    serviceEndDate: null,
    inServiceToday: false,
    amountCents: 45000,
    currency: "PEN",
    conversationId: `cv_${over.brand.id}`,
    language: null,
    createdAt: new Date("2026-12-01T00:00:00Z"),
    ...over,
  };
}

const enServicio = lead({
  brand: UNO,
  stage: { id: "st_op", name: "En curso", kind: "operation" },
  serviceStartDate: "2026-12-05",
  serviceEndDate: "2026-12-10",
  inServiceToday: true,
  language: "en",
});
const cotizando = lead({ brand: DOS });

beforeEach(() => {
  selectRows.length = 0;
  updates.length = 0;
  published.length = 0;
  updateReturning = [];
});

describe("¿en servicio hoy?", () => {
  it("la etapa `operation` lo está; un vendido lo está si las fechas cubren hoy", () => {
    expect(isInServiceToday({ kind: "operation", start: null, end: null, today: "2026-12-07" })).toBe(true);
    expect(isInServiceToday({ kind: "won", start: "2026-12-05", end: "2026-12-10", today: "2026-12-07" })).toBe(true);
    expect(isInServiceToday({ kind: "won", start: "2026-12-08", end: "2026-12-10", today: "2026-12-07" })).toBe(false);
    expect(isInServiceToday({ kind: "won", start: "2026-12-07", end: null, today: "2026-12-07" })).toBe(true);
    expect(isInServiceToday({ kind: "closed", start: "2026-12-05", end: "2026-12-10", today: "2026-12-07" })).toBe(false);
    expect(isInServiceToday({ kind: "open", start: "2026-12-05", end: "2026-12-10", today: "2026-12-07" })).toBe(false);
  });
});

describe("perfil y resumen por marca", () => {
  it("resume: vuelve, en servicio con la marca 1, marcas en orden", () => {
    const p = summarizeHouse("ct_1", [enServicio, cotizando]);
    expect(p).toMatchObject({ isReturning: true, inServiceWith: "br_1", brands: ["br_1", "br_2"] });
    expect(summarizeHouse("ct_1", [cotizando]).isReturning).toBe(false);
  });

  it("la fila de la marca 2 ve a la 1 por nombre y estado, sin montos ni conversación", () => {
    const h = houseFor(summarizeHouse("ct_1", [enServicio, cotizando]), "br_2");
    expect(h).toEqual({
      isReturning: true,
      inService: true,
      otherBrands: [{ id: "br_1", name: "Andes Uno", color: "#0d5bff", stageKind: "operation" }],
    });
    expect(JSON.stringify(h)).not.toMatch(/amount|45000|conversation|cv_/);
  });

  it("un contacto de una sola marca no es cliente de la casa", () => {
    expect(houseFor(summarizeHouse("ct_1", [cotizando]), "br_2")).toEqual({
      isReturning: false,
      inService: false,
      otherBrands: [],
    });
    expect(houseFor(null, "br_2").isReturning).toBe(false);
  });
});

describe("ajuste houseRecognition en organization.metadata", () => {
  it("por defecto `interno`; un valor desconocido también", async () => {
    selectRows.push([{ metadata: null }]);
    expect(await getHouseRecognition("org_1")).toBe("interno");
    selectRows.push([{ metadata: JSON.stringify({ houseRecognition: "raro" }) }]);
    expect(await getHouseRecognition("org_1")).toBe("interno");
    selectRows.push([{ metadata: JSON.stringify({ houseRecognition: "abierto" }) }]);
    expect(await getHouseRecognition("org_1")).toBe("abierto");
  });

  it("guardar conserva el resto de la metadata", async () => {
    selectRows.push([{ metadata: JSON.stringify({ branding: { name: "Grupo" } }) }]);
    await saveHouseRecognition("org_1", "abierto");
    const meta = JSON.parse(String(updates[0]?.set.metadata));
    expect(meta).toEqual({ branding: { name: "Grupo" }, houseRecognition: "abierto" });
  });
});

describe("llegada de un cliente de la casa (ingesta)", () => {
  it("lead nuevo en la marca 2: origen cliente_de_la_casa, evento SSE y aviso a operaciones de la 1", async () => {
    selectRows.push([{ id: "lead_nuevo" }]);
    updateReturning = [{ id: "lse_1" }];
    const r = await noteHouseArrival({
      organizationId: "org_1",
      contactId: "ct_1",
      brandId: "br_2",
      conversationId: "cv_br_2",
      before: summarizeHouse("ct_1", [enServicio]),
    });
    expect(r).toEqual({ marked: true, alerted: ["br_1"] });
    expect(updates[0]?.set).toEqual({ source: "cliente_de_la_casa" });
    expect(published).toHaveLength(2);
    expect(published[0]?.data).toMatchObject({
      brandId: "br_2",
      conversation: { id: "cv_br_2", house: { origin: "cliente_de_la_casa", leadId: "lead_nuevo" } },
    });
    // El aviso va a la marca del servicio, con SU conversación.
    expect(published[1]?.data).toMatchObject({
      brandId: "br_1",
      conversation: { id: "cv_br_1", house: { quotingBrandId: "br_2" } },
    });
  });

  it("si el lead de esta marca ya existía no se re-marca", async () => {
    const r = await noteHouseArrival({
      organizationId: "org_1",
      contactId: "ct_1",
      brandId: "br_2",
      conversationId: "cv_br_2",
      before: summarizeHouse("ct_1", [lead({ brand: UNO }), cotizando]),
    });
    expect(r).toEqual({ marked: false, alerted: [] });
    expect(updates).toHaveLength(0);
    expect(published).toHaveLength(0);
  });

  it("sin historia en otras marcas no hace nada", async () => {
    const r = await noteHouseArrival({
      organizationId: "org_1",
      contactId: "ct_1",
      brandId: "br_2",
      conversationId: "cv_br_2",
      before: summarizeHouse("ct_1", []),
    });
    expect(r).toEqual({ marked: false, alerted: [] });
    expect(published).toHaveLength(0);
  });
});

describe("agente: bloque «Cliente conocido»", () => {
  const profile = {
    id: "agp_1",
    organizationId: "org_1",
    enabled: true,
    name: "Beto",
    tone: null,
    instructions: null,
    escalationRules: null,
    greeting: null,
    escalationMode: "humano" as const,
    delayMinSec: 10,
    delayMaxSec: 300,
    jevMode: "off" as const, humanPersona: false,
    formality: "usted" as const, playbook: "general" as const, warmth: "equilibrada" as const,
    guardMode: "shadow" as const,
    allowedDomains: [] as string[],
    maxReplyChars: 900,
    languages: ["es"] as ("es" | "en" | "pt")[],
    brandId: "br_2",
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  const house = summarizeHouse("ct_1", [enServicio, cotizando]);

  it("sin historia en otra marca no hay bloque", () => {
    expect(
      knownCustomerFor({ profile: summarizeHouse("ct_1", [cotizando]), brandId: "br_2", contactName: "Ana", mode: "interno" })
    ).toBeNull();
    expect(renderKnownCustomer(null, "Selva Dos")).toBeNull();
  });

  it("interno: nombre, idioma y servicio con fecha, sin nombrar a la otra marca", () => {
    const kc = knownCustomerFor({ profile: house, brandId: "br_2", contactName: "Ana Ruiz", mode: "interno" });
    const prompt = buildAgentSystemPrompt({
      profile,
      kb: [],
      stages: [{ name: "Nuevo" }],
      brandName: "Selva Dos",
      knownCustomer: kc,
    });
    expect(prompt).toContain(KNOWN_CUSTOMER_MARKER);
    expect(prompt).toContain("Ana Ruiz");
    expect(prompt).toContain("inglés");
    expect(prompt).toContain("hasta el 2026-12-10");
    expect(prompt).toContain("fechas compatibles");
    expect(prompt).toContain("No nombres a otras marcas");
    expect(prompt).toContain("Nunca menciones otras marcas");
    expect(prompt).not.toContain("Andes Uno");
  });

  it("abierto: dice que es del mismo grupo y nombra a la otra marca", () => {
    const kc = knownCustomerFor({ profile: house, brandId: "br_2", contactName: "Ana Ruiz", mode: "abierto" });
    const prompt = buildAgentSystemPrompt({
      profile,
      kb: [],
      stages: [{ name: "Nuevo" }],
      brandName: "Selva Dos",
      knownCustomer: kc,
    });
    expect(prompt).toContain("mismo grupo");
    expect(prompt).toContain("«Andes Uno»");
    expect(prompt).not.toContain("Nunca menciones otras marcas");
    expect(prompt).not.toContain("No nombres a otras marcas");
  });

  it("sin cliente conocido el prompt queda igual que antes", () => {
    const base = { profile, kb: [], stages: [{ name: "Nuevo" }], brandName: "Selva Dos" };
    expect(buildAgentSystemPrompt({ ...base, knownCustomer: null })).toBe(buildAgentSystemPrompt(base));
  });
});
