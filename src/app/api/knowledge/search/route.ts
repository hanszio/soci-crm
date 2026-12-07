import { z } from "zod";
import { parseBody, withAuth } from "@/lib/api";
import { resolveBrandParam } from "@/lib/auth/permissions";
import { searchKnowledge } from "@/server/knowledge/search";

export const dynamic = "force-dynamic";

const schema = z.object({
  query: z.string().trim().min(1).max(1200),
  brandId: z.string().min(1).optional(),
});

/**
 * "Probar búsqueda": lo mismo que haría el agente con ese mensaje — los
 * fragmentos que encontraría y, con Jev disponible, cómo los juzga.
 */
export const POST = withAuth(async (session, req: Request) => {
  const body = await parseBody(req, schema);
  if (!body.ok) return body.response;
  const brand = await resolveBrandParam(
    session,
    body.data.brandId ?? new URL(req.url).searchParams.get("brandId"),
    { fallback: true }
  );
  return Response.json(
    await searchKnowledge(session.organizationId, body.data.query, brand.id)
  );
});
