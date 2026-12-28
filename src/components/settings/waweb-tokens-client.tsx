"use client";

import { useCallback, useEffect, useState } from "react";
import { BrandChip } from "@/components/brand-chip";
import { useBrands, type BrandDto } from "@/components/brand-picker";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

/**
 * Ajustes → Extensión de WhatsApp Web (conector opcional `WA_WEB_EXT`): tokens
 * personales por marca. El valor en claro solo vive en el estado de este
 * componente, desde que se crea hasta que se cierra el recuadro.
 */

type TokenView = {
  id: string;
  brandId: string;
  userId: string | null;
  name: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
};

type LicenseView = { seats: number; used: number; validUntil: string | null; active: boolean };

const ENDPOINT = "/api/settings/waweb-tokens";

async function apiMessage(res: Response | null, fallback: string): Promise<string> {
  if (!res) return "Sin conexión. Inténtalo de nuevo.";
  const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
  return body?.error?.message ?? fallback;
}

const dateFormat = new Intl.DateTimeFormat("es", { dateStyle: "medium" });
const relativeFormat = new Intl.RelativeTimeFormat("es", { numeric: "auto" });

function relativeDate(iso: string): string {
  const seconds = Math.min(0, Math.round((new Date(iso).getTime() - Date.now()) / 1000));
  if (seconds > -60) return "hace un momento";
  const minutes = Math.round(seconds / 60);
  if (minutes > -60) return relativeFormat.format(minutes, "minute");
  const hours = Math.round(minutes / 60);
  if (hours > -24) return relativeFormat.format(hours, "hour");
  const days = Math.round(hours / 24);
  if (days > -30) return relativeFormat.format(days, "day");
  return dateFormat.format(new Date(iso));
}

export function WaWebTokensClient() {
  const { brands } = useBrands();
  const [tokens, setTokens] = useState<TokenView[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  /** `undefined` mientras carga; `null` es sin licencia. */
  const [license, setLicense] = useState<LicenseView | null | undefined>(undefined);

  const load = useCallback(async () => {
    setLoadError(null);
    const res = await fetch(ENDPOINT).catch(() => null);
    const data = res?.ok
      ? ((await res.json().catch(() => null)) as { tokens: TokenView[]; license: LicenseView | null } | null)
      : null;
    if (data) {
      setLicense(data.license);
      return setTokens(data.tokens);
    }
    setLoadError(await apiMessage(res?.ok ? null : res, "No se pudieron cargar los tokens"));
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="max-w-3xl space-y-6">
      <div className="space-y-1.5">
        <h3 className="text-[17px] font-bold tracking-tight">Extensión de WhatsApp Web</h3>
        <p className="text-sm text-muted-foreground">
          Atiende desde WhatsApp Web con el agente de tu marca. La extensión lee el chat abierto y te sugiere la
          respuesta; tú decides si la envías.
        </p>
      </div>
      <LicenseStatus license={license} />
      <NewTokenCard brands={brands} onCreated={load} />
      <TokenListCard brands={brands} tokens={tokens} error={loadError} onReload={load} />
      <InstallHelp />
    </div>
  );
}

/* ----------------------------- Licencia ---------------------------- */

function LicenseStatus({ license }: { license: LicenseView | null | undefined }) {
  if (license === undefined) return null;
  if (license === null) {
    return (
      <p className="rounded-md border border-warning-soft bg-warning-tint p-3 text-sm text-warning-text" role="status">
        Sin licencia: pide una a tu proveedor
      </p>
    );
  }
  const until = license.validUntil ? dateFormat.format(new Date(license.validUntil)) : null;
  const expiry = !until ? "sin vencimiento" : license.active ? `vence el ${until}` : `venció el ${until}`;
  return (
    <p
      className={cn(
        "rounded-md border p-3 text-sm",
        license.active ? "text-text-2" : "border-warning-soft bg-warning-tint text-warning-text"
      )}
      role="status"
    >
      Puestos {license.used}/{license.seats} · {expiry}
    </p>
  );
}

/* --------------------------- Nuevo token --------------------------- */

function NewTokenCard({ brands, onCreated }: { brands: BrandDto[] | null; onCreated: () => Promise<void> }) {
  const [name, setName] = useState("");
  const [chosen, setChosen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");

  const multi = (brands?.length ?? 0) > 1;
  // Con una sola marca no se manda `brandId`: el servidor usa la que hay.
  const selected = multi
    ? (brands?.find((b) => b.id === chosen) ?? brands?.find((b) => b.isDefault) ?? brands?.[0])
    : undefined;
  const canCreate = brands !== null && name.trim().length > 0 && !creating && !token;

  async function create(event: React.FormEvent) {
    event.preventDefault();
    if (!canCreate) return;
    setCreating(true);
    setError(null);
    const res = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...(selected ? { brandId: selected.id } : {}), name: name.trim() }),
    }).catch(() => null);
    const data = res?.ok ? ((await res.json().catch(() => null)) as { token: string } | null) : null;
    setCreating(false);
    if (!data) {
      setError(await apiMessage(res?.ok ? null : res, "No se pudo crear el token"));
      return;
    }
    setToken(data.token);
    setCopy("idle");
    setName("");
    await onCreated();
  }

  async function copyToken() {
    if (!token) return;
    try {
      await navigator.clipboard.writeText(token);
      setCopy("copied");
    } catch {
      setCopy("failed");
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Nuevo token</CardTitle>
        <CardDescription>Crea uno por cada equipo o persona, así puedes revocarlos por separado.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <form onSubmit={(e) => void create(e)} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="waweb-name">Nombre del equipo o la persona</Label>
              <Input
                id="waweb-name"
                value={name}
                maxLength={60}
                onChange={(e) => setName(e.target.value)}
                placeholder="Laptop de Ana"
                autoComplete="off"
              />
            </div>
            {selected && brands && (
              <div className="space-y-1.5">
                <Label htmlFor="waweb-brand">Marca</Label>
                <select
                  id="waweb-brand"
                  value={selected.id}
                  onChange={(e) => setChosen(e.target.value)}
                  className="h-9 w-full min-w-0 rounded-sm border border-border bg-background px-2 text-sm"
                >
                  {brands.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
          {error && (
            <p className="text-sm text-danger-text" role="alert">
              {error}
            </p>
          )}
          <Button type="submit" disabled={!canCreate}>
            {creating ? "Creando…" : "Crear token"}
          </Button>
        </form>

        {token && (
          <div className="space-y-3 rounded-md border border-warning-soft bg-warning-tint p-3" role="status">
            <p className="text-sm font-semibold text-warning-text">
              Cópialo ahora: no se volverá a mostrar. Pégalo en la extensión, en Ajustes → Token.
            </p>
            <code className="block select-all break-all rounded-sm border border-border bg-background p-2 font-mono text-[13px] text-foreground">
              {token}
            </code>
            {copy === "failed" && (
              <p className="text-sm text-danger-text">No se pudo copiar. Selecciona el token y cópialo a mano.</p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={() => void copyToken()}>
                {copy === "copied" ? "Copiado" : "Copiar"}
              </Button>
              <Button size="sm" variant="outline" onClick={() => setToken(null)}>
                Listo
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/* ------------------------------ Lista ------------------------------ */

function TokenListCard({
  brands,
  tokens,
  error,
  onReload,
}: {
  brands: BrandDto[] | null;
  tokens: TokenView[] | null;
  error: string | null;
  onReload: () => Promise<void>;
}) {
  // Activos primero; dentro de cada grupo se respeta el orden del API.
  const sorted = tokens && [...tokens].sort((a, b) => Number(!!a.revokedAt) - Number(!!b.revokedAt));

  return (
    <Card>
      <CardHeader>
        <CardTitle>Tokens</CardTitle>
        <CardDescription>Un token revocado deja de funcionar en la extensión.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {error && (
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm text-danger-text" role="alert">
              {error}
            </p>
            <Button size="sm" variant="outline" onClick={() => void onReload()}>
              Reintentar
            </Button>
          </div>
        )}
        {!sorted ? (
          !error && <p className="text-sm text-muted-foreground">Cargando…</p>
        ) : sorted.length === 0 ? (
          <p className="text-sm text-muted-foreground">Todavía no hay tokens. Crea el primero arriba.</p>
        ) : (
          <ul className="divide-y">
            {sorted.map((t) => (
              <TokenRow
                key={t.id}
                token={t}
                brand={brands?.find((b) => b.id === t.brandId)}
                brandsLoading={brands === null}
                onRevoked={onReload}
              />
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function TokenRow({
  token,
  brand,
  brandsLoading,
  onRevoked,
}: {
  token: TokenView;
  brand: BrandDto | undefined;
  brandsLoading: boolean;
  onRevoked: () => Promise<void>;
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const revoked = token.revokedAt !== null;

  async function revoke() {
    setBusy(true);
    setError(null);
    const res = await fetch(`${ENDPOINT}/${encodeURIComponent(token.id)}`, { method: "DELETE" }).catch(() => null);
    if (!res?.ok) {
      setError(await apiMessage(res, "No se pudo revocar el token"));
      setBusy(false);
      return;
    }
    await onRevoked();
    setBusy(false);
    setConfirming(false);
  }

  return (
    <li className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
      <div className={cn("min-w-0 space-y-1", revoked && "opacity-60")}>
        <div className="flex flex-wrap items-center gap-2">
          <span className="break-all text-sm font-semibold">{token.name}</span>
          {revoked && <Badge variant="secondary">Revocado</Badge>}
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          {brand ? (
            <BrandChip brand={brand} showName />
          ) : (
            <span>{brandsLoading ? "Cargando marca…" : "Marca no disponible"}</span>
          )}
          <span>Creado {dateFormat.format(new Date(token.createdAt))}</span>
          <span>Último uso {token.lastUsedAt ? relativeDate(token.lastUsedAt) : "nunca"}</span>
        </div>
        {error && (
          <p className="text-xs text-danger-text" role="alert">
            {error}
          </p>
        )}
      </div>
      {!revoked &&
        (confirming ? (
          <div className="flex gap-2">
            <Button size="sm" variant="destructive" onClick={() => void revoke()} disabled={busy}>
              {busy ? "Revocando…" : "Sí, revocar"}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setConfirming(false)} disabled={busy}>
              Cancelar
            </Button>
          </div>
        ) : (
          <Button size="sm" variant="outline" onClick={() => setConfirming(true)}>
            Revocar
          </Button>
        ))}
    </li>
  );
}

/* -------------------------- Instrucciones -------------------------- */

function InstallHelp() {
  return (
    <details className="rounded-md border">
      <summary className="cursor-pointer px-4 py-3 text-sm font-semibold">Cómo instalar la extensión</summary>
      <ol className="list-decimal space-y-1.5 border-t py-3 pl-9 pr-4 text-sm text-text-2">
        <li>
          Abre <code className="font-mono">chrome://extensions</code> y activa el «Modo de desarrollador».
        </li>
        <li>
          «Cargar descomprimida» y elige la carpeta{" "}
          <code className="break-all font-mono">extension/soci-whatsapp-web</code> del repositorio.
        </li>
        <li>Abre WhatsApp Web, pulsa el botón «Soci», ve a Ajustes, elige el servidor y pega el token.</li>
      </ol>
    </details>
  );
}
