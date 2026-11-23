"use client";

import { useState } from "react";
import { Download, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

async function errorMessage(res: Response | null, fallback: string) {
  if (!res) return fallback;
  const data = (await res.json().catch(() => null)) as {
    error?: { message?: string };
  } | null;
  return data?.error?.message ?? fallback;
}

/**
 * 020 — «Datos del contacto»: descargar todo lo guardado y borrarlo para
 * siempre. Solo se pinta para owner y admin (el servidor lo vuelve a exigir).
 */
export function ContactDataSection({
  contactId,
  contactName,
  onPurged,
}: {
  contactId: string;
  contactName: string;
  /** Tras borrar: cerrar la conversación abierta y refrescar la lista. */
  onPurged: () => void;
}) {
  const [downloading, setDownloading] = useState(false);
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState("");
  const [purging, setPurging] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const nameMatches =
    confirm.trim().toLowerCase() === contactName.trim().toLowerCase() &&
    confirm.trim().length > 0;

  async function download() {
    setDownloading(true);
    setError(null);
    const res = await fetch(`/api/contacts/${contactId}/export`).catch(
      () => null
    );
    setDownloading(false);
    if (!res?.ok) {
      setError(await errorMessage(res, "No se pudieron descargar los datos"));
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `contacto-${contactId}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  async function purge() {
    if (!nameMatches || purging) return;
    setPurging(true);
    setError(null);
    const res = await fetch(`/api/contacts/${contactId}/purge`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ confirmName: confirm }),
    }).catch(() => null);
    setPurging(false);
    if (!res?.ok) {
      setError(await errorMessage(res, "No se pudo borrar el contacto"));
      return;
    }
    setOpen(false);
    setConfirm("");
    onPurged();
  }

  return (
    <section className="border-b p-4" data-testid="contact-data-section">
      <p className="kicker mb-2">Datos del contacto</p>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          data-testid="contact-download"
          disabled={downloading}
          onClick={() => void download()}
        >
          <Download className="h-4 w-4" strokeWidth={1.7} />
          {downloading ? "Descargando…" : "Descargar datos"}
        </Button>
        <Button
          size="sm"
          variant="outline"
          data-testid="contact-purge"
          className="text-destructive hover:text-destructive"
          onClick={() => {
            setError(null);
            setConfirm("");
            setOpen(true);
          }}
        >
          <Trash2 className="h-4 w-4" strokeWidth={1.7} />
          Borrar definitivamente
        </Button>
      </div>
      {error && !open && <p className="mt-2 text-xs text-destructive">{error}</p>}

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <button
            aria-label="Cancelar el borrado"
            tabIndex={-1}
            onClick={() => !purging && setOpen(false)}
            className="absolute inset-0 bg-overlay"
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="purge-title"
            className="relative w-full max-w-md rounded-lg border bg-background p-5 shadow-pop"
          >
            <h4 id="purge-title" className="text-[15px] font-bold tracking-tight">
              Borrar a {contactName} para siempre
            </h4>
            <p className="mt-2 text-sm text-text-2">
              Se borrarán sus conversaciones, mensajes, adjuntos y citas. Esto{" "}
              <strong>no se puede deshacer</strong>. Si quieres conservar una
              copia, descarga sus datos antes.
            </p>
            <div className="mt-4 space-y-1.5">
              <Label htmlFor="purge-confirm">
                Escribe el nombre del contacto para confirmar
              </Label>
              <Input
                id="purge-confirm"
                data-testid="contact-purge-confirm-input"
                autoComplete="off"
                placeholder={contactName}
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
              />
            </div>
            {error && <p className="mt-2 text-xs text-destructive">{error}</p>}
            <div className="mt-4 flex justify-end gap-2">
              <Button
                variant="outline"
                disabled={purging}
                onClick={() => setOpen(false)}
              >
                Cancelar
              </Button>
              <Button
                data-testid="contact-purge-confirm"
                variant="destructive"
                disabled={!nameMatches || purging}
                onClick={() => void purge()}
              >
                {purging ? "Borrando…" : "Borrar definitivamente"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
