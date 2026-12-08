import { describe, expect, it } from "vitest";
import { getTableColumns } from "drizzle-orm";
import { newId } from "@/lib/db/ids";
import {
  agentProfile,
  brand,
  conversation,
  lead,
  memberBrand,
  metaCredentials,
} from "@/lib/db/schema";

/** 023 — marcas: ids con prefijo propio y `brand_id` en las tablas núcleo. */
describe("esquema de marcas", () => {
  it("newId('brand') usa el prefijo br_ y newId('memberBrand') mb_", () => {
    expect(newId("brand")).toMatch(/^br_[0-9a-z]{20}$/);
    expect(newId("memberBrand")).toMatch(/^mb_[0-9a-z]{20}$/);
  });

  it.each([
    ["conversation", conversation],
    ["lead", lead],
    ["metaCredentials", metaCredentials],
    ["agentProfile", agentProfile],
  ] as const)("%s tiene la columna brandId (brand_id, NOT NULL desde 0024)", (_n, table) => {
    const cols = getTableColumns(table);
    expect(cols).toHaveProperty("brandId");
    expect(cols.brandId.name).toBe("brand_id");
    expect(cols.brandId.notNull).toBe(true);
  });

  it("brand y member_brand llevan organization_id NOT NULL", () => {
    expect(getTableColumns(brand).organizationId.notNull).toBe(true);
    expect(getTableColumns(memberBrand).organizationId.notNull).toBe(true);
  });
});
