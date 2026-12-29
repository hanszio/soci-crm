import { and, asc, desc, eq, gt, inArray, isNull, ne, or } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import type { Audience } from "@/lib/db/schema";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import { moveLeadToStage as moveLeadThroughHistory } from "@/server/leads/stage-history";
import { chatJson, type ChatMessage } from "@/lib/ai";
import { sanitizeAiTraveller } from "@/lib/traveller";
import { countriesFromPhone, countryName } from "@/lib/countries";
import { updateTraveller } from "@/server/traveller";
import { enqueue } from "@/server/jobs/queue";
import { publish } from "@/server/events/bus";
import { isWindowOpen } from "@/server/inbox/window";
import { SendError, sendMediaMessage, sendText } from "@/server/inbox/send";
import { bubblesFor, queueFollowUps } from "@/server/jobs/bubbles";
import { draftHandoffSummary } from "@/server/ai/handoff-summary";
import { splitChatBubbles } from "@/server/ai/bubbles";
import { isWaWebMirror } from "@/server/waweb/mirror-identity";
import { focusFicha } from "@/server/guard/schedule";
import { asksIfBot } from "@/server/guard/handoff-topic";
import { namesThirdParty } from "@/server/ai/output-guard";
import type { ReplyKey } from "@/server/replies/keys";
import { polishWording, wantsVoseo } from "@/server/ai/wording";
import { getSendableItem, listActiveItems, readItemFile } from "@/server/catalog/items";
import { isPlainRequest, matchByDuration, prioritize, renderDurationMatch } from "@/server/catalog/match";
import { jevEnabled } from "@/server/jev/flag";
import { decideTurn, markDecision } from "@/server/jev/decide";
import { isCourtesyPlan, type Plan } from "@/server/jev/route";
import { loadSay, type Say } from "@/server/replies/bank";
import { getBranding } from "@/server/branding";
import { getDefaultBrand } from "@/server/brands";
import {
  getHouseProfile,
  getHouseRecognition,
  knownCustomerFor,
  type KnownCustomer,
} from "@/server/contacts/house-profile";
import {
  agentActionSchema,
  degradeAction,
  resolveStage,
  type AgentActionType,
} from "@/server/ai/actions";
import { applyHandoff, matchesHandoffIntent } from "@/server/ai/handoff";
import type { OriginHint } from "@/server/ai/tourism";
import { buildAgentSystemPrompt, renderBusinessHours, renderKb, renderTravellerFile } from "@/server/ai/prompts";
import { RELATION_TONE } from "@/lib/relations";
import { getClientFile, renderClientFile } from "@/server/contacts/client-file";
import { renderCatalog, renderCatalogContent } from "@/server/catalog/prompt";
import { rankFichas } from "@/server/knowledge/fichas";
import { gradePassages, MAX_EVIDENCE, MAX_GRADED, selectEvidence, summarizeGrades } from "@/server/knowledge/grade";
import { buildRetrievalContext, buildRetrievalQuery, retrieve, type Passage } from "@/server/knowledge/retrieve";
import { atribucionEnabled } from "@/server/attribution/flag";
import { getAttributionForConversation } from "@/server/attribution/store";
import { VERIFY_APPLIES, verifyReply } from "@/server/knowledge/verify";
import { MAX_FICHAS } from "@/server/jev/questions";
import { agendaEnabled } from "@/server/agenda/flag";
import { bookSlot, offerSlots } from "@/server/agenda/agent";
import { getOffers } from "@/server/agenda/offers";
import { getSettings } from "@/server/agenda/settings";
import { hasActiveBooking } from "@/server/agenda/service";
import {
  decideEscalation,
  ensureGreeting,
  looksLikeInventedSlots,
  pickGreetingFor,
  nextProviderRetry,
  stripSlotSentences,
} from "@/server/ai/policy";
import { normalizeLanguages } from "@/lib/languages";
import { resolveLanguage } from "@/server/ai/language";
import { armHold, disarmHold } from "@/server/ai/hold";
import { getEnv } from "@/lib/env";
import { setAgentActivity } from "@/server/ai/status";
import { logGuardEvent } from "@/server/guard/log";
import {
  AGENDA_REMINDERS,
  authoredText,
  buildOutboundContext,
  reviewAuthoredAction,
  shouldDiscardStale,
  restrictToOperations,
  personaFollowUp,
} from "@/server/ai/turn-guard";

/**
 * Turno del agente (FR-021..FR-025).
 *
 * La programación vive en la cola persistente (T1.2, `server/jobs`): una
 * ráfaga de mensajes pospone el único turno pendiente de la conversación, y
 * un redeploy en mitad del retraso humano no pierde la respuesta. Aquí solo
 * queda el candado in-process contra dos turnos simultáneos.
 */

type RunningMap = Map<string, true>;

const globalForAgent = globalThis as unknown as { __agentRunning?: RunningMap };

function runningMap(): RunningMap {
  if (!globalForAgent.__agentRunning) globalForAgent.__agentRunning = new Map();
  return globalForAgent.__agentRunning;
}

/** 020 — Descartes seguidos por turno viejo, por conversación (FR-17). */
const globalForStale = globalThis as unknown as { __agentStaleDiscards?: Map<string, number> };

function staleDiscards(): Map<string, number> {
  if (!globalForStale.__agentStaleDiscards) globalForStale.__agentStaleDiscards = new Map();
  return globalForStale.__agentStaleDiscards;
}

/**
 * Corre UN turno si esa conversación no tiene otro en curso. La cola (T1.2)
 * garantiza un solo trabajo pendiente por conversación; esto cubre el hueco
 * entre dos trabajos que vencieron seguidos.
 */
export async function runAgentTurnExclusive(
  conversationId: string
): Promise<"ran" | "busy"> {
  const map = runningMap();
  if (map.has(conversationId)) return "busy";
  map.set(conversationId, true);
  const org = await conversationOrg(conversationId);
  if (org) {
    setAgentActivity(org, conversationId, { state: "thinking", since: new Date().toISOString() });
  }
  try {
    await runAgentTurn(conversationId);
    return "ran";
  } finally {
    disarmHold(conversationId);
    map.delete(conversationId);
    if (org) setAgentActivity(org, conversationId, { state: "idle" });
  }
}

async function conversationOrg(conversationId: string): Promise<string | null> {
  const [row] = await getDb()
    .select({ organizationId: schema.conversation.organizationId })
    .from(schema.conversation)
    .where(eq(schema.conversation.id, conversationId))
    .limit(1)
    .catch(() => []);
  return row?.organizationId ?? null;
}

/**
 * ¿Este turno puede agendar? En un chat de WhatsApp Web no: su contacto es un
 * espejo de pruebas y la cita no le llegaría a nadie.
 */
export function agendaForTurn(input: { operations: boolean; waIdentity: string | null }): boolean {
  return agendaEnabled() && !input.operations && !isWaWebMirror(input.waIdentity);
}

async function contactIdentity(organizationId: string, contactId: string): Promise<string | null> {
  const [row] = await getDb()
    .select({ waIdentity: schema.contact.waIdentity })
    .from(schema.contact)
    .where(scoped(schema.contact.organizationId, organizationId, eq(schema.contact.id, contactId)))
    .limit(1);
  return row?.waIdentity ?? null;
}

/**
 * Ejecuta UN turno del agente ahora (el Laboratorio lo llama directo, con
 * debounce 0 y sin pasar por el coalesce).
 */
export async function runAgentTurn(conversationId: string): Promise<void> {
  // La disponibilidad de IA se resuelve por organización dentro de chatJson
  // (Ajustes → IA o plataforma): `not_configured` termina el turno en silencio.

  const db = getDb();
  const convRows = await db
    .select()
    .from(schema.conversation)
    .where(eq(schema.conversation.id, conversationId))
    .limit(1);
  const conversation = convRows[0];
  if (!conversation) return;
  const organizationId = conversation.organizationId;

  // Condiciones de silencio: handoff activo o IA apagada en la conversación.
  if (!conversation.aiEnabled) return;
  // Tras agendar la conversación es del equipo; lo único que el agente puede
  // seguir haciendo es contestar una cortesía ("gracias" → "con gusto"), y
  // solo si Jev la reconoce con seguridad. Cualquier otro handoff es silencio.
  const courtesyOnly =
    Boolean(conversation.handoffAt) && conversation.handoffReason === "cita_agendada" && jevEnabled();
  if (conversation.handoffAt && !courtesyOnly) return;

  const profileRows = await db
    .select()
    .from(schema.agentProfile)
    // 024: un perfil por marca; se toma el de la marca de la conversación.
    .where(
      scoped(
        schema.agentProfile.organizationId,
        organizationId,
        eq(schema.agentProfile.brandId, conversation.brandId)
      )
    )
    .limit(1);
  const profile = profileRows[0];
  if (!profile) return;
  // El toggle global aplica a conversaciones reales; el Laboratorio evalúa el
  // comportamiento configurado aunque el agente aún no esté encendido.
  if (!conversation.isTest && !profile.enabled) return;

  const history = await db
    .select()
    .from(schema.message)
    .where(eq(schema.message.conversationId, conversationId))
    .orderBy(desc(schema.message.createdAt))
    .limit(20);
  history.reverse();
  const lastInbound = [...history].reverse().find((m) => m.direction === "in");
  if (!lastInbound) return;
  // Primer mensaje del agente: abre con uno de los saludos configurados.
  const firstTurn = !history.some((m) => m.direction === "out");
  if (courtesyOnly && profile.jevMode !== "on") return;

  // Cómo habla este negocio: sus variantes (o las de fábrica en su trato), sin
  // repetir lo ya dicho en la conversación.
  const outs = history.filter((m) => m.direction === "out" && m.text);
  const usedTexts = outs.map((m) => m.text!);
  // 023 — Todo lo que sabe el turno sale de la marca de la conversación.
  const brandId = conversation.brandId;
  const branding = await getBranding(organizationId, brandId).catch(() => null);
  // 025 — Modo operaciones: el lead de esta marca tiene el servicio en curso.
  // Mismo agente y tono, pero no vende ni agenda; atiende logística con el
  // conocimiento operativo y deriva las incidencias a una persona.
  const operations = await leadInOperation(organizationId, conversation.contactId, brandId).catch(() => false);
  const audiences: Audience[] = operations ? ["operaciones", "ambos"] : ["ventas", "ambos"];
  // 10c — Cliente de la casa: si ya tiene historia con otra marca, el prompt
  // lo sabe (nombre, idioma, servicio en curso). Solo eso: el catálogo y el
  // conocimiento siguen siendo los de esta marca. Un fallo deja el turno igual.
  const knownCustomer = conversation.isTest
    ? null
    : await loadKnownCustomer(organizationId, conversation.contactId, brandId).catch(() => null);
  const traveller = await loadTravellerFile(organizationId, conversation.contactId).catch(() => null);
  const travellerFile = traveller?.file ?? null;
  // 028 — La etiqueta de relación pone el trato (de usted, de tú, de pata).
  const relationTone = conversation.isTest
    ? null
    : await loadRelationTone(organizationId, conversation.contactId).catch(() => null);
  // 028 — File del cliente recurrente: empresa, trabajos, pendientes (sin notas ni accesos).
  const clientFile = conversation.isTest
    ? null
    : renderClientFile(await getClientFile(organizationId, conversation.contactId).catch(() => null));
  // 026 — Procedencia para la calidez: la dicha en el File manda; el prefijo
  // del teléfono es solo pista. En el Laboratorio no hay teléfono real.
  const origin = traveller?.origin ?? null;
  const businessHours = branding
    ? renderBusinessHours({
        brandName: branding.name,
        weeklyHours: branding.businessHours,
        timezone: branding.timezone,
      })
    : null;

  // 021 — En qué idioma se atiende este turno. El idioma es pegajoso: un «ok»
  // no lo cambia; un mensaje claro en otro idioma sí, y queda en la conversación.
  const languages = normalizeLanguages(profile.languages);
  const primaryLanguage = languages[0]!;
  const language = resolveLanguage({
    text: lastInbound.text,
    stored: conversation.language,
    allowed: languages,
  });
  if (languages.length > 1 && language !== (conversation.language ?? primaryLanguage)) {
    await db
      .update(schema.conversation)
      .set({ language })
      .where(eq(schema.conversation.id, conversationId))
      .catch((err) => console.warn(`[agente] no pude guardar el idioma: ${err}`));
  }
  const greeting = firstTurn
    ? pickGreetingFor({
        raw: profile.greeting,
        language,
        primary: primaryLanguage,
        agent: profile.name,
        business: branding?.name ?? profile.name,
      })
    : null;
  const bankSay = await loadSay({
    organizationId,
    brandId,
    formality: profile.formality,
    usedTexts,
    slots: { agente: profile.name, negocio: branding?.name },
    language,
    primaryLanguage,
  });
  // 030 — En modo persona no hay «asesor» ni «equipo» al que pasar o con quien
  // confirmar: esas frases salen en primera persona.
  const say: typeof bankSay = (key, slots) =>
    bankSay(profile.humanPersona && PERSONA_SWAPPED_KEYS.has(key) ? "revisar_persona" : key, slots);

  // Ventana cerrada: el agente JAMÁS envía texto libre → handoff 'ventana'.
  if (!conversation.isTest && !isWindowOpen(conversation.lastInboundAt)) {
    await applyHandoff(conversationId, organizationId, "ventana");
    return;
  }

  const agenda = agendaForTurn({
    operations,
    // Los espejos de WhatsApp Web son siempre `is_test`: un turno real no consulta nada.
    waIdentity: conversation.isTest ? await contactIdentity(organizationId, conversation.contactId) : null,
  });

  // 030 — «¿Eres un bot?» en modo persona: el agente no contesta (no afirma
  // ser humano ni lo niega). La conversación pasa a la persona real, que
  // contesta ella misma; la extensión le avisa.
  if (profile.humanPersona && !courtesyOnly && lastInbound.text && asksIfBot(lastInbound.text)) {
    const summary = await draftHandoffSummary({
      organizationId,
      agentName: profile.name,
      messages: history.map((m) => ({ direction: m.direction, text: m.text })),
    });
    await applyHandoff(
      conversationId,
      organizationId,
      "pregunta_bot",
      [`El cliente preguntó si habla con un bot: contéstale tú.`, summary].filter(Boolean).join("\n\n")
    );
    return;
  }

  // Patrón de respaldo ANTES del LLM (FR-022). Con la política `cita`, pedir
  // un humano se convierte en ofrecer una llamada agendada: el dueño no vive
  // en el dashboard, y un handoff mudo se ve como "no me respondieron".
  if (!courtesyOnly && lastInbound.text && matchesHandoffIntent(lastInbound.text)) {
    const decision = decideEscalation({
      mode: profile.escalationMode,
      agenda,
      hasActiveBooking: await hasActiveBooking(
        organizationId,
        conversation.contactId,
        brandId
      ).catch(() => false),
      reason: null,
    });
    if (decision.kind === "offer_call") {
      try {
        const turn = await offerSlots({
          organizationId,
          conversationId,
          intro: say("ofrecer_llamada"),
          say,
          lang: language,
        });
        await deliverReply(conversation, turn.text);
        return;
      } catch (err) {
        console.error(`[agente] no pude ofrecer la llamada, escalo: ${err}`);
      }
    }
    try {
      await deliverReply(conversation, say("pasar_a_asesor"));
    } catch (err) {
      console.error("[agente] no se pudo enviar la despedida del handoff:", err);
    }
    await applyHandoff(conversationId, organizationId, "cliente");
    return;
  }

  const kb = await db
    .select()
    .from(schema.kbEntry)
    .where(
      scoped(
        schema.kbEntry.organizationId,
        organizationId,
        or(eq(schema.kbEntry.brandId, brandId), isNull(schema.kbEntry.brandId)),
        inArray(schema.kbEntry.audience, audiences)
      )
    )
    .orderBy(asc(schema.kbEntry.createdAt));
  // 025: con el servicio en curso no hay catálogo de ventas.
  let catalog = operations
    ? []
    : await listActiveItems(organizationId, brandId).catch((err) => {
        console.warn(`[agente] no pude leer el catálogo: ${err}`);
        return [];
      });
  // Archivos que ya salieron en esta conversación (para no repetirlos).
  const sentFileNames = new Set<string>();
  if (catalog.length > 0) {
    try {
      const sent = await db
        .select({ fileName: schema.mediaAsset.fileName })
        .from(schema.message)
        .innerJoin(schema.mediaAsset, eq(schema.mediaAsset.id, schema.message.mediaAssetId))
        // Lo que WhatsApp rechazó no llegó: se puede volver a mandar.
        .where(and(eq(schema.message.conversationId, conversationId), ne(schema.message.status, "failed")));
      for (const r of sent) if (r.fileName) sentFileNames.add(r.fileName);
    } catch (err) {
      console.warn(`[agente] no pude leer los archivos enviados: ${err}`);
    }
  }
  const stages = await db
    .select({
      id: schema.pipelineStage.id,
      name: schema.pipelineStage.name,
      kind: schema.pipelineStage.kind,
    })
    .from(schema.pipelineStage)
    .where(eq(schema.pipelineStage.organizationId, organizationId))
    .orderBy(asc(schema.pipelineStage.position));

  // El cliente contestó a un mensaje nuestro: ya hay conversación. El lead
  // sale solo de la primera etapa ("Nuevo") a la siguiente abierta. Nunca
  // retrocede ni salta más de una; lo demás lo decide el agente o el equipo.
  if (!firstTurn && !operations && !conversation.isTest) {
    await advanceFromFirstStage({
      organizationId,
      contactId: conversation.contactId,
      conversationBrandId: conversation.brandId,
      stages,
    })
      .then((moved) => {
        if (moved) {
          publish(organizationId, {
            type: "conversation.updated",
            data: { conversation: { id: conversationId } },
          });
        }
      })
      .catch((err) => console.warn(`[agente] no pude avanzar la etapa: ${err}`));
  }

  // La oferta vigente y la hora actual van al prompt: sin el startUtc exacto el
  // modelo no puede reservar, y sin la fecha no sabe qué día es "mañana".
  let offers: { startUtc: string; label: string }[] = [];
  let now: string | undefined;
  let modalities: ("presencial" | "llamada" | "videollamada")[] | undefined;
  let address: string | null = null;
  if (agenda) {
    try {
      const [settings, current] = await Promise.all([
        getSettings(organizationId, brandId),
        getOffers(organizationId, conversationId),
      ]);
      offers = current;
      now = formatNow(new Date(), settings.timezone);
      modalities = settings.modalities;
      address = settings.address;
    } catch (err) {
      console.warn(`[agente] no pude leer la oferta vigente: ${err}`);
    }
  }
  // 023 — Con varias marcas, la dirección de la marca vale aunque no haya agenda.
  const brandAddress = branding?.multiBrand ? branding.address : null;
  address = address ?? brandAddress;
  // Lo dicho hasta ahora, sin el mensaje que se está contestando.
  const convo = history
    .filter((m) => m.text && m.id !== lastInbound.id)
    .map((m) => ({
      from: m.direction === "in" ? ("cliente" as const) : ("asistente" as const),
      text: m.text!,
    }));

  // 019 — Qué se busca en el conocimiento por este mensaje (y con qué se
  // ordenan las fichas que ve Jev).
  const retrievalQuery = lastInbound.text ? buildRetrievalQuery(lastInbound.text, convo) : "";
  // De qué anuncio llegó (016). Sin la bandera, o si la lectura falla, el
  // turno es el de siempre.
  let adHeadline: string | null = null;
  if (atribucionEnabled() && !conversation.isTest) {
    adHeadline = await getAttributionForConversation(organizationId, conversationId)
      .then((row) => cleanAdHeadline(row?.headline))
      .catch(() => null);
  }
  const retrievalContext = buildRetrievalContext(convo, adHeadline);

  // Piden un programa por su duración (el texto típico de un anuncio): qué
  // archivo es lo decide el código. Si el mensaje es solo ese pedido, el
  // archivo sale ya, sin modelo; si trae algo más, el modelo contesta sabiendo
  // cuál es y el archivo va con su respuesta.
  const alreadySent = new Set(
    catalog
      .filter((it) => usedTexts.some((t) => t.includes(`[archivo: ${it.title}]`)) || sentFileNames.has(it.fileName))
      .map((it) => it.id)
  );
  const durationMatch =
    !courtesyOnly && lastInbound.text
      ? matchByDuration(catalog, lastInbound.text, language, primaryLanguage)
      : null;
  // 030 — Lo que ya se le mandó va antes que el resto: su contenido entra al
  // prompt (con presupuesto) y el agente puede contestar «¿qué incluye?».
  catalog = prioritize(
    [...catalog.filter((it) => alreadySent.has(it.id)), ...catalog.filter((it) => !alreadySent.has(it.id))],
    durationMatch
  );
  const only = durationMatch?.exact.length === 1 ? durationMatch.exact[0]! : null;
  const requestedItem = only && !alreadySent.has(only.id) ? only : null;

  // 018 — Jev decide primero. En modo `on`, lo que alcanza su umbral sale por
  // el carril directo (banco de respuestas, ficha, agenda, archivo) sin LLM;
  // en `shadow` solo se registra. Si Jev falla o duda, el turno sigue igual
  // que siempre.
  let direct: AgentActionType | null =
    requestedItem && lastInbound.text && isPlainRequest(lastInbound.text)
      ? {
          action: "send_product",
          itemId: requestedItem.id,
          caption: say("programa_pedido"),
          reply: say("programa_pregunta"),
        }
      : null;
  let decisionId: string | null = null;
  if (!direct && jevEnabled() && profile.jevMode !== "off" && lastInbound.text) {
    const lastOut = outs[outs.length - 1]?.text ?? "";
    const decided = await decideTurn({
      organizationId,
      conversationId,
      agenda,
      lastOutIsQuestion: /\?\s*$/.test(lastOut.trim()),
      sentItemIds: [...alreadySent],
      context: {
        business: { name: branding?.name ?? "el negocio", agent: profile.name },
        history: convo,
        lastMessage: lastInbound.text,
        offers,
        // Con más fichas de las que Jev recibe, van las más parecidas al
        // mensaje y no las primeras que se cargaron.
        fichas: rankFichas(
          kb
            .filter((e) => e.kind === "qa" && e.question && e.answer)
            .map((e) => ({ id: e.id, question: e.question!, answer: e.answer! })),
          retrievalQuery,
          MAX_FICHAS
        ).map((f) => ({ id: f.id, question: f.question })),
        files: catalog.map((it) => ({ id: it.id, title: it.title, when: it.description })),
        modalities: modalities ?? [],
      },
    }).catch((err) => {
      console.warn(`[jev] decisión falló: ${err}`);
      return null;
    });
    if (decided) {
      decisionId = decided.decisionId;
      if (profile.jevMode === "on") {
        direct = materializePlan(decided.plan, {
          say,
          kb,
          translated: language !== primaryLanguage,
          humanPersona: profile.humanPersona,
        });
        if (courtesyOnly && !isCourtesyPlan(decided.plan)) direct = null;
      }
    }
  }
  // Con la cita ya agendada no hay turno de LLM: cortesía o silencio.
  if (courtesyOnly && !direct) return;

  let decidedAction: AgentActionType;
  if (direct) {
    decidedAction = direct;
    await markDecision(decisionId, { applied: true });
  } else {
    // 019 — Lo que llega al LLM de los documentos. Con Jev, cada candidato se
    // juzga: en `on` pasa solo la evidencia; en `shadow` se registra el juicio
    // y pasan los candidatos sin filtrar. Sin Jev (o si falla), los primeros.
    // Solo en este carril: un turno que Jev resuelve directo no busca nada.
    // Sin documentos cargados la búsqueda devuelve vacío y el turno es el de
    // siempre.
    const candidates: Passage[] = retrievalQuery
      ? await retrieve(organizationId, retrievalQuery, {
          brandId,
          limit: MAX_GRADED,
          context: retrievalContext,
          audience: operations ? "operaciones" : "ventas",
        })
      : [];
    const jevActive = jevEnabled() && profile.jevMode !== "off";
    let passages: Passage[] = candidates.slice(0, MAX_EVIDENCE);
    let retrievalLog: Record<string, unknown> | null = null;
    if (candidates.length > 0 && jevActive) {
      const graded = await gradePassages({
        organizationId,
        query: retrievalQuery,
        history: convo,
        passages: candidates,
      }).catch((err) => {
        console.warn(`[conocimiento] el juicio de fragmentos falló: ${err}`);
        return [];
      });
      if (graded.length > 0) {
        if (profile.jevMode === "on") passages = selectEvidence(graded);
        retrievalLog = {
          query: retrievalQuery.slice(0, 300),
          candidates: summarizeGrades(graded),
          used: passages.map((p) => p.id),
        };
      }
    }

    const messages: ChatMessage[] = [
      {
        role: "system",
        content: buildAgentSystemPrompt({
          profile,
          kb,
          stages,
          agenda,
          offers,
          now,
          modalities,
          address,
          firstTurn,
          greeting,
          catalog,
          sentFiles: catalog.filter((it) => alreadySent.has(it.id)).map((it) => it.title),
          durationHint: renderDurationMatch(durationMatch, alreadySent),
          passages,
          language,
          primaryLanguage,
          adHeadline,
          brandName: branding?.multiBrand ? branding.name : null,
          operations,
          knownCustomer,
          travellerFile,
          relationTone,
          clientFile,
          origin,
          businessHours: [brandAddress ? `Dirección de ${branding!.name}: ${brandAddress}` : null, businessHours]
            .filter(Boolean)
            .join("\n"),
        }),
      },
      ...history
        .filter((m) => m.text)
        .map((m) => ({
          role: m.direction === "in" ? ("user" as const) : ("assistant" as const),
          content: m.text!,
        })),
    ];
    // Si el modelo tarda, el cliente recibe un «un momento» en vez de silencio.
    // No en el primer mensaje (va el saludo) ni en el Laboratorio.
    const holdAfter = conversation.isTest || firstTurn ? 0 : getEnv().AGENT_HOLD_AFTER_MS;
    if (holdAfter > 0) {
      // Cuenta desde que escribió el cliente (incluye el retraso humano).
      const waited = Date.now() - new Date(lastInbound.createdAt).getTime();
      armHold({
        conversationId,
        afterMs: Math.max(Math.min(3_000, holdAfter), holdAfter - waited),
        send: () =>
          sendText({
            conversationId,
            organizationId,
            text: say("un_momento"),
            aiGenerated: true,
          }).then(() => undefined),
      });
    }
    const result = await chatJson(agentActionSchema(agenda), messages, {
      organizationId,
      kind: "chat",
      // Lo que escribió es lo que quería decirle al cliente: sale como reply y
      // pasa por las mismas revisiones (guard de salida, verificación).
      proseFallback: (prose) => ({ action: "reply", text: prose }),
    });
    if (!result.ok) {
      if (result.error === "not_configured") return;
      console.error(`[agente] fallo del proveedor (raw): ${result.detail}`);
      // Un hipo del proveedor no puede dejar al cliente sin respuesta ni pausar
      // la IA para siempre: se reintenta el turno con espera creciente y solo
      // al agotar los intentos se avisa al cliente y se escala.
      const attempt = bumpRetry(conversationId);
      const delay = nextProviderRetry(attempt);
      if (delay !== null) {
        console.warn(
          `[agente] reintento ${attempt + 1} del turno en ${Math.round(delay / 1000)}s`
        );
        await enqueue({
          organizationId,
          kind: "agent_turn",
          conversationId,
          runAt: new Date(Date.now() + delay),
        });
        return;
      }
      clearRetry(conversationId);
      try {
        await deliverReply(conversation, say("espera"));
      } catch (err) {
        console.error("[agente] no pude avisar la caída del proveedor:", err);
      }
      await applyHandoff(conversationId, organizationId, "error");
      return;
    }
    clearRetry(conversationId);
    decidedAction = result.data;
    // 030 — En modo persona, lo que deja algo pendiente («te preparo la
    // cotización») es un traspaso: lo sigue la misma persona desde el sistema.
    if (profile.humanPersona) decidedAction = personaFollowUp(decidedAction);
    const knowledge = buildKnowledge({
      businessName: branding?.name ?? "",
      agentName: profile.name,
      instructions: profile.instructions,
      kb,
      catalog,
      passages,
      address,
      businessHours,
      offers,
      now,
    });

    // 020 — Revisión determinista de lo que redactó el modelo, antes de Jev:
    // una respuesta descartada por una regla no llega a Jev. Un error aquí
    // jamás tumba el turno: sigue como si la regla no existiera.
    let guardFallback = false;
    let jevBlocked = false;
    try {
      const mode = profile.guardMode;
      if ((mode === "shadow" || mode === "on") && authoredText(decidedAction) !== null) {
        const activeBooking = await hasActiveBooking(organizationId, conversation.contactId, brandId).catch(() => false);
        const customerTexts = history.filter((m) => m.direction === "in" && m.text).map((m) => m.text!);
        // 030 — De qué tour se habla: lo último de la conversación (de los dos
        // lados: el agente suele nombrar el tour) y lo que redactó el modelo.
        const recentCustomer = history.filter((m) => m.text).slice(-10).map((m) => m.text!);
        const fichas = kb.filter((e) => e.kind === "qa");
        const review = await reviewAuthoredAction(decidedAction, {
          mode,
          contextFor: (candidate) =>
            buildOutboundContext({
              knowledge,
              customerTexts,
              action: candidate,
              agenda,
              reminders: AGENDA_REMINDERS,
              hasActiveBooking: activeBooking,
              allowedDomains: profile.allowedDomains,
              maxChars: profile.maxReplyChars,
              humanPersona: profile.humanPersona,
              focusFicha: focusFicha(fichas, [...recentCustomer, authoredText(candidate) ?? ""]),
            }),
          // Una sola nueva redacción, sin el ciclo de reintentos del proveedor.
          redraft: async (note) => {
            const again = await chatJson(
              agentActionSchema(agenda),
              [...messages, { role: "system", content: note }],
              { organizationId, kind: "chat" }
            );
            return again.ok ? again.data : null;
          },
          log: (event) =>
            logGuardEvent({
              organizationId,
              conversationId,
              kind: "output",
              rule: event.rule,
              applied: event.applied,
              ...(event.detail ? { detail: event.detail } : {}),
            }),
          safeText: () => say("respuesta_segura"),
        });
        decidedAction = review.action;
        guardFallback = review.fallback;
      }
    } catch (err) {
      console.warn(`[guard] la revisión de salida falló: ${err instanceof Error ? err.name : "error"}`);
    }

    // 019 — Jev revisa la respuesta redactada: si afirma un dato del negocio
    // que no está en lo que se le entregó, no se envía. Solo respuestas de
    // texto; las demás acciones tienen sus propios guardarraíles.
    if (jevActive && !guardFallback && decidedAction.action === "reply" && lastInbound.text) {
      const verification = await verifyReply({
        organizationId,
        knowledge,
        question: lastInbound.text,
        reply: decidedAction.text,
      }).catch(() => null);
      if (verification) {
        const applied = verification.blocked && VERIFY_APPLIES && profile.jevMode === "on";
        retrievalLog = {
          ...(retrievalLog ?? {}),
          verify: { unsupported: Number(verification.unsupported.toFixed(3)), blocked: verification.blocked, applied },
        };
        if (applied) {
          console.warn(`[conocimiento] respuesta sin respaldo (${verification.unsupported.toFixed(2)}); sale la frase de confirmar`);
          decidedAction = { action: "reply", text: say("confirmar_dato") };
          jevBlocked = true;
        }
      }
    }
    // 030 — En modo persona, la frase de respaldo («lo reviso y te confirmo»)
    // promete volver: es un traspaso, para que la persona lo vea y conteste.
    if (profile.humanPersona && (guardFallback || jevBlocked) && decidedAction.action === "reply") {
      decidedAction = { action: "handoff", reason: "dato por confirmar", farewell: decidedAction.text };
    }
    // 024 — Lo que el cliente dijo de sí mismo va al File. Best-effort: anotar
    // la nacionalidad jamás puede costar la respuesta.
    await saveAiTraveller(organizationId, conversation.contactId, conversationId, result.data.traveller);
    await markDecision(decisionId, {
      llmAction: result.data.action,
      ...(retrievalLog ? { retrieval: retrievalLog } : {}),
    });
  }

  // El modelo contestó pero no adjuntó el programa que pidieron: va con su
  // respuesta. Las demás acciones (traspaso, cita, etapa) se respetan.
  if (!direct && requestedItem && decidedAction.action === "reply") {
    decidedAction = {
      action: "send_product",
      itemId: requestedItem.id,
      caption: say("programa_pedido"),
      reply: decidedAction.text,
    };
  }

  // Redacción: español neutro y sin palabras de otro idioma. Determinista,
  // después del modelo y de las revisiones; solo cambia palabras sueltas.
  decidedAction = mapActionText(decidedAction, (text) =>
    polishWording(text, { language, formality: profile.formality, voseo: wantsVoseo(profile) })
  );
  let action: AgentActionType = withGreeting(decidedAction, greeting);
  if (operations) {
    action = restrictToOperations(action);
    // Pasar a una persona sin decir nada se ve como «no me respondieron».
    if (action.action === "handoff" && !action.farewell) {
      action = { ...action, farewell: say("pasar_a_asesor") };
    }
  }

  // Política de cierre: el modelo quiere escalar, pero con `cita` eso se
  // convierte en ofrecer una llamada, salvo que ya haya cita o el motivo sea
  // de los que sí ameritan parar (cancelar, hostilidad).
  if (action.action === "handoff") {
    const decision = decideEscalation({
      mode: profile.escalationMode,
      agenda,
      hasActiveBooking: await hasActiveBooking(
        organizationId,
        conversation.contactId,
        brandId
      ).catch(() => false),
      reason: action.reason ?? null,
    });
    if (decision.kind === "offer_call") {
      action = { action: "offer_slots", reply: say("ofrecer_llamada") };
    }
  }

  // Guardarraíl: el modelo escribió horarios él mismo (copiados del historial
  // o inventados). Se convierte en una oferta real; lo demás del texto queda
  // como introducción.
  if (!direct && agenda && action.action === "reply" && looksLikeInventedSlots(action.text)) {
    console.warn(`[agente] el modelo redactó horarios; se re-ofrece con los reales`);
    const intro = stripSlotSentences(action.text);
    action = { action: "offer_slots", reply: intro || undefined };
  }

  // 020 — Turno fresco (FR-16, FR-17): si entró un mensaje mientras el modelo
  // redactaba, lo redactado ya no contesta a la conversación. Se descarta sin
  // efectos y se reprograma ya; nada con efecto ocurre antes de este punto.
  // Con 2 descartes seguidos se entrega igual. No aplica al Laboratorio.
  if (!conversation.isTest) {
    try {
      const newer = await db
        .select({ id: schema.message.id })
        .from(schema.message)
        .where(
          scoped(
            schema.message.organizationId,
            organizationId,
            eq(schema.message.conversationId, conversationId),
            eq(schema.message.direction, "in"),
            gt(schema.message.createdAt, lastInbound.createdAt),
            ne(schema.message.id, lastInbound.id)
          )
        )
        .limit(1);
      const discards = staleDiscards().get(conversationId) ?? 0;
      if (shouldDiscardStale({ hasNewerInbound: newer.length > 0, discards, isTest: conversation.isTest })) {
        // El trabajo en curso ya está `running`: este `queued` es otra fila y
        // el poller lo toma en su siguiente vuelta (o lo pospone si sigue
        // ocupado), así que el mensaje nuevo siempre recibe su turno.
        await enqueue({ organizationId, kind: "agent_turn", conversationId, runAt: new Date() });
        const { kick } = await import("@/server/jobs/poller");
        kick();
        staleDiscards().set(conversationId, discards + 1);
        await logGuardEvent({
          organizationId,
          conversationId,
          kind: "stale",
          applied: true,
          detail: { discards: discards + 1 },
        });
        return;
      }
      staleDiscards().delete(conversationId);
    } catch (err) {
      console.warn(`[guard] la comprobación de turno fresco falló: ${err instanceof Error ? err.name : "error"}`);
    }
  }

  // 015 — Agenda. Un fallo del motor degrada el turno (el agente responde sin
  // agendar), nunca lo tumba: quedarse callado es peor que no agendar.
  if (action.action === "offer_slots" || action.action === "book_slot") {
    if (!agenda) {
      action = degradeAction(action);
    } else {
      try {
        const turn =
          action.action === "offer_slots"
            ? await offerSlots({
                organizationId,
                conversationId,
                intro: action.reply,
                say,
                lang: language,
              })
            : await bookSlot({
                organizationId,
                conversationId,
                startUtc: action.startUtc,
                confirmation: action.reply,
                modality: action.modality,
                say,
                lang: language,
              });
        const booked = action.action === "book_slot" && turn.ok;
        await deliverReply(
          conversation,
          booked ? `${turn.text}\n${say("cita_cierre")}` : turn.text
        );
        if (booked) {
          // La cita es el cierre: de aquí en adelante habla el equipo. El lead
          // ya avanzó de etapa dentro del motor de agenda.
          await applyHandoff(conversationId, organizationId, "cita_agendada");
        } else if (turn.ok) {
          publish(organizationId, {
            type: "conversation.updated",
            data: { conversation: { id: conversationId } },
          });
        }
        return;
      } catch (err) {
        console.error(`[agente] el motor de agenda falló: ${err}`);
        action = degradeAction(action);
      }
    }
  }

  // T5.1 — Enviar un archivo del catálogo. Se valida que sea de la org y esté
  // activo; si no, se degrada a texto. El sandbox del Laboratorio no manda
  // nada: registra "[archivo: título]" en la conversación de prueba.
  if (action.action === "send_product") {
    const item = await getSendableItem(organizationId, action.itemId, brandId);
    if (!item) {
      console.warn(`[agente] send_product con id inválido: ${action.itemId}`);
      action = degradeAction(action);
    } else {
      try {
        if (conversation.isTest) {
          await persistTestOutbound(
            conversation,
            `[archivo: ${item.title}]${action.caption ? ` ${action.caption}` : ""}`
          );
        } else {
          const data = await readItemFile(item);
          disarmHold(conversationId);
          await sendMediaMessage({
            conversationId,
            organizationId,
            file: { data, mimeType: item.mimeType, fileName: item.fileName },
            caption: action.caption,
            aiGenerated: true,
          });
        }
        if (action.reply) await deliverReply(conversation, action.reply);
        return;
      } catch (err) {
        console.error(`[agente] no pude enviar el archivo ${item.id}: ${err}`);
        action = degradeAction(action);
      }
    }
  }

  if (action.action === "move_stage") {
    const stage = resolveStage(action.stage, stages);
    if (!stage) {
      action = degradeAction(action);
    } else {
      await moveLeadToStage(
        organizationId,
        conversation.contactId,
        conversation.brandId,
        stage.id
      );
      publish(organizationId, {
        type: "conversation.updated",
        data: { conversation: { id: conversationId } },
      });
      if (action.reply) {
        await deliverReply(conversation, action.reply, { split: true });
      }
      return;
    }
  }

  switch (action.action) {
    case "none":
      return;
    case "reply":
      await deliverReply(conversation, action.text, { split: true });
      return;
    case "update_lead": {
      await appendLeadNote(organizationId, conversation.contactId, action.note);
      if (action.reply) await deliverReply(conversation, action.reply, { split: true });
      return;
    }
    case "handoff": {
      // 030 — En modo persona nadie más «te atiende»: la despedida que nombra al
      // equipo o a un asesor se cambia por una en primera persona.
      if (profile.humanPersona && action.farewell && namesThirdParty(action.farewell)) {
        action = { ...action, farewell: say("revisar_persona") };
      }
      if (action.farewell) {
        // 030 — En modo persona la despedida es una respuesta más: sale por partes.
        await deliverReply(conversation, action.farewell, { split: profile.humanPersona });
      }
      // 030 — El reporte para quien sigue: el del modelo o, en modo persona, uno
      // redactado aparte. Best-effort: sin reporte el traspaso ocurre igual.
      const summary =
        action.summary?.trim() ||
        (profile.humanPersona
          ? await draftHandoffSummary({
              organizationId,
              agentName: profile.name,
              messages: [
                ...history.map((m) => ({ direction: m.direction, text: m.text })),
                ...(action.farewell ? [{ direction: "out" as const, text: action.farewell }] : []),
              ],
            })
          : null);
      await applyHandoff(conversationId, organizationId, action.reason === "cliente hostil" ? "hostilidad" : "modelo", summary);
      return;
    }
  }
}

/** "viernes 4 de septiembre de 2026, 09:12 (America/Lima)". */
export function formatNow(date: Date, timezone: string): string {
  const text = new Intl.DateTimeFormat("es", {
    timeZone: timezone,
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
  return `${text} (${timezone})`;
}


type Conversation = typeof schema.conversation.$inferSelect;

/** El título de un anuncio es texto de fuera: una línea, corta, sin comillas que rompan el prompt. */
export function cleanAdHeadline(raw: string | null | undefined): string | null {
  const clean = (raw ?? "").replace(/[\r\n«»"`]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);
  return clean.length >= 3 ? clean : null;
}

/** Entrega la respuesta: envío real o persistencia sandbox (is_test). */
async function deliverReply(
  conversation: Conversation,
  text: string,
  opts: { split?: boolean } = {}
): Promise<void> {
  disarmHold(conversation.id);
  if (conversation.isTest) {
    // 030 — El espejo de WhatsApp Web sí sale por partes: la extensión envía
    // cada mensaje guardado tal cual. El Laboratorio guarda la respuesta entera.
    const parts = opts.split && (await isMirrorConversation(conversation)) ? splitChatBubbles(text) : [text];
    for (const part of parts) await persistTestOutbound(conversation, part);
    return;
  }
  // 022: solo la respuesta conversacional se parte en mensajes. Lo que cierra
  // un turno con efecto (traspaso, cita) sale entero y de una vez.
  const [first = text, ...rest] = opts.split ? bubblesFor(text) : [text];
  try {
    await sendText({
      conversationId: conversation.id,
      organizationId: conversation.organizationId,
      text: first,
      aiGenerated: true,
    });
    if (rest.length > 0) {
      await queueFollowUps({
        organizationId: conversation.organizationId,
        conversationId: conversation.id,
        rest,
      }).catch((err) => {
        // Sin cola no se pierde la respuesta: lo que falta sale junto.
        console.warn(`[burbujas] no se pudo encolar; sale entero: ${err instanceof Error ? err.name : "error"}`);
        return sendText({
          conversationId: conversation.id,
          organizationId: conversation.organizationId,
          text: rest.join("\n\n"),
          aiGenerated: true,
        }).then(() => undefined);
      });
    }
  } catch (err) {
    if (err instanceof SendError && err.code === "window_closed") {
      await applyHandoff(conversation.id, conversation.organizationId, "ventana");
      return;
    }
    // 020: la baja llegó con el turno ya en curso (o el contacto con baja
    // mandó un adjunto sin texto). El agente calla; no es un fallo del turno.
    if (err instanceof SendError && err.code === "opted_out") return;
    throw err;
  }
}

/** 030 — Frases que nombran a un asesor o al equipo: en modo persona sale `revisar_persona`. */
const PERSONA_SWAPPED_KEYS = new Set<ReplyKey>(["pasar_a_asesor", "confirmar_dato", "respuesta_segura", "espera"]);

/** ¿La conversación es el espejo de un chat de WhatsApp Web (030)? */
async function isMirrorConversation(conversation: Conversation): Promise<boolean> {
  const [row] = await getDb()
    .select({ waIdentity: schema.contact.waIdentity })
    .from(schema.contact)
    .where(eq(schema.contact.id, conversation.contactId))
    .limit(1);
  return isWaWebMirror(row?.waIdentity);
}

/** Mensaje saliente del sandbox: se persiste, JAMÁS toca la API (FR-031). */
async function persistTestOutbound(
  conversation: Conversation,
  text: string
): Promise<void> {
  const db = getDb();
  await db.insert(schema.message).values({
    id: newId("message"),
    organizationId: conversation.organizationId,
    conversationId: conversation.id,
    direction: "out",
    type: "text",
    text,
    status: "sent",
    aiGenerated: true,
    origin: "ai",
  });
  await db
    .update(schema.conversation)
    .set({ lastMessageAt: new Date(), updatedAt: new Date() })
    .where(eq(schema.conversation.id, conversation.id));
}

/**
 * Convierte el plan de Jev en una acción del agente. Null ⇒ que responda el
 * LLM (el plan era `llm`, o falta el dato para ejecutarlo).
 */
/** 026 — Hasta cuánto se manda una ficha tal cual (≈ un mensaje de WhatsApp cómodo). */
export const DIRECT_FICHA_MAX_CHARS = 450;

export function fichaFitsDirect(answer: string): boolean {
  return answer.trim().length <= DIRECT_FICHA_MAX_CHARS;
}

function materializePlan(
  plan: Plan,
  ctx: { say: Say; kb: (typeof schema.kbEntry.$inferSelect)[]; translated?: boolean; humanPersona?: boolean }
): AgentActionType | null {
  switch (plan.type) {
    case "llm":
      return null;
    case "bank":
      return { action: "reply", text: ctx.say(plan.key) };
    case "ficha": {
      // 021 — la ficha está escrita en el idioma principal: en otro idioma la
      // redacta el modelo (que la recibe en el conocimiento y la traduce).
      if (ctx.translated) return null;
      const entry = ctx.kb.find((e) => e.id === plan.fichaId);
      // 026 — Una ficha larga (el detalle completo de un tour) pegada tal cual
      // es el error que más clientes ahuyenta: la redacta el modelo, que la
      // tiene en el conocimiento y contesta solo lo que preguntaron.
      return entry?.answer && fichaFitsDirect(entry.answer) ? { action: "reply", text: entry.answer } : null;
    }
    case "offer":
      return { action: "offer_slots", reply: ctx.say("ofrecer_horarios") };
    case "book":
      return {
        action: "book_slot",
        startUtc: plan.startUtc,
        modality: (plan.modality ?? undefined) as "presencial" | "llamada" | "videollamada" | undefined,
      };
    case "send":
      return { action: "send_product", itemId: plan.itemId, caption: ctx.say("pie_archivo") };
    case "handoff":
      // 030 — En modo persona un cliente hostil no recibe una frase del banco:
      // el traspaso es mudo y la persona lo atiende con sus palabras.
      if (ctx.humanPersona && plan.reason === "cliente hostil") return { action: "handoff", reason: plan.reason };
      return { action: "handoff", reason: plan.reason, farewell: ctx.say("pasar_a_asesor") };
  }
}

/** Lo que se le entregó al modelo como conocimiento: lo revisan el guard de salida y Jev. */
function buildKnowledge(input: {
  businessName: string;
  agentName: string;
  instructions: string | null;
  kb: (typeof schema.kbEntry.$inferSelect)[];
  catalog: Parameters<typeof renderCatalog>[0];
  passages: Passage[];
  address: string | null;
  businessHours: string | null;
  offers: { label: string }[];
  now: string | undefined;
}): string {
  return [
    `Negocio: ${input.businessName}. Asistente: ${input.agentName}.`,
    input.instructions ?? "",
    renderKb(input.kb),
    renderCatalogContent(input.catalog) ?? "",
    renderCatalog(input.catalog) ?? "",
    input.passages.map((p) => `[${p.title}]\n${p.text}`).join("\n\n"),
    input.address ? `Dirección del local: ${input.address}` : "",
    input.businessHours ?? "",
    input.offers.length ? `Horarios ofrecidos: ${input.offers.map((o) => o.label).join("; ")}` : "",
    input.now ? `Fecha y hora actual: ${input.now}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** Antepone el saludo del primer mensaje a lo que vaya a decir el agente. */
function withGreeting(
  action: AgentActionType,
  greeting: string | null
): AgentActionType {
  if (!greeting) return action;
  switch (action.action) {
    case "reply":
      return { ...action, text: ensureGreeting(action.text, greeting) };
    case "offer_slots":
    case "book_slot":
    case "update_lead":
    case "move_stage":
      return { ...action, reply: ensureGreeting(action.reply ?? "", greeting) };
    case "send_product":
      return { ...action, caption: ensureGreeting(action.caption ?? "", greeting) };
    case "handoff":
      // Un traspaso mudo sigue mudo: no sale un saludo suelto.
      return action.farewell ? { ...action, farewell: ensureGreeting(action.farewell, greeting) } : action;
    default:
      return action;
  }
}

const TEXT_FIELDS = ["text", "reply", "caption", "farewell"] as const;

/** Aplica `fn` a todo texto de la acción que le llega al cliente. */
export function mapActionText(action: AgentActionType, fn: (text: string) => string): AgentActionType {
  const out: Record<string, unknown> = { ...action };
  for (const field of TEXT_FIELDS) {
    const value = out[field];
    if (typeof value === "string" && value.length > 0) out[field] = fn(value);
  }
  return out as AgentActionType;
}

/** Reintentos del turno por caída del proveedor, por conversación. */
const providerRetries = new Map<string, number>();

function bumpRetry(conversationId: string): number {
  const attempt = providerRetries.get(conversationId) ?? 0;
  providerRetries.set(conversationId, attempt + 1);
  return attempt;
}

function clearRetry(conversationId: string): void {
  providerRetries.delete(conversationId);
}

// 020: `applyHandoff` vive en `handoff.ts` (la ingesta lo usa sin ciclo de imports).
export { applyHandoff };

/** 025 — ¿El lead del contacto en esta marca está en una etapa `operation`? */
/** 10c — El cliente conocido de la conversación, o null si no lo es. */
async function loadKnownCustomer(
  organizationId: string,
  contactId: string,
  brandId: string
): Promise<KnownCustomer | null> {
  const profile = await getHouseProfile(organizationId, contactId);
  if (!profile.leads.some((l) => l.brand.id !== brandId)) return null;
  const [contact] = await getDb()
    .select({ name: schema.contact.name })
    .from(schema.contact)
    .where(scoped(schema.contact.organizationId, organizationId, eq(schema.contact.id, contactId)))
    .limit(1);
  return knownCustomerFor({
    profile,
    brandId,
    contactName: contact?.name ?? null,
    mode: await getHouseRecognition(organizationId),
  });
}

async function leadInOperation(
  organizationId: string,
  contactId: string,
  brandId: string
): Promise<boolean> {
  const [row] = await getDb()
    .select({ kind: schema.pipelineStage.kind })
    .from(schema.lead)
    .innerJoin(schema.pipelineStage, eq(schema.pipelineStage.id, schema.lead.stageId))
    .where(
      scoped(
        schema.lead.organizationId,
        organizationId,
        eq(schema.lead.contactId, contactId),
        eq(schema.lead.brandId, brandId)
      )
    )
    .limit(1);
  return row?.kind === "operation";
}

/**
 * Primera etapa → siguiente etapa abierta, solo si el lead sigue en la
 * primera. Devuelve true si lo movió.
 */
async function advanceFromFirstStage(input: {
  organizationId: string;
  contactId: string;
  conversationBrandId: string | null;
  stages: { id: string; kind: string }[];
}): Promise<boolean> {
  const [first, next] = input.stages;
  if (!first || !next || first.kind !== "open" || next.kind !== "open") return false;
  const db = getDb();
  const brandId =
    input.conversationBrandId ?? (await getDefaultBrand(input.organizationId)).id;
  const [lead] = await db
    .select({ stageId: schema.lead.stageId })
    .from(schema.lead)
    .where(
      scoped(
        schema.lead.organizationId,
        input.organizationId,
        eq(schema.lead.contactId, input.contactId),
        eq(schema.lead.brandId, brandId)
      )
    )
    .limit(1);
  if (!lead || lead.stageId !== first.id) return false;
  await moveLeadToStage(input.organizationId, input.contactId, input.conversationBrandId, next.id);
  return true;
}

/** 023: mueve el lead del contacto EN LA MARCA de la conversación. */
async function moveLeadToStage(
  organizationId: string,
  contactId: string,
  conversationBrandId: string | null,
  stageId: string
): Promise<void> {
  const db = getDb();
  const brandId =
    conversationBrandId ?? (await getDefaultBrand(organizationId)).id;
  const rows = await db
    .select({ id: schema.lead.id })
    .from(schema.lead)
    .where(
      scoped(
        schema.lead.organizationId,
        organizationId,
        eq(schema.lead.contactId, contactId),
        eq(schema.lead.brandId, brandId)
      )
    )
    .limit(1);
  const leadId = rows[0]?.id;
  if (!leadId) return;

  // Por la puerta única: el agente mueve tarjetas igual que el dueño, y su
  // movimiento tiene que quedar en la bitácora o el embudo mentirá sobre
  // quién hizo avanzar cada lead.
  await moveLeadThroughHistory({
    organizationId,
    leadId,
    toStageId: stageId,
    source: "bot",
    extra: { lastActivityAt: new Date() },
    // El agente no clasifica pérdidas: si su etapa destino resultara ser la
    // perdida, la puerta lo rechaza y el lead se queda donde está — mejor eso
    // que un motivo inventado.
  });
}

async function loadTravellerFile(
  organizationId: string,
  contactId: string
): Promise<{ file: string | null; origin: OriginHint } | null> {
  const [c] = await getDb()
    .select()
    .from(schema.contact)
    .where(scoped(schema.contact.organizationId, organizationId, eq(schema.contact.id, contactId)))
    .limit(1);
  if (!c) return null;
  const file = renderTravellerFile({
    treatment: c.treatment,
    firstName: c.firstName,
    lastName: c.lastName,
    nationalityName: c.nationality ? countryName(c.nationality) : null,
    email: c.email,
    extra: c.traveller ?? {},
  });
  return {
    file,
    origin: { nationality: c.nationality, phoneCountries: countriesFromPhone(c.phone) },
  };
}

async function saveAiTraveller(
  organizationId: string,
  contactId: string,
  conversationId: string,
  raw: unknown
): Promise<void> {
  const patch = sanitizeAiTraveller(raw);
  if (!patch) return;
  try {
    const res = await updateTraveller({ organizationId, contactId, patch, writer: "ia" });
    if (res && res.changed.length) {
      publish(organizationId, {
        type: "conversation.updated",
        data: { conversation: { id: conversationId } },
      });
    }
  } catch (err) {
    console.warn("[agente] no se pudo guardar el File del pasajero", err);
  }
}

async function appendLeadNote(
  organizationId: string,
  contactId: string,
  note: string
): Promise<void> {
  const db = getDb();
  // La nota vive en el contacto (compartido entre marcas), no en el lead: se
  // lee y escribe dentro de la empresa.
  const rows = await db
    .select({ id: schema.contact.id, notes: schema.contact.notes })
    .from(schema.contact)
    .where(
      scoped(
        schema.contact.organizationId,
        organizationId,
        eq(schema.contact.id, contactId)
      )
    )
    .limit(1);
  const contact = rows[0];
  if (!contact) return;
  const stamped = `[IA] ${note}`;
  await db
    .update(schema.contact)
    .set({
      notes: contact.notes ? `${contact.notes}\n${stamped}` : stamped,
      updatedAt: new Date(),
    })
    .where(eq(schema.contact.id, contact.id));
}

/** 028 — Trato que pide la etiqueta de relación del contacto (null = el de siempre). */
async function loadRelationTone(organizationId: string, contactId: string): Promise<string | null> {
  const [row] = await getDb()
    .select({ relation: schema.contact.relation })
    .from(schema.contact)
    .where(scoped(schema.contact.organizationId, organizationId, eq(schema.contact.id, contactId)))
    .limit(1);
  return row?.relation ? (RELATION_TONE[row.relation] ?? null) : null;
}
