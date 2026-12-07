import { z } from "zod";
import { apiError, forbidUnless, parseBody, withAuth } from "@/lib/api";
import { resolveBrandParam, resolveContentBrand, SHARED_BRAND } from "@/lib/auth/permissions";
import { scoped } from "@/lib/db/tenant";
import { addVariants, listVariants } from "@/server/replies/bank";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { defaultVariants, REPLY_KEYS, REPLY_KEY_META } from "@/server/replies/keys";

export const dynamic = "force-dynamic";

/**
 * Banco de respuestas del negocio, agrupado por clave, con las de fábrica al
 * lado. 023: `?brandId=<marca>` trae las de esa marca más las compartidas (y
 * el trato de su agente); `?brandId=shared`, solo las compartidas.
 */
export const GET = withAuth(async (session, req: Request) => {
  const brandId = await resolveContentBrand(
    session,
    new URL(req.url).searchParams.get("brandId"),
    { fallback: true }
  );
  const rows = (await listVariants(session.organizationId)).filter(
    (r) => r.brandId === null || r.brandId === brandId
  );
  const profile = await getDb()
    .select({ formality: schema.agentProfile.formality })
    .from(schema.agentProfile)
    .where(
      scoped(
        schema.agentProfile.organizationId,
        session.organizationId,
        brandId ? eq(schema.agentProfile.brandId, brandId) : undefined
      )
    )
    .limit(1);
  const defaults = defaultVariants(profile[0]?.formality ?? "usted");
  return Response.json({
    keys: REPLY_KEYS.map((key) => ({
      key,
      ...REPLY_KEY_META[key],
      defaults: defaults[key],
      variants: rows
        .filter((r) => r.key === key)
        .map((r) => ({ id: r.id, brandId: r.brandId, text: r.text, source: r.source, active: r.active })),
    })),
  });
});

const postSchema = z.object({
  key: z.enum(REPLY_KEYS),
  text: z.string().trim().min(2).max(500),
  brandId: z.string().min(1).optional(),
  shared: z.boolean().optional(),
});

/**
 * Alta de una variante en la marca `brandId` (cuerpo o `?brandId=`; sin ella,
 * la de por defecto). `shared: true` la comparte con todas las marcas: solo
 * dueño o admin, que son quienes pasan `agent.manage`.
 */
export const POST = withAuth(async (session, req: Request) => {
  const denied = forbidUnless(session, "agent.manage", "Solo el propietario o un admin editan las respuestas");
  if (denied) return denied;
  const body = await parseBody(req, postSchema);
  if (!body.ok) return body.response;
  const wanted = body.data.brandId ?? new URL(req.url).searchParams.get("brandId");
  const brandId =
    body.data.shared || wanted === SHARED_BRAND
      ? null
      : (await resolveBrandParam(session, wanted, { fallback: true })).id;
  const res = await addVariants(
    session.organizationId,
    [{ key: body.data.key, text: body.data.text }],
    "owner",
    brandId
  );
  if (res.added === 0) return apiError(409, "duplicate", "Esa variante ya existe");
  return Response.json({ ok: true }, { status: 201 });
});
