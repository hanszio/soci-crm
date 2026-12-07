"use client";

import { useCallback, useEffect, useId, useState } from "react";
import { Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/**
 * 025 — Fechas y datos del servicio vendido. Lo usan el cajón del trato y la
 * pantalla de Operaciones: se carga solo a partir del id del lead.
 */

type ServiceResponse = {
  lead: {
    service: {
      startDate: string | null;
      endDate: string | null;
      details: Record<string, unknown> | null;
    };
  };
};

/** `original` conserva el tipo (número, objeto…) de un dato que no se tocó. */
type Row = { key: string; value: string; original?: unknown };

function asText(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value);
}

function toDetails(rows: Row[]): Record<string, unknown> | null {
  const entries = rows
    .filter((r) => r.key.trim() && r.value.trim())
    .map((r): [string, unknown] => [
      r.key.trim(),
      r.original !== undefined && asText(r.original) === r.value ? r.original : r.value,
    ]);
  return entries.length > 0 ? Object.fromEntries(entries) : null;
}

export function ServiceForm({
  leadId,
  onSaved,
}: {
  leadId: string;
  onSaved?: () => void;
}) {
  const id = useId();
  const [loaded, setLoaded] = useState(false);
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [rows, setRows] = useState<Row[]>([]);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/pipeline/leads/${leadId}`).catch(() => null);
    const data = res?.ok
      ? ((await res.json().catch(() => null)) as ServiceResponse | null)
      : null;
    if (!data) {
      setStatus({ ok: false, text: "No se pudieron cargar los datos del servicio." });
      return;
    }
    const { startDate, endDate, details } = data.lead.service;
    setStart(startDate ?? "");
    setEnd(endDate ?? "");
    setRows(
      Object.entries(details ?? {}).map(([key, original]) => ({
        key,
        value: asText(original),
        original,
      }))
    );
    setLoaded(true);
  }, [leadId]);

  useEffect(() => {
    void load();
  }, [load]);

  const badDates = Boolean(start && end && end < start);

  function editRow(index: number, patch: Partial<Row>) {
    setStatus(null);
    setRows((prev) => prev.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setStatus(null);
    const res = await fetch(`/api/pipeline/leads/${leadId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        serviceStartDate: start || null,
        serviceEndDate: end || null,
        serviceDetails: toDetails(rows),
      }),
    }).catch(() => null);
    setSaving(false);
    if (!res?.ok) {
      const error = (await res?.json().catch(() => null)) as {
        error?: { message?: string };
      } | null;
      setStatus({ ok: false, text: error?.error?.message ?? "No se pudo guardar." });
      return;
    }
    setStatus({ ok: true, text: "Guardado." });
    onSaved?.();
  }

  if (!loaded) {
    return <p className="text-xs text-text-3">{status?.text ?? "Cargando…"}</p>;
  }

  return (
    <form onSubmit={save} className="space-y-2.5" data-testid="service-form">
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1">
          <Label htmlFor={`${id}-start`}>Inicio</Label>
          <Input
            id={`${id}-start`}
            type="date"
            value={start}
            onChange={(e) => {
              setStatus(null);
              setStart(e.target.value);
            }}
            className="h-8 text-sm"
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${id}-end`}>Fin</Label>
          <Input
            id={`${id}-end`}
            type="date"
            value={end}
            min={start || undefined}
            onChange={(e) => {
              setStatus(null);
              setEnd(e.target.value);
            }}
            className="h-8 text-sm"
          />
        </div>
      </div>

      {rows.map((row, i) => (
        <div key={i} className="flex items-center gap-1.5">
          <Input
            value={row.key}
            onChange={(e) => editRow(i, { key: e.target.value })}
            placeholder="Dato"
            aria-label={`Nombre del dato ${i + 1}`}
            className="h-8 w-2/5 text-sm"
          />
          <Input
            value={row.value}
            onChange={(e) => editRow(i, { value: e.target.value })}
            placeholder="Valor"
            aria-label={`Valor del dato ${i + 1}`}
            className="h-8 flex-1 text-sm"
          />
          <button
            type="button"
            onClick={() => {
              setStatus(null);
              setRows((prev) => prev.filter((_, j) => j !== i));
            }}
            aria-label={`Quitar el dato ${i + 1}`}
            className="rounded p-1 text-text-3 hover:bg-accent hover:text-foreground"
          >
            <X className="h-4 w-4" strokeWidth={1.7} />
          </button>
        </div>
      ))}

      {badDates && (
        <p className="text-xs text-danger-text">
          El fin del servicio no puede ser antes del inicio.
        </p>
      )}

      <div className="flex flex-wrap items-center gap-1.5">
        <Button type="submit" size="sm" disabled={saving || badDates}>
          {saving ? "Guardando…" : "Guardar servicio"}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => setRows((prev) => [...prev, { key: "", value: "" }])}
        >
          <Plus className="h-3.5 w-3.5" /> Añadir dato
        </Button>
        {status && (
          <span
            role="status"
            className={status.ok ? "text-xs text-success-text" : "text-xs text-danger-text"}
          >
            {status.text}
          </span>
        )}
      </div>
    </form>
  );
}
