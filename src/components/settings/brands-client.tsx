"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { BrandChip } from "@/components/brand-chip";
import { rememberBrand, useBrands, type BrandDto } from "@/components/brand-picker";
import { WeeklyHoursEditor, type WeeklyHours } from "@/components/settings/agenda-client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

/** 023 — Ajustes → Marcas: identidad, horario y número de cada una. */

type NumberInfo = {
  brandId: string;
  connection: {
    displayPhoneNumber: string | null;
    phoneNumberId: string;
    status: "connected" | "reconnect_required";
  } | null;
};

async function errorMessage(res: Response | null, fallback: string) {
  const data = (await res?.json().catch(() => null)) as {
    error?: { message?: string };
  } | null;
  return data?.error?.message ?? fallback;
}

export function BrandsClient({ waweb = false }: { waweb?: boolean }) {
  const { brands, reload } = useBrands();
  const [numbers, setNumbers] = useState<NumberInfo[]>([]);
  /** Id de la marca en edición, "new" para el alta, o null. */
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadNumbers = useCallback(async () => {
    const res = await fetch("/api/settings/whatsapp").catch(() => null);
    if (!res?.ok) return;
    const data = (await res.json()) as { connections: NumberInfo[] };
    setNumbers(data.connections);
  }, []);

  useEffect(() => {
    void loadNumbers();
  }, [loadNumbers]);

  async function archive(brand: BrandDto) {
    if (!window.confirm(`¿Archivar la marca «${brand.name}»?`)) return;
    setError(null);
    const res = await fetch(`/api/brands/${brand.id}`, { method: "DELETE" }).catch(
      () => null
    );
    if (!res?.ok) setError(await errorMessage(res, "No se pudo archivar"));
    void reload();
  }

  function done() {
    setEditing(null);
    void reload();
    void loadNumbers();
  }

  if (brands === null) {
    return <p className="text-sm text-muted-foreground">Cargando…</p>;
  }

  return (
    <div className="max-w-2xl space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="min-w-0 flex-1 text-sm text-muted-foreground">
          Cada marca tiene su número de WhatsApp, su agente y su información.
          Comparten equipo, contactos y embudo.
        </p>
        {editing !== "new" && (
          <Button size="sm" onClick={() => setEditing("new")}>
            Nueva marca
          </Button>
        )}
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      {editing === "new" && (
        <BrandForm brand={null} onDone={done} onCancel={() => setEditing(null)} />
      )}
      {brands.length === 0 && (
        <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
          No se pudieron cargar las marcas. Recarga la página.
        </p>
      )}
      {brands.map((b) => {
        if (editing === b.id) {
          return (
            <BrandForm key={b.id} brand={b} waweb={waweb} onDone={done} onCancel={() => setEditing(null)} />
          );
        }
        const number = numbers.find((n) => n.brandId === b.id)?.connection;
        return (
          <div
            key={b.id}
            data-testid="brand-row"
            className="flex flex-wrap items-center gap-3 rounded-lg border bg-card px-4 py-3"
          >
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-2 text-sm font-semibold">
                <BrandChip brand={b} showName />
                {b.isDefault && <Badge variant="secondary">Principal</Badge>}
              </p>
              <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                {number ? (
                  <>
                    <Badge variant={number.status === "connected" ? "success" : "warning"}>
                      {number.status === "connected" ? "Conectado" : "Reconectar"}
                    </Badge>
                    {number.displayPhoneNumber ?? number.phoneNumberId}
                  </>
                ) : b.whatsappTransport === "web" ? null : (
                  <Badge variant="secondary">Sin número</Badge>
                )}
                {b.whatsappTransport === "web" && <Badge variant="secondary">WhatsApp Web</Badge>}
              </p>
            </div>
            <Link
              href="/settings/whatsapp"
              onClick={() => rememberBrand(b.id)}
              className="text-sm font-semibold text-brand-text hover:underline"
            >
              {number ? "Ver número" : "Conectar número"}
            </Link>
            <Button size="sm" variant="outline" onClick={() => setEditing(b.id)}>
              Editar
            </Button>
            {!b.isDefault && (
              <Button size="sm" variant="secondary" onClick={() => void archive(b)}>
                Archivar
              </Button>
            )}
          </div>
        );
      })}
      {brands.length > 1 && <HouseRecognitionCard />}
    </div>
  );
}

/** 10c — Opciones del ajuste «cliente de la casa». */
const HOUSE_OPTIONS = [
  {
    value: "interno",
    label: "Interno",
    help: "El agente reconoce al cliente y no le vuelve a pedir datos, pero no nombra a las otras marcas.",
  },
  {
    value: "abierto",
    label: "Abierto",
    help: "El agente puede decirle que la marca es del mismo grupo y tratarlo como cliente del grupo.",
  },
] as const;
type HouseRecognition = (typeof HOUSE_OPTIONS)[number]["value"];

/**
 * 10c — Cliente de la casa: qué puede decir el agente cuando alguien que ya
 * tiene historia con una marca escribe a otra. Ajuste de toda la empresa.
 */
function HouseRecognitionCard() {
  const [mode, setMode] = useState<HouseRecognition | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      const res = await fetch("/api/brands").catch(() => null);
      const data = (await res?.json().catch(() => null)) as {
        houseRecognition?: HouseRecognition;
      } | null;
      setMode(data?.houseRecognition ?? "interno");
    })();
  }, []);

  async function choose(value: HouseRecognition) {
    if (value === mode) return;
    const prev = mode;
    setMode(value);
    setSaving(true);
    setError(null);
    const res = await fetch("/api/brands", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ houseRecognition: value }),
    }).catch(() => null);
    setSaving(false);
    if (!res?.ok) {
      setMode(prev);
      setError(await errorMessage(res, "No se pudo guardar el ajuste"));
    }
  }

  return (
    <Card data-testid="house-recognition">
      <CardHeader>
        <CardTitle>Cliente de la casa</CardTitle>
        <CardDescription>
          Cuando alguien que ya es cliente de una marca escribe a otra, el
          agente lo reconoce. Elige qué puede decirle.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        {mode === null ? (
          <p className="text-sm text-muted-foreground">Cargando…</p>
        ) : (
          <div role="radiogroup" aria-label="Cliente de la casa" className="space-y-2">
            {HOUSE_OPTIONS.map((o) => {
              const active = o.value === mode;
              return (
                <button
                  key={o.value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  disabled={saving}
                  onClick={() => void choose(o.value)}
                  className={cn(
                    "w-full rounded-md border px-3 py-2 text-left transition-colors",
                    active
                      ? "border-brand bg-brand-tint"
                      : "border-border hover:bg-accent"
                  )}
                >
                  <span
                    className={cn(
                      "block text-sm font-semibold",
                      active && "text-brand-text"
                    )}
                  >
                    {o.label}
                  </span>
                  <span className="block text-xs text-muted-foreground">{o.help}</span>
                </button>
              );
            })}
          </div>
        )}
        {error && <p className="text-sm text-destructive">{error}</p>}
      </CardContent>
    </Card>
  );
}

function BrandForm({
  waweb = false,
  brand,
  onDone,
  onCancel,
}: {
  brand: BrandDto | null;
  waweb?: boolean;
  onDone: () => void;
  onCancel: () => void;
}) {
  const [transport, setTransport] = useState<"api" | "web">(brand?.whatsappTransport ?? "api");
  const [name, setName] = useState(brand?.name ?? "");
  const [color, setColor] = useState(brand?.color ?? "");
  const [logo, setLogo] = useState(brand?.logo ?? "");
  const [address, setAddress] = useState(brand?.address ?? "");
  const [timezone, setTimezone] = useState(brand?.timezone ?? "America/Lima");
  const [hours, setHours] = useState<WeeklyHours>(
    (brand?.businessHours as WeeklyHours | null) ?? {}
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setSaving(true);
    setError(null);
    const res = await fetch(brand ? `/api/brands/${brand.id}` : "/api/brands", {
      method: brand ? "PATCH" : "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: name.trim(),
        color: color || null,
        logo: logo.trim() || null,
        address: address.trim() || null,
        timezone: timezone.trim(),
        businessHours: Object.keys(hours).length > 0 ? hours : null,
        ...(brand && waweb ? { whatsappTransport: transport } : {}),
      }),
    }).catch(() => null);
    setSaving(false);
    if (!res?.ok) {
      setError(await errorMessage(res, "No se pudo guardar la marca"));
      return;
    }
    onDone();
  }

  return (
    <Card data-testid="brand-form">
      <CardHeader>
        <CardTitle>{brand ? `Editar ${brand.name}` : "Nueva marca"}</CardTitle>
        <CardDescription>
          {brand
            ? "El agente usa estos datos al atender por el número de esta marca."
            : "Nace con una copia del agente de la marca principal; luego la ajustas en Agente."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="brand-name">Nombre</Label>
          <Input
            id="brand-name"
            maxLength={80}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="brand-color">Color</Label>
          <div className="flex items-center gap-3">
            <input
              id="brand-color"
              type="color"
              // El selector exige un hex; sin color elegido muestra gris neutro.
              value={color || "#808080"}
              onChange={(e) => setColor(e.target.value)}
              className="h-9 w-14 cursor-pointer rounded-sm border border-border bg-background p-1"
            />
            {color ? (
              <button
                type="button"
                onClick={() => setColor("")}
                className="text-xs text-brand-text hover:underline"
              >
                Usar el color de la empresa
              </button>
            ) : (
              <span className="text-xs text-muted-foreground">El de la empresa</span>
            )}
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="brand-logo">Logo (dirección de la imagen)</Label>
          <Input
            id="brand-logo"
            placeholder="https://tumarca.com/logo.png"
            value={logo}
            onChange={(e) => setLogo(e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="brand-address">Dirección</Label>
          <Input
            id="brand-address"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="brand-timezone">Zona horaria</Label>
          <Input
            id="brand-timezone"
            placeholder="America/Lima"
            value={timezone}
            onChange={(e) => setTimezone(e.target.value)}
          />
        </div>
        {brand && waweb && (
          <div className="space-y-1.5">
            <Label htmlFor="brand-transport">WhatsApp de la marca</Label>
            <select
              id="brand-transport"
              value={transport}
              onChange={(e) => setTransport(e.target.value === "web" ? "web" : "api")}
              className="h-9 w-full rounded-sm border border-border bg-background px-2 text-sm"
            >
              <option value="api">API de Meta (número conectado)</option>
              <option value="web">WhatsApp Web (la extensión)</option>
            </select>
            <p className="text-xs text-muted-foreground">
              {transport === "web"
                ? "Lo que respondas aquí o el agente lo envía la extensión desde WhatsApp Web; necesita una pestaña de WhatsApp Web abierta con la extensión. El automático queda apagado en todas las conversaciones: enciéndelo chat por chat."
                : "Los mensajes salen por el número conectado a la API de WhatsApp."}
            </p>
          </div>
        )}
        <div className="space-y-3">
          <p className="text-sm font-medium">Horario de atención</p>
          <WeeklyHoursEditor value={hours} onChange={setHours} />
        </div>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <div className="flex gap-2">
          <Button disabled={saving || !name.trim()} onClick={() => void save()}>
            {saving ? "Guardando…" : brand ? "Guardar marca" : "Crear marca"}
          </Button>
          <Button variant="outline" onClick={onCancel}>
            Cancelar
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
