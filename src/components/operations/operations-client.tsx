"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { MessageSquareText, Pencil } from "lucide-react";
import { ContactAvatar } from "@/components/avatar";
import { BrandChip } from "@/components/brand-chip";
import { BrandFilter, useBrandFilter, useBrands } from "@/components/brand-picker";
import {
  NationalityFilter,
  countNationalities,
  useNationalityFilter,
} from "@/components/nationality-filter";
import { countryFlag, countryName } from "@/lib/countries";
import { ServiceForm } from "@/components/operations/service-form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { BrandRefDto } from "@/lib/types";
import { formatPhone } from "@/lib/utils";

/** 025 — La cola de operaciones: quién viaja ahora y quién está por viajar. */

type Operation = {
  id: string;
  stage: { name: string };
  brand: BrandRefDto;
  contact: { id: string; name: string; phone: string | null; nationality?: string | null };
  conversationId: string | null;
  service: {
    startDate: string | null;
    endDate: string | null;
    details: Record<string, unknown> | null;
  };
  daysLeft: number | null;
};

type Queue = { inProgress: Operation[]; upcoming: Operation[] };

/** Los días del servicio no tienen hora: se formatean en UTC para no correrlos. */
function formatDay(day: string): string {
  return new Intl.DateTimeFormat("es", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(new Date(`${day}T00:00:00Z`));
}

function countdown(daysLeft: number): string {
  if (daysLeft === 0) return "Empieza hoy";
  if (daysLeft === 1) return "Empieza mañana";
  return `En ${daysLeft} días`;
}

export function OperationsClient() {
  const [queue, setQueue] = useState<Queue | null>(null);
  const [failed, setFailed] = useState(false);

  const refetch = useCallback(async () => {
    const res = await fetch("/api/operations").catch(() => null);
    const data = res?.ok ? ((await res.json().catch(() => null)) as Queue | null) : null;
    setFailed(!data);
    // Un fallo pasajero no vacía la lista que ya estaba en pantalla.
    if (data) setQueue(data);
  }, []);

  useEffect(() => {
    void refetch();
  }, [refetch]);
  // 024 — Filtros de marca y nacionalidad (como en Bandeja y Pipeline).
  const { brands, multi } = useBrands();
  const brandFilter = useBrandFilter(brands);
  const natFilter = useNationalityFilter();
  const byBrand = (items: Operation[]) => items.filter((o) => brandFilter.visible(o.brand?.id));
  const natCounts = countNationalities(
    queue ? [...byBrand(queue.inProgress), ...byBrand(queue.upcoming)].map((o) => o.contact.nationality) : []
  );
  const shown = (items: Operation[]) =>
    byBrand(items).filter((o) => natFilter.visible(o.contact.nationality));

  // Avisos del barrido y cambios de etapa. Como en la bandeja, tras reconectar
  // se vuelve a pedir todo: el servidor no repite eventos.
  useEffect(() => {
    const source = new EventSource("/api/events");
    const onChange = () => void refetch();
    let hadError = false;
    source.addEventListener("operations.reminder", onChange);
    source.addEventListener("conversation.updated", onChange);
    source.onerror = () => {
      hadError = true;
    };
    source.onopen = () => {
      if (hadError) {
        hadError = false;
        onChange();
      }
    };
    return () => source.close();
  }, [refetch]);

  return (
    <div className="flex h-full flex-col">
      <header className="border-b px-4 py-3 sm:px-6 sm:py-4">
        <h2 className="text-[17px] font-bold tracking-tight">Operaciones</h2>
      </header>
      <div className="flex flex-wrap items-center gap-1.5 border-b px-4 py-2.5 sm:px-6">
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

      <div className="flex-1 space-y-6 overflow-y-auto p-4 sm:p-6">
        {failed && (
          <div className="flex flex-wrap items-center gap-2 text-sm text-danger-text">
            No se pudo cargar la lista.
            <Button size="sm" variant="outline" onClick={() => void refetch()}>
              Reintentar
            </Button>
          </div>
        )}
        {queue ? (
          <>
            <OperationList
              title="En curso"
              empty="No hay servicios en curso."
              items={shown(queue.inProgress)}
              onSaved={refetch}
            />
            <OperationList
              title="Próximos 7 días"
              empty="Nada empieza en los próximos 7 días."
              items={shown(queue.upcoming)}
              onSaved={refetch}
            />
          </>
        ) : (
          !failed && <p className="text-sm text-muted-foreground">Cargando…</p>
        )}
      </div>
    </div>
  );
}

function OperationList({
  title,
  empty,
  items,
  onSaved,
}: {
  title: string;
  empty: string;
  items: Operation[];
  onSaved: () => void;
}) {
  return (
    <section aria-label={title} className="mx-auto w-full max-w-3xl">
      <h3 className="kicker mb-2 text-text-2">
        {title} · {items.length}
      </h3>
      {items.length === 0 ? (
        <p className="text-sm text-text-3">{empty}</p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {items.map((item) => (
            <OperationRow key={item.id} item={item} onSaved={onSaved} />
          ))}
        </ul>
      )}
    </section>
  );
}

function OperationRow({ item, onSaved }: { item: Operation; onSaved: () => void }) {
  const [editing, setEditing] = useState(false);
  const { contact, service, daysLeft } = item;
  const details = Object.entries(service.details ?? {});
  // El contacto puede tener una conversación por marca: se abre la de esta fila.
  const chat = item.conversationId
    ? `/inbox?contact=${contact.id}&conversation=${item.conversationId}`
    : null;

  return (
    <li className="p-3" data-testid="operation-row" data-lead-id={item.id}>
      <div className="flex flex-wrap items-center gap-3">
        <ContactAvatar name={contact.name} seed={contact.id} size="md" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {chat ? (
              <Link href={chat} className="truncate text-sm font-[650] hover:underline">
                {contact.name}
              </Link>
            ) : (
              <span className="truncate text-sm font-[650]">{contact.name}</span>
            )}
            {contact.nationality && (
              <span className="text-xs" title={countryName(contact.nationality)}>
                {countryFlag(contact.nationality)}
              </span>
            )}
            <BrandChip brand={item.brand} showName className="text-xs text-text-2" />
            {daysLeft !== null && daysLeft >= 0 && (
              <Badge variant={daysLeft <= 1 ? "warning" : "secondary"}>
                {countdown(daysLeft)}
              </Badge>
            )}
          </div>
          <p className="text-xs text-text-3">
            {contact.phone ? `${formatPhone(contact.phone)} · ` : ""}
            {service.startDate ? `Del ${formatDay(service.startDate)}` : "Sin fecha de inicio"}
            {service.endDate ? ` al ${formatDay(service.endDate)}` : ""}
          </p>
          {details.length > 0 && (
            <p className="mt-0.5 break-words text-xs text-text-2">
              {details
                .map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`)
                .join(" · ")}
            </p>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <Button
            size="sm"
            variant="ghost"
            aria-expanded={editing}
            onClick={() => setEditing((v) => !v)}
          >
            <Pencil className="h-3.5 w-3.5" /> {editing ? "Cerrar" : "Editar"}
          </Button>
          {chat ? (
            <Link
              href={chat}
              className="flex h-8 items-center gap-1.5 rounded-full border border-border-strong px-3 text-xs font-semibold hover:border-foreground"
            >
              <MessageSquareText className="h-3.5 w-3.5" /> Abrir chat
            </Link>
          ) : (
            <span className="text-xs text-text-3">Sin conversación</span>
          )}
        </div>
      </div>
      {editing && (
        <div className="mt-3 border-t pt-3">
          <ServiceForm leadId={item.id} onSaved={onSaved} />
        </div>
      )}
    </li>
  );
}
