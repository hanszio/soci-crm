import { z } from "zod";
import { apiError, parseBody } from "@/lib/api";
import { addRecipientsByTags, listRecipients } from "@/server/waweb/campaigns";
import { campaignRoute, ownedCampaign } from "@/server/waweb/http";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const querySchema = z.object({
  status: z.enum(["pendiente", "en_curso", "enviado", "fallido", "omitido"]).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

/** `?status=&limit=&offset=` → `{ recipients }`, en orden de envío. */
export const GET = campaignRoute(async (session, req, { params }: Params) => {
  const { id } = await ownedCampaign(session, (await params).id);
  const query = querySchema.safeParse(Object.fromEntries(new URL(req.url).searchParams));
  if (!query.success) return apiError(422, "invalid", "Filtro o paginación inválidos");
  return Response.json({ recipients: await listRecipients(session.organizationId, id, query.data) });
});

const tagsSchema = z.object({ tags: z.array(z.string().max(80)).min(1).max(30) });

/** Agrega los contactos de la marca con alguna de las etiquetas. */
export const POST = campaignRoute(async (session, req, { params }: Params) => {
  const { id } = await ownedCampaign(session, (await params).id);
  const body = await parseBody(req, tagsSchema);
  if (!body.ok) return body.response;
  return Response.json({ counts: await addRecipientsByTags(session.organizationId, id, body.data.tags) });
});
