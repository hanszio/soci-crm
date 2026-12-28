import { renderMessage } from "@/lib/waweb/compose";
import { listRecipients, type CampaignDetail } from "@/server/waweb/campaigns";
import { packText, unpackTexts } from "@/server/waweb/dispatch";

const SAMPLES = 3;

/**
 * Tres textos de ejemplo de los textos guardados. Con destinatarios pendientes
 * usa sus datos y su semilla (es lo que se les enviará, salvo el saludo según la
 * hora); si faltan, completa con una persona inventada.
 */
export async function campaignSamples(organizationId: string, campaign: CampaignDetail) {
  const recipients = await listRecipients(organizationId, campaign.id, {
    status: "pendiente",
    limit: SAMPLES,
    offset: 0,
  });
  const now = new Date();
  return Array.from({ length: SAMPLES }, (_, i) => {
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
}
