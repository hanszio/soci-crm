import { eq } from "drizzle-orm";
import { z } from "zod";
import { forbidUnless, parseBody, withAuth } from "@/lib/api";
import { canSeeBrand } from "@/lib/auth/permissions";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import { createBrand, getDefaultBrand, listBrands } from "@/server/brands";
import {
  getHouseRecognition,
  HOUSE_RECOGNITION_MODES,
  saveHouseRecognition,
} from "@/server/contacts/house-profile";
import { brandFieldsSchema, publicBrand } from "./shared";

export const dynamic = "force-dynamic";

/** Las marcas vigentes que el usuario ve (todas, si no está limitado). */
export const GET = withAuth(async (session) => {
  const brands = await listBrands(session.organizationId);
  return Response.json({
    brands: brands.filter((b) => canSeeBrand(session, b.id)).map(publicBrand),
    // 10c — Qué puede decir el agente de un cliente de la casa.
    houseRecognition: await getHouseRecognition(session.organizationId),
  });
});

/**
 * 10c — Ajuste de la empresa para el cliente de la casa: `interno` (el agente
 * usa lo que sabe sin nombrar a las otras marcas) o `abierto` (puede decir que
 * la marca es del mismo grupo).
 */
const patchSchema = z.object({ houseRecognition: z.enum(HOUSE_RECOGNITION_MODES) });

export const PATCH = withAuth(async (session, req: Request) => {
  const denied = forbidUnless(session, "brands.manage", "Solo el dueño o un admin administran marcas");
  if (denied) return denied;
  const body = await parseBody(req, patchSchema);
  if (!body.ok) return body.response;
  await saveHouseRecognition(session.organizationId, body.data.houseRecognition);
  return Response.json({ houseRecognition: body.data.houseRecognition });
});

/**
 * Alta de una marca (dueño o admin). Nace con su perfil de agente, copia del
 * de la marca por defecto: así la marca nueva contesta desde el primer
 * mensaje, y cada ajuste se cambia después con `?brandId=`.
 */
export const POST = withAuth(async (session, req: Request) => {
  const denied = forbidUnless(session, "brands.manage", "Solo el dueño o un admin administran marcas");
  if (denied) return denied;
  const body = await parseBody(req, brandFieldsSchema);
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

  const brand = await createBrand({
    ...body.data,
    organizationId: session.organizationId,
    businessHours: body.data.businessHours ?? null,
  });
  if (base) {
    const { id: _id, createdAt: _c, updatedAt: _u, ...copia } = base;
    await db
      .insert(schema.agentProfile)
      .values({ ...copia, id: newId("agentProfile"), brandId: brand.id })
      .onConflictDoNothing();
  }
  return Response.json({ brand: publicBrand(brand) }, { status: 201 });
});
