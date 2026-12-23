import { apiError } from "@/lib/api";
import { renderMessage } from "@/lib/waweb/compose";
import { listRecipients } from "@/server/waweb/campaigns";
import { packText, unpackTexts } from "@/server/waweb/dispatch";
import { campaignRoute, ownedCampaign } from "@/server/waweb/http";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const SAMPLES = 3;

/**
 * Tres textos de ejemplo de los textos guardados. Con destinatarios pendientes
 * usa sus datos y su semilla (es lo que se les enviará, salvo el saludo según la
 * hora); si faltan, completa con una persona inventada.
 */
export const POST = campaignRoute(async (session, _req, { params }: Params) => {
  const campaign = await ownedCampaign(session, (await params).id);
  if (campaign.bodies.length === 0) return apiError(422, "invalid", "Escribe al menos un texto");
  const recipients = await listRecipients(session.organizationId, campaign.id, {
    status: "pendiente",
    limit: SAMPLES,
    offset: 0,
  });
  const now = new Date();
  const samples = Array.from({ length: SAMPLES }, (_, i) => {
    const recipient = recipients[i];
    const name = recipient ? recipient.name : "María López";
    // El nombre elegido manda sobre una columna «nombre», como al reclamar.
    const vars = Object.fromEntries(Object.entries(recipient?.vars ?? {}).filter(([k]) => !name || k !== "nombre"));
    const message = renderMessage({
      greetings: campaign.greetings,
      bodies: campaign.bodies,
      vars: name ? { nombre: name, ...vars } : vars,
      now,
      timezone: campaign.timezone,
      seed: recipient?.id ?? `preview-${i}`,
    });
    return { name, text: message.text, texts: unpackTexts(packText(message), campaign.textMode) };
  });
  return Response.json({ samples });
});
