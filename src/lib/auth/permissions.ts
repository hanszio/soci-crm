import { eq, inArray, or, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import type { SessionContext } from "@/lib/auth/session";
import {
  BrandError,
  getBrand,
  listBrands,
  type Brand,
} from "@/server/brands";

/**
 * 023 — Quién puede hacer qué, y sobre qué marcas. Única tabla de permisos:
 * las rutas preguntan `can(session, acción)` en vez de comparar el rol a mano.
 *
 * - `owner`: todo.
 * - `admin`: todo salvo administrar el equipo (lo que ya era solo del dueño).
 * - `member`: ve la bandeja y el embudo (con montos) de sus marcas.
 * - `operaciones`: ve la bandeja y la cola de operaciones; no el embudo.
 */

export const ROLES = ["owner", "admin", "member", "operaciones"] as const;
export type Role = (typeof ROLES)[number];

/** Roles que se pueden dar desde Equipo (el dueño no se asigna ni se quita). */
export const ASSIGNABLE_ROLES = ["admin", "member", "operaciones"] as const;
export type AssignableRole = (typeof ASSIGNABLE_ROLES)[number];

export const ACTIONS = [
  "brands.manage",
  "whatsapp.manage",
  "agent.manage",
  "knowledge.manage",
  "catalog.manage",
  "templates.manage",
  "calendar.manage",
  "ads.manage",
  "team.manage",
  "contacts.privacy",
  "pipeline.view",
  "pipeline.amounts",
  "inbox.view",
  "operations.view",
] as const;
export type Action = (typeof ACTIONS)[number];

const ADMIN_EXCLUDED: readonly Action[] = ["team.manage"];

export const PERMISSIONS: Readonly<Record<Role, readonly Action[]>> = {
  owner: ACTIONS,
  admin: ACTIONS.filter((a) => !ADMIN_EXCLUDED.includes(a)),
  member: ["pipeline.view", "pipeline.amounts", "inbox.view"],
  operaciones: ["inbox.view", "operations.view"],
};

export function isRole(value: string): value is Role {
  return (ROLES as readonly string[]).includes(value);
}

/** Un rol desconocido no puede nada: falla cerrado. */
export function can(session: Pick<SessionContext, "role">, action: Action): boolean {
  if (!isRole(session.role)) return false;
  return PERMISSIONS[session.role].includes(action);
}

/** Roles que ven todas las marcas sin importar `member_brand`. */
export function seesAllBrands(role: string): boolean {
  return role === "owner" || role === "admin";
}

/** `null` = todas las marcas; si no, la lista de las asignadas. */
export function allowedBrandIds(
  session: Pick<SessionContext, "role" | "brandIds">
): string[] | null {
  if (seesAllBrands(session.role)) return null;
  return session.brandIds && session.brandIds.length > 0 ? session.brandIds : null;
}

export function canSeeBrand(
  session: Pick<SessionContext, "role" | "brandIds">,
  brandId: string
): boolean {
  const allowed = allowedBrandIds(session);
  return allowed === null || allowed.includes(brandId);
}

/**
 * La marca no está al alcance del usuario. `withAuth` la traduce a 404, igual
 * que una marca inexistente: no se revela que existe.
 */
export class BrandAccessError extends Error {
  constructor(message = "No encontrado") {
    super(message);
    this.name = "BrandAccessError";
  }
}

/** Falta `brandId` y la empresa tiene varias marcas: `withAuth` responde 422. */
export class BrandRequiredError extends Error {
  constructor(message = "Indica la marca (brandId): la empresa tiene varias") {
    super(message);
    this.name = "BrandRequiredError";
  }
}

export function assertBrandAccess(
  session: Pick<SessionContext, "role" | "brandIds">,
  brandId: string
): void {
  if (!canSeeBrand(session, brandId)) throw new BrandAccessError();
}

/**
 * La marca sobre la que actúa una ruta de ajustes.
 *
 * - Con valor: tiene que ser de la empresa, vigente y al alcance del usuario.
 * - Sin valor: si la empresa (o lo que el usuario ve de ella) tiene una sola
 *   marca, esa; con varias, `BrandRequiredError`. Con `fallback`, en vez de
 *   exigirla toma la por defecto (o la primera que el usuario ve): para
 *   lecturas que hoy hacen pantallas sin selector de marca.
 */
export async function resolveBrandParam(
  session: SessionContext,
  brandId: string | null | undefined,
  opts: { fallback?: boolean } = {}
): Promise<Brand> {
  if (brandId) {
    let brand: Brand;
    try {
      brand = await getBrand(session.organizationId, brandId);
    } catch (err) {
      if (err instanceof BrandError) throw new BrandAccessError();
      throw err;
    }
    if (brand.archivedAt) throw new BrandAccessError();
    assertBrandAccess(session, brand.id);
    return brand;
  }
  const brands = await listBrands(session.organizationId);
  const visible = brands.filter((b) => canSeeBrand(session, b.id));
  if (visible.length === 1) return visible[0]!;
  if (visible.length === 0) throw new BrandAccessError();
  if (opts.fallback) return visible.find((b) => b.isDefault) ?? visible[0]!;
  throw new BrandRequiredError();
}

/**
 * Parámetro de marca de las rutas de contenido que puede ser compartido
 * (fichas, documentos, catálogo, variantes): `shared` ⇒ `null` (todas las
 * marcas); cualquier otro valor se resuelve como `resolveBrandParam`.
 */
export const SHARED_BRAND = "shared";

export async function resolveContentBrand(
  session: SessionContext,
  brandId: string | null | undefined,
  opts: { fallback?: boolean } = {}
): Promise<string | null> {
  if (brandId === SHARED_BRAND) return null;
  return (await resolveBrandParam(session, brandId, opts)).id;
}

/**
 * ¿El usuario ve a este contacto? Sin restricción de marcas, siempre (la
 * consulta de la ruta ya filtra por empresa). Con restricción, solo si tiene
 * un lead o una conversación real en alguna de sus marcas.
 */
export async function canSeeContact(
  session: SessionContext,
  contactId: string
): Promise<boolean> {
  const allowed = allowedBrandIds(session);
  if (allowed === null) return true;
  const db = getDb();
  const [lead] = await db
    .select({ id: schema.lead.id })
    .from(schema.lead)
    .where(
      scoped(
        schema.lead.organizationId,
        session.organizationId,
        eq(schema.lead.contactId, contactId),
        inArray(schema.lead.brandId, allowed)
      )
    )
    .limit(1);
  if (lead) return true;
  const [conv] = await db
    .select({ id: schema.conversation.id })
    .from(schema.conversation)
    .where(
      scoped(
        schema.conversation.organizationId,
        session.organizationId,
        eq(schema.conversation.contactId, contactId),
        inArray(schema.conversation.brandId, allowed)
      )
    )
    .limit(1);
  return Boolean(conv);
}

/** Condición SQL «el contacto tiene lead o conversación en estas marcas». */
export function contactInBrands(allowed: string[]) {
  const ids = sql.join(
    allowed.map((id) => sql`${id}`),
    sql`, `
  );
  return or(
    sql`exists (select 1 from lead l where l.contact_id = ${schema.contact.id} and l.brand_id in (${ids}))`,
    sql`exists (select 1 from conversation c where c.contact_id = ${schema.contact.id} and c.brand_id in (${ids}) and c.is_test = false)`
  );
}
