import { mockGuard } from "@/lib/dev-guard";
import { aiMockCompletion } from "@/server/dev/ai-mock";
import { reglasMockCompletion } from "../../../reglas";

export const dynamic = "force-dynamic";

/**
 * 023 — Lo último que recibió el modelo, para que el self-test compruebe qué
 * contexto llegó a un turno. Solo en memoria y solo en este mock.
 */
type Received = { system: string; users: string };
const globalForMock = globalThis as unknown as { __aiMockReceived?: Received[] };
const received = () => (globalForMock.__aiMockReceived ??= []);
const MAX_RECEIVED = 200;

/** `?contains=<texto del cliente>` → el prompt de sistema del turno que lo traía. */
export async function GET(req: Request) {
  const guard = mockGuard();
  if (guard) return guard;
  const contains = new URL(req.url).searchParams.get("contains");
  const hit = contains
    ? [...received()].reverse().find((r) => r.users.includes(contains))
    : undefined;
  return Response.json({ system: hit?.system ?? null });
}

export async function POST(req: Request) {
  const guard = mockGuard();
  if (guard) return guard;

  const body = (await req.json().catch(() => ({}))) as {
    messages?: { role: string; content: string }[];
  };
  const messages = body.messages ?? [];
  const text = (role: string) =>
    messages.filter((m) => m.role === role).map((m) => m.content).join("\n");
  received().push({ system: text("system"), users: text("user") });
  if (received().length > MAX_RECEIVED) received().shift();

  // 020 — Casos de las reglas deterministas (respuestas malas, lenta, caída).
  const reglas = reglasMockCompletion(messages);
  if (reglas?.kind === "error") {
    return Response.json(
      { error: { message: "ai-mock: proveedor caído (simulado)" } },
      { status: reglas.status }
    );
  }
  if (reglas?.delayMs) await new Promise((r) => setTimeout(r, reglas.delayMs));

  const content = reglas ? reglas.content : aiMockCompletion(messages);
  return Response.json({
    id: "aimock",
    choices: [{ index: 0, message: { role: "assistant", content } }],
  });
}
