import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";

/**
 * 028 — Transporte de WhatsApp de una marca y la cola de salida de las que
 * atienden por WhatsApp Web. Sin dependencias de la ingesta ni del envío, para
 * que ambos lo usen sin ciclos.
 */

export type WhatsappTransport = "api" | "web";

export async function brandTransport(organizationId: string, brandId: string | null): Promise<WhatsappTransport> {
  if (!brandId) return "api";
  const [row] = await getDb()
    .select({ transport: schema.brand.whatsappTransport })
    .from(schema.brand)
    .where(scoped(schema.brand.organizationId, organizationId, eq(schema.brand.id, brandId)))
    .limit(1);
  return row?.transport ?? "api";
}

/** Pone en la cola un mensaje ya guardado (estado `pending`). */
export async function enqueueWebSend(input: {
  organizationId: string;
  brandId: string;
  conversationId: string;
  messageId: string;
  kind: "text" | "file";
  text: string | null;
  mediaAssetId?: string | null;
}): Promise<void> {
  await getDb()
    .insert(schema.waWebOutbox)
    .values({
      id: newId("waWebOutbox"),
      organizationId: input.organizationId,
      brandId: input.brandId,
      conversationId: input.conversationId,
      messageId: input.messageId,
      kind: input.kind,
      text: input.text,
      mediaAssetId: input.mediaAssetId ?? null,
    })
    .onConflictDoNothing({ target: [schema.waWebOutbox.messageId] });
}

/**
 * Al pasar una marca a WhatsApp Web, el automático se apaga en todas sus
 * conversaciones: el número es el de una persona y ahí escriben clientes,
 * amigos y familia. Se enciende chat por chat.
 */
export async function pauseBrandConversations(organizationId: string, brandId: string): Promise<number> {
  const rows = await getDb()
    .update(schema.conversation)
    .set({ aiEnabled: false, updatedAt: new Date() })
    .where(
      scoped(
        schema.conversation.organizationId,
        organizationId,
        and(
          eq(schema.conversation.brandId, brandId),
          eq(schema.conversation.isTest, false),
          eq(schema.conversation.aiEnabled, true)
        )
      )
    )
    .returning({ id: schema.conversation.id });
  return rows.length;
}
