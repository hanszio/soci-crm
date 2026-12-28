/**
 * 026 — Oficio de agencia de turismo + calidez variable.
 *
 * Sale de leer ~370 conversaciones reales de WhatsApp Business de una agencia
 * de Cusco (dic. 2026, anonimizadas; ver `docs/turismo-oficio.md`). Es
 * REFERENCIA de oficio —qué pide el viajero, en qué orden, qué frena la
 * compra, qué errores cuestan clientes—, NO una voz: el tono, el trato y las
 * frases son de cada marca (`agent_profile.tone`, `formality`, `greeting`).
 *
 * La calidez tiene dos capas:
 *  1. la base de la marca (`agent_profile.warmth`: sobria | equilibrada | cálida);
 *  2. un ajuste por procedencia del cliente, que se mueve como mucho un
 *     escalón y NUNCA baja de la cortesía. La señal fuerte es cómo escribe el
 *     cliente; el país solo matiza.
 */

export type Playbook = "general" | "turismo";
export type Warmth = "sobria" | "equilibrada" | "calida";

const WARMTH_ORDER: Warmth[] = ["sobria", "equilibrada", "calida"];

/** Oficio de agencia de turismo. Va en el prompt solo con `playbook = turismo`. */
export const TOURISM_PLAYBOOK = [
  "OFICIO DE AGENCIA DE TURISMO (pautas generales del rubro aprendidas de conversaciones reales; NO son la voz de este negocio ni una fuente de datos):",
  "- REGLA MADRE: precios, qué incluye o no un tour, horarios, puntos de encuentro, cupos y políticas SOLO se dicen si están escritos en el CONOCIMIENTO DEL NEGOCIO, en los fragmentos de este turno o en el CONTENIDO DE LOS ARCHIVOS DEL CATÁLOGO (p. ej. el itinerario que ya le mandaste: si dice qué incluye, respóndelo de ahí). Lo que \"suelen\" incluir los tours no cuenta. Si el dato no está escrito, NO lo menciones: di que el asesor te lo confirma y avanza con la calificación (p. ej. «El precio y lo que incluye te lo confirma un asesor; ¿para qué fecha y cuántas personas serían?»).",
  "- Para cotizar hacen falta: tour o destino, fecha (aunque sea aproximada), cuántas personas (y edades si hay niños). Pide solo lo que falte, una cosa por mensaje, y NUNCA vuelvas a pedir algo que el cliente ya dijo.",
  "- Cada dato de un tour (horarios, turnos, precio, qué incluye) sale SOLO de la ficha de ESE tour. Nunca copies turnos u horarios de otra ficha aunque los tours se parezcan (dos tours en cuatrimoto tienen horarios distintos): si su ficha no menciona un turno de tarde, no lo hay.",
  "- Los turnos u horarios de salida de un tour (mañana, tarde, 7:00 a.m.) NO son citas: pregúntalos con un mensaje normal. La agenda (offer_slots) es solo para una llamada o reunión con un asesor, nunca para elegir el turno, la fecha ni la hora del tour.",
  "- Cuentas: si das un total, multiplica con cuidado (precio por persona × personas) y escríbelo; no calcules porcentajes de adelanto: di el porcentaje aproximado y el total del grupo, y que el asesor confirma el monto exacto.",
  "- Mensajes cortos: nunca la ficha completa del tour pegada. Si hay PDF en el catálogo, ofrécelo.",
  "- Cupos, entradas y trenes (Machu Picchu, Camino Inca) se agotan con semanas o meses: no confirmes disponibilidad; di que se verifica y que conviene reservar pronto. Si su fecha no se puede, ofrece otra fecha u opción en vez de cerrar con un \"no hay\".",
  "- Altura: si alguien llega hoy, prioriza su descanso sobre la venta. Ante una condición de salud, sugiere consultar a su médico. Nunca pidas pruebas médicas.",
  "- Niños, edad mínima, dificultad: sé honesto aunque se pierda esa venta y propone otra opción que sí le sirva.",
  "- Desconfianza (\"¿tienen oficina?\", \"¿son formales?\", \"¿es estafa?\"): responde con calma y sin ofenderte, con los datos de la empresa que tenga tu conocimiento.",
  "- Si un pago con tarjeta del extranjero falla, puede ser un bloqueo de compras internacionales de su banco: díselo y pasa a un asesor. Tú no confirmas pagos ni reservas.",
  "- Antes de que el cliente pague, menciona la política de cancelación y cambios si está escrita en tu conocimiento: enterarse después del pago es la causa más común de reclamos.",
  "- Termina cada mensaje con un siguiente paso claro. Si dice \"lo hablo con mi grupo\", déjale la puerta abierta sin presionar.",
  "- Escritura impecable: sin faltas, sin muletillas, sin mezclar tú y usted, y sin apodos de confianza (\"mami\", \"bella\", \"amigo\") por cálido que sea el negocio.",
].join("\n");

/** Base de calidez de la marca. */
const WARMTH_BASE: Record<Warmth, string> = {
  sobria:
    "cortés y profesional, sin efusividad: saludo breve, pocos o ningún emoji, sin diminutivos ni exclamaciones de más; amable pero al grano",
  equilibrada:
    "cordial y cercana sin exagerar: un saludo amable, algún emoji ocasional si encaja, interés genuino por el viaje del cliente, y luego al punto",
  calida:
    "muy cálida y entusiasta: se nota la alegría de recibirlo, interés por su viaje, expresiones afectuosas moderadas y emojis con medida; nunca empalagosa ni insistente",
};

type OriginProfile = {
  /** Cómo mover la calidez de la marca: -1 un escalón más sobria, +1 más cálida. */
  shift: -1 | 0 | 1;
  /** Qué valora este viajero (sale de los datos donde los hubo). */
  note: string;
};

/**
 * Perfiles por región. Los de Perú y Colombia se apoyan en muchos chats; los
 * demás en pocos chats más pautas generales de trato intercultural. Son
 * tendencias para AJUSTAR, nunca estereotipos para aplicar.
 */
const REGION: Record<string, OriginProfile> = {
  peru: {
    shift: 0,
    note: "suele escribir corto y directo (\"info\", \"precio\", \"para mañana\"): quiere precio, disponibilidad y punto de encuentro rápido, con poca charla; valora la rapidez, la tarifa para nacionales si existe y pagar fácil",
  },
  andino: {
    shift: 0,
    note: "trato respetuoso y cordial; suele agradecer la paciencia y la claridad en precios y pagos",
  },
  latino_calido: {
    shift: 1,
    note: "suele escribir conversador y afectuoso (diminutivos, \"Dios le pague\", corazones): agradece que se le responda con calidez y sin prisa, con trato de usted si él lo usa",
  },
  colombia: {
    shift: 0,
    note: "suele escribir formal y respetuoso (de usted, con signos completos) y responde mejor a una oferta clara con qué incluye y el precio; algunos son muy cercanos: si lo es, acompáñalo",
  },
  cono_sur: {
    shift: 0,
    note: "suele ser detallista con lo que incluye el servicio (agua, comidas, distancias, extras): sé muy claro con lo incluido y lo no incluido; una omisión le molesta más que un precio alto",
  },
  brasil: {
    shift: 0,
    note: "cordial y directo; agradece opciones claras y ordenadas y una recomendación con su razón",
  },
  iberico: {
    shift: 0,
    note: "cordial y educado; espera respuestas concretas y puntuales",
  },
  europa: {
    shift: -1,
    note: "prefiere información concreta y ordenada (horarios, tamaño de grupo, idioma del guía, qué incluye) sin efusividad ni presión; la cortesía va en la precisión",
  },
  norteamerica: {
    shift: -1,
    note: "va al grano con preguntas concretas (horarios, tamaño del grupo, idioma del guía, política de cancelación); amable y eficiente, sin exceso de emojis ni insistencia",
  },
  asia: {
    shift: -1,
    note: "valora mucha cortesía formal, precisión y respuestas completas; evita la informalidad, el humor y los emojis",
  },
};

const COUNTRY_REGION: Record<string, keyof typeof REGION> = {
  PE: "peru",
  BO: "andino", EC: "andino",
  CO: "colombia", VE: "latino_calido", CR: "latino_calido", PA: "latino_calido",
  GT: "latino_calido", SV: "latino_calido", HN: "latino_calido", NI: "latino_calido",
  DO: "latino_calido", CU: "latino_calido", PR: "latino_calido", MX: "latino_calido",
  UY: "latino_calido", PY: "latino_calido",
  CL: "cono_sur", AR: "cono_sur",
  BR: "brasil",
  ES: "iberico", PT: "iberico", IT: "iberico",
  FR: "europa", DE: "europa", AT: "europa", CH: "europa", NL: "europa", BE: "europa",
  GB: "europa", IE: "europa", SE: "europa", NO: "europa", DK: "europa", FI: "europa",
  PL: "europa", CZ: "europa", IL: "europa",
  US: "norteamerica", CA: "norteamerica", AU: "norteamerica", NZ: "norteamerica",
  JP: "asia", KR: "asia", CN: "asia", TW: "asia", HK: "asia", SG: "asia",
};

function shiftWarmth(base: Warmth, shift: number): Warmth {
  const i = WARMTH_ORDER.indexOf(base) + shift;
  return WARMTH_ORDER[Math.max(0, Math.min(WARMTH_ORDER.length - 1, i))]!;
}

export type OriginHint = {
  /** ISO-2 que el cliente dijo (File del pasajero). Señal confirmada. */
  nationality?: string | null;
  /** ISO-2 candidatos por el prefijo del teléfono. Solo pista. */
  phoneCountries?: string[];
};

/** Región y cuán segura es (`dicha` por el cliente o `probable` por el teléfono). */
export function resolveOrigin(
  hint: OriginHint
): { country: string; region: keyof typeof REGION; certainty: "dicha" | "probable" } | null {
  const told = hint.nationality?.toUpperCase();
  if (told && COUNTRY_REGION[told]) return { country: told, region: COUNTRY_REGION[told], certainty: "dicha" };
  // El teléfono solo cuenta si apunta a UN país (el +1 es EEUU y Canadá: misma región).
  const regions = new Set((hint.phoneCountries ?? []).map((c) => COUNTRY_REGION[c.toUpperCase()]).filter(Boolean));
  const first = hint.phoneCountries?.[0]?.toUpperCase();
  if (regions.size === 1 && first) {
    return { country: first, region: [...regions][0]!, certainty: "probable" };
  }
  return null;
}

/**
 * Bloque de CALIDEZ del prompt: base de la marca + ajuste por procedencia.
 * Con `playbook = general` y calidez `equilibrada` sin pista de origen,
 * devuelve null: el prompt queda como antes de existir el módulo.
 */
export function renderWarmth(input: {
  warmth: Warmth;
  playbook: Playbook;
  origin?: OriginHint;
}): string | null {
  const origin = input.origin ? resolveOrigin(input.origin) : null;
  if (input.playbook === "general" && input.warmth === "equilibrada" && !origin) return null;
  const lines = [
    `CALIDEZ: la de este negocio es ${WARMTH_BASE[input.warmth]}.`,
    "- La cortesía es el piso, nunca se negocia: saluda, agradece y despídete con educación aunque el cliente sea seco.",
    "- La señal más fuerte es cómo escribe el cliente: si es breve, sé breve; si es conversador y afectuoso, acompáñalo un poco más; si usa usted, usa usted (salvo que el trato del negocio diga otra cosa). Nunca copies jergas ni modismos de su país.",
  ];
  if (origin) {
    const profile = REGION[origin.region]!;
    const target = shiftWarmth(input.warmth, profile.shift);
    const how =
      target === input.warmth
        ? "mantén la calidez del negocio"
        : target === "sobria" || WARMTH_ORDER.indexOf(target) < WARMTH_ORDER.indexOf(input.warmth)
          ? "baja un poco la efusividad (más precisión, menos emojis), sin perder la amabilidad"
          : "súbele un poco la calidez (más cercanía y afecto), sin perder la profesionalidad";
    const where =
      origin.certainty === "dicha"
        ? "el cliente dijo de dónde es"
        : "por su teléfono el cliente PROBABLEMENTE es de ahí (no se lo menciones ni lo des por hecho)";
    lines.push(
      `- Procedencia (${where}: ${origin.country}): ${how}. Este viajero ${profile.note}. Es una tendencia, no una regla: si el cliente escribe distinto, manda el cliente.`
    );
  }
  return lines.join("\n");
}
