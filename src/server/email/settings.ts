import { eq } from "drizzle-orm";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import type { SmtpConfig } from "@/server/email/smtp";

/**
 * 027 — SMTP de cada marca. La contraseña se guarda cifrada (AES-256-GCM,
 * `lib/crypto`) y jamás sale de aquí: la vista para el cliente solo dice si
 * hay una (`hasPassword`).
 */

type Row = typeof schema.brandEmail.$inferSelect;

export type BrandEmailView = {
  brandId: string;
  host: string;
  port: number;
  secure: boolean;
  username: string;
  hasPassword: boolean;
  fromName: string;
  fromEmail: string;
  replyTo: string | null;
  enabled: boolean;
  updatedAt: string;
};

export function toView(row: Row): BrandEmailView {
  return {
    brandId: row.brandId,
    host: row.host,
    port: row.port,
    secure: row.secure,
    username: row.username,
    hasPassword: Boolean(row.passwordCipher),
    fromName: row.fromName,
    fromEmail: row.fromEmail,
    replyTo: row.replyTo,
    enabled: row.enabled,
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function getRow(organizationId: string, brandId: string): Promise<Row | null> {
  const [row] = await getDb()
    .select()
    .from(schema.brandEmail)
    .where(scoped(schema.brandEmail.organizationId, organizationId, eq(schema.brandEmail.brandId, brandId)))
    .limit(1);
  return row ?? null;
}

export async function getBrandEmailView(organizationId: string, brandId: string): Promise<BrandEmailView | null> {
  const row = await getRow(organizationId, brandId);
  return row ? toView(row) : null;
}

export type BrandEmailInput = {
  host: string;
  port: number;
  secure: boolean;
  username: string;
  /** Ausente ⇒ se conserva la guardada (no hace falta volver a pegarla). */
  password?: string;
  fromName: string;
  fromEmail: string;
  replyTo?: string | null;
  enabled: boolean;
};

export class EmailSettingsError extends Error {
  code: "password_required";
  constructor(code: EmailSettingsError["code"], message: string) {
    super(message);
    this.name = "EmailSettingsError";
    this.code = code;
  }
}

export async function saveBrandEmail(
  organizationId: string,
  brandId: string,
  input: BrandEmailInput
): Promise<BrandEmailView> {
  const existing = await getRow(organizationId, brandId);
  let secret: { cipher: string; iv: string; tag: string };
  if (input.password) {
    secret = encryptSecret(input.password);
  } else if (existing) {
    secret = { cipher: existing.passwordCipher, iv: existing.passwordIv, tag: existing.passwordTag };
  } else {
    throw new EmailSettingsError("password_required", "Falta la contraseña del correo");
  }
  const values = {
    host: input.host,
    port: input.port,
    secure: input.secure,
    username: input.username,
    passwordCipher: secret.cipher,
    passwordIv: secret.iv,
    passwordTag: secret.tag,
    fromName: input.fromName,
    fromEmail: input.fromEmail,
    replyTo: input.replyTo ?? null,
    enabled: input.enabled,
    updatedAt: new Date(),
  };
  const [row] = await getDb()
    .insert(schema.brandEmail)
    .values({ brandId, organizationId, ...values })
    .onConflictDoUpdate({ target: schema.brandEmail.brandId, set: values })
    .returning();
  return toView(row!);
}

export async function deleteBrandEmail(organizationId: string, brandId: string): Promise<void> {
  await getDb()
    .delete(schema.brandEmail)
    .where(scoped(schema.brandEmail.organizationId, organizationId, eq(schema.brandEmail.brandId, brandId)));
}

/** Lo que necesita el envío: SMTP con la contraseña en claro y el remitente. Null si no hay o está desactivado. */
export async function loadBrandEmailForSend(
  organizationId: string,
  brandId: string
): Promise<{ smtp: SmtpConfig; from: { name: string; email: string }; replyTo: string | null } | null> {
  const row = await getRow(organizationId, brandId);
  if (!row || !row.enabled) return null;
  return {
    smtp: {
      host: row.host,
      port: row.port,
      secure: row.secure,
      username: row.username,
      password: decryptSecret({ cipher: row.passwordCipher, iv: row.passwordIv, tag: row.passwordTag }),
    },
    from: { name: row.fromName, email: row.fromEmail },
    replyTo: row.replyTo,
  };
}

/** ¿La marca tiene correo listo para enviar? (sin descifrar nada) */
export async function brandEmailReady(organizationId: string, brandId: string): Promise<boolean> {
  const row = await getRow(organizationId, brandId);
  return Boolean(row?.enabled);
}
