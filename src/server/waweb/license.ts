import { count, isNull, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";

/**
 * Licencia de la extensión de WhatsApp Web por empresa: vigencia y puestos
 * (tokens sin revocar). La administra la plataforma. Si sobran tokens porque se
 * bajaron los puestos, valen los `seats` más antiguos.
 */

export type WaWebLicense = typeof schema.waWebLicense.$inferSelect;

export type LicenseCode = "no_license" | "expired" | "no_seats" | "seat_exceeded";

const MESSAGES: Record<LicenseCode, string> = {
  no_license: "Sin licencia: pide una a tu proveedor de Soci",
  expired: "La licencia de la extensión venció: contacta a tu proveedor de Soci",
  no_seats: "No quedan puestos en la licencia: revoca un token o pide más puestos a tu proveedor de Soci",
  seat_exceeded: "El puesto de este token excede la licencia: revoca otro token o pide más puestos a tu proveedor de Soci",
};

export class LicenseError extends Error {
  constructor(readonly code: LicenseCode) {
    super(MESSAGES[code]);
    this.name = "LicenseError";
  }
}

/** Por qué la licencia no vale en `now`, o null si está vigente. */
export function licenseProblem(
  license: Pick<WaWebLicense, "validUntil"> | null,
  now: Date = new Date()
): "no_license" | "expired" | null {
  if (!license) return "no_license";
  return license.validUntil && license.validUntil.getTime() <= now.getTime() ? "expired" : null;
}

/**
 * Por qué un token no puede usar la extensión, o null. `olderActive` son los
 * tokens sin revocar de la empresa creados antes que él.
 */
export function tokenLicenseProblem(
  license: Pick<WaWebLicense, "validUntil" | "seats"> | null,
  olderActive: number,
  now: Date = new Date()
): LicenseCode | null {
  return licenseProblem(license, now) ?? (olderActive >= license!.seats ? "seat_exceeded" : null);
}

export function licenseMessage(code: LicenseCode): string {
  return MESSAGES[code];
}

/**
 * Tokens sin revocar de la empresa creados antes que `tokenId` (a igual fecha
 * desempata el id). La fecha se compara dentro de la base: un `Date` de JS
 * pierde los microsegundos.
 */
export async function olderActiveTokens(organizationId: string, tokenId: string): Promise<number> {
  const token = schema.waWebToken;
  const [row] = await getDb()
    .select({ older: count() })
    .from(token)
    .where(
      scoped(
        token.organizationId,
        organizationId,
        isNull(token.revokedAt),
        sql`(${token.createdAt}, ${token.id}) < (select t.created_at, t.id from ${token} as t where t.id = ${tokenId} and t.organization_id = ${organizationId})`
      )
    );
  return row?.older ?? 0;
}

export async function getLicense(organizationId: string): Promise<WaWebLicense | null> {
  const [row] = await getDb()
    .select()
    .from(schema.waWebLicense)
    .where(scoped(schema.waWebLicense.organizationId, organizationId))
    .limit(1);
  return row ?? null;
}

export async function assertLicenseActive(organizationId: string): Promise<WaWebLicense> {
  const license = await getLicense(organizationId);
  const problem = licenseProblem(license);
  if (problem) throw new LicenseError(problem);
  return license!;
}

/** Tokens sin revocar de la empresa, de todas sus marcas. */
export async function seatsUsed(
  organizationId: string,
  db: Pick<ReturnType<typeof getDb>, "select"> = getDb()
): Promise<number> {
  const [row] = await db
    .select({ used: count() })
    .from(schema.waWebToken)
    .where(
      scoped(schema.waWebToken.organizationId, organizationId, isNull(schema.waWebToken.revokedAt))
    );
  return row?.used ?? 0;
}

/** Alta o reemplazo de la licencia de una empresa. */
export async function saveLicense(input: {
  organizationId: string;
  seats: number;
  validUntil: Date | null;
  notes?: string | null;
}): Promise<WaWebLicense> {
  const values = {
    seats: input.seats,
    validUntil: input.validUntil,
    // Sin `notes` en el pedido se conservan las guardadas.
    ...(input.notes === undefined ? {} : { notes: input.notes }),
    updatedAt: new Date(),
  };
  const [row] = await getDb()
    .insert(schema.waWebLicense)
    .values({ organizationId: input.organizationId, ...values })
    .onConflictDoUpdate({ target: schema.waWebLicense.organizationId, set: values })
    .returning();
  return row!;
}
