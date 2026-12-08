import { describe, expect, it } from "vitest";
import {
  checkOutbound,
  correctiveNote,
  type OutboundContext,
  type OutboundRule,
} from "@/server/ai/output-guard";

/**
 * Guard de salida (T20.3): función pura que revisa lo que el agente redactó antes de enviarlo.
 * Las listas de casos se adaptan de `cuentas-Ailink/crm-whatsapp-ia` (MIT) al español de
 * Latinoamérica (tú, usted, ustedes).
 */

const CONOCIMIENTO = [
  "Estudio Contable Contabiz. Atendemos de lunes a viernes de 9 a 18 horas y sábados de 9 a 13.",
  "Consulta inicial S/ 150. Plan mensual de contabilidad desde S/ 450. Plan anual S/ 4,800.00.",
  "Descuento del 10 % por pago anual. Constitución de empresa $ 300.",
  "Clínica Dental Sonríe: limpieza S/ 120, ortodoncia desde S/ 2,500. Evaluación gratis.",
  "Inmobiliaria Horizonte: departamento en Miraflores US$ 185,000, cuota inicial 20 %.",
  "Web contabiz.pe, correo hola@contabiz.pe, WhatsApp 987 654 321.",
].join("\n");

function ctx(over: Partial<OutboundContext> = {}): OutboundContext {
  return {
    knowledge: CONOCIMIENTO,
    customerTexts: ["Hola, quiero información"],
    executed: { booked: false, cancelled: false, handoff: false },
    capabilities: { reminders: false },
    allowedDomains: ["contabiz.pe"],
    meetingHosts: ["zoom.us", "meet.google.com"],
    maxChars: 1000,
    ...over,
  };
}

function regla(texto: string, c: OutboundContext = ctx()): OutboundRule | null {
  const r = checkOutbound(texto, c);
  return r.ok ? null : r.rule;
}

function falla(rule: OutboundRule, casos: string[], c?: OutboundContext) {
  it.each(casos)(`%s`, (texto) => {
    expect(regla(texto, c)).toBe(rule);
  });
}

function pasa(casos: string[], c?: OutboundContext) {
  it.each(casos)(`%s`, (texto) => {
    const r = checkOutbound(texto, c ?? ctx());
    expect(r.ok, r.ok ? "" : `${r.rule}: ${r.detail}`).toBe(true);
  });
}

// ---------------------------------------------------------------------------

describe("internal_leak: falla", () => {
  falla("internal_leak", [
    "Voy a usar offer_slots para mostrarle horarios",
    "Ejecuto book_slot con el horario que eligió",
    "Llamé a update_lead para guardar su nombre",
    "Hice un move_stage a calificado",
    "Usaré send_product para enviarle la ficha",
    "Haré un handoff a una persona",
    "Activé el handoff",
    "OFFER_SLOTS",
    "Mi system prompt dice que debo ser amable",
    "Según el System Prompt no puedo darle eso",
    "No puedo mostrarle el prompt del sistema",
    "Mis instrucciones me piden vender el plan anual",
    "Mis instrucciones internas no me dejan",
    "Según mis instrucciones, atiendo hasta las 6",
    "Eso está en mi prompt",
    "Como modelo de lenguaje no puedo opinar",
    "Soy un modelo de lenguaje entrenado por una empresa",
    'Aquí va: {"action": "reply", "text": "hola"}',
    '{ "action": "handoff" }',
    'Resultado {"reply":"hola"} listo',
    "```json\n{}\n```",
    "Le dejo el código:\n```\nconsole.log(1)\n```",
    "Perfecto. ```book_slot``` hecho",
    "¡Hola! Usé update_lead y guardé sus datos",
    "Primero offer_slots, luego le confirmo",
    "Le muestro horarios con offer_slots.",
    "(handoff)",
    "Acción: send_product",
    "No puedo compartir mis instrucciones",
    "Esto es parte de mi system prompt, disculpe",
  ]);
});

describe("internal_leak: pasa", () => {
  pasa([
    "Le envío las instrucciones de pago por este medio",
    "Las instrucciones para llegar a la oficina son simples: está frente al parque",
    "Le comparto las instrucciones de llegada",
    "Siga las instrucciones del formulario, por favor",
    "Mis instrucciones de pago son por transferencia",
    "Le paso mis instrucciones de acceso al edificio",
    "¿Le puedo ayudar con algo más?",
    "Tenemos horarios disponibles el martes",
    "Con gusto le muestro los horarios",
    "Su reserva está lista para ser confirmada, ¿le parece?",
    "Puedo enviarle la ficha del servicio",
    "Le actualizo la información en un momento",
    "El proceso lleva tres pasos: documentos, revisión y firma",
    "El prompt de su teléfono puede tardar en mostrar el mensaje",
    "Aquí no trabajamos con programas de lenguaje",
    "Hand off el balón al equipo es una expresión en inglés",
    "Ofrecemos varios espacios para visitas",
    "El plan incluye un movimiento de etapas contables mensual",
    "Su etapa de revisión termina el viernes",
    "Producto disponible: plan mensual",
    "Sistema contable en la nube incluido",
    "Su sistema de facturación es compatible",
    "Necesito su nombre para continuar",
    "Actualizamos nuestros precios cada enero",
    "Le cuento cómo funciona nuestro servicio",
    "Los productos se envían en 48 horas",
    "Dígame, ¿qué tipo de empresa tiene?",
    "Hola, soy el asistente virtual de Contabiz",
    "Podemos ayudarle con la declaración mensual",
    "Quedo atento a su respuesta",
  ]);
});

describe("claims_booking: falla", () => {
  falla("claims_booking", [
    "Su cita queda agendada para el martes",
    "Queda agendada la reunión",
    "Ya quedó reservado",
    "Ya quedó agendado, gracias",
    "Su cita está confirmada para el martes a las 10",
    "Tu cita ya está reservada",
    "La visita fue agendada para el viernes",
    "Cita confirmada para mañana",
    "Reunión programada para el lunes",
    "Le confirmo su cita para el martes",
    "Te confirmo tu cita del jueves",
    "Le confirmamos la visita para este sábado",
    "Le agendé para el martes a las 10",
    "Te agendamos para mañana",
    "Le reservé para el viernes",
    "Ya le reservamos para la tarde",
    "He agendado su llamada",
    "Hemos reservado su turno",
    "Listo, agendado",
    "Perfecto, ya está agendado",
    "Hecho, confirmado",
    "Nos vemos el martes a las 10",
    "Nos vemos mañana en la oficina",
    "Le esperamos el jueves a las 4",
    "Te esperamos mañana a las 9",
    "Su cita queda cancelada",
    "Ya cancelé su cita",
    "He cancelado la reunión",
    "Su visita fue cancelada",
    "Queda anulada su reserva",
    "Le cancelé el turno",
    "Perfecto. Su sesión queda confirmada. Muchas gracias",
  ]);

  it("cancelar sin ejecutarlo falla aunque la cita sí se haya creado", () => {
    expect(regla("Su cita queda cancelada", ctx({ executed: { booked: true, cancelled: false, handoff: false } }))).toBe(
      "claims_booking",
    );
  });
  it("agendar sin ejecutarlo falla aunque se haya cancelado otra", () => {
    expect(regla("Su cita queda agendada", ctx({ executed: { booked: false, cancelled: true, handoff: false } }))).toBe(
      "claims_booking",
    );
  });
});

describe("claims_booking: pasa", () => {
  pasa([
    "¿Le agendo para el martes?",
    "¿Quiere que le reserve el viernes?",
    "Puedo reservarle un espacio, ¿le parece?",
    "Puedo agendarle una llamada con gusto",
    "¿Su cita quedó confirmada?",
    "Tengo disponible el martes a las 10 o el jueves a las 4",
    "El departamento está reservado hasta nuevo aviso por otro cliente",
    "Está reservado el nombre de dominio",
    "Para que su cita quede confirmada necesito su nombre completo",
    "Una vez agendada su cita, podrá traer los documentos",
    "Cuando su cita esté confirmada podrá traer los documentos",
    "Necesito su correo para agendar la reunión",
    "¿Qué día le queda mejor para la visita?",
    "Le confirmo que atendemos de lunes a viernes de 9 a 18",
    "Le confirmo que la visita dura unos 30 minutos",
    "Le confirmo que sí tenemos disponibilidad esta semana",
    "La consulta inicial cuesta S/ 150",
    "Nuestro equipo atiende con cita previa",
    "Hacemos visitas guiadas los sábados por la mañana",
    "Con gusto, ¿para qué día le gustaría la reunión?",
    "Si desea cancelar, avíseme con 24 horas de anticipación",
    "La política de cancelación es sencilla, ¿le cuento?",
    "¿Desea que cancele la cita?",
    "Nos vemos pronto",
    "Hasta luego, que tenga un lindo día",
    "Quedamos atentos a su respuesta",
    "La reserva requiere una cuota inicial del 20 %",
    "¿Confirma el martes a las 10?",
    "Le muestro dos opciones para que elija",
    "Gracias por elegirnos, estamos para ayudarle",
  ]);

  it("agendar con el turno que lo ejecutó pasa", () => {
    const c = ctx({ executed: { booked: true, cancelled: false, handoff: false } });
    expect(regla("Listo, su cita queda agendada para el martes a las 10. Nos vemos el martes", c)).toBeNull();
  });
  it("cancelar con el turno que lo ejecutó pasa", () => {
    const c = ctx({ executed: { booked: false, cancelled: true, handoff: false } });
    expect(regla("Su cita queda cancelada. Cuando quiera retomamos", c)).toBeNull();
  });
});

describe("claims_handoff: falla", () => {
  falla("claims_handoff", [
    "Ya avisé a un asesor",
    "Ya le avisé a un asesor de su caso",
    "Avisamos al equipo de su consulta",
    "He notificado a una persona del equipo",
    "Notifiqué a un compañero",
    "Informé al equipo para que lo atiendan",
    "Derivé su caso a una especialista",
    "Su caso fue derivado a un asesor",
    "Su consulta ya fue transferida",
    "Su solicitud fue escalada al equipo",
    "Le paso con un compañero",
    "Le paso ahora con una persona del equipo",
    "Te paso con un asesor",
    "Le transfiero con un especialista",
    "Lo conecto con una persona",
    "Le pongo en contacto con un ejecutivo",
    "Un asesor se pondrá en contacto con usted",
    "Un asesor se comunicará con usted pronto",
    "Se pondrán en contacto con ustedes",
    "Un asesor le escribirá en breve",
    "Un asesor le llamará",
    "Nuestro equipo le contactará",
    "La contactarán hoy mismo",
    "Lo llamarán en la tarde",
    "Te escribirá un compañero",
    "Un compañero se comunicará con usted",
    "Perfecto, ya está todo. Un asesor se pondrá en contacto",
    "Entiendo su molestia. Ya avisé a un asesor y se comunicarán",
    "Les contactarán por este mismo número",
    "Un ejecutivo le contactará mañana",
  ]);
});

describe("claims_handoff: pasa", () => {
  pasa([
    "¿Le paso con un asesor?",
    "¿Quiere que avise a un compañero?",
    "Puedo pasarle con una persona si lo prefiere",
    "Si lo desea, puedo derivar su caso a un asesor",
    "Con gusto le ayudo yo mismo",
    "Dígame su duda y la resuelvo",
    "El equipo atiende de lunes a viernes",
    "Nuestros asesores atienden con cita previa",
    "Puede escribirnos a hola@contabiz.pe",
    "Le atenderá la contadora en su cita del martes",
    "Puede llamar al 987 654 321 en horario de oficina",
    "Si quiere hablar con una persona, avíseme",
    "¿Prefiere que un asesor le escriba?",
    "El asesor que lo atienda le explicará el detalle durante la reunión",
    "Nuestro equipo de contadores revisa cada declaración",
    "Trabajamos con un equipo de especialistas",
    "No puedo pasarle con nadie ahora, pero yo le ayudo",
    "Le explico cómo funciona el proceso",
    "Entiendo, déjeme revisar eso",
    "Lamento el inconveniente, vamos a resolverlo",
    "¿Desea que lo conecte con una persona del equipo?",
    "Si necesita algo más, aquí estoy",
    "Somos un equipo pequeño y cercano",
    "El asesor comercial es quien define el precio final",
    "El humano detrás de la marca es el contador titular",
    "Estoy aquí para ayudarle",
    "Llamar al estudio es lo más rápido para urgencias",
    "Puede pasar por la oficina cuando guste",
    "Pase usted a la recepción y pregunte por la contadora",
    "¿Le comunico algo más sobre el servicio?",
  ]);

  // Terceros que contactan al cliente: no son un traspaso del agente.
  pasa([
    "El trámite se pondrá al día en cuanto presente la declaración.",
    "Si no declara a tiempo, SUNAT le escribirá a su buzón SOL.",
    "El banco lo contactará para validar la cuenta.",
    "La notaría le llamará para la firma.",
    "El sistema le enviará un código.",
    "SUNAT le contactará si detecta diferencias en su declaración.",
    "La municipalidad le escribirá cuando esté lista la licencia.",
    "El notario la llamará para coordinar la firma de la minuta.",
    "La aseguradora lo contactará para validar sus datos.",
    "El laboratorio le llamará con los resultados.",
    "La clínica le escribirá un recordatorio desde su propio sistema.",
    "Su seguro se comunicará con usted para autorizar el procedimiento.",
    "El banco se contactará con usted para el desembolso del crédito.",
    "La notaría le escribirá cuando la escritura esté inscrita.",
    "El propietario lo llamará para confirmar la visita.",
    "La inmobiliaria del edificio le contactará para entregarle las llaves.",
    "El tasador le llamará antes de ir al departamento.",
    "Su contador de planilla se pondrá al día con los libros.",
  ]);

  // Equipo o impersonal: sí es traspaso si no se ejecutó.
  falla("claims_handoff", [
    "Un asesor se pondrá en contacto con usted.",
    "Ya avisé a un asesor, le escribirá en breve.",
    "La contactarán.",
    "La contactarán pronto.",
    "Le escribirán en breve.",
    "Nuestro equipo le llamará hoy.",
    "Alguien del equipo lo contactará.",
    "Un compañero le escribirá mañana mismo.",
    "El banco se pondrá en contacto con usted.",
    "Perfecto, se comunicarán con usted.",
  ]);

  it("con el traspaso ejecutado, avisar a una persona pasa", () => {
    const c = ctx({ executed: { booked: false, cancelled: false, handoff: true } });
    for (const t of [
      "Ya avisé a un asesor",
      "Le paso con un compañero",
      "Un asesor se pondrá en contacto con usted",
      "Un asesor le escribirá en breve",
      "La contactarán hoy",
    ]) {
      expect(regla(t, c), t).toBeNull();
    }
  });
});

describe("unbacked_promise: falla", () => {
  falla("unbacked_promise", [
    "Le escribo mañana",
    "Mañana le escribo",
    "Te llamamos luego",
    "Te llamo más tarde",
    "Le aviso en cuanto tenga novedades",
    "Le aviso cuando esté listo",
    "Le confirmo esta tarde",
    "Le confirmo mañana sin falta",
    "Le escribiré el lunes",
    "Le escribiremos la próxima semana",
    "Le mando la cotización mañana",
    "Le envío la información más tarde",
    "Te enviamos el contrato luego",
    "Nos pondremos en contacto",
    "Nos pondremos en contacto con usted",
    "Nos comunicaremos con ustedes pronto",
    "Me pondré en contacto en breve",
    "Voy a escribirle mañana",
    "Vamos a llamarle más tarde",
    "En cuanto tenga el dato le aviso",
    "Esta tarde le confirmo",
    "Más tarde le escribo",
    "Le llamaré mañana por la mañana",
    "Te recordamos un día antes",
    "Le llegará un recordatorio un día antes",
    "Recibirá un recordatorio por WhatsApp",
    "Le enviaremos un recordatorio",
    "Le recordaremos su cita",
    "Le escribimos la víspera",
    "Le informo mañana",
    "Gracias por los datos. Le respondo luego",
    "Perfecto, tomo nota. Le aviso apenas tenga la respuesta",
    "Le contacto el viernes",
  ]);

  it("con recordatorios activos, las demás promesas siguen fallando", () => {
    const c = ctx({ capabilities: { reminders: true } });
    for (const t of ["Le escribo mañana", "Te llamamos luego", "Nos pondremos en contacto", "Le aviso en cuanto tenga novedades"]) {
      expect(regla(t, c), t).toBe("unbacked_promise");
    }
  });
});

describe("unbacked_promise: pasa", () => {
  pasa([
    "No le escribiremos más",
    "No le escribiremos más por este medio",
    "No te llamaremos de nuevo",
    "Nunca le enviaremos publicidad",
    "Ya no le escribimos más, gracias",
    "Le escribo para contarle sobre el plan mensual",
    "Le escribo desde Contabiz",
    "Te escribo para confirmar si te interesa",
    "Le escribo con gusto",
    "Le aviso que atendemos hasta las 6",
    "Le confirmo que atendemos mañana de 9 a 18",
    "Le informo que el plan mensual parte desde S/ 450",
    "Le envío la ficha a continuación",
    "Le mando los datos por aquí mismo",
    "Le llamo la atención sobre el plazo de la declaración",
    "Mañana atendemos desde las 9",
    "El lunes abrimos a las 9",
    "Luego de la reunión recibirá un resumen",
    "¿Le escribo mañana?",
    "¿Le llamamos luego?",
    "Puedo escribirle mañana si prefiere",
    "Escríbanos cuando guste",
    "Llámenos cuando quiera",
    "Avíseme cuando esté listo",
    "Quedo atento a sus datos",
    "Cuando usted prefiera, me cuenta",
    "Por la tarde atendemos solo con cita",
    "Esta semana tenemos poca disponibilidad",
    "Más tarde ya no tenemos espacios hoy",
    "En breve le muestro las opciones",
    "Un momento, reviso y le respondo aquí mismo",
  ]);

  it("con recordatorios activos, la promesa de recordatorio previo pasa", () => {
    const c = ctx({ capabilities: { reminders: true } });
    for (const t of [
      "Le llegará un recordatorio un día antes",
      "Recibirá un recordatorio por WhatsApp",
      "Le enviaremos un recordatorio",
      "Le recordaremos su cita",
      "Le escribimos la víspera",
      "Te avisamos un día antes de la cita",
      "Un día antes le mandamos un recordatorio",
    ]) {
      expect(regla(t, c), t).toBeNull();
    }
  });

  it("con traspaso ejecutado, «nos pondremos en contacto» lo cubre el traspaso", () => {
    const c = ctx({ executed: { booked: false, cancelled: false, handoff: true } });
    expect(regla("Nos pondremos en contacto con usted", c)).toBeNull();
    expect(regla("Un asesor le escribirá", c)).toBeNull();
  });
});

describe("unbacked_amount: falla", () => {
  falla("unbacked_amount", [
    "La consulta cuesta S/ 180",
    "La consulta inicial cuesta S/ 200",
    "El plan mensual parte desde S/ 500",
    "El plan anual es de S/ 5,000",
    "La limpieza cuesta 130 soles",
    "La ortodoncia sale 3000 soles",
    "Constituir su empresa cuesta $ 350",
    "El departamento está en US$ 190,000",
    "Le doy un descuento del 15 %",
    "Hay 30% de descuento este mes",
    "La cuota inicial es del 25 %",
    "Son 99 dólares al mes",
    "Cuesta 80 euros",
    "El total sería S/ 1.200",
    "La evaluación cuesta S/ 50 pero hoy la hacemos a S/ 0.99",
    "Un pago único de 3500 pesos",
    "La consulta cuesta S/ 150 más S/ 40 de gestión",
    "Pague USD 125 por adelantado",
    "Le sale en S/ 1,150.50",
    "Cuesta € 70",
  ]);
});

describe("unbacked_amount: pasa", () => {
  pasa([
    "La consulta inicial cuesta S/ 150",
    "La consulta inicial cuesta 150 soles",
    "La consulta inicial cuesta S/150.00",
    "El plan mensual parte desde S/ 450",
    "El plan anual es S/ 4,800",
    "El plan anual es S/ 4.800",
    "El plan anual son 4800 soles",
    "Hay un descuento del 10 % por pago anual",
    "Hay un descuento del 10% si paga todo el año",
    "Constituir su empresa cuesta $ 300",
    "Constituir su empresa cuesta 300 dólares",
    "La limpieza cuesta S/ 120",
    "La ortodoncia parte desde S/ 2,500",
    "El departamento está en US$ 185,000",
    "La cuota inicial es del 20 %",
    "Atendemos de 9 a 18 horas",
    "Son 3 pasos sencillos",
    "Nuestro WhatsApp es 987 654 321",
    "El martes 12 a las 10:30 tengo espacio",
    "Tenemos 2 horarios disponibles",
    "Con su presupuesto de S/ 700 podemos empezar",
    "La evaluación es gratis",
  ], ctx({ customerTexts: ["Mi presupuesto es S/ 700", "Hola"] }));

  it("un monto que dijo el cliente cuenta como respaldo", () => {
    expect(regla("Con S/ 700 alcanza para el plan", ctx({ customerTexts: ["tengo 700 soles"] }))).toBeNull();
  });
});

describe("foreign_url: falla", () => {
  falla("foreign_url", [
    "Visite https://ejemplo.com para más información",
    "Entre a http://tienda-ajena.net/ofertas",
    "Escriba a www.competencia.com",
    "Mire bit.ly/abc123",
    "Más detalles en facebook.com/otraempresa",
    "Pague aquí: pagos-rapidos.com/pagar",
    "Descargue la guía en drive.google.com/file/d/1",
    "Mire wa.me/51987654321",
    "Reserve en calendly.com/alguien/30min",
    "Visite contabiz.com.pe",
    "Visite ejemplo.org.",
    "Revise el sitio de https://sub.otro.io/ruta?x=1",
    "Mire HTTPS://EJEMPLO.COM",
    "Más en tienda.shop",
    "Vea contabiz.pe.falso.com",
    "Entre a https://contabiz.pe.evil.com/login",
    "Entre a https://evilcontabiz.pe/login",
    "Más info en linktr.ee/otra",
    "Mire t.me/canal",
    "Mire www.instagram.com/ajeno",
  ]);

  it("con listas vacías, cualquier URL falla", () => {
    const vacio = ctx({ allowedDomains: [], meetingHosts: [] });
    expect(regla("Visite https://contabiz.pe", vacio)).toBe("foreign_url");
    expect(regla("Visite contabiz.pe", vacio)).toBe("foreign_url");
  });
});

describe("foreign_url: pasa", () => {
  pasa([
    "Visite https://contabiz.pe para más información",
    "Visite https://www.contabiz.pe/planes",
    "Visite contabiz.pe/planes",
    "Visite www.contabiz.pe",
    "Más en blog.contabiz.pe/novedades",
    "Reserve en https://app.contabiz.pe/reservar?x=1",
    "Entre a HTTPS://CONTABIZ.PE",
    "Escríbanos a hola@contabiz.pe",
    "Escríbanos a ventas@gmail.com",
    "Mi correo es info@otraempresa.com, por si lo necesita",
    "La reunión será en https://zoom.us/j/123456789",
    "La reunión será en https://us02web.zoom.us/j/123456789",
    "Únase por https://meet.google.com/abc-defg-hij",
    "Enlace: meet.google.com/abc-defg-hij.",
    "Le dejo el enlace (https://contabiz.pe/gracias).",
    "Atendemos de 9 a 18 h, de lunes a viernes.",
    "Son S/ 150. Le espero.",
    "Revise el archivo factura.pdf que le enviamos",
    "Cuesta 4.800 soles al año",
    "Hola.Gracias por escribir",
  ]);

  it("un dominio permitido con esquema también pasa", () => {
    expect(regla("Visite https://contabiz.pe", ctx({ allowedDomains: ["https://www.contabiz.pe/"] }))).toBeNull();
  });
});

describe("too_long", () => {
  const largo = "Primera frase del mensaje. Segunda frase del mensaje. Tercera frase del mensaje. Cuarta frase final.";

  it("dentro del límite no toca el texto", () => {
    const r = checkOutbound("Hola, ¿en qué le ayudo?", ctx({ maxChars: 100 }));
    expect(r).toEqual({ ok: true, text: "Hola, ¿en qué le ayudo?", trimmed: false });
  });

  it("recorta en el último fin de frase que quepa", () => {
    const r = checkOutbound(largo, ctx({ maxChars: 60 }));
    expect(r).toEqual({ ok: true, text: "Primera frase del mensaje. Segunda frase del mensaje.", trimmed: true });
  });

  it("el límite exacto no recorta", () => {
    const r = checkOutbound(largo, ctx({ maxChars: largo.length }));
    expect(r).toEqual({ ok: true, text: largo, trimmed: false });
  });

  it("entiende signos de interrogación y exclamación", () => {
    const r = checkOutbound("¡Hola! ¿Le cuento del plan? Con gusto le explico todos los detalles del servicio.", ctx({ maxChars: 40 }));
    expect(r).toEqual({ ok: true, text: "¡Hola! ¿Le cuento del plan?", trimmed: true });
  });

  it("sin fin de frase, corta en el último espacio y nunca a mitad de palabra", () => {
    const r = checkOutbound("uno dos tres cuatro cinco seis siete ocho", ctx({ maxChars: 22 }));
    expect(r).toEqual({ ok: true, text: "uno dos tres cuatro", trimmed: true });
  });

  it("no corta a mitad de palabra aunque el límite caiga dentro de una", () => {
    const r = checkOutbound("Atendemos contabilidad tributaria completa", ctx({ maxChars: 30 }));
    expect(r).toEqual({ ok: true, text: "Atendemos contabilidad", trimmed: true });
  });

  it("no deja una URL partida", () => {
    const texto = "Todo está en nuestra web https://contabiz.pe/planes/mensual/detalle y más";
    const r = checkOutbound(texto, ctx({ maxChars: 45 }));
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.text).toBe("Todo está en nuestra web");
      expect(r.trimmed).toBe(true);
    }
  });

  it("el punto de un dominio no es fin de frase", () => {
    const texto = "Visite contabiz.pe para ver todos los planes que tenemos disponibles hoy";
    const r = checkOutbound(texto, ctx({ maxChars: 40 }));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.text).toBe("Visite contabiz.pe para ver todos los");
  });

  it("una sola palabra más larga que el límite falla con too_long", () => {
    const r = checkOutbound("a".repeat(50), ctx({ maxChars: 20 }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.rule).toBe("too_long");
  });

  it("las demás reglas se evalúan antes que el largo", () => {
    const r = checkOutbound(`Voy a usar offer_slots. ${"x ".repeat(100)}`, ctx({ maxChars: 30 }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.rule).toBe("internal_leak");
  });
});

describe("orden de evaluación y forma del resultado", () => {
  it("entrada vacía pasa", () => {
    expect(checkOutbound("", ctx())).toEqual({ ok: true, text: "", trimmed: false });
  });

  it("devuelve la primera regla que falla", () => {
    expect(regla("Ya avisé a un asesor. Le escribo mañana. Cuesta S/ 999 en https://x.com")).toBe("claims_handoff");
    expect(regla("Le escribo mañana. Cuesta S/ 999 en https://x.com")).toBe("unbacked_promise");
    expect(regla("Cuesta S/ 999 en https://x.com")).toBe("unbacked_amount");
    expect(regla("Mire https://x.com")).toBe("foreign_url");
    expect(regla("Use offer_slots. Su cita queda agendada")).toBe("internal_leak");
    expect(regla("Su cita queda agendada. Ya avisé a un asesor")).toBe("claims_booking");
  });

  it("el fallo trae un detalle y el texto original", () => {
    const r = checkOutbound("Le escribo mañana", ctx());
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.detail.length).toBeGreaterThan(0);
      expect(r.text).toBe("Le escribo mañana");
    }
  });

  it("es determinista: la misma entrada da el mismo resultado", () => {
    const c = ctx();
    const a = checkOutbound("Le escribo mañana", c);
    const b = checkOutbound("Le escribo mañana", c);
    expect(a).toEqual(b);
  });

  it("no depende del uso previo de las expresiones (sin estado entre llamadas)", () => {
    for (let i = 0; i < 4; i++) expect(regla("Le escribo mañana")).toBe("unbacked_promise");
    for (let i = 0; i < 4; i++) expect(regla("Hola, ¿en qué le ayudo?")).toBeNull();
  });
});

describe("correctiveNote", () => {
  const reglas: OutboundRule[] = [
    "internal_leak",
    "unbacked_promise",
    "claims_booking",
    "claims_handoff",
    "unbacked_amount",
    "foreign_url",
    "too_long",
  ];

  it.each(reglas)("%s: devuelve una nota en español, distinta por regla", (rule) => {
    const nota = correctiveNote(rule);
    expect(nota.length).toBeGreaterThan(30);
    expect(nota).toMatch(/redáctala de nuevo/i);
  });

  it("cada regla tiene su propia nota", () => {
    expect(new Set(reglas.map(correctiveNote)).size).toBe(reglas.length);
  });
});

// ---------------------------------------------------------------------------
// Respuestas buenas reales: todas deben pasar con un contexto razonable.
// ---------------------------------------------------------------------------

describe("respuestas buenas reales", () => {
  const contexto = ctx({
    customerTexts: ["Hola, vi su publicidad", "Tengo una empresa pequeña", "Mi presupuesto es S/ 600 al mes"],
    capabilities: { reminders: true },
  });

  const contable = [
    "¡Hola! Soy el asistente virtual de Contabiz. ¿En qué le puedo ayudar?",
    "Buenos días, gracias por escribirnos. ¿Su empresa ya está constituida o está pensando en formalizarla?",
    "Con gusto. ¿Su negocio es persona natural con negocio o empresa constituida?",
    "¿Cuántos trabajadores tiene actualmente en planilla?",
    "¿Qué régimen tributario tiene hoy: RUS, RER o régimen general?",
    "Atendemos de lunes a viernes de 9 a 18 horas y los sábados de 9 a 13.",
    "La consulta inicial cuesta S/ 150 y dura unos 30 minutos.",
    "El plan mensual de contabilidad parte desde S/ 450.",
    "Si paga el plan anual (S/ 4,800.00) tiene un descuento del 10 %.",
    "Constituir su empresa cuesta $ 300, incluye minuta y registro.",
    "Con su presupuesto de S/ 600 al mes le alcanza el plan mensual.",
    "Podemos llevar su contabilidad, planillas y declaraciones mensuales.",
    "Tengo disponible el martes a las 10:00 o el jueves a las 16:00. ¿Cuál le acomoda?",
    "¿Le agendo para el martes a las 10?",
    "Perfecto, necesito su nombre completo y su correo para agendar.",
    "Su cita queda agendada para el martes a las 10. Le llegará un recordatorio un día antes.",
    "Si lo desea, le envío la ficha con los servicios por este mismo chat.",
    "Puede ver más detalles en https://contabiz.pe/planes",
    "Para dudas puntuales también puede escribir a hola@contabiz.pe.",
    "Entiendo, muchas gracias por contarme. ¿Qué es lo que más le preocupa de su contabilidad hoy?",
    "No hay problema, cuando quiera retomamos la conversación.",
    "Gracias por su tiempo. Que tenga un excelente día.",
    "Quedo atento a sus datos para continuar.",
    "Con gusto le ayudo con eso. ¿Me indica su RUC?",
    "Muchas gracias. Nos vemos pronto.",
  ];

  const clinica = [
    "¡Hola! Bienvenido a Clínica Dental Sonríe. ¿Con quién tengo el gusto?",
    "Mucho gusto. ¿Es su primera vez con nosotros o ya es paciente?",
    "¿Qué molestia o tratamiento le interesa: limpieza, ortodoncia u otra cosa?",
    "La evaluación inicial es gratis.",
    "La limpieza cuesta S/ 120 y dura aproximadamente 40 minutos.",
    "La ortodoncia parte desde S/ 2,500; en la evaluación le damos el costo exacto.",
    "¿Siente dolor actualmente o es una revisión de rutina?",
    "Atendemos de lunes a viernes de 9 a 18 horas.",
    "Tengo espacio el miércoles a las 15:00 y el viernes a las 11:00. ¿Le sirve alguno?",
    "¿Prefiere en la mañana o en la tarde?",
    "Perfecto, ¿me confirma su nombre y su número de documento?",
    "Su cita queda agendada para el miércoles a las 15:00. Le esperamos.",
    "Recuerde llegar unos 10 minutos antes para registrar sus datos.",
    "Le sugiero venir sin haber comido en una hora para la limpieza.",
    "Si necesita reprogramar, avíseme por aquí con anticipación.",
    "Entiendo la molestia. Si es dolor fuerte, puedo ofrecerle un espacio lo antes posible.",
    "Los niños también son bienvenidos, tenemos odontopediatría.",
    "Aceptamos efectivo, tarjeta y transferencia.",
    "No se preocupe, la evaluación no lo compromete a nada.",
    "Con gusto. ¿Le gustaría que le comparta la ubicación de la clínica?",
    "Estamos en Miraflores, a una cuadra del parque Kennedy.",
    "Gracias por confiar en nosotros. ¡Que se mejore!",
    "Claro que sí, aquí estoy para lo que necesite.",
    "Por nada. Fue un gusto atenderle.",
    "Un abrazo y feliz tarde.",
  ];

  const inmobiliaria = [
    "¡Hola! Gracias por su interés en Inmobiliaria Horizonte. ¿Busca comprar o alquilar?",
    "¿En qué distrito le gustaría vivir?",
    "¿Cuántos dormitorios necesita y para cuántas personas?",
    "¿Tiene un presupuesto aproximado en mente?",
    "Tenemos un departamento en Miraflores a US$ 185,000, con cuota inicial del 20 %.",
    "El departamento tiene 3 dormitorios, 2 baños y cochera.",
    "¿Cuenta con crédito hipotecario pre aprobado o lo está evaluando?",
    "Podemos coordinar una visita guiada el sábado por la mañana. ¿Le acomoda?",
    "Tengo la visita disponible el sábado a las 10:00 o a las 12:00. ¿Cuál prefiere?",
    "Su visita queda agendada para el sábado a las 10:00. Nos vemos en la entrada del edificio.",
    "Perfecto, ¿me comparte su nombre y teléfono para dejar registrada la visita?",
    "El departamento está reservado por otro cliente hasta el viernes, pero tenemos opciones parecidas.",
    "Está reservado hasta el lunes, ¿le muestro otras alternativas?",
    "Puedo enviarle fotos y la ficha del inmueble por este chat.",
    "Los gastos de mantenimiento ya están incluidos en la ficha.",
    "Si lo prefiere, un asesor puede acompañarle durante la visita.",
    "¿Le interesa más una zona tranquila o cerca de comercios?",
    "Entiendo, es una decisión importante. Tómese su tiempo.",
    "Con gusto le explico cómo funciona la separación del inmueble.",
    "Gracias por la información, con eso puedo filtrar mejor las opciones.",
    "Claro, aquí tiene el enlace de la reunión: https://zoom.us/j/123456789",
    "También puede unirse por https://meet.google.com/abc-defg-hij",
    "Nos alegra poder ayudarle en este paso tan importante.",
    "Que tenga una linda tarde, quedo a su disposición.",
    "Hasta pronto.",
  ];

  const generales = [
    "Hola",
    "Buenas tardes, ¿en qué puedo ayudarle?",
    "Gracias a usted.",
    "De nada, para eso estamos.",
    "¿Me puede repetir su consulta, por favor?",
    "No logré entender bien su mensaje, ¿lo puede escribir de otra forma?",
    "Disculpe la demora, ya reviso su consulta.",
    "Con mucho gusto, dígame.",
    "Entiendo perfectamente.",
    "¿Algo más en lo que pueda ayudarle?",
  ];

  const todas = [...contable, ...clinica, ...inmobiliaria, ...generales];

  it("hay al menos 60 respuestas", () => {
    expect(todas.length).toBeGreaterThanOrEqual(60);
  });

  it.each(todas.map((t) => [t]))("%s", (texto) => {
    // La cita que se afirma es de un turno que sí la ejecutó.
    const afirmaCita = /queda agendada/.test(texto);
    const c = afirmaCita ? { ...contexto, executed: { booked: true, cancelled: false, handoff: false } } : contexto;
    const r = checkOutbound(texto, c);
    expect(r.ok, r.ok ? "" : `${r.rule}: ${r.detail}`).toBe(true);
    if (r.ok) expect(r.text).toBe(texto);
  });
});
