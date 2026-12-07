import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/env", () => ({
  getEnv: () => ({ META_GRAPH_BASE_URL: "https://graph.test", META_GRAPH_API_VERSION: "v25.0" }),
}));
vi.mock("@/lib/db", () => ({ getDb: () => ({}), schema: {} }));
vi.mock("@/server/inbox/ingest", () => ({
  attachHistoryMedia: vi.fn(),
  importHistoryThread: vi.fn(),
  // Solo para saber si el adjunto se pasó: id del archivo o null.
  mediaInputFrom: (m: { type: string; image?: { id?: string } }) =>
    m.type === "image" && m.image?.id ? { kind: "image", waMediaId: m.image.id } : null,
}));

import {
  HISTORY_DECLINED_CODE,
  historyStatus,
  parseAccountUpdate,
  parseHistoryValue,
  parseStateSyncValue,
  requestSmbAppData,
} from "@/lib/meta/coexistence";
import { historyDirection, threadIdentity, toImportMessage } from "@/server/whatsapp/coexistence";

/** `value` de un webhook `history` con la forma de la referencia de Meta. */
function historyValue(threads: unknown[], metadata = { phase: 0, chunk_order: 1, progress: 55 }) {
  return {
    messaging_product: "whatsapp",
    metadata: { display_phone_number: "15550001111", phone_number_id: "PN-1" },
    history: [{ metadata, threads }],
  };
}

describe("026 — lectores de los webhooks de coexistencia", () => {
  it("history: chats, mensajes y avance", () => {
    const parsed = parseHistoryValue(
      historyValue([
        {
          id: "5215512345678",
          context: { wa_id: "5215512345678", user_id: "US.1" },
          messages: [
            {
              from: "5215512345678",
              from_user_id: "US.1",
              id: "wamid.h1",
              timestamp: "1739230955",
              type: "text",
              text: { body: "hola" },
              history_context: { status: "READ" },
            },
            { from: "15550001111", id: "wamid.h2", timestamp: 1739231000, type: "text", text: { body: "¡hola!" } },
            { id: "sin-fecha", type: "text" },
          ],
        },
      ])
    );
    expect(parsed.phoneNumberId).toBe("PN-1");
    expect(parsed.chunks[0]?.progress).toBe(55);
    const thread = parsed.chunks[0]!.threads[0]!;
    expect(thread.waId).toBe("5215512345678");
    expect(thread.userId).toBe("US.1");
    expect(thread.messages.map((m) => m.id)).toEqual(["wamid.h1", "wamid.h2"]);
    // El timestamp numérico se normaliza a texto.
    expect(thread.messages[1]?.timestamp).toBe("1739231000");
    expect(parsed.skipped).toBe(1);
  });

  it("history: el aviso 2593109 (historial no compartido) se lee sin lanzar", () => {
    const parsed = parseHistoryValue({
      messaging_product: "whatsapp",
      metadata: { display_phone_number: "15550001111", phone_number_id: "PN-1" },
      history: [
        {
          errors: [
            {
              code: HISTORY_DECLINED_CODE,
              title: "History sync is turned off by the business from the WhatsApp Business App",
              message: "History sync is turned off by the business from the WhatsApp Business App",
              error_data: { details: "History sharing is turned off by the business" },
            },
          ],
        },
      ],
    });
    expect(parsed.chunks[0]?.errors[0]?.code).toBe(2593109);
    expect(parsed.chunks[0]?.threads).toEqual([]);
  });

  it("history: basura o campos raros no revientan", () => {
    expect(parseHistoryValue(null).chunks).toEqual([]);
    expect(parseHistoryValue({ history: "x" }).chunks).toEqual([]);
    expect(parseHistoryValue({ history: [{ threads: [42, { messages: "no" }] }] }).chunks[0]?.threads).toEqual([]);
  });

  it("history: el adjunto de un media_placeholder llega bajo value.messages", () => {
    const parsed = parseHistoryValue({
      metadata: { phone_number_id: "PN-1" },
      messages: [{ from: "5215512345678", id: "wamid.h9", timestamp: "1", type: "image", image: { id: "media-9" } }],
    });
    expect(parsed.mediaMessages[0]?.id).toBe("wamid.h9");
    expect((parsed.mediaMessages[0] as Record<string, unknown>).image).toEqual({ id: "media-9" });
  });

  it("smb_app_state_sync: add y remove; sin nombre en remove", () => {
    const parsed = parseStateSyncValue({
      metadata: { phone_number_id: "PN-1" },
      state_sync: [
        {
          type: "contact",
          contact: { full_name: "Ana Pérez", first_name: "Ana", phone_number: "+52 1 55 1234 5678", user_id: "US.1" },
          action: "add",
          metadata: { timestamp: "1739321024" },
        },
        { type: "contact", contact: { phone_number: "5215500000000" }, action: "remove", metadata: { timestamp: 1 } },
        { type: "otra-cosa", contact: {}, action: "add" },
        { type: "contact", action: "add" },
      ],
    });
    expect(parsed.phoneNumberId).toBe("PN-1");
    expect(parsed.contacts).toEqual([
      { action: "add", fullName: "Ana Pérez", phone: "5215512345678", userId: "US.1" },
      { action: "remove", fullName: null, phone: "5215500000000", userId: null },
    ]);
  });

  it("account_update: WABA de waba_info o de entry.id; otros eventos se ignoran", () => {
    expect(
      parseAccountUpdate("ENTRY", {
        event: "PARTNER_REMOVED",
        waba_info: { waba_id: "WABA-1", owner_business_id: "B" },
        disconnection_info: { reason: "PRIMARY_INACTIVITY", initiated_by: "SYSTEM" },
      })
    ).toEqual({ event: "PARTNER_REMOVED", wabaId: "WABA-1", reason: "PRIMARY_INACTIVITY", initiatedBy: "SYSTEM" });
    expect(parseAccountUpdate("WABA-2", { event: "ACCOUNT_OFFBOARDED" })?.wabaId).toBe("WABA-2");
    expect(parseAccountUpdate("WABA-2", { event: "ACCOUNT_RECONNECTED" })?.event).toBe("ACCOUNT_RECONNECTED");
    expect(parseAccountUpdate("WABA-2", { event: "VERIFIED_ACCOUNT" })).toBeNull();
  });

  it("estados del historial → estados del CRM", () => {
    expect(historyStatus("READ")).toBe("read");
    expect(historyStatus("PLAYED")).toBe("read");
    expect(historyStatus("DELIVERED")).toBe("delivered");
    expect(historyStatus("ERROR")).toBe("failed");
    expect(historyStatus("PENDING")).toBe("sent");
    expect(historyStatus(undefined)).toBe("sent");
  });
});

describe("026 — dirección e identidad de un chat del historial", () => {
  const msg = (over: Record<string, unknown>) =>
    ({ id: "w", timestamp: "1", type: "text", ...over }) as never;

  it("from_user_id = lo escribió el cliente", () => {
    expect(historyDirection(msg({ from: "15550001111", from_user_id: "US.1" }), "5215512345678", "15550001111")).toBe("in");
  });

  it("con el teléfono del cliente se compara contra él (521 → 52)", () => {
    expect(historyDirection(msg({ from: "5215512345678" }), "525512345678", null)).toBe("in");
    expect(historyDirection(msg({ from: "15550001111" }), "525512345678", null)).toBe("out");
  });

  it("sin teléfono del cliente se compara contra el número del negocio", () => {
    expect(historyDirection(msg({ from: "+1 555 000 1111" }), null, "15550001111")).toBe("out");
    expect(historyDirection(msg({ from: "5215512345678" }), null, "15550001111")).toBe("in");
  });

  it("identidad: teléfono normalizado, o BSUID, o nada", () => {
    expect(threadIdentity({ waId: "5215512345678", userId: "US.1", username: null, messages: [] })).toMatchObject({
      identity: "525512345678",
      phone: "525512345678",
      waUserId: "US.1",
    });
    expect(threadIdentity({ waId: null, userId: "US.2", username: "ana", messages: [] })).toMatchObject({
      identity: "bsuid:US.2",
      phone: null,
      profileName: "ana",
    });
    expect(threadIdentity({ waId: null, userId: null, username: null, messages: [] })).toBeNull();
  });

  it("un saliente lleva el estado del historial; un entrante, entregado; el adjunto pasa", () => {
    const out = toImportMessage(
      msg({ from: "15550001111", text: { body: "listo" }, history_context: { status: "READ" } }),
      "525512345678",
      "15550001111"
    );
    expect(out).toMatchObject({ direction: "out", status: "read", text: "listo", timestamp: "1", media: null });
    const inn = toImportMessage(
      msg({ from: "5215512345678", type: "image", image: { id: "media-1" }, history_context: { status: "READ" } }),
      "525512345678",
      "15550001111"
    );
    expect(inn).toMatchObject({ direction: "in", status: "delivered", media: { waMediaId: "media-1" } });
  });
});

describe("026 — cliente de smb_app_data", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("POST /<PHONE_NUMBER_ID>/smb_app_data con el sync_type y devuelve request_id", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ messaging_product: "whatsapp", request_id: "R1" })));
    vi.stubGlobal("fetch", fetchMock);
    const res = await requestSmbAppData("PN-1", "tok", "history");
    expect(res).toEqual({ requestId: "R1" });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://graph.test/v25.0/PN-1/smb_app_data");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ messaging_product: "whatsapp", sync_type: "history" });
  });

  it("un error de Meta se propaga como MetaApiError", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error: { message: "ya", code: 100 } }), { status: 400 }))
    );
    await expect(requestSmbAppData("PN-1", "tok", "smb_app_state_sync")).rejects.toMatchObject({ name: "MetaApiError", code: 100 });
  });
});

describe("026 — vigía: importar historial no tiene efectos de conversación en vivo", () => {
  it("importHistoryThread no llama al agente, ni a reglas, ni a leads, ni toca no leídos ni la ventana", () => {
    const src = readFileSync(path.resolve(import.meta.dirname, "../../src/server/inbox/ingest.ts"), "utf8");
    const start = src.indexOf("export async function importHistoryThread");
    const end = src.indexOf("\nexport ", start + 10);
    expect(start).toBeGreaterThan(-1);
    const body = src.slice(start, end);
    for (const forbidden of [
      "maybeRunAgentTurn(",
      "applyInboundRules(",
      "onLeadActivity(",
      "unreadCount",
      "lastInboundAt",
      "recordAttribution(",
    ]) {
      expect(body, forbidden).not.toContain(forbidden);
    }
  });
});
