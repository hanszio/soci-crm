import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 020 (FR-6) — Con la baja puesta, el agente y las plantillas no escriben al
 * contacto; un operador que escribe a mano sí puede. Mismo patrón que
 * `send-sandbox.test.ts`: Graph y la base simulados.
 */

const graphRequest = vi.fn();

vi.mock("@/lib/meta/client", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/meta/client")>();
  return { ...original, graphRequest };
});

vi.mock("@/server/whatsapp/credentials", () => ({
  getCredentialsByBrand: async () => ({
    organizationId: "org_1",
    brandId: "br_1",
    phoneNumberId: "pn_1",
    token: "tok",
    status: "active",
  }),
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

function row(optedOutAt: Date | null) {
  return [
    {
      conversation: {
        id: "cv_1",
        organizationId: "org_1",
        brandId: "br_1",
        isTest: false,
        channel: "whatsapp",
        lastInboundAt: new Date(),
      },
      contact: { id: "ct_1", phone: "5215511111111", waUserId: null, waIdentity: "525511111111", optedOutAt },
    },
  ];
}

describe("baja del contacto en el sender (020)", () => {
  beforeEach(() => {
    graphRequest.mockReset();
    graphRequest.mockResolvedValue({ messages: [{ id: "wamid.ok" }] });
    selectRows.length = 0;
  });

  it("el agente (texto) se rechaza con opted_out y NO llama a Graph", async () => {
    selectRows.push(row(new Date()));
    const { sendText } = await import("@/server/inbox/send");
    await expect(
      sendText({ conversationId: "cv_1", organizationId: "org_1", text: "hola", aiGenerated: true })
    ).rejects.toMatchObject({ name: "SendError", code: "opted_out" });
    expect(graphRequest).not.toHaveBeenCalled();
  });

  it("el agente (adjunto) se rechaza con opted_out y NO llama a Graph", async () => {
    selectRows.push(row(new Date()));
    const { sendMediaMessage } = await import("@/server/inbox/send");
    await expect(
      sendMediaMessage({
        conversationId: "cv_1",
        organizationId: "org_1",
        file: { data: Buffer.from("%PDF-1.4"), mimeType: "application/pdf", fileName: "a.pdf" },
        aiGenerated: true,
      })
    ).rejects.toMatchObject({ code: "opted_out" });
    expect(graphRequest).not.toHaveBeenCalled();
  });

  it("la plantilla se rechaza con opted_out", async () => {
    selectRows.push([{ optedOutAt: new Date() }]);
    const { assertTemplateAllowed } = await import("@/server/inbox/send");
    await expect(assertTemplateAllowed("cv_1", "org_1")).rejects.toMatchObject({ code: "opted_out" });
  });

  it("la plantilla pasa sin baja", async () => {
    selectRows.push([{ optedOutAt: null }]);
    const { assertTemplateAllowed } = await import("@/server/inbox/send");
    await expect(assertTemplateAllowed("cv_1", "org_1")).resolves.toBeUndefined();
  });

  it("el operador a mano sí pasa aunque haya baja", async () => {
    selectRows.push(row(new Date()));
    const { sendText } = await import("@/server/inbox/send");
    await expect(
      sendText({ conversationId: "cv_1", organizationId: "org_1", text: "hola, le escribe Ana" })
    ).resolves.toMatchObject({ messageId: expect.any(String) });
    expect(graphRequest).toHaveBeenCalledTimes(1);
  });

  it("el agente pasa si no hay baja", async () => {
    selectRows.push(row(null));
    const { sendText } = await import("@/server/inbox/send");
    await expect(
      sendText({ conversationId: "cv_1", organizationId: "org_1", text: "hola", aiGenerated: true })
    ).resolves.toMatchObject({ messageId: expect.any(String) });
    expect(graphRequest).toHaveBeenCalledTimes(1);
  });
});
