import { z } from "zod";
import { mockGuard } from "@/lib/dev-guard";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { getBrand } from "@/server/brands";

export const dynamic = "force-dynamic";

/**
 * 023 — Ficha en una marca concreta, o compartida (`brandId` nulo), para el
 * self-test. Las rutas reales con marca llegan en el paso 7.
 */
const postSchema = z.object({
  brandId: z.string().min(1).nullable(),
  question: z.string().trim().min(1).max(500),
  answer: z.string().trim().min(1).max(4000),
});

const handler = withAuth(async (session, req: Request) => {
  if (session.role !== "owner") {
    return apiError(403, "forbidden", "Solo la dueña de la empresa");
  }
  const body = await parseBody(req, postSchema);
  if (!body.ok) return body.response;
  const { brandId } = body.data;
  // Una marca ajena lanza aquí: no se cuelga la ficha de otra empresa.
  if (brandId) await getBrand(session.organizationId, brandId);
  await getDb().insert(schema.kbEntry).values({
    id: newId("kbEntry"),
    organizationId: session.organizationId,
    brandId,
    kind: "qa",
    question: body.data.question,
    answer: body.data.answer,
  });
  return Response.json({ ok: true }, { status: 201 });
});

export async function POST(req: Request) {
  const guard = mockGuard();
  if (guard) return guard;
  return handler(req);
}
