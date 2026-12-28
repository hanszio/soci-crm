/** DTOs que viajan por la API interna (lado cliente). */

import type { Channel } from "@/lib/channels";

/** 023 — Lo que la pantalla necesita para pintar la marca de una fila o tarjeta. */
export type BrandRefDto = {
  id: string;
  name: string;
  /** Hex del acento; null ⇒ el acento de la empresa. */
  color: string | null;
  logo: string | null;
  /** 028: `web` = la marca atiende por la extensión de WhatsApp Web. Ausente = `api`. */
  transport?: "api" | "web";
};

/**
 * 023 paso 10c — Cliente de la casa: lo que una marca sabe de los tratos del
 * mismo contacto en las otras. Sin montos ni conversaciones: lo ve también
 * quien solo tiene acceso a esta marca.
 */
export type HouseDto = {
  /** Tiene trato en otra marca de la empresa. */
  isReturning: boolean;
  /** Hoy está en servicio con otra marca. */
  inService: boolean;
  otherBrands: {
    id: string;
    name: string;
    color: string | null;
    stageKind: StageKind;
  }[];
};

/**
 * 10c — Un trato del contacto en una marca, para el panel del contacto. Los
 * montos y la conversación solo viajan si el usuario ve esa marca (y, los
 * montos, si su rol los ve).
 */
export type HouseDealDto = {
  brand: BrandRefDto;
  stage: { name: string; kind: StageKind };
  /** Hoy está en servicio con esta marca. */
  inServiceToday: boolean;
  serviceStartDate: string | null;
  serviceEndDate: string | null;
  /** Ausentes en marcas que el usuario no ve. */
  leadId?: string;
  conversationId?: string | null;
  amountCents?: number | null;
  currency?: string | null;
};

export type ContactHouseDto = {
  isReturning: boolean;
  /** Marca con la que está en servicio hoy, o null. */
  inServiceWith: string | null;
  deals: HouseDealDto[];
};

export type ConversationDto = {
  id: string;
  /** 023: marca de la conversación (la del número al que escribió el cliente). */
  brand: BrandRefDto;
  /** 023 paso 10c: tratos del mismo contacto en las otras marcas. */
  house: HouseDto;
  /** 014: canal de la conversacion, para el distintivo de la bandeja. */
  channel: Channel;
  contact: {
    id: string;
    name: string;
    phone: string | null;
    /** 020: ISO de cuando pidió no recibir mensajes (baja), o null. */
    optedOutAt: string | null;
    /** 024: nacionalidad ISO del File del pasajero. */
    nationality?: string | null;
    /** 027: etiquetas del contacto. */
    tags?: string[];
    /** 028: etiqueta de relación (cliente_amigo, proveedor…), o null. */
    relation?: string | null;
  };
  stageName: string | null;
  /** 020: ISO de cuando las reglas la marcaron como publicidad, o null. */
  spamAt: string | null;
  /** 020: qué regla la marcó (masivo, rafaga, contenido), o null. */
  spamRule: string | null;
  aiEnabled: boolean;
  handoffAt: string | null;
  handoffReason: string | null;
  /** 030 — Reporte para quien sigue tras el traspaso. */
  handoffSummary?: string | null;
  lastInboundAt: string | null;
  lastMessageAt: string | null;
  unreadCount: number;
  windowOpen: boolean;
  windowRemainingMs: number;
  preview: string | null;
  /** Qué hace el agente ahora mismo (en vivo por SSE `agent.activity`). */
  agentActivity: AgentActivityDto;
};

/** Esperando su turno (retraso humano), pensando, o nada. */
export type AgentActivityDto =
  | { state: "idle" }
  | { state: "waiting"; until: string }
  | { state: "thinking"; since: string };

/** 008 — Adjunto de un mensaje, para previsualización en el hilo. */
export type MessageMediaDto = {
  assetId: string;
  kind:
    | "image"
    | "video"
    | "audio"
    | "document"
    | "sticker"
    | "location"
    | "contacts";
  mimeType: string | null;
  fileName: string | null;
  fileSize: number | null;
  caption: string | null;
  fetchStatus: "available" | "pending" | "failed";
  /** location {latitude, longitude, name?, address?} / contacts (subset). */
  payload: unknown;
};

export type MessageDto = {
  id: string;
  conversationId: string;
  direction: "in" | "out";
  type: string;
  text: string | null;
  status: "pending" | "sent" | "delivered" | "read" | "failed";
  /** Motivo del fallo en lenguaje llano cuando status = "failed". */
  error: string | null;
  aiGenerated: boolean;
  /** 008 — Origen del saliente (en entrantes viene 'operator' y se ignora). */
  origin: "ai" | "operator" | "manual" | "template";
  media: MessageMediaDto | null;
  createdAt: string;
};

export type TemplateDto = {
  id: string;
  name: string;
  language: string;
  category: string;
  body: string;
  status: "draft" | "pending" | "approved" | "rejected";
  rejectionReason: string | null;
};

export type StageDto = {
  id: string;
  name: string;
  position: number;
  kind: StageKind;
};

/**
 * 025 — Tipos de etapa. `operation` (servicio en curso) y `closed` (servicio
 * finalizado) son posventa: para los totales de venta cuentan como vendido.
 */
export type StageKind = "open" | "won" | "lost" | "operation" | "closed";

/** ¿El trato está vendido? (`won`, `operation` o `closed`). */
export function isSoldKind(kind: StageKind): boolean {
  return kind === "won" || kind === "operation" || kind === "closed";
}

/** Un dato de la ficha. Escalar a propósito: ver `server/bot/ficha`. */
export type FichaValue = string | number | boolean;

/**
 * Ficha de calificación del lead. Claves libres: cada negocio califica
 * distinto, así que las define quien pregunta —el agente o el dueño— y el CRM
 * no las cablea.
 */
export type FichaDto = Record<string, FichaValue>;

export type ContactDto = {
  id: string;
  name: string;
  /** null en contactos que llegaron solo con BSUID (003). */
  phone: string | null;
  notes: string | null;
  /** Etapa del embudo del lead asociado; null si el contacto no tiene lead. */
  stageName: string | null;
  archivedAt: string | null;
  /** De dónde salió el prospecto, capturada o deducida. */
  source?: SourceDto;
  /** Prioridad del lead asociado; null si nadie la fijó. */
  priority?: PriorityValue | null;
  /** Lo que se sabe del lead. `{}` mientras nadie haya calificado. */
  ficha?: FichaDto;
  /** 024 — Datos del titular del File del pasajero. */
  traveller?: TravellerDto;
  /** 027 — Etiquetas en minúsculas (`formulario`, `seguimiento`…). */
  tags?: string[];
  /** 028 — Etiqueta de relación, o null. */
  relation?: string | null;
  /** 029 — El asistente personal le escribe sin pedir confirmación. */
  assistantDirect?: boolean;
  /** 027 — ISO de la baja de correo, o null. */
  emailOptedOutAt?: string | null;
};

/** 024 — Titular del File del pasajero. */
export type TravellerDto = {
  treatment: "sr" | "sra" | "srta" | "dr" | "dra" | null;
  firstName: string | null;
  lastName: string | null;
  /** ISO 3166-1 alfa-2. */
  nationality: string | null;
  nationalitySource: "cliente" | "manual" | "telefono" | null;
  email: string | null;
  preferredLanguage: "es" | "en" | "pt" | null;
  extra: { dieta?: string; alergias?: string; condicionFisica?: string; preferencias?: string };
  /** Campos que escribió una persona (la IA no los pisa). */
  manualFields: string[];
};

/** 024 — Un viaje del File. */
export type TripDto = {
  id: string;
  brand: { id: string; name: string; color: string | null } | null;
  leadId: string | null;
  title: string | null;
  startDate: string;
  endDate: string | null;
  pax: number | null;
  amountCents?: number | null;
  currency?: string | null;
  status: "confirmado" | "realizado" | "cancelado";
  details: Record<string, unknown> | null;
};

/** 024 — Un hito del historial del File. */
export type FileEventDto = {
  at: string;
  kind: "contacto" | "conversacion" | "etapa" | "cita" | "viaje" | "anuncio";
  text: string;
  brand?: { id: string; name: string; color: string | null } | null;
};

/* ============================================================
 * Bitácora de etapas
 * ============================================================ */

/** Por qué se perdió un trato. Lista corta a propósito: una taxonomía larga
 *  se responde "otro" y deja de informar. */
export type LossReason =
  | "precio"
  | "no_es_perfil"
  | "sin_presupuesto"
  | "eligio_otro"
  | "nunca_contesto"
  | "otro";

export const LOSS_REASON_LABEL: Record<LossReason, string> = {
  precio: "Le pareció caro",
  no_es_perfil: "No era el perfil",
  sin_presupuesto: "Sin presupuesto ahora",
  eligio_otro: "Se fue con otro",
  nunca_contesto: "Nunca contestó",
  otro: "Otro",
};

/** Quién provocó un movimiento de etapa. */
export type StageChangeSource =
  | "dueno"
  | "bot"
  | "sistema"
  | "migracion"
  /** 023 paso 10c: nació en una marca siendo ya cliente de otra. */
  | "cliente_de_la_casa";

/* ============================================================
 * Fuente del prospecto
 * ============================================================ */

export type SourceValue =
  | "anuncio"
  | "organico"
  | "referido"
  | "conocido"
  | "otro";

export type SourceDto = {
  /** "desconocida" cuando nadie la capturó y no se pudo deducir. */
  value: SourceValue | "desconocida";
  /** `deducida` = la infirió el sistema; `capturada` = la puso el dueño. */
  source: "capturada" | "deducida";
};

/* ============================================================
 * Prioridad del lead
 * ============================================================ */

/** La fija el dueño; NULL = nadie la ha decidido (no es "media"). */
export type PriorityValue = "alta" | "media" | "baja";
