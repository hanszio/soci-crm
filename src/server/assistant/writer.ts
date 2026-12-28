import { chatText, extractJson } from "@/lib/ai";
import { RELATION_TONE } from "@/lib/relations";
import { getClientFile, redactSecrets, renderClientFile } from "@/server/contacts/client-file";
import {
  AssistantError,
  MAX_TEXT,
  reachableConversation,
  readChat,
  styleSamples,
  type AssistantAuth,
} from "@/server/assistant/service";

/**
 * 029 — Redacta un mensaje de WhatsApp como lo escribiría la persona, a partir
 * de una instrucción dictada («dile que me yapee»). No envía nada: el agente
 * externo decide si lo manda con `enviar_mensaje`.
 */

export function buildWriterPrompt(input: {
  instruction: string;
  contactName: string;
  relationTone: string | null;
  clientFile: string | null;
  samples: string[];
  chat: { de: string; texto: string }[];
}): string {
  const lines = [
    "Redactas UN mensaje de WhatsApp en primera persona, como si lo escribiera el dueño del teléfono, para enviarlo a un contacto suyo.",
    "Imita su forma de escribir según los ejemplos: largo de frases, saludos, jerga, emojis y puntuación. No suenes a bot ni a plantilla.",
    "Haz exactamente lo que pide la instrucción, sin agregar promesas, precios, fechas ni datos que no estén en la instrucción o en el chat.",
    "Nunca escribas contraseñas, claves ni números de cuenta.",
    "Devuelve solo el texto del mensaje, sin comillas ni explicaciones.",
    "",
    `CONTACTO: ${input.contactName}`,
  ];
  if (input.relationTone) lines.push(`TRATO CON ESTE CONTACTO: ${input.relationTone}`);
  if (input.clientFile) lines.push("", input.clientFile);
  if (input.samples.length) {
    lines.push("", "EJEMPLOS DE CÓMO ESCRIBE (otros chats):", ...input.samples.map((s) => `- ${s}`));
  }
  if (input.chat.length) {
    lines.push("", "ÚLTIMOS MENSAJES DE ESTE CHAT:", ...input.chat.map((m) => `${m.de === "yo" ? "YO" : "CONTACTO"}: ${m.texto}`));
  }
  lines.push("", `INSTRUCCIÓN: ${input.instruction}`);
  return lines.join("\n");
}

/** Quita lo que los modelos agregan alrededor del mensaje. */
export function cleanDraft(raw: string): string | null {
  let text = raw.trim();
  // Hay modelos que responden JSON aunque se pida texto: se toma su campo de texto.
  if (text.startsWith("{")) {
    const parsed = extractJson(text) as Record<string, unknown> | null;
    const inner = parsed && ["text", "texto", "mensaje", "message"].map((k) => parsed[k]).find((v) => typeof v === "string");
    if (typeof inner !== "string") return null;
    text = inner.trim();
  }
  text = text.replace(/^(mensaje|respuesta|borrador)\s*:\s*/i, "");
  if (/^["«“].*["»”]$/s.test(text)) text = text.slice(1, -1).trim();
  if (!text || text.length > MAX_TEXT || /```|^[{[]/.test(text)) return null;
  return text;
}

export async function draftMessage(auth: AssistantAuth, contactId: string, instruction: string) {
  const order = instruction.trim().slice(0, 1000);
  if (!order) throw new AssistantError("invalid", "Dime qué quieres decirle");
  const { contact } = await reachableConversation(auth, contactId);
  const [chat, samples, file] = await Promise.all([
    readChat(auth, contactId, 20),
    styleSamples(auth),
    getClientFile(auth.organizationId, contactId),
  ]);
  const prompt = buildWriterPrompt({
    instruction: redactSecrets(order),
    contactName: chat.contacto.nombre,
    relationTone: contact.relation ? (RELATION_TONE[contact.relation] ?? null) : null,
    clientFile: renderClientFile(file),
    samples,
    chat: chat.mensajes,
  });
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await chatText([{ role: "user", content: prompt }], {
      organizationId: auth.organizationId,
      kind: "text",
      maxOutputTokens: 600,
    });
    if (!res.ok) {
      if (res.error === "not_configured") throw new AssistantError("invalid", "No hay un modelo de IA configurado en Soci");
      continue;
    }
    const text = cleanDraft(res.text);
    if (text) return { contacto_id: contactId, contacto: chat.contacto.nombre, texto: text };
  }
  throw new AssistantError("invalid", "El modelo no pudo redactar el mensaje; intenta de nuevo o díctalo tal cual");
}
