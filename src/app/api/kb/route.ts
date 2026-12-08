import { asc, eq, isNull, or } from "drizzle-orm";
import { z } from "zod";
import { apiError, forbidUnless, parseBody, withAuth } from "@/lib/api";
import { resolveContentBrand } from "@/lib/auth/permissions";
import { getDb, schema } from "@/lib/db";
import { AUDIENCES } from "@/lib/db/schema";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";

export const dynamic = "force-dynamic";

/**
 * 023 — `?brandId=<marca>`: las fichas de esa marca más las compartidas;
 * `?brandId=shared`: solo las compartidas. Sin parámetro, la marca por
 * defecto (o la única que el usuario ve).
 */
export const GET = withAuth(async (session, req: Request) => {
  const brandId = await resolveContentBrand(
    session,
    new URL(req.url).searchParams.get("brandId"),
    { fallback: true }
  );
  const db = getDb();
  const entries = await db
    .select()
    .from(schema.kbEntry)
    .where(
      scoped(
        schema.kbEntry.organizationId,
        session.organizationId,
        brandId
          ? or(eq(schema.kbEntry.brandId, brandId), isNull(schema.kbEntry.brandId))
          : isNull(schema.kbEntry.brandId)
      )
    )
    .orderBy(asc(schema.kbEntry.createdAt));
  return Response.json({ entries });
});

/** 025 — A quién sirve la ficha: ventas, operaciones o ambos (por defecto). */
const audience = z.enum(AUDIENCES).optional();

const createSchema = z
  .discriminatedUnion("kind", [
    z.object({
      kind: z.literal("qa"),
      question: z.string().trim().min(1).max(500),
      answer: z.string().trim().min(1).max(4000),
      audience,
    }),
    z.object({
      kind: z.literal("block"),
      content: z.string().trim().min(1).max(8000),
      audience,
    }),
  ]);

/**
 * Alta de una ficha en `?brandId=<marca>` o compartida (`?brandId=shared`).
 * Con varias marcas el parámetro es obligatorio.
 */
export const POST = withAuth(async (session, req: Request) => {
  const denied = forbidUnless(session, "knowledge.manage", "Solo el dueño o un admin editan el conocimiento");
  if (denied) return denied;
  const brandId = await resolveContentBrand(
    session,
    new URL(req.url).searchParams.get("brandId")
  );
  const body = await parseBody(req, createSchema);
  if (!body.ok) return body.response;

  const db = getDb();
  const inserted = await db
    .insert(schema.kbEntry)
    .values({
      id: newId("kbEntry"),
      organizationId: session.organizationId,
      brandId,
      kind: body.data.kind,
      audience: body.data.audience ?? "ambos",
      question: body.data.kind === "qa" ? body.data.question : null,
      answer: body.data.kind === "qa" ? body.data.answer : null,
      content: body.data.kind === "block" ? body.data.content : null,
    })
    .returning();
  if (!inserted[0]) return apiError(500, "internal", "No se pudo crear");
  return Response.json({ entry: inserted[0] }, { status: 201 });
});
