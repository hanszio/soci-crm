import { describe, expect, it } from "vitest";
import {
  buildConversationSet,
  conversationPatchSchema,
} from "@/server/inbox/queries";

const NOW = new Date("2026-01-01T00:00:00Z");

describe("PATCH de conversación — «No es publicidad» (020)", () => {
  it("spam:false limpia la marca y deja la exención", () => {
    expect(buildConversationSet({ spam: false }, NOW)).toEqual({
      updatedAt: NOW,
      spamAt: null,
      spamRule: null,
      spamExempt: true,
    });
  });

  it("no acepta spam:true (marcar a mano queda fuera)", () => {
    expect(conversationPatchSchema.safeParse({ spam: true }).success).toBe(false);
    expect(conversationPatchSchema.safeParse({ spam: false }).success).toBe(true);
  });

  it("sin spam no toca las columnas de publicidad", () => {
    const set = buildConversationSet({ markRead: true, aiEnabled: false }, NOW);
    expect(set).toEqual({ updatedAt: NOW, aiEnabled: false, unreadCount: 0 });
    expect("spamExempt" in set).toBe(false);
  });

  it("conserva el comportamiento previo de reactivate", () => {
    expect(buildConversationSet({ reactivate: true }, NOW)).toEqual({
      updatedAt: NOW,
      handoffAt: null,
      handoffReason: null,
      // 030: el reporte del traspaso se va con él.
      handoffSummary: null,
      aiEnabled: true,
    });
  });
});
