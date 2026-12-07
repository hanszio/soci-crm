import { and, desc, eq, gte, ne } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { bubblePauseSec, shouldSendNextBubble, splitBubbles } from "@/server/ai/bubbles";
import { logGuardEvent } from "@/server/guard/log";
import { SendError, sendText } from "@/server/inbox/send";
import { enqueue, type ClaimedJob } from "@/server/jobs/queue";
import { sendTypingIndicator } from "@/server/whatsapp/typing";

/**
 * 022 — Entrega por mensajes. El primero sale ya; cada uno de los que faltan
 * es un trabajo `agent_bubble` en la cola persistente, programado tras una
 * pausa de escritura. Antes de enviar cada uno se comprueba que siga viniendo
 * a cuento: si el cliente escribió en medio, o un humano tomó la conversación,
 * lo que falta no se envía (el mensaje nuevo ya tiene su propio turno).
 */

/** `lastInboundId`: el último entrante que ya estaba al empezar a responder. */
type BubblePayload = { rest: string[]; since: string; lastInboundId: string | null };

function readPayload(raw: Record<string, unknown> | undefined): BubblePayload | null {
  if (!raw) return null;
  const rest = Array.isArray(raw.rest) ? raw.rest.filter((t): t is string => typeof t === "string" && t.length > 0) : [];
  const since = typeof raw.since === "string" ? raw.since : null;
  if (rest.length === 0 || !since || Number.isNaN(Date.parse(since))) return null;
  return { rest, since, lastInboundId: typeof raw.lastInboundId === "string" ? raw.lastInboundId : null };
}

/** ¿La respuesta se parte? No en el sandbox del Laboratorio ni sin retraso humano. */
export function bubblesFor(text: string): string[] {
  const env = getEnv();
  if (env.AGENT_DELAY_MODE !== "human" || env.AGENT_BUBBLES === "off") return [text];
  return splitBubbles(text);
}

async function scheduleRest(input: {
  organizationId: string;
  conversationId: string;
  rest: string[];
  since: string;
  lastInboundId: string | null;
}): Promise<void> {
  const next = input.rest[0];
  if (!next) return;
  await enqueue({
    organizationId: input.organizationId,
    kind: "agent_bubble",
    conversationId: input.conversationId,
    runAt: new Date(Date.now() + bubblePauseSec(next) * 1000),
    payload: { rest: input.rest, since: input.since, lastInboundId: input.lastInboundId },
    // Un reintento basta: un mensaje que llega minutos tarde ya no acompaña.
    maxAttempts: 2,
  });
  // "Escribiendo…" mientras dura la pausa. Best-effort por contrato.
  await sendTypingIndicator(input.organizationId, input.conversationId).catch(() => undefined);
}

/**
 * Deja en la cola los mensajes que siguen al primero (ya enviado por quien
 * llama). Se anota el último entrante que ya estaba cuando se envió.
 */
export async function queueFollowUps(input: {
  organizationId: string;
  conversationId: string;
  rest: string[];
}): Promise<void> {
  if (input.rest.length === 0) return;
  const db = getDb();
  const last = await db
    .select({ id: schema.message.id, createdAt: schema.message.createdAt })
    .from(schema.message)
    .where(
      and(
        eq(schema.message.organizationId, input.organizationId),
        eq(schema.message.conversationId, input.conversationId),
        eq(schema.message.direction, "in")
      )
    )
    .orderBy(desc(schema.message.createdAt))
    .limit(1);
  await scheduleRest({
    ...input,
    since: (last[0]?.createdAt ?? new Date()).toISOString(),
    lastInboundId: last[0]?.id ?? null,
  });
}

/** Trabajo `agent_bubble`: envía el siguiente mensaje o descarta lo que falta. */
export async function runBubbleJob(job: ClaimedJob): Promise<void> {
  const payload = readPayload(job.payload);
  if (!payload) return;
  const db = getDb();
  const since = new Date(payload.since);
  const convs = await db
    .select({
      aiEnabled: schema.conversation.aiEnabled,
      handoffAt: schema.conversation.handoffAt,
      isTest: schema.conversation.isTest,
    })
    .from(schema.conversation)
    .where(
      and(
        eq(schema.conversation.organizationId, job.organizationId),
        eq(schema.conversation.id, job.conversationId)
      )
    )
    .limit(1);
  const conv = convs[0];
  // Sandbox: jamás llega a la cola, y si llegara no toca la API (guardrail).
  if (!conv || conv.isTest) return;
  const newer = await db
    .select({ id: schema.message.id })
    .from(schema.message)
    .where(
      and(
        eq(schema.message.organizationId, job.organizationId),
        eq(schema.message.conversationId, job.conversationId),
        eq(schema.message.direction, "in"),
        // `gte` + excluir el propio: la base guarda microsegundos y el
        // payload milisegundos, así que con `gt` el último entrante se
        // encontraría a sí mismo.
        gte(schema.message.createdAt, since),
        ...(payload.lastInboundId ? [ne(schema.message.id, payload.lastInboundId)] : [])
      )
    )
    .limit(1);
  const verdict = shouldSendNextBubble({
    hasNewerInbound: newer.length > 0,
    aiEnabled: conv.aiEnabled,
    handedOff: conv.handoffAt !== null,
  });
  if (verdict !== "send") {
    console.log(`[burbujas] ${job.conversationId}: ${payload.rest.length} mensaje(s) sin enviar (${verdict})`);
    await logGuardEvent({
      organizationId: job.organizationId,
      conversationId: job.conversationId,
      kind: "stale",
      applied: true,
      detail: { bubbles: payload.rest.length, reason: verdict },
    });
    return;
  }
  const [text, ...rest] = payload.rest;
  if (!text) return;
  try {
    await sendText({
      conversationId: job.conversationId,
      organizationId: job.organizationId,
      text,
      aiGenerated: true,
    });
  } catch (err) {
    // Ventana cerrada o baja a mitad de respuesta: el resto no sale y no es
    // un fallo del trabajo. Lo demás sí se reintenta.
    if (err instanceof SendError && (err.code === "window_closed" || err.code === "opted_out")) return;
    throw err;
  }
  await scheduleRest({
    organizationId: job.organizationId,
    conversationId: job.conversationId,
    rest,
    since: payload.since,
    lastInboundId: payload.lastInboundId,
  });
}
