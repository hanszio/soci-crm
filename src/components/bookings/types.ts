/** 015 — Forma de una cita tal como la devuelve `GET /api/bookings`. */
export type Booking = {
  id: string;
  kind: "session" | "block";
  status: "agendada" | "realizada" | "no_show" | "cancelada";
  source: "manual" | "ai";
  scheduledAtUtc: string;
  durationMinutes: number;
  date: string;
  time: string;
  weekday: string;
  contact: { id: string; name: string; nationality?: string | null } | null;
  brandId?: string;
  conversationId: string | null;
  modality: "presencial" | "llamada" | "videollamada";
  connector: string | null;
  meetingLink: string | null;
  linkPending: boolean;
  isTest: boolean;
  notes: string | null;
};

export type Slot = { startUtc: string; label: string };

export const MODALITY_LABEL: Record<Booking["modality"], string> = {
  presencial: "Presencial",
  llamada: "Llamada",
  videollamada: "Videollamada",
};

export const STATUS_LABEL: Record<Booking["status"], string> = {
  agendada: "Agendada",
  realizada: "Realizada",
  no_show: "No asistió",
  cancelada: "Cancelada",
};
