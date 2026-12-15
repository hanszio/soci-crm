/**
 * Identidad legal que renderizan las páginas públicas /legal/*.
 *
 * ANTES de enviar la App Review de Meta, el dueño debe reemplazar cada valor
 * "PENDIENTE" (razón social, RUC, domicilio y correo de contacto) por los datos
 * reales. No inventar valores: Meta compara estas páginas con la verificación
 * del negocio.
 */
export const LEGAL = {
  brandName: "Soci",
  providerName: "Vibe Digital Agency",
  legalName: "PENDIENTE",
  ruc: "PENDIENTE",
  address: "PENDIENTE",
  city: "Cusco, Perú",
  contactEmail: "PENDIENTE",
  lastUpdated: "2026-12-08",
} as const;

export const LEGAL_PAGES = [
  { href: "/legal/privacy", label: "Política de privacidad" },
  { href: "/legal/terms", label: "Términos del servicio" },
  { href: "/legal/data-deletion", label: "Eliminación de datos" },
] as const;

/** "8 de diciembre de 2026" a partir de una fecha ISO (sin zona horaria). */
export function formatLegalDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Intl.DateTimeFormat("es-PE", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1)));
}
