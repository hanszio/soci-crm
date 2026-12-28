"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { countryFlag, countryName, searchCountries } from "@/lib/countries";
import { Input } from "@/components/ui/input";

/** 024 — Selector de país con buscador ("bra" → 🇧🇷 Brasil). */
export function CountryPicker({
  value,
  onSelect,
  onCancel,
  autoFocus = true,
}: {
  value: string | null;
  onSelect: (code: string | null) => void;
  onCancel?: () => void;
  autoFocus?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);
  const results = useMemo(() => searchCountries(query, 8), [query]);

  useEffect(() => setActive(0), [query]);

  return (
    <div className="w-full">
      <Input
        autoFocus={autoFocus}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActive((i) => Math.min(i + 1, results.length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((i) => Math.max(i - 1, 0));
          } else if (e.key === "Enter") {
            e.preventDefault();
            const hit = results[active];
            if (hit) onSelect(hit.code);
          } else if (e.key === "Escape") {
            onCancel?.();
          }
        }}
        placeholder={value ? `${countryFlag(value)} ${countryName(value)}` : "Buscar país…"}
        className="h-7 py-0 text-xs"
        aria-label="Buscar país"
        role="combobox"
        aria-expanded
        aria-controls="country-options"
      />
      <ul
        ref={listRef}
        id="country-options"
        role="listbox"
        className="mt-1 max-h-48 overflow-y-auto rounded-md border bg-background text-xs shadow-sm"
      >
        {results.map((c, i) => (
          <li key={c.code} role="option" aria-selected={i === active}>
            <button
              type="button"
              onMouseEnter={() => setActive(i)}
              onClick={() => onSelect(c.code)}
              className={`flex w-full items-center gap-2 px-2 py-1.5 text-left ${
                i === active ? "bg-accent" : ""
              }`}
            >
              <span aria-hidden>{c.flag}</span>
              <span className="flex-1">{c.name}</span>
              <span className="font-mono text-[10px] text-text-3">{c.code}</span>
            </button>
          </li>
        ))}
        {results.length === 0 && <li className="px-2 py-1.5 text-text-3">Sin resultados</li>}
        {value && (
          <li className="border-t">
            <button
              type="button"
              onClick={() => onSelect(null)}
              className="w-full px-2 py-1.5 text-left text-text-3 hover:bg-accent hover:text-danger"
            >
              Quitar nacionalidad
            </button>
          </li>
        )}
      </ul>
    </div>
  );
}

/** Bandera + nombre, o nada. */
export function NationalityBadge({ code, compact = false }: { code: string | null | undefined; compact?: boolean }) {
  if (!code) return null;
  return (
    <span
      className="inline-flex items-center gap-1 whitespace-nowrap"
      title={countryName(code)}
      data-nationality={code}
    >
      <span aria-hidden>{countryFlag(code)}</span>
      {compact ? <span className="sr-only">{countryName(code)}</span> : <span>{countryName(code)}</span>}
    </span>
  );
}
