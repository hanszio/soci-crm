import { z } from "zod";
import { apiError } from "@/lib/api";
import { importRecipients, MAX_CSV_BYTES, previewCsv } from "@/server/waweb/campaigns";
import { extensionCampaignRoute, tokenCampaign } from "@/server/waweb/http";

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

/** Igual que `/api/waweb-campaigns/[id]/csv`, con el token de la extensión. */
export const POST = extensionCampaignRoute(async (auth, req, { params }: Params) => {
  const campaign = await tokenCampaign(auth, (await params).id);
  const query = new URL(req.url).searchParams;
  const mapping = readMapping(query.get("mapping"));
  const commit = query.get("commit") === "1";
  if (commit && !mapping) return apiError(422, "invalid", "Elige la columna del teléfono");

  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return apiError(422, "invalid", "Falta el archivo (campo `file`)");
  if (file.size > MAX_CSV_BYTES) return apiError(422, "invalid", "El archivo pasa de 5 MB");
  const bytes = new Uint8Array(await file.arrayBuffer());

  if (commit && mapping) {
    const counts = await importRecipients(auth.organizationId, campaign.id, bytes, mapping, auth.userId);
    return Response.json({ counts });
  }
  return Response.json({
    preview: previewCsv(bytes, { phone: mapping?.phone, defaultCountryCode: campaign.defaultCountryCode }),
  });
});
