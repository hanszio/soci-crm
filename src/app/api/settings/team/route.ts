import { eq } from "drizzle-orm";
import { z } from "zod";
import { apiError, forbidUnless, parseBody, withAuth } from "@/lib/api";
import { getAuth, runInternalSignup } from "@/lib/auth";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import {
  memberBrandsSchema,
  roleSchema,
  setMemberBrands,
  validateBrandIds,
} from "./brands";

export const dynamic = "force-dynamic";

export const GET = withAuth(async (session) => {
  const db = getDb();
  const members = await db
    .select({
      id: schema.member.id,
      role: schema.member.role,
      createdAt: schema.member.createdAt,
      name: schema.user.name,
      email: schema.user.email,
    })
    .from(schema.member)
    .innerJoin(schema.user, eq(schema.member.userId, schema.user.id))
    .where(scoped(schema.member.organizationId, session.organizationId));
  // 023: las marcas asignadas a cada miembro; lista vacía = ve todas.
  const assigned = await db
    .select({
      memberId: schema.memberBrand.memberId,
      brandId: schema.memberBrand.brandId,
    })
    .from(schema.memberBrand)
    .where(scoped(schema.memberBrand.organizationId, session.organizationId));
  return Response.json({
    members: members.map((m) => ({
      id: m.id,
      role: m.role,
      name: m.name,
      email: m.email,
      brandIds: assigned.filter((a) => a.memberId === m.id).map((a) => a.brandId),
      createdAt: m.createdAt.toISOString(),
    })),
  });
});

const createSchema = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().email(),
  password: z.string().min(8).max(128),
  /** 023: rol de la cuenta; por defecto `member`, como antes. */
  role: roleSchema.optional(),
  /** 023: marcas que atiende; ausente o vacía = todas. */
  brandIds: memberBrandsSchema.optional(),
});

/**
 * Alta de cuenta de equipo (owner only): email + contraseña temporal (FR-061),
 * con su rol y sus marcas.
 */
export const POST = withAuth(async (session, req: Request) => {
  const denied = forbidUnless(session, "team.manage", "Solo el propietario puede crear cuentas");
  if (denied) return denied;
  const body = await parseBody(req, createSchema);
  if (!body.ok) return body.response;

  // Las marcas se validan ANTES de crear la cuenta: una ajena no deja una
  // cuenta a medias.
  const brandIds = body.data.brandIds ?? [];
  const invalid = await validateBrandIds(session.organizationId, brandIds);
  if (invalid) return invalid;

  const auth = getAuth();
  let newUserId: string;
  try {
    const result = await runInternalSignup(() =>
      auth.api.signUpEmail({
        body: {
          name: body.data.name,
          email: body.data.email,
          password: body.data.password,
        },
      })
    );
    newUserId = result.user.id;
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "No se pudo crear la cuenta";
    if (/exist/i.test(message)) {
      return apiError(409, "duplicate", "Ya existe una cuenta con ese correo");
    }
    return apiError(422, "invalid", message);
  }

  const db = getDb();
  const memberId = newId("member");
  const inserted = await db
    .insert(schema.member)
    .values({
      id: memberId,
      organizationId: session.organizationId,
      userId: newUserId,
      role: body.data.role ?? "member",
    })
    .onConflictDoNothing()
    .returning({ id: schema.member.id });
  if (inserted[0]) {
    await setMemberBrands(session.organizationId, inserted[0].id, brandIds);
  }

  return Response.json({ ok: true, memberId: inserted[0]?.id ?? null }, { status: 201 });
});
