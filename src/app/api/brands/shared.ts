import { z } from "zod";
import type { Brand } from "@/server/brands";

/**
 * 023 — Piezas comunes de `/api/brands` y `/api/brands/[id]` (un `route.ts`
 * solo puede exportar los métodos HTTP).
 */

/** 023 — Lo que viaja de una marca por la API (sin la empresa). */
export function publicBrand(b: Brand) {
  return {
    id: b.id,
    name: b.name,
    slug: b.slug,
    color: b.color,
    logo: b.logo,
    address: b.address,
    timezone: b.timezone,
    businessHours: b.businessHours,
    position: b.position,
    isDefault: b.isDefault,
    whatsappTransport: b.whatsappTransport,
    archivedAt: b.archivedAt?.toISOString() ?? null,
  };
}

const HEX = /^#[0-9a-fA-F]{6}$/;
const intervalSchema = z.object({ start: z.string(), end: z.string() });

export const brandFieldsSchema = z.object({
  name: z.string().trim().min(1).max(80),
  slug: z.string().trim().max(40).nullish(),
  color: z.string().regex(HEX, "Color en hex (#0d5bff)").nullish(),
  logo: z.string().trim().max(2000).nullish(),
  address: z.string().trim().max(500).nullish(),
  timezone: z
    .string()
    .refine((tz) => {
      try {
        new Intl.DateTimeFormat("es", { timeZone: tz });
        return true;
      } catch {
        return false;
      }
    }, "Zona horaria desconocida")
    .optional(),
  businessHours: z.record(z.string(), z.array(intervalSchema)).nullish(),
});
