import { z } from "zod";
import { eq } from "drizzle-orm";
import { mockGuard } from "@/lib/dev-guard";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import { createBrand, getDefaultBrand, updateBrand } from "@/server/brands";

export const dynamic = "force-dynamic";

/**
 * 023 — Alta de marcas para el self-test (solo entorno de pruebas). La API
 * real de marcas llega con los permisos (paso 7); mientras tanto el E2E crea
 * aquí las marcas 2 y 3 de su empresa. Cada marca nace con su `agent_profile`,
 * copia del de la marca por defecto con otro nombre de agente (y, si se pide,
 * otro saludo) para que el arnés distinga qué marca contestó.
 */
const postSchema = z.object({
  name: z.string().trim().min(1).max(80),
  agentName: z.string().trim().min(1).max(60),
  greeting: z.string().trim().min(1).max(300).optional(),
});

const handler = withAuth(async (session, req: Request) => {
  if (session.role !== "owner") {
    return apiError(403, "forbidden", "Solo la dueña de la empresa");
  }
  const body = await parseBody(req, postSchema);
  if (!body.ok) return body.response;

  const db = getDb();
  const principal = await getDefaultBrand(session.organizationId);
  const [base] = await db
    .select()
    .from(schema.agentProfile)
    .where(
      scoped(
        schema.agentProfile.organizationId,
        session.organizationId,
        eq(schema.agentProfile.brandId, principal.id)
      )
    )
    .limit(1);
  if (!base) return apiError(404, "not_found", "La marca por defecto no tiene perfil");

  const brand = await createBrand({
    organizationId: session.organizationId,
    name: body.data.name,
  });
  const { id: _id, createdAt: _c, updatedAt: _u, ...copia } = base;
  await db.insert(schema.agentProfile).values({
    ...copia,
    id: newId("agentProfile"),
    brandId: brand.id,
    name: body.data.agentName,
    greeting: body.data.greeting ?? base.greeting,
  });

  return Response.json({ brand: { id: brand.id, name: brand.name, slug: brand.slug } }, { status: 201 });
});

/** Fija el horario de atención de una marca (la interfaz llega en el paso 8). */
const patchSchema = z.object({
  brandId: z.string().min(1),
  businessHours: z.record(z.string(), z.array(z.object({ start: z.string(), end: z.string() }))),
});

const patchHandler = withAuth(async (session, req: Request) => {
  if (session.role !== "owner") {
    return apiError(403, "forbidden", "Solo la dueña de la empresa");
  }
  const body = await parseBody(req, patchSchema);
  if (!body.ok) return body.response;
  const { brandId, businessHours } = body.data;
  await updateBrand(session.organizationId, brandId, { businessHours });
  return Response.json({ ok: true });
});

export async function PATCH(req: Request) {
  const guard = mockGuard();
  if (guard) return guard;
  return patchHandler(req);
}

export async function POST(req: Request) {
  // El gate va antes que la sesión: en producción es 404 sin más.
  const guard = mockGuard();
  if (guard) return guard;
  return handler(req);
}
