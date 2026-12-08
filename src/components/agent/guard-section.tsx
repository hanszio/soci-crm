"use client";

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { withBrand } from "@/components/brand-picker";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { MAX_ALLOWED_DOMAINS, normalizeDomain } from "@/lib/allowed-domains";

export type GuardMode = "off" | "shadow" | "on";

export type GuardSettings = {
  guardMode: GuardMode;
  allowedDomains: string[];
  maxReplyChars: number;
};

const MODE_HELP: Record<GuardMode, string> = {
  off: "No se revisa nada: el agente responde como antes.",
  shadow:
    "Las reglas revisan y anotan lo que habrían hecho, pero no cambian nada. Úsalo para ver cómo se comportan.",
  on: "Las reglas actúan: publicidad sin respuesta y respuestas del agente revisadas antes de enviarse.",
};

/** 020 — Reglas deterministas del agente: modo, dominios propios y largo máximo. */
export function GuardSection({
  brandId,
  settings,
  onSaved,
}: {
  brandId: string | null;
  settings: GuardSettings;
  onSaved: () => void;
}) {
  const [mode, setMode] = useState<GuardMode>(settings.guardMode);
  const [domains, setDomains] = useState<string[]>(settings.allowedDomains);
  const [draft, setDraft] = useState("");
  const [maxChars, setMaxChars] = useState(String(settings.maxReplyChars));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    setMode(settings.guardMode);
    setDomains(settings.allowedDomains);
    setMaxChars(String(settings.maxReplyChars));
  }, [settings]);

  function addDomain() {
    const raw = draft.trim();
    if (!raw) return;
    const d = normalizeDomain(raw);
    if (!d) {
      setError("Escribe un dominio válido, por ejemplo tunegocio.com");
      return;
    }
    if (domains.length >= MAX_ALLOWED_DOMAINS && !domains.includes(d)) {
      setError(`Máximo ${MAX_ALLOWED_DOMAINS} dominios`);
      return;
    }
    setError(null);
    if (!domains.includes(d)) setDomains([...domains, d]);
    setDraft("");
  }

  async function save() {
    const n = Number(maxChars);
    if (!Number.isInteger(n) || n < 200 || n > 2000) {
      setError("El largo máximo debe ser un número entre 200 y 2000");
      return;
    }
    setSaving(true);
    setError(null);
    // Si quedó un dominio escrito sin añadir, se incluye en lugar de perderlo.
    const pending = draft.trim() ? normalizeDomain(draft) : null;
    if (draft.trim() && !pending) {
      setSaving(false);
      setError("Escribe un dominio válido, por ejemplo tunegocio.com");
      return;
    }
    const list = pending && !domains.includes(pending) ? [...domains, pending] : domains;
    const res = await fetch(withBrand("/api/agent/profile", brandId), {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        guardMode: mode,
        allowedDomains: list,
        maxReplyChars: n,
      }),
    }).catch(() => null);
    setSaving(false);
    if (!res?.ok) {
      const data = (await res?.json().catch(() => null)) as {
        error?: { message?: string };
        message?: string;
      } | null;
      setError(data?.message ?? data?.error?.message ?? "No se pudo guardar");
      return;
    }
    setDraft("");
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
    onSaved();
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Reglas de seguridad</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="agent-guard-mode">Modo de las reglas</Label>
          <select
            id="agent-guard-mode"
            data-testid="guard-mode-select"
            className="h-9 w-full rounded-sm border border-border bg-background px-2 text-sm"
            value={mode}
            onChange={(e) => setMode(e.target.value as GuardMode)}
          >
            <option value="off">Apagadas</option>
            <option value="shadow">Solo registrar (recomendado al empezar)</option>
            <option value="on">Aplicar</option>
          </select>
          <p className="text-xs text-muted-foreground">{MODE_HELP[mode]}</p>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="agent-guard-domain">Dominios de tu negocio</Label>
          <p className="text-xs text-muted-foreground">
            Los enlaces a estos dominios el agente sí puede mencionarlos; los
            demás se bloquean. Se guardan sin https:// ni www.
          </p>
          {domains.length > 0 && (
            <ul className="flex flex-wrap gap-1.5">
              {domains.map((d) => (
                <li
                  key={d}
                  className="inline-flex items-center gap-1 rounded-full border border-border-strong bg-subtle py-0.5 pl-2.5 pr-1 font-mono text-xs"
                >
                  {d}
                  <button
                    type="button"
                    aria-label={`Quitar ${d}`}
                    onClick={() => setDomains(domains.filter((x) => x !== d))}
                    className="rounded-full p-0.5 text-text-3 hover:bg-accent hover:text-foreground"
                  >
                    <X className="h-3 w-3" strokeWidth={2} />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex gap-2">
            <Input
              id="agent-guard-domain"
              data-testid="guard-domain-input"
              placeholder="tunegocio.com"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addDomain();
                }
              }}
            />
            <Button type="button" variant="outline" onClick={addDomain}>
              Añadir
            </Button>
          </div>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="agent-guard-max-chars">Largo máximo de una respuesta</Label>
          <Input
            id="agent-guard-max-chars"
            data-testid="guard-max-chars-input"
            type="number"
            min={200}
            max={2000}
            value={maxChars}
            onChange={(e) => setMaxChars(e.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            Caracteres, entre 200 y 2000. Una respuesta más larga se recorta o se
            reescribe antes de enviarse.
          </p>
        </div>

        {error && <p className="text-xs text-destructive">{error}</p>}
        <div className="flex items-center gap-3">
          <Button onClick={() => void save()} disabled={saving}>
            {saving ? "Guardando…" : "Guardar reglas"}
          </Button>
          {saved && <span className="text-xs text-primary">Guardado ✓</span>}
        </div>
      </CardContent>
    </Card>
  );
}
