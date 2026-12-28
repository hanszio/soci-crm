"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Bot, Check, ExternalLink, Pencil, Phone, Plane, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { CountryPicker, NationalityBadge } from "@/components/file/country-picker";
import { callingCodeOf, countriesFromPhone, countryFlag, countryName } from "@/lib/countries";
import { formatMoneyCents } from "@/lib/money";
import {
  EXTRA_FIELDS,
  EXTRA_LABEL,
  TREATMENT_LABEL,
  TREATMENT_OPTIONS,
  TRIP_STATUS_LABEL,
  type ExtraField,
} from "@/lib/traveller";
import type { FileEventDto, TravellerDto, TripDto } from "@/lib/types";
import { cn } from "@/lib/utils";

const LANG_LABEL = { es: "Español", en: "Inglés", pt: "Portugués" } as const;

export const EMPTY_TRAVELLER: TravellerDto = {
  treatment: null,
  firstName: null,
  lastName: null,
  nationality: null,
  nationalitySource: null,
  email: null,
  preferredLanguage: null,
  extra: {},
  manualFields: [],
};

type Patch = Record<string, string | null>;

/**
 * 024 — File del pasajero: titular, salud y preferencias, viajes e historial.
 *
 * Compacto en los cajones (Bandeja, Pipeline) y completo en /contacts/[id].
 * El titular lo trae el padre (ya lo carga con el contacto); viajes e
 * historial los pide este panel y se refrescan con `refreshKey`.
 */
export function FilePanel({
  contactId,
  phone,
  traveller,
  onSaved,
  refreshKey = 0,
  full = false,
}: {
  contactId: string;
  phone: string | null;
  traveller: TravellerDto;
  /** Se llama tras guardar, con el titular actualizado. */
  onSaved: (t: TravellerDto) => void;
  refreshKey?: number;
  full?: boolean;
}) {
  const [trips, setTrips] = useState<TripDto[] | null>(null);
  const [history, setHistory] = useState<FileEventDto[]>([]);
  const [error, setError] = useState<string | null>(null);

  const loadFile = useCallback(async () => {
    const res = await fetch(`/api/contacts/${contactId}/file`).catch(() => null);
    if (!res?.ok) return;
    const data = (await res.json()) as { trips: TripDto[]; history: FileEventDto[] };
    setTrips(data.trips);
    setHistory(data.history);
  }, [contactId]);

  useEffect(() => {
    void loadFile();
  }, [loadFile, refreshKey]);

  async function save(patch: Patch): Promise<boolean> {
    setError(null);
    const res = await fetch(`/api/contacts/${contactId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ traveller: patch }),
    }).catch(() => null);
    if (!res?.ok) {
      const body = res ? await res.json().catch(() => null) : null;
      // "traveller.email: Email inválido" → "Email inválido".
      const msg: string = body?.error?.message ?? "No se pudo guardar";
      setError(msg.replace(/^[\w.]+:\s*/, ""));
      return false;
    }
    const data = await res.json();
    onSaved(data.contact?.traveller ?? traveller);
    return true;
  }

  const isAi = (field: string, hasValue: boolean) =>
    hasValue && !traveller.manualFields.includes(field);

  return (
    <section className={cn("border-b", full ? "p-0" : "p-4")} data-testid="file-panel">
      <div className="mb-3 flex items-center justify-between">
        <p className="kicker">File del pasajero</p>
        {!full && (
          <Link
            href={`/contacts/${contactId}`}
            className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-text-3 hover:bg-accent hover:text-foreground"
          >
            Ver completo
            <ExternalLink className="h-3 w-3" />
          </Link>
        )}
      </div>

      {error && <p className="mb-2 text-xs text-danger-text">{error}</p>}

      <dl className="space-y-1.5">
        <SelectRow
          label="Tratamiento"
          value={traveller.treatment}
          options={TREATMENT_OPTIONS.map((t) => ({ value: t, label: TREATMENT_LABEL[t] }))}
          ai={isAi("treatment", Boolean(traveller.treatment))}
          onSave={(v) => save({ treatment: v })}
        />
        <TextRow
          label="Nombres"
          value={traveller.firstName}
          ai={isAi("firstName", Boolean(traveller.firstName))}
          onSave={(v) => save({ firstName: v })}
        />
        <TextRow
          label="Apellidos"
          value={traveller.lastName}
          ai={isAi("lastName", Boolean(traveller.lastName))}
          onSave={(v) => save({ lastName: v })}
        />
        <NationalityRow
          traveller={traveller}
          phone={phone}
          onSave={(code, source) =>
            save(source ? { nationality: code, nationalitySource: source } : { nationality: code })
          }
        />
        <TextRow
          label="Email"
          value={traveller.email}
          type="email"
          ai={isAi("email", Boolean(traveller.email))}
          onSave={(v) => save({ email: v })}
        />
        <SelectRow
          label="Idioma"
          value={traveller.preferredLanguage}
          options={(["es", "en", "pt"] as const).map((l) => ({ value: l, label: LANG_LABEL[l] }))}
          ai={isAi("preferredLanguage", Boolean(traveller.preferredLanguage))}
          onSave={(v) => save({ preferredLanguage: v })}
        />
      </dl>

      <p className="kicker mb-2 mt-4">Salud y preferencias</p>
      <dl className="space-y-1.5">
        {EXTRA_FIELDS.map((f: ExtraField) => (
          <TextRow
            key={f}
            label={EXTRA_LABEL[f]}
            value={traveller.extra[f] ?? null}
            ai={isAi(f, Boolean(traveller.extra[f]))}
            onSave={(v) => save({ [f]: v })}
          />
        ))}
      </dl>

      <p className="kicker mb-2 mt-4">Viajes</p>
      <TripList trips={trips} />

      {history.length > 0 && (
        <>
          <p className="kicker mb-2 mt-4">Historial</p>
          <ol className="space-y-1.5 border-l pl-3 text-xs" data-testid="file-history">
            {(full ? history : history.slice(0, 5)).map((h, i) => (
              <li key={`${h.at}-${i}`} className="relative">
                <span className="absolute -left-[17px] top-1.5 h-2 w-2 rounded-full bg-border" />
                <span className="font-mono text-[10px] text-text-3">{formatDay(h.at)}</span>{" "}
                <span className="text-text-2">{h.text}</span>
                {h.brand && (
                  <span className="ml-1 text-[10px] text-text-3">· {h.brand.name}</span>
                )}
              </li>
            ))}
          </ol>
          {!full && history.length > 5 && (
            <Link href={`/contacts/${contactId}`} className="mt-1 inline-block text-[11px] text-text-3 hover:text-foreground">
              Ver todo el historial ({history.length})
            </Link>
          )}
        </>
      )}
    </section>
  );
}

function formatDay(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleDateString("es", { day: "2-digit", month: "short", year: "2-digit" });
}

function formatTripDates(t: TripDto): string {
  const fmt = (s: string) =>
    new Date(`${s}T12:00:00Z`).toLocaleDateString("es", {
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    });
  return t.endDate && t.endDate !== t.startDate
    ? `${fmt(t.startDate)} – ${fmt(t.endDate)}`
    : fmt(t.startDate);
}

function TripList({ trips }: { trips: TripDto[] | null }) {
  if (trips === null) return <p className="text-xs text-text-3">Cargando…</p>;
  if (trips.length === 0) {
    return (
      <p className="text-xs leading-relaxed text-text-3">
        Aún sin viajes. Cuando un trato se gana con fecha de servicio, el viaje queda aquí.
      </p>
    );
  }
  return (
    <ul className="space-y-2" data-testid="file-trips">
      {trips.map((t) => {
        const money =
          t.amountCents !== undefined && t.currency
            ? formatMoneyCents(t.amountCents, t.currency)
            : null;
        return (
          <li key={t.id} className="rounded-md border p-2 text-xs">
            <div className="flex items-start justify-between gap-2">
              <span className="flex items-center gap-1.5 font-medium">
                <Plane className="h-3.5 w-3.5 shrink-0 text-text-3" />
                {t.title ?? "Viaje"}
              </span>
              <Badge
                variant={
                  t.status === "realizado" ? "success" : t.status === "cancelado" ? "secondary" : "default"
                }
                className="px-2 py-0 text-[10px]"
              >
                {TRIP_STATUS_LABEL[t.status]}
              </Badge>
            </div>
            <p className="mt-1 text-text-3">
              {formatTripDates(t)}
              {t.pax ? ` · ${t.pax} pax` : ""}
              {money ? ` · ${money}` : ""}
            </p>
            {t.brand && (
              <p className="mt-0.5 flex items-center gap-1 text-[10px] text-text-3">
                <span
                  className="inline-block h-2 w-2 rounded-full"
                  style={{ background: t.brand.color ?? "var(--text-3)" }}
                />
                {t.brand.name}
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function AiMark({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <span title="Lo anotó el agente" className="ml-1 inline-flex shrink-0 text-text-3">
      <Bot className="h-3 w-3" aria-label="Lo anotó el agente" />
    </span>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="group flex items-start gap-2 text-xs">
      <dt className="w-[38%] shrink-0 pt-1 text-text-3">{label}</dt>
      <dd className="flex min-w-0 flex-1 items-start gap-1">{children}</dd>
    </div>
  );
}

function TextRow({
  label,
  value,
  ai,
  type = "text",
  onSave,
}: {
  label: string;
  value: string | null;
  ai: boolean;
  type?: string;
  onSave: (v: string | null) => Promise<boolean>;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");

  async function confirm() {
    const next = draft.trim() || null;
    if (next === value) {
      setEditing(false);
      return;
    }
    if (await onSave(next)) setEditing(false);
  }

  return (
    <Row label={label}>
      {editing ? (
        <>
          <Input
            autoFocus
            type={type}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void confirm();
              if (e.key === "Escape") setEditing(false);
            }}
            className="h-7 py-0 text-xs"
            aria-label={label}
          />
          <IconButton label="Guardar" onClick={() => void confirm()}>
            <Check className="h-3.5 w-3.5" />
          </IconButton>
          <IconButton label="Cancelar" onClick={() => setEditing(false)}>
            <X className="h-3.5 w-3.5" />
          </IconButton>
        </>
      ) : (
        <button
          onClick={() => {
            setDraft(value ?? "");
            setEditing(true);
          }}
          className="flex min-w-0 flex-1 items-center break-words rounded px-1 py-1 text-left hover:bg-accent"
          aria-label={`Editar ${label}`}
        >
          {value ? <span className="min-w-0 break-words">{value}</span> : <Empty />}
          <AiMark show={ai} />
          <Pencil className="ml-auto h-3 w-3 shrink-0 text-text-3 opacity-0 group-hover:opacity-100" />
        </button>
      )}
    </Row>
  );
}

function SelectRow({
  label,
  value,
  options,
  ai,
  onSave,
}: {
  label: string;
  value: string | null;
  options: { value: string; label: string }[];
  ai: boolean;
  onSave: (v: string | null) => Promise<boolean>;
}) {
  return (
    <Row label={label}>
      <select
        value={value ?? ""}
        onChange={(e) => void onSave(e.target.value || null)}
        aria-label={label}
        className="h-7 min-w-0 flex-1 rounded border-0 bg-transparent px-1 text-xs hover:bg-accent focus:bg-background focus:ring-1 focus:ring-brand"
      >
        <option value="">—</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <AiMark show={ai} />
    </Row>
  );
}

function NationalityRow({
  traveller,
  phone,
  onSave,
}: {
  traveller: TravellerDto;
  phone: string | null;
  onSave: (code: string | null, source?: "telefono") => Promise<boolean>;
}) {
  const [editing, setEditing] = useState(false);
  const code = traveller.nationality;
  const suggestions = code ? [] : countriesFromPhone(phone);
  const prefix = callingCodeOf(phone);
  const sourceLabel =
    traveller.nationalitySource === "cliente"
      ? "Lo dijo el cliente (anotado por el agente)"
      : traveller.nationalitySource === "telefono"
        ? "Sugerido por el teléfono"
        : null;

  return (
    <Row label="Nacionalidad">
      {editing ? (
        <div className="flex w-full items-start gap-1">
          <CountryPicker
            value={code}
            onSelect={async (c) => {
              if (await onSave(c)) setEditing(false);
            }}
            onCancel={() => setEditing(false)}
          />
          <IconButton label="Cancelar" onClick={() => setEditing(false)}>
            <X className="h-3.5 w-3.5" />
          </IconButton>
        </div>
      ) : (
        <div className="min-w-0 flex-1">
          <button
            onClick={() => setEditing(true)}
            className="flex w-full items-center rounded px-1 py-1 text-left hover:bg-accent"
            aria-label="Editar Nacionalidad"
          >
            {code ? <NationalityBadge code={code} /> : <Empty />}
            {traveller.nationalitySource === "cliente" && (
              <span title={sourceLabel ?? undefined} className="ml-1 inline-flex text-text-3">
                <Bot className="h-3 w-3" aria-label={sourceLabel ?? undefined} />
              </span>
            )}
            {traveller.nationalitySource === "telefono" && (
              <span title={sourceLabel ?? undefined} className="ml-1 inline-flex text-text-3">
                <Phone className="h-3 w-3" aria-label={sourceLabel ?? undefined} />
              </span>
            )}
            <Pencil className="ml-auto h-3 w-3 shrink-0 text-text-3 opacity-0 group-hover:opacity-100" />
          </button>
          {suggestions.length > 0 && (
            <div className="mt-1 flex flex-wrap items-center gap-1 text-[11px] text-text-3">
              <span>¿Por el +{prefix}?</span>
              {suggestions.map((s) => (
                <button
                  key={s}
                  onClick={() => void onSave(s, "telefono")}
                  className="rounded-full border px-2 py-0.5 hover:bg-accent hover:text-foreground"
                >
                  {countryFlag(s)} {countryName(s)}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </Row>
  );
}

function Empty() {
  return <span className="text-text-3">—</span>;
}

function IconButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      aria-label={label}
      className="rounded p-1 text-text-3 hover:bg-accent hover:text-foreground"
    >
      {children}
    </button>
  );
}
