import { computeAvailability } from "@/server/agenda/availability";
import { getSettings } from "@/server/agenda/settings";
import { brandOfConversation } from "@/server/brands";
import { spreadByDay } from "@/server/agenda/spread";
import { replaceOffers } from "@/server/agenda/offers";
import { BookingError, createSessionBooking } from "@/server/agenda/service";
import { defaultSay, type Say } from "@/server/replies/bank";
import { labelInTz, slotAtWord, zoneNote, type SlotLang } from "@/lib/time/slots";

/**
 * 015 — Lo que el agente incluido puede hacer con la agenda.
 *
 * Vive aquí y no en el pipeline para que el pipeline no aprenda de agendas: el
 * turno pide "ofrece" o "reserva" y recibe el texto que hay que mandar.
 *
 * Regla que atraviesa las dos operaciones: el modelo NO redacta horarios. Pide
 * ofrecer, y el motor pega las etiquetas reales. Si el modelo inventa un
 * instante al reservar, el motor lo rechaza y se re-ofrece — nunca se agenda
 * algo que el cliente no eligió.
 */

/** Cuántos huecos se le enseñan al cliente en un mensaje. */
const SHOWN = 3;
/** Cuántos se guardan como reservables: el catálogo es más ancho que el menú. */
const OFFERED = 12;

export type AgendaTurn = {
  /** Lo que hay que enviarle al cliente. */
  text: string;
  /** false ⇒ el motor no pudo; el turno sigue, sin agendar. */
  ok: boolean;
};

export async function offerSlots(input: {
  organizationId: string;
  conversationId: string;
  intro?: string;
  /** Las frases salen del banco del negocio (trato y variantes). */
  say?: Say;
  /** 021: idioma del cliente; las fechas salen en su idioma. */
  lang?: SlotLang;
}): Promise<AgendaTurn> {
  const say = input.say ?? defaultSay();
  const { brandId } = await brandOfConversation(input.conversationId);
  const settings = await getSettings(input.organizationId, brandId);
  const now = new Date();
  const all = await computeAvailability(input.organizationId, {
    brandId,
    settings,
    now,
  });
  const spread = spreadByDay(all, {
    timezone: settings.timezone,
    limit: OFFERED,
    perDay: 3,
    now,
    lang: input.lang,
  });

  if (spread.length === 0) {
    // Agenda llena no es un error: es una respuesta que el cliente entiende.
    return {
      ok: false,
      text: say("sin_horarios"),
    };
  }

  // Se REGISTRA todo el catálogo, no solo lo que se enseña: si el cliente pide
  // otro día, el agente tiene alternativas legítimas que aceptar.
  await replaceOffers(
    input.organizationId,
    input.conversationId,
    spread.map((s) => ({ startUtc: s.startUtc, label: s.label }))
  );

  const shown = spread.slice(0, SHOWN);
  const at = slotAtWord(input.lang);
  const lista = shown.map((s) => `• ${s.dayLabel} ${at} ${s.time}`).join("\n");
  const intro = input.intro?.trim() || say("ofrecer_horarios");
  // La hora es la del negocio: quien escribe desde otro país tiene que saberlo.
  return { ok: true, text: `${intro}\n${lista}\n${zoneNote(settings.timezone, input.lang)}` };
}

export async function bookSlot(input: {
  organizationId: string;
  conversationId: string;
  startUtc: string;
  confirmation?: string;
  /** Lo que eligió el cliente; el motor decide si está permitida. */
  modality?: string | null;
  say?: Say;
  lang?: SlotLang;
}): Promise<AgendaTurn> {
  const say = input.say ?? defaultSay();
  // Las etiquetas del motor están en español; para otro idioma se rehacen.
  const relabel = async (startUtc: string, fallback: string) => {
    if (!input.lang || input.lang === "es") return fallback;
    const { brandId } = await brandOfConversation(input.conversationId);
    const settings = await getSettings(input.organizationId, brandId);
    return `${labelInTz(startUtc, settings.timezone, input.lang)} ${zoneNote(settings.timezone, input.lang)}`;
  };
  try {
    const result = await createSessionBooking({
      organizationId: input.organizationId,
      conversationId: input.conversationId,
      startUtc: input.startUtc,
      source: "ai",
      requireOffer: true,
      modality: input.modality,
    });

    const base =
      input.confirmation?.trim() || say("cita_confirmada", {
        horario: await relabel(input.startUtc, result.label),
      });
    if (result.modality === "presencial") {
      return {
        ok: true,
        text: result.address
          ? `${base}\n${say("cita_presencial", { direccion: result.address })}`
          : base,
      };
    }
    if (result.modality === "llamada") {
      return { ok: true, text: `${base}\n${say("cita_llamada")}` };
    }
    if (result.meetingLink) {
      return { ok: true, text: `${base}\nEnlace: ${result.meetingLink}` };
    }
    if (result.linkPending) {
      // La cita existe; el enlace no. No se promete lo que no se tiene.
      return {
        ok: true,
        text: `${base}\n${say("cita_enlace_pendiente")}`,
      };
    }
    return { ok: true, text: base };
  } catch (err) {
    if (!(err instanceof BookingError)) throw err;

    // Se ocupó o el modelo inventó la hora: en ambos casos se re-ofrece con
    // datos reales en vez de discutir con el cliente.
    if (err.slots.length > 0) {
      const lista = (
        await Promise.all(
          err.slots.slice(0, SHOWN).map((s) => relabel(s.startUtc, s.label))
        )
      )
        .map((l) => `• ${l}`)
        .join("\n");
      const disculpa =
        err.code === "slot_taken" ? say("horario_ocupado") : say("reofrecer_horarios");
      return { ok: false, text: `${disculpa}\n${lista}` };
    }
    return {
      ok: false,
      text: say("no_pude_agendar"),
    };
  }
}
