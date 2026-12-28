import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 023 — El envío sale por el número de la marca de la conversación y nunca
 * cae al de otra marca: una conversación de la marca A con número conectado
 * solo en la marca B termina en `not_connected` sin tocar Graph.
 */

const graphRequest = vi.fn();

vi.mock("@/lib/meta/client", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/meta/client")>();
  return { ...original, graphRequest };
});

const CREDS_B = {
  id: "cred_b",
  organizationId: "org_1",
  brandId: "br_B",
  wabaId: "waba_b",
  phoneNumberId: "pn_b",
  displayPhoneNumber: null,
  verifiedName: null,
  status: "connected",
  token: "tok_b",
};

const getCredentialsByBrand = vi.fn(async (_org: string, brandId: string) =>
  brandId === "br_B" ? CREDS_B : null
);

vi.mock("@/server/whatsapp/credentials", () => ({
  getCredentialsByBrand,
  markReconnectRequired: async () => {},
}));

vi.mock("@/server/events/bus", () => ({ publish: () => {} }));
// 028: estas marcas salen por la API de Meta, no por WhatsApp Web.
vi.mock("@/server/waweb/transport", () => ({ brandTransport: async () => "api", enqueueWebSend: async () => {} }));

function makeChain(rows: unknown[]) {
  const chain: Record<string, unknown> = {};
  for (const m of ["from", "innerJoin", "where", "orderBy"]) {
    chain[m] = () => chain;
  }
  chain.limit = () => Promise.resolve(rows);
  return chain;
}

const selectRows: unknown[][] = [];

vi.mock("@/lib/db", () => ({
  getDb: () => ({
    select: () => makeChain(selectRows.shift() ?? []),
    insert: () => ({
      values: (v: Record<string, unknown>) => ({
        returning: async () => [{ ...v, createdAt: new Date(), waTimestamp: null }],
      }),
    }),
    update: () => ({ set: () => ({ where: async () => [] }) }),
  }),
  schema: {
    conversation: { contactId: "contactId", id: "id", organizationId: "organizationId" },
    contact: { id: "id", optedOutAt: "optedOutAt" },
    message: {},
  },
}));

function row(brandId: string | null) {
  return [
    {
      conversation: {
        id: "cv_1",
        organizationId: "org_1",
        brandId,
        isTest: false,
        channel: "whatsapp",
        lastInboundAt: new Date(),
      },
      contact: {
        id: "ct_1",
        phone: "5215511111111",
        waUserId: null,
        waIdentity: "525511111111",
        optedOutAt: null,
      },
    },
  ];
}

describe("envío por marca (023)", () => {
  beforeEach(() => {
    graphRequest.mockReset();
    graphRequest.mockResolvedValue({ messages: [{ id: "wamid.ok" }] });
    getCredentialsByBrand.mockClear();
    selectRows.length = 0;
  });

  it("conversación de la marca A con número solo en B: not_connected y sin Graph", async () => {
    selectRows.push(row("br_A"));
    const { sendText } = await import("@/server/inbox/send");
    await expect(
      sendText({ conversationId: "cv_1", organizationId: "org_1", text: "hola" })
    ).rejects.toMatchObject({ name: "SendError", code: "not_connected" });
    expect(getCredentialsByBrand).toHaveBeenCalledWith("org_1", "br_A");
    expect(getCredentialsByBrand).not.toHaveBeenCalledWith("org_1", "br_B");
    expect(graphRequest).not.toHaveBeenCalled();
  });

  it("conversación sin marca: not_connected y sin Graph", async () => {
    selectRows.push(row(null));
    const { sendText } = await import("@/server/inbox/send");
    await expect(
      sendText({ conversationId: "cv_1", organizationId: "org_1", text: "hola" })
    ).rejects.toMatchObject({ code: "not_connected" });
    expect(getCredentialsByBrand).not.toHaveBeenCalled();
    expect(graphRequest).not.toHaveBeenCalled();
  });

  it("conversación de la marca B sale por el número de B", async () => {
    selectRows.push(row("br_B"));
    const { sendText } = await import("@/server/inbox/send");
    await expect(
      sendText({ conversationId: "cv_1", organizationId: "org_1", text: "hola" })
    ).resolves.toMatchObject({ messageId: expect.any(String) });
    expect(graphRequest).toHaveBeenCalledTimes(1);
    expect(graphRequest.mock.calls[0]?.[0]).toBe("pn_b/messages");
  });
});
