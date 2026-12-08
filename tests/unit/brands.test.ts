import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";

/** 023 — la puerta de marcas: aislamiento por empresa y reglas de archivado. */

/** Filas que devolverá cada `select`, en orden. */
let results: unknown[][] = [];
const wheres: SQL[] = [];
const updates: Record<string, unknown>[] = [];

vi.mock("@/lib/db", async () => ({
  schema: await vi.importActual("@/lib/db/schema"),
  getDb: () => ({
    select: () => ({
      from: () => ({
        where: (w: SQL) => {
          wheres.push(w);
          return { limit: () => Promise.resolve(results.shift() ?? []) };
        },
      }),
    }),
    update: () => ({
      set: (v: Record<string, unknown>) => {
        updates.push(v);
        return { where: () => Promise.resolve() };
      },
    }),
  }),
}));

import {
  archiveBrand,
  brandOfConversation,
  getBrand,
} from "@/server/brands";

beforeEach(() => {
  results = [];
  wheres.length = 0;
  updates.length = 0;
});

describe("marcas", () => {
  it("getBrand con una marca de otra empresa lanza", async () => {
    results = [[]];
    await expect(getBrand("org_a", "br_de_b")).rejects.toMatchObject({
      name: "BrandError",
      code: "not_found",
    });
    // la consulta filtra por empresa además de por id
    const { params } = new PgDialect().sqlToQuery(wheres[0]!);
    expect(params).toEqual(["org_a", "br_de_b"]);
  });

  it("archiveBrand de la marca por defecto lanza", async () => {
    results = [[{ id: "br_1", isDefault: true }]];
    await expect(archiveBrand("org_a", "br_1")).rejects.toMatchObject({
      code: "is_default",
    });
    expect(updates).toHaveLength(0);
  });

  it("archiveBrand con número conectado lanza", async () => {
    results = [[{ id: "br_2", isDefault: false }], [{ id: "mc_1" }]];
    await expect(archiveBrand("org_a", "br_2")).rejects.toMatchObject({
      code: "has_number",
    });
    expect(updates).toHaveLength(0);
  });

  it("archiveBrand sin número marca archivedAt", async () => {
    results = [[{ id: "br_2", isDefault: false }], []];
    await archiveBrand("org_a", "br_2");
    expect(updates[0]?.archivedAt).toBeInstanceOf(Date);
  });

  it("brandOfConversation sin marca cae en la de por defecto", async () => {
    results = [
      [{ organizationId: "org_a", brandId: null }],
      [{ id: "br_def" }],
    ];
    await expect(brandOfConversation("cv_1")).resolves.toEqual({
      organizationId: "org_a",
      brandId: "br_def",
    });
  });
});
