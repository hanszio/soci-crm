"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Globe2, X } from "lucide-react";
import { countryFlag, countryName } from "@/lib/countries";
import { cn } from "@/lib/utils";

const FILTER_KEY = "soci.nationalityFilter";
/** Valor especial: contactos sin nacionalidad registrada. */
export const NO_NATIONALITY = "__none";

/**
 * 024 — Filtro por nacionalidad, calcado del filtro de marca: varias a la vez,
 * vacío = todas, recordado en el navegador y compartido entre pantallas.
 */
export function useNationalityFilter() {
  const [selected, setSelected] = useState<string[]>([]);

  useEffect(() => {
    try {
      const raw: unknown = JSON.parse(localStorage.getItem(FILTER_KEY) ?? "[]");
      if (Array.isArray(raw)) setSelected(raw.filter((x): x is string => typeof x === "string"));
    } catch {
      // Un valor corrupto equivale a no filtrar.
    }
  }, []);

  function persist(next: string[]) {
    localStorage.setItem(FILTER_KEY, JSON.stringify(next));
    setSelected(next);
  }

  const toggle = (code: string) =>
    persist(selected.includes(code) ? selected.filter((c) => c !== code) : [...selected, code]);
  const clear = () => persist([]);

  const visible = (code: string | null | undefined) =>
    selected.length === 0 || selected.includes(code ?? NO_NATIONALITY);

  return { selected, toggle, clear, visible };
}

/** Cuenta por país lo que hay en pantalla (antes de filtrar por nacionalidad). */
export function countNationalities(codes: (string | null | undefined)[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const c of codes) {
    const k = c ?? NO_NATIONALITY;
    m.set(k, (m.get(k) ?? 0) + 1);
  }
  return m;
}

export function NationalityFilter({
  counts,
  selected,
  onToggle,
  onClear,
  className,
}: {
  counts: Map<string, number>;
  selected: string[];
  onToggle: (code: string) => void;
  onClear: () => void;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // Países presentes + los seleccionados aunque hoy no haya ninguno en pantalla.
  const options = useMemo(() => {
    const codes = new Set([...counts.keys(), ...selected]);
    return [...codes]
      .map((code) => ({
        code,
        name: code === NO_NATIONALITY ? "Sin registrar" : countryName(code),
        count: counts.get(code) ?? 0,
      }))
      .sort((a, b) =>
        a.code === NO_NATIONALITY ? 1 : b.code === NO_NATIONALITY ? -1 : b.count - a.count || a.name.localeCompare(b.name, "es")
      );
  }, [counts, selected]);

  const label =
    selected.length === 0
      ? "Nacionalidad"
      : selected.length === 1
        ? selected[0] === NO_NATIONALITY
          ? "Sin nacionalidad"
          : `${countryFlag(selected[0]!)} ${countryName(selected[0]!)}`
        : `${selected.length} nacionalidades`;

  return (
    <div ref={ref} className={cn("relative", className)} data-testid="nationality-filter">
      <div className="flex items-center">
        <button
          type="button"
          aria-haspopup="listbox"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          className={cn(
            "flex items-center gap-1.5 rounded-full border px-2.5 py-[3px] text-[12px] font-semibold transition-colors",
            selected.length
              ? "border-brand bg-brand-tint text-brand-text"
              : "border-border-strong bg-background text-text-2 hover:border-text-3"
          )}
        >
          <Globe2 className="h-3.5 w-3.5" />
          {label}
          <ChevronDown className="h-3 w-3" />
        </button>
        {selected.length > 0 && (
          <button
            type="button"
            onClick={onClear}
            aria-label="Quitar filtro de nacionalidad"
            className="ml-1 rounded-full p-1 text-text-3 hover:bg-accent hover:text-foreground"
          >
            <X className="h-3 w-3" />
          </button>
        )}
      </div>
      {open && (
        <ul
          role="listbox"
          aria-multiselectable
          aria-label="Nacionalidades"
          className="absolute left-0 z-30 mt-1 max-h-72 w-60 overflow-y-auto rounded-md border bg-background p-1 text-xs shadow-lg"
        >
          {options.length === 0 && <li className="px-2 py-1.5 text-text-3">Sin datos</li>}
          {options.map((o) => {
            const on = selected.includes(o.code);
            return (
              <li key={o.code} role="option" aria-selected={on}>
                <label className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 hover:bg-accent">
                  <input type="checkbox" checked={on} onChange={() => onToggle(o.code)} />
                  <span aria-hidden>{o.code === NO_NATIONALITY ? "·" : countryFlag(o.code)}</span>
                  <span className="flex-1">{o.name}</span>
                  <span className="font-mono text-[10px] text-text-3">{o.count}</span>
                </label>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
