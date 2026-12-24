import { and, asc, eq, gt, inArray, lt, or, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { publish } from "@/server/events/bus";
import type { ResolvedIdentity } from "@/server/inbox/identity";
import { ingestInboundMessage, recordManualOutbound } from "@/server/inbox/ingest";

/**
 * 028 — WhatsApp Web como canal de Soci. Una marca con transporte `web` no
 * habla con Meta: lo que entra lo manda la extensión (`ingestFromExtension`)
 * y lo que sale queda en `waweb_outbox` hasta que la extensión lo envía y lo
 * reporta. Contrato: specs/028-waweb-canal/contrato.md.
 */

export { brandTransport, enqueueWebSend, type WhatsappTransport } from "@/server/waweb/transport";

export const OUTBOX_LEASE_MS = 2 * 60_000;
export const OUTBOX_MAX_ATTEMPTS = 3;
/** Un envío propio que WhatsApp Web vuelve a mostrar llega dentro de este margen. */
const SELF_ECHO_MS = 10 * 60_000;

/* ---------------- Entrada ---------------- */

const MESSAGE_TYPES = ["text", "image", "video", "audio", "document", "sticker", "other"] as const;

export const inboxSchema = z.object({
  messages: z
    .array(
      z.object({
        waId: z.string().min(1).max(200),
        chatId: z.string().min(1).max(100),
        phone: z.string().max(20).nullish(),
        name: z.string().max(120).nullish(),
        fromMe: z.boolean(),
        type: z.enum(MESSAGE_TYPES),
        text: z.string().max(4000).nullish(),
        at: z.number().int().positive(),
      })
    )
    .min(1)
    .max(50),
});
export type InboxInput = z.infer<typeof inboxSchema>;
type InboxMessage = InboxInput["messages"][number];

const TYPE_LABEL: Record<Exclude<(typeof MESSAGE_TYPES)[number], "text">, string> = {
  image: "Imagen",
  video: "Video",
  audio: "Audio",
  document: "Documento",
  sticker: "Sticker",
  other: "Adjunto",
};

/** Solo chats individuales: grupos, estados y canales no son conversaciones de un cliente. */
export function isPersonalChat(chatId: string): boolean {
  return /^[0-9]{5,20}@(c\.us|lid)$/.test(chatId);
}

/** Identidad del contacto: el teléfono (como el historial importado) o, sin él, el id `@lid`. */
export function identityFor(msg: Pick<InboxMessage, "chatId" | "phone" | "name">): ResolvedIdentity | null {
  const fromPhone = msg.phone?.replace(/\D/g, "") ?? "";
  const [user, server] = msg.chatId.split("@");
  const digits = fromPhone || (server === "c.us" ? (user ?? "") : "");
  if (digits.length >= 6) {
    return { identity: digits, phone: digits, waUserId: null, profileName: msg.name ?? null };
  }
  if (server === "lid" && user) {
    return { identity: `lid:${user}`, phone: null, waUserId: null, profileName: msg.name ?? null };
  }
  return null;
}

/** El texto que ve Soci: los adjuntos llegan como su tipo y su pie (el archivo se queda en el teléfono). */
export function textFor(msg: Pick<InboxMessage, "type" | "text">): string | null {
  const text = msg.text?.trim() || null;
  if (msg.type === "text") return text;
  const label = `[${TYPE_LABEL[msg.type]}]`;
  return text ? `${label} ${text}` : label;
}

export type InboxResult = { accepted: number; duplicated: number; skipped: number };

export async function ingestFromExtension(
  auth: { organizationId: string; brandId: string },
  input: InboxInput
): Promise<InboxResult> {
  const result: InboxResult = { accepted: 0, duplicated: 0, skipped: 0 };
  for (const msg of input.messages) {
    const identity = isPersonalChat(msg.chatId) ? identityFor(msg) : null;
    const text = textFor(msg);
    if (!identity || (msg.type === "text" && !text)) {
      result.skipped++;
      continue;
    }
    const waMessageId = `waweb:${msg.waId}`;
    const timestamp = String(msg.at);
    if (!msg.fromMe) {
      const isNew = await ingestInboundMessage({
        organizationId: auth.organizationId,
        brandId: auth.brandId,
        identity,
        waMessageId,
        type: "text",
        text,
        timestamp,
        threadRef: msg.chatId,
      });
      if (isNew) result.accepted++;
      else result.duplicated++;
      continue;
    }
    // Lo que la propia extensión envió (cola o campaña) no es «Hans escribió
    // a mano»: no se duplica ni pausa la IA.
    if (await isOwnOutboxSend(auth, identity, text)) {
      result.duplicated++;
      continue;
    }
    const fromCampaign = await isCampaignSend(auth, identity, text);
    const isNew = await recordManualOutbound({
      organizationId: auth.organizationId,
      brandId: auth.brandId,
      identity,
      waMessageId,
      type: "text",
      text,
      timestamp,
      threadRef: msg.chatId,
      origin: fromCampaign ? "operator" : "manual",
      pause: !fromCampaign,
    });
    if (isNew) result.accepted++;
    else result.duplicated++;
  }
  return result;
}

async function contactIdFor(organizationId: string, identity: ResolvedIdentity): Promise<string | null> {
  const [row] = await getDb()
    .select({ id: schema.contact.id })
    .from(schema.contact)
    .where(
      scoped(
        schema.contact.organizationId,
        organizationId,
        eq(schema.contact.channel, "whatsapp"),
        eq(schema.contact.waIdentity, identity.identity)
      )
    )
    .limit(1);
  return row?.id ?? null;
}

async function isOwnOutboxSend(
  auth: { organizationId: string; brandId: string },
  identity: ResolvedIdentity,
  text: string | null
): Promise<boolean> {
  if (!text) return false;
  const contactId = await contactIdFor(auth.organizationId, identity);
  if (!contactId) return false;
  const since = new Date(Date.now() - SELF_ECHO_MS);
  const [row] = await getDb()
    .select({ id: schema.waWebOutbox.id })
    .from(schema.waWebOutbox)
    .innerJoin(schema.conversation, eq(schema.waWebOutbox.conversationId, schema.conversation.id))
    .where(
      scoped(
        schema.waWebOutbox.organizationId,
        auth.organizationId,
        eq(schema.waWebOutbox.brandId, auth.brandId),
        eq(schema.conversation.contactId, contactId),
        inArray(schema.waWebOutbox.status, ["tomado", "enviado"]),
        eq(schema.waWebOutbox.text, text),
        gt(schema.waWebOutbox.createdAt, since)
      )
    )
    .limit(1);
  return Boolean(row);
}

async function isCampaignSend(
  auth: { organizationId: string; brandId: string },
  identity: ResolvedIdentity,
  text: string | null
): Promise<boolean> {
  if (!text || !identity.phone) return false;
  const r = schema.waWebCampaignRecipient;
  const [row] = await getDb()
    .select({ id: r.id })
    .from(r)
    .where(
      scoped(
        r.organizationId,
        auth.organizationId,
        eq(r.brandId, auth.brandId),
        eq(r.phone, identity.phone),
        inArray(r.status, ["en_curso", "enviado"]),
        eq(r.renderedText, text)
      )
    )
    .limit(1);
  return Boolean(row);
}

/* ---------------- Salida ---------------- */

export type OutboxItem = {
  id: string;
  chatId: string | null;
  phone: string | null;
  type: "text" | "file";
  text: string | null;
  file: { id: string; fileName: string; mimeType: string } | null;
};

type Auth = { organizationId: string; brandId: string; tokenId: string };

/**
 * Toma hasta `max` envíos de la marca del token con arriendo. Lo tomado y no
 * reportado vuelve a la cola al vencer; tras `OUTBOX_MAX_ATTEMPTS` queda
 * fallido para que una persona lo vea.
 */
export async function claimOutbox(auth: Auth, max: number): Promise<OutboxItem[]> {
  const db = getDb();
  const o = schema.waWebOutbox;
  const now = new Date();
  const ids = await db.transaction(async (tx) => {
    const exhausted = await tx
      .update(o)
      .set({ status: "fallido", error: "La extensión no confirmó el envío", leaseUntil: null })
      .where(
        scoped(
          o.organizationId,
          auth.organizationId,
          eq(o.brandId, auth.brandId),
          eq(o.status, "tomado"),
          lt(o.leaseUntil, now),
          sql`${o.attempts} >= ${OUTBOX_MAX_ATTEMPTS}`
        )
      )
      .returning({ messageId: o.messageId, conversationId: o.conversationId });
    for (const row of exhausted) {
      await markMessage(tx, auth.organizationId, row, "failed", "La extensión no confirmó el envío");
    }

    const rows = await tx
      .select({ id: o.id })
      .from(o)
      .where(
        scoped(
          o.organizationId,
          auth.organizationId,
          eq(o.brandId, auth.brandId),
          or(eq(o.status, "pendiente"), and(eq(o.status, "tomado"), lt(o.leaseUntil, now)))
        )
      )
      .orderBy(asc(o.createdAt))
      .limit(max)
      .for("update", { skipLocked: true });
    if (rows.length === 0) return [];
    await tx
      .update(o)
      .set({
        status: "tomado",
        claimedByToken: auth.tokenId,
        leaseUntil: new Date(now.getTime() + OUTBOX_LEASE_MS),
        attempts: sql`${o.attempts} + 1`,
      })
      .where(inArray(o.id, rows.map((r) => r.id)));
    return rows.map((r) => r.id);
  });
  if (ids.length === 0) return [];

  const rows = await db
    .select({ item: o, contact: schema.contact, conversation: schema.conversation, media: schema.mediaAsset })
    .from(o)
    .innerJoin(schema.conversation, eq(o.conversationId, schema.conversation.id))
    .innerJoin(schema.contact, eq(schema.conversation.contactId, schema.contact.id))
    .leftJoin(schema.mediaAsset, eq(o.mediaAssetId, schema.mediaAsset.id))
    .where(scoped(o.organizationId, auth.organizationId, inArray(o.id, ids)))
    .orderBy(asc(o.createdAt));
  return rows.map(({ item, contact, conversation, media }) => ({
    id: item.id,
    chatId: conversation.channelThreadRef ?? null,
    phone: contact.phone ? `+${contact.phone.replace(/\D/g, "")}` : null,
    type: item.kind,
    text: item.text,
    file:
      item.kind === "file" && media
        ? { id: item.id, fileName: media.fileName ?? "archivo", mimeType: media.mimeType ?? "application/octet-stream" }
        : null,
  }));
}

export const reportSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("sent"), waId: z.string().min(1).max(200) }),
  z.object({ status: z.literal("failed"), reason: z.string().max(200).nullish() }),
]);
export type OutboxReport = z.infer<typeof reportSchema>;

export class OutboxError extends Error {
  constructor(
    readonly code: "not_found" | "not_yours",
    message: string
  ) {
    super(message);
    this.name = "OutboxError";
  }
}

type Tx = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

async function markMessage(
  tx: Tx,
  organizationId: string,
  row: { messageId: string; conversationId: string },
  status: "sent" | "failed",
  error: string | null,
  waMessageId?: string
): Promise<void> {
  await tx
    .update(schema.message)
    .set({ status, error, ...(waMessageId ? { waMessageId } : {}) })
    .where(scoped(schema.message.organizationId, organizationId, eq(schema.message.id, row.messageId)));
  publish(organizationId, {
    type: "message.status",
    data: { conversationId: row.conversationId, messageId: row.messageId, status, error },
  });
}

/** Resultado de un envío tomado por este token. Repetir el mismo reporte no hace nada. */
export async function reportOutbox(auth: Auth, id: string, report: OutboxReport): Promise<{ status: string }> {
  const o = schema.waWebOutbox;
  return getDb().transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(o)
      .where(scoped(o.organizationId, auth.organizationId, eq(o.brandId, auth.brandId), eq(o.id, id)))
      .for("update")
      .limit(1);
    if (!row) throw new OutboxError("not_found", "El envío no existe");
    if (row.status === "enviado" || row.status === "fallido") return { status: row.status };
    if (row.claimedByToken !== auth.tokenId) throw new OutboxError("not_yours", "El envío lo tomó otra extensión");

    if (report.status === "sent") {
      await tx
        .update(o)
        .set({ status: "enviado", waId: report.waId, sentAt: new Date(), leaseUntil: null, error: null })
        .where(eq(o.id, id));
      const waMessageId = `waweb:${report.waId}`;
      // Si WhatsApp Web ya lo devolvió como mensaje propio, esa fila es este
      // mismo envío: se borra para no verlo dos veces.
      await tx
        .delete(schema.message)
        .where(
          scoped(
            schema.message.organizationId,
            auth.organizationId,
            eq(schema.message.waMessageId, waMessageId),
            sql`${schema.message.id} <> ${row.messageId}`
          )
        );
      await markMessage(tx, auth.organizationId, row, "sent", null, waMessageId);
      return { status: "enviado" };
    }
    const reason = report.reason?.trim() || "WhatsApp Web no pudo enviarlo";
    await tx.update(o).set({ status: "fallido", error: reason, leaseUntil: null }).where(eq(o.id, id));
    await markMessage(tx, auth.organizationId, row, "failed", reason);
    return { status: "fallido" };
  });
}

/** El archivo de un envío tomado por la marca del token (para que la extensión lo adjunte). */
export async function outboxFile(
  auth: { organizationId: string; brandId: string },
  id: string
): Promise<{ assetId: string; fileName: string; mimeType: string } | null> {
  const o = schema.waWebOutbox;
  const [row] = await getDb()
    .select({ media: schema.mediaAsset })
    .from(o)
    .innerJoin(schema.mediaAsset, eq(o.mediaAssetId, schema.mediaAsset.id))
    .where(scoped(o.organizationId, auth.organizationId, eq(o.brandId, auth.brandId), eq(o.id, id)))
    .limit(1);
  if (!row) return null;
  return {
    assetId: row.media.id,
    fileName: row.media.fileName ?? "archivo",
    mimeType: row.media.mimeType ?? "application/octet-stream",
  };
}
