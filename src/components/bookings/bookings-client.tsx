"use client";

import { useCallback, useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useEvents } from "@/components/use-events";
import { cn } from "@/lib/utils";
import { BookingsCalendar } from "./bookings-calendar";
import { BrandFilter, useBrandFilter, useBrands } from "@/components/brand-picker";
import {
  NationalityFilter,
  countNationalities,
  useNationalityFilter,
} from "@/components/nationality-filter";
import {
  CALENDAR_VIEWS,
  dayIsoInTz,
  formatMinutes,
  isIsoDate,
  periodTitle,
  shiftPeriod,
  wallTimeToUtc,
  type CalendarView,
  type WeeklyHours,
} from "./calendar-time";
import { MODALITY_LABEL, STATUS_LABEL, type Booking, type Slot } from "./types";

/** 015 — Citas: lo agendado por el operador y por la IA, con sus acciones. */

const VIEW_LABEL: Record<CalendarView, string> = {
  lista: "Lista",
  dia: "Día",
  semana: "Semana",
  mes: "Mes",
};

type AgendaSettings = {
  timezone: string;
  weeklyHours: WeeklyHours;
  modalities: Booking["modality"][];
  slotMinutes: number;
};

type Contact = { id: string; name: string };

type Act = (id: string, body: unknown) => Promise<boolean>;

function fallbackTimezone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

async function errorMessage(res: Response | null, fallback: string): Promise<string> {
  const data = (await res?.json().catch(() => null)) as {
    error?: { message?: string };
  } | null;
  return data?.error?.message ?? fallback;
}

export function BookingsClient() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();

  const [allBookings, setAllBookings] = useState<Booking[] | null>(null);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [settings, setSettings] = useState<AgendaSettings | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rescheduling, setRescheduling] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [slotAt, setSlotAt] = useState<{ day: string; minutes: number } | null>(null);
  const [showCancelled, setShowCancelled] = useState(false);
  // 024 — Filtros de marca y nacionalidad (los bloqueos se ven siempre).
  const { brands, multi } = useBrands();
  const brandFilter = useBrandFilter(brands);
  const natFilter = useNationalityFilter();

  const timezone = settings?.timezone ?? fallbackTimezone();
  const today = dayIsoInTz(new Date(), timezone);

  // La vista y la fecha viven en la URL: recargar o compartir el enlace abre
  // la agenda donde estaba.
  const viewParam = params.get("vista");
  const view: CalendarView = CALENDAR_VIEWS.includes(viewParam as CalendarView)
    ? (viewParam as CalendarView)
    : "semana";
  const dateParam = params.get("fecha");
  const day = isIsoDate(dateParam) ? dateParam : today;

  const navigate = useCallback(
    (next: { vista?: CalendarView; fecha?: string | null }) => {
      const q = new URLSearchParams(params.toString());
      if (next.vista) q.set("vista", next.vista);
      if (next.fecha === null) q.delete("fecha");
      else if (next.fecha) q.set("fecha", next.fecha);
      router.replace(`${pathname}?${q.toString()}`, { scroll: false });
    },
    [params, pathname, router]
  );

  // En el celular una semana de 7 columnas no cabe: sin vista elegida, arranca en Día.
  useEffect(() => {
    if (!viewParam && window.matchMedia("(max-width: 639px)").matches) {
      navigate({ vista: "dia" });
    }
  }, [viewParam, navigate]);

  // La agenda cambia también cuando agenda la IA: SSE mantiene la vista viva.
  useEvents({ onBookingUpdated: () => void refresh() });

  async function refresh() {
    const [list, avail] = await Promise.all([
      fetch("/api/bookings").catch(() => null),
      fetch("/api/calendar/availability").catch(() => null),
    ]);
    if (list?.ok) {
      const data = (await list.json()) as { bookings: Booking[] };
      setAllBookings(data.bookings);
    } else {
      // Si la lista falla, se muestra vacía en vez de colgarse en "Cargando…".
      setAllBookings((prev) => prev ?? []);
    }
    if (avail?.ok) {
      const data = (await avail.json()) as { slots: Slot[] };
      setSlots(data.slots.slice(0, 12));
    }
  }

  useEffect(() => {
    void refresh();
    void (async () => {
      const res = await fetch("/api/calendar/settings").catch(() => null);
      if (!res?.ok) return;
      const data = (await res.json()) as { settings: AgendaSettings };
      setSettings(data.settings);
    })();
    // Solo al montar: después refrescan SSE y las acciones.
  }, []);

  const act: Act = async (id, body) => {
    setBusy(id);
    setError(null);
    const res = await fetch(`/api/bookings/${id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }).catch(() => null);
    setBusy(null);
    if (!res?.ok) {
      setError(await errorMessage(res, "No se pudo completar la acción"));
      return false;
    }
    setRescheduling(null);
    await refresh();
    return true;
  };

  async function create(body: unknown, fallback: string): Promise<boolean> {
    setError(null);
    const res = await fetch("/api/bookings", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }).catch(() => null);
    if (res?.status !== 201) {
      setError(await errorMessage(res, fallback));
      return false;
    }
    await refresh();
    return true;
  }

  if (!allBookings) return <p className="text-sm text-text-3">Cargando…</p>;
  const sessions = allBookings.filter((b) => b.kind === "session" && brandFilter.visible(b.brandId));
  const natCounts = countNationalities(sessions.map((b) => b.contact?.nationality));
  const bookings = allBookings.filter(
    (b) =>
      b.kind === "block" ||
      (brandFilter.visible(b.brandId) && natFilter.visible(b.contact?.nationality))
  );

  const selected = bookings.find((b) => b.id === selectedId) ?? null;
  const cardProps = { busy, slots, rescheduling, setRescheduling, act };

  return (
    <>
    <div className="space-y-4">
      {/* Barra: vista + navegación del período */}
      <div className="flex flex-wrap items-center gap-2">
        <div role="tablist" aria-label="Vista de la agenda" className="inline-flex rounded-md border p-0.5">
          {CALENDAR_VIEWS.map((v) => (
            <button
              key={v}
              role="tab"
              type="button"
              aria-selected={view === v}
              onClick={() => navigate({ vista: v })}
              className={cn(
                "rounded-sm px-3 py-1 text-sm",
                view === v ? "bg-brand text-brand-fg" : "text-text-2 hover:bg-accent"
              )}
            >
              {VIEW_LABEL[v]}
            </button>
          ))}
        </div>

        {view !== "lista" && (
          <>
            <div className="flex items-center gap-1">
              <Button size="sm" variant="secondary" onClick={() => navigate({ fecha: null })} disabled={day === today}>
                Hoy
              </Button>
              <button
                type="button"
                aria-label="Período anterior"
                onClick={() => navigate({ fecha: shiftPeriod(view, day, -1) })}
                className="rounded p-1.5 text-text-2 hover:bg-accent"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                aria-label="Período siguiente"
                onClick={() => navigate({ fecha: shiftPeriod(view, day, 1) })}
                className="rounded p-1.5 text-text-2 hover:bg-accent"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
            <h3 className="text-[15px] font-semibold">{periodTitle(view, day)}</h3>
            <label className="ml-auto flex items-center gap-1.5 text-sm text-text-3">
              <input
                type="checkbox"
                checked={showCancelled}
                onChange={(e) => setShowCancelled(e.target.checked)}
              />
              Mostrar canceladas
            </label>
          </>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {multi && brands && (
          <BrandFilter brands={brands} selected={brandFilter.selected} onToggle={brandFilter.toggle} />
        )}
        <NationalityFilter
          counts={natCounts}
          selected={natFilter.selected}
          onToggle={natFilter.toggle}
          onClear={natFilter.clear}
        />
      </div>

      {error && <p className="text-sm text-destructive">{error}</p>}

      {view === "lista" ? (
        <ListView bookings={bookings} create={create} {...cardProps} />
      ) : (
        <>
          <BookingsCalendar
            view={view}
            day={day}
            timezone={timezone}
            hours={settings?.weeklyHours ?? {}}
            bookings={bookings}
            showCancelled={showCancelled}
            onSelectBooking={(b) => {
              setSlotAt(null);
              setRescheduling(null);
              setSelectedId(b.id);
            }}
            onSelectSlot={(d, minutes) => {
              setSelectedId(null);
              setSlotAt({ day: d, minutes });
            }}
            onSelectDay={(d) => navigate({ vista: "dia", fecha: d })}
          />
          <p className="text-xs text-text-3">
            Horas en {timezone}. Pulsa un hueco para agendar o bloquear; pulsa una cita para ver sus acciones.
          </p>
        </>
      )}
    </div>

      {/* Los paneles van fuera del `space-y-4`: su margen desplazaría un `fixed`. */}
      {selected && (
        <SidePanel title="Cita" onClose={() => setSelectedId(null)}>
          <BookingCard booking={selected} {...cardProps} />
        </SidePanel>
      )}

      {slotAt && (
        <SidePanel title="Nuevo en la agenda" onClose={() => setSlotAt(null)}>
          <SlotForm
            day={slotAt.day}
            minutes={slotAt.minutes}
            timezone={timezone}
            settings={settings}
            create={create}
            onDone={() => setSlotAt(null)}
          />
        </SidePanel>
      )}
    </>
  );
}

type CardProps = {
  busy: string | null;
  slots: Slot[];
  rescheduling: string | null;
  setRescheduling: (fn: (r: string | null) => string | null) => void;
  act: Act;
};

function ListView({
  bookings,
  create,
  ...cardProps
}: CardProps & {
  bookings: Booking[];
  create: (body: unknown, fallback: string) => Promise<boolean>;
}) {
  const [blockStart, setBlockStart] = useState("");
  const [blockMinutes, setBlockMinutes] = useState(60);

  async function createBlock() {
    if (!blockStart) return;
    const ok = await create(
      {
        kind: "block",
        // El input datetime-local da hora local del navegador.
        startUtc: new Date(blockStart).toISOString(),
        durationMinutes: blockMinutes,
      },
      "No se pudo bloquear ese rango"
    );
    if (ok) setBlockStart("");
  }

  return (
    <div className="space-y-6">
      <section className="space-y-2">
        <h3 className="text-sm font-semibold">Bloquear un rango</h3>
        <p className="text-sm text-text-3">
          Para compromisos que viven fuera del CRM: ese tiempo deja de
          ofrecerse.
        </p>
        <div className="flex flex-wrap items-end gap-2">
          <div className="space-y-1.5">
            <Label htmlFor="block-start">Inicio</Label>
            <Input
              id="block-start"
              type="datetime-local"
              value={blockStart}
              onChange={(e) => setBlockStart(e.target.value)}
              className="w-56"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="block-min">Minutos</Label>
            <Input
              id="block-min"
              type="number"
              min={10}
              max={480}
              value={blockMinutes}
              onChange={(e) => setBlockMinutes(Number(e.target.value))}
              className="w-24"
            />
          </div>
          <Button variant="secondary" onClick={createBlock} disabled={!blockStart}>
            Bloquear
          </Button>
        </div>
      </section>

      <section className="space-y-2">
        <h3 className="text-sm font-semibold">
          Citas <span className="text-text-3">({bookings.length})</span>
        </h3>
        {bookings.length === 0 && (
          <p className="text-sm text-text-3">
            Todavía no hay nada agendado. Configura tu horario en Ajustes →
            Agenda para empezar a recibir citas.
          </p>
        )}
        <ul className="divide-y rounded-md border">
          {bookings.map((b) => (
            <li key={b.id} className="p-3">
              <BookingCard booking={b} {...cardProps} />
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function BookingCard({
  booking: b,
  busy,
  slots,
  rescheduling,
  setRescheduling,
  act,
}: CardProps & { booking: Booking }) {
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">
          {b.weekday} {b.date} · {b.time}
        </span>
        <span className="text-xs text-text-3">{b.durationMinutes} min</span>
        <Badge variant={b.status === "cancelada" ? "secondary" : "default"}>
          {STATUS_LABEL[b.status]}
        </Badge>
        {b.kind === "block" ? (
          <Badge variant="secondary">Bloqueo</Badge>
        ) : (
          <>
            <Badge variant="secondary">{MODALITY_LABEL[b.modality]}</Badge>
            <Badge variant="secondary">{b.source === "ai" ? "Agendó la IA" : "Manual"}</Badge>
          </>
        )}
        {b.isTest && <Badge variant="secondary">Prueba</Badge>}
        {b.linkPending && b.modality === "videollamada" && b.status !== "cancelada" && (
          <Badge variant="secondary">Sin enlace</Badge>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3 text-sm text-text-3">
        {b.contact && <span>{b.contact.name}</span>}
        {b.meetingLink && (
          <a
            href={b.meetingLink}
            target="_blank"
            rel="noreferrer noopener"
            className="text-brand-text hover:underline"
          >
            Enlace de la reunión
          </a>
        )}
        {b.notes && <span>{b.notes}</span>}
      </div>

      {/* El proveedor falló al crear la reunión. La cita existe; lo único que
          falta es el enlace, y se reintenta desde aquí — sin esto, un hipo del
          proveedor sería una pérdida silenciosa. */}
      {b.linkPending && b.status !== "cancelada" && (
        <div className="flex flex-wrap items-center gap-2 rounded-sm bg-subtle p-2">
          <span className="text-sm text-text-2">
            Esta cita quedó sin enlace: el proveedor no respondió.
          </span>
          <Button
            size="sm"
            variant="secondary"
            disabled={busy === b.id}
            onClick={() => act(b.id, { action: "retry_link" })}
          >
            Reintentar enlace
          </Button>
        </div>
      )}

      {b.status === "agendada" && (
        <div className="flex flex-wrap gap-2">
          {/* Un bloqueo no se "realiza" ni tiene quien falte: solo se mueve o se quita. */}
          <Button
            size="sm"
            variant="secondary"
            disabled={busy === b.id}
            onClick={() => setRescheduling((r) => (r === b.id ? null : b.id))}
          >
            Reprogramar
          </Button>
          {b.kind === "session" && (
            <>
              <Button
                size="sm"
                variant="secondary"
                disabled={busy === b.id}
                onClick={() => act(b.id, { action: "status", status: "realizada" })}
              >
                Realizada
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={busy === b.id}
                onClick={() => act(b.id, { action: "status", status: "no_show" })}
              >
                No asistió
              </Button>
            </>
          )}
          <Button
            size="sm"
            variant="ghost"
            disabled={busy === b.id}
            onClick={() => act(b.id, { action: "cancel" })}
          >
            {b.kind === "block" ? "Quitar bloqueo" : "Cancelar"}
          </Button>
        </div>
      )}

      {rescheduling === b.id && (
        <div className="space-y-1 rounded-sm bg-subtle p-2">
          {slots.length === 0 && (
            <p className="text-sm text-text-3">No hay huecos libres para mover esta cita.</p>
          )}
          {slots.map((s) => (
            <button
              key={s.startUtc}
              type="button"
              disabled={busy === b.id}
              onClick={() => act(b.id, { action: "reschedule", startUtc: s.startUtc })}
              className="block w-full rounded-sm px-2 py-1 text-left text-sm hover:bg-accent"
            >
              {s.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function SidePanel({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  // Escape cierra, igual que el cajón del pipeline.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <>
      <button
        aria-label={`Cerrar: ${title}`}
        tabIndex={-1}
        onClick={onClose}
        className="fixed inset-0 z-40 bg-overlay"
      />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="fixed inset-y-0 right-0 z-50 flex w-[min(380px,92vw)] flex-col border-l bg-background shadow-pop"
      >
        <header className="flex items-center justify-between border-b px-4 py-3">
          <h3 className="kicker text-text-2">{title}</h3>
          <button
            onClick={onClose}
            aria-label={`Cerrar: ${title}`}
            className="rounded p-1 text-text-3 hover:bg-accent hover:text-foreground"
          >
            <X className="h-4 w-4" strokeWidth={1.7} />
          </button>
        </header>
        <div className="flex-1 overflow-y-auto p-4">{children}</div>
      </aside>
    </>
  );
}

function SlotForm({
  day,
  minutes,
  timezone,
  settings,
  create,
  onDone,
}: {
  day: string;
  minutes: number;
  timezone: string;
  settings: AgendaSettings | null;
  create: (body: unknown, fallback: string) => Promise<boolean>;
  onDone: () => void;
}) {
  const [mode, setMode] = useState<"cita" | "bloqueo">("cita");
  const [contacts, setContacts] = useState<Contact[] | null>(null);
  const [contactId, setContactId] = useState("");
  const [query, setQuery] = useState("");
  const modalities = settings?.modalities?.length
    ? settings.modalities
    : (["presencial", "llamada", "videollamada"] as Booking["modality"][]);
  const [modality, setModality] = useState<Booking["modality"]>(modalities[0]!);
  const [notes, setNotes] = useState("");
  const [blockMinutes, setBlockMinutes] = useState(60);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void (async () => {
      const res = await fetch("/api/contacts").catch(() => null);
      if (!res?.ok) return setContacts([]);
      const data = (await res.json()) as { contacts: Contact[] };
      setContacts(data.contacts);
    })();
  }, []);

  const startUtc = wallTimeToUtc(day, minutes, timezone);
  const filtered = (contacts ?? []).filter((c) =>
    c.name.toLowerCase().includes(query.trim().toLowerCase())
  );

  async function submit() {
    setSaving(true);
    const ok =
      mode === "cita"
        ? await create(
            { kind: "session", contactId, startUtc, modality, notes: notes.trim() || null },
            "No se pudo agendar en ese horario"
          )
        : await create(
            { kind: "block", startUtc, durationMinutes: blockMinutes, notes: notes.trim() || null },
            "No se pudo bloquear ese rango"
          );
    setSaving(false);
    if (ok) onDone();
  }

  return (
    <div className="space-y-4">
      <p className="text-sm font-medium">
        {periodTitle("dia", day)} · {formatMinutes(minutes)}
      </p>

      <div className="inline-flex rounded-md border p-0.5">
        {(["cita", "bloqueo"] as const).map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => setMode(m)}
            className={cn(
              "rounded-sm px-3 py-1 text-sm",
              mode === m ? "bg-brand text-brand-fg" : "text-text-2 hover:bg-accent"
            )}
          >
            {m === "cita" ? "Agendar cita" : "Bloquear"}
          </button>
        ))}
      </div>

      {mode === "cita" ? (
        <>
          <div className="space-y-1.5">
            <Label htmlFor="slot-contact-q">Contacto</Label>
            <Input
              id="slot-contact-q"
              placeholder="Buscar por nombre…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <div className="max-h-48 overflow-y-auto rounded-md border">
              {contacts === null && <p className="p-2 text-sm text-text-3">Cargando…</p>}
              {contacts !== null && filtered.length === 0 && (
                <p className="p-2 text-sm text-text-3">Sin contactos que coincidan.</p>
              )}
              {filtered.slice(0, 50).map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setContactId(c.id)}
                  className={cn(
                    "block w-full px-2 py-1.5 text-left text-sm hover:bg-accent",
                    contactId === c.id && "bg-brand-tint text-brand-text"
                  )}
                >
                  {c.name}
                </button>
              ))}
            </div>
          </div>
          <div className="space-y-1.5">
            <Label>Modalidad</Label>
            <div className="flex flex-wrap gap-1.5">
              {modalities.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setModality(m)}
                  className={cn(
                    "rounded-md border px-2.5 py-1 text-sm",
                    modality === m ? "border-brand bg-brand-tint text-brand-text" : "hover:bg-accent"
                  )}
                >
                  {MODALITY_LABEL[m]}
                </button>
              ))}
            </div>
          </div>
        </>
      ) : (
        <div className="space-y-1.5">
          <Label htmlFor="slot-block-min">Minutos</Label>
          <Input
            id="slot-block-min"
            type="number"
            min={10}
            max={480}
            value={blockMinutes}
            onChange={(e) => setBlockMinutes(Number(e.target.value))}
            className="w-24"
          />
        </div>
      )}

      <div className="space-y-1.5">
        <Label htmlFor="slot-notes">Notas</Label>
        <Input id="slot-notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
      </div>

      <Button onClick={submit} disabled={saving || (mode === "cita" && !contactId)}>
        {mode === "cita" ? "Agendar" : "Bloquear"}
      </Button>
    </div>
  );
}

