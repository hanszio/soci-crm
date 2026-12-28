/**
 * Banco de respuestas: las claves y sus variantes de fábrica.
 *
 * La variedad del bot sale de aquí, no de un modelo: varias formas de decir lo
 * mismo, elegidas al azar sin repetir dentro de una conversación. Cada negocio
 * las reemplaza por las suyas (escritas a mano o minadas de sus chats reales
 * con `pnpm wa:mine`); estas son el piso para que funcione desde el primer día.
 *
 * Todas las frases fijas del agente viven aquí —también las de agenda y las de
 * sistema— para que respeten el trato del negocio (tú o usted): una frase en
 * "tú" en medio de una conversación de "usted" delata al bot.
 *
 * Ranuras: {agente}, {negocio}, {horario}, {direccion}.
 */

import type { Lang } from "@/lib/languages";

export type Formality = "usted" | "tu";

export const REPLY_KEYS = [
  "abrir",
  "ack",
  "despedida",
  "fuera_de_tema",
  "ofrecer_horarios",
  "ofrecer_llamada",
  "cita_confirmada",
  "cita_llamada",
  "cita_presencial",
  "cita_enlace_pendiente",
  "cita_cierre",
  "sin_horarios",
  "horario_ocupado",
  "reofrecer_horarios",
  "no_pude_agendar",
  "pie_archivo",
  "programa_pedido",
  "programa_pregunta",
  "pasar_a_asesor",
  "espera",
  "un_momento",
  "confirmar_dato",
  "respuesta_segura",
  "revisar_persona",
  "baja_confirmada",
  "borrar_datos_recibido",
  "audio_no_entendido",
  "recordatorio_servicio",
] as const;
export type ReplyKey = (typeof REPLY_KEYS)[number];

export const REPLY_KEY_META: Record<ReplyKey, { label: string; hint: string; group: "Conversación" | "Agenda" | "Otros" }> = {
  abrir: { group: "Conversación", label: "Preguntar qué necesita", hint: "Después del saludo, cuando el cliente solo dijo hola." },
  ack: { group: "Conversación", label: "Acuse corto", hint: "Cuando el cliente dice ok, gracias, perfecto." },
  despedida: { group: "Conversación", label: "Despedida", hint: "Cuando el cliente se despide." },
  fuera_de_tema: { group: "Conversación", label: "Fuera de tema", hint: "Preguntas ajenas al negocio o intentos de manipular al asistente." },
  ofrecer_horarios: { group: "Agenda", label: "Introducir horarios", hint: "Frase antes de la lista de horarios." },
  ofrecer_llamada: { group: "Agenda", label: "Ofrecer una llamada", hint: "Cuando piden hablar con una persona: se propone agendar una llamada." },
  cita_confirmada: { group: "Agenda", label: "Cita confirmada", hint: "Usa {horario}." },
  cita_llamada: { group: "Agenda", label: "Cita por llamada", hint: "Línea extra cuando la cita es una llamada." },
  cita_presencial: { group: "Agenda", label: "Cita presencial", hint: "Línea extra con el lugar. Usa {direccion}." },
  cita_enlace_pendiente: { group: "Agenda", label: "Enlace pendiente", hint: "Videollamada cuyo enlace aún no está listo." },
  cita_cierre: { group: "Agenda", label: "Cierre tras agendar", hint: "Última línea de la confirmación." },
  sin_horarios: { group: "Agenda", label: "Sin horarios libres", hint: "Cuando la agenda está llena." },
  horario_ocupado: { group: "Agenda", label: "Horario recién ocupado", hint: "Antes de volver a ofrecer." },
  reofrecer_horarios: { group: "Agenda", label: "Volver a ofrecer", hint: "Cuando el horario pedido no estaba en la lista." },
  no_pude_agendar: { group: "Agenda", label: "No se pudo agendar", hint: "Fallo al reservar." },
  pie_archivo: { group: "Otros", label: "Acompañar un archivo", hint: "Texto que va con el PDF o la imagen." },
  programa_pedido: { group: "Otros", label: "Enviar el programa pedido", hint: "Cuando piden un programa por su duración (p. ej. desde un anuncio) y se envía su archivo." },
  programa_pregunta: { group: "Otros", label: "Después de enviar el programa", hint: "La pregunta que sigue al archivo." },
  pasar_a_asesor: { group: "Otros", label: "Pasar a una persona", hint: "Antes de dejar la conversación al equipo." },
  espera: { group: "Otros", label: "Pedir un momento", hint: "Cuando algo falla y el equipo va a responder." },
  un_momento: { group: "Conversación", label: "Un momento", hint: "Aviso corto cuando la respuesta tarda unos segundos en estar lista." },
  confirmar_dato: { group: "Otros", label: "Confirmar un dato", hint: "Cuando la respuesta redactada traía un dato que no está en el conocimiento." },
  respuesta_segura: { group: "Otros", label: "Respuesta que no pasó la revisión", hint: "Cuando la respuesta redactada no pasó la revisión." },
  revisar_persona: { group: "Otros", label: "Lo reviso yo (persona)", hint: "Con el agente como persona del equipo: cuando un dato no se puede dar ahora y la conversación pasa a esa persona. En primera persona, sin «el equipo»." },
  baja_confirmada: { group: "Otros", label: "Baja confirmada", hint: "Cuando el cliente pide que no le escriban más." },
  borrar_datos_recibido: { group: "Otros", label: "Solicitud de borrado recibida", hint: "Cuando el cliente pide que borren sus datos. Usa {negocio}." },
  audio_no_entendido: { group: "Otros", label: "Nota de voz no entendida", hint: "Cuando llega una nota de voz que no se pudo entender." },
  recordatorio_servicio: { group: "Otros", label: "Recordatorio del servicio", hint: "El día anterior al inicio del servicio vendido. Usa {negocio}." },
};

const USTED: Record<ReplyKey, string[]> = {
  abrir: [
    "Sí, dígame, ¿en qué podemos ayudarle?",
    "Cuénteme, ¿qué necesita?",
    "¿En qué le puedo ayudar?",
    "Dígame, ¿qué está buscando?",
    "Claro, ¿en qué le ayudo?",
  ],
  ack: ["De nada.", "Perfecto.", "A usted.", "Listo, quedo atento.", "Con gusto.", "Muy bien."],
  despedida: [
    "Gracias a usted, que tenga buen día.",
    "Hasta luego, cualquier cosa me escribe.",
    "Que le vaya bien, aquí estamos.",
    "Gracias por escribirnos. Hasta pronto.",
  ],
  fuera_de_tema: [
    "Con eso no le puedo ayudar, pero con gusto le atiendo en lo que necesite de {negocio}.",
    "Eso no lo vemos aquí. ¿Le ayudo con algo de {negocio}?",
    "Solo puedo ayudarle con temas de {negocio}. ¿Qué necesita?",
  ],
  ofrecer_horarios: [
    "Claro, tengo estos horarios disponibles:",
    "Con gusto. Le puedo ofrecer estos horarios:",
    "Perfecto, estos son los horarios que tengo libres:",
    "Sí, mire, tengo disponible:",
  ],
  ofrecer_llamada: [
    "Claro, le agendo una llamada con un asesor. ¿Qué horario le acomoda?",
    "Con gusto. Coordinemos una llamada con un asesor, ¿cuál de estos horarios le queda mejor?",
    "Por supuesto, un asesor le llama. ¿Qué horario prefiere?",
  ],
  cita_confirmada: [
    "Listo, quedó agendado para {horario}.",
    "Perfecto, le agendé para {horario}.",
    "Hecho. Su cita queda para {horario}.",
  ],
  cita_llamada: ["Le llamamos a este mismo número.", "La llamada será a este mismo número.", "Le marcamos a este número."],
  cita_presencial: ["Le esperamos en {direccion}.", "Nos vemos en {direccion}.", "La dirección es {direccion}."],
  cita_enlace_pendiente: ["En un momento le comparto el enlace por aquí.", "Le envío el enlace por aquí en breve."],
  cita_cierre: [
    "Cualquier cambio me escribe por aquí.",
    "Si necesita mover la cita, me avisa por este medio.",
    "Cualquier cosa, nos escribe por aquí.",
  ],
  sin_horarios: [
    "Por ahora no me quedan horarios libres. Lo confirmo con el equipo y le aviso.",
    "En este momento la agenda está completa. Lo reviso con el equipo y le escribo.",
  ],
  horario_ocupado: ["Se me acaba de ocupar ese horario, disculpe. Tengo estos:", "Ese horario ya no está libre, disculpe. Le quedan estos:"],
  reofrecer_horarios: ["Le confirmo los horarios que tengo:", "Mire, estos son los horarios disponibles:"],
  no_pude_agendar: [
    "No pude agendarlo en este momento. Lo reviso con el equipo y le confirmo.",
    "Tuve un problema al agendar. Lo veo con el equipo y le escribo.",
  ],
  pie_archivo: [
    "Aquí tiene la información.",
    "Le comparto el detalle.",
    "Le envío la información para que la revise.",
    "Aquí está. Cualquier duda me dice.",
  ],
  programa_pedido: [
    "¡Qué gusto que le interese! Aquí tiene el programa completo, día por día.",
    "¡Excelente elección! Le comparto el programa completo, día por día.",
  ],
  programa_pregunta: [
    "¿Para qué fecha está pensando viajar y cuántas personas serían?",
    "Cuénteme, ¿para cuándo sería el viaje y cuántas personas van?",
  ],
  pasar_a_asesor: [
    "Claro, le paso con un asesor. En un momento le atiende.",
    "Enseguida le atiende una persona del equipo.",
    "Le comunico con el equipo, en breve le escriben.",
  ],
  espera: ["Deme unos minutos y le confirmo por aquí.", "Permítame un momento, ya le respondo.", "Lo reviso y le escribo enseguida."],
  un_momento: ["Un momento, por favor, ya le respondo.", "Deme un segundo, lo reviso.", "Permítame un momento.", "Ya le confirmo, un segundo."],
  confirmar_dato: [
    "Ese dato prefiero confirmarlo con el equipo para no darle información equivocada. Le escribo por aquí.",
    "Déjeme confirmarlo con el equipo y le respondo por este medio.",
    "No quiero darle un dato equivocado: lo consulto con el equipo y le aviso.",
  ],
  respuesta_segura: [
    "Permítame un momento, lo confirmo con el equipo y le respondo por aquí.",
    "Déjeme verificarlo con el equipo y enseguida le escribo.",
    "Un momento, por favor: lo consulto con el equipo para darle la información correcta.",
    "Lo confirmo con el equipo y le respondo en cuanto tenga el dato.",
    "Deme un momento para revisarlo con el equipo y le contesto por este medio.",
  ],
  revisar_persona: ["Déjeme revisarlo y le confirmo por aquí.", "Lo reviso y le escribo en un momento.", "Permítame un momento, lo verifico y le confirmo por aquí."],
  baja_confirmada: [
    "Entendido, ya no recibirá más mensajes de nuestra parte.",
    "Listo, dejará de recibir mensajes de {negocio}.",
    "De acuerdo, no le enviaremos más mensajes.",
    "Queda registrado: no recibirá más mensajes por este medio.",
    "Hecho, ya no recibirá mensajes de {negocio}.",
  ],
  borrar_datos_recibido: [
    "Recibimos su solicitud. Pasa al equipo de {negocio} para atenderla.",
    "Su solicitud de borrado de datos queda con el equipo de {negocio}, que se encargará de atenderla.",
    "Entendido. Turnamos su solicitud al equipo de {negocio} para que la atienda.",
    "Anotamos su solicitud y la pasamos al equipo de {negocio} para atenderla.",
    "Gracias por avisarnos. El equipo de {negocio} recibirá su solicitud para atenderla.",
  ],
  audio_no_entendido: [
    "No alcancé a entender su nota de voz. ¿Me lo podría escribir, por favor?",
    "Disculpe, no pude escuchar bien el audio. ¿Sería tan amable de escribirlo?",
    "No logré entender el audio. ¿Podría escribirme su mensaje, por favor?",
    "Perdone, el audio no se entendió. ¿Me lo escribe, por favor?",
    "No pude entender la nota de voz, ¿me la puede enviar por escrito?",
  ],
  recordatorio_servicio: [
    "Le recordamos que su servicio con {negocio} empieza mañana. Cualquier consulta, escríbanos por aquí.",
    "Mañana empieza su servicio con {negocio}. Si necesita algo antes, estamos por aquí.",
    "Un recordatorio de {negocio}: su servicio comienza mañana. Quedamos atentos a cualquier duda.",
    "Todo listo para mañana: su servicio con {negocio} empieza ese día. Escríbanos si necesita algo.",
    "Le escribimos de {negocio} para recordarle que su servicio es mañana. Cualquier duda, por aquí.",
  ],
};

const TU: Record<ReplyKey, string[]> = {
  abrir: ["Cuéntame, ¿qué necesitas?", "¿En qué te puedo ayudar?", "Dime, ¿qué estás buscando?", "Claro, ¿en qué te ayudo?", "¿Qué necesitas?"],
  ack: ["De nada.", "Perfecto.", "A ti.", "Listo, aquí estoy.", "Con gusto.", "Dale."],
  despedida: [
    "Gracias a ti, que tengas buen día.",
    "Hasta luego, cualquier cosa me escribes.",
    "Que te vaya bien, aquí estamos.",
    "Gracias por escribirnos. Hasta pronto.",
  ],
  fuera_de_tema: [
    "Con eso no te puedo ayudar, pero con gusto te atiendo en lo que necesites de {negocio}.",
    "Eso no lo vemos aquí. ¿Te ayudo con algo de {negocio}?",
    "Solo puedo ayudarte con temas de {negocio}. ¿Qué necesitas?",
  ],
  ofrecer_horarios: [
    "Claro, tengo estos horarios disponibles:",
    "Con gusto. Te puedo ofrecer estos horarios:",
    "Perfecto, estos son los horarios que tengo libres:",
    "Mira, tengo disponible:",
  ],
  ofrecer_llamada: [
    "Claro, te agendo una llamada con un asesor. ¿Qué horario te acomoda?",
    "Con gusto. Coordinemos una llamada con un asesor, ¿cuál de estos horarios te queda mejor?",
    "Por supuesto, un asesor te llama. ¿Qué horario prefieres?",
  ],
  cita_confirmada: ["¡Listo! Te agendé para {horario}.", "Perfecto, quedó para {horario}.", "Hecho. Tu cita queda para {horario}."],
  cita_llamada: ["Te llamamos a este mismo número.", "La llamada será a este mismo número.", "Te marcamos a este número."],
  cita_presencial: ["Te esperamos en {direccion}.", "Nos vemos en {direccion}.", "La dirección es {direccion}."],
  cita_enlace_pendiente: ["En un momento te comparto el enlace por aquí.", "Te envío el enlace por aquí en breve."],
  cita_cierre: [
    "Cualquier cambio me escribes por aquí.",
    "Si necesitas mover la cita, me avisas por aquí.",
    "Cualquier cosa, nos escribes por aquí.",
  ],
  sin_horarios: [
    "Por ahora no me quedan horarios libres. Lo confirmo con el equipo y te aviso.",
    "En este momento la agenda está completa. Lo reviso con el equipo y te escribo.",
  ],
  horario_ocupado: ["Se me acaba de ocupar ese horario, ¡perdón! Tengo estos:", "Ese horario ya no está libre, disculpa. Te quedan estos:"],
  reofrecer_horarios: ["Te confirmo los horarios que tengo:", "Mira, estos son los horarios disponibles:"],
  no_pude_agendar: [
    "No pude agendarlo en este momento. Lo reviso con el equipo y te confirmo.",
    "Tuve un problema al agendar. Lo veo con el equipo y te escribo.",
  ],
  pie_archivo: ["Aquí tienes la información.", "Te comparto el detalle.", "Te envío la información para que la revises.", "Aquí está. Cualquier duda me dices."],
  programa_pedido: [
    "¡Qué gusto que te interese! Aquí tienes el programa completo, día por día.",
    "¡Excelente elección! Te comparto el programa completo, día por día.",
  ],
  programa_pregunta: [
    "¿Para qué fecha estás pensando viajar y cuántas personas serían?",
    "Cuéntame, ¿para cuándo sería el viaje y cuántas personas van?",
  ],
  pasar_a_asesor: [
    "Claro, te paso con un asesor. En un momento te atiende.",
    "Enseguida te atiende una persona del equipo.",
    "Te comunico con el equipo, en breve te escriben.",
  ],
  espera: ["Dame unos minutos y te confirmo por aquí.", "Dame un momento, ya te respondo.", "Lo reviso y te escribo enseguida."],
  un_momento: ["Un momento, ya te respondo.", "Dame un segundo, lo reviso.", "Ya te confirmo, un segundito.", "Déjame revisar, un momento."],
  confirmar_dato: [
    "Ese dato prefiero confirmarlo con el equipo para no darte información equivocada. Te escribo por aquí.",
    "Déjame confirmarlo con el equipo y te respondo por aquí.",
    "No quiero darte un dato equivocado: lo consulto con el equipo y te aviso.",
  ],
  respuesta_segura: [
    "Dame un momento, lo confirmo con el equipo y te respondo por aquí.",
    "Déjame verificarlo con el equipo y enseguida te escribo.",
    "Un momento, por favor: lo consulto con el equipo para darte la información correcta.",
    "Lo confirmo con el equipo y te respondo en cuanto tenga el dato.",
    "Dame un momento para revisarlo con el equipo y te contesto por este medio.",
  ],
  revisar_persona: ["Déjame revisarlo y te confirmo por aquí.", "Lo reviso y te escribo en un momento.", "Dame un momento, lo verifico y te confirmo por aquí."],
  baja_confirmada: [
    "Entendido, ya no recibirás más mensajes de nuestra parte.",
    "Listo, dejarás de recibir mensajes de {negocio}.",
    "De acuerdo, no te enviaremos más mensajes.",
    "Queda registrado: no recibirás más mensajes por este medio.",
    "Hecho, ya no recibirás mensajes de {negocio}.",
  ],
  borrar_datos_recibido: [
    "Recibimos tu solicitud. Pasa al equipo de {negocio} para atenderla.",
    "Tu solicitud de borrado de datos queda con el equipo de {negocio}, que se encargará de atenderla.",
    "Entendido. Turnamos tu solicitud al equipo de {negocio} para que la atienda.",
    "Anotamos tu solicitud y la pasamos al equipo de {negocio} para atenderla.",
    "Gracias por avisarnos. El equipo de {negocio} recibirá tu solicitud para atenderla.",
  ],
  audio_no_entendido: [
    "No alcancé a entender tu nota de voz. ¿Me lo podrías escribir, por favor?",
    "Disculpa, no pude escuchar bien el audio. ¿Serías tan amable de escribirlo?",
    "No logré entender el audio. ¿Podrías escribirme tu mensaje, por favor?",
    "Perdona, el audio no se entendió. ¿Me lo escribes, por favor?",
    "No pude entender la nota de voz, ¿me la puedes enviar por escrito?",
  ],
  recordatorio_servicio: [
    "Te recordamos que tu servicio con {negocio} empieza mañana. Cualquier consulta, escríbenos por aquí.",
    "Mañana empieza tu servicio con {negocio}. Si necesitas algo antes, estamos por aquí.",
    "Un recordatorio de {negocio}: tu servicio comienza mañana. Quedamos atentos a cualquier duda.",
    "Todo listo para mañana: tu servicio con {negocio} empieza ese día. Escríbenos si necesitas algo.",
    "Te escribimos de {negocio} para recordarte que tu servicio es mañana. Cualquier duda, por aquí.",
  ],
};

/** 021 — Variantes de fábrica en inglés. Un solo registro: el inglés no distingue trato. */
const EN: Record<ReplyKey, string[]> = {
  abrir: ["Tell me, what do you need?", "How can I help you?", "What are you looking for?", "Sure, how can I help?", "What do you have in mind?"],
  ack: ["You're welcome.", "Perfect.", "Anytime.", "Great, I'm here if you need me.", "My pleasure.", "Sounds good."],
  despedida: [
    "Thank you, have a great day.",
    "See you, message me anytime.",
    "Take care, we're here if you need us.",
    "Thanks for writing to us. Talk soon.",
  ],
  fuera_de_tema: [
    "I can't help with that, but I'm happy to help with anything about {negocio}.",
    "That's not something we handle here. Can I help you with something about {negocio}?",
    "I can only help with {negocio}. What do you need?",
  ],
  ofrecer_horarios: ["Sure, these times are available:", "Happy to. I can offer you these times:", "Perfect, these are the open times:", "Here is what I have available:"],
  ofrecer_llamada: [
    "Sure, I'll schedule a call with an advisor. Which time works for you?",
    "Happy to. Let's set up a call with an advisor, which of these times suits you best?",
    "Of course, an advisor will call you. Which time do you prefer?",
  ],
  cita_confirmada: ["Done! You're booked for {horario}.", "Perfect, it's set for {horario}.", "All set. Your appointment is on {horario}."],
  cita_llamada: ["We'll call you on this same number.", "The call will be to this same number.", "We'll ring you on this number."],
  cita_presencial: ["We'll be waiting for you at {direccion}.", "See you at {direccion}.", "The address is {direccion}."],
  cita_enlace_pendiente: ["I'll share the link here in a moment.", "I'll send you the link here shortly."],
  cita_cierre: ["If anything changes, just message me here.", "If you need to move it, let me know here.", "Anything you need, write to us here."],
  sin_horarios: [
    "I have no open times right now. I'll check with the team and let you know.",
    "The schedule is full at the moment. I'll review it with the team and write back.",
  ],
  horario_ocupado: ["That time was just taken, sorry! I have these:", "That time is no longer free, apologies. These are left:"],
  reofrecer_horarios: ["Let me confirm the times I have:", "These are the available times:"],
  no_pude_agendar: [
    "I couldn't book it right now. I'll check with the team and confirm.",
    "I had a problem booking it. I'll look into it with the team and write back.",
  ],
  pie_archivo: ["Here is the information.", "Sharing the details with you.", "I'm sending you the information to review.", "Here it is. Let me know if you have any questions."],
  programa_pedido: [
    "So glad you're interested! Here is the full day-by-day program.",
    "Great choice! Here is the complete day-by-day program.",
  ],
  programa_pregunta: [
    "When are you thinking of traveling, and how many people would it be?",
    "Tell me, when would the trip be and how many of you are coming?",
  ],
  pasar_a_asesor: [
    "Sure, I'll put you through to an advisor. They'll be with you shortly.",
    "Someone from the team will be with you in a moment.",
    "I'm connecting you with the team, they'll write to you shortly.",
  ],
  espera: ["Give me a few minutes and I'll confirm here.", "One moment, I'll get right back to you.", "Let me check and I'll write back shortly."],
  un_momento: ["Give me a second, I'll check.", "One moment, please.", "Let me check that for you, one sec.", "Just a moment."],
  confirmar_dato: [
    "I'd rather confirm that with the team so I don't give you wrong information. I'll write back here.",
    "Let me confirm it with the team and I'll get back to you here.",
    "I don't want to give you wrong information: I'll check with the team and let you know.",
  ],
  respuesta_segura: [
    "One moment, I'll confirm with the team and get back to you here.",
    "Let me verify it with the team and I'll write back shortly.",
    "One moment, please: I'll check with the team to give you the right information.",
    "I'll confirm with the team and reply as soon as I have it.",
    "Give me a moment to review it with the team and I'll answer you here.",
  ],
  revisar_persona: ["Let me check and I'll confirm here.", "I'll look into it and get back to you here shortly."],
  baja_confirmada: [
    "Understood, you won't receive any more messages from us.",
    "Done, you'll stop receiving messages from {negocio}.",
    "All right, we won't send you any more messages.",
    "Noted: you won't receive more messages on this channel.",
    "Done, you won't get messages from {negocio} anymore.",
  ],
  borrar_datos_recibido: [
    "We received your request. It goes to the {negocio} team to handle it.",
    "Your data deletion request is now with the {negocio} team, who will take care of it.",
    "Understood. We're passing your request to the {negocio} team.",
    "We've noted your request and sent it to the {negocio} team.",
    "Thanks for letting us know. The {negocio} team will receive your request.",
  ],
  audio_no_entendido: [
    "I couldn't understand your voice note. Could you type it for me, please?",
    "Sorry, I couldn't hear the audio well. Would you mind writing it?",
    "I couldn't make out the audio. Could you write your message, please?",
    "Sorry, the audio wasn't clear. Could you type it, please?",
    "I couldn't understand the voice note, could you send it in writing?",
  ],
  recordatorio_servicio: [
    "A reminder from {negocio}: your service starts tomorrow. Any questions, just write to us here.",
    "Your service with {negocio} begins tomorrow. If you need anything before then, we're here.",
    "Just a reminder that your service with {negocio} is tomorrow. Let us know if you have any questions.",
    "All set for tomorrow: your service with {negocio} starts then. Write to us if you need anything.",
    "Hi from {negocio}! Your service starts tomorrow. Any questions, reply here.",
  ],
};

/** 021 — Variantes de fábrica en portugués de Brasil (trato con «você»). */
const PT: Record<ReplyKey, string[]> = {
  abrir: ["Me conta, do que você precisa?", "Como posso te ajudar?", "O que você está procurando?", "Claro, em que posso ajudar?", "O que você tem em mente?"],
  ack: ["De nada.", "Perfeito.", "Imagina.", "Combinado, estou por aqui.", "Com prazer.", "Fechado."],
  despedida: [
    "Obrigada, tenha um ótimo dia.",
    "Até logo, qualquer coisa é só escrever.",
    "Tudo de bom, estamos por aqui.",
    "Obrigada por escrever para nós. Até breve.",
  ],
  fuera_de_tema: [
    "Com isso não consigo te ajudar, mas posso ajudar no que precisar sobre {negocio}.",
    "Isso não tratamos por aqui. Posso te ajudar com algo de {negocio}?",
    "Só consigo ajudar com assuntos de {negocio}. Do que você precisa?",
  ],
  ofrecer_horarios: ["Claro, tenho estes horários disponíveis:", "Com prazer. Posso oferecer estes horários:", "Perfeito, estes são os horários livres:", "Olha, tenho disponível:"],
  ofrecer_llamada: [
    "Claro, vou agendar uma ligação com um consultor. Qual horário fica bom para você?",
    "Com prazer. Vamos marcar uma ligação com um consultor, qual destes horários é melhor?",
    "Com certeza, um consultor liga para você. Qual horário você prefere?",
  ],
  cita_confirmada: ["Pronto! Agendei para {horario}.", "Perfeito, ficou para {horario}.", "Feito. Seu horário ficou para {horario}."],
  cita_llamada: ["Ligamos para este mesmo número.", "A ligação será para este mesmo número.", "Vamos te ligar neste número."],
  cita_presencial: ["Esperamos você em {direccion}.", "Nos vemos em {direccion}.", "O endereço é {direccion}."],
  cita_enlace_pendiente: ["Em instantes compartilho o link por aqui.", "Já te envio o link por aqui."],
  cita_cierre: ["Qualquer mudança, é só me escrever por aqui.", "Se precisar remarcar, me avisa por aqui.", "Qualquer coisa, escreva para nós por aqui."],
  sin_horarios: [
    "Por enquanto não tenho horários livres. Confirmo com a equipe e te aviso.",
    "No momento a agenda está cheia. Vejo com a equipe e te escrevo.",
  ],
  horario_ocupado: ["Esse horário acabou de ser ocupado, desculpa! Tenho estes:", "Esse horário não está mais livre, desculpe. Restam estes:"],
  reofrecer_horarios: ["Confirmo os horários que tenho:", "Olha, estes são os horários disponíveis:"],
  no_pude_agendar: [
    "Não consegui agendar agora. Vejo com a equipe e te confirmo.",
    "Tive um problema ao agendar. Verifico com a equipe e te escrevo.",
  ],
  pie_archivo: ["Aqui está a informação.", "Compartilho os detalhes com você.", "Envio a informação para você conferir.", "Aqui está. Qualquer dúvida me fala."],
  programa_pedido: [
    "Que alegria receber seu contato! Aqui está o roteiro completo, dia a dia.",
    "Ótima escolha! Aqui está o roteiro completo, dia a dia.",
  ],
  programa_pregunta: [
    "Para quando você está pensando em viajar, e quantas pessoas são?",
    "Me conta, para quando seria a viagem e quantas pessoas vão?",
  ],
  pasar_a_asesor: [
    "Claro, vou te passar para um consultor. Em instantes ele te atende.",
    "Já, já uma pessoa da equipe te atende.",
    "Vou te conectar com a equipe, em breve te escrevem.",
  ],
  espera: ["Me dá uns minutos e te confirmo por aqui.", "Só um momento, já te respondo.", "Vou verificar e te escrevo em seguida."],
  un_momento: ["Um momento, já te respondo.", "Me dá um segundo, vou verificar.", "Só um instante.", "Deixa eu conferir, um momento."],
  confirmar_dato: [
    "Prefiro confirmar esse dado com a equipe para não te passar informação errada. Te escrevo por aqui.",
    "Deixa eu confirmar com a equipe e te respondo por aqui.",
    "Não quero te passar um dado errado: consulto a equipe e te aviso.",
  ],
  respuesta_segura: [
    "Só um momento, confirmo com a equipe e te respondo por aqui.",
    "Deixa eu verificar com a equipe e já te escrevo.",
    "Um momento, por favor: consulto a equipe para te passar a informação correta.",
    "Confirmo com a equipe e te respondo assim que tiver o dado.",
    "Me dá um momento para ver com a equipe e te respondo por aqui.",
  ],
  revisar_persona: ["Deixa eu verificar e te confirmo por aqui.", "Vou conferir e já te respondo por aqui."],
  baja_confirmada: [
    "Entendido, você não receberá mais mensagens nossas.",
    "Pronto, você deixará de receber mensagens de {negocio}.",
    "Certo, não enviaremos mais mensagens.",
    "Fica registrado: você não receberá mais mensagens por este canal.",
    "Feito, você não receberá mais mensagens de {negocio}.",
  ],
  borrar_datos_recibido: [
    "Recebemos sua solicitação. Ela segue para a equipe de {negocio} atender.",
    "Sua solicitação de exclusão de dados fica com a equipe de {negocio}, que vai cuidar dela.",
    "Entendido. Encaminhamos sua solicitação para a equipe de {negocio}.",
    "Anotamos sua solicitação e passamos para a equipe de {negocio}.",
    "Obrigada por avisar. A equipe de {negocio} receberá sua solicitação.",
  ],
  audio_no_entendido: [
    "Não consegui entender seu áudio. Você poderia escrever, por favor?",
    "Desculpa, não consegui ouvir bem o áudio. Você poderia escrever?",
    "Não consegui entender o áudio. Pode escrever sua mensagem, por favor?",
    "Desculpe, o áudio não ficou claro. Pode escrever, por favor?",
    "Não consegui entender o áudio, pode me enviar por escrito?",
  ],
  recordatorio_servicio: [
    "Um lembrete da {negocio}: seu serviço começa amanhã. Qualquer dúvida, é só escrever por aqui.",
    "Amanhã começa seu serviço com a {negocio}. Se precisar de algo antes, estamos por aqui.",
    "Passando para lembrar que seu serviço com a {negocio} é amanhã. Qualquer dúvida, fale com a gente.",
    "Tudo pronto para amanhã: seu serviço com a {negocio} começa nesse dia. Escreva se precisar de algo.",
    "Olá, aqui é a {negocio}! Seu serviço começa amanhã. Qualquer dúvida, responda por aqui.",
  ],
};

/**
 * Las variantes de fábrica. En español dependen del trato; en inglés y
 * portugués (021) hay un solo registro.
 */
export function defaultVariants(formality: Formality, language: Lang = "es"): Record<ReplyKey, string[]> {
  if (language === "en") return EN;
  if (language === "pt") return PT;
  return formality === "tu" ? TU : USTED;
}
/** Las de "usted": el registro seguro cuando no se sabe. */
export const DEFAULT_VARIANTS = USTED;

export function isReplyKey(value: unknown): value is ReplyKey {
  return typeof value === "string" && (REPLY_KEYS as readonly string[]).includes(value);
}
