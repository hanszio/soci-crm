import { desc, eq, gt, ilike, inArray, isNotNull, isNull, lt, ne, notInArray, or, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import { assistantCanReach, RELATION_LABEL, type ContactRelation } from "@/lib/relations";
import { redactSecrets } from "@/server/contacts/client-file";
import { sendText } from "@/server/inbox/send";
import { brandTransport } from "@/server/waweb/transport";

/**
 * 029 — Asistente personal: lo que un agente externo (Hermes, Claude…) puede
 * hacer con los chats de WhatsApp Web de una marca a través del MCP de Soci.
 * Lee, redacta y envía por la misma cola que la extensión ya ejecuta. Los
 * chats de familia y los bloqueados no existen para el asistente, y todo
 * envío a un contacto sin «envío directo» espera el «sí» de la persona.
 * Guía: docs/asistente-mcp.md.
 */

export type AssistantAuth = { organizationId: string; brandId: string; tokenId: string };

export class AssistantError extends Error {
  constructor(
    readonly code: "not_found" | "not_channel" | "expired" | "invalid",
    message: string
  ) {
    super(message);
    this.name = "AssistantError";
  }
}

/** Un borrador sin confirmar vence: un «sí» de mañana no debe mandar el texto de hoy. */
export const DRAFT_TTL_MS = 15 * 60_000;
/** La extensión reclama la cola cada pocos segundos; sin señal en este margen está apagada. */
const EXTENSION_ONLINE_MS = 2 * 60_000;
export const MAX_TEXT = 2000;

const HIDDEN: ContactRelation[] = ["familia", "bloqueado"];

/** Qué hace `enviar_mensaje` con un contacto. Pura, para las pruebas. */
export function sendPolicy(contact: { relation: ContactRelation | null; assistantDirect: boolean }):
  | "oculto"
  | "directo"
  | "confirmar" {
  if (!assistantCanReach(contact.relation)) return "oculto";
  return contact.assistantDirect ? "directo" : "confirmar";
}

/** Últimos dígitos del teléfono: bastan para distinguir dos «Juan» sin exponer el número. */
export function phoneHint(phone: string | null): string | null {
  const digits = phone?.replace(/\D/g, "") ?? "";
  return digits.length >= 4 ? `…${digits.slice(-4)}` : null;
}

function visibleContact() {
  return or(isNull(schema.contact.relation), notInArray(schema.contact.relation, HIDDEN));
}

/** La conversación real (no de prueba) de la marca con ese contacto, si el asistente puede verla. */
export async function reachableConversation(auth: AssistantAuth, contactId: string) {
  const [row] = await getDb()
    .select({ contact: schema.contact, conversationId: schema.conversation.id })
    .from(schema.conversation)
    .innerJoin(schema.contact, eq(schema.conversation.contactId, schema.contact.id))
    .where(
      scoped(
        schema.conversation.organizationId,
        auth.organizationId,
        eq(schema.conversation.brandId, auth.brandId),
        eq(schema.conversation.isTest, false),
        eq(schema.conversation.contactId, contactId),
        visibleContact()
      )
    )
    .limit(1);
  if (!row) throw new AssistantError("not_found", "No encontré ese contacto en los chats de la marca");
  return row;
}

function contactView(c: typeof schema.contact.$inferSelect, lastMessageAt: Date | null) {
  return {
    contacto_id: c.id,
    nombre: c.name ?? "Sin nombre",
    telefono: phoneHint(c.phone),
    relacion: c.relation ? RELATION_LABEL[c.relation] : null,
    envio_directo: c.assistantDirect,
    ultimo_mensaje: lastMessageAt?.toISOString() ?? null,
  };
}

/** Busca por nombre o por dígitos del teléfono entre los chats de la marca. */
export async function searchContacts(auth: AssistantAuth, query: string, limit = 8) {
  const q = query.trim().slice(0, 80);
  if (!q) throw new AssistantError("invalid", "Dime un nombre o parte del número");
  const digits = q.replace(/\D/g, "");
  const pattern = `%${q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
  const rows = await getDb()
    .select({ contact: schema.contact, lastMessageAt: schema.conversation.lastMessageAt })
    .from(schema.conversation)
    .innerJoin(schema.contact, eq(schema.conversation.contactId, schema.contact.id))
    .where(
      scoped(
        schema.conversation.organizationId,
        auth.organizationId,
        eq(schema.conversation.brandId, auth.brandId),
        eq(schema.conversation.isTest, false),
        visibleContact(),
        digits.length >= 4
          ? or(ilike(schema.contact.name, pattern), sql`${schema.contact.phone} like ${`%${digits}%`}`)
          : ilike(schema.contact.name, pattern)
      )
    )
    .orderBy(sql`${schema.conversation.lastMessageAt} desc nulls last`)
    .limit(Math.min(Math.max(limit, 1), 20));
  return rows.map((r) => contactView(r.contact, r.lastMessageAt));
}

/** Chats con movimiento reciente; `pendientes` = el último mensaje es del contacto. */
export async function recentChats(auth: AssistantAuth, opts: { limit?: number; pendientes?: boolean } = {}) {
  const limit = Math.min(Math.max(opts.limit ?? 10, 1), 30);
  const lastDir = sql<string | null>`(select m.direction from message m where m.conversation_id = ${schema.conversation.id} order by m.created_at desc limit 1)`;
  const lastText = sql<string | null>`(select m.text from message m where m.conversation_id = ${schema.conversation.id} order by m.created_at desc limit 1)`;
  const rows = await getDb()
    .select({
      contact: schema.contact,
      lastMessageAt: schema.conversation.lastMessageAt,
      unread: schema.conversation.unreadCount,
      lastDir,
      lastText,
    })
    .from(schema.conversation)
    .innerJoin(schema.contact, eq(schema.conversation.contactId, schema.contact.id))
    .where(
      scoped(
        schema.conversation.organizationId,
        auth.organizationId,
        eq(schema.conversation.brandId, auth.brandId),
        eq(schema.conversation.isTest, false),
        isNotNull(schema.conversation.lastMessageAt),
        visibleContact(),
        opts.pendientes ? sql`${lastDir} = 'in'` : undefined
      )
    )
    .orderBy(desc(schema.conversation.lastMessageAt))
    .limit(limit);
  return rows.map((r) => ({
    ...contactView(r.contact, r.lastMessageAt),
    sin_leer: r.unread,
    ultimo_de: r.lastDir === "in" ? "contacto" : "yo",
    ultimo_texto: r.lastText ? redactSecrets(r.lastText).slice(0, 200) : null,
  }));
}

/** Los últimos mensajes del chat, del más viejo al más nuevo, con los secretos tachados. */
export async function readChat(auth: AssistantAuth, contactId: string, limit = 20) {
  const { contact, conversationId } = await reachableConversation(auth, contactId);
  const rows = await getDb()
    .select({
      direction: schema.message.direction,
      text: schema.message.text,
      transcript: schema.message.transcript,
      status: schema.message.status,
      at: sql<Date>`coalesce(${schema.message.waTimestamp}, ${schema.message.createdAt})`,
    })
    .from(schema.message)
    .where(scoped(schema.message.organizationId, auth.organizationId, eq(schema.message.conversationId, conversationId)))
    .orderBy(desc(schema.message.createdAt))
    .limit(Math.min(Math.max(limit, 1), 60));
  return {
    contacto: contactView(contact, null),
    mensajes: rows.reverse().map((m) => ({
      de: m.direction === "in" ? "contacto" : "yo",
      cuando: new Date(m.at).toISOString(),
      texto: redactSecrets((m.text ?? m.transcript ?? "").trim()) || "[sin texto]",
      ...(m.direction === "out" ? { estado: m.status } : {}),
    })),
  };
}

export type SendOutcome =
  | { estado: "en_cola"; mensaje_id: string; contacto: string; extension_conectada: boolean }
  | { estado: "requiere_confirmacion"; borrador_id: string; contacto: string; texto: string; vence: string };

function cleanText(raw: string): string {
  const text = raw.replace(/\r\n/g, "\n").trim();
  if (!text) throw new AssistantError("invalid", "El mensaje está vacío");
  if (text.length > MAX_TEXT) throw new AssistantError("invalid", `El mensaje pasa de ${MAX_TEXT} caracteres`);
  return text;
}

async function assertWebChannel(auth: AssistantAuth): Promise<void> {
  if ((await brandTransport(auth.organizationId, auth.brandId)) !== "web") {
    throw new AssistantError("not_channel", "La marca no atiende por WhatsApp Web: el asistente no puede enviar");
  }
}

/** ¿Alguna extensión de la marca (otra que este token) reclamó la cola hace poco? */
export async function extensionOnline(auth: AssistantAuth): Promise<boolean> {
  const [row] = await getDb()
    .select({ id: schema.waWebToken.id })
    .from(schema.waWebToken)
    .where(
      scoped(
        schema.waWebToken.organizationId,
        auth.organizationId,
        eq(schema.waWebToken.brandId, auth.brandId),
        ne(schema.waWebToken.id, auth.tokenId),
        isNull(schema.waWebToken.revokedAt),
        gt(schema.waWebToken.lastUsedAt, new Date(Date.now() - EXTENSION_ONLINE_MS))
      )
    )
    .limit(1);
  return Boolean(row);
}

/**
 * Envía, o deja el texto esperando confirmación. Con «envío directo» va a la
 * cola en el acto; si no, devuelve un borrador que solo sale con
 * `confirmSend` dentro de `DRAFT_TTL_MS`.
 */
export async function sendMessage(auth: AssistantAuth, contactId: string, raw: string): Promise<SendOutcome> {
  const text = cleanText(raw);
  await assertWebChannel(auth);
  const { contact, conversationId } = await reachableConversation(auth, contactId);
  const name = contact.name ?? "el contacto";
  if (sendPolicy(contact) === "directo") {
    const { messageId } = await sendText({ conversationId, organizationId: auth.organizationId, text });
    return { estado: "en_cola", mensaje_id: messageId, contacto: name, extension_conectada: await extensionOnline(auth) };
  }
  const expiresAt = new Date(Date.now() + DRAFT_TTL_MS);
  const id = newId("assistantDraft");
  await getDb().insert(schema.assistantDraft).values({
    id,
    organizationId: auth.organizationId,
    brandId: auth.brandId,
    conversationId,
    tokenId: auth.tokenId,
    text,
    expiresAt,
  });
  return { estado: "requiere_confirmacion", borrador_id: id, contacto: name, texto: text, vence: expiresAt.toISOString() };
}

/** Manda un borrador pendiente. Dos confirmaciones del mismo borrador envían una sola vez. */
export async function confirmSend(auth: AssistantAuth, draftId: string) {
  await assertWebChannel(auth);
  const d = schema.assistantDraft;
  const [draft] = await getDb()
    .update(d)
    .set({ status: "enviado" })
    .where(
      scoped(
        d.organizationId,
        auth.organizationId,
        eq(d.brandId, auth.brandId),
        eq(d.id, draftId),
        eq(d.status, "pendiente"),
        gt(d.expiresAt, new Date())
      )
    )
    .returning();
  if (!draft) {
    const [existing] = await getDb()
      .select({ status: d.status, messageId: d.messageId })
      .from(d)
      .where(scoped(d.organizationId, auth.organizationId, eq(d.brandId, auth.brandId), eq(d.id, draftId)))
      .limit(1);
    if (!existing) throw new AssistantError("not_found", "Ese borrador no existe");
    if (existing.status === "enviado" && existing.messageId) {
      return { estado: "en_cola" as const, mensaje_id: existing.messageId, repetido: true };
    }
    throw new AssistantError("expired", "El borrador venció o se descartó: vuelve a pedirlo");
  }
  // El contacto pudo pasar a familia o bloqueado mientras esperaba el «sí».
  const [conv] = await getDb()
    .select({ contactId: schema.conversation.contactId })
    .from(schema.conversation)
    .where(scoped(schema.conversation.organizationId, auth.organizationId, eq(schema.conversation.id, draft.conversationId)))
    .limit(1);
  try {
    await reachableConversation(auth, conv?.contactId ?? "");
  } catch (err) {
    await getDb().update(d).set({ status: "descartado" }).where(eq(d.id, draft.id));
    throw err;
  }
  const { messageId } = await sendText({ conversationId: draft.conversationId, organizationId: auth.organizationId, text: draft.text });
  await getDb().update(d).set({ messageId }).where(eq(d.id, draft.id));
  return { estado: "en_cola" as const, mensaje_id: messageId, extension_conectada: await extensionOnline(auth) };
}

export async function discardDraft(auth: AssistantAuth, draftId: string) {
  const d = schema.assistantDraft;
  const rows = await getDb()
    .update(d)
    .set({ status: "descartado" })
    .where(scoped(d.organizationId, auth.organizationId, eq(d.brandId, auth.brandId), eq(d.id, draftId), eq(d.status, "pendiente")))
    .returning({ id: d.id });
  if (!rows.length) throw new AssistantError("not_found", "No hay un borrador pendiente con ese id");
  return { estado: "descartado" as const };
}

const STATUS_LABEL = { pending: "en_cola", sent: "enviado", delivered: "entregado", read: "leido", failed: "fallido" } as const;

/** Cómo va un envío del asistente y si la extensión está encendida para ejecutarlo. */
export async function messageStatus(auth: AssistantAuth, messageId: string) {
  const [row] = await getDb()
    .select({ status: schema.message.status, error: schema.message.error })
    .from(schema.message)
    .innerJoin(schema.conversation, eq(schema.message.conversationId, schema.conversation.id))
    .where(
      scoped(
        schema.message.organizationId,
        auth.organizationId,
        eq(schema.message.id, messageId),
        eq(schema.conversation.brandId, auth.brandId),
        eq(schema.message.direction, "out")
      )
    )
    .limit(1);
  if (!row) throw new AssistantError("not_found", "No encontré ese envío");
  return {
    estado: STATUS_LABEL[row.status],
    error: row.error,
    extension_conectada: await extensionOnline(auth),
  };
}

/** Borradores vencidos: se marcan descartados para que no queden colgando. */
export async function expireDrafts(organizationId: string): Promise<number> {
  const d = schema.assistantDraft;
  const rows = await getDb()
    .update(d)
    .set({ status: "descartado" })
    .where(scoped(d.organizationId, organizationId, eq(d.status, "pendiente"), lt(d.expiresAt, new Date())))
    .returning({ id: d.id });
  return rows.length;
}

/** Ejemplos del estilo de la persona: lo que escribió a mano (no la IA) en la marca. */
export async function styleSamples(auth: AssistantAuth, limit = 40): Promise<string[]> {
  const rows = await getDb()
    .select({ text: schema.message.text })
    .from(schema.message)
    .innerJoin(schema.conversation, eq(schema.message.conversationId, schema.conversation.id))
    .innerJoin(schema.contact, eq(schema.conversation.contactId, schema.contact.id))
    .where(
      scoped(
        schema.message.organizationId,
        auth.organizationId,
        eq(schema.conversation.brandId, auth.brandId),
        eq(schema.conversation.isTest, false),
        eq(schema.message.direction, "out"),
        eq(schema.message.aiGenerated, false),
        inArray(schema.message.origin, ["manual", "operator"]),
        visibleContact(),
        sql`length(${schema.message.text}) between 3 and 280`
      )
    )
    .orderBy(desc(schema.message.createdAt))
    .limit(limit);
  return rows.map((r) => redactSecrets(r.text ?? "").trim()).filter(Boolean);
}

