import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 023 paso 9 — Cada marca reporta a su propio dataset: la marca sale de la
 * conversación y con ella los ajustes de anuncios y la WABA.
 */

const sent: { datasetId: string; wabaId: string }[] = [];
const askedBrands: (string | undefined)[] = [];

vi.mock("@/lib/db", () => ({
  getDb: () => ({
    insert: () => ({
      values: () => ({
        onConflictDoNothing: () => ({
          returning: () => Promise.resolve([{ id: "cve_1" }]),
        }),
      }),
    }),
    update: () => ({ set: () => ({ where: () => Promise.resolve() }) }),
  }),
  schema: { conversionEvent: {} },
}));

vi.mock("@/server/brands", () => ({
  brandOfConversation: async (conversationId: string) => ({
    brandId: conversationId === "cv_dos" ? "br_dos" : "br_uno",
  }),
}));

vi.mock("@/server/attribution/store", () => ({
  getAttributionForConversation: async () => ({ id: "ada_1", ctwaClid: "clid" }),
}));

vi.mock("@/server/attribution/settings", () => ({
  getCapiSettings: async (_org: string, brandId?: string) => {
    askedBrands.push(brandId);
    return brandId === "br_sin"
      ? null
      : { datasetId: `ds-${brandId}`, token: "tok" };
  },
}));

vi.mock("@/server/whatsapp/credentials", () => ({
  getCredentialsByBrand: async (_org: string, brandId: string) => ({
    wabaId: `waba-${brandId}`,
  }),
}));

vi.mock("@/lib/meta/capi", () => ({
  sendBusinessMessagingEvent: async (input: {
    datasetId: string;
    event: { wabaId: string };
  }) => {
    sent.push({ datasetId: input.datasetId, wabaId: input.event.wabaId });
    return { fbTraceId: "trace" };
  },
}));

beforeEach(() => {
  sent.length = 0;
  askedBrands.length = 0;
});

describe("emitConversion por marca", () => {
  it("usa el dataset y la WABA de la marca de cada conversación", async () => {
    const { emitConversion } = await import("@/server/attribution/conversions");

    expect(await emitConversion("org_1", "cv_uno", "Purchase")).toBe("sent");
    expect(await emitConversion("org_1", "cv_dos", "Purchase")).toBe("sent");

    expect(askedBrands).toEqual(["br_uno", "br_dos"]);
    expect(sent).toEqual([
      { datasetId: "ds-br_uno", wabaId: "waba-br_uno" },
      { datasetId: "ds-br_dos", wabaId: "waba-br_dos" },
    ]);
  });
});
