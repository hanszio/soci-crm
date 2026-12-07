import { eq } from "drizzle-orm";
import { z } from "zod";
import { apiError } from "@/lib/api";
import { ASSIGNABLE_ROLES } from "@/lib/auth/permissions";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import { listBrands } from "@/server/brands";

/**
 * 023 — Piezas comunes del alta y la edición de miembros: rol asignable y
 * marcas que atiende (`member_brand`; sin filas = todas).
 */

export const roleSchema = z.enum(ASSIGNABLE_ROLES);

export const memberBrandsSchema = z
  .array(z.string().trim().min(1))
  .max(100)
  .refine((ids) => new Set(ids).size === ids.length, "Marcas repetidas");

/** 422 si alguna marca no es de la empresa (o está archivada); si no, `null`. */
export async function validateBrandIds(
  organizationId: string,
  brandIds: string[]
): Promise<Response | null> {
  if (brandIds.length === 0) return null;
  const vigentes = new Set((await listBrands(organizationId)).map((b) => b.id));
  const ajenas = brandIds.filter((id) => !vigentes.has(id));
  return ajenas.length > 0
    ? apiError(422, "invalid_brand", `Marcas que no son de la empresa: ${ajenas.join(", ")}`)
    : null;
}

/** Reemplaza las marcas del miembro por `brandIds` (vacía = todas). */
export async function setMemberBrands(
  organizationId: string,
  memberId: string,
  brandIds: string[]
): Promise<void> {
  await getDb().transaction(async (tx) => {
    await tx
      .delete(schema.memberBrand)
      .where(
        scoped(
          schema.memberBrand.organizationId,
          organizationId,
          eq(schema.memberBrand.memberId, memberId)
        )
      );
    if (brandIds.length > 0) {
      await tx.insert(schema.memberBrand).values(
        brandIds.map((brandId) => ({
          id: newId("memberBrand"),
          organizationId,
          memberId,
          brandId,
        }))
      );
    }
  });
}
