import { eq } from "drizzle-orm";
import { z } from "zod";
import { apiError, forbidUnless, parseBody, withAuth } from "@/lib/api";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import {
  memberBrandsSchema,
  roleSchema,
  setMemberBrands,
  validateBrandIds,
} from "../brands";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const patchSchema = z
  .object({
    role: roleSchema.optional(),
    /** Reemplaza las marcas del miembro; vacía = todas. */
    brandIds: memberBrandsSchema.optional(),
  })
  .refine((b) => b.role !== undefined || b.brandIds !== undefined, {
    message: "Nada que actualizar",
  });

/** 023 — Cambia rol y marcas de un miembro (solo el dueño; al dueño no se le cambia). */
export const PATCH = withAuth(async (session, req: Request, ctx: Params) => {
  const denied = forbidUnless(session, "team.manage", "Solo el propietario edita el equipo");
  if (denied) return denied;
  const { id } = await ctx.params;
  const body = await parseBody(req, patchSchema);
  if (!body.ok) return body.response;

  const db = getDb();
  const [target] = await db
    .select({ id: schema.member.id, role: schema.member.role })
    .from(schema.member)
    .where(
      scoped(schema.member.organizationId, session.organizationId, eq(schema.member.id, id))
    )
    .limit(1);
  if (!target) return apiError(404, "not_found", "Miembro no encontrado");
  if (target.role === "owner") {
    return apiError(409, "is_owner", "El rol y las marcas del dueño no se cambian");
  }

  if (body.data.brandIds) {
    const invalid = await validateBrandIds(session.organizationId, body.data.brandIds);
    if (invalid) return invalid;
  }
  if (body.data.role) {
    await db
      .update(schema.member)
      .set({ role: body.data.role })
      .where(
        scoped(schema.member.organizationId, session.organizationId, eq(schema.member.id, id))
      );
  }
  if (body.data.brandIds) {
    await setMemberBrands(session.organizationId, id, body.data.brandIds);
  }
  return Response.json({
    member: {
      id,
      role: body.data.role ?? target.role,
      ...(body.data.brandIds ? { brandIds: body.data.brandIds } : {}),
    },
  });
});
