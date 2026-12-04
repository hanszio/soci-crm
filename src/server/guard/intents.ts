/**
 * 020 — Detectores de intención del cliente, puros y sin modelo.
 *
 * Origen: la idea y la estructura de las expresiones (cola admitida, fin de
 * frase, anulación por «no») vienen de `lib/guion.ts` de
 * `cuentas-Ailink/crm-whatsapp-ia` (MIT). Las expresiones y los casos se
 * reescribieron para español de Latinoamérica (tú, usted, ustedes), con texto
 * sin acentos, sin signos de apertura y con abreviaturas («xfa», «q»).
 *
 * Reglas comunes:
 *  - Todo corre sobre texto normalizado (minúsculas, sin acentos, ñ conservada).
 *    `\b` no ve las vocales acentuadas ni la ñ como letras, por eso el fin de
 *    palabra se hace con lookaheads propios sobre `\p{L}`.
 *  - Las expresiones se construyen una vez, a nivel de módulo.
 *  - Entrada vacía o de más de 2 000 caracteres: `false`, sin lanzar.
 */
import { normalizeForIntent } from "./normalize";

const MAX_LEN = 2000;

/** Normaliza y expande abreviaturas de chat; `null` si la entrada no es evaluable. */
function prepare(text: string): string | null {
  if (typeof text !== "string" || text.length === 0 || text.length > MAX_LEN) return null;
  const n = normalizeForIntent(text);
  if (n === "") return null;
  return n
    .replace(/\bq\b/gu, "que")
    .replace(/\b(?:x favor|x fa|xfavor|xfa|porfa|porfis|porfavor|por fa|pf|plis|pls|plz|please)\b/gu, "por favor")
    .replace(/\bx\b/gu, "por")
    .replace(/\b(?:msjs?|msgs?)\b/gu, "mensajes");
}

// ---------------------------------------------------------------------------
// Baja (asksOptOut)
// ---------------------------------------------------------------------------

/** Lo que puede colgar de un verbo de baja sin cambiar su sentido. */
const COLA = String.raw`(?:\s+(?:ya|nunca mas|nunca|jamas|mas|nada|definitivamente|por favor|favor|gracias|mil gracias|muchas gracias|de nuevo|otra vez|por aqui|por aca|por whatsapp|por este (?:numero|chat|medio|whatsapp)|a este (?:numero|chat)|mensajes?|whatsapps?|wasaps?|publicidad|propaganda|promociones|ofertas|spam))*`;

/** Palabras que, tras una coma, reabren la frase y la dejan de ser una baja. */
const REABRE = String.raw`(?:mejor|pero|solo|sino|excepto|salvo|hasta|cuando|aunque|a menos|llam|mand|envi)`;

/**
 * Fin de frase: final del texto, un signo de cierre/emoji, o una coma que no
 * reabre la frase. Una letra o un número NO cierran (por eso «por la mañana»
 * no es baja).
 */
const FIN = String.raw`(?=\s*(?:$|[^\p{L}\p{N}\s,;:\-–—…]|[,;:\-–—…]+(?!\s*${REABRE}\b)))`;

/** Coordinación admitida: «denme de baja y borren mis datos». */
const Y_BORRAR = String.raw`\s+y\s+(?:que\s+)?(?:borr|elimin|suprim|saqu|sac|quit|dej|no\s+(?:me|nos)\b)\w*`;

const CIERRE = String.raw`${COLA}(?:${FIN}|${Y_BORRAR})`;

/** Objeto que vuelve al verbo «mandar/enviar» una baja: sin él es otra cosa. */
const OBJ_ENVIO = String.raw`(?:mas|nada|mensajes?|whatsapps?|wasaps?|publicidad|propaganda|promociones|ofertas|informacion|spam)`;

/** «no» dentro de las 3 palabras previas, sin puntuación de por medio. */
const TRAS_NO = String.raw`(?<!\bno\s+(?:[^\s,;.:!?¿¡]+\s+){0,2})`;

const LISTA = String.raw`(?:la|esa|esta|su|sus|tu|tus|el|ese|este)\s+(?:listas?|difusion|grupo|chat|envios|contactos|clientes|base de datos|bases de datos|registros|sistema)(?:\s+de\s+(?:difusion|distribucion|contactos|clientes))?`;

const DE_LISTA = String.raw`(?: de (?:la lista|esa lista|esta lista|su lista|sus listas|los mensajes|sus mensajes|whatsapp|este (?:numero|chat|servicio|grupo)|el grupo|difusion|la difusion|aqui|aca|esto))?`;

const OPT_OUT: readonly RegExp[] = [
  // «no me escribas / escriba / escriban», «no me contacten», «no me molesten»
  String.raw`\bno (?:me|nos) (?:escrib(?:as|a|an|ais)|contact(?:es|e|en|eis)|molest(?:es|e|en|eis))${CIERRE}`,
  // «no me manden más», «no me envíen nada»: el objeto es obligatorio
  String.raw`\bno (?:me|nos) (?:mand|envi)(?:es|e|en|eis) ${OBJ_ENVIO}${CIERRE}`,
  // «no me vuelvas a escribir», «no me vuelvan a mandar mensajes»
  String.raw`\bno (?:me|nos) (?:vuelv(?:as|a|an)|volv(?:ais)) a (?:(?:escribir|contactar|molestar)|(?:mandar|enviar) ${OBJ_ENVIO})${CIERRE}`,
  // «no me sigan escribiendo»
  String.raw`\bno (?:me|nos) (?:sigan|sigas|siga|continuen) (?:escribiendo|contactando|molestando|(?:mandando|enviando) ${OBJ_ENVIO})${CIERRE}`,
  // «no quiero que me escriban (más)»
  String.raw`\bno (?:quiero|queremos|deseo|necesito|autorizo|permito) que (?:me|nos) (?:(?:sigan|siga|sigas|vuelvan|vuelvas|vuelva) (?:a )?)?(?:(?:escrib|contact|molest)\w*|(?:mand|envi)\w* ${OBJ_ENVIO})${CIERRE}`,
  // «deja/deje/dejen de escribirme», «dejen de mandarme mensajes», «déjenme en paz»
  String.raw`\bdej(?:a|e|en|ad|ar|ais|eis) de (?:(?:escribir|contactar|molestar)(?:me|nos)|(?:mandar|enviar)(?:me|nos) ${OBJ_ENVIO})${CIERRE}`,
  String.raw`\bdej(?:a|e|en|ad)(?:me|nos) en paz${CIERRE}`,
  // «dame/deme/denme de baja», «darme de baja», «me pueden dar de baja», «que me den de baja».
  // «dar de baja» sin pronombre NO cuenta: es dar de baja un RUC, una factura o un trabajador.
  String.raw`${TRAS_NO}\b(?:(?:dame|deme|denme|dennos|danos|dadme|darme|darnos)|(?:me|nos) (?:(?:pueden|puedes|puede|podrian|podrias|podria|quieren|quiere|vayan a|van a) )?(?:dar|den|des|doy|damos)) de baja${DE_LISTA}${CIERRE}`,
  // Con objeto explícito de mensajería, el pronombre sobra: «dar de baja de la lista».
  String.raw`${TRAS_NO}\b(?:dar|den|des|doy|damos) de baja de (?:la lista|esa lista|esta lista|su lista|sus listas|los mensajes|sus mensajes|whatsapp|este (?:numero|chat|grupo)|el grupo|difusion|la difusion)${CIERRE}`,
  // «sáquenme de la lista», «quítame de su lista de difusión», «bórrenme del grupo»
  String.raw`${TRAS_NO}\b(?:saqu\w*|sac(?:ar|a)|quit\w*|borr\w*|elimin\w*|retir\w*|remuev\w*)(?:me|nos) (?:de|del) ${LISTA}${CIERRE}`,
  String.raw`\b(?:saqu|quit|borr|elimin|retir)\w* mi (?:numero|telefono|contacto|celular|whatsapp) (?:de|del) ${LISTA}${CIERRE}`,
  // «no quiero recibir más mensajes», «ya no me interesa seguir recibiendo publicidad»
  String.raw`\bno (?:quiero|queremos|deseo|necesito|quisiera|me interesa) (?:seguir |continuar )?(?:recibiendo|recibir) (?:(?:mas|ningun|ninguna|sus|tus|mas de sus|mas de tus) )?${OBJ_ENVIO}(?: (?:de|por) (?:ustedes|usted|ellos|esta empresa|este numero|whatsapp|aqui))?${CIERRE}`,
  String.raw`\bno (?:quiero|queremos|deseo) (?:mas|ningun|ninguna) (?:mensajes?|whatsapps?|wasaps?|publicidad|propaganda|promociones|ofertas|spam|informacion)${CIERRE}`,
  String.raw`\bno quiero saber nada (?:mas )?de (?:ustedes|usted|ellos|esta empresa)${CIERRE}`,
  // «no más mensajes», «basta de publicidad»
  String.raw`\bno mas (?:mensajes?|whatsapps?|wasaps?|publicidad|propaganda|promociones|ofertas|spam)${CIERRE}`,
  String.raw`\bbasta de (?:mensajes?|whatsapps?|wasaps?|publicidad|propaganda|promociones|ofertas|spam)${CIERRE}`,
  // Palabra suelta (el mensaje entero): «baja», «stop», «basta ya», «parar»
  String.raw`^[^\p{L}\p{N}]*(?:ya )?(?:baja|stop|basta|parar|pare|paren|detener|unsubscribe)(?: ya)?${COLA}[^\p{L}\p{N}]*$`,
  // Formas de vosotros, solo las que no añaden falsos positivos
  String.raw`\bno (?:me|nos) (?:escribais|contacteis|moleisteis)${CIERRE}`,
  String.raw`\bdejad de (?:escribir|contactar|molestar)(?:me|nos)${CIERRE}`,
].map((p) => new RegExp(p, "u"));

/**
 * 021 — Bajas en inglés y portugués. Pocas y estrictas: verbo de envío o de
 * contacto en negativo, o «unsubscribe / remove me / me tire da lista». Corren
 * sobre el mismo texto normalizado (sin acentos).
 */
const OPT_OUT_I18N: readonly RegExp[] = [
  String.raw`\b(?:stop|quit) (?:messaging|texting|writing|contacting|sending)\b`,
  String.raw`\b(?:do not|don't|dont|do nt) (?:message|text|write|contact|send) (?:me|us)\b`,
  String.raw`\bno more (?:messages|texts|ads|promotions|spam)\b`,
  String.raw`\bunsubscribe(?: me)?\b`,
  String.raw`\b(?:remove|take) me (?:from|off) (?:your|the|this) (?:list|mailing list|contacts|database|group)\b`,
  String.raw`\b(?:leave me alone)\b`,
  String.raw`\bnao (?:me|nos) (?:escrev|mand|envi|contat|incomod)\w*(?: mais)?\b`,
  String.raw`\bpar(?:e|em|a) de (?:me |nos )?(?:escrever|mandar|enviar|contatar|incomodar)\w*`,
  String.raw`\bnao quero (?:mais )?(?:receber|mensagens|propaganda|publicidade)\b`,
  String.raw`\bme (?:tir|remov)\w* da (?:lista|sua lista|base)\b`,
  String.raw`\b(?:cancelar|cancele) (?:a |minha )?(?:inscricao|assinatura)\b`,
].map((p) => new RegExp(p, "u"));

/** El cliente pide que no le escriban más. */
export function asksOptOut(text: string): boolean {
  const n = prepare(text);
  if (n === null) return false;
  return OPT_OUT.some((re) => re.test(n)) || OPT_OUT_I18N.some((re) => re.test(n));
}

// ---------------------------------------------------------------------------
// Borrado de datos (asksDataDeletion)
// ---------------------------------------------------------------------------

/**
 * Un «no» en las 3 palabras previas, sin puntuación de por medio, anula:
 * «no borren mis datos» → no; «no, borren mis datos» → sí.
 */
const SIN_NO = String.raw`(?<!\bno\s+(?:[^\s,;.:!?¿¡]+\s+){0,3})`;

const OBJ_DATOS = String.raw`(?:(?:todos\s+)?mis\s+datos(?:\s+personales)?|mis\s+registros|mi\s+(?:numero|telefono|celular|movil|whatsapp|informacion|info|ficha|contacto|historial|expediente|registro|cuenta)(?:\s+personal)?|toda\s+mi\s+(?:informacion|info)|todo\s+mi\s+(?:historial|expediente|registro)|todo\s+lo\s+que\s+(?:tengan|tienen|tengas|tienes|guarden|guardan|guardas|sepan|saben)\s+(?:de|sobre)\s+mi)`;

const RELLENO = String.raw`(?:(?:por favor|favor|ya|todos|todas|todo|de inmediato|inmediatamente|urgente|completamente|definitivamente|permanentemente)\s+)*`;

const LUGAR = String.raw`(?:(?:su|sus|tu|tus|la|las|el|esa|esas|esta|todas?\s+(?:su|sus|las|la))\s+)?(?:bases?\s+de\s+datos|registros?|sistemas?|archivos?|ficheros?|padron|directorio|crm|bd)`;

const VERBO_QUITAR = String.raw`(?:saqu|sac|quit|borr|elimin|retir|remuev|suprim)`;

const BORRAR_DATOS: readonly RegExp[] = [
  // «borren mis datos», «eliminen mi número», «quiero que borren todo lo que tengan de mí»
  String.raw`${SIN_NO}\b(?:borr|elimin|suprim|destru|retir|remuev)\w*\s+${RELLENO}${OBJ_DATOS}(?![\p{L}\p{N}])`,
  // «mis datos sean eliminados»
  String.raw`\b(?:mis\s+datos|mi\s+informacion|mi\s+numero)\s+(?:sea[n]?|se)\s+(?:borrad|eliminad|suprimid)\w*`,
  // «solicito la eliminación / supresión / cancelación / baja de mis datos»
  String.raw`\b(?:eliminacion|borrado|supresion|cancelacion|baja)\s+de\s+${OBJ_DATOS}(?![\p{L}\p{N}])`,
  String.raw`\bde\s+baja\s+${OBJ_DATOS}(?![\p{L}\p{N}])`,
  // «sáquenme de su base de datos», «bórrenme de sus registros»
  String.raw`${SIN_NO}\b${VERBO_QUITAR}\w*(?:me|nos)\s+(?:de|del)\s+${LUGAR}(?![\p{L}\p{N}])`,
  String.raw`${SIN_NO}\b${VERBO_QUITAR}\w*\s+mi\s+\p{L}+\s+(?:de|del)\s+${LUGAR}(?![\p{L}\p{N}])`,
  String.raw`\bno (?:quiero|queremos|deseo) (?:estar|aparecer|figurar|seguir)\s+(?:en|dentro de)\s+${LUGAR}(?![\p{L}\p{N}])`,
  // «no quiero que guarden mis datos»
  String.raw`\bno (?:quiero|queremos|deseo|autorizo|permito|consiento) que (?:\p{L}+ ){0,2}(?:guard|conserv|teng|almacen|sigan|usen|traten|compartan|vendan)\p{L}*(?: \p{L}+){0,2} (?:mis\s+datos|mi\s+(?:numero|telefono|celular|movil|informacion|info|ficha|contacto))`,
  String.raw`\bno autorizo (?:el )?(?:uso|tratamiento) de (?:mis\s+datos|mi\s+(?:numero|telefono|informacion))`,
  String.raw`\b(?:retiro|revoco|retirar|revocar|cancelo|cancelar)\s+(?:mi|el)\s+(?:consentimiento|autorizacion)`,
  // «que me olviden», «olvídenme»
  String.raw`${SIN_NO}\bme\s+olviden(?![\p{L}\p{N}])`,
  String.raw`\bolvid(?:en|e|a)(?:me|nos)(?![\p{L}\p{N}])`,
  // Derechos de privacidad (ARCO, olvido, supresión…)
  String.raw`\bderechos?\s+(?:de\s+|a\s+|al\s+|del\s+)?(?:la\s+)?(?:ser\s+olvidad[oa]|olvido|supresion|cancelacion|borrado|eliminacion|oposicion|rectificacion|acceso|portabilidad)(?![\p{L}\p{N}])`,
  String.raw`\bderechos?\s+arco(?![\p{L}\p{N}])`,
  String.raw`\bejerc\p{L}*\s+(?:mis\s+|mi\s+)?derechos?\s+(?:arco|de\s+(?:proteccion|privacidad)|sobre\s+mis\s+datos)`,
].map((p) => new RegExp(p, "u"));

const PRETERITO = /\b(?:borré|eliminé|quité|saqué|suprimí|retiré|destruí)(?![\p{L}])/gu;

/** El cliente pide que borren sus datos o ejerce su derecho de supresión. */
export function asksDataDeletion(text: string): boolean {
  if (typeof text !== "string" || text.length > MAX_LEN) return false;
  // Pretérito en primera persona con tilde («borré mis datos»): cuenta un hecho, no una petición.
  // Sin tilde («borre») es el imperativo de usted y sí cuenta. La tilde se pierde al normalizar.
  const n = prepare(text.toLowerCase().normalize("NFC").replace(PRETERITO, "pasado"));
  if (n === null) return false;
  return BORRAR_DATOS.some((re) => re.test(n));
}

// ---------------------------------------------------------------------------
// Cortesía (isCourtesyOnly)
// ---------------------------------------------------------------------------

const MAX_PALABRAS_CORTESIA = 4;
const MAX_EMOJIS_CORTESIA = 6;

/** Solo acuses, agradecimientos y despedidas. Los saludos («hola») NO: reabren la charla. */
const CORTESIA = new Set(
  (
    "gracias grax gracia mil muchas muchisimas muchisima agradezco agradecido agradecida amable " +
    "ok okay okey oki okis vale listo perfecto perfecta genial excelente enterado enterada entendido entendida " +
    "recibido claro bien bueno muy de acuerdo esta dale sale super " +
    "adios chao bye hasta luego igualmente saludos bendiciones tks thanks thx ty"
  ).split(" ")
);

const EMOJI = /[\p{Extended_Pictographic}\p{Emoji_Modifier}]/gu;

/** Solo cortesía: «gracias», «ok», «listo», «vale», «👍», y combinaciones cortas. No levanta una baja. */
export function isCourtesyOnly(text: string): boolean {
  const n = prepare(text);
  if (n === null) return false;
  if (n.includes("?") || n.includes("¿")) return false;
  const emojis = n.match(EMOJI)?.length ?? 0;
  const rest = n.replace(EMOJI, " ");
  const words = rest.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  if (words.length > MAX_PALABRAS_CORTESIA || emojis > MAX_EMOJIS_CORTESIA) return false;
  if (words.length === 0) return emojis > 0;
  return words.every((w) => CORTESIA.has(w));
}
