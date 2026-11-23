import { z } from "zod";
import { parseBody, withAuth } from "@/lib/api";
import { searchKnowledge } from "@/server/knowledge/search";

export const dynamic = "force-dynamic";

const schema = z.object({ query: z.string().trim().min(1).max(1200) });

/**
 * "Probar búsqueda": lo mismo que haría el agente con ese mensaje — los
 * fragmentos que encontraría y, con Jev disponible, cómo los juzga.
 */
export const POST = withAuth(async (session, req: Request) => {
  const body = await parseBody(req, schema);
  if (!body.ok) return body.response;
  return Response.json(await searchKnowledge(session.organizationId, body.data.query));
});
