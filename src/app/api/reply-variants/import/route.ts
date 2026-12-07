import { z } from "zod";
import { forbidUnless, parseBody, withAuth } from "@/lib/api";
import { resolveBrandParam, SHARED_BRAND } from "@/lib/auth/permissions";
import { addVariants } from "@/server/replies/bank";

export const dynamic = "force-dynamic";

const schema = z.object({
  source: z.enum(["owner", "mined", "ai"]).default("mined"),
  variants: z
    .array(z.object({ key: z.string().min(1), text: z.string().min(2).max(500) }))
    .min(1)
    .max(500),
  brandId: z.string().min(1).optional(),
  shared: z.boolean().optional(),
});

/**
 * Carga masiva de variantes — lo que produce `scripts/wa-mine.mjs` al minar
 * chats reales exportados de WhatsApp. Duplicados y claves desconocidas se
 * saltan, no fallan.
 *
 * 023: van a la marca `brandId` (cuerpo o `?brandId=`; sin ella, la de por
 * defecto) o, con `shared: true`, a todas.
 */
export const POST = withAuth(async (session, req: Request) => {
  const denied = forbidUnless(session, "agent.manage", "Solo el propietario o un admin editan las respuestas");
  if (denied) return denied;
  const body = await parseBody(req, schema);
  if (!body.ok) return body.response;
  const wanted = body.data.brandId ?? new URL(req.url).searchParams.get("brandId");
  const brandId =
    body.data.shared || wanted === SHARED_BRAND
      ? null
      : (await resolveBrandParam(session, wanted, { fallback: true })).id;
  const res = await addVariants(
    session.organizationId,
    body.data.variants,
    body.data.source ?? "mined",
    brandId
  );
  return Response.json(res, { status: 201 });
});
