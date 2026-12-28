import { createHash } from "node:crypto";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import { runAgentTurnExclusive } from "@/server/ai/pipeline";
import { listActiveItems } from "@/server/catalog/items";
import { MIRROR_PREFIX } from "@/server/waweb/mirror-identity";
import { handoffTopic, type HandoffTopic } from "@/server/guard/handoff-topic";

/**
 * Espejo de un chat de WhatsApp Web. La extensión manda la transcripción; aquí
 * se copia a una conversación `is_test` (el sandbox del Laboratorio) y se corre
 * el turno REAL del agente. El sandbox garantiza que nada llegue a Meta: lo que
 * el agente responde se guarda y se le devuelve a la extensión.
 */

export const replySchema = z.object({
  chatKey: z.string().min(1).max(200),
  chatTitle: z.string().trim().max(120),
  phone: z.string().max(40).optional(),
  messages: z
    .array(
      z.object({
        dir: z.enum(["in", "out"]),
        text: z.string().trim().min(1).max(4000),
        at: z.string().max(60).optional(),
      })
    )
    .min(1)
    .max(30),
});
export type ReplyInput = z.infer<typeof replySchema>;

type Turn = { dir: "in" | "out"; text: string };
/** `ai`: sugerencia del agente; pudo no enviarse nunca, o enviarse editada. */
export type StoredTurn = Turn & { ai?: boolean };

export type MirrorFile = { id: string; title: string; url: string };
export type MirrorReply = {
  replies: { text: string }[];
  files: MirrorFile[];
  /** 030 — `summary`: el reporte para quien sigue (null si no hay). */
  /** `topic`: de qué trata, para la notificación de la extensión. */
  handoff: { reason: string; summary: string | null; topic: HandoffTopic } | null;
  conversationId: string;
};

/** Cuántos mensajes guardados se miran para encontrar el solapamiento. */
const STORED_WINDOW = 200;

export { isWaWebMirror } from "@/server/waweb/mirror-identity";

/** Un contacto por marca y chat; la clave del chat no queda en claro. */
export function mirrorIdentity(brandId: string, chatKey: string): string {
  const hash = createHash("sha256").update(`${brandId}:${chatKey}`).digest("hex");
  return `${MIRROR_PREFIX}${hash.slice(0, 32)}`;
}

/**
 * Teléfono del espejo, con `+` delante. No es cosmético: la ingesta de Meta y
 * la importación de leads buscan contactos por `phone` exacto en solo dígitos,
 * y sin el `+` el espejo suplantaría al contacto real de ese número. El agente
 * sigue deduciendo el país, porque ahí se ignora lo que no es dígito.
 */
export function mirrorPhone(raw: string | undefined): string | null {
  return raw && /^\d{8,15}$/.test(raw) ? `+${raw}` : null;
}

/**
 * Compara el espejo con la transcripción, que es la verdad: lo que se ve en
 * WhatsApp Web. Busca el prefijo más largo de `incoming` que coincide con el
 * final de `stored`; las sugerencias del agente (`ai`) son opcionales, porque
 * el humano pudo no enviarlas o editarlas.
 *
 * - `fresh`: lo que hay que insertar.
 * - `unsent`: sugerencias que hay que borrar, porque el chat siguió y no están
 *   en él. Sin nada nuevo (un reintento) queda vacío: aún pueden enviarse. Sin
 *   ningún punto en común también, porque no hay cómo saber si se enviaron.
 */
export function reconcile<S extends StoredTurn, T extends Turn>(
  stored: S[],
  incoming: T[]
): { fresh: T[]; unsent: S[] } {
  const same = (s: S, m: T) => s.dir === m.dir && s.text.trim() === m.text.trim();
  // reach[i][j]: los primeros j de `incoming` coinciden con el final de los
  // primeros i de `stored`.
  const reach: boolean[][] = [[true, ...incoming.map(() => false)]];
  stored.forEach((s, i) => {
    const prev = reach[i]!;
    reach.push(
      prev.map(
        (skip, j) => j === 0 || (same(s, incoming[j - 1]!) && prev[j - 1]!) || (s.ai === true && skip)
      )
    );
  });
  const common = reach[stored.length]!.lastIndexOf(true);
  const fresh = incoming.slice(common);

  const unsent: S[] = [];
  if (fresh.length > 0) {
    // Se recorre la coincidencia hacia atrás, hasta el primer mensaje común.
    for (let i = stored.length, j = common; j > 0; i--) {
      const s = stored[i - 1]!;
      if (same(s, incoming[j - 1]!) && reach[i - 1]![j - 1]!) j--;
      else unsent.unshift(s);
    }
  }
  return { fresh, unsent };
}

/**
 * Separa lo que dijo el agente en textos y archivos. El sandbox deja un envío
 * de catálogo como `[archivo: <título>] <caption>`; el marcador nunca sale como
 * texto, aunque el archivo ya no esté en el catálogo.
 */
export function splitReplies(
  texts: string[],
  items: { id: string; title: string }[]
): { replies: { text: string }[]; files: MirrorFile[] } {
  const replies: { text: string }[] = [];
  const files: MirrorFile[] = [];
  for (const text of texts) {
    let rest = text;
    if (text.startsWith("[archivo: ")) {
      // Por prefijo y no por expresión regular: un título puede llevar «]».
      const item = items
        .filter((it) => text.startsWith(`[archivo: ${it.title}]`))
        .sort((a, b) => b.title.length - a.title.length)[0];
      if (item) {
        files.push({ id: item.id, title: item.title, url: `/api/waweb/files/${item.id}` });
        rest = text.slice(`[archivo: ${item.title}]`.length);
      } else {
        rest = text.replace(/^\[archivo: [^\]]*\]/, "");
      }
    }
    if (rest.trim()) replies.push({ text: rest.trim() });
  }
  return { replies, files };
}

type Auth = { organizationId: string; brandId: string };

/** Corre el turno para el chat recibido. `"busy"` si ya hay uno en curso. */
export async function replyForChat(auth: Auth, input: ReplyInput): Promise<MirrorReply | "busy"> {
  const conversationId = await syncMirror(auth, input);
  if (input.messages[input.messages.length - 1]!.dir !== "in") {
    return { replies: [], files: [], handoff: null, conversationId };
  }

  // Un reintento de lo ya contestado devuelve lo mismo, sin otro turno.
  let texts = await repliesAfterLastInbound(auth.organizationId, conversationId);
  if (texts.length === 0) {
    if ((await runAgentTurnExclusive(conversationId)) === "busy") return "busy";
    texts = await repliesAfterLastInbound(auth.organizationId, conversationId);
  }

  const items = texts.some((t) => t.startsWith("[archivo: "))
    ? await listActiveItems(auth.organizationId, auth.brandId)
    : [];
  return {
    ...splitReplies(texts, items),
    handoff: await takeHandoff(
      auth.organizationId,
      conversationId,
      input.messages.filter((m) => m.dir === "in").map((m) => m.text)
    ),
    conversationId,
  };
}

/** Deja el espejo igual al chat recibido y devuelve su conversación. */
async function syncMirror(auth: Auth, input: ReplyInput): Promise<string> {
  const { organizationId, brandId } = auth;
  const waIdentity = mirrorIdentity(brandId, input.chatKey);
  return getDb().transaction(async (tx) => {
    await tx
      .insert(schema.contact)
      .values({
        id: newId("contact"),
        organizationId,
        waIdentity,
        phone: mirrorPhone(input.phone),
        name: input.chatTitle || "Chat de WhatsApp Web",
        // Archivado, como en el Laboratorio: no sale en listas ni crea leads.
        archivedAt: new Date(),
      })
      .onConflictDoNothing({
        target: [schema.contact.organizationId, schema.contact.channel, schema.contact.waIdentity],
      });
    // El candado pone en fila dos pedidos del mismo chat: sin él crearían dos
    // conversaciones o guardarían dos veces los mismos mensajes.
    const [contact] = await tx
      .select({ id: schema.contact.id })
      .from(schema.contact)
      .where(
        scoped(
          schema.contact.organizationId,
          organizationId,
          eq(schema.contact.channel, "whatsapp"),
          eq(schema.contact.waIdentity, waIdentity)
        )
      )
      .limit(1)
      .for("update");
    if (!contact) throw new Error("contacto espejo no encontrado tras crearlo");

    const [existing] = await tx
      .select({ id: schema.conversation.id })
      .from(schema.conversation)
      .where(
        scoped(
          schema.conversation.organizationId,
          organizationId,
          eq(schema.conversation.contactId, contact.id),
          eq(schema.conversation.brandId, brandId),
          eq(schema.conversation.isTest, true)
        )
      )
      .limit(1);
    const conversationId = existing?.id ?? newId("conversation");
    if (!existing) {
      await tx.insert(schema.conversation).values({
        id: conversationId,
        organizationId,
        brandId,
        contactId: contact.id,
        isTest: true,
        aiEnabled: true,
      });
    }

    const stored = await tx
      .select({
        id: schema.message.id,
        dir: schema.message.direction,
        text: schema.message.text,
        ai: schema.message.aiGenerated,
      })
      .from(schema.message)
      .where(ofConversation(organizationId, conversationId))
      .orderBy(desc(schema.message.createdAt))
      .limit(STORED_WINDOW);
    const { fresh, unsent } = reconcile(
      stored.reverse().map((m) => ({ ...m, text: m.text ?? "" })),
      input.messages
    );
    if (fresh.length === 0) return conversationId;
    if (unsent.length > 0) {
      await tx.delete(schema.message).where(
        scoped(
          schema.message.organizationId,
          organizationId,
          eq(schema.message.conversationId, conversationId),
          // Solo sugerencias: lo que escribió una persona no se borra nunca.
          eq(schema.message.aiGenerated, true),
          inArray(schema.message.id, unsent.map((m) => m.id))
        )
      );
    }

    const now = new Date();
    await tx.insert(schema.message).values(
      fresh.map((m, i) => ({
        id: newId("message"),
        organizationId,
        conversationId,
        type: "text",
        text: m.text,
        waTimestamp: now,
        // Reloj de la base (el mismo de las respuestas del agente) y un
        // microsegundo entre mensajes: el historial se ordena por esta columna.
        createdAt: sql`now() - ${fresh.length - 1 - i}::int * interval '1 microsecond'`,
        ...(m.dir === "in"
          ? { direction: "in" as const, status: "delivered" as const }
          : {
              direction: "out" as const,
              status: "sent" as const,
              origin: "manual" as const,
              aiGenerated: false,
            }),
      }))
    );
    if (fresh.some((m) => m.dir === "in")) {
      await tx
        .update(schema.conversation)
        .set({
          lastInboundAt: now,
          lastMessageAt: now,
          updatedAt: now,
          // Un traspaso que quedó de un pedido cortado callaría al agente.
          handoffAt: null,
          handoffReason: null,
        })
        .where(ownConversation(organizationId, conversationId));
    }
    return conversationId;
  });
}

function ofConversation(organizationId: string, conversationId: string) {
  return scoped(
    schema.message.organizationId,
    organizationId,
    and(eq(schema.message.conversationId, conversationId), eq(schema.message.type, "text"))
  );
}

function ownConversation(organizationId: string, conversationId: string) {
  return scoped(
    schema.conversation.organizationId,
    organizationId,
    eq(schema.conversation.id, conversationId)
  );
}

/** Lo que dijo el agente después del último mensaje del cliente, en orden. */
async function repliesAfterLastInbound(
  organizationId: string,
  conversationId: string
): Promise<string[]> {
  const rows = await getDb()
    .select({
      dir: schema.message.direction,
      text: schema.message.text,
      ai: schema.message.aiGenerated,
    })
    .from(schema.message)
    .where(ofConversation(organizationId, conversationId))
    .orderBy(desc(schema.message.createdAt))
    .limit(STORED_WINDOW);
  const lastIn = rows.findIndex((m) => m.dir === "in");
  return rows
    .slice(0, lastIn === -1 ? 0 : lastIn)
    .reverse()
    .flatMap((m) => (m.ai && m.text ? [m.text] : []));
}

/**
 * Devuelve el traspaso y lo limpia: en WhatsApp Web la persona ya está frente
 * al chat, y el próximo pedido tiene que volver a correr el agente.
 */
async function takeHandoff(
  organizationId: string,
  conversationId: string,
  customerTexts: string[] = []
): Promise<{ reason: string; summary: string | null; topic: HandoffTopic } | null> {
  const db = getDb();
  const own = ownConversation(organizationId, conversationId);
  const [row] = await db
    .select({
      at: schema.conversation.handoffAt,
      reason: schema.conversation.handoffReason,
      summary: schema.conversation.handoffSummary,
    })
    .from(schema.conversation)
    .where(own)
    .limit(1);
  if (!row?.at) return null;
  await db
    .update(schema.conversation)
    .set({ handoffAt: null, handoffReason: null, updatedAt: new Date() })
    .where(own);
  const reason = row.reason ?? "modelo";
  const summary = row.summary ?? null;
  return { reason, summary, topic: handoffTopic(reason, [summary ?? "", ...customerTexts.slice(-4)].join("\n")) };
}
