import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { desc, eq, inArray, isNull } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import { getLicense, LicenseError, licenseProblem, seatsUsed, type WaWebLicense } from "@/server/waweb/license";

/**
 * Tokens personales de la extensión de WhatsApp Web. Cada uno pertenece a una
 * marca. El valor en claro se entrega una sola vez, al crearlo: en la base solo
 * queda su hash SHA-256, y ni uno ni otro salen en logs o listados.
 */

const TOKEN_PREFIX = "soci_wwt_";
/** 32 bytes en base64url. */
const TOKEN_PATTERN = new RegExp(`^${TOKEN_PREFIX}[A-Za-z0-9_-]{43}$`);

export function generateWaWebToken(): string {
  return `${TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;
}

export function hashWaWebToken(raw: string): string {
  return createHash("sha256").update(raw).digest("hex");
}

/** Descarta sin tocar la base lo que no tiene forma de token. */
export function looksLikeWaWebToken(raw: string): boolean {
  return TOKEN_PATTERN.test(raw);
}

export type WaWebTokenView = {
  id: string;
  brandId: string;
  userId: string | null;
  name: string;
  createdAt: Date;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
};

/** Columnas que pueden salir: el hash nunca está entre ellas. */
const viewColumns = {
  id: schema.waWebToken.id,
  brandId: schema.waWebToken.brandId,
  userId: schema.waWebToken.userId,
  name: schema.waWebToken.name,
  createdAt: schema.waWebToken.createdAt,
  lastUsedAt: schema.waWebToken.lastUsedAt,
  revokedAt: schema.waWebToken.revokedAt,
};

/**
 * La marca llega ya validada contra la empresa (`resolveBrandParam`). Lanza
 * `LicenseError` sin licencia vigente o sin puestos libres.
 */
export async function createWaWebToken(input: {
  organizationId: string;
  brandId: string;
  userId: string;
  name: string;
}): Promise<{ token: string; record: WaWebTokenView }> {
  const token = generateWaWebToken();
  const record = await getDb().transaction(async (tx) => {
    // La fila de la licencia queda bloqueada: dos altas a la vez no comparten puesto.
    const [license] = await tx
      .select()
      .from(schema.waWebLicense)
      .where(scoped(schema.waWebLicense.organizationId, input.organizationId))
      .for("update");
    const problem = licenseProblem(license ?? null);
    if (problem) throw new LicenseError(problem);
    if ((await seatsUsed(input.organizationId, tx)) >= license!.seats) {
      throw new LicenseError("no_seats");
    }
    const [row] = await tx
      .insert(schema.waWebToken)
      .values({
        id: newId("waWebToken"),
        organizationId: input.organizationId,
        brandId: input.brandId,
        userId: input.userId,
        name: input.name,
        tokenHash: hashWaWebToken(token),
      })
      .returning(viewColumns);
    return row!;
  });
  return { token, record };
}

export async function listWaWebTokens(
  organizationId: string,
  brandIds: string[] | "all"
): Promise<WaWebTokenView[]> {
  if (brandIds !== "all" && brandIds.length === 0) return [];
  return getDb()
    .select(viewColumns)
    .from(schema.waWebToken)
    .where(
      scoped(
        schema.waWebToken.organizationId,
        organizationId,
        brandIds === "all" ? undefined : inArray(schema.waWebToken.brandId, brandIds)
      )
    )
    .orderBy(desc(schema.waWebToken.createdAt));
}

/** `false` si no existe en la empresa. Revocar dos veces conserva la primera fecha. */
export async function revokeWaWebToken(organizationId: string, id: string): Promise<boolean> {
  const db = getDb();
  const own = scoped(
    schema.waWebToken.organizationId,
    organizationId,
    eq(schema.waWebToken.id, id)
  );
  const [row] = await db
    .select({ id: schema.waWebToken.id })
    .from(schema.waWebToken)
    .where(own)
    .limit(1);
  if (!row) return false;
  await db
    .update(schema.waWebToken)
    .set({ revokedAt: new Date() })
    .where(
      scoped(
        schema.waWebToken.organizationId,
        organizationId,
        eq(schema.waWebToken.id, id),
        isNull(schema.waWebToken.revokedAt)
      )
    );
  return true;
}

export async function verifyWaWebToken(raw: string): Promise<{
  tokenId: string;
  organizationId: string;
  brandId: string;
  userId: string | null;
} | null> {
  if (!looksLikeWaWebToken(raw)) return null;
  const hash = hashWaWebToken(raw);
  const db = getDb();
  // Única consulta de tokens sin `scoped()`: la empresa se conoce recién al encontrar el
  // token. El hash es UNIQUE y solo lo produce quien tiene el valor en claro.
  const [row] = await db
    .select({
      id: schema.waWebToken.id,
      organizationId: schema.waWebToken.organizationId,
      brandId: schema.waWebToken.brandId,
      userId: schema.waWebToken.userId,
      tokenHash: schema.waWebToken.tokenHash,
      revokedAt: schema.waWebToken.revokedAt,
    })
    .from(schema.waWebToken)
    .where(eq(schema.waWebToken.tokenHash, hash))
    .limit(1);
  if (!row) return null;
  const stored = Buffer.from(row.tokenHash);
  const computed = Buffer.from(hash);
  if (stored.length !== computed.length || !timingSafeEqual(stored, computed)) return null;
  if (row.revokedAt !== null) return null;
  if (!(await stillAllowed(row))) return null;
  try {
    await db
      .update(schema.waWebToken)
      .set({ lastUsedAt: new Date() })
      .where(
        scoped(
          schema.waWebToken.organizationId,
          row.organizationId,
          eq(schema.waWebToken.id, row.id)
        )
      );
  } catch {
    // Best-effort: anotar el último uso no puede tumbar la verificación.
    console.warn("[waweb] no se pudo anotar last_used_at del token", row.id);
  }
  return {
    tokenId: row.id,
    organizationId: row.organizationId,
    brandId: row.brandId,
    userId: row.userId,
  };
}

/**
 * El token vale mientras valga lo que lo respalda: su marca sigue activa y su
 * dueño sigue en la empresa. Sacar a alguien del equipo lo deja sin efecto.
 */
async function stillAllowed(token: {
  organizationId: string;
  brandId: string;
  userId: string | null;
}): Promise<boolean> {
  const db = getDb();
  const [brand] = await db
    .select({ id: schema.brand.id })
    .from(schema.brand)
    .where(
      scoped(
        schema.brand.organizationId,
        token.organizationId,
        eq(schema.brand.id, token.brandId),
        isNull(schema.brand.archivedAt)
      )
    )
    .limit(1);
  if (!brand) return false;
  if (token.userId === null) return true;
  const [member] = await db
    .select({ id: schema.member.id })
    .from(schema.member)
    .where(
      scoped(
        schema.member.organizationId,
        token.organizationId,
        eq(schema.member.userId, token.userId)
      )
    )
    .limit(1);
  return Boolean(member);
}

/**
 * Identidad del pedido por su `Authorization: Bearer …`, o null. Trae la
 * licencia de la empresa; si vale o no lo decide `authorizeExtension`.
 */
export async function authenticateWaWeb(
  req: Request
): Promise<
  (NonNullable<Awaited<ReturnType<typeof verifyWaWebToken>>> & { license: WaWebLicense | null }) | null
> {
  const raw = /^Bearer\s+(\S+)$/i.exec(req.headers.get("authorization")?.trim() ?? "")?.[1];
  const auth = raw ? await verifyWaWebToken(raw) : null;
  return auth ? { ...auth, license: await getLicense(auth.organizationId) } : null;
}
