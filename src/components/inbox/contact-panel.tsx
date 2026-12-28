"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { BellOff, Check, ChevronRight, Sparkles, UserRound } from "lucide-react";
import type {
  ContactHouseDto,
  TravellerDto,
  ConversationDto,
  FichaDto,
  FichaValue,
  StageDto,
} from "@/lib/types";
import { cn, formatPhone } from "@/lib/utils";
import { ContactAvatar } from "@/components/avatar";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { EMPTY_TRAVELLER, FilePanel } from "@/components/file/file-panel";
import { FichaPanel } from "@/components/ficha-panel";
import { HouseDeals } from "@/components/brand-chip";
import { ContactDataSection } from "./contact-data-section";

const HANDOFF_LABELS: Record<string, string> = {
  cliente: "El cliente pidió un humano",
  modelo: "El agente decidió escalar",
  error: "Error del proveedor de IA",
  ventana: "Ventana de 24h cerrada",
  hostilidad: "El cliente se puso hostil — el agente se retiró",
  pregunta_bot: "Preguntó si habla con un bot — contéstale tú",
  manual_reply: "Respondiste desde el teléfono — IA en pausa",
  cita_agendada: "Cita agendada — el equipo continúa",
  borrar_datos: "Pidió borrar sus datos",
  pais_restringido: "Meta no deja escribir a su país todavía — contáctalo por otro medio",
  relacion: "Por su etiqueta, lo atiende una persona",
};

export function ContactPanel({
  conversation,
  refreshKey = 0,
  onPatchConversation,
  onContactPurged,
  onContactChanged,
  onClose,
}: {
  conversation: ConversationDto;
  /** Aumenta con cada evento SSE relevante: dispara un refetch en vivo. */
  refreshKey?: number;
  onPatchConversation: (patch: {
    aiEnabled?: boolean;
    reactivate?: boolean;
  }) => Promise<void>;
  /** 020: el contacto se borró; cerrar la conversación y refrescar la lista. */
  onContactPurged: () => void;
  /** 020: cambió la baja del contacto; refrescar la lista. */
  onContactChanged: () => void;
  onClose: () => void;
}) {
  const [notes, setNotes] = useState("");
  const [ficha, setFicha] = useState<FichaDto>({});
  const [notesLoaded, setNotesLoaded] = useState(false);
  const [savingNotes, setSavingNotes] = useState(false);
  const [stages, setStages] = useState<StageDto[]>([]);
  const [currentStageId, setCurrentStageId] = useState<string | null>(null);
  const [leadId, setLeadId] = useState<string | null>(null);
  // 10c: sus tratos en todas las marcas (cliente de la casa).
  const [house, setHouse] = useState<ContactHouseDto | null>(null);
  // 024 — Titular del File del pasajero.
  const [traveller, setTraveller] = useState<TravellerDto>(EMPTY_TRAVELLER);
  const [phone, setPhone] = useState<string | null>(null);
  const [fileKey, setFileKey] = useState(0);
  // Estado global del agente: sin esto, el toggle "Respondiendo" mentiría
  // cuando el agente aún no se ha configurado/encendido.
  const [agentEnabled, setAgentEnabled] = useState(false);
  const [aiConfigured, setAiConfigured] = useState(false);
  // Rol de la sesión (lo devuelve /api/agent/profile): «Datos del contacto»
  // es solo para owner y admin.
  const [role, setRole] = useState<string | null>(null);
  const [optOutBusy, setOptOutBusy] = useState(false);
  const [optOutError, setOptOutError] = useState<string | null>(null);

  const contactId = conversation.contact.id;
  // 023: la etapa del panel es la del lead de la marca de ESTA conversación.
  const brandId = conversation.brand.id;
  const detailUrl = `/api/contacts/${contactId}?brandId=${encodeURIComponent(brandId)}`;

  const agentReady = aiConfigured && agentEnabled;
  // El control es la FUENTE DE VERDAD de la conversación: el agente in-process
  // y cualquier cerebro externo conectado por /api/bot/* respetan este flag,
  // así que el toggle opera siempre — `agentReady` solo matiza el texto.
  const aiActive = conversation.aiEnabled && !conversation.handoffAt;

  // Carga inicial (incluye notas): se re-ejecuta al cambiar de contacto.
  const refetch = useCallback(async () => {
    const [detail, stagesRes, agentRes] = await Promise.all([
      fetch(detailUrl).then((r) => (r.ok ? r.json() : null)),
      fetch("/api/pipeline/stages").then((r) => (r.ok ? r.json() : null)),
      fetch("/api/agent/profile").then((r) => (r.ok ? r.json() : null)),
    ]).catch(() => [null, null, null]);
    if (detail) {
      setNotes(detail.contact?.notes ?? "");
      setFicha(detail.contact?.ficha ?? {});
      setTraveller(detail.contact?.traveller ?? EMPTY_TRAVELLER);
      setPhone(detail.contact?.phone ?? null);
      setCurrentStageId(detail.stage?.id ?? null);
      setLeadId(detail.lead?.id ?? null);
      setHouse(detail.house ?? null);
    }
    if (stagesRes) setStages(stagesRes.stages);
    setAgentEnabled(Boolean(agentRes?.profile?.enabled));
    setAiConfigured(Boolean(agentRes?.aiConfigured));
    setRole(typeof agentRes?.role === "string" ? agentRes.role : null);
    setNotesLoaded(true);
  }, [detailUrl]);

  // Refetch en vivo (etapa/lead + estado del agente) SIN tocar las notas, para
  // no pisar lo que el operador esté escribiendo. Lo dispara el SSE.
  const refreshLive = useCallback(async () => {
    const [detail, agentRes] = await Promise.all([
      fetch(detailUrl).then((r) => (r.ok ? r.json() : null)),
      fetch("/api/agent/profile").then((r) => (r.ok ? r.json() : null)),
    ]).catch(() => [null, null]);
    if (detail) {
      // La ficha SÍ se refresca en vivo: el agente la va llenando mientras la
      // conversación ocurre, y verla aparecer sola es justo para lo que sirve.
      // No pisa una edición a medias — el borrador vive dentro del panel.
      setFicha(detail.contact?.ficha ?? {});
      setTraveller(detail.contact?.traveller ?? EMPTY_TRAVELLER);
      setFileKey((k) => k + 1);
      setCurrentStageId(detail.stage?.id ?? null);
      setLeadId(detail.lead?.id ?? null);
      setHouse(detail.house ?? null);
    }
    if (agentRes) {
      setAgentEnabled(Boolean(agentRes.profile?.enabled));
      setAiConfigured(Boolean(agentRes.aiConfigured));
    }
  }, [detailUrl]);

  useEffect(() => {
    setNotesLoaded(false);
    void refetch();
  }, [refetch]);

  useEffect(() => {
    if (!notesLoaded) return; // la carga inicial ya trae el estado fresco
    void refreshLive();
  }, [refreshKey, notesLoaded, refreshLive]);

  async function moveToStage(stageId: string) {
    if (!leadId || stageId === currentStageId) return;
    setCurrentStageId(stageId); // optimista
    await fetch(`/api/pipeline/leads/${leadId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ stageId, position: 0 }),
    }).catch(() => null);
    void refreshLive();
  }

  /** Manda SOLO lo que cambió: el servidor hace merge (ver `server/bot/ficha`). */
  async function saveFicha(patch: Record<string, FichaValue | null>) {
    setFicha((prev) => {
      const next = { ...prev };
      for (const [k, v] of Object.entries(patch)) {
        if (v === null) delete next[k];
        else next[k] = v;
      }
      return next; // optimista: el refetch de abajo confirma
    });
    await fetch(`/api/contacts/${contactId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ficha: patch }),
    }).catch(() => null);
    void refreshLive();
  }

  async function saveNotes() {
    setSavingNotes(true);
    await fetch(`/api/contacts/${contactId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ notes }),
    }).catch(() => null);
    setSavingNotes(false);
  }

  async function setOptOut(optedOut: boolean) {
    if (optOutBusy) return;
    setOptOutBusy(true);
    setOptOutError(null);
    const res = await fetch(`/api/contacts/${contactId}/opt-out`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ optedOut }),
    }).catch(() => null);
    setOptOutBusy(false);
    if (!res?.ok) {
      setOptOutError("No se pudo cambiar la baja del contacto");
      return;
    }
    onContactChanged();
  }

  const optedOutAt = conversation.contact.optedOutAt;
  const canManageData = role === "owner" || role === "admin";
  const currentIndex = stages.findIndex((s) => s.id === currentStageId);

  return (
    <div className="flex h-full flex-col">
      <header className="sticky top-0 flex items-center justify-between border-b bg-background px-4 py-3">
        <h3 className="kicker text-text-2">Detalles</h3>
        <button
          onClick={onClose}
          aria-label="Ocultar panel"
          className="rounded p-1 text-text-3 hover:bg-accent hover:text-foreground"
        >
          <ChevronRight className="h-4 w-4" strokeWidth={1.7} />
        </button>
      </header>

      <div className="flex-1 overflow-y-auto">
        {/* Contacto */}
        <section className="border-b p-4">
          <div className="flex items-center gap-3">
            <ContactAvatar
              name={conversation.contact.name}
              seed={conversation.contact.id}
              size="md"
            />
            <div className="min-w-0">
              <p className="truncate text-sm font-bold tracking-tight">
                {conversation.contact.name}
              </p>
              <p className="text-xs text-text-3">
                {formatPhone(conversation.contact.phone)}
              </p>
            </div>
          </div>

          {optedOutAt ? (
            <div className="mt-3 rounded-md border border-warning-soft bg-warning-tint p-3">
              <p
                data-testid="contact-opted-out"
                className="flex items-center gap-1.5 text-[13px] font-medium text-warning-text"
              >
                <BellOff className="h-4 w-4" strokeWidth={1.7} /> Pidió no recibir
                mensajes
              </p>
              <p className="mt-1 text-xs text-warning-text opacity-80">
                Desde el{" "}
                {new Date(optedOutAt).toLocaleDateString("es-MX", {
                  day: "numeric",
                  month: "long",
                  year: "numeric",
                })}
                . El agente y las plantillas no le escriben.
              </p>
              <Button
                size="sm"
                variant="outline"
                data-testid="contact-opt-out-toggle"
                className="mt-2 w-full"
                disabled={optOutBusy}
                onClick={() => void setOptOut(false)}
              >
                Quitar baja
              </Button>
            </div>
          ) : (
            <button
              data-testid="contact-opt-out-toggle"
              disabled={optOutBusy}
              onClick={() => void setOptOut(true)}
              className="mt-3 text-xs text-text-3 underline-offset-2 hover:text-foreground hover:underline disabled:opacity-50"
            >
              Marcar baja
            </button>
          )}
          {optOutError && (
            <p className="mt-1 text-xs text-destructive">{optOutError}</p>
          )}

          {conversation.handoffAt && (
            <div className="mt-3 rounded-md border border-warning-soft bg-warning-tint p-3">
              <p className="flex items-center gap-1.5 text-[13px] font-medium text-warning-text">
                <UserRound className="h-4 w-4" strokeWidth={1.7} /> Atención humana
              </p>
              <p className="mt-1 text-xs text-warning-text opacity-80">
                {HANDOFF_LABELS[conversation.handoffReason ?? ""] ??
                  "La IA está en pausa en esta conversación."}
              </p>
              {conversation.handoffSummary && (
                <div className="mt-2">
                  <p className="text-[12px] font-medium text-warning-text">Para seguir</p>
                  <p className="mt-0.5 whitespace-pre-wrap text-xs text-warning-text">{conversation.handoffSummary}</p>
                </div>
              )}
              <Button
                size="sm"
                variant="outline"
                className="mt-2 w-full"
                onClick={() => void onPatchConversation({ reactivate: true })}
              >
                Reactivar IA
              </Button>
            </div>
          )}

          <div className="mt-3 rounded-md border bg-subtle px-3 py-2.5">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[13px] font-medium">IA en esta conversación</p>
                <p className="text-[11px] text-text-3">
                  {conversation.handoffAt
                    ? "En pausa · atención humana"
                    : !conversation.aiEnabled
                      ? "En pausa"
                      : agentReady
                        ? <AgentActivityLine conversation={conversation} />
                        : "Activada"}
                </p>
              </div>
              <button
                role="switch"
                aria-checked={aiActive}
                aria-label="IA en esta conversación"
                onClick={() => {
                  void onPatchConversation({
                    aiEnabled: !conversation.aiEnabled,
                  });
                }}
                className={cn(
                  "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full px-0.5 transition-colors",
                  aiActive ? "bg-brand" : "bg-border-strong"
                )}
              >
                <span
                  className={cn(
                    "h-4 w-4 rounded-full bg-knob shadow-sm transition-transform",
                    aiActive ? "translate-x-4" : "translate-x-0"
                  )}
                />
              </button>
            </div>

            {!agentReady && (
              <div className="mt-2.5 flex items-start gap-2 rounded-md border border-warning-soft bg-warning-tint p-2.5">
                <Sparkles
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning-text"
                  strokeWidth={1.7}
                />
                <p className="text-[11px] leading-relaxed text-warning-text">
                  {aiConfigured
                    ? "El agente de Vocero no responde por su cuenta. Configura lo básico y enciéndelo (o conecta tu propio bot por la API)."
                    : "Falta la clave de IA de la instancia (OPENROUTER_API_TOKEN) para que el agente responda, o conecta tu propio bot por la API."}
                  {aiConfigured && (
                    <Link
                      href="/agent"
                      className="ml-1 whitespace-nowrap font-medium text-brand-text underline underline-offset-2 hover:text-brand"
                    >
                      Configurar agente →
                    </Link>
                  )}
                </p>
              </div>
            )}
          </div>
        </section>

        {/* Stepper de etapa */}
        {stages.length > 0 && leadId && (
          <section className="border-b p-4">
            <p className="kicker mb-3">Etapa del pipeline</p>
            <ol>
              {stages.map((s, i) => {
                const done = currentIndex >= 0 && i < currentIndex;
                const current = s.id === currentStageId;
                return (
                  <li key={s.id} className="relative flex gap-3 pb-4 last:pb-0">
                    {i < stages.length - 1 && (
                      <span
                        className={cn(
                          "absolute left-[7px] top-4 h-full w-px",
                          done ? "bg-brand" : "bg-border-strong"
                        )}
                      />
                    )}
                    <button
                      onClick={() => void moveToStage(s.id)}
                      aria-label={`Mover a ${s.name}`}
                      className={cn(
                        "relative z-10 mt-0.5 flex h-[15px] w-[15px] shrink-0 items-center justify-center rounded-full transition-colors",
                        done && "bg-brand text-brand-fg",
                        current && "bg-brand ring-4 ring-brand-soft",
                        !done && !current && "border border-border-strong bg-background hover:border-brand"
                      )}
                    >
                      {done && <Check className="h-2.5 w-2.5" strokeWidth={3} />}
                    </button>
                    <button
                      onClick={() => void moveToStage(s.id)}
                      className={cn(
                        "text-left text-[13px]",
                        current ? "font-[650] text-brand-text" : "text-text-2 hover:text-foreground"
                      )}
                    >
                      {s.name}
                    </button>
                  </li>
                );
              })}
            </ol>
          </section>
        )}

        {/* 10c — Cliente de la casa: sus tratos en todas las marcas. */}
        {house && house.deals.length > 1 && (
          <section className="border-b p-4" data-testid="house-section">
            <p className="kicker mb-1">Cliente de la casa</p>
            <p className="mb-3 text-xs text-text-3">
              Sus tratos en las marcas de la empresa.
            </p>
            <HouseDeals house={house} currentBrandId={brandId} />
          </section>
        )}

        {/* Ficha: lo que se SABE del lead. Va antes de Notas —lo que alguien
            OPINA— porque es lo que se consulta a mitad de una conversación. */}
        <FilePanel
          contactId={contactId}
          phone={phone}
          traveller={traveller}
          onSaved={setTraveller}
          refreshKey={fileKey}
        />
        <FichaPanel ficha={ficha} onSave={saveFicha} title="Otros datos" />

        {canManageData && (
          <ContactDataSection
            contactId={contactId}
            contactName={conversation.contact.name}
            onPurged={onContactPurged}
          />
        )}

        {/* Notas */}
        <section className="p-4">
          <p className="kicker mb-2">Notas</p>
          <Textarea
            rows={5}
            placeholder="Notas internas sobre este contacto…"
            value={notes}
            disabled={!notesLoaded}
            onChange={(e) => setNotes(e.target.value)}
          />
          <Button
            size="sm"
            variant="secondary"
            className="mt-2"
            disabled={savingNotes || !notesLoaded}
            onClick={() => void saveNotes()}
          >
            {savingNotes ? "Guardando…" : "Guardar notas"}
          </Button>
        </section>
      </div>
    </div>
  );
}

/**
 * Lo que hace el agente ahora mismo, en vivo: esperando su turno (el retraso
 * "humano" configurado), pensando la respuesta, o esperando al cliente.
 */
function AgentActivityLine({ conversation }: { conversation: ConversationDto }) {
  const activity = conversation.agentActivity ?? { state: "idle" as const };
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (activity.state === "idle") return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [activity.state]);

  if (activity.state === "thinking") {
    const secs = Math.max(0, Math.round((now - Date.parse(activity.since)) / 1000));
    return (
      <span className="inline-flex items-center gap-1.5 text-brand" aria-live="polite">
        <span className="relative flex h-2 w-2">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-brand opacity-60" />
          <span className="relative inline-flex h-2 w-2 rounded-full bg-brand" />
        </span>
        Pensando la respuesta… {secs > 2 ? `${secs}s` : ""}
      </span>
    );
  }
  if (activity.state === "waiting") {
    const left = Math.max(0, Math.round((Date.parse(activity.until) - now) / 1000));
    return (
      <span className="inline-flex items-center gap-1.5" aria-live="polite">
        <span className="inline-flex h-2 w-2 animate-pulse rounded-full bg-amber-500" />
        {left > 0 ? `Leyendo · responde en ${left}s` : "Por responder…"}
      </span>
    );
  }
  const waitingClient =
    conversation.lastMessageAt !== null &&
    (conversation.lastInboundAt === null ||
      Date.parse(conversation.lastMessageAt) > Date.parse(conversation.lastInboundAt));
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="inline-flex h-2 w-2 rounded-full bg-emerald-500" />
      {waitingClient ? "Activa · esperando al cliente" : "Activa"}
    </span>
  );
}
