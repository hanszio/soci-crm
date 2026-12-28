"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Tag, X } from "lucide-react";
import { cn } from "@/lib/utils";

const FILTER_KEY = "soci.tagFilter";

/**
 * 027 — Filtro por etiqueta, calcado del de nacionalidad: varias a la vez
 * (basta con una), vacío = todas, recordado en el navegador y compartido entre
 * Contactos, Pipeline y Bandeja. Las opciones salen de los datos en pantalla.
 */
export function useTagFilter() {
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

  const toggle = (tag: string) =>
    persist(selected.includes(tag) ? selected.filter((t) => t !== tag) : [...selected, tag]);
  const clear = () => persist([]);

  /** Sin filtro, todo se ve; con filtro, basta con tener una de las etiquetas. */
  const visible = (tags: readonly string[] | null | undefined) =>
    selected.length === 0 || (tags ?? []).some((t) => selected.includes(t));

  return { selected, toggle, clear, visible };
}

/** Cuenta cuántos contactos hay con cada etiqueta en lo que está en pantalla. */
export function countTags(lists: (readonly string[] | null | undefined)[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const tags of lists) for (const t of tags ?? []) m.set(t, (m.get(t) ?? 0) + 1);
  return m;
}

export function TagFilter({
  counts,
  selected,
  onToggle,
  onClear,
  className,
}: {
  counts: Map<string, number>;
  selected: string[];
  onToggle: (tag: string) => void;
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

  // Etiquetas presentes + las elegidas aunque hoy no haya ninguna en pantalla.
  const options = useMemo(() => {
    const tags = new Set([...counts.keys(), ...selected]);
    return [...tags]
      .map((tag) => ({ tag, count: counts.get(tag) ?? 0 }))
      .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, "es"));
  }, [counts, selected]);

  // Sin etiquetas en los datos y sin filtro activo, el filtro no aporta nada.
  if (options.length === 0) return null;

  const label =
    selected.length === 0 ? "Etiqueta" : selected.length === 1 ? selected[0]! : `${selected.length} etiquetas`;

  return (
    <div ref={ref} className={cn("relative", className)} data-testid="tag-filter">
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
          <Tag className="h-3.5 w-3.5" />
          {label}
          <ChevronDown className="h-3 w-3" />
        </button>
        {selected.length > 0 && (
          <button
            type="button"
            onClick={onClear}
            aria-label="Quitar filtro de etiquetas"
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
          aria-label="Etiquetas"
          className="absolute left-0 z-30 mt-1 max-h-72 w-56 overflow-y-auto rounded-md border bg-background p-1 text-xs shadow-lg"
        >
          {options.map((o) => {
            const on = selected.includes(o.tag);
            return (
              <li key={o.tag} role="option" aria-selected={on}>
                <label className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 hover:bg-accent">
                  <input type="checkbox" checked={on} onChange={() => onToggle(o.tag)} />
                  <span className="flex-1 truncate">{o.tag}</span>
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

/** Etiquetas en chips compactos (máximo `max`, el resto como «+n»). Solo lectura. */
export function TagChips({
  tags,
  max = 2,
  className,
}: {
  tags: readonly string[] | null | undefined;
  max?: number;
  className?: string;
}) {
  const list = tags ?? [];
  if (list.length === 0) return null;
  const shown = list.slice(0, max);
  const rest = list.length - shown.length;
  return (
    <span className={cn("inline-flex min-w-0 flex-wrap items-center gap-1", className)} data-testid="tag-chips">
      {shown.map((t) => (
        <span
          key={t}
          className="max-w-[9rem] truncate rounded-full border bg-secondary px-1.5 py-px text-[10.5px] font-medium text-text-2"
        >
          {t}
        </span>
      ))}
      {rest > 0 && (
        <span className="text-[10.5px] font-medium text-text-3" title={list.slice(max).join(", ")}>
          +{rest}
        </span>
      )}
    </span>
  );
}
