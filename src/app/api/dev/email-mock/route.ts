import { z } from "zod";
import { mockGuard } from "@/lib/dev-guard";
import { parseBody } from "@/lib/api";
import { emailMockEnabled } from "@/server/email/flag";
import { clearMockOutbox, mockFailing, mockOutbox, setMockFailing } from "@/server/email/mock";

export const dynamic = "force-dynamic";

/**
 * 027 — Outbox del transporte de correo simulado (`EMAIL_MOCK`). Solo
 * entorno de pruebas: en producción, 404.
 *
 * GET    → `{ failing, mails: [{ id, at, brandId, from, to, replyTo, subject, text, html, headers }] }`
 * POST   → `{ failing: boolean }` simula un SMTP caído (o lo levanta).
 * DELETE → vacía el outbox y levanta el SMTP.
 */
function gate(): Response | null {
  const guard = mockGuard();
  if (guard) return guard;
  if (!emailMockEnabled()) return new Response(null, { status: 404 });
  return null;
}

export async function GET() {
  const g = gate();
  if (g) return g;
  return Response.json({ failing: mockFailing(), mails: mockOutbox() });
}

export async function POST(req: Request) {
  const g = gate();
  if (g) return g;
  const body = await parseBody(req, z.object({ failing: z.boolean() }));
  if (!body.ok) return body.response;
  setMockFailing(body.data.failing);
  return Response.json({ failing: mockFailing() });
}

export async function DELETE() {
  const g = gate();
  if (g) return g;
  clearMockOutbox();
  return Response.json({ ok: true });
}
