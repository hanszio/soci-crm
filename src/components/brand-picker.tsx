"use client";

import { useEffect, useState } from "react";
import { BrandChip } from "@/components/brand-chip";
import type { BrandRefDto } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useCachedJson } from "@/lib/client-cache";

/**
 * 023 — Marcas en pantalla: carga, selector (una) y filtro (varias). Regla
 * dura: con una sola marca nada de esto se pinta y las peticiones salen sin
 * `brandId`, igual que antes.
 */

export type BrandDto = BrandRefDto & {
  slug: string;
  address: string | null;
  timezone: string;
  businessHours: Record<string, { start: string; end: string }[]> | null;
  isDefault: boolean;
  /** 028: por dónde atiende el WhatsApp de la marca. */
  whatsappTransport?: "api" | "web";
};

const SELECTED_KEY = "soci.brand";
const FILTER_KEY = "soci.brandFilter";

/** `brands` es null mientras carga; si la carga falla queda vacía. */
export function useBrands() {
  // Caché del navegador: todas las pantallas comparten un solo pedido.
  const { data, error, refresh: reload } = useCachedJson<{ brands: BrandDto[] }>("/api/brands");
  const brands = data?.brands ?? (error ? NO_BRANDS : null);
  return { brands, multi: (brands?.length ?? 0) > 1, reload };
}

const NO_BRANDS: BrandDto[] = [];

export function rememberBrand(brandId: string) {
  localStorage.setItem(SELECTED_KEY, brandId);
}

/** Añade `?brandId=` solo cuando hay marca elegida. */
export function withBrand(url: string, brandId: string | null): string {
  if (!brandId) return url;
  return `${url}${url.includes("?") ? "&" : "?"}brandId=${encodeURIComponent(brandId)}`;
}

export function BrandPicker({
  brands,
  value,
  onChange,
}: {
  brands: BrandDto[];
  value: string;
  onChange: (brandId: string) => void;
}) {
  const current = brands.find((b) => b.id === value);
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="brand-picker">
      <label htmlFor="brand-picker" className="text-sm font-semibold text-text-2">
        Marca
      </label>
      {current && <BrandChip brand={current} />}
      <select
        id="brand-picker"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-9 min-w-0 rounded-sm border border-border bg-background px-2 text-sm"
      >
        {brands.map((b) => (
          <option key={b.id} value={b.id}>
            {b.name}
          </option>
        ))}
      </select>
    </div>
  );
}

/**
 * Pone el selector arriba de una pantalla de ajustes. El hijo se remonta al
 * cambiar de marca: así ningún formulario arrastra datos de la anterior.
 * `brandId` es null cuando la empresa tiene una sola marca.
 */
export function BrandScope({
  children,
  fill = false,
}: {
  children: (brandId: string | null) => React.ReactNode;
  /** Pantallas a altura completa con su propio scroll (Agente). */
  fill?: boolean;
}) {
  const { brands, multi } = useBrands();
  const [chosen, setChosen] = useState<string | null>(null);

  useEffect(() => {
    setChosen(localStorage.getItem(SELECTED_KEY));
  }, []);

  if (brands === null) {
    return <p className="text-sm text-muted-foreground">Cargando…</p>;
  }
  if (!multi) return <>{children(null)}</>;

  const selected =
    brands.find((b) => b.id === chosen) ??
    brands.find((b) => b.isDefault) ??
    brands[0]!;
  const picker = (
    <BrandPicker
      brands={brands}
      value={selected.id}
      onChange={(id) => {
        rememberBrand(id);
        setChosen(id);
      }}
    />
  );
  const content = <div key={selected.id} className={fill ? "min-h-0 flex-1" : undefined}>{children(selected.id)}</div>;
  return fill ? (
    <div className="flex h-full flex-col">
      <div className="border-b px-4 py-2 sm:px-6">{picker}</div>
      {content}
    </div>
  ) : (
    <div className="space-y-4">
      {picker}
      {content}
    </div>
  );
}

/** Filtro de varias marcas, recordado en el navegador. Vacío = todas. */
export function useBrandFilter(brands: BrandDto[] | null) {
  const [stored, setStored] = useState<string[]>([]);

  useEffect(() => {
    try {
      const raw: unknown = JSON.parse(localStorage.getItem(FILTER_KEY) ?? "[]");
      if (Array.isArray(raw)) setStored(raw.filter((x): x is string => typeof x === "string"));
    } catch {
      // Un valor corrupto equivale a no filtrar.
    }
  }, []);

  // Una marca archivada o ajena que quedó guardada se ignora.
  const selected =
    brands && brands.length > 1 ? stored.filter((id) => brands.some((b) => b.id === id)) : [];

  function toggle(brandId: string) {
    const next = selected.includes(brandId)
      ? selected.filter((id) => id !== brandId)
      : [...selected, brandId];
    localStorage.setItem(FILTER_KEY, JSON.stringify(next));
    setStored(next);
  }

  const visible = (brandId: string | undefined) =>
    selected.length === 0 || (brandId !== undefined && selected.includes(brandId));

  return { selected, toggle, visible };
}

export function BrandFilter({
  brands,
  selected,
  onToggle,
  className,
}: {
  brands: BrandDto[];
  selected: string[];
  onToggle: (brandId: string) => void;
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label="Filtrar por marca"
      data-testid="brand-filter"
      className={cn("flex flex-wrap items-center gap-1.5", className)}
    >
      {brands.map((b) => {
        const on = selected.includes(b.id);
        return (
          <button
            key={b.id}
            type="button"
            aria-pressed={on}
            onClick={() => onToggle(b.id)}
            className={cn(
              "flex min-w-0 items-center rounded-full border px-2.5 py-[3px] text-[12px] font-semibold transition-colors",
              on
                ? "border-brand bg-brand-tint text-brand-text"
                : "border-border-strong bg-background text-text-2 hover:border-text-3",
              selected.length > 0 && !on && "opacity-60"
            )}
          >
            <BrandChip brand={b} showName />
          </button>
        );
      })}
    </div>
  );
}
