"use client";

import { useEffect, useState } from "react";
import {
  API,
  CAP_WARNING,
  ErrorText,
  errorText,
  jsonInit,
  PageFrame,
  REASONS,
  RECIPIENT_STATUS,
  request,
  selectClass,
  Stat,
  StatusBadge,
  type CampaignDetailDto,
  type RecipientDto,
} from "@/components/campaigns/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useCachedJson } from "@/lib/client-cache";
import type { WaWebRecipientStatus } from "@/lib/db/schema";

const PAGE = 50;

/** En pantalla solo se ven las 4 últimas cifras. */
const mask = (phone: string) => `•••• ${phone.slice(-4)}`;

const time = (iso: string) =>
  new Date(iso).toLocaleString("es", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

export function CampaignDetail({ campaign }: { campaign: CampaignDetailDto }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const { status, counts } = campaign;
  const done = campaign.sent + campaign.failed + campaign.skipped;
  const open = status === "activa" || status === "pausada";

  async function act(action: "pause" | "resume" | "cancel") {
    setBusy(true);
    setError(null);
    try {
      await request(`${API}/${campaign.id}/state`, jsonInit("POST", { action }));
      setCancelling(false);
    } catch (err) {
      setError(errorText(err));
    }
    setBusy(false);
  }

  return (
    <PageFrame
      title={campaign.name}
      back
      actions={
        <>
          <StatusBadge status={status} />
          {status === "activa" && (
            <Button variant="outline" size="sm" onClick={() => act("pause")} disabled={busy}>
              Pausar
            </Button>
          )}
          {status === "pausada" && (
            <Button size="sm" onClick={() => act("resume")} disabled={busy}>
              Reanudar
            </Button>
          )}
          {open &&
            (cancelling ? (
              <>
                <span className="text-sm">¿Cancelar? No se puede deshacer.</span>
                <Button variant="destructive" size="sm" onClick={() => act("cancel")} disabled={busy}>
                  Sí, cancelar
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setCancelling(false)}>
                  No
                </Button>
              </>
            ) : (
              <Button variant="ghost" size="sm" onClick={() => setCancelling(true)}>
                Cancelar campaña
              </Button>
            ))}
        </>
      }
    >
      <ErrorText>{error}</ErrorText>
      {status === "pausada" && campaign.consecutiveFailures >= 3 && (
        <p role="alert" className="rounded-md border border-warning-soft bg-warning-tint p-3 text-sm text-warning-text">
          Se pausó sola tras 3 fallos seguidos. Revisa que WhatsApp Web siga conectado antes de reanudar.
        </p>
      )}
      {open && campaign.dailyCap > 40 && (
        <p className="rounded-md border border-danger-soft bg-danger-tint p-3 text-sm text-danger-text">
          Tope de {campaign.dailyCap} por día. {CAP_WARNING}
        </p>
      )}
      {open && (
        <p className="rounded-md border border-info-soft bg-info-tint p-3 text-sm text-info-text">
          Abre WhatsApp Web con la extensión, pestaña Campañas, y pulsa Ejecutar. Envía de {campaign.windowStartHour}:00 a{" "}
          {campaign.windowEndHour}:00 (hora de {campaign.timezone}).
        </p>
      )}

      <Card>
        <CardContent className="space-y-3 pt-5">
          <div className="flex items-baseline justify-between text-sm">
            <span className="font-semibold">Progreso</span>
            <span className="tabular-nums text-muted-foreground">
              {campaign.sent} enviados de {campaign.total}
            </span>
          </div>
          <div
            role="progressbar"
            aria-label="Progreso de la campaña"
            aria-valuemin={0}
            aria-valuemax={campaign.total}
            aria-valuenow={done}
            className="h-2 overflow-hidden rounded-full bg-accent"
          >
            <div className="h-full bg-brand" style={{ width: `${campaign.total ? (done / campaign.total) * 100 : 0}%` }} />
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat label="Enviados" value={campaign.sent} />
            <Stat label="Por enviar" value={counts.pendiente + counts.en_curso} />
            <Stat label="Fallidos" value={campaign.failed} />
            <Stat label="Omitidos" value={campaign.skipped} />
          </div>
        </CardContent>
      </Card>

      <Recipients campaign={campaign} />
    </PageFrame>
  );
}

function Recipients({ campaign }: { campaign: CampaignDetailDto }) {
  const [filter, setFilter] = useState<WaWebRecipientStatus | "">("");
  const [offset, setOffset] = useState(0);
  const query = new URLSearchParams({ limit: String(PAGE), offset: String(offset), ...(filter ? { status: filter } : {}) });
  const { data, refresh } = useCachedJson<{ recipients: RecipientDto[] }>(`${API}/${campaign.id}/recipients?${query}`);
  const rows = data?.recipients;

  useEffect(() => {
    if (campaign.status !== "activa") return;
    const timer = setInterval(() => void refresh(), 10_000);
    return () => clearInterval(timer);
  }, [campaign.status, refresh]);

  return (
    <Card>
      <div className="flex flex-wrap items-center gap-3 px-4 py-3">
        <h3 className="text-sm font-semibold">Destinatarios</h3>
        <select
          aria-label="Filtrar por estado"
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value as WaWebRecipientStatus | "");
            setOffset(0);
          }}
          className={`${selectClass} ml-auto`}
        >
          <option value="">Todos</option>
          {Object.entries(RECIPIENT_STATUS).map(([value, s]) => (
            <option key={value} value={value}>
              {s.label} ({campaign.counts[value as WaWebRecipientStatus]})
            </option>
          ))}
        </select>
      </div>
      <div className="overflow-x-auto border-t">
        <table className="w-full text-sm">
          <thead className="kicker text-left">
            <tr>
              {["Teléfono", "Nombre", "Estado", "Motivo", "Hora"].map((h) => (
                <th key={h} className="px-4 py-2 font-medium">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows?.map((r) => (
              <tr key={r.id} className="border-t">
                <td className="whitespace-nowrap px-4 py-2 font-mono text-xs">{mask(r.phone)}</td>
                <td className="px-4 py-2">{r.name ?? "—"}</td>
                <td className="px-4 py-2">
                  <Badge variant={RECIPIENT_STATUS[r.status].variant}>{RECIPIENT_STATUS[r.status].label}</Badge>
                </td>
                <td className="px-4 py-2 text-muted-foreground">{r.reason ? REASONS[r.reason] : "—"}</td>
                <td className="whitespace-nowrap px-4 py-2 text-muted-foreground">{r.sentAt ? time(r.sentAt) : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows && <p className="p-4 text-sm text-muted-foreground">Cargando…</p>}
        {rows?.length === 0 && <p className="p-4 text-sm text-muted-foreground">No hay destinatarios en este estado.</p>}
      </div>
      {(offset > 0 || rows?.length === PAGE) && (
        <div className="flex justify-end gap-2 border-t px-4 py-3">
          <Button variant="outline" size="sm" disabled={offset === 0} onClick={() => setOffset(offset - PAGE)}>
            Anterior
          </Button>
          <Button variant="outline" size="sm" disabled={rows?.length !== PAGE} onClick={() => setOffset(offset + PAGE)}>
            Siguiente
          </Button>
        </div>
      )}
    </Card>
  );
}
