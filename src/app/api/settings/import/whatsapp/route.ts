import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { forbidUnless, parseBody, withAuth } from "@/lib/api";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { normalizeMx } from "@/lib/meta/client";
import { CONTACT_RELATIONS } from "@/lib/relations";
import { getBrand, getDefaultBrand } from "@/server/brands";
import { importHistoryThread, type HistoryImportMessage } from "@/server/inbox/ingest";

export const dynamic = "force-dynamic";

/**
 * Importa chats exportados de la app WhatsApp Business (copia local del
 * teléfono o del escritorio) como historial de la empresa. Es pasado, igual
 * que el webhook `history` de la coexistencia: no dispara al agente, no abre
 * la ventana de 24 h, no crea leads y no duplica al repetir (cada mensaje
 * lleva una llave estable `import:<chat>:<id>`).
 *
 * Un chat por llamada o pocos: el cliente parte la carga. Solo chats con
 * teléfono: sin él no hay a quién escribir después.
 */
const messageSchema = z.object({
  id: z.string().trim().min(1).max(200),
  fromMe: z.boolean(),
  /** Unix en segundos. */
  timestamp: z.number().int().positive(),
  text: z.string().max(20000).nullable(),
});

const threadSchema = z.object({
  phone: z.string().trim().min(6).max(20),
  name: z.string().trim().min(1).max(120),
  notes: z.string().trim().max(2000).optional(),
  /** false = el agente no contesta en esta conversación (familia, proveedores…). */
  aiEnabled: z.boolean().optional(),
  /** 028 — Etiqueta de relación aprobada; solo se pone si el contacto no tiene una. */
  relation: z.enum(CONTACT_RELATIONS).optional(),
  messages: z.array(messageSchema).max(20000),
});

const bodySchema = z.object({
  brandId: z.string().trim().min(1).optional(),
  threads: z.array(threadSchema).min(1).max(20),
});

export const POST = withAuth(async (session, req: Request) => {
  const denied = forbidUnless(session, "whatsapp.manage", "Solo el propietario o un administrador puede importar historial");
  if (denied) return denied;
  const body = await parseBody(req, bodySchema);
  if (!body.ok) return body.response;
  const { organizationId } = session;
  const brand = body.data.brandId
    ? await getBrand(organizationId, body.data.brandId)
    : await getDefaultBrand(organizationId);

  const db = getDb();
  const results: { phone: string; inserted: number; conversationId: string }[] = [];
  for (const t of body.data.threads) {
    const phone = normalizeMx(t.phone.replace(/\D/g, ""));
    const messages: HistoryImportMessage[] = t.messages
      .filter((m) => m.text && m.text.trim())
      .map((m) => ({
        waMessageId: `import:${phone}:${m.id}`,
        direction: m.fromMe ? "out" : "in",
        type: "text",
        text: m.text,
        timestamp: String(m.timestamp),
        status: m.fromMe ? "read" : "delivered",
        media: null,
      }));
    const res = await importHistoryThread({
      organizationId,
      brandId: brand.id,
      identity: { identity: phone, phone, waUserId: null, profileName: t.name },
      messages,
    });

    const [conv] = await db
      .select({ contactId: schema.conversation.contactId })
      .from(schema.conversation)
      .where(scoped(schema.conversation.organizationId, organizationId, eq(schema.conversation.id, res.conversationId)));
    if (conv) {
      // El nombre y la nota de la importación ganan solo si nadie los cambió:
      // el nombre de respaldo es el teléfono y la nota vacía.
      const [contact] = await db
        .select({ name: schema.contact.name, notes: schema.contact.notes, relation: schema.contact.relation })
        .from(schema.contact)
        .where(scoped(schema.contact.organizationId, organizationId, eq(schema.contact.id, conv.contactId)));
      const patch: { name?: string; notes?: string; relation?: (typeof CONTACT_RELATIONS)[number]; updatedAt: Date } = { updatedAt: new Date() };
      if (contact && !contact.relation && t.relation) patch.relation = t.relation;
      if (contact && (!contact.name || contact.name.replace(/\D/g, "") === phone)) patch.name = t.name;
      if (contact && !contact.notes && t.notes) patch.notes = t.notes;
      await db
        .update(schema.contact)
        .set(patch)
        .where(and(eq(schema.contact.organizationId, organizationId), eq(schema.contact.id, conv.contactId)));
    }
    if (t.aiEnabled === false) {
      await db
        .update(schema.conversation)
        .set({ aiEnabled: false, updatedAt: new Date() })
        .where(scoped(schema.conversation.organizationId, organizationId, eq(schema.conversation.id, res.conversationId)));
    }
    results.push({ phone, inserted: res.inserted, conversationId: res.conversationId });
  }
  return Response.json({ brandId: brand.id, results });
});
