import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 020 (T06) — Privacidad del contacto.
 *
 * El repositorio no tiene arnés de base real para pruebas unitarias, así que
 * se usa una base en memoria mínima: respeta el filtro por empresa y simula
 * las cascadas del esquema (lo que NO cae solo —decisiones del turno y
 * trabajos— no se simula, para que la prueba falle si el borrado lo olvida).
 */

type Row = Record<string, unknown>;
type Col = { t: string; c: string };
type Pred = (r: Row) => boolean;

const { tables, logGuardEvent, cancelQueued, cancelBooking, unlink } = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>[]>,
  logGuardEvent: vi.fn(async (_i: unknown) => {}),
  cancelQueued: vi.fn(async (_k: string, _c: string) => {}),
  cancelBooking: vi.fn(async (_i: unknown) => {}),
  unlink: vi.fn(async (_p: string) => {}),
}));

function table(name: string, cols: string[]) {
  const t: Record<string, unknown> = { __t: name };
  for (const c of cols) t[c] = { t: name, c } satisfies Col;
  return t;
}

vi.mock("drizzle-orm", () => ({
  eq: (col: Col, v: unknown): Pred => (r) => r[col.c] === v,
  gte: (col: Col, v: Date): Pred => (r) => (r[col.c] as Date) >= v,
  inArray: (col: Col, vs: unknown[]): Pred => (r) => vs.includes(r[col.c]),
}));

vi.mock("@/lib/db/tenant", () => ({
  scoped: (col: Col, org: string, ...rest: Pred[]): Pred => (r) =>
    r[col.c] === org && rest.every((p) => p(r)),
}));

vi.mock("@/lib/db", () => {
  const COMMON = ["id", "organizationId"];
  return {
  schema: {
    contact: table("contact", [...COMMON, "optedOutAt", "optedOutSource"]),
    lead: table("lead", [...COMMON, "contactId"]),
    leadStageEvent: table("leadStageEvent", [...COMMON, "contactId"]),
    conversation: table("conversation", [...COMMON, "contactId", "isTest"]),
    message: table("message", [...COMMON, "conversationId", "mediaAssetId"]),
    offeredSlot: table("offeredSlot", [...COMMON, "conversationId"]),
    booking: table("booking", [...COMMON, "contactId", "status", "scheduledAt", "isTest"]),
    adAttribution: table("adAttribution", [...COMMON, "contactId", "conversationId"]),
    conversionEvent: table("conversionEvent", [...COMMON, "conversationId"]),
    turnDecision: table("turnDecision", [...COMMON, "conversationId"]),
    agentJob: table("agentJob", [...COMMON, "conversationId"]),
    guardEvent: table("guardEvent", [...COMMON, "conversationId"]),
    mediaAsset: table("mediaAsset", COMMON),
  },
  getDb: () => db,
  };
});

function cascadeContact(contactIds: Set<unknown>) {
  const convIds = new Set(
    tables.conversation!.filter((c) => contactIds.has(c.contactId)).map((c) => c.id)
  );
  const drop = (name: string, pred: Pred) => {
    tables[name] = tables[name]!.filter((r) => !pred(r));
  };
  drop("lead", (r) => contactIds.has(r.contactId));
  drop("leadStageEvent", (r) => contactIds.has(r.contactId));
  drop("booking", (r) => contactIds.has(r.contactId));
  drop("adAttribution", (r) => contactIds.has(r.contactId));
  drop("message", (r) => convIds.has(r.conversationId));
  drop("offeredSlot", (r) => convIds.has(r.conversationId));
  drop("conversionEvent", (r) => convIds.has(r.conversationId));
  drop("guardEvent", (r) => convIds.has(r.conversationId));
  drop("conversation", (r) => contactIds.has(r.contactId));
}

function nameOf(t: { __t: string }) {
  return t.__t;
}

type FakeDb = {
  select: () => unknown;
  delete: (t: { __t: string }) => unknown;
  update: (t: { __t: string }) => unknown;
  transaction: <T>(fn: (tx: FakeDb) => Promise<T>) => Promise<T>;
};
const db: FakeDb = {
  select: () => ({
    from: (t: { __t: string }) => ({
      where: (p: Pred) => {
        const rows = tables[nameOf(t)]!.filter(p);
        const p2 = Promise.resolve(rows) as Promise<Row[]> & { limit: (n: number) => Promise<Row[]> };
        p2.limit = (n) => Promise.resolve(rows.slice(0, n));
        return p2;
      },
    }),
  }),
  delete: (t: { __t: string }) => ({
    where: async (p: Pred) => {
      const name = nameOf(t);
      const gone = tables[name]!.filter(p);
      if (name === "contact") cascadeContact(new Set(gone.map((r) => r.id)));
      tables[name] = tables[name]!.filter((r) => !p(r));
    },
  }),
  update: (t: { __t: string }) => ({
    set: (v: Row) => ({
      where: (p: Pred) => ({
        returning: async () => {
          const rows = tables[nameOf(t)]!.filter(p);
          rows.forEach((r) => Object.assign(r, v));
          return rows.map((r) => ({ ...r }));
        },
      }),
    }),
  }),
  transaction: async (fn) => fn(db),
};

vi.mock("@/server/guard/log", () => ({ logGuardEvent }));
vi.mock("@/server/jobs/queue", () => ({ cancelQueued }));
vi.mock("@/server/trips", () => ({ listTripsForContact: vi.fn(async () => []) }));
vi.mock("@/server/agenda/service", () => ({ cancelBooking }));
vi.mock("node:fs/promises", () => ({ unlink }));
vi.mock("@/server/whatsapp/media", () => ({
  mediaFilePath: (org: string, id: string) => `/m/${org}/${id}`,
}));

import { exportContact, purgeContact, setOptOut } from "@/server/contacts/privacy";

const FUTURE = new Date(Date.now() + 86_400_000);

function seed() {
  const names = [
    "contact", "lead", "leadStageEvent", "conversation", "message", "offeredSlot",
    "booking", "adAttribution", "conversionEvent", "turnDecision", "agentJob",
    "guardEvent", "mediaAsset",
  ];
  for (const n of names) tables[n] = [];
  const org = "org_1";
  for (const [k, other] of [["a", false], ["b", true]] as const) {
    void other;
    tables.contact!.push({ id: `ct_${k}`, organizationId: org, optedOutAt: null, optedOutSource: null });
    tables.lead!.push({ id: `ld_${k}`, organizationId: org, contactId: `ct_${k}` });
    tables.leadStageEvent!.push({ id: `ev_${k}`, organizationId: org, contactId: `ct_${k}` });
    tables.conversation!.push({ id: `cv_${k}`, organizationId: org, contactId: `ct_${k}`, isTest: false });
    tables.conversation!.push({ id: `cvt_${k}`, organizationId: org, contactId: `ct_${k}`, isTest: true });
    tables.mediaAsset!.push({ id: `ma_${k}`, organizationId: org });
    tables.message!.push({ id: `m1_${k}`, organizationId: org, conversationId: `cv_${k}`, mediaAssetId: `ma_${k}` });
    tables.message!.push({ id: `m2_${k}`, organizationId: org, conversationId: `cvt_${k}`, mediaAssetId: null });
    tables.offeredSlot!.push({ id: `os_${k}`, organizationId: org, conversationId: `cv_${k}` });
    tables.booking!.push({ id: `bk_${k}`, organizationId: org, contactId: `ct_${k}`, status: "agendada", scheduledAt: FUTURE, isTest: false });
    tables.adAttribution!.push({ id: `aa_${k}`, organizationId: org, contactId: `ct_${k}`, conversationId: `cv_${k}` });
    tables.conversionEvent!.push({ id: `ce_${k}`, organizationId: org, conversationId: `cv_${k}` });
    tables.turnDecision!.push({ id: `td_${k}`, organizationId: org, conversationId: `cv_${k}` });
    tables.agentJob!.push({ id: `aj_${k}`, organizationId: org, conversationId: `cv_${k}` });
    tables.guardEvent!.push({ id: `ge_${k}`, organizationId: org, conversationId: `cv_${k}` });
  }
}

const OWNED = [
  "lead", "leadStageEvent", "conversation", "message", "offeredSlot", "booking",
  "adAttribution", "conversionEvent", "turnDecision", "agentJob", "guardEvent",
];

function countFor(k: string) {
  const out: Record<string, number> = {};
  for (const n of OWNED) {
    out[n] = tables[n]!.filter((r) => String(r.id).endsWith(`_${k}`) || String(r.id).endsWith(`_${k}`)).length;
  }
  return out;
}

describe("privacidad del contacto", () => {
  beforeEach(() => {
    seed();
    logGuardEvent.mockClear();
    cancelQueued.mockClear();
    cancelBooking.mockReset();
    cancelBooking.mockResolvedValue(undefined);
    unlink.mockReset();
    unlink.mockResolvedValue(undefined);
  });

  it("purgeContact de otra empresa devuelve null y no borra nada", async () => {
    const before = JSON.stringify(tables);
    expect(await purgeContact("org_2", "ct_a")).toBeNull();
    expect(JSON.stringify(tables)).toBe(before);
    expect(cancelQueued).not.toHaveBeenCalled();
    expect(logGuardEvent).not.toHaveBeenCalled();
  });

  it("purgeContact borra todo del contacto y respeta al vecino", async () => {
    const neighbour = countFor("b");
    const res = await purgeContact("org_1", "ct_a");
    expect(res).toEqual({ conversations: 2, messages: 2, media: 1, bookingsCancelled: 1 });

    expect(tables.contact!.map((r) => r.id)).toEqual(["ct_b"]);
    expect(tables.mediaAsset!.map((r) => r.id)).toEqual(["ma_b"]);
    for (const n of OWNED) {
      expect(tables[n]!.some((r) => String(r.id).endsWith("_a")), n).toBe(false);
    }
    expect(countFor("b")).toEqual(neighbour);

    expect(unlink).toHaveBeenCalledWith("/m/org_1/ma_a");
    expect(cancelQueued).toHaveBeenCalledWith("agent_turn", "cv_a");
    expect(cancelQueued).toHaveBeenCalledWith("agent_typing", "cv_a");
    expect(cancelBooking).toHaveBeenCalledWith({ organizationId: "org_1", bookingId: "bk_a" });
  });

  it("un adjunto compartido con otro contacto sobrevive (fila y archivo)", async () => {
    tables.message!.push({ id: "m3_b", organizationId: "org_1", conversationId: "cv_b", mediaAssetId: "ma_a" });
    const res = await purgeContact("org_1", "ct_a");
    expect(res?.media).toBe(0);
    expect(tables.mediaAsset!.map((r) => r.id).sort()).toEqual(["ma_a", "ma_b"]);
    expect(unlink).not.toHaveBeenCalled();
    expect(tables.contact!.map((r) => r.id)).toEqual(["ct_b"]);
  });

  it("si la transacción falla no se borra ningún archivo", async () => {
    const spy = vi.spyOn(db, "transaction").mockRejectedValueOnce(new Error("tx caída"));
    await expect(purgeContact("org_1", "ct_a")).rejects.toThrow("tx caída");
    expect(unlink).not.toHaveBeenCalled();
    expect(logGuardEvent).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it("registra el evento sin datos personales", async () => {
    await purgeContact("org_1", "ct_a");
    expect(logGuardEvent).toHaveBeenCalledWith({
      organizationId: "org_1",
      kind: "purge",
      applied: true,
      detail: { conversations: 2, messages: 2, media: 1 },
    });
    expect(JSON.stringify(logGuardEvent.mock.calls)).not.toContain("ct_a");
  });

  it("sigue si el conector falla o el archivo ya no existe", async () => {
    cancelBooking.mockRejectedValue(new Error("zoom caído"));
    unlink.mockRejectedValue(Object.assign(new Error("x"), { code: "ENOENT" }));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const res = await purgeContact("org_1", "ct_a");
    expect(res?.bookingsCancelled).toBe(0);
    expect(tables.contact!.map((r) => r.id)).toEqual(["ct_b"]);
    expect(warn.mock.calls.some((c) => String(c[0]).startsWith("[privacidad]"))).toBe(true);
    warn.mockRestore();
  });

  it("exportContact no incluye conversaciones is_test y es null si no es de la empresa", async () => {
    expect(await exportContact("org_2", "ct_a")).toBeNull();
    // exportContact lee columnas de fecha; el contacto semilla las necesita.
    const c = tables.contact![0]!;
    Object.assign(c, {
      channel: "whatsapp", waIdentity: "52", phone: null, name: "A", notes: null,
      ficha: null, source: null, archivedAt: null, createdAt: new Date(), updatedAt: new Date(),
    });
    for (const m of tables.message!) Object.assign(m, { direction: "in", type: "text", text: "hola", transcript: null, status: "sent", origin: "ai", createdAt: new Date() });
    for (const cv of tables.conversation!) Object.assign(cv, { channel: "whatsapp", createdAt: new Date() });
    for (const b of tables.booking!) Object.assign(b, { kind: "session", modality: null, durationMinutes: 30, meetingLink: null, notes: null, createdAt: new Date() });
    for (const a of tables.mediaAsset!) Object.assign(a, { kind: "image", mimeType: "image/png", fileName: null });

    const out = await exportContact("org_1", "ct_a");
    expect(out).not.toBeNull();
    expect(out!.conversations.map((c) => c.id)).toEqual(["cv_a"]);
    expect(out!.conversations[0]!.messages).toHaveLength(1);
    expect(out!.media).toEqual([
      { id: "ma_a", kind: "image", mimeType: "image/png", fileName: null, url: "/api/media/ma_a" },
    ]);
    expect(out!.bookings).toHaveLength(1);
  });

  it("setOptOut ida y vuelta", async () => {
    const on = await setOptOut("org_1", "ct_a", true);
    expect(on?.optedOutAt).toEqual(expect.any(String));
    expect(tables.contact![0]).toMatchObject({ optedOutSource: "manual" });
    expect(logGuardEvent).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: "optout", rule: "manual", applied: true })
    );
    const off = await setOptOut("org_1", "ct_a", false);
    expect(off).toEqual({ optedOutAt: null });
    expect(tables.contact![0]).toMatchObject({ optedOutAt: null, optedOutSource: null });
    expect(await setOptOut("org_2", "ct_a", true)).toBeNull();
  });
});
