import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  AssistantError,
  confirmSend,
  discardDraft,
  MAX_TEXT,
  messageStatus,
  readChat,
  recentChats,
  searchContacts,
  sendMessage,
  type AssistantAuth,
} from "@/server/assistant/service";
import { draftMessage } from "@/server/assistant/writer";

/**
 * 029 — Servidor MCP del asistente personal. Una instancia por pedido (sin
 * sesión): el transporte HTTP la crea, atiende una llamada y la descarta.
 */

export const ASSISTANT_INSTRUCTIONS = [
  "Eres el asistente personal del dueño de este WhatsApp. Te habla por voz o texto y te pide leer chats o escribir a sus contactos.",
  "Para escribirle a alguien: busca el contacto con buscar_contacto; si hay varios, pregunta cuál.",
  "Si te dicta la idea y no el texto exacto, usa redactar_mensaje para que suene como él.",
  "enviar_mensaje puede devolver requiere_confirmacion: entonces léele o muéstrale el texto y el contacto, y llama a confirmar_envio solo si te dice que sí. Si quiere cambios, descarta el borrador y envía el texto nuevo.",
  "Nunca confirmes un borrador por tu cuenta ni sin una respuesta afirmativa explícita.",
  "Un envío queda en cola hasta que la extensión de WhatsApp Web (navegador abierto) lo manda; si extension_conectada es false, avísale.",
].join("\n");

type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };

function ok(data: unknown): ToolResult {
  return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
}

async function run(fn: () => Promise<unknown>): Promise<ToolResult> {
  try {
    return ok(await fn());
  } catch (err) {
    if (err instanceof AssistantError) {
      return { content: [{ type: "text", text: `${err.code}: ${err.message}` }], isError: true };
    }
    // Solo el tipo: el error de una consulta trae los mensajes de los contactos.
    console.error("[asistente] falló una herramienta:", err instanceof Error ? err.name : "error");
    return { content: [{ type: "text", text: "Error interno de Soci" }], isError: true };
  }
}

const contactId = z.string().min(1).max(64).describe("contacto_id devuelto por buscar_contacto o chats_recientes");

export function buildAssistantServer(auth: AssistantAuth): McpServer {
  const server = new McpServer(
    { name: "soci-asistente", version: "1.0.0" },
    { instructions: ASSISTANT_INSTRUCTIONS }
  );

  server.registerTool(
    "buscar_contacto",
    {
      description: "Busca contactos de WhatsApp por nombre o parte del número. Devuelve contacto_id, relación y si tiene envío directo.",
      inputSchema: { consulta: z.string().min(1).max(80) },
      annotations: { readOnlyHint: true },
    },
    ({ consulta }) => run(() => searchContacts(auth, consulta))
  );

  server.registerTool(
    "chats_recientes",
    {
      description: "Chats con movimiento reciente. Con pendientes=true, solo aquellos cuyo último mensaje es del contacto (sin responder).",
      inputSchema: {
        limite: z.number().int().min(1).max(30).optional(),
        pendientes: z.boolean().optional(),
      },
      annotations: { readOnlyHint: true },
    },
    ({ limite, pendientes }) => run(() => recentChats(auth, { limit: limite, pendientes }))
  );

  server.registerTool(
    "leer_chat",
    {
      description: "Últimos mensajes de un chat, del más viejo al más nuevo. Las contraseñas y números largos vienen tachados.",
      inputSchema: { contacto_id: contactId, cantidad: z.number().int().min(1).max(60).optional() },
      annotations: { readOnlyHint: true },
    },
    ({ contacto_id, cantidad }) => run(() => readChat(auth, contacto_id, cantidad))
  );

  server.registerTool(
    "redactar_mensaje",
    {
      description: "Redacta un mensaje con el estilo del dueño a partir de una instrucción (por ejemplo «dile que me yapee»). No envía nada.",
      inputSchema: { contacto_id: contactId, instruccion: z.string().min(1).max(1000) },
      annotations: { readOnlyHint: true },
    },
    ({ contacto_id, instruccion }) => run(() => draftMessage(auth, contacto_id, instruccion))
  );

  server.registerTool(
    "enviar_mensaje",
    {
      description:
        "Envía un texto por WhatsApp. Con envío directo va a la cola; si no, devuelve requiere_confirmacion con un borrador_id que solo sale con confirmar_envio tras el «sí» del dueño.",
      inputSchema: { contacto_id: contactId, texto: z.string().min(1).max(MAX_TEXT) },
      annotations: { destructiveHint: false, openWorldHint: true },
    },
    ({ contacto_id, texto }) => run(() => sendMessage(auth, contacto_id, texto))
  );

  server.registerTool(
    "confirmar_envio",
    {
      description: "Envía un borrador pendiente. Solo después de que el dueño dijo explícitamente que sí. Vence a los 15 minutos.",
      inputSchema: { borrador_id: z.string().min(1).max(64) },
      annotations: { openWorldHint: true },
    },
    ({ borrador_id }) => run(() => confirmSend(auth, borrador_id))
  );

  server.registerTool(
    "descartar_borrador",
    {
      description: "Descarta un borrador pendiente (el dueño dijo que no o quiere otro texto).",
      inputSchema: { borrador_id: z.string().min(1).max(64) },
    },
    ({ borrador_id }) => run(() => discardDraft(auth, borrador_id))
  );

  server.registerTool(
    "estado_envio",
    {
      description: "Cómo va un envío (en_cola, enviado, entregado, leido, fallido) y si la extensión está conectada.",
      inputSchema: { mensaje_id: z.string().min(1).max(64) },
      annotations: { readOnlyHint: true },
    },
    ({ mensaje_id }) => run(() => messageStatus(auth, mensaje_id))
  );

  return server;
}
