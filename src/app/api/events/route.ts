import { eq } from "drizzle-orm";
import { allowedBrandIds } from "@/lib/auth/permissions";
import { requireSession, UnauthorizedError } from "@/lib/auth/session";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import {
  eventBrandId,
  eventConversationId,
  subscribe,
  type SseEvent,
} from "@/server/events/bus";

/**
 * Canal SSE de la bandeja (contrato sse.md).
 * Headers exactos + heartbeat ~25s para sobrevivir detrás de Caddy/Traefik.
 * El servidor no garantiza replay: el cliente hace catch-up con `since=`.
 */
export const dynamic = "force-dynamic";

const HEARTBEAT_MS = 25_000;
const encoder = new TextEncoder();

/** Marca de una conversación de la empresa; `null` si no existe. */
async function conversationBrand(
  organizationId: string,
  conversationId: string
): Promise<string | null> {
  const [row] = await getDb()
    .select({ brandId: schema.conversation.brandId })
    .from(schema.conversation)
    .where(
      scoped(
        schema.conversation.organizationId,
        organizationId,
        eq(schema.conversation.id, conversationId)
      )
    )
    .limit(1);
  return row?.brandId ?? null;
}

export async function GET(req: Request) {
  let session;
  try {
    session = await requireSession();
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      return new Response("No autenticado", { status: 401 });
    }
    throw err;
  }
  const { organizationId } = session;
  // 023: `null` = ve todas las marcas y los eventos pasan tal cual.
  const allowed = allowedBrandIds(session);

  let cleanup: (() => void) | null = null;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (chunk: string) => {
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          cleanup?.();
        }
      };

      send(`: conectado\n\n`);

      const write = (event: SseEvent) =>
        send(
          `event: ${event.type}\n` +
            `id: ${Date.now()}\n` +
            `data: ${JSON.stringify(event.data)}\n\n`
        );

      // Con marcas limitadas, cada evento con conversación se filtra por su
      // marca. Averiguarla es asíncrono: la cola conserva el orden de llegada
      // y la caché evita una consulta por mensaje de la misma conversación.
      const brandCache = new Map<string, Promise<string | null>>();
      let queue: Promise<void> = Promise.resolve();
      const visible = async (event: SseEvent): Promise<boolean> => {
        if (!allowed) return true;
        const conversationId = eventConversationId(event);
        // 025: un evento sin conversación pero con marca (aviso de operaciones)
        // también se filtra por ella.
        if (!conversationId) {
          const own = eventBrandId(event);
          return own === null || allowed.includes(own);
        }
        let brandId = eventBrandId(event);
        if (!brandId) {
          let pending = brandCache.get(conversationId);
          if (!pending) {
            pending = conversationBrand(organizationId, conversationId).catch(() => null);
            brandCache.set(conversationId, pending);
          }
          brandId = await pending;
        }
        return brandId !== null && allowed.includes(brandId);
      };

      const unsubscribe = subscribe(organizationId, (event) => {
        if (!allowed) {
          write(event);
          return;
        }
        queue = queue
          .then(async () => {
            if (await visible(event)) write(event);
          })
          .catch(() => undefined);
      });

      const heartbeat = setInterval(() => send(`: ping\n\n`), HEARTBEAT_MS);

      cleanup = () => {
        clearInterval(heartbeat);
        unsubscribe();
        try {
          controller.close();
        } catch {
          // ya cerrado
        }
      };

      req.signal.addEventListener("abort", () => cleanup?.());
    },
    cancel() {
      cleanup?.();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
      Connection: "keep-alive",
    },
  });
}
