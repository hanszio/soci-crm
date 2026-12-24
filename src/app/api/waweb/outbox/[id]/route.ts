import { apiError, parseBody } from "@/lib/api";
import { OutboxError, reportOutbox, reportSchema } from "@/server/waweb/channel";
import { extensionRoute } from "@/server/waweb/http";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** 028 — Resultado de un envío tomado por este token. */
export const POST = extensionRoute(async (auth, req, { params }: Params) => {
  const { id } = await params;
  const body = await parseBody(req, reportSchema);
  if (!body.ok) return body.response;
  try {
    return Response.json(await reportOutbox(auth, id, body.data));
  } catch (err) {
    if (err instanceof OutboxError) {
      return apiError(err.code === "not_found" ? 404 : 409, err.code, err.message);
    }
    throw err;
  }
});
