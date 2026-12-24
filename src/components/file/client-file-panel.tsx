"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type Work = { title: string; status: "en_curso" | "terminado" | "pausado"; since?: string | null; until?: string | null };
type Access = { label: string; swordPath: string };
type ClientFile = {
  company: string | null;
  industry: string | null;
  summary: string | null;
  works: Work[];
  pending: string[];
  accesses: Access[];
  notes: string | null;
  source: "generado" | "editado";
  updatedAt: string;
};

const EMPTY: ClientFile = {
  company: null,
  industry: null,
  summary: null,
  works: [],
  pending: [],
  accesses: [],
  notes: null,
  source: "editado",
  updatedAt: "",
};

const STATUS_LABEL: Record<Work["status"], string> = { en_curso: "En curso", terminado: "Terminado", pausado: "Pausado" };

const area = "w-full rounded-sm border border-border bg-background px-2 py-1.5 text-sm";

/**
 * 028 — File del cliente recurrente: lo que el agente sabe de él (empresa,
 * trabajos, pendientes). Las notas y los accesos no los lee el agente; de los
 * accesos solo se guarda dónde están en Sword, nunca el valor.
 */
export function ClientFilePanel({ contactId }: { contactId: string }) {
  const [file, setFile] = useState<ClientFile | null>(null);
  const [exists, setExists] = useState(false);
  const [draft, setDraft] = useState<ClientFile>(EMPTY);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      const res = await fetch(`/api/contacts/${contactId}/client-file`).catch(() => null);
      const data = (await res?.json().catch(() => null)) as { file?: ClientFile | null } | null;
      setFile(data?.file ?? EMPTY);
      setExists(Boolean(data?.file));
    })();
  }, [contactId]);

  async function propose() {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/contacts/${contactId}/client-file/generate`, { method: "POST" }).catch(() => null);
    setBusy(false);
    const data = (await res?.json().catch(() => null)) as { file?: ClientFile; error?: { message?: string } } | null;
    if (!res?.ok || !data?.file) {
      setError(data?.error?.message ?? "No se pudo proponer el file");
      return;
    }
    setFile(data.file);
    setExists(true);
  }

  async function save() {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/contacts/${contactId}/client-file`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        company: draft.company?.trim() || null,
        industry: draft.industry?.trim() || null,
        summary: draft.summary?.trim() || null,
        works: draft.works.filter((w) => w.title.trim()),
        pending: draft.pending.map((p) => p.trim()).filter(Boolean),
        accesses: draft.accesses.filter((a) => a.label.trim() && a.swordPath.trim()),
        notes: draft.notes?.trim() || null,
      }),
    }).catch(() => null);
    setBusy(false);
    const data = (await res?.json().catch(() => null)) as { file?: ClientFile; error?: { message?: string } } | null;
    if (!res?.ok || !data?.file) {
      setError(data?.error?.message ?? "No se pudo guardar el file");
      return;
    }
    setFile(data.file);
    setExists(true);
    setEditing(false);
  }

  if (!file) return <div className="rounded-lg border p-4 text-xs text-text-3">Cargando file…</div>;

  if (!editing) {
    return (
      <div className="rounded-lg border p-4" data-testid="client-file">
        <div className="mb-2 flex items-center justify-between gap-2">
          <p className="kicker">File del cliente</p>
          <div className="flex items-center gap-3">
            {exists && (
              <a href={`/api/contacts/${contactId}/client-file?download=1`} className="text-xs font-semibold text-brand-text hover:underline">
                Exportar JSON
              </a>
            )}
            {file.source !== "editado" || !exists ? (
              <button
                type="button"
                disabled={busy}
                className="text-xs font-semibold text-brand-text hover:underline disabled:opacity-50"
                onClick={() => void propose()}
              >
                {busy ? "Leyendo el historial…" : "Proponer con IA"}
              </button>
            ) : null}
            <button
              type="button"
              className="text-xs font-semibold text-brand-text hover:underline"
              onClick={() => {
                setDraft(file);
                setEditing(true);
              }}
            >
              {exists ? "Editar" : "Crear file"}
            </button>
          </div>
        </div>
        {error && <p className="mb-2 text-xs text-destructive">{error}</p>}
        {!exists ? (
          <p className="text-xs text-text-3">Sin file. Para clientes recurrentes: empresa, trabajos y pendientes que el agente debe conocer.</p>
        ) : (
          <div className="space-y-2 text-xs leading-relaxed text-text-2">
            {file.source === "generado" && <p className="text-text-3">Generado desde el historial; revísalo y corrige lo que haga falta.</p>}
            {file.company && (
              <p>
                <span className="font-semibold text-foreground">{file.company}</span>
                {file.industry ? ` · ${file.industry}` : ""}
              </p>
            )}
            {file.summary && <p className="whitespace-pre-wrap">{file.summary}</p>}
            {file.works.length > 0 && (
              <ul className="list-disc pl-4">
                {file.works.map((w, i) => (
                  <li key={i}>
                    {w.title} <span className="text-text-3">· {STATUS_LABEL[w.status]}</span>
                  </li>
                ))}
              </ul>
            )}
            {file.pending.length > 0 && <p>Pendientes: {file.pending.join(" · ")}</p>}
            {file.accesses.length > 0 && (
              <p className="text-text-3">Accesos en Sword: {file.accesses.map((a) => a.label).join(" · ")}</p>
            )}
          </div>
        )}
      </div>
    );
  }

  const set = (patch: Partial<ClientFile>) => setDraft((d) => ({ ...d, ...patch }));

  return (
    <div className="space-y-3 rounded-lg border p-4" data-testid="client-file-form">
      <p className="kicker">File del cliente</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <Input placeholder="Empresa" value={draft.company ?? ""} onChange={(e) => set({ company: e.target.value })} />
        <Input placeholder="Rubro" value={draft.industry ?? ""} onChange={(e) => set({ industry: e.target.value })} />
      </div>
      <textarea
        className={area}
        rows={3}
        placeholder="Resumen: quién es y qué hacemos con él"
        value={draft.summary ?? ""}
        onChange={(e) => set({ summary: e.target.value })}
      />
      <div className="space-y-1.5">
        <p className="text-xs font-medium">Trabajos</p>
        {draft.works.map((w, i) => (
          <div key={i} className="flex gap-2">
            <Input
              value={w.title}
              placeholder="Trabajo"
              onChange={(e) => set({ works: draft.works.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)) })}
            />
            <select
              value={w.status}
              aria-label="Estado del trabajo"
              onChange={(e) =>
                set({ works: draft.works.map((x, j) => (j === i ? { ...x, status: e.target.value as Work["status"] } : x)) })
              }
              className="h-9 rounded-sm border border-border bg-background px-2 text-sm"
            >
              {(Object.keys(STATUS_LABEL) as Work["status"][]).map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABEL[s]}
                </option>
              ))}
            </select>
            <Button variant="outline" size="sm" onClick={() => set({ works: draft.works.filter((_, j) => j !== i) })}>
              Quitar
            </Button>
          </div>
        ))}
        <Button variant="outline" size="sm" onClick={() => set({ works: [...draft.works, { title: "", status: "en_curso" }] })}>
          Agregar trabajo
        </Button>
      </div>
      <div className="space-y-1.5">
        <p className="text-xs font-medium">Pendientes (uno por línea)</p>
        <textarea
          className={area}
          rows={3}
          value={draft.pending.join("\n")}
          onChange={(e) => set({ pending: e.target.value.split("\n") })}
        />
      </div>
      <div className="space-y-1.5">
        <p className="text-xs font-medium">Accesos (solo dónde están en Sword, nunca la contraseña)</p>
        {draft.accesses.map((a, i) => (
          <div key={i} className="flex gap-2">
            <Input
              value={a.label}
              placeholder="Hosting, Meta Business…"
              onChange={(e) => set({ accesses: draft.accesses.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })}
            />
            <Input
              value={a.swordPath}
              placeholder="Ruta en Sword"
              onChange={(e) => set({ accesses: draft.accesses.map((x, j) => (j === i ? { ...x, swordPath: e.target.value } : x)) })}
            />
            <Button variant="outline" size="sm" onClick={() => set({ accesses: draft.accesses.filter((_, j) => j !== i) })}>
              Quitar
            </Button>
          </div>
        ))}
        <Button variant="outline" size="sm" onClick={() => set({ accesses: [...draft.accesses, { label: "", swordPath: "" }] })}>
          Agregar acceso
        </Button>
      </div>
      <div className="space-y-1.5">
        <p className="text-xs font-medium">Notas internas (el agente no las lee)</p>
        <textarea className={area} rows={3} value={draft.notes ?? ""} onChange={(e) => set({ notes: e.target.value })} />
      </div>
      {error && <p className="text-xs text-destructive">{error}</p>}
      <div className="flex gap-2">
        <Button disabled={busy} onClick={() => void save()}>
          {busy ? "Guardando…" : "Guardar file"}
        </Button>
        <Button variant="outline" onClick={() => setEditing(false)}>
          Cancelar
        </Button>
      </div>
    </div>
  );
}
