"use client";

import { useEffect, useRef, useState } from "react";
import {
  API,
  ErrorText,
  errorText,
  fileClass,
  jsonInit,
  request,
  selectClass,
  Stat,
  type CampaignDetailDto,
} from "@/components/campaigns/shared";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useCachedJson } from "@/lib/client-cache";
import { cn } from "@/lib/utils";

type CsvPreview = {
  headers: string[];
  suggested: { phone: string | null; name: string | null };
  sample: string[][];
  rows: number;
  phones: { invalid: number; withoutCountryCode: number; completed: number } | null;
};

type Counts = { read: number; added: number; invalid: number; duplicated: number; optedOut: number };

const COUNTRY_CODE = /^\+?[1-9]\d{0,3}$/;

export function RecipientsSection({ campaign }: { campaign: CampaignDetailDto }) {
  const [source, setSource] = useState<"csv" | "tags">("csv");
  const [counts, setCounts] = useState<Counts | null>(null);
  const loaded = Object.values(campaign.counts).reduce((a, b) => a + b, 0);

  return (
    <Card>
      <CardHeader>
        <CardTitle>2. Destinatarios</CardTitle>
        <CardDescription>
          Sube un CSV o usa las etiquetas de tus contactos. Quien pidió no recibir mensajes queda fuera siempre. Los
          números del CSV se guardan como contactos de la marca.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex gap-1.5">
          {(["csv", "tags"] as const).map((s) => (
            <button
              key={s}
              type="button"
              aria-pressed={source === s}
              onClick={() => setSource(s)}
              className={cn(
                "rounded-full border px-3 py-1 text-xs font-semibold",
                source === s ? "border-brand bg-brand-tint text-brand-text" : "border-border-strong text-text-2"
              )}
            >
              {s === "csv" ? "Archivo CSV" : "Etiquetas de contactos"}
            </button>
          ))}
        </div>

        {source === "csv" ? (
          <CsvSource campaign={campaign} onImported={setCounts} />
        ) : (
          <TagSource campaign={campaign} onImported={setCounts} />
        )}

        {counts && (
          <div role="status" className="space-y-2">
            <p className="text-sm font-semibold">Resultado de la última carga ({counts.read} leídos)</p>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Stat label="Válidos agregados" value={counts.added} />
              <Stat label="Inválidos" value={counts.invalid} />
              <Stat label="Duplicados" value={counts.duplicated} />
              <Stat label="De baja" value={counts.optedOut} />
            </div>
          </div>
        )}
        <p className="text-sm">
          En la campaña: <b className="tabular-nums">{campaign.counts.pendiente}</b> por enviar
          {loaded > campaign.counts.pendiente ? ` · ${loaded - campaign.counts.pendiente} omitidos` : ""}
        </p>
      </CardContent>
    </Card>
  );
}

type SourceProps = { campaign: CampaignDetailDto; onImported: (counts: Counts) => void };

function CsvSource({ campaign, onImported }: SourceProps) {
  const [file, setFile] = useState<File | null>(null);
  const [phone, setPhone] = useState("");
  /** undefined = la columna sugerida; "" = sin nombre. */
  const [name, setName] = useState<string | undefined>(undefined);
  const [code, setCode] = useState(campaign.defaultCountryCode ?? "");
  const [preview, setPreview] = useState<CsvPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Cambia tras agregar: vacía el campo y deja volver a elegir el mismo archivo.
  const [round, setRound] = useState(0);
  const seq = useRef(0);
  const savedCode = useRef(campaign.defaultCountryCode ?? "");

  const codeValid = code.trim() === "" || COUNTRY_CODE.test(code.trim());
  const phoneColumn = phone || preview?.suggested.phone || "";
  const nameColumn = name ?? preview?.suggested.name ?? "";

  function post(commit: boolean, mapping: { phone: string; name: string | null } | null) {
    const form = new FormData();
    form.set("file", file!);
    const query = new URLSearchParams({ commit: commit ? "1" : "0" });
    if (mapping) query.set("mapping", JSON.stringify(mapping));
    return request<{ preview: CsvPreview; counts: Counts }>(`${API}/${campaign.id}/csv?${query}`, {
      method: "POST",
      body: form,
    });
  }

  // El código de país se guarda antes: el servidor completa los números con él.
  useEffect(() => {
    if (!file || !codeValid) return;
    const mine = ++seq.current;
    const timer = setTimeout(async () => {
      setBusy(true);
      setError(null);
      try {
        const next = code.trim().replace("+", "");
        if (next !== savedCode.current) {
          await request(`${API}/${campaign.id}`, jsonInit("PATCH", { defaultCountryCode: next || null }));
          savedCode.current = next;
        }
        const res = await post(false, phone ? { phone, name: null } : null);
        if (mine === seq.current) setPreview(res.preview);
      } catch (err) {
        if (mine === seq.current) setError(errorText(err));
      }
      if (mine === seq.current) setBusy(false);
    }, 400);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file, phone, code]);

  async function commit() {
    setBusy(true);
    setError(null);
    try {
      const res = await post(true, { phone: phoneColumn, name: nameColumn || null });
      onImported(res.counts);
      setFile(null);
      setPreview(null);
      setRound((n) => n + 1);
    } catch (err) {
      setError(errorText(err));
    }
    setBusy(false);
  }

  const phones = preview?.phones;

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor="campaign-csv">Archivo (.csv, hasta 5000 filas)</Label>
        <input
          id="campaign-csv"
          key={round}
          type="file"
          accept=".csv,text/csv,text/plain"
          onChange={(e) => {
            setFile(e.target.files?.[0] ?? null);
            setPreview(null);
            setPhone("");
            setName(undefined);
            setError(null);
          }}
          className={fileClass}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="campaign-code">Código de país por defecto</Label>
        <Input
          id="campaign-code"
          value={code}
          inputMode="numeric"
          placeholder="51"
          onChange={(e) => setCode(e.target.value)}
          className="max-w-[8rem]"
        />
        <p className={cn("text-xs", codeValid ? "text-muted-foreground" : "text-danger-text")}>
          {codeValid ? "Se antepone a los números que vengan sin él (51 es Perú)." : "Son de 1 a 4 dígitos, por ejemplo 51."}
        </p>
      </div>
      <ErrorText>{error}</ErrorText>
      {busy && <p className="text-sm text-muted-foreground">Procesando…</p>}

      {file && preview && (
        <>
          <div className="flex flex-wrap gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="campaign-phone-col">Columna del teléfono</Label>
              <select
                id="campaign-phone-col"
                value={phoneColumn}
                onChange={(e) => setPhone(e.target.value)}
                className={`${selectClass} block`}
              >
                <option value="" disabled>
                  Elige una columna
                </option>
                {preview.headers.map((h) => (
                  <option key={h} value={h}>
                    {h}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="campaign-name-col">Columna del nombre</Label>
              <select
                id="campaign-name-col"
                value={nameColumn}
                onChange={(e) => setName(e.target.value)}
                className={`${selectClass} block`}
              >
                <option value="">Sin nombre</option>
                {preview.headers.map((h) => (
                  <option key={h} value={h}>
                    {h}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            Todas las columnas quedan como variables del mensaje: {preview.headers.map((h) => `{{${h}}}`).join(", ")}
          </p>
          <div className="overflow-x-auto rounded-md border">
            <table className="w-full text-xs">
              <thead className="text-left">
                <tr>
                  {preview.headers.map((h, i) => (
                    <th key={i} className="whitespace-nowrap px-3 py-2 font-semibold">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {preview.sample.map((row, i) => (
                  <tr key={i} className="border-t">
                    {preview.headers.map((_, j) => (
                      <td key={j} className="max-w-[14rem] truncate px-3 py-1.5">
                        {row[j]}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {phones && (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Stat label="Filas" value={preview.rows} />
              <Stat label="Teléfonos válidos" value={preview.rows - phones.invalid} />
              <Stat label="Inválidos" value={phones.invalid} />
              <Stat label="Completados con el código" value={phones.completed} />
            </div>
          )}
          {!!phones?.withoutCountryCode && (
            <p role="alert" className="rounded-md border border-warning-soft bg-warning-tint p-3 text-sm text-warning-text">
              {phones.withoutCountryCode} números no tienen código de país: indica el código por defecto (por ejemplo 51
              para Perú). Si los agregas así, el mensaje podría no llegar o llegarle a otra persona.
            </p>
          )}
          <Button onClick={commit} disabled={busy || !phoneColumn || !codeValid}>
            Agregar destinatarios
          </Button>
        </>
      )}
    </div>
  );
}

function TagSource({ campaign, onImported }: SourceProps) {
  const { data, error: loadError } = useCachedJson<{ tags?: Record<string, number> }>(
    `/api/contacts?brands=${encodeURIComponent(campaign.brandId)}`
  );
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const tags = Object.entries(data?.tags ?? {}).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "es"));

  async function add() {
    setBusy(true);
    setError(null);
    try {
      const res = await request<{ counts: Counts }>(
        `${API}/${campaign.id}/recipients`,
        jsonInit("POST", { tags: selected })
      );
      onImported(res.counts);
      setSelected([]);
    } catch (err) {
      setError(errorText(err));
    }
    setBusy(false);
  }

  if (!data) {
    return <p className="text-sm text-muted-foreground">{loadError ? "No se pudieron cargar las etiquetas." : "Cargando…"}</p>;
  }
  if (tags.length === 0) {
    return <p className="text-sm text-muted-foreground">Los contactos de esta marca no tienen etiquetas todavía.</p>;
  }
  return (
    <div className="space-y-3">
      <div role="group" aria-label="Etiquetas" className="flex flex-wrap gap-1.5">
        {tags.map(([tag, n]) => {
          const on = selected.includes(tag);
          return (
            <button
              key={tag}
              type="button"
              aria-pressed={on}
              onClick={() => setSelected(on ? selected.filter((t) => t !== tag) : [...selected, tag])}
              className={cn(
                "rounded-full border px-3 py-1 text-xs font-semibold",
                on ? "border-brand bg-brand-tint text-brand-text" : "border-border-strong text-text-2"
              )}
            >
              {tag} <span className="font-mono text-[10px]">{n}</span>
            </button>
          );
        })}
      </div>
      <ErrorText>{error}</ErrorText>
      <Button onClick={add} disabled={busy || selected.length === 0}>
        Agregar destinatarios
      </Button>
    </div>
  );
}
