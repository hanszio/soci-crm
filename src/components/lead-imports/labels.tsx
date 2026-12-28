import { Badge } from "@/components/ui/badge";

/** 027 — Textos de pantalla para los códigos del servidor (nada de jerga en la UI). */

export const REASON_LABELS: Record<string, string> = {
  baja: "Pidió no recibir mensajes",
  baja_correo: "Pidió no recibir correos",
  ya_escribio: "Ya escribió: solo seguimiento",
  sin_telefono: "Sin teléfono válido",
  sin_plantilla: "No se eligió plantilla",
  sin_nombre: "Sin nombre",
  sin_email: "Sin correo",
  correo_apagado: "Correo no activado",
  sin_smtp: "Correo sin configurar",
  sin_contacto: "Contacto no encontrado",
};

export function reasonLabel(reason: string | null | undefined): string | null {
  if (!reason) return null;
  return REASON_LABELS[reason] ?? reason;
}

export type SendStatus = "pendiente" | "enviado" | "saltado" | "fallo" | "no_aplica";

const STATUS_LABELS: Record<SendStatus, string> = {
  pendiente: "Pendiente",
  enviado: "Enviado",
  saltado: "Saltado",
  fallo: "Falló",
  no_aplica: "No aplica",
};

const STATUS_VARIANT: Record<SendStatus, "success" | "destructive" | "secondary" | "warning" | "outline"> = {
  pendiente: "warning",
  enviado: "success",
  saltado: "secondary",
  fallo: "destructive",
  no_aplica: "outline",
};

export function statusLabel(s: SendStatus): string {
  return STATUS_LABELS[s];
}

/** Estado de un canal y, debajo, el motivo si lo hay. */
export function SendCell({
  status,
  reason,
  pendingLabel = "Se enviará",
}: {
  status: SendStatus;
  reason: string | null;
  pendingLabel?: string;
}) {
  const why = reasonLabel(reason);
  return (
    <div className="space-y-0.5">
      <Badge variant={STATUS_VARIANT[status]}>{status === "pendiente" ? pendingLabel : STATUS_LABELS[status]}</Badge>
      {why && <p className="text-[11px] leading-tight text-muted-foreground">{why}</p>}
    </div>
  );
}

export const LANGUAGE_LABELS: Record<string, string> = {
  pt: "Portugués",
  es: "Español",
  en: "Inglés",
};

export const FIELD_LABELS: Record<string, string> = {
  fullName: "Nombre completo",
  firstName: "Nombre",
  lastName: "Apellido",
  phone: "Teléfono",
  email: "Correo",
  country: "País de residencia",
  nationality: "Nacionalidad",
  days: "Días de viaje",
  metaLeadId: "ID del lead",
  createdTime: "Fecha del formulario",
  adId: "ID del anuncio",
  adName: "Anuncio",
  adsetId: "ID del conjunto",
  adsetName: "Conjunto de anuncios",
  campaignId: "ID de campaña",
  campaignName: "Campaña",
  formId: "ID del formulario",
  formName: "Formulario",
  isOrganic: "Orgánico",
  platform: "Plataforma",
  leadStatus: "Estado en Meta",
  extra: "Otra respuesta (va a la ficha)",
  ignore: "Ignorar columna",
};

export const IMPORT_STATUS_LABELS: Record<string, string> = {
  activo: "Enviando",
  pausado: "En pausa",
  terminado: "Terminada",
};

export const IMPORT_STATUS_VARIANT: Record<string, "success" | "warning" | "secondary"> = {
  activo: "warning",
  pausado: "secondary",
  terminado: "success",
};

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("es", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
}
