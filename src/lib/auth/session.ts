import { and, eq } from "drizzle-orm";
import { headers } from "next/headers";
import { getAuth } from "@/lib/auth";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { resolveMembership } from "@/server/auth/on-signup";

export type SessionContext = {
  userId: string;
  organizationId: string;
  role: string;
  /**
   * 023 — Marcas asignadas en `member_brand`; `null` = todas (sin filas, o un
   * rol que siempre las ve). Leer con `allowedBrandIds()` de `permissions.ts`.
   */
  brandIds: string[] | null;
};

/** Las marcas asignadas a la membresía del usuario; sin filas ⇒ `null`. */
async function resolveBrandIds(
  userId: string,
  organizationId: string,
  role: string
): Promise<string[] | null> {
  // Dueño y admin ven todas: ni se consulta.
  if (role === "owner" || role === "admin") return null;
  const rows = await getDb()
    .select({ brandId: schema.memberBrand.brandId })
    .from(schema.memberBrand)
    .innerJoin(
      schema.member,
      and(
        eq(schema.member.id, schema.memberBrand.memberId),
        eq(schema.member.userId, userId)
      )
    )
    .where(scoped(schema.memberBrand.organizationId, organizationId));
  return rows.length > 0 ? rows.map((r) => r.brandId) : null;
}

export class UnauthorizedError extends Error {
  constructor(message = "No autenticado") {
    super(message);
    this.name = "UnauthorizedError";
  }
}

/**
 * Sesión + organización activa para route handlers y server components.
 * Lanza UnauthorizedError si no hay sesión u organización.
 */
export async function requireSession(): Promise<SessionContext> {
  const auth = getAuth();
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) throw new UnauthorizedError();
  // La sesión puede crearse antes de que la membresía exista (registro
  // inicial) — la membresía en BD es la fuente de verdad de org + rol.
  const membership = await resolveMembership(session.user.id);
  if (!membership) {
    throw new UnauthorizedError("Sesión sin organización activa");
  }
  return {
    userId: session.user.id,
    organizationId: membership.organizationId,
    role: membership.role,
    brandIds: await resolveBrandIds(
      session.user.id,
      membership.organizationId,
      membership.role
    ),
  };
}

/** Igual que requireSession pero devuelve null en vez de lanzar. */
export async function getSessionOrNull(): Promise<SessionContext | null> {
  try {
    return await requireSession();
  } catch {
    return null;
  }
}
