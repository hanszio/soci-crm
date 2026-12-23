import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  stages: [] as { id: string; name: string; kind: string }[],
  selects: 0,
  inserts: [] as { table: unknown; rows: Record<string, unknown>[] }[],
}));

vi.mock("@/lib/db", async () => {
  const schema = await import("@/lib/db/schema");
  const db = {
    select: () => {
      state.selects++;
      return { from: () => ({ where: () => ({ limit: async () => state.stages }) }) };
    },
    insert: (table: unknown) => ({
      values: async (rows: Record<string, unknown>[]) => {
        state.inserts.push({ table, rows });
      },
    }),
  };
  return { schema, getDb: () => db };
});

import { leadStageEvent } from "@/lib/db/schema";
import { recordLeadsCreated } from "@/server/leads/stage-history";

const leads = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `ld_${i}`, contactId: `ct_${i}` }));

describe("recordLeadsCreated", () => {
  beforeEach(() => {
    state.stages = [{ id: "stg_1", name: "Nuevo", kind: "open" }];
    state.selects = 0;
    state.inserts = [];
  });

  it("anota un evento de nacimiento por lead, en un solo INSERT", async () => {
    const occurredAt = new Date("2026-12-22T17:00:00Z");
    await recordLeadsCreated({
      organizationId: "org_1",
      stageId: "stg_1",
      leads: leads(2),
      occurredAt,
      actorUserId: "u_1",
      source: "dueno",
    });
    expect(state.inserts).toHaveLength(1);
    expect(state.inserts[0]!.table).toBe(leadStageEvent);
    const rows = state.inserts[0]!.rows;
    expect(rows.map((r) => [r.leadId, r.contactId])).toEqual([
      ["ld_0", "ct_0"],
      ["ld_1", "ct_1"],
    ]);
    expect(new Set(rows.map((r) => r.id)).size).toBe(2);
    expect(rows[0]).toMatchObject({
      organizationId: "org_1",
      fromStageId: null,
      fromStageName: null,
      toStageId: "stg_1",
      toStageName: "Nuevo",
      toStageKind: "open",
      occurredAt,
      actorUserId: "u_1",
      source: "dueno",
      approximate: false,
      lossReason: null,
    });
  });

  it("parte las cargas grandes sin perder ni repetir leads, leyendo la etapa una vez", async () => {
    await recordLeadsCreated({ organizationId: "org_1", stageId: "stg_1", leads: leads(2500) });
    expect(state.inserts.map((i) => i.rows.length)).toEqual([1000, 1000, 500]);
    expect(new Set(state.inserts.flatMap((i) => i.rows.map((r) => r.leadId))).size).toBe(2500);
    expect(state.selects).toBe(1);
    expect(state.inserts[0]!.rows[0]).toMatchObject({ source: "sistema", actorUserId: null });
  });

  it("sin leads no consulta, y sin etapa en la empresa no escribe", async () => {
    await recordLeadsCreated({ organizationId: "org_1", stageId: "stg_1", leads: [] });
    expect(state.selects).toBe(0);
    state.stages = [];
    await recordLeadsCreated({ organizationId: "org_1", stageId: "stg_x", leads: leads(1) });
    expect(state.inserts).toEqual([]);
  });
});
