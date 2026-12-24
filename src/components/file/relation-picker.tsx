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
  familia: "Privado: ni el agente ni el asistente lo leen o escriben.",
};

/** 028 — Etiqueta de relación del contacto. La pone una persona; decide el trato del agente. */
export function RelationPicker({
  contactId,
  relation,
  onSaved,
  assistantDirect = false,
  onAssistantDirectSaved,
}: {
  contactId: string;
  relation: string | null;
  onSaved: (relation: string | null) => void;
  /** 029 — El asistente personal le escribe sin pedir confirmación. */
  assistantDirect?: boolean;
  onAssistantDirectSaved?: (value: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [direct, setDirect] = useState(assistantDirect);
  const current = CONTACT_RELATIONS.find((r) => r === relation) ?? null;

  async function patch(body: Record<string, unknown>, failure: string): Promise<boolean> {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/contacts/${contactId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }).catch(() => null);
    setBusy(false);
    if (!res?.ok) setError(failure);
    return Boolean(res?.ok);
  }

  async function save(next: ContactRelation | null) {
    if (await patch({ relation: next }, "No se pudo guardar la relación")) onSaved(next);
  }

  async function saveDirect(next: boolean) {
    setDirect(next);
    if (await patch({ assistantDirect: next }, "No se pudo guardar el envío directo")) onAssistantDirectSaved?.(next);
    else setDirect(!next);
  }

  const hidden = current === "familia" || current === "bloqueado";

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
      {onAssistantDirectSaved && !hidden && (
        <label className="mt-3 flex items-start gap-2 text-sm" data-testid="assistant-direct">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={direct}
            disabled={busy}
            onChange={(e) => void saveDirect(e.target.checked)}
          />
          <span>
            Envío directo del asistente
            <span className="block text-xs text-text-3">
              Tu asistente de voz le escribe sin pedirte confirmación. Sin marcar, siempre te pregunta antes.
            </span>
          </span>
        </label>
      )}
      {error && <p className="mt-1 text-xs text-destructive">{error}</p>}
    </div>
  );
}
