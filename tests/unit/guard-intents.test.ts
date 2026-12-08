import { describe, expect, it } from "vitest";
import { normalizeForIntent } from "@/server/guard/normalize";
import { asksDataDeletion, asksOptOut, isCourtesyOnly } from "@/server/guard/intents";

describe("normalizeForIntent", () => {
  it.each([
    ["  HOLA   Mundo ", "hola mundo"],
    ["Cuánto cuesta", "cuanto cuesta"],
    ["AÑO", "año"],
    ["a​b‍c", "abc"],
    ["a\u0000b\u0007c", "abc"],
    ["uno\ndos\t tres", "uno dos tres"],
    ["Está   bien ok", "esta bien ok"],
    ["niño pequeño", "niño pequeño"],
    ["", ""],
  ])("%j → %j", (entrada, esperado) => {
    expect(normalizeForIntent(entrada)).toBe(esperado);
  });
});

describe("asksOptOut — positivos", () => {
  const positivos = [
    // tú
    "no me escribas",
    "no me escribas más",
    "No me escribas más por favor",
    "NO ME ESCRIBAS MAS!!",
    "ya no me escribas",
    "no me escribas nunca más",
    "no me escribas por aquí",
    "no me escribas a este número",
    "no me escribas xfa",
    "no me contactes",
    "no me contactes más",
    "no me vuelvas a escribir",
    "no me vuelvas a mandar mensajes",
    "no me mandes más",
    "no me mandes nada",
    "no me mandes mensajes",
    "no me mandes publicidad por favor",
    "deja de escribirme",
    "deja de escribirme ya",
    "deja de mandarme mensajes",
    "dame de baja",
    "dame de baja por favor",
    "dame de baja de la lista",
    "quiero darme de baja",
    "necesito darme de baja de los mensajes",
    "no quiero recibir más mensajes",
    "no quiero recibir mensajes",
    "no quiero mas publicidad",
    "sácame de la lista",
    "quítame de la lista de difusión",
    // usted
    "no me escriba",
    "no me escriba más",
    "no me escriba mas gracias",
    "no me contacte",
    "no me contacte más por favor",
    "no me vuelva a escribir",
    "no me mande más",
    "no me envíe nada",
    "deje de escribirme",
    "deje de escribirme por favor",
    "deje de mandarme mensajes",
    "deme de baja",
    "deme de baja de su lista",
    "no quiero que me escriba más",
    "bórreme de la lista",
    // ustedes
    "no me escriban",
    "no me escriban más",
    "no me escriban más, gracias",
    "no me escriban nunca",
    "no me escriban por whatsapp",
    "no me contacten",
    "no me contacten más",
    "no me molesten más",
    "no me vuelvan a escribir",
    "no me manden más mensajes",
    "no me manden nada",
    "no me envíen publicidad",
    "ya no me manden nada",
    "dejen de escribirme",
    "dejen de escribirme por favor",
    "dejen de mandarme mensajes",
    "dejen de molestarme",
    "denme de baja",
    "denme de baja de la lista",
    "me pueden dar de baja?",
    "me den de baja por favor",
    "sáquenme de la lista",
    "saquenme de la lista xfa",
    "quítenme de su lista de difusión",
    "no quiero que me escriban",
    "no quiero que me escriban más",
    "ya no quiero que me manden mensajes",
    "no quiero que me sigan escribiendo",
    "no me sigan escribiendo",
    "no quiero seguir recibiendo mensajes",
    "no queremos recibir más publicidad",
    "déjenme en paz",
    // sin acentos, abreviaturas, ruido
    "hola, no me escriban más",
    "q no me escriban mas",
    "no quiero q me escriban",
    "no me escriban x favor",
    "no me escriban msjs",
    "no me escribas 🙏",
    "ya no me interesa, no me escriban",
    "no me escriban. gracias.",
    "No me escriban más\ngracias",
    "no me escriban mas!!!",
    // coordinación con borrado
    "denme de baja y borren mis datos",
    "dame de baja y elimina mis datos",
    "no me escriban más y borren mi número",
    // palabra suelta
    "baja",
    "Baja.",
    "STOP",
    "stop!",
    "basta",
    "basta ya",
    "parar",
    "ya basta",
    "no más mensajes",
    "basta de mensajes",
    "no quiero saber nada de ustedes",
    "me pueden dar de baja de la lista",
    "que me den de baja de los mensajes",
    "quiero dar de baja de la lista",
    "dar de baja de los mensajes",
  ];
  it.each(positivos)("%j", (t) => {
    expect(asksOptOut(t)).toBe(true);
  });
  it("hay al menos 60 positivos", () => {
    expect(positivos.length).toBeGreaterThanOrEqual(60);
  });
});

describe("asksOptOut — negativos", () => {
  const negativos = [
    // el verbo no cierra la frase: complemento de tiempo, canal u objeto
    "no me escribas por la mañana",
    "no me escribas tan tarde",
    "no me escribas después de las 8",
    "no me escribas los fines de semana",
    "no me escribas al trabajo",
    "no me escribas por correo",
    "no me escriba por la noche",
    "no me escriba antes de las 9",
    "no me escriban tan tarde",
    "no me escriban por la mañana",
    "no me escriban los domingos",
    "no me escriban al número de mi esposa",
    "no me escribas a este número, mejor al otro",
    "no me mandes más fotos",
    "no me mandes más audios largos",
    "no me mande más documentos por favor",
    "no me manden más fotos del terreno",
    "no me envíen el presupuesto todavía",
    "no me envíen la factura hasta el lunes",
    "no me manden el contrato aún",
    "no me llamen, mejor escríbanme",
    "no me llames, mejor escríbeme",
    "no me contactes por llamada",
    "no me contacten por correo",
    "no me contacten hasta fin de mes",
    "no me escribas, mejor llámame",
    "deja de escribirme tan tarde",
    "dejen de mandarme fotos",
    "deje de enviarme el mismo documento",
    "no quiero que me escriban por la mañana",
    "no quiero recibir mensajes de voz",
    "no quiero recibir llamadas",
    "no quiero recibir el presupuesto por correo",
    "no quiero más citas esta semana",
    "no quiero que me manden fotos",
    // hechos, quejas y preguntas, no peticiones
    "no me escribieron ayer",
    "no me escribió nadie",
    "ayer no me escribieron",
    "¿por qué no me escriben?",
    "no me escribe nadie de la clínica",
    "no me contactaron para confirmar",
    "nadie me contactó",
    "no me llegan los mensajes",
    "no me ha llegado nada",
    "no me mandaron el recordatorio",
    "no me manda nada el sistema",
    "no me enviaron la confirmación",
    "no recibí el mensaje",
    "no he recibido la cotización",
    "¿me pueden dar de alta?",
    "quiero darme de alta",
    "denme de alta en la lista de espera",
    "no me den de baja",
    "no me des de baja por favor",
    "no quiero darme de baja",
    "quiero dar de baja mi línea",
    "dar de baja la cita del jueves",
    "quiero dar de baja el servicio de agua",
    "sáquenme de la lista de espera de la cirugía",
    // vida normal de un cliente
    "hola, buenas tardes",
    "quiero agendar una cita",
    "¿cuánto cuesta la consulta?",
    "necesito ayuda con mi declaración",
    "mis datos son: Juan Pérez, 55 1234 5678",
    "borré el mensaje sin querer",
    "¿tienen terrenos disponibles?",
    "sí, escríbanme mañana",
    "escríbeme cuando tengas el presupuesto",
    "escríbanme por favor",
    "gracias",
    "ok",
    "listo, gracias",
    "ya no me interesa esa casa, ¿tienen otra?",
    "ya no necesito la cita",
    "quiero cancelar mi cita",
    "no puedo ir el jueves",
    "no quiero esperar tanto",
    "no estoy seguro todavía",
    "la baja médica ya me la dieron",
    "necesito una baja médica para el trabajo",
    "me dieron de baja en el seguro",
    "no sé si me van a dar de baja del programa",
    "¿hasta qué hora puedo escribirles?",
    "no sé cómo escribirles",
    "voy a dejar de fumar, ¿me ayudan?",
    "deja de llover y paso por el documento",
    "para el lunes está bien",
    "¿pueden parar el cobro de este mes?",
    "stop motion es mi hobby, ¿ofrecen cursos?",
    "mi hijo no quiere recibir inyecciones",
    "no quiero recibir la vacuna hoy",
    "no me envíes el recibo, ya lo tengo",
    // «dar de baja» sin pronombre: trámites contables y tributarios, no mensajería
    "Hola, quiero dar de baja. Mi RUC es 20123456789",
    "quiero dar de baja",
    "¿Cómo hago para dar de baja?",
    "necesito dar de baja",
    "quiero dar de baja unas facturas",
    "quiero dar de baja mi RUC",
    "¿cómo doy de baja el RUC en SUNAT?",
    "necesito dar de baja a un trabajador",
    "hay que dar de baja al trabajador en T-Registro",
    "dar de baja un comprobante emitido por error",
    "¿cómo se da de baja una boleta?",
    "baja de oficio del RUC",
    "SUNAT me dio de baja de oficio",
    "la SUNAT dio de baja mi comprobante",
    "quiero dar de baja el régimen especial",
    "quiero dar de baja el negocio en SUNAT",
    "me pueden dar de baja el RUC?",
    "dar de baja el RUC de mi empresa",
    "¿cuál es el trámite para dar de baja un trabajador en PLAME?",
    "necesito dar de baja una factura emitida por error",
    "",
    "   ",
    "😀",
  ];
  it.each(negativos)("%j", (t) => {
    expect(asksOptOut(t)).toBe(false);
  });
  it("hay al menos 60 negativos", () => {
    expect(negativos.length).toBeGreaterThanOrEqual(60);
  });
  it("entrada de más de 2000 caracteres: false sin lanzar", () => {
    expect(asksOptOut("no me escriban más " + "a".repeat(2000))).toBe(false);
    expect(asksOptOut("x".repeat(2001))).toBe(false);
  });
  it("tolera entradas raras sin lanzar", () => {
    expect(asksOptOut("\u0000​")).toBe(false);
    expect(asksOptOut(undefined as unknown as string)).toBe(false);
  });
});

describe("asksDataDeletion — positivos", () => {
  const positivos = [
    "borren mis datos",
    "borra mis datos",
    "borre mis datos",
    "borrar mis datos",
    "Borren mis datos por favor",
    "borren todos mis datos",
    "borren mis datos personales",
    "borren mis datos xfa",
    "por favor borren mis datos",
    "quiero que borren mis datos",
    "quiero borrar mis datos",
    "necesito que borren mis datos",
    "¿pueden borrar mis datos?",
    "pueden borrar mis datos de su sistema",
    "favor de borrar mis datos",
    "elimina mis datos",
    "eliminen mis datos",
    "eliminen mi número",
    "eliminen mi numero de su sistema",
    "elimine mi teléfono",
    "eliminen mi información",
    "quiero que eliminen mi información",
    "quiero que se elimine mi información",
    "que se borren mis datos",
    "borren mi número",
    "borren mi historial",
    "elimine mi expediente",
    "borren mi ficha",
    "eliminen mi contacto",
    "borren mi cuenta",
    "suprimir mis datos",
    "supriman mis datos",
    "borren todo lo que tengan de mí",
    "borren todo lo que tengan sobre mi",
    "eliminen toda mi información",
    "borren todo mi historial",
    "quiero que mis datos sean eliminados",
    "mis datos sean borrados",
    "solicito la eliminación de mis datos",
    "solicito la supresión de mis datos",
    "solicito la cancelación de mis datos",
    "pido el borrado de mis datos",
    "quiero la baja de mis datos",
    "denme de baja y borren mis datos",
    "dame de baja y elimina mi número",
    "me dan de baja y borran mis datos",
    "derecho al olvido",
    "ejerzo mi derecho al olvido",
    "quiero ejercer mi derecho de supresión",
    "derecho de cancelación",
    "derecho a la cancelación de mis datos",
    "derechos ARCO",
    "quiero ejercer mis derechos ARCO",
    "ejercer mis derechos de privacidad",
    "derecho de oposición",
    "ejerzo mi derecho de acceso a mis datos",
    "no quiero que guarden mis datos",
    "no quiero que conserven mi número",
    "no quiero que tengan mis datos",
    "no quiero que sigan teniendo mi información",
    "no quiero que usen mis datos",
    "no autorizo el uso de mis datos",
    "retiro mi consentimiento",
    "revoco mi autorización",
    "sáquenme de su base de datos",
    "saquenme de sus bases de datos",
    "sácame de su base de datos",
    "quítenme de su sistema",
    "bórrenme de sus registros",
    "eliminenme de su base de datos",
    "saquen mi número de su base de datos",
    "no quiero estar en su base de datos",
    "quiero que me olviden",
    "olvídenme",
    "no, borren mis datos",
    "no sé cómo, pero borren mis datos",
    "ya no los quiero, borren mis datos",
    "no se si es posible pero borren mis datos",
    "borre mis datos del formulario",
    "BORREN MIS DATOS!!!",
    "elimine mis datos del formulario",
    "quite mi número de su base de datos",
    "borre mis datos, los puse mal",
    "borrenme de su base de datos y no me escriban más",
    "hola, quiero que eliminen mi informacion de su sistema",
  ];
  it.each(positivos)("%j", (t) => {
    expect(asksDataDeletion(t)).toBe(true);
  });
  it("hay al menos 60 positivos", () => {
    expect(positivos.length).toBeGreaterThanOrEqual(60);
  });
});

describe("asksDataDeletion — negativos", () => {
  const negativos = [
    // la negación anula
    "no borren mis datos",
    "no borres mis datos",
    "por favor no eliminen mi número",
    "no quiero que borren mis datos",
    "no elimines mi historial",
    "no me borren de la agenda",
    "que no me olviden por favor",
    "no me olviden, quedo atento",
    // datos que el cliente entrega o consulta
    "mis datos son: Juan Pérez, 55 1234 5678",
    "estos son mis datos para la factura",
    "les paso mis datos fiscales",
    "aquí van mis datos",
    "mi número es 55 1234 5678",
    "mi teléfono es 33 1234 5678",
    "este es mi nuevo número",
    "mi correo es juan@ejemplo.com",
    "¿necesitan mis datos para agendar?",
    "¿qué hacen con mis datos?",
    "¿cómo protegen mis datos?",
    "¿dónde guardan mi información?",
    "¿tienen aviso de privacidad?",
    "quiero actualizar mis datos",
    "actualicen mi número por favor",
    "cambié de número",
    "mis datos están correctos",
    "¿pueden revisar mis datos?",
    "quiero ver mi historial de pagos",
    "necesito mi expediente para el seguro",
    "¿me pueden enviar mi expediente?",
    "mándenme mi historial por favor",
    // borrar o eliminar otra cosa
    // pretérito en primera persona con tilde: un hecho, no una petición
    "borré mis datos del formulario",
    "BORRÉ MIS DATOS DEL FORMULARIO",
    "eliminé mis datos del formulario sin querer",
    "quité mi número del formulario",
    "saqué mi número de su base de datos",
    "suprimí mis datos de la ficha",
    "ya borré mis datos de la hoja",
    "borré el mensaje sin querer",
    "borré la foto, ¿se las vuelvo a mandar?",
    "borra el mensaje anterior",
    "borren el mensaje de ayer",
    "elimine el duplicado del recibo",
    "eliminen el número anterior, es el de mi esposa",
    "elimina mi cita del viernes",
    "borren mi cita",
    "quiero cancelar mi cita",
    "cancelen mi consulta de mañana",
    "quiero eliminar el pago duplicado",
    "borren el segundo cargo",
    "¿pueden borrar la cita del jueves?",
    "elimine la factura anterior",
    "quiero borrar el archivo que les mandé",
    "retiren mi solicitud de crédito",
    "retiro mi oferta por el terreno",
    "retiro el dinero mañana",
    "quiten el descuento, me equivoqué",
    "quítame la foto del anuncio",
    "sáquenme una cotización",
    "saquen la copia del contrato",
    "sácame una cita para el lunes",
    "sácame de dudas, por favor",
    // baja o silencio sin pedir borrado
    "no me escriban más",
    "dame de baja",
    "denme de baja de la lista",
    "sáquenme de la lista",
    "quítenme de la lista de difusión",
    "no quiero recibir más mensajes",
    "no me llamen",
    "no quiero que me llamen por teléfono",
    // derechos o cuentas ajenas al caso
    "tengo derecho a una cita de seguimiento",
    "el derecho de piso es aparte",
    "¿tienen cuenta bancaria para el depósito?",
    "mi cuenta es la 0123456789",
    "hola, buenas tardes",
    "gracias",
    "quiero agendar una cita",
    "¿cuánto cuesta la consulta?",
    "olvidé mis documentos en la oficina",
    "me olvidé de la cita, ¿puedo reagendar?",
    "no me olvides en la lista de espera",
    "",
    "   ",
    "😀",
  ];
  it.each(negativos)("%j", (t) => {
    expect(asksDataDeletion(t)).toBe(false);
  });
  it("hay al menos 60 negativos", () => {
    expect(negativos.length).toBeGreaterThanOrEqual(60);
  });
  it("entrada de más de 2000 caracteres: false sin lanzar", () => {
    expect(asksDataDeletion("borren mis datos " + "a".repeat(2000))).toBe(false);
  });
  it("tolera entradas raras sin lanzar", () => {
    expect(asksDataDeletion("\u0000​")).toBe(false);
    expect(asksDataDeletion(undefined as unknown as string)).toBe(false);
  });
});

describe("isCourtesyOnly — positivos", () => {
  const positivos = [
    "gracias",
    "Gracias.",
    "GRACIAS!!",
    "muchas gracias",
    "muchísimas gracias",
    "mil gracias",
    "ok gracias",
    "ok, gracias",
    "ok",
    "OK",
    "okey",
    "okay",
    "listo",
    "listo, gracias",
    "vale",
    "vale gracias",
    "perfecto",
    "perfecto, gracias",
    "genial",
    "excelente, gracias",
    "enterado",
    "recibido, gracias",
    "entendido",
    "de acuerdo",
    "está bien",
    "muy amable, gracias",
    "dale, gracias",
    "ok, listo, gracias",
    "hasta luego",
    "adiós, gracias",
    "saludos",
    "👍",
    "👍👍",
    "🙏",
    "🙏 gracias",
    "gracias 🙏🙏",
    "ok 👍",
    "👌",
    "perfecto gracias 😊",
    "grax",
    "thanks",
  ];
  it.each(positivos)("%j", (t) => {
    expect(isCourtesyOnly(t)).toBe(true);
  });
  it("hay al menos 25 positivos", () => {
    expect(positivos.length).toBeGreaterThanOrEqual(25);
  });
});

describe("isCourtesyOnly — negativos", () => {
  const negativos = [
    "gracias, ¿y el precio?",
    "gracias, ¿cuánto cuesta?",
    "ok, quiero agendar",
    "ok quiero agendar una cita",
    "ok pero cuánto cuesta",
    "gracias por la información",
    "mil gracias por todo",
    "ok gracias muy amable por todo",
    "no gracias",
    "gracias pero no",
    "ok no",
    "listo ya pagué",
    "perfecto, a las 5",
    "ok mañana",
    "ok a las 10",
    "👍 quiero cita",
    "👍?",
    "listo?",
    "ok?",
    "hola",
    "hola, buenas tardes",
    "buenos días",
    "sí",
    "no",
    "baja",
    "no me escriban más",
    "borren mis datos",
    "quiero información",
    "¿tienen citas?",
    "gracias, mi número es 5512345678",
    "ok 5512345678",
    "ok, ¿y la dirección?",
    "no gracias, ya no me interesa",
    "stop",
    "",
    "   ",
    "🙏🙏🙏🙏🙏🙏🙏",
  ];
  it.each(negativos)("%j", (t) => {
    expect(isCourtesyOnly(t)).toBe(false);
  });
  it("hay al menos 25 negativos", () => {
    expect(negativos.length).toBeGreaterThanOrEqual(25);
  });
  it("entrada de más de 2000 caracteres: false sin lanzar", () => {
    expect(isCourtesyOnly("gracias ".repeat(300))).toBe(false);
  });
});

describe("asksOptOut — posesivo antes del objeto (020, medición)", () => {
  it.each(["ya no quiero recibir sus ofertas", "No quiero recibir tus mensajes", "no deseo recibir más de sus promociones"])("%s → true", (t) => {
    expect(asksOptOut(t)).toBe(true);
  });
  it.each(["no quiero recibir sus facturas por correo", "ya no quiero recibir sus visitas"])("%s → false", (t) => {
    expect(asksOptOut(t)).toBe(false);
  });
});
