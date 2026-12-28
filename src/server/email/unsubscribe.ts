import { createHmac, timingSafeEqual } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { scoped } from "@/lib/db/tenant";
import { isLang, type Lang } from "@/lib/languages";

/**
 * 027 — Baja de correo sin sesión: el enlace lleva un token firmado con
 * HMAC-SHA256 (clave derivada de `BETTER_AUTH_SECRET` con el contexto
 * `email-unsub`, para no reutilizar la misma clave en dos usos). El token
 * dice a qué contacto de qué empresa da de baja y en qué idioma mostrar la
 * página; no expira (una baja tiene que funcionar meses después).
 */

const CONTEXT = "email-unsub";

function key(secret = getEnv().BETTER_AUTH_SECRET): Buffer {
  return createHmac("sha256", secret).update(CONTEXT).digest();
}

function b64url(buf: Buffer | string): string {
  return Buffer.from(buf).toString("base64url");
}

function sign(payload: string, secret?: string): string {
  return createHmac("sha256", key(secret)).update(payload).digest().subarray(0, 18).toString("base64url");
}

export type UnsubscribePayload = { organizationId: string; contactId: string; lang: Lang };

export function createUnsubscribeToken(p: UnsubscribePayload, secret?: string): string {
  const payload = b64url(`${p.organizationId}.${p.contactId}.${p.lang}`);
  return `${payload}.${sign(payload, secret)}`;
}

/** Token → datos, o null si está mal formado o la firma no coincide. */
export function verifyUnsubscribeToken(token: string, secret?: string): UnsubscribePayload | null {
  const [payload, mac] = token.split(".");
  if (!payload || !mac || token.split(".").length !== 2) return null;
  const expected = Buffer.from(sign(payload, secret));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  let decoded: string;
  try {
    decoded = Buffer.from(payload, "base64url").toString("utf8");
  } catch {
    return null;
  }
  const [organizationId, contactId, lang] = decoded.split(".");
  if (!organizationId || !contactId) return null;
  return { organizationId, contactId, lang: isLang(lang) ? lang : "es" };
}

/** Página de confirmación (enlace del cuerpo). */
export function unsubscribePageUrl(token: string, base = getEnv().APP_BASE_URL): string {
  return `${base.replace(/\/+$/, "")}/u/${token}`;
}

/** Destino de un clic (RFC 8058, cabecera `List-Unsubscribe`): acepta POST. */
export function unsubscribeApiUrl(token: string, base = getEnv().APP_BASE_URL): string {
  return `${base.replace(/\/+$/, "")}/api/email/unsubscribe?token=${encodeURIComponent(token)}`;
}

/** Cabeceras de baja de un clic que piden Gmail y Yahoo. */
export function unsubscribeHeaders(token: string, base?: string): Record<string, string> {
  return {
    "List-Unsubscribe": `<${unsubscribeApiUrl(token, base)}>`,
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  };
}

/** Marca la baja de correo. Idempotente: si ya la tenía, no cambia la fecha. */
export async function applyEmailUnsubscribe(p: UnsubscribePayload): Promise<boolean> {
  const db = getDb();
  const [contact] = await db
    .select({ id: schema.contact.id })
    .from(schema.contact)
    .where(scoped(schema.contact.organizationId, p.organizationId, eq(schema.contact.id, p.contactId)))
    .limit(1);
  if (!contact) return false;
  await db
    .update(schema.contact)
    .set({ emailOptedOutAt: new Date(), updatedAt: new Date() })
    .where(
      scoped(
        schema.contact.organizationId,
        p.organizationId,
        and(eq(schema.contact.id, p.contactId), isNull(schema.contact.emailOptedOutAt))
      )
    );
  return true;
}
