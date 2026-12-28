"use client";

import { useState } from "react";
import { X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { MAX_TAGS, MAX_TAG_LEN, normalizeTag, normalizeTags } from "@/lib/tags";

/**
 * 027 — Etiquetas del contacto en el File: chips con quitar y un campo para
 * agregar (Enter o coma). Se guardan en minúsculas, sin repetir.
 */
export function TagEditor({
  contactId,
  tags,
  onSaved,
}: {
  contactId: string;
  tags: string[];
  onSaved: (tags: string[]) => void;
}) {
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(next: string[]) {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/contacts/${contactId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ tags: next }),
    }).catch(() => null);
    setBusy(false);
    if (!res?.ok) {
      setError("No se pudo guardar las etiquetas");
      return;
    }
    const data = (await res.json().catch(() => null)) as { contact?: { tags?: string[] } } | null;
    onSaved(data?.contact?.tags ?? next);
  }

  function add() {
    const parts = draft.split(",");
    const merged = normalizeTags([...tags, ...parts.map((p) => normalizeTag(p) ?? "")]);
    setDraft("");
    if (merged.length === tags.length) return;
    void save(merged);
  }

  return (
    <div className="rounded-lg border p-4" data-testid="tag-editor">
      <p className="kicker mb-2">Etiquetas</p>
      <div className="flex flex-wrap items-center gap-1.5">
        {tags.length === 0 && <span className="text-xs text-text-3">Sin etiquetas.</span>}
        {tags.map((t) => (
          <span
            key={t}
            className="inline-flex items-center gap-1 rounded-full border bg-secondary py-0.5 pl-2.5 pr-1 text-xs font-medium text-text-2"
          >
            {t}
            <button
              type="button"
              disabled={busy}
              onClick={() => void save(tags.filter((x) => x !== t))}
              aria-label={`Quitar etiqueta ${t}`}
              className="rounded-full p-0.5 text-text-3 hover:bg-accent hover:text-foreground disabled:opacity-50"
            >
              <X className="h-3 w-3" />
            </button>
          </span>
        ))}
      </div>
      {tags.length < MAX_TAGS && (
        <Input
          value={draft}
          maxLength={MAX_TAG_LEN * 4}
          disabled={busy}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === ",") {
              e.preventDefault();
              add();
            }
          }}
          onBlur={() => draft.trim() && add()}
          placeholder="Agregar etiqueta y pulsar Enter"
          aria-label="Agregar etiqueta"
          className="mt-3 h-8 text-xs"
        />
      )}
      {error && (
        <p className="mt-2 text-xs text-danger-text" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
