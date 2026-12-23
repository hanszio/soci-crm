import { z } from "zod";
import { apiError } from "@/lib/api";
import { importRecipients, MAX_CSV_BYTES, previewCsv } from "@/server/waweb/campaigns";
import { campaignRoute, ownedCampaign } from "@/server/waweb/http";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const mappingSchema = z.object({ phone: z.string().min(1), name: z.string().nullish() });

function readMapping(raw: string | null): z.infer<typeof mappingSchema> | null {
  try {
    return mappingSchema.parse(JSON.parse(raw ?? ""));
  } catch {
    return null;
  }
}

/**
 * CSV de destinatarios (multipart, campo `file`).
 *
 * `?commit=0` (por defecto) → `{ preview }`; `mapping` es opcional y elige la
 * columna del teléfono. `?commit=1&mapping={"phone":"…","name":"…"}` → `{ counts }`.
 */
export const POST = campaignRoute(async (session, req, { params }: Params) => {
  const campaign = await ownedCampaign(session, (await params).id);
  const query = new URL(req.url).searchParams;
  const mapping = readMapping(query.get("mapping"));
  const commit = query.get("commit") === "1";
  if (commit && !mapping) return apiError(422, "invalid", "Elige la columna del teléfono (`mapping`)");

  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return apiError(422, "invalid", "Falta el archivo (campo `file`)");
  if (file.size > MAX_CSV_BYTES) return apiError(422, "invalid", "El archivo pasa de 5 MB");
  const bytes = new Uint8Array(await file.arrayBuffer());

  if (commit && mapping) {
    const counts = await importRecipients(session.organizationId, campaign.id, bytes, mapping, session.userId);
    return Response.json({ counts });
  }
  return Response.json({
    preview: previewCsv(bytes, { phone: mapping?.phone, defaultCountryCode: campaign.defaultCountryCode }),
  });
});
