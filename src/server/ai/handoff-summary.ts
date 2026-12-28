import { z } from "zod";
import { chatJson } from "@/lib/ai";

/**
 * 030 — Reporte para quien sigue tras el traspaso. Lo normal es que lo traiga
 * la acción `handoff` del modelo (`summary`); esto es el respaldo cuando no lo
 * trae (un traspaso que nació de una promesa, o un modelo que lo omitió).
 *
 * Best-effort: sin proveedor o con un formato inesperado devuelve `null` y el
 * traspaso sigue igual — el reporte jamás puede costar el turno.
 */

const MAX_MESSAGES = 30;
const MAX_CHARS = 2000;

export type SummaryLine = { direction: "in" | "out"; text: string | null };

/** La conversación como transcripción corta, del más viejo al más nuevo. */
export function renderTranscript(messages: SummaryLine[], agentName: string): string {
  return messages
    .filter((m) => (m.text ?? "").trim() !== "")
    .slice(-MAX_MESSAGES)
    .map((m) => `${m.direction === "in" ? "Cliente" : agentName}: ${m.text!.trim().replace(/\s+/g, " ")}`)
    .join("\n");
}

export const SUMMARY_PROMPT = [
  "Escribe un REPORTE INTERNO de esta conversación de WhatsApp para la persona que la va a seguir (cotizar, cobrar y confirmar). El cliente no lo ve.",
  "Frases cortas, una idea por línea, empezando con «- ». Incluye solo lo que se dijo:",
  "- qué servicio o tour quiere, fecha, cuántas personas y edades, desde dónde viaja, nombre si lo dio;",
  "- qué ya se le dijo (precios, formas de pago, lo que incluye) y qué se le prometió;",
  "- qué falta para cerrar (precio, formulario, adelanto, disponibilidad).",
  "No inventes datos. Si algo no se dijo, no lo pongas.",
  "Reporta el pedido ACTUAL: si antes pidió otro tour, no lo mezcles. No atribuyas al cliente lo que solo dijo el negocio (mencionar formas de pago no es que el cliente las aceptó).",
  'Responde ÚNICAMENTE el JSON {"summary":"..."}.',
].join("\n");

export async function draftHandoffSummary(input: {
  organizationId: string;
  agentName: string;
  messages: SummaryLine[];
}): Promise<string | null> {
  const transcript = renderTranscript(input.messages, input.agentName);
  if (!transcript) return null;
  try {
    const result = await chatJson(
      z.object({ summary: z.string().min(1) }),
      [
        { role: "system", content: SUMMARY_PROMPT },
        { role: "user", content: transcript },
      ],
      { organizationId: input.organizationId, kind: "text" }
    );
    return result.ok ? result.data.summary.trim().slice(0, MAX_CHARS) || null : null;
  } catch {
    return null;
  }
}
