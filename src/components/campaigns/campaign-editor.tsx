"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { AttachmentsSection } from "@/components/campaigns/attachments-section";
import { MessageSection, type Sample } from "@/components/campaigns/message-section";
import { RecipientsSection } from "@/components/campaigns/recipients-section";
import {
  API,
  CAP_WARNING,
  ErrorText,
  errorText,
  jsonInit,
  PageFrame,
  request,
  selectClass,
  type CampaignDetailDto,
  type RecipientDto,
} from "@/components/campaigns/shared";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useBrands } from "@/components/brand-picker";
import { useCachedJson } from "@/lib/client-cache";

const HOURS = Array.from({ length: 25 }, (_, h) => h);

/** Borrador: las secciones del asistente. Los números se editan como texto y se validan al guardar. */
export function CampaignEditor({ campaign }: { campaign: CampaignDetailDto }) {
  const router = useRouter();
  const { brands } = useBrands();
  const brand = brands?.find((b) => b.id === campaign.brandId);
  const [form, setForm] = useState({
    name: campaign.name,
    greetings: campaign.greetings.length ? campaign.greetings : [""],
    bodies: campaign.bodies.length ? campaign.bodies : [""],
    textMode: campaign.textMode,
    captionMode: campaign.captionMode,
    delayMinSec: String(campaign.delayMinSec),
    delayMaxSec: String(campaign.delayMaxSec),
    typingSim: campaign.typingSim,
    dailyCap: String(campaign.dailyCap),
    windowStartHour: campaign.windowStartHour,
    windowEndHour: campaign.windowEndHour,
  });
  const [consent, setConsent] = useState(false);
  const [samples, setSamples] = useState<Sample[] | null>(null);
  const [busy, setBusy] = useState<"save" | "preview" | "start" | "delete" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Las columnas del CSV viajan con cada destinatario: basta mirar unos cuantos.
  const { data } = useCachedJson<{ recipients: RecipientDto[] }>(
    `${API}/${campaign.id}/recipients?limit=20&n=${campaign.counts.pendiente}`
  );
  const columns = [...new Set((data?.recipients ?? []).flatMap((r) => Object.keys(r.vars)))];

  const set = (patch: Partial<typeof form>) => {
    setForm((f) => ({ ...f, ...patch }));
    setNotice(null);
    if (patch.greetings || patch.bodies || patch.textMode) setSamples(null);
  };

  function save() {
    return request(
      `${API}/${campaign.id}`,
      jsonInit("PATCH", {
        ...form,
        greetings: form.greetings.filter((t) => t.trim()),
        bodies: form.bodies.filter((t) => t.trim()),
        delayMinSec: Number(form.delayMinSec),
        delayMaxSec: Number(form.delayMaxSec),
        dailyCap: Number(form.dailyCap),
      })
    );
  }

  async function run(kind: NonNullable<typeof busy>, task: () => Promise<unknown>) {
    setBusy(kind);
    setError(null);
    setNotice(null);
    try {
      await task();
    } catch (err) {
      setError(errorText(err));
    }
    setBusy(null);
  }

  const onSave = () =>
    run("save", async () => {
      await save();
      setNotice("Borrador guardado.");
    });
  // Los ejemplos salen de lo guardado.
  const onPreview = () =>
    run("preview", async () => {
      await save();
      const res = await request<{ samples: Sample[] }>(`${API}/${campaign.id}/preview`, { method: "POST" });
      setSamples(res.samples);
    });
  const onStart = () =>
    run("start", async () => {
      await save();
      await request(`${API}/${campaign.id}/state`, jsonInit("POST", { action: "start", consent }));
    });
  const onDelete = () =>
    run("delete", async () => {
      await request(`${API}/${campaign.id}`, { method: "DELETE" });
      router.replace("/campaigns");
    });

  const missing = [
    !form.name.trim() && "un nombre",
    campaign.counts.pendiente === 0 && "destinatarios",
    !form.bodies.some((b) => b.trim()) && "al menos un texto",
    !consent && "marcar la casilla de consentimiento",
  ].filter(Boolean);

  return (
    <PageFrame
      title={form.name || "Campaña"}
      back
      actions={
        <Button variant="outline" size="sm" onClick={onSave} disabled={busy !== null}>
          {busy === "save" ? "Guardando…" : "Guardar borrador"}
        </Button>
      }
    >
      <Card>
        <CardHeader>
          <CardTitle>1. Nombre y marca</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="campaign-name">Nombre</Label>
            <Input
              id="campaign-name"
              value={form.name}
              maxLength={80}
              onChange={(e) => set({ name: e.target.value })}
              className="max-w-md"
            />
          </div>
          {brand && <p className="text-sm text-muted-foreground">Marca: {brand.name}</p>}
        </CardContent>
      </Card>

      <RecipientsSection campaign={campaign} />
      <MessageSection
        value={form}
        columns={columns}
        onChange={set}
        samples={samples}
        previewing={busy === "preview"}
        onPreview={onPreview}
      />
      <AttachmentsSection campaign={campaign} captionMode={form.captionMode} onCaptionMode={(captionMode) => set({ captionMode })} />

      <Card>
        <CardHeader>
          <CardTitle>5. Ritmo y seguridad</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-4">
            <NumberField id="delay-min" label="Pausa mínima (segundos)" min={20} max={7200} value={form.delayMinSec} onChange={(delayMinSec) => set({ delayMinSec })} />
            <NumberField id="delay-max" label="Pausa máxima (segundos)" min={20} max={7200} value={form.delayMaxSec} onChange={(delayMaxSec) => set({ delayMaxSec })} />
            <NumberField id="daily-cap" label="Tope por día" min={1} max={200} value={form.dailyCap} onChange={(dailyCap) => set({ dailyCap })} />
          </div>
          {Number(form.dailyCap) > 40 && (
            <p role="alert" className="rounded-md border border-danger-soft bg-danger-tint p-3 text-sm font-semibold text-danger-text">
              {CAP_WARNING}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium">Enviar de</span>
            <HourSelect label="Desde" hours={HOURS.slice(0, 24)} value={form.windowStartHour} onChange={(windowStartHour) => set({ windowStartHour })} />
            <span>a</span>
            <HourSelect label="Hasta" hours={HOURS.slice(1)} value={form.windowEndHour} onChange={(windowEndHour) => set({ windowEndHour })} />
            <span className="text-muted-foreground">hora de {campaign.timezone}</span>
          </div>
          <label className="flex items-center gap-2 text-sm font-medium">
            <input
              type="checkbox"
              checked={form.typingSim}
              onChange={(e) => set({ typingSim: e.target.checked })}
              className="accent-primary"
            />
            Simular que se escribe el mensaje
          </label>
          <p className="rounded-md border border-warning-soft bg-warning-tint p-3 text-sm text-warning-text">
            Escribir primero a muchas personas desde tu WhatsApp puede hacer que bloqueen el número. Las variantes y las
            pausas ayudan, pero no hacen aceptable escribir a quien no te dio su número.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-4 pt-5">
          <label className="flex items-start gap-2 text-sm font-medium">
            <input
              type="checkbox"
              checked={consent}
              onChange={(e) => setConsent(e.target.checked)}
              className="mt-0.5 accent-primary"
            />
            Estas personas me dieron su número o ya son clientes
          </label>
          <ErrorText>{error}</ErrorText>
          {notice && (
            <p role="status" className="text-sm text-success-text">
              {notice}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={onStart} disabled={busy !== null || missing.length > 0}>
              {busy === "start" ? "Iniciando…" : "Iniciar"}
            </Button>
            <Button variant="outline" onClick={onSave} disabled={busy !== null}>
              Guardar borrador
            </Button>
            <span className="ml-auto flex items-center gap-2">
              {deleting ? (
                <>
                  <span className="text-sm">¿Eliminar este borrador?</span>
                  <Button variant="destructive" size="sm" onClick={onDelete} disabled={busy !== null}>
                    Sí, eliminar
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setDeleting(false)}>
                    No
                  </Button>
                </>
              ) : (
                <Button variant="ghost" size="sm" onClick={() => setDeleting(true)}>
                  Eliminar borrador
                </Button>
              )}
            </span>
          </div>
          {missing.length > 0 && <p className="text-xs text-muted-foreground">Para iniciar falta: {missing.join(", ")}.</p>}
        </CardContent>
      </Card>
    </PageFrame>
  );
}

function NumberField({
  id,
  label,
  value,
  min,
  max,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  min: number;
  max: number;
  onChange: (value: string) => void;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} type="number" min={min} max={max} value={value} onChange={(e) => onChange(e.target.value)} className="w-40" />
    </div>
  );
}

function HourSelect({
  label,
  hours,
  value,
  onChange,
}: {
  label: string;
  hours: number[];
  value: number;
  onChange: (hour: number) => void;
}) {
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(Number(e.target.value))} className={selectClass}>
      {hours.map((h) => (
        <option key={h} value={h}>
          {h}:00
        </option>
      ))}
    </select>
  );
}
