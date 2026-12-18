import type { Lang } from "@/lib/languages";

/**
 * 027 — Textos de fábrica del correo de arranque (specs/027 textos.md). Cada
 * marca puede reescribirlos en Ajustes → Correo; sin fila propia se usan
 * estos.
 *
 * Formato del cuerpo: texto plano con variables `{{…}}` (se aceptan los
 * nombres en los tres idiomas: `{{nome}}`, `{{nombre}}`, `{{name}}`…). Una
 * línea que es solo `[ texto ]` es el botón que abre el WhatsApp de la marca.
 * El pie (por qué le llega y el enlace de baja) lo agrega siempre el sistema:
 * no se puede quitar desde el texto.
 */

export const EMAIL_TEMPLATE_KEYS = ["lead_bienvenida"] as const;
export type EmailTemplateKey = (typeof EMAIL_TEMPLATE_KEYS)[number];

export type EmailTexts = { subject: string; body: string };

export const DEFAULT_EMAIL_TEMPLATES: Record<EmailTemplateKey, Record<Lang, EmailTexts>> = {
  lead_bienvenida: {
    pt: {
      subject: "{{nome}}, vamos planejar a sua viagem ao Peru? 🏔️",
      body: [
        "Olá, {{nome}}!",
        "",
        "Aqui é a {{agente}}, da {{agência}}. Agradeço muito por preencher o nosso formulário: fiquei muito feliz em saber que você quer conhecer o Peru e Machu Picchu.",
        "",
        "Vi que você pensa em {{viagem}}. Vou te ajudar a montar o roteiro ideal em Cusco, com todo o carinho e cuidado, para que você viva a melhor experiência possível.",
        "",
        "Para começarmos, me conta:",
        "• Para quando você está pensando em viajar?",
        "• Quantas pessoas vão com você?",
        "",
        "[ Falar comigo no WhatsApp ]",
        "",
        "Se preferir, é só responder este e-mail.",
        "",
        "Com carinho,",
        "{{agente}}",
        "{{agência}} · Cusco, Peru",
        "{{empresa}}",
      ].join("\n"),
    },
    es: {
      subject: "{{nombre}}, ¿planeamos tu viaje a Perú? 🏔️",
      body: [
        "¡Hola, {{nombre}}!",
        "",
        "Te saluda {{agente}}, de {{agencia}}. Gracias por llenar nuestro formulario: me alegra mucho saber que quieres conocer Perú y Machu Picchu.",
        "",
        "Vi que piensas en {{viaje}}. Con mucho gusto te ayudo a armar el itinerario ideal en Cusco, con todo el cuidado, para que vivas la mejor experiencia posible.",
        "",
        "Para empezar, cuéntame:",
        "• ¿Para cuándo estás pensando viajar?",
        "• ¿Cuántas personas viajan contigo?",
        "",
        "[ Escríbeme por WhatsApp ]",
        "",
        "Si prefieres, responde este correo.",
        "",
        "Con cariño,",
        "{{agente}}",
        "{{agencia}} · Cusco, Perú",
        "{{empresa}}",
      ].join("\n"),
    },
    en: {
      subject: "{{name}}, shall we plan your trip to Peru?",
      body: [
        "Hi {{name}},",
        "",
        "This is {{agent}} from {{agency}}. Thank you for filling out our form. I'm so glad to hear you'd like to visit Peru and Machu Picchu.",
        "",
        "I see you're planning {{trip}}. I'd love to help you put together the right itinerary in Cusco, with all the care it deserves, so you can have the best possible experience.",
        "",
        "To get started, tell me:",
        "• When are you thinking of traveling?",
        "• How many people are traveling with you?",
        "",
        "[ Message me on WhatsApp ]",
        "",
        "Or simply reply to this email.",
        "",
        "Warm regards,",
        "{{agent}}",
        "{{agency}} · Cusco, Peru",
        "{{company}}",
      ].join("\n"),
    },
  },
};

/** Pie fijo por idioma. `{agency}`, `{platform}`, `{date}` los llena el render. */
export const FOOTER: Record<
  Lang,
  { why: string; whyNoDate: string; unsubscribeAsk: string; unsubscribeLink: string; platformUnknown: string }
> = {
  pt: {
    why: "Você recebeu este e-mail porque preencheu um formulário da {agency} no {platform} em {date}.",
    whyNoDate: "Você recebeu este e-mail porque preencheu um formulário da {agency} no {platform}.",
    unsubscribeAsk: "Não quer receber mais e-mails?",
    unsubscribeLink: "Cancelar inscrição",
    platformUnknown: "Facebook ou Instagram",
  },
  es: {
    why: "Recibiste este correo porque llenaste un formulario de {agency} en {platform} el {date}.",
    whyNoDate: "Recibiste este correo porque llenaste un formulario de {agency} en {platform}.",
    unsubscribeAsk: "¿No quieres recibir más correos?",
    unsubscribeLink: "Darte de baja",
    platformUnknown: "Facebook o Instagram",
  },
  en: {
    why: "You're receiving this email because you filled out a {agency} form on {platform} on {date}.",
    whyNoDate: "You're receiving this email because you filled out a {agency} form on {platform}.",
    unsubscribeAsk: "Don't want more emails?",
    unsubscribeLink: "Unsubscribe",
    platformUnknown: "Facebook or Instagram",
  },
};
