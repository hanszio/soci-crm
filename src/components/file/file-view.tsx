"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { FichaPanel } from "@/components/ficha-panel";
import { EMPTY_TRAVELLER, FilePanel } from "@/components/file/file-panel";
import { NationalityBadge } from "@/components/file/country-picker";
import { TagEditor } from "@/components/file/tag-editor";
import { RelationPicker } from "@/components/file/relation-picker";
import { ClientFilePanel } from "@/components/file/client-file-panel";
import { travellerDisplayName } from "@/lib/traveller";
import type { ContactDto, FichaDto, FichaValue, TravellerDto } from "@/lib/types";

/** 024 — El File del pasajero en pantalla completa. */
export function FileView({ contactId }: { contactId: string }) {
  const [contact, setContact] = useState<ContactDto | null>(null);
  const [traveller, setTraveller] = useState<TravellerDto>(EMPTY_TRAVELLER);
  const [ficha, setFicha] = useState<FichaDto>({});
  const [missing, setMissing] = useState(false);
  const [key, setKey] = useState(0);

  const load = useCallback(async () => {
    const res = await fetch(`/api/contacts/${contactId}`).catch(() => null);
    if (!res?.ok) {
      setMissing(true);
      return;
    }
    const data = await res.json();
    setContact(data.contact);
    setTraveller(data.contact?.traveller ?? EMPTY_TRAVELLER);
    setFicha(data.contact?.ficha ?? {});
    setKey((k) => k + 1);
  }, [contactId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function saveFicha(patch: Record<string, FichaValue | null>) {
    await fetch(`/api/contacts/${contactId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ficha: patch }),
    }).catch(() => null);
    void load();
  }

  if (missing) {
    return (
      <div className="p-6 text-sm text-text-3">
        Contacto no encontrado.{" "}
        <Link href="/contacts" className="underline">
          Volver a Contactos
        </Link>
      </div>
    );
  }
  if (!contact) return <p className="p-6 text-sm text-text-3">Cargando…</p>;

  const display = travellerDisplayName({ name: contact.name, ...traveller });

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
        <div className="min-w-0">
          <h2 className="truncate text-[17px] font-bold tracking-tight">{display}</h2>
          <p className="flex flex-wrap items-center gap-x-3 text-xs text-text-3">
            <NationalityBadge code={traveller.nationality} />
            {contact.phone && <span className="font-mono">+{contact.phone}</span>}
            {display !== contact.name && <span>WhatsApp: {contact.name}</span>}
          </p>
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
        <div className="mx-auto grid max-w-5xl gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div className="rounded-lg border p-4">
            <FilePanel
              contactId={contactId}
              phone={contact.phone}
              traveller={traveller}
              onSaved={setTraveller}
              refreshKey={key}
              full
            />
          </div>
          <div className="space-y-6">
            <RelationPicker
              contactId={contactId}
              relation={contact.relation ?? null}
              onSaved={(relation) => setContact((c) => (c ? { ...c, relation } : c))}
              assistantDirect={contact.assistantDirect ?? false}
              onAssistantDirectSaved={(assistantDirect) => setContact((c) => (c ? { ...c, assistantDirect } : c))}
            />
            <ClientFilePanel contactId={contactId} />
            <TagEditor
              contactId={contactId}
              tags={contact.tags ?? []}
              onSaved={(tags) => setContact((c) => (c ? { ...c, tags } : c))}
            />
            <div className="rounded-lg border">
              <FichaPanel ficha={ficha} onSave={saveFicha} title="Otros datos" />
            </div>
            <div className="rounded-lg border p-4">
              <p className="kicker mb-2">Notas internas</p>
              {contact.notes ? (
                <p className="whitespace-pre-wrap text-xs leading-relaxed text-text-2">{contact.notes}</p>
              ) : (
                <p className="text-xs text-text-3">Sin notas.</p>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
