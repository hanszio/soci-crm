"use client";

import { useEffect, useState } from "react";
import { Ban, MapPin, Phone, Video } from "lucide-react";
import { cn } from "@/lib/utils";
import type { Booking } from "./types";
import {
  WEEKDAYS_SHORT,
  dayIsoInTz,
  dayNumber,
  formatMinutes,
  hourWindow,
  minutesOfDayInTz,
  openRanges,
  visibleDays,
  weekdayIndex,
  type CalendarView,
  type WeeklyHours,
} from "./calendar-time";

/** 015 — Vistas Día / Semana / Mes de Citas. Solo dibuja: las acciones viven en el cliente. */

const HOUR_PX = 48;
const SLOT_MINUTES = 30;
const MONTH_MAX_ITEMS = 3;

type Placed = {
  booking: Booking;
  day: string;
  start: number;
  end: number;
  col: number;
  cols: number;
};

export function bookingTone(b: Booking): string {
  if (b.kind === "block") return "border-dashed border-border-strong bg-subtle text-text-3";
  switch (b.status) {
    case "realizada":
      return "border-success bg-success-tint text-success-text";
    case "no_show":
      return "border-warning bg-warning-tint text-warning-text";
    case "cancelada":
      return "border-border bg-subtle text-text-4 line-through";
    default:
      return "border-brand bg-brand-tint text-brand-text";
  }
}

export function ModalityIcon({ booking, className }: { booking: Booking; className?: string }) {
  const cls = cn("h-3 w-3 shrink-0", className);
  if (booking.kind === "block") return <Ban className={cls} strokeWidth={1.8} aria-label="Bloqueo" />;
  if (booking.modality === "videollamada") return <Video className={cls} strokeWidth={1.8} aria-label="Videollamada" />;
  if (booking.modality === "llamada") return <Phone className={cls} strokeWidth={1.8} aria-label="Llamada" />;
  return <MapPin className={cls} strokeWidth={1.8} aria-label="Presencial" />;
}

export function bookingTitle(b: Booking): string {
  if (b.kind === "block") return b.notes?.trim() || "Bloqueo";
  return b.contact?.name ?? "Sin contacto";
}

/** Reparte en columnas las citas que se pisan dentro de un mismo día. */
function layoutDay(items: Omit<Placed, "col" | "cols">[]): Placed[] {
  const sorted = [...items].sort((a, b) => a.start - b.start || b.end - a.end);
  const out: Placed[] = [];
  let group: Placed[] = [];
  let groupEnd = -1;
  const flush = () => {
    const cols = group.reduce((m, p) => Math.max(m, p.col + 1), 1);
    for (const p of group) p.cols = cols;
    out.push(...group);
    group = [];
  };
  for (const it of sorted) {
    if (group.length && it.start >= groupEnd) flush();
    const taken = new Set(group.filter((p) => p.end > it.start).map((p) => p.col));
    let col = 0;
    while (taken.has(col)) col++;
    group.push({ ...it, col, cols: 1 });
    groupEnd = Math.max(groupEnd, it.end);
  }
  if (group.length) flush();
  return out;
}

function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(id);
  }, []);
  return now;
}

type Props = {
  view: Exclude<CalendarView, "lista">;
  day: string;
  timezone: string;
  hours: WeeklyHours;
  bookings: Booking[];
  showCancelled: boolean;
  onSelectBooking: (b: Booking) => void;
  onSelectSlot: (day: string, minutes: number) => void;
  onSelectDay: (day: string) => void;
};

export function BookingsCalendar(props: Props) {
  const { view, day, timezone, bookings, showCancelled } = props;
  const now = useNow();
  const today = dayIsoInTz(now, timezone);
  const days = visibleDays(view, day);

  const visible = bookings.filter((b) => showCancelled || b.status !== "cancelada");
  const byDay = new Map<string, Omit<Placed, "col" | "cols">[]>();
  for (const b of visible) {
    const d = dayIsoInTz(b.scheduledAtUtc, timezone);
    const start = minutesOfDayInTz(b.scheduledAtUtc, timezone);
    const end = Math.min(24 * 60, start + Math.max(b.durationMinutes, 15));
    const list = byDay.get(d) ?? [];
    list.push({ booking: b, day: d, start, end });
    byDay.set(d, list);
  }

  if (view === "mes") {
    return <MonthView {...props} days={days} today={today} byDay={byDay} />;
  }
  return <TimeGrid {...props} days={days} today={today} now={now} byDay={byDay} />;
}

function TimeGrid({
  days,
  today,
  now,
  byDay,
  timezone,
  hours,
  onSelectBooking,
  onSelectSlot,
  onSelectDay,
}: Props & {
  days: string[];
  today: string;
  now: Date;
  byDay: Map<string, Omit<Placed, "col" | "cols">[]>;
}) {
  const eventRanges: [number, number][] = days.flatMap((d) =>
    (byDay.get(d) ?? []).map((p) => [p.start, p.end] as [number, number])
  );
  const [from, to] = hourWindow(hours, days, eventRanges);
  const height = ((to - from) / 60) * HOUR_PX;
  const y = (min: number) => ((min - from) / 60) * HOUR_PX;
  const hourMarks: number[] = [];
  for (let m = from; m <= to; m += 60) hourMarks.push(m);
  const nowMin = minutesOfDayInTz(now, timezone);
  const multi = days.length > 1;

  return (
    <div className="overflow-x-auto rounded-md border">
      <div className={cn(multi && "min-w-[720px]")}>
        {/* Cabecera de días */}
        <div className="sticky top-0 z-20 flex border-b bg-background">
          <div className="w-14 shrink-0" />
          {days.map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => onSelectDay(d)}
              disabled={!multi}
              className={cn(
                "flex flex-1 items-baseline justify-center gap-1.5 border-l py-2 text-sm",
                multi && "hover:bg-accent"
              )}
            >
              <span className="text-text-3">{WEEKDAYS_SHORT[weekdayIndex(d)]}</span>
              <span
                className={cn(
                  "inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1 font-semibold",
                  d === today && "bg-brand text-brand-fg"
                )}
              >
                {dayNumber(d)}
              </span>
            </button>
          ))}
        </div>

        <div className="flex">
          {/* Escala de horas */}
          <div className="relative w-14 shrink-0" style={{ height }}>
            {hourMarks.slice(0, -1).map((m) => (
              <span
                key={m}
                className="absolute right-2 -translate-y-1/2 font-mono text-[11px] text-text-3"
                style={{ top: y(m) }}
              >
                {m === from ? "" : formatMinutes(m)}
              </span>
            ))}
          </div>

          {days.map((d) => {
            const placed = layoutDay(byDay.get(d) ?? []);
            const open = openRanges(hours, d);
            const slots: number[] = [];
            for (let m = from; m < to; m += SLOT_MINUTES) slots.push(m);
            return (
              <div
                key={d}
                className="relative flex-1 border-l bg-subtle"
                style={{ height }}
              >
                {/* Horario de atención: lo abierto va en blanco; lo cerrado queda sombreado. */}
                {open.map(([s, e]) => (
                  <div
                    key={s}
                    className="absolute inset-x-0 bg-background"
                    style={{ top: y(Math.max(s, from)), height: y(Math.min(e, to)) - y(Math.max(s, from)) }}
                  />
                ))}
                {hourMarks.slice(1, -1).map((m) => (
                  <div key={m} className="absolute inset-x-0 border-t border-border" style={{ top: y(m) }} />
                ))}

                {/* Huecos pulsables para crear cita o bloqueo. */}
                {slots.map((m) => (
                  <button
                    key={m}
                    type="button"
                    aria-label={`Agendar el ${d} a las ${formatMinutes(m)}`}
                    onClick={() => onSelectSlot(d, m)}
                    className="group absolute inset-x-0 focus-visible:outline-none"
                    style={{ top: y(m), height: (SLOT_MINUTES / 60) * HOUR_PX }}
                  >
                    <span className="pointer-events-none hidden h-full w-full items-center px-1.5 font-mono text-[11px] text-brand-text group-hover:flex group-focus-visible:flex">
                      + {formatMinutes(m)}
                    </span>
                  </button>
                ))}

                {d === today && nowMin >= from && nowMin <= to && (
                  <div className="pointer-events-none absolute inset-x-0 z-10" style={{ top: y(nowMin) }}>
                    <div className="h-px bg-danger" />
                    <div className="absolute -left-1 -top-1 h-2 w-2 rounded-full bg-danger" />
                  </div>
                )}

                {placed.map((p) => {
                  const top = y(p.start);
                  const h = Math.max(y(p.end) - top, 20);
                  const width = 100 / p.cols;
                  return (
                    <button
                      key={p.booking.id}
                      type="button"
                      onClick={() => onSelectBooking(p.booking)}
                      className={cn(
                        "absolute z-[5] overflow-hidden rounded-sm border-l-[3px] border px-1.5 py-0.5 text-left text-xs shadow-sm hover:brightness-95",
                        bookingTone(p.booking)
                      )}
                      style={{
                        top,
                        height: h,
                        left: `calc(${p.col * width}% + 2px)`,
                        width: `calc(${width}% - 4px)`,
                      }}
                    >
                      <span className="flex items-center gap-1 font-medium">
                        {h < 34 && (
                          <span className="shrink-0 font-mono text-[11px] font-normal opacity-80">
                            {formatMinutes(p.start)}
                          </span>
                        )}
                        <ModalityIcon booking={p.booking} />
                        <span className="truncate">{bookingTitle(p.booking)}</span>
                      </span>
                      {h >= 34 && (
                        <span className="block truncate font-mono text-[11px] opacity-80">
                          {formatMinutes(p.start)}–{formatMinutes(p.end)}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function MonthView({
  day,
  days,
  today,
  byDay,
  onSelectBooking,
  onSelectDay,
}: Props & {
  days: string[];
  today: string;
  byDay: Map<string, Omit<Placed, "col" | "cols">[]>;
}) {
  const month = day.slice(0, 7);
  return (
    <div className="overflow-hidden rounded-md border">
      <div className="grid grid-cols-7 border-b bg-subtle">
        {WEEKDAYS_SHORT.map((w) => (
          <div key={w} className="px-2 py-1.5 text-center text-xs font-medium text-text-3">
            {w}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7">
        {days.map((d, i) => {
          const items = [...(byDay.get(d) ?? [])].sort((a, b) => a.start - b.start);
          const extra = items.length - MONTH_MAX_ITEMS;
          const inMonth = d.startsWith(month);
          return (
            <div
              key={d}
              className={cn(
                "flex min-h-[104px] flex-col gap-0.5 border-b p-1",
                i % 7 !== 0 && "border-l",
                !inMonth && "bg-subtle"
              )}
            >
              <button
                type="button"
                onClick={() => onSelectDay(d)}
                aria-label={`Ver el día ${d}`}
                className={cn(
                  "mb-0.5 inline-flex h-6 min-w-6 items-center justify-center self-start rounded-full px-1 text-xs font-semibold hover:bg-accent",
                  !inMonth && "text-text-4",
                  d === today && "bg-brand text-brand-fg hover:bg-brand-hover"
                )}
              >
                {dayNumber(d)}
              </button>
              {items.slice(0, MONTH_MAX_ITEMS).map((p) => (
                <button
                  key={p.booking.id}
                  type="button"
                  onClick={() => onSelectBooking(p.booking)}
                  className={cn(
                    "flex items-center gap-1 truncate rounded-sm border-l-[3px] border px-1 py-px text-left text-[11px]",
                    bookingTone(p.booking)
                  )}
                >
                  <span className="font-mono">{formatMinutes(p.start)}</span>
                  <ModalityIcon booking={p.booking} />
                  <span className="truncate">{bookingTitle(p.booking)}</span>
                </button>
              ))}
              {extra > 0 && (
                <button
                  type="button"
                  onClick={() => onSelectDay(d)}
                  className="self-start rounded-sm px-1 text-[11px] font-medium text-text-3 hover:bg-accent hover:text-foreground"
                >
                  +{extra} más
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
