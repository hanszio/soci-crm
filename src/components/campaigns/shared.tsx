import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { invalidate } from "@/lib/client-cache";
import type { WaWebCampaignStatus, WaWebRecipientReason, WaWebRecipientStatus } from "@/lib/db/schema";

/** Tipos, textos y ayudas de las pantallas de campañas de WhatsApp Web. */

export const API = "/api/waweb-campaigns";

export type CampaignDto = {
  id: string;
  brandId: string;
  name: string;
  status: WaWebCampaignStatus;
  greetings: string[];
  bodies: string[];
  textMode: "junto" | "separado";
  captionMode: "texto_aparte" | "comentario_del_primer_adjunto";
  delayMinSec: number;
  delayMaxSec: number;
  typingSim: boolean;
  dailyCap: number;
  windowStartHour: number;
  windowEndHour: number;
  timezone: string;
  defaultCountryCode: string | null;
  total: number;
  sent: number;
  failed: number;
  skipped: number;
  consecutiveFailures: number;
};

export type AttachmentDto = {
  id: string;
  kind: "pdf" | "image" | "video" | "audio" | "document";
  fileName: string;
  fileSize: number;
};

export type CampaignDetailDto = CampaignDto & {
  attachments: AttachmentDto[];
  counts: Record<WaWebRecipientStatus, number>;
};

export type RecipientDto = {
  id: string;
  phone: string;
  name: string | null;
  vars: Record<string, string>;
  status: WaWebRecipientStatus;
  reason: WaWebRecipientReason | null;
  sentAt: string | null;
};

type Variant = "success" | "destructive" | "secondary" | "warning" | "outline";

export const CAMPAIGN_STATUS: Record<WaWebCampaignStatus, { label: string; variant: Variant }> = {
  borrador: { label: "Borrador", variant: "secondary" },
  activa: { label: "Activa", variant: "success" },
  pausada: { label: "Pausada", variant: "warning" },
  terminada: { label: "Terminada", variant: "outline" },
  cancelada: { label: "Cancelada", variant: "destructive" },
};

export const RECIPIENT_STATUS: Record<WaWebRecipientStatus, { label: string; variant: Variant }> = {
  pendiente: { label: "Pendiente", variant: "warning" },
  en_curso: { label: "Enviando", variant: "secondary" },
  enviado: { label: "Enviado", variant: "success" },
  fallido: { label: "Fallido", variant: "destructive" },
  omitido: { label: "Omitido", variant: "outline" },
};

export const REASONS: Record<WaWebRecipientReason, string> = {
  baja: "Pidió no recibir mensajes",
  numero_invalido: "El número no está en WhatsApp",
  bloqueado: "No se le pudo escribir (bloqueado)",
  duplicado: "Repetido",
  error: "Error al enviar",
  cancelado: "Campaña cancelada",
};

export const CAP_WARNING =
  "Más de 40 por día aumenta mucho el riesgo de que WhatsApp bloquee el número. WhatsApp Web no tiene un cupo oficial: este tope es tuyo.";

export function StatusBadge({ status }: { status: WaWebCampaignStatus }) {
  const s = CAMPAIGN_STATUS[status];
  return <Badge variant={s.variant}>{s.label}</Badge>;
}

export const selectClass =
  "h-9 rounded-md border border-input bg-card px-2 text-sm disabled:cursor-not-allowed disabled:opacity-50";

export const fileClass =
  "block w-full text-sm file:mr-3 file:rounded-full file:border file:border-solid file:border-border-strong file:bg-transparent file:px-3 file:py-1.5 file:text-sm file:font-semibold file:text-foreground";

export function ErrorText({ children }: { children: string | null }) {
  return children ? (
    <p className="text-sm text-danger-text" role="alert">
      {children}
    </p>
  ) : null;
}

export function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-md border px-3 py-2">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-lg font-bold tabular-nums">{value}</p>
    </div>
  );
}

export function PageFrame({
  title,
  back,
  actions,
  children,
}: {
  title: string;
  back?: boolean;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="flex h-full flex-col">
      <header className="flex flex-wrap items-center gap-3 border-b px-4 py-3 sm:px-6 sm:py-4">
        {back && (
          <Link
            href="/campaigns"
            aria-label="Volver a Campañas"
            className="rounded p-1 text-text-3 hover:bg-accent hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4" />
          </Link>
        )}
        <h2 className="min-w-0 truncate text-[17px] font-bold tracking-tight">{title}</h2>
        <div className="ml-auto flex flex-wrap items-center gap-2">{actions}</div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
        <div className="mx-auto max-w-4xl space-y-6">{children}</div>
      </div>
    </div>
  );
}

/**
 * Pide al API y devuelve el JSON; un error lanza con el mensaje del servidor.
 * Todo lo que escribe marca como vieja la caché de campañas.
 */
export async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init).catch(() => null);
  if (!res) throw new Error("Sin conexión. Inténtalo de nuevo.");
  const body = (await res.json().catch(() => null)) as (T & { error?: { message?: string } }) | null;
  if (!res.ok || !body) throw new Error(body?.error?.message ?? "No se pudo completar. Inténtalo de nuevo.");
  if (init?.method) invalidate(API);
  return body;
}

export function jsonInit(method: string, body: unknown): RequestInit {
  return { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
}

export function errorText(err: unknown): string {
  return err instanceof Error ? err.message : "No se pudo completar. Inténtalo de nuevo.";
}
