import { asc, eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { scoped } from "@/lib/db/tenant";
import { getDefaultBrand } from "@/server/brands";

export type Credentials = {
  id: string;
  organizationId: string;
  /** 023: marca dueña del número. */
  brandId: string;
  wabaId: string;
  phoneNumberId: string;
  displayPhoneNumber: string | null;
  verifiedName: string | null;
  status: "connected" | "reconnect_required";
  token: string;
  /** 026: alta manual o en coexistencia con la app WhatsApp Business. */
  onboardingMode: "manual" | "coexistence" | "embedded";
  /** 026: estado de la sincronización (`CoexistenceSyncState`). */
  syncState: unknown;
  syncedAt: Date | null;
};

type Row = typeof schema.metaCredentials.$inferSelect;

/**
 * 023 — Una fila sin marca (anterior al relleno de 0023) se lee como de la
 * marca por defecto de su empresa; 0024 hará la columna NOT NULL.
 */
async function toCredentials(row: Row): Promise<Credentials> {
  return {
    id: row.id,
    organizationId: row.organizationId,
    brandId: row.brandId ?? (await getDefaultBrand(row.organizationId)).id,
    wabaId: row.wabaId,
    phoneNumberId: row.phoneNumberId,
    displayPhoneNumber: row.displayPhoneNumber,
    verifiedName: row.verifiedName,
    status: row.status,
    onboardingMode: row.onboardingMode,
    syncState: row.syncState ?? null,
    syncedAt: row.syncedAt ?? null,
    token: decryptSecret({
      cipher: row.tokenCipher,
      iv: row.tokenIv,
      tag: row.tokenTag,
    }),
  };
}

/** Resuelve la conexión por phone_number_id (enrutamiento del webhook). */
export async function getCredentialsByPhoneNumberId(
  phoneNumberId: string
): Promise<Credentials | null> {
  const db = getDb();
  const rows = await db
    .select()
    .from(schema.metaCredentials)
    .where(eq(schema.metaCredentials.phoneNumberId, phoneNumberId))
    .limit(1);
  return rows[0] ? toCredentials(rows[0]) : null;
}

/** Resuelve la conexión por WABA ID (eventos a nivel WABA, ej. plantillas). */
export async function getCredentialsByWabaId(
  wabaId: string
): Promise<Credentials | null> {
  const db = getDb();
  const rows = await db
    .select()
    .from(schema.metaCredentials)
    .where(eq(schema.metaCredentials.wabaId, wabaId))
    .limit(1);
  return rows[0] ? toCredentials(rows[0]) : null;
}

/** 023 — El número de una marca. Nunca cae a otra marca de la empresa. */
export async function getCredentialsByBrand(
  organizationId: string,
  brandId: string
): Promise<Credentials | null> {
  const db = getDb();
  const rows = await db
    .select()
    .from(schema.metaCredentials)
    .where(
      scoped(
        schema.metaCredentials.organizationId,
        organizationId,
        eq(schema.metaCredentials.brandId, brandId)
      )
    )
    .limit(1);
  return rows[0] ? toCredentials(rows[0]) : null;
}

/** 023 — Todos los números de la empresa (uno por marca conectada). */
export async function listCredentialsByOrg(
  organizationId: string
): Promise<Credentials[]> {
  const db = getDb();
  const rows = await db
    .select()
    .from(schema.metaCredentials)
    .where(scoped(schema.metaCredentials.organizationId, organizationId))
    .orderBy(asc(schema.metaCredentials.createdAt));
  return Promise.all(rows.map(toCredentials));
}

export class CredentialsError extends Error {
  code: "number_taken";
  constructor(code: CredentialsError["code"], message: string) {
    super(message);
    this.name = "CredentialsError";
    this.code = code;
  }
}

/**
 * Guarda (o reconecta) el número de una marca. La llave es `phone_number_id`:
 * un número pertenece a una sola empresa y a una sola marca. Si la marca ya
 * tenía otro número, esa fila se reemplaza (cambio de número de la marca).
 */
export async function saveCredentials(input: {
  organizationId: string;
  brandId: string;
  wabaId: string;
  phoneNumberId: string;
  token: string;
  displayPhoneNumber?: string | null;
  verifiedName?: string | null;
  /** 026: sin él, la fila conserva su modo (nueva: `manual`). */
  onboardingMode?: "manual" | "coexistence" | "embedded";
  /** 027: PIN de dos pasos con el que se registró un número nuevo. */
  pin?: string;
}): Promise<void> {
  const db = getDb();
  const enc = encryptSecret(input.token);
  const pinEnc = input.pin ? encryptSecret(input.pin) : null;
  const fields = {
    // Sin PIN nuevo se conserva el que hubiera (una reconexión manual del
    // mismo número no debe perderlo).
    ...(pinEnc ? { pinCipher: pinEnc.cipher, pinIv: pinEnc.iv, pinTag: pinEnc.tag } : {}),
    brandId: input.brandId,
    wabaId: input.wabaId,
    phoneNumberId: input.phoneNumberId,
    displayPhoneNumber: input.displayPhoneNumber ?? null,
    verifiedName: input.verifiedName ?? null,
    tokenCipher: enc.cipher,
    tokenIv: enc.iv,
    tokenTag: enc.tag,
    status: "connected" as const,
    ...(input.onboardingMode ? { onboardingMode: input.onboardingMode } : {}),
  };

  // El enrutamiento del webhook es global por número: si otra empresa ya lo
  // tiene, guardarlo aquí le robaría sus mensajes.
  const [owner] = await db
    .select({
      id: schema.metaCredentials.id,
      organizationId: schema.metaCredentials.organizationId,
      brandId: schema.metaCredentials.brandId,
    })
    .from(schema.metaCredentials)
    .where(eq(schema.metaCredentials.phoneNumberId, input.phoneNumberId))
    .limit(1);
  if (owner && owner.organizationId !== input.organizationId) {
    throw new CredentialsError(
      "number_taken",
      "Ese número de WhatsApp ya está conectado en otra empresa"
    );
  }
  // 024: una credencial por marca (`meta_credentials_brand_uq`). Pasar el
  // número a otra marca de la misma empresa chocaría con la fila de esa
  // marca (o le quitaría el número a la primera sin avisar): se rechaza y
  // se desconecta primero desde la marca que lo tiene.
  if (owner && owner.brandId !== input.brandId) {
    throw new CredentialsError(
      "number_taken",
      "Ese número de WhatsApp ya está conectado en otra marca de la empresa"
    );
  }

  // Reemplazo de número: la marca ya tenía una fila con otro número.
  if (!owner) {
    const [current] = await db
      .select({ id: schema.metaCredentials.id })
      .from(schema.metaCredentials)
      .where(
        scoped(
          schema.metaCredentials.organizationId,
          input.organizationId,
          eq(schema.metaCredentials.brandId, input.brandId)
        )
      )
      .limit(1);
    if (current) {
      // 026: número nuevo, alta nueva: su sincronización empieza de cero.
      await db
        .update(schema.metaCredentials)
        .set({ ...fields, syncState: null, syncedAt: null, updatedAt: new Date() })
        .where(
          scoped(
            schema.metaCredentials.organizationId,
            input.organizationId,
            eq(schema.metaCredentials.id, current.id)
          )
        );
      return;
    }
  }

  await db
    .insert(schema.metaCredentials)
    .values({
      id: newId("credentials"),
      organizationId: input.organizationId,
      ...fields,
    })
    .onConflictDoUpdate({
      target: schema.metaCredentials.phoneNumberId,
      set: { ...fields, updatedAt: new Date() },
    });
}

/** Marca la conexión de UNA marca como vencida (token inválido en runtime). */
export async function markReconnectRequired(
  organizationId: string,
  brandId: string
): Promise<void> {
  const db = getDb();
  await db
    .update(schema.metaCredentials)
    .set({ status: "reconnect_required", updatedAt: new Date() })
    .where(
      scoped(
        schema.metaCredentials.organizationId,
        organizationId,
        eq(schema.metaCredentials.brandId, brandId)
      )
    );
}

/** Últimos 4 caracteres del token para mostrar en UI (jamás el token). */
export function tokenLast4(token: string): string {
  return token.slice(-4);
}
