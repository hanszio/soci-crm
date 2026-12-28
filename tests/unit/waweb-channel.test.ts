import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ getDb: () => ({}), schema: {} }));
vi.mock("@/server/inbox/ingest", () => ({ ingestInboundMessage: vi.fn(), recordManualOutbound: vi.fn() }));
vi.mock("@/server/events/bus", () => ({ publish: () => {} }));

const { identityFor, isPersonalChat, textFor, inboxSchema } = await import("@/server/waweb/channel");

describe("canal WhatsApp Web (028)", () => {
  it("solo chats individuales", () => {
    expect(isPersonalChat("51999888777@c.us")).toBe(true);
    expect(isPersonalChat("123456789012345@lid")).toBe(true);
    expect(isPersonalChat("120363000000000000@g.us")).toBe(false);
    expect(isPersonalChat("status@broadcast")).toBe(false);
    expect(isPersonalChat("120363@newsletter")).toBe(false);
  });

  it("la identidad es el teléfono, como el historial importado", () => {
    expect(identityFor({ chatId: "51999888777@c.us", phone: null, name: "Ana" })).toMatchObject({
      identity: "51999888777",
      phone: "51999888777",
      profileName: "Ana",
    });
    // @lid con teléfono conocido: cae en el mismo contacto.
    expect(identityFor({ chatId: "1234567@lid", phone: "+51 999 888 777", name: null })?.identity).toBe("51999888777");
    // @lid sin teléfono: identidad propia, sin inventar número.
    expect(identityFor({ chatId: "1234567@lid", phone: null, name: null })).toMatchObject({ identity: "lid:1234567", phone: null });
  });

  it("los adjuntos llegan como su tipo y su pie", () => {
    expect(textFor({ type: "text", text: "  hola " })).toBe("hola");
    expect(textFor({ type: "text", text: "" })).toBeNull();
    expect(textFor({ type: "image", text: "mira" })).toBe("[Imagen] mira");
    expect(textFor({ type: "audio", text: null })).toBe("[Audio]");
  });

  it("valida el lote", () => {
    const msg = { waId: "a", chatId: "51999888777@c.us", fromMe: false, type: "text", text: "x", at: 1 };
    expect(inboxSchema.safeParse({ messages: [msg] }).success).toBe(true);
    expect(inboxSchema.safeParse({ messages: [] }).success).toBe(false);
    expect(inboxSchema.safeParse({ messages: Array(51).fill(msg) }).success).toBe(false);
    expect(inboxSchema.safeParse({ messages: [{ ...msg, text: "x".repeat(4001) }] }).success).toBe(false);
  });
});
