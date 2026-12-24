"use client";

import { useState } from "react";
import { CONTACT_RELATIONS, RELATION_LABEL, type ContactRelation } from "@/lib/relations";

/** Qué hace el agente con cada etiqueta, en una línea para quien la elige. */
const HINT: Record<ContactRelation, string> = {
  cliente_formal: "El agente lo trata de usted.",
  cliente_confianza: "De tú, sin jerga.",
  cliente_amigo: "De pata, pero serio con plazos, pagos y accesos.",
  proveedor: "Formal; no compromete pedidos ni pagos.",
  proveedor_amigo: "De pata; no compromete pedidos ni pagos.",
  equipo: "Corto y práctico; lo laboral lo ves tú.",
  conflicto: "El agente no responde: te lo pasa.",
  amigo: "El agente no conversa: te lo pasa.",
  postulante: "Respuesta fija de recepción del CV.",
  difusor: "Ignora cadenas y enlaces; solo responde preguntas.",
  bloqueado: "El agente no responde nada.",
};

/** 028 — Etiqueta de relación del contacto. La pone una persona; decide el trato del agente. */
export function RelationPicker({
  contactId,
  relation,
  onSaved,
}: {
  contactId: string;
  relation: string | null;
  onSaved: (relation: string | null) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current = CONTACT_RELATIONS.find((r) => r === relation) ?? null;

  async function save(next: ContactRelation | null) {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/contacts/${contactId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ relation: next }),
    }).catch(() => null);
    setBusy(false);
    if (!res?.ok) {
      setError("No se pudo guardar la relación");
      return;
    }
    onSaved(next);
  }

  return (
    <div className="rounded-lg border p-4" data-testid="relation-picker">
      <label htmlFor={`relation-${contactId}`} className="kicker mb-2 block">
        Relación
      </label>
      <select
        id={`relation-${contactId}`}
        value={current ?? ""}
        disabled={busy}
        onChange={(e) => void save((CONTACT_RELATIONS.find((r) => r === e.target.value) ?? null) as ContactRelation | null)}
        className="h-9 w-full rounded-sm border border-border bg-background px-2 text-sm"
      >
        <option value="">Sin etiqueta</option>
        {CONTACT_RELATIONS.map((r) => (
          <option key={r} value={r}>
            {RELATION_LABEL[r]}
          </option>
        ))}
      </select>
      <p className="mt-1.5 text-xs text-text-3">{current ? HINT[current] : "El agente usa el trato de la marca."}</p>
      {error && <p className="mt-1 text-xs text-destructive">{error}</p>}
    </div>
  );
}
