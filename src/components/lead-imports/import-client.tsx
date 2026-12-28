"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, FileUp } from "lucide-react";
import { useBrands } from "@/components/brand-picker";
import {
  FIELD_LABELS,
  formatDateTime,
  IMPORT_STATUS_LABELS,
  IMPORT_STATUS_VARIANT,
  LANGUAGE_LABELS,
  SendCell,
  type SendStatus,
} from "@/components/lead-imports/labels";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useCachedJson } from "@/lib/client-cache";
import { countryFlag } from "@/lib/countries";
import { LEAD_FIELDS } from "@/lib/lead-csv";
import { normalizeTags } from "@/lib/tags";

/**
 * 027 — Contactos → Importar leads: subir el CSV de Meta, revisar qué se hará
 * con cada fila (sin escribir nada) y confirmar. El envío lo hace el servidor
 * uno por uno.
 */

const DEFAULT_TEMPLATE = "lead_formulario_bienvenida";
const PAGE = 50;

type Decision = { status: SendStatus; reason: string | null };
type PreviewRow = {
  line: number;
  name: string | null;
  phone: string | null;
  phoneRaw: string | null;
  phoneProblem: "vacio" | "imposible" | null;
  email: string | null;
  emailInvalid: string | null;
  country: string | null;
  nationality: string | null;
  days: string | null;
  language: "es" | "en" | "pt";
  action: "importar" | "repetida" | "ya_importada" | "invalida";
  send: { wa: Decision; email: Decision };
};
type Preview = {
  fileName: string;
  file: { encoding: string; delimiter: string };
  headers: string[];
  mapping: Record<string, string>;
  mappingSource: "guardada" | "sugerida" | "elegida";
  formNames: string[];
  formLanguage: "es" | "en" | "pt" | null;
  brand: { id: string; name: string; timezone: string; agentName: string; languages: string[] };
  email: { flag: boolean; configured: boolean; willSend: boolean };
  templates: { name: string; languages: string[] }[];
  summary: {
    total: number;
    toImport: number;
    invalid: number;
    repeated: number;
    alreadyImported: number;
    newContacts: number;
    existingContacts: number;
    wa: Record<string, number>;
    email: Record<string, number>;
  };
  rows: PreviewRow[];
};

type ImportListItem = {
  id: string;
  brand: { id: string; name: string };
  fileName: string;
  status: "activo" | "pausado" | "terminado";
  rows: number;
  wa: Record<SendStatus, number>;
  email: Record<SendStatus, number>;
  sendEmail: boolean;
  createdAt: string;
};

const ACTION_LABELS: Record<PreviewRow["action"], string> = {
  importar: "Se importa",
  repetida: "Repetida en el archivo",
  ya_importada: "Ya importada antes",
  invalida: "No se puede importar",
};

async function errorMessage(res: Response | null, fallback: string): Promise<string> {
  if (!res) return "Sin conexión. Inténtalo de nuevo.";
  const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
  return body?.error?.message ?? fallback;
}

export function ImportClient() {
  const router = useRouter();
  const { brands, multi } = useBrands();
  const [file, setFile] = useState<File | null>(null);
  const [brandId, setBrandId] = useState<string | null>(null);
  const [mapping, setMapping] = useState<Record<string, string> | null>(null);
  /** undefined = aún no elegida (se propone la de siempre al llegar la vista previa). */
  const [templateName, setTemplateName] = useState<string | null | undefined>(undefined);
  const [sendEmail, setSendEmail] = useState(false);
  const [extraTagsText, setExtraTagsText] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [shown, setShown] = useState(PAGE);
  const seq = useRef(0);

  const { data: history } = useCachedJson<{ imports: ImportListItem[] }>("/api/lead-imports");

  // Con una sola marca no hay selector: el servidor la resuelve sola.
  const effectiveBrand = multi ? (brandId ?? brands?.find((b) => b.isDefault)?.id ?? brands?.[0]?.id ?? null) : null;

  function options() {
    return {
      ...(effectiveBrand ? { brandId: effectiveBrand } : {}),
      ...(mapping ? { mapping } : {}),
      templateName: templateName || null,
      sendEmail,
    };
  }

  function formData(extra: Record<string, unknown> = {}) {
    const fd = new FormData();
    fd.set("file", file!);
    fd.set("options", JSON.stringify({ ...options(), ...extra }));
    return fd;
  }

  // Vista previa: cada cambio que altera lo que se hará la vuelve a pedir.
  const mappingKey = JSON.stringify(mapping);
  useEffect(() => {
    if (!file) return;
    if (multi && !effectiveBrand) return;
    const mine = ++seq.current;
    setLoading(true);
    setError(null);
    void (async () => {
      const res = await fetch("/api/lead-imports/preview", { method: "POST", body: formData() }).catch(() => null);
      if (mine !== seq.current) return;
      setLoading(false);
      if (!res?.ok) {
        setError(await errorMessage(res, "No se pudo leer el archivo"));
        return;
      }
      const data = (await res.json()) as Preview;
      if (mine !== seq.current) return;
      setPreview(data);
      setShown(PAGE);
      if (templateName === undefined) {
        const has = data.templates.some((t) => t.name === DEFAULT_TEMPLATE);
        setTemplateName(has ? DEFAULT_TEMPLATE : null);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file, effectiveBrand, mappingKey, templateName, sendEmail]);

  function onFile(f: File | null) {
    setFile(f);
    setPreview(null);
    setMapping(null);
    setError(null);
    setTemplateName(undefined);
  }

  function changeBrand(id: string) {
    setBrandId(id);
    setMapping(null);
    setTemplateName(undefined);
    setSendEmail(false);
  }

  const emailOk = preview?.email.flag && preview.email.configured;
  // Si la marca deja de tener correo listo, la casilla no se queda marcada.
  useEffect(() => {
    if (preview && !emailOk && sendEmail) setSendEmail(false);
  }, [preview, emailOk, sendEmail]);

  const extraTags = useMemo(() => normalizeTags(extraTagsText.split(",")), [extraTagsText]);

  async function confirm() {
    if (!file || !preview) return;
    setConfirming(true);
    setError(null);
    const res = await fetch("/api/lead-imports", {
      method: "POST",
      body: formData({ mapping: preview.mapping, extraTags }),
    }).catch(() => null);
    if (!res?.ok) {
      setConfirming(false);
      setError(await errorMessage(res, "No se pudo importar"));
      return;
    }
    const data = (await res.json()) as { import: { id: string } | null; result: { importId: string } };
    router.push(`/contacts/import/${data.import?.id ?? data.result.importId}`);
  }

  const s = preview?.summary;
  const sample = preview?.rows.find((r) => r.action === "importar");
  const waSendable = s?.wa["pendiente"] ?? 0;
  const mailSendable = s?.email["pendiente"] ?? 0;

  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center gap-3 border-b px-4 py-3 sm:px-6 sm:py-4">
        <Link
          href="/contacts"
          aria-label="Volver a Contactos"
          className="rounded p-1 text-text-3 hover:bg-accent hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" />
        </Link>
        <h2 className="text-[17px] font-bold tracking-tight">Importar leads</h2>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
        <div className="mx-auto max-w-5xl space-y-6">
          {/* 1. Archivo y marca */}
          <Card>
            <CardHeader>
              <CardTitle>1. Sube el archivo de Meta</CardTitle>
              <CardDescription>
                Es el CSV que descargas de tu formulario de clientes potenciales. Primero verás qué pasará con cada
                persona; no se guarda ni se envía nada hasta que confirmes.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {multi && brands && (
                <div className="space-y-1.5">
                  <Label htmlFor="import-brand">Marca</Label>
                  <select
                    id="import-brand"
                    value={effectiveBrand ?? ""}
                    onChange={(e) => changeBrand(e.target.value)}
                    className="h-9 w-full max-w-xs rounded-md border border-input bg-card px-2 text-sm"
                  >
                    {brands.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                  <p className="text-xs text-muted-foreground">
                    Define el número de WhatsApp, las plantillas y el embudo donde entran.
                  </p>
                </div>
              )}
              <div className="space-y-1.5">
                <Label htmlFor="import-file">Archivo (.csv)</Label>
                <input
                          id="import-file"
                  type="file"
                  accept=".csv,text/csv,text/plain"
                  onChange={(e) => onFile(e.target.files?.[0] ?? null)}
                  className="block w-full text-sm file:mr-3 file:rounded-full file:border file:border-border-strong file:bg-transparent file:px-3 file:py-1.5 file:text-sm file:font-semibold"
                />
              </div>
              {loading && <p className="text-sm text-muted-foreground">Leyendo el archivo…</p>}
              {error && (
                <p className="text-sm text-danger-text" role="alert">
                  {error}
                </p>
              )}
            </CardContent>
          </Card>

          {preview && s && (
            <>
              {/* 2. Qué se entendió */}
              <Card>
                <CardHeader>
                  <CardTitle>2. Revisa lo que entendí</CardTitle>
                  <CardDescription>
                    {preview.fileName} · {s.total} filas
                    {preview.formLanguage ? ` · formulario en ${LANGUAGE_LABELS[preview.formLanguage]?.toLowerCase()}` : ""}
                    {preview.mappingSource === "guardada" ? " · columnas recordadas de la vez anterior" : ""}
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-5">
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <Stat label="Se importan" value={s.toImport} />
                    <Stat label="Contactos nuevos" value={s.newContacts} />
                    <Stat label="Ya existían" value={s.existingContacts} />
                    <Stat
                      label="Se saltan"
                      value={s.invalid + s.repeated + s.alreadyImported}
                      hint={[
                        s.invalid ? `${s.invalid} inválidas` : "",
                        s.repeated ? `${s.repeated} repetidas` : "",
                        s.alreadyImported ? `${s.alreadyImported} ya importadas` : "",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    />
                  </div>

                  <details open={preview.mappingSource === "elegida" || undefined} className="rounded-md border">
                    <summary className="cursor-pointer px-3 py-2 text-sm font-semibold">
                      Columnas del archivo ({preview.headers.length})
                    </summary>
                    <div className="overflow-x-auto border-t">
                      <table className="w-full text-sm">
                        <thead className="kicker text-left">
                          <tr>
                            <th className="px-3 py-2 font-medium">En el archivo</th>
                            <th className="px-3 py-2 font-medium">Se guarda como</th>
                          </tr>
                        </thead>
                        <tbody>
                          {preview.headers.map((h) => (
                            <tr key={h} className="border-t">
                              <td className="px-3 py-1.5 font-mono text-xs">{h}</td>
                              <td className="px-3 py-1.5">
                                <select
                                  aria-label={`Campo para la columna ${h}`}
                                  value={preview.mapping[h] ?? "ignore"}
                                  onChange={(e) => setMapping({ ...preview.mapping, [h]: e.target.value })}
                                  className="h-8 rounded-md border border-input bg-card px-2 text-sm"
                                >
                                  {LEAD_FIELDS.map((f) => (
                                    <option key={f} value={f}>
                                      {FIELD_LABELS[f] ?? f}
                                    </option>
                                  ))}
                                </select>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </details>

                  <RowsTable rows={preview.rows} emailOn={sendEmail && Boolean(emailOk)} shown={shown} onMore={() => setShown((n) => n + PAGE)} />
                </CardContent>
              </Card>

              {/* 3. Qué se envía */}
              <Card>
                <CardHeader>
                  <CardTitle>3. Qué se les envía</CardTitle>
                  <CardDescription>
                    Quien ya escribió a tu WhatsApp no recibe la plantilla: queda en seguimiento. Quien pidió no recibir
                    mensajes no recibe nada.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-5">
                  <div className="space-y-1.5">
                    <Label htmlFor="import-template">Plantilla de WhatsApp</Label>
                    <select
                      id="import-template"
                      value={templateName ?? ""}
                      onChange={(e) => setTemplateName(e.target.value || null)}
                      className="h-9 w-full max-w-md rounded-md border border-input bg-card px-2 text-sm"
                    >
                      <option value="">No enviar WhatsApp</option>
                      {preview.templates.map((t) => (
                        <option key={t.name} value={t.name}>
                          {t.name} ({t.languages.join(", ")})
                        </option>
                      ))}
                    </select>
                    {preview.templates.length === 0 && (
                      <p className="text-xs text-warning-text">
                        Esta marca no tiene plantillas aprobadas todavía. Créala y espera la aprobación de Meta en{" "}
                        <Link href="/settings/templates" className="underline">
                          Ajustes → Plantillas
                        </Link>
                        ; mientras tanto solo se importan los contactos.
                      </p>
                    )}
                    {templateName && (
                      <p className="text-xs text-muted-foreground">
                        Sale en el idioma de cada persona cuando existe esa variante aprobada.
                      </p>
                    )}
                  </div>

                  {templateName && (
                    <div className="rounded-md border bg-secondary/40 p-3">
                      <p className="kicker mb-2">Variables de la plantilla</p>
                      <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
                        <VarRow n={1} label="Nombre" value={sample?.name?.split(" ")[0] ?? "nombre de la persona"} />
                        <VarRow n={2} label="Quien escribe" value={preview.brand.agentName} />
                        <VarRow n={3} label="Agencia" value={preview.brand.name} />
                        <VarRow n={4} label="Viaje" value={sample?.days ?? "lo que respondió sobre los días"} />
                      </dl>
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <label className="flex items-center gap-2 text-sm font-medium">
                      <input
                        type="checkbox"
                        checked={sendEmail && Boolean(emailOk)}
                        disabled={!emailOk}
                        onChange={(e) => setSendEmail(e.target.checked)}
                        className="accent-primary"
                      />
                      Enviar también correo
                    </label>
                    {!preview.email.flag ? (
                      <p className="text-xs text-muted-foreground">
                        El correo no está activado en esta instalación. Por ahora solo se envía WhatsApp.
                      </p>
                    ) : !preview.email.configured ? (
                      <p className="text-xs text-muted-foreground">
                        Esta marca aún no tiene su correo configurado.{" "}
                        <Link href="/settings/email" className="underline">
                          Configurarlo en Ajustes → Correo
                        </Link>
                        .
                      </p>
                    ) : (
                      <p className="text-xs text-muted-foreground">
                        Sale del correo de la agencia, solo a quien dejó su correo, con un enlace para darse de baja.
                      </p>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="import-tags">Etiquetas extra (opcional)</Label>
                    <Input
                      id="import-tags"
                      value={extraTagsText}
                      onChange={(e) => setExtraTagsText(e.target.value)}
                      placeholder="ej. brasil-diciembre, paquete-8-dias"
                      className="max-w-md"
                    />
                    <p className="text-xs text-muted-foreground">
                      Separadas por coma. Todos los contactos reciben siempre <b>formulario</b>
                      {extraTags.length ? (
                        <>
                          {" "}
                          y {extraTags.map((t) => `«${t}»`).join(", ")}
                        </>
                      ) : null}
                      .
                    </p>
                  </div>

                  <div className="rounded-md border border-warning-soft bg-warning-tint p-3 text-sm text-warning-text">
                    <p className="font-semibold">Cómo se envía</p>
                    <p className="mt-0.5">
                      Uno por uno, con pausa entre mensajes, solo de 9:00 a 20:00 (hora de {preview.brand.name}
                      {preview.brand.timezone ? `, ${preview.brand.timezone}` : ""}) y como máximo 200 por día. Lo que
                      no alcance hoy sigue mañana. Puedes pausar cuando quieras.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <Button onClick={() => void confirm()} disabled={confirming || s.toImport === 0 || loading}>
                      {confirming ? "Importando…" : `Confirmar e importar ${s.toImport}`}
                    </Button>
                    <p className="text-xs text-muted-foreground">
                      {waSendable} por WhatsApp
                      {sendEmail && emailOk ? ` · ${mailSendable} por correo` : ""}
                    </p>
                  </div>
                  {s.toImport === 0 && <p className="text-sm text-muted-foreground">No hay filas nuevas para importar.</p>}
                </CardContent>
              </Card>
            </>
          )}

          {/* Importaciones anteriores */}
          <Card>
            <CardHeader>
              <CardTitle>Importaciones anteriores</CardTitle>
            </CardHeader>
            <CardContent>
              {!history ? (
                <p className="text-sm text-muted-foreground">Cargando…</p>
              ) : history.imports.length === 0 ? (
                <p className="text-sm text-muted-foreground">Todavía no has importado nada.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="kicker text-left">
                      <tr>
                        <th className="py-2 pr-3 font-medium">Archivo</th>
                        <th className="py-2 pr-3 font-medium">Cuándo</th>
                        <th className="py-2 pr-3 font-medium">Estado</th>
                        <th className="py-2 pr-3 font-medium">Contactos</th>
                        <th className="py-2 pr-3 font-medium">WhatsApp</th>
                        <th className="py-2 font-medium">Correo</th>
                      </tr>
                    </thead>
                    <tbody>
                      {history.imports.map((i) => (
                        <tr key={i.id} className="border-t align-top">
                          <td className="py-2 pr-3">
                            <Link href={`/contacts/import/${i.id}`} className="font-medium hover:underline">
                              {i.fileName}
                            </Link>
                            {multi && <span className="block text-xs text-muted-foreground">{i.brand.name}</span>}
                          </td>
                          <td className="whitespace-nowrap py-2 pr-3 text-muted-foreground">{formatDateTime(i.createdAt)}</td>
                          <td className="py-2 pr-3">
                            <Badge variant={IMPORT_STATUS_VARIANT[i.status]}>{IMPORT_STATUS_LABELS[i.status]}</Badge>
                          </td>
                          <td className="py-2 pr-3">{i.rows}</td>
                          <td className="py-2 pr-3">
                            {i.wa.enviado}/{i.rows - i.wa.no_aplica - i.wa.saltado}
                          </td>
                          <td className="py-2">{i.sendEmail ? `${i.email.enviado}/${i.rows - i.email.no_aplica - i.email.saltado}` : "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: number; hint?: string }) {
  return (
    <div className="rounded-md border p-3">
      <p className="text-2xl font-bold tracking-tight">{value}</p>
      <p className="text-xs text-muted-foreground">{label}</p>
      {hint ? <p className="mt-0.5 text-[11px] text-text-3">{hint}</p> : null}
    </div>
  );
}

function VarRow({ n, label, value }: { n: number; label: string; value: string }) {
  return (
    <>
      <dt className="font-mono text-xs text-text-2">
        {`{{${n}}}`} <span className="font-sans">{label}</span>
      </dt>
      <dd>{value}</dd>
    </>
  );
}

function RowsTable({
  rows,
  shown,
  emailOn,
  onMore,
}: {
  rows: PreviewRow[];
  shown: number;
  emailOn: boolean;
  onMore: () => void;
}) {
  return (
    <div className="space-y-2">
      <p className="text-sm font-semibold">Fila por fila</p>
      <div className="overflow-x-auto rounded-md border">
        <table className="w-full min-w-[860px] text-sm" data-testid="preview-rows">
          <thead className="kicker bg-secondary/40 text-left">
            <tr>
              <th className="px-3 py-2 font-medium">Nombre</th>
              <th className="px-3 py-2 font-medium">Teléfono</th>
              <th className="px-3 py-2 font-medium">Correo</th>
              <th className="px-3 py-2 font-medium">País</th>
              <th className="px-3 py-2 font-medium">Días</th>
              <th className="px-3 py-2 font-medium">Idioma</th>
              <th className="px-3 py-2 font-medium">Qué pasa</th>
              <th className="px-3 py-2 font-medium">WhatsApp</th>
              <th className="px-3 py-2 font-medium">Correo</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, shown).map((r) => {
              const imported = r.action === "importar";
              return (
                <tr key={r.line} className="border-t align-top">
                  <td className="px-3 py-2">{r.name ?? <span className="text-text-3">Sin nombre</span>}</td>
                  <td className="px-3 py-2 font-mono text-xs">
                    {r.phone ? `+${r.phone}` : r.phoneRaw ? <span className="text-danger-text">{r.phoneRaw}</span> : "—"}
                    {r.phoneProblem === "imposible" && (
                      <span className="block font-sans text-[11px] text-danger-text">Número no válido</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-xs">
                    {r.email ?? (r.emailInvalid ? <span className="text-danger-text">{r.emailInvalid}</span> : "—")}
                  </td>
                  <td className="px-3 py-2">
                    {r.nationality || r.country ? `${countryFlag(r.nationality ?? r.country ?? "")} ${r.country ?? r.nationality}` : "—"}
                  </td>
                  <td className="px-3 py-2 text-xs">{r.days ?? "—"}</td>
                  <td className="px-3 py-2">{LANGUAGE_LABELS[r.language] ?? r.language}</td>
                  <td className="px-3 py-2">
                    <Badge variant={imported ? "success" : r.action === "invalida" ? "destructive" : "secondary"}>
                      {ACTION_LABELS[r.action]}
                    </Badge>
                  </td>
                  <td className="px-3 py-2">
                    {imported ? <SendCell status={r.send.wa.status} reason={r.send.wa.reason} /> : <span className="text-text-3">—</span>}
                  </td>
                  <td className="px-3 py-2">
                    {imported && emailOn ? (
                      <SendCell status={r.send.email.status} reason={r.send.email.reason} />
                    ) : (
                      <span className="text-text-3">—</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {shown < rows.length && (
        <Button variant="outline" size="sm" onClick={onMore}>
          <FileUp className="mr-1.5 h-4 w-4" />
          Ver más ({rows.length - shown} restantes)
        </Button>
      )}
    </div>
  );
}

