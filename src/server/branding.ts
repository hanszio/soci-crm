import { eq } from "drizzle-orm";
import { getSessionOrNull } from "@/lib/auth/session";
import { getDb, schema } from "@/lib/db";
import {
  DEFAULT_BRANDING,
  normalizeBranding,
  type Branding,
} from "@/lib/branding";
import { getBrand, listBrands, type Brand } from "@/server/brands";

/** Marca guardada en organization.metadata (JSON de Better Auth). */

function parseMetadata(metadata: string | null): Record<string, unknown> {
  if (!metadata) return {};
  try {
    const parsed = JSON.parse(metadata) as unknown;
    return typeof parsed === "object" && parsed !== null
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/**
 * Marca + a qué organización pertenece.
 *
 * El icono se guarda como archivo en `MEDIA_DIR/{organizationId}/favicon`, así
 * que servirlo necesita el id — y la ruta que lo sirve es pública (el login
 * también tiene pestaña), donde no hay sesión de la que sacarlo.
 */
export async function getBrandingContext(
  organizationId?: string | null
): Promise<{ organizationId: string | null; branding: Branding }> {
  const db = getDb();
  const rows = organizationId
    ? await db
        .select({ id: schema.organization.id, metadata: schema.organization.metadata })
        .from(schema.organization)
        .where(eq(schema.organization.id, organizationId))
        .limit(1)
    : // Sin sesión (login, layout raíz): la única organización de la instancia.
      await db
        .select({ id: schema.organization.id, metadata: schema.organization.metadata })
        .from(schema.organization)
        .limit(1);
  if (!rows[0]) return { organizationId: null, branding: DEFAULT_BRANDING };
  const meta = parseMetadata(rows[0].metadata);
  return {
    organizationId: rows[0].id,
    branding: normalizeBranding(
      (meta.branding as Partial<Branding> | undefined) ?? null
    ),
  };
}

/**
 * La marca que le toca a QUIEN ESTÁ MIRANDO: la de su organización si hay
 * sesión; si no (login, páginas públicas), la de la instancia. Con varias
 * empresas en una instancia, el acento, el título de la pestaña y el icono
 * salen de aquí — no de "la primera organización".
 */
export async function getViewerBrandingContext(): Promise<{
  organizationId: string | null;
  branding: Branding;
}> {
  const session = await getSessionOrNull().catch(() => null);
  return getBrandingContext(session?.organizationId ?? null);
}

/** 023 — Lo que el agente sabe de la marca con la que atiende. */
export type ConversationBranding = Branding & {
  address: string | null;
  businessHours: Brand["businessHours"];
  timezone: string;
  /** La empresa opera más de una marca: hay que no mezclarlas. */
  multiBrand: boolean;
};

export async function getBranding(
  organizationId: string,
  brandId: string
): Promise<ConversationBranding>;
export async function getBranding(
  organizationId?: string | null
): Promise<Branding>;
export async function getBranding(
  organizationId?: string | null,
  brandId?: string
): Promise<Branding | ConversationBranding> {
  const { branding } = await getBrandingContext(organizationId);
  if (!organizationId || !brandId) return branding;
  const brands = await listBrands(organizationId);
  const brand =
    brands.find((b) => b.id === brandId) ??
    (await getBrand(organizationId, brandId));
  // Con una sola marca manda la identidad de la empresa (Configuración →
  // Marca), como siempre; con varias, cada una habla con la suya.
  const multiBrand = !brand.isDefault || brands.length > 1;
  return {
    ...branding,
    name: multiBrand ? brand.name : branding.name,
    accent: multiBrand ? (brand.color ?? branding.accent) : branding.accent,
    address: brand.address,
    businessHours: brand.businessHours,
    timezone: brand.timezone,
    multiBrand,
  };
}

export async function saveBranding(
  organizationId: string,
  branding: Branding
): Promise<void> {
  const db = getDb();
  const rows = await db
    .select({ metadata: schema.organization.metadata })
    .from(schema.organization)
    .where(eq(schema.organization.id, organizationId))
    .limit(1);
  const meta = parseMetadata(rows[0]?.metadata ?? null);
  meta.branding = normalizeBranding(branding);
  await db
    .update(schema.organization)
    .set({ metadata: JSON.stringify(meta) })
    .where(eq(schema.organization.id, organizationId));
}
