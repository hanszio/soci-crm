import { asc, eq, isNull } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";

/**
 * 023 — Única puerta para leer y validar marcas. Una empresa puede operar
 * varias; siempre tiene exactamente una por defecto, que nunca se archiva.
 */

export type Brand = typeof schema.brand.$inferSelect;

type Db = ReturnType<typeof getDb>;
/** La conexión o una transacción en curso: ambas sirven. */
type Executor = Pick<Db, "select" | "insert">;

export class BrandError extends Error {
  code: "not_found" | "is_default" | "has_number";
  constructor(code: BrandError["code"], message: string) {
    super(message);
    this.name = "BrandError";
    this.code = code;
  }
}

type BrandFields = {
  name: string;
  slug?: string | null;
  color?: string | null;
  logo?: string | null;
  address?: string | null;
  timezone?: string;
  businessHours?: Brand["businessHours"];
};

const notFound = () =>
  new BrandError("not_found", "La marca no existe en esta empresa");

function slugifyBrand(value: string): string {
  return (
    value
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "marca"
  );
}

/** `base`, o `base-2`, `base-3`… si otra marca de la empresa ya lo usa. */
function freeSlug(base: string, taken: Set<string>): string {
  let slug = base;
  for (let n = 2; taken.has(slug); n++) slug = `${base}-${n}`;
  return slug;
}

/** Todas las filas de la empresa, archivadas incluidas (el slug sigue ocupado). */
function allBrands(organizationId: string): Promise<Brand[]> {
  return getDb()
    .select()
    .from(schema.brand)
    .where(scoped(schema.brand.organizationId, organizationId))
    .orderBy(asc(schema.brand.position), asc(schema.brand.createdAt));
}

/** Marcas vigentes (sin las archivadas), en el orden de pantalla. */
export function listBrands(organizationId: string): Promise<Brand[]> {
  return getDb()
    .select()
    .from(schema.brand)
    .where(
      scoped(
        schema.brand.organizationId,
        organizationId,
        isNull(schema.brand.archivedAt)
      )
    )
    .orderBy(asc(schema.brand.position), asc(schema.brand.createdAt));
}

/** Lanza `not_found` si la marca no es de la empresa. */
export async function getBrand(
  organizationId: string,
  brandId: string
): Promise<Brand> {
  const [row] = await getDb()
    .select()
    .from(schema.brand)
    .where(
      scoped(
        schema.brand.organizationId,
        organizationId,
        eq(schema.brand.id, brandId)
      )
    )
    .limit(1);
  if (!row) throw notFound();
  return row;
}

async function findDefault(
  db: Executor,
  organizationId: string
): Promise<Brand | undefined> {
  const [row] = await db
    .select()
    .from(schema.brand)
    .where(
      scoped(
        schema.brand.organizationId,
        organizationId,
        eq(schema.brand.isDefault, true)
      )
    )
    .limit(1);
  return row;
}

export async function getDefaultBrand(organizationId: string): Promise<Brand> {
  const row = await findDefault(getDb(), organizationId);
  if (!row) {
    throw new BrandError("not_found", "La empresa no tiene marca por defecto");
  }
  return row;
}

/**
 * Devuelve la marca por defecto, creándola si no existe (idempotente). Pasa
 * `tx` cuando el alta ya corre dentro de una transacción.
 */
export async function ensureDefaultBrand(
  organizationId: string,
  name: string,
  tx: Executor = getDb()
): Promise<Brand> {
  const existing = await findDefault(tx, organizationId);
  if (existing) return existing;

  // Dos altas a la vez: el índice único deja pasar una y la otra la relee.
  await tx
    .insert(schema.brand)
    .values({
      id: newId("brand"),
      organizationId,
      name,
      slug: "principal",
      isDefault: true,
    })
    .onConflictDoNothing();
  const created = await findDefault(tx, organizationId);
  if (!created) {
    throw new Error("No se pudo crear la marca por defecto de la empresa");
  }
  return created;
}

/**
 * Marca de una conversación. Es la única consulta sin `scoped()`: se entra con
 * el id de la conversación y la empresa es justo lo que se averigua. El que
 * llama desde una sesión debe comparar el `organizationId` devuelto.
 */
export async function brandOfConversation(
  conversationId: string
): Promise<{ organizationId: string; brandId: string }> {
  const [row] = await getDb()
    .select({
      organizationId: schema.conversation.organizationId,
      brandId: schema.conversation.brandId,
    })
    .from(schema.conversation)
    .where(eq(schema.conversation.id, conversationId))
    .limit(1);
  if (!row) throw new BrandError("not_found", "La conversación no existe");
  return {
    organizationId: row.organizationId,
    brandId: row.brandId ?? (await getDefaultBrand(row.organizationId)).id,
  };
}

/** Crea una marca adicional; nunca la marca por defecto. */
export async function createBrand(
  input: BrandFields & { organizationId: string }
): Promise<Brand> {
  const { organizationId, slug, name, ...fields } = input;
  const brands = await allBrands(organizationId);
  const [row] = await getDb()
    .insert(schema.brand)
    .values({
      ...fields,
      id: newId("brand"),
      organizationId,
      name: name.trim(),
      slug: freeSlug(
        slugifyBrand(slug?.trim() || name),
        new Set(brands.map((b) => b.slug))
      ),
      position: Math.max(-1, ...brands.map((b) => b.position)) + 1,
      isDefault: false,
    })
    .returning();
  return row!;
}

export async function updateBrand(
  organizationId: string,
  brandId: string,
  patch: Partial<BrandFields> & { position?: number; whatsappTransport?: "api" | "web" }
): Promise<Brand> {
  const current = await getBrand(organizationId, brandId);
  // Campo a campo: lo que venga de más (isDefault, organizationId) se ignora.
  const { name, color, logo, address, timezone, businessHours, position, whatsappTransport } =
    patch;
  let slug: string | undefined;
  if (patch.slug?.trim()) {
    const others = (await allBrands(organizationId)).filter(
      (b) => b.id !== current.id
    );
    slug = freeSlug(
      slugifyBrand(patch.slug),
      new Set(others.map((b) => b.slug))
    );
  }
  const [row] = await getDb()
    .update(schema.brand)
    .set({
      name: name?.trim(),
      slug,
      color,
      logo,
      address,
      timezone,
      businessHours,
      position,
      whatsappTransport,
      updatedAt: new Date(),
    })
    .where(
      scoped(
        schema.brand.organizationId,
        organizationId,
        eq(schema.brand.id, brandId)
      )
    )
    .returning();
  if (!row) throw notFound();
  return row;
}

/** Ni la marca por defecto ni una con número conectado se pueden archivar. */
export async function archiveBrand(
  organizationId: string,
  brandId: string
): Promise<void> {
  const brand = await getBrand(organizationId, brandId);
  if (brand.isDefault) {
    throw new BrandError(
      "is_default",
      "La marca por defecto no se puede archivar"
    );
  }
  const db = getDb();
  const [number] = await db
    .select({ id: schema.metaCredentials.id })
    .from(schema.metaCredentials)
    .where(
      scoped(
        schema.metaCredentials.organizationId,
        organizationId,
        eq(schema.metaCredentials.brandId, brandId)
      )
    )
    .limit(1);
  if (number) {
    throw new BrandError(
      "has_number",
      "La marca tiene un número de WhatsApp conectado"
    );
  }
  await db
    .update(schema.brand)
    .set({ archivedAt: new Date(), updatedAt: new Date() })
    .where(
      scoped(
        schema.brand.organizationId,
        organizationId,
        eq(schema.brand.id, brandId)
      )
    );
}
