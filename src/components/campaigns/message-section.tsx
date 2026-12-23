"use client";

import { useRef } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { BUILTIN_VARIABLES, variableKey } from "@/lib/waweb/compose";
import type { CampaignDto } from "@/components/campaigns/shared";

export type MessageValue = Pick<CampaignDto, "greetings" | "bodies" | "textMode">;
export type Sample = { name: string | null; texts: string[] };

type Field = "greetings" | "bodies";

const GROUPS: { field: Field; title: string; item: string; max: number; rows: number; placeholder: string }[] = [
  {
    field: "greetings",
    title: "Saludos",
    item: "saludo",
    max: 500,
    rows: 2,
    placeholder: "{Hola|Buenas} {{primer_nombre}}, {{saludo_hora}}",
  },
  { field: "bodies", title: "Textos", item: "texto", max: 4000, rows: 4, placeholder: "Te escribo por tu consulta…" },
];

export function MessageSection({
  value,
  columns,
  onChange,
  samples,
  previewing,
  onPreview,
}: {
  value: MessageValue;
  /** Columnas del CSV ya cargado. */
  columns: string[];
  onChange: (patch: Partial<MessageValue>) => void;
  samples: Sample[] | null;
  previewing: boolean;
  onPreview: () => void;
}) {
  /** Última caja enfocada: ahí caen las variables. */
  const focused = useRef<{ field: Field; index: number; el: HTMLTextAreaElement } | null>(null);
  const builtin = new Set<string>(BUILTIN_VARIABLES);
  const variables = [...BUILTIN_VARIABLES, ...columns.filter((c) => !builtin.has(variableKey(c)))];

  function set(field: Field, index: number, text: string) {
    onChange({ [field]: value[field].map((t, i) => (i === index ? text : t)) });
  }

  function insert(variable: string) {
    const token = `{{${variable}}}`;
    const target = focused.current;
    if (!target?.el.isConnected) {
      const bodies = value.bodies.length ? value.bodies : [""];
      onChange({ bodies: bodies.map((t, i) => (i === 0 ? t + token : t)) });
      return;
    }
    const { field, index, el } = target;
    const text = value[field][index] ?? "";
    const start = el.selectionStart;
    set(field, index, text.slice(0, start) + token + text.slice(el.selectionEnd));
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + token.length, start + token.length);
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>3. Mensaje</CardTitle>
        <CardDescription>
          Escribe varias versiones: a cada persona le toca una al azar. Con llaves y barras se sortean palabras:{" "}
          <code className="font-mono">{"{Hola|Buenas|Qué tal}"}</code>.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-muted-foreground">Insertar variable:</span>
          {variables.map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => insert(v)}
              className="rounded-full border border-border-strong px-2.5 py-[3px] font-mono text-[11px] text-text-2 hover:bg-accent"
            >
              {`{{${v}}}`}
            </button>
          ))}
        </div>

        {GROUPS.map((g) => (
          <div key={g.field} className="space-y-2">
            <p className="text-sm font-semibold">{g.title}</p>
            {value[g.field].map((text, i) => (
              <div key={i} className="flex items-start gap-2">
                <Textarea
                  aria-label={`${g.item} ${i + 1}`}
                  value={text}
                  rows={g.rows}
                  maxLength={g.max}
                  placeholder={g.placeholder}
                  onFocus={(e) => (focused.current = { field: g.field, index: i, el: e.currentTarget })}
                  onChange={(e) => set(g.field, i, e.target.value)}
                />
                <button
                  type="button"
                  aria-label={`Quitar ${g.item} ${i + 1}`}
                  onClick={() => {
                    focused.current = null;
                    onChange({ [g.field]: value[g.field].filter((_, j) => j !== i) });
                  }}
                  className="rounded p-1.5 text-text-3 hover:bg-accent hover:text-foreground"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            ))}
            {value[g.field].length < 20 && (
              <Button variant="outline" size="sm" onClick={() => onChange({ [g.field]: [...value[g.field], ""] })}>
                Agregar {g.item}
              </Button>
            )}
          </div>
        ))}

        <fieldset className="space-y-1.5 text-sm">
          <legend className="mb-1.5 font-medium">Saludo y texto</legend>
          {(
            [
              ["junto", "Juntos, en un solo mensaje"],
              ["separado", "Separados, en dos mensajes"],
            ] as const
          ).map(([mode, label]) => (
            <label key={mode} className="flex items-center gap-2">
              <input
                type="radio"
                name="text-mode"
                checked={value.textMode === mode}
                onChange={() => onChange({ textMode: mode })}
                className="accent-primary"
              />
              {label}
            </label>
          ))}
        </fieldset>

        <Button
          variant="outline"
          onClick={onPreview}
          disabled={previewing || !value.bodies.some((b) => b.trim())}
        >
          {previewing ? "Armando…" : "Ver 3 ejemplos"}
        </Button>
        {samples && (
          <div className="grid gap-3 sm:grid-cols-3" data-testid="campaign-samples">
            {samples.map((s, i) => (
              <div key={i} className="space-y-1.5 rounded-md border bg-subtle p-3">
                <p className="kicker">{s.name ?? "Sin nombre"}</p>
                {s.texts.map((t, j) => (
                  <p key={j} className="whitespace-pre-wrap break-words rounded-md bg-card p-2 text-sm shadow-sm">
                    {t}
                  </p>
                ))}
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
