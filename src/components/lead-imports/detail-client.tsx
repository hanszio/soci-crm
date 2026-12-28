"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Pause, Play, RotateCw } from "lucide-react";
import {
  formatDateTime,
  IMPORT_STATUS_LABELS,
  IMPORT_STATUS_VARIANT,
  LANGUAGE_LABELS,
  SendCell,
  type SendStatus,
} from "@/components/lead-imports/labels";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { LeadImportDto, LeadImportRowDto } from "@/server/lead-imports";

/**
 * 027 — Detalle de una importación: avance por canal, estado de cada fila,
 * pausar/reanudar y reintentar lo que falló. Se actualiza solo cada 10 s
 * mientras la importación sigue enviando.
 */

const REFRESH_MS = 10_000;
const PAGE = 50;

type Detail = { import: LeadImportDto; rows: LeadImportRowDto[] };
type Filter = "todas" | SendStatus;

const FILTERS: { id: Filter; label: string }[] = [
  { id: "todas", label: "Todas" },
  { id: "pendiente", label: "Pendientes" },
  { id: "enviado", label: "Enviadas" },
  { id: "saltado", label: "Saltadas" },
  { id: "fallo", label: "Con fallo" },
];

export function ImportDetailClient({ importId }: { importId: string }) {
  const [detail, setDetail] = useState<Detail | null>(null);
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("todas");
  const [shown, setShown] = useState(PAGE);

  const load = useCallback(async () => {
    const res = await fetch(`/api/lead-imports/${importId}`, { cache: "no-store" }).catch(() => null);
    if (!res) return;
    if (res.status === 404 || res.status === 403) return setMissing(true);
    if (res.ok) setDetail((await res.json()) as Detail);
  }, [importId]);

  useEffect(() => {
    void load();
  }, [load]);

  const status = detail?.import.status;
  useEffect(() => {
    if (status !== "activo") return;
    const t = setInterval(() => void load(), REFRESH_MS);
    return () => clearInterval(t);
  }, [status, load]);

  async function setStatus(next: "activo" | "pausado") {
    setBusy(true);
    setMessage(null);
    await fetch(`/api/lead-imports/${importId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status: next }),
    }).catch(() => null);
    await load();
    setBusy(false);
  }

  async function retry() {
    setBusy(true);
    setMessage(null);
    const res = await fetch(`/api/lead-imports/${importId}/retry`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ channel: "all" }),
    }).catch(() => null);
    if (res?.ok) {
      const d = (await res.json()) as { retried: { whatsapp: number; email: number } };
      const n = d.retried.whatsapp + d.retried.email;
      setMessage(n > 0 ? `Se reintentarán ${n} envíos.` : "No había nada que reintentar.");
    } else {
      setMessage("No se pudo reintentar. Inténtalo de nuevo.");
    }
    await load();
    setBusy(false);
  }

  if (missing) {
    return (
      <div className="p-6 text-sm text-text-3">
        Importación no encontrada.{" "}
        <Link href="/contacts/import" className="underline">
          Volver a Importar leads
        </Link>
      </div>
    );
  }
  if (!detail) return <p className="p-6 text-sm text-text-3">Cargando…</p>;

  const imp = detail.import;
  const failed = imp.wa.fallo + (imp.sendEmail ? imp.email.fallo : 0);
  const rows = detail.rows.filter(
    (r) => filter === "todas" || r.wa.status === filter || (imp.sendEmail && r.email.status === filter)
  );

  return (
    <div className="flex h-full flex-col">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3 sm:px-6 sm:py-4">
        <div className="flex min-w-0 items-center gap-3">
          <Link
            href="/contacts/import"
            aria-label="Volver a Importar leads"
            className="rounded p-1 text-text-3 hover:bg-accent hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 truncate text-[17px] font-bold tracking-tight">
              <span className="truncate">{imp.fileName}</span>
              <Badge variant={IMPORT_STATUS_VARIANT[imp.status]}>{IMPORT_STATUS_LABELS[imp.status]}</Badge>
            </h2>
            <p className="text-xs text-text-3">
              {imp.brand.name} · {formatDateTime(imp.createdAt)}
              {imp.formLanguage ? ` · formulario en ${LANGUAGE_LABELS[imp.formLanguage]?.toLowerCase()}` : ""}
              {imp.extraTags.length ? ` · etiquetas: formulario, ${imp.extraTags.join(", ")}` : " · etiqueta: formulario"}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {imp.status === "activo" && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void setStatus("pausado")}>
              <Pause className="mr-1.5 h-4 w-4" />
              Pausar
            </Button>
          )}
          {imp.status === "pausado" && (
            <Button size="sm" disabled={busy} onClick={() => void setStatus("activo")}>
              <Play className="mr-1.5 h-4 w-4" />
              Reanudar
            </Button>
          )}
          <Button size="sm" variant="outline" disabled={busy || failed === 0} onClick={() => void retry()}>
            <RotateCw className="mr-1.5 h-4 w-4" />
            Reintentar fallidos{failed ? ` (${failed})` : ""}
          </Button>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
        <div className="mx-auto max-w-5xl space-y-6">
          {message && (
            <p className="text-sm text-text-2" role="status">
              {message}
            </p>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <Progress title="WhatsApp" counts={imp.wa} total={imp.rows} />
            {imp.sendEmail ? (
              <Progress title="Correo" counts={imp.email} total={imp.rows} />
            ) : (
              <Card>
                <CardHeader>
                  <CardTitle>Correo</CardTitle>
                </CardHeader>
                <CardContent className="text-sm text-muted-foreground">No se eligió enviar correo en esta importación.</CardContent>
              </Card>
            )}
          </div>

          <p className="text-sm text-muted-foreground">
            {imp.created} {imp.created === 1 ? "contacto nuevo" : "contactos nuevos"} · {imp.existing}{" "}
            {imp.existing === 1 ? "ya existía" : "ya existían"} · {imp.invalid}{" "}
            {imp.invalid === 1 ? "fila no válida" : "filas no válidas"} · {imp.rows}{" "}
            {imp.rows === 1 ? "guardada" : "guardadas"}.
            {imp.status === "activo" ? " Los envíos salen uno por uno de 9:00 a 20:00; esta pantalla se actualiza sola." : ""}
          </p>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {FILTERS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => {
                    setFilter(f.id);
                    setShown(PAGE);
                  }}
                  className={
                    "rounded-full border px-2.5 py-[3px] text-[12px] font-semibold transition-colors " +
                    (filter === f.id
                      ? "border-brand bg-brand-tint text-brand-text"
                      : "border-border-strong bg-background text-text-2 hover:border-text-3")
                  }
                >
                  {f.label}
                </button>
              ))}
            </div>
            <div className="overflow-x-auto rounded-md border">
              <table className="w-full min-w-[760px] text-sm" data-testid="import-rows">
                <thead className="kicker bg-secondary/40 text-left">
                  <tr>
                    <th className="px-3 py-2 font-medium">Contacto</th>
                    <th className="px-3 py-2 font-medium">Idioma</th>
                    <th className="px-3 py-2 font-medium">WhatsApp</th>
                    <th className="px-3 py-2 font-medium">Cuándo</th>
                    <th className="px-3 py-2 font-medium">Correo</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-3 py-6 text-center text-sm text-text-3">
                        Ninguna fila con ese estado.
                      </td>
                    </tr>
                  )}
                  {rows.slice(0, shown).map((r) => (
                    <tr key={r.id} className="border-t align-top">
                      <td className="px-3 py-2">
                        {r.contactId ? (
                          <Link href={`/contacts/${r.contactId}`} className="font-medium hover:underline">
                            {r.data.name ?? "Sin nombre"}
                          </Link>
                        ) : (
                          (r.data.name ?? "Sin nombre")
                        )}
                        <span className="block font-mono text-[11px] text-text-3">
                          {r.data.phone ? `+${r.data.phone}` : (r.data.email ?? "—")}
                        </span>
                      </td>
                      <td className="px-3 py-2">{LANGUAGE_LABELS[r.data.language] ?? r.data.language}</td>
                      <td className="px-3 py-2">
                        <SendCell status={r.wa.status} reason={r.wa.reason} pendingLabel="Pendiente" />
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-xs text-muted-foreground">
                        {r.wa.sentAt ? formatDateTime(r.wa.sentAt) : "—"}
                      </td>
                      <td className="px-3 py-2">
                        {imp.sendEmail || r.email.status !== "no_aplica" ? (
                          <>
                            <SendCell status={r.email.status} reason={r.email.reason} pendingLabel="Pendiente" />
                            {r.email.status === "fallo" && r.email.nextAttemptAt && (
                              <p className="text-[11px] text-muted-foreground">
                                Reintento {formatDateTime(r.email.nextAttemptAt)}
                              </p>
                            )}
                          </>
                        ) : (
                          <span className="text-text-3">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {shown < rows.length && (
              <Button variant="outline" size="sm" onClick={() => setShown((n) => n + PAGE)}>
                Ver más ({rows.length - shown} restantes)
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function Progress({ title, counts, total }: { title: string; counts: Record<SendStatus, number>; total: number }) {
  // El avance cuenta lo que debía enviarse: lo que no aplica o se saltó no suma ni resta.
  const due = counts.pendiente + counts.enviado + counts.fallo;
  const pct = due === 0 ? 0 : Math.round((counts.enviado / due) * 100);
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div
          role="progressbar"
          aria-valuenow={pct}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={`Avance de ${title}`}
          className="h-2 overflow-hidden rounded-full bg-accent"
        >
          <div className="h-full rounded-full bg-brand transition-[width]" style={{ width: `${pct}%` }} />
        </div>
        <p className="text-sm">
          {due === 0 ? "Nada por enviar" : <><b>{counts.enviado}</b> de {due} enviados</>}
          {total > due ? <span className="text-muted-foreground"> · {total - due} no aplican</span> : null}
        </p>
        <dl className="grid grid-cols-4 gap-2 text-center text-xs">
          <Count label="Pendientes" n={counts.pendiente} />
          <Count label="Enviados" n={counts.enviado} />
          <Count label="Saltados" n={counts.saltado} />
          <Count label="Con fallo" n={counts.fallo} danger={counts.fallo > 0} />
        </dl>
      </CardContent>
    </Card>
  );
}

function Count({ label, n, danger }: { label: string; n: number; danger?: boolean }) {
  return (
    <div className="rounded-md border px-1 py-1.5">
      <dd className={"text-base font-bold " + (danger ? "text-danger-text" : "")}>{n}</dd>
      <dt className="text-[11px] text-muted-foreground">{label}</dt>
    </div>
  );
}
