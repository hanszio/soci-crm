import { mockGuard } from "@/lib/dev-guard";
import { aiMockCompletion } from "@/server/dev/ai-mock";
import { reglasMockCompletion } from "../../../reglas";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const guard = mockGuard();
  if (guard) return guard;

  const body = (await req.json().catch(() => ({}))) as {
    messages?: { role: string; content: string }[];
  };
  const messages = body.messages ?? [];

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
