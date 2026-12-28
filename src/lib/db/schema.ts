import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

/* ============================================================
 * Auth (Better Auth + plugin organization)
 * ============================================================ */

export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const session = pgTable("session", {
  id: text("id").primaryKey(),
  expiresAt: timestamp("expires_at").notNull(),
  token: text("token").notNull().unique(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  activeOrganizationId: text("active_organization_id"),
});

export const account = pgTable("account", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: timestamp("access_token_expires_at"),
  refreshTokenExpiresAt: timestamp("refresh_token_expires_at"),
  scope: text("scope"),
  password: text("password"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const verification = pgTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const organization = pgTable("organization", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  slug: text("slug").unique(),
  logo: text("logo"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  metadata: text("metadata"),
});

export const member = pgTable("member", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id")
    .notNull()
    .references(() => organization.id, { onDelete: "cascade" }),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  role: text("role").notNull().default("member"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

/**
 * 023 — Marca: una empresa puede operar varias (cada una con su número, su
 * agente, su conocimiento y su horario). Toda empresa tiene al menos una, la
 * marca por defecto (`is_default`), que la migración 0023 creó para las
 * empresas existentes. Con una sola marca, nada cambia en pantalla.
 */
export const brand = pgTable(
  "brand",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** Único dentro de la empresa. La marca de la migración se llama `principal`. */
    slug: text("slug").notNull(),
    /** Color de acento en hex (`#0d5bff`); null ⇒ el acento de la empresa. */
    color: text("color"),
    logo: text("logo"),
    address: text("address"),
    timezone: text("timezone").notNull().default("America/Lima"),
    /** Misma forma que `calendar_settings.weekly_hours`; null ⇒ sin horario propio. */
    businessHours: jsonb("business_hours").$type<
      Record<string, { start: string; end: string }[]>
    >(),
    position: integer("position").notNull().default(0),
    isDefault: boolean("is_default").notNull().default(false),
    /**
     * 025 — Nombre de la plantilla aprobada con que se recuerda el servicio al
     * cliente el día anterior cuando su ventana de 24 h está cerrada. Nulo ⇒
     * con la ventana cerrada no se le recuerda (queda anotado en el lead).
     */
    serviceReminderTemplate: text("service_reminder_template"),
    /**
     * 028 — Por dónde sale y entra el WhatsApp de la marca. `api`: Cloud API
     * de Meta (lo de siempre). `web`: la extensión de WhatsApp Web hace de
     * canal; los envíos van a `waweb_outbox` y la marca jamás llama a Meta.
     */
    whatsappTransport: text("whatsapp_transport", { enum: ["api", "web"] })
      .notNull()
      .default("api"),
    archivedAt: timestamp("archived_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("brand_org_slug_uq").on(t.organizationId, t.slug),
    // Una sola marca por defecto por empresa.
    uniqueIndex("brand_org_default_uq")
      .on(t.organizationId)
      .where(sql`${t.isDefault} = true`),
    index("brand_org_position_idx").on(t.organizationId, t.position),
  ]
);

/**
 * 023 — Marcas que puede ver un miembro. Sin filas para un miembro = ve todas.
 */
export const memberBrand = pgTable(
  "member_brand",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    memberId: text("member_id")
      .notNull()
      .references(() => member.id, { onDelete: "cascade" }),
    brandId: text("brand_id")
      .notNull()
      .references(() => brand.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("member_brand_member_brand_uq").on(t.memberId, t.brandId),
    index("member_brand_org_idx").on(t.organizationId),
  ]
);

export const invitation = pgTable("invitation", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id")
    .notNull()
    .references(() => organization.id, { onDelete: "cascade" }),
  email: text("email").notNull(),
  role: text("role"),
  status: text("status").notNull().default("pending"),
  expiresAt: timestamp("expires_at").notNull(),
  inviterId: text("inviter_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
});

/** 024 — File del pasajero. */
export const TREATMENTS = ["sr", "sra", "srta", "dr", "dra"] as const;
export const NATIONALITY_SOURCES = ["cliente", "manual", "telefono"] as const;
export const TRIP_STATUSES = ["confirmado", "realizado", "cancelado"] as const;
export type TravellerExtra = {
  dieta?: string;
  alergias?: string;
  condicionFisica?: string;
  preferencias?: string;
};

/* ============================================================
 * Dominio (toda tabla lleva organization_id NOT NULL + índice org-first)
 * ============================================================ */

/** 028 — Etiquetas de relación (ver `lib/relations`). */
export { CONTACT_RELATIONS, type ContactRelation } from "@/lib/relations";
import { CONTACT_RELATIONS } from "@/lib/relations";

export const contact = pgTable(
  "contact",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    /**
     * Llave de resolución WhatsApp (003): teléfono normalizado (521→52) o
     * `bsuid:<id>` cuando Meta no manda wa_id. Estable de por vida.
     */
    /**
     * 014: canal por el que vive este contacto. Aditivo y con default: toda
     * fila existente sigue significando exactamente lo mismo.
     */
    channel: text("channel", { enum: ["whatsapp", "instagram", "messenger"] })
      .notNull()
      .default("whatsapp"),
    /**
     * Llave de resolucion. WhatsApp: telefono normalizado (521 a 52) o
     * `bsuid:<id>`. Instagram (014): `ig:<IGSID>`. Estable de por vida.
     * El nombre `wa_identity` se conserva porque es contrato publicado:
     * `/api/bot/context?waIdentity=...` lo recibe y lo devuelve, y hay
     * cerebros externos que dependen de el.
     */
    waIdentity: text("wa_identity").notNull(),
    /** Teléfono como ATRIBUTO opcional (003): falta en contactos BSUID. */
    phone: text("phone"),
    /** 020: baja pedida por el cliente (o marcada a mano). Nulo = sin baja. */
    optedOutAt: timestamp("opted_out_at"),
    optedOutSource: text("opted_out_source", { enum: ["cliente", "manual"] }),
    /** Business-Scoped User ID si se conoce (003). */
    waUserId: text("wa_user_id"),
    name: text("name").notNull(),
    notes: text("notes"),
    /**
     * Ficha de calificación que levanta un cerebro externo por
     * `PUT /api/bot/ficha`. Es un objeto libre a propósito: los datos que
     * importan de un lead los define cada negocio (una clínica querrá
     * "tratamiento", una constructora "metros"), y cablearlos como columnas
     * obligaría a migrar el CRM cada vez que alguien cambia su cuestionario.
     * Merge campo a campo; `null` explícito borra la clave.
     */
    ficha: jsonb("ficha").$type<Record<string, unknown>>(),
    /**
     * De dónde salió el prospecto. NULL = nadie la capturó, y entonces la API
     * la deduce. Así no hace falta backfill ni marcar en falso los contactos
     * que ya existían.
     */
    source: text("source", {
      enum: ["anuncio", "organico", "referido", "conocido", "otro"],
    }),
    /*
     * 024 — File del pasajero: datos del titular con forma fija, para poder
     * filtrar y contar (la `ficha` libre sigue existiendo como "Otros datos").
     */
    treatment: text("treatment", { enum: TREATMENTS }),
    firstName: text("first_name"),
    lastName: text("last_name"),
    /** ISO 3166-1 alfa-2 en mayúsculas (`PE`, `BR`…). */
    nationality: text("nationality"),
    /** cliente = lo dijo en el chat (IA) · manual = el asesor (manda) · telefono = sugerencia aceptada. */
    nationalitySource: text("nationality_source", { enum: NATIONALITY_SOURCES }),
    email: text("email"),
    preferredLanguage: text("preferred_language", { enum: ["es", "en", "pt"] }),
    /** Salud y preferencias (dieta, alergias…). Forma validada en `lib/traveller`. */
    traveller: jsonb("traveller").$type<TravellerExtra>(),
    /** Qué campos escribió una persona: la IA no los pisa. */
    travellerManual: jsonb("traveller_manual").$type<string[]>(),
    /**
     * 027 — Etiquetas libres (en minúsculas) para filtrar en Contactos,
     * Pipeline y Bandeja. La importación de leads pone `formulario` (y
     * `seguimiento` a quien ya había escrito). Ver `lib/tags`.
     */
    tags: text("tags")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** 027 — Baja de correo (enlace o un clic). Aparte de la de WhatsApp (`optedOutAt`). */
    emailOptedOutAt: timestamp("email_opted_out_at"),
    /**
     * 028 — Relación con el negocio; la pone una persona (la IA solo propone).
     * Decide el trato del agente y si conversa. Nulo = sin etiqueta.
     */
    relation: text("relation", { enum: CONTACT_RELATIONS }),
    /**
     * 029 — El asistente personal (MCP) puede escribirle sin pedir
     * confirmación. Lo marca una persona; por defecto todo envío se confirma.
     */
    assistantDirect: boolean("assistant_direct").notNull().default(false),
    archivedAt: timestamp("archived_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    // 014: el canal entra en la llave. Sin el, un IGSID que coincidiera con
    // un telefono normalizado mezclaria dos personas en silencio.
    uniqueIndex("contact_org_channel_identity_uq").on(
      t.organizationId,
      t.channel,
      t.waIdentity
    ),
    index("contact_org_wa_user_id_idx").on(t.organizationId, t.waUserId),
    index("contact_org_name_idx").on(t.organizationId, t.name),
    index("contact_org_nationality_idx").on(t.organizationId, t.nationality),
    // 027: filtro por etiqueta (`tags && array[...]`).
    index("contact_tags_gin").using("gin", t.tags),
  ]
);

/** 024 — Un viaje del pasajero. El lead es la oportunidad activa; el viaje queda en historia. */
export const trip = pgTable(
  "trip",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    brandId: text("brand_id").references(() => brand.id),
    contactId: text("contact_id")
      .notNull()
      .references(() => contact.id, { onDelete: "cascade" }),
    leadId: text("lead_id").references(() => lead.id, { onDelete: "set null" }),
    title: text("title"),
    startDate: date("start_date", { mode: "string" }).notNull(),
    endDate: date("end_date", { mode: "string" }),
    pax: integer("pax"),
    amountCents: integer("amount_cents"),
    currency: text("currency"),
    status: text("status", { enum: TRIP_STATUSES }).notNull().default("confirmado"),
    details: jsonb("details").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("trip_org_contact_idx").on(t.organizationId, t.contactId, t.startDate),
    // Un viaje por lead y fecha de inicio: sincronizar dos veces no duplica.
    uniqueIndex("trip_lead_start_uq").on(t.leadId, t.startDate),
  ]
);

/** 025 — A quién sirve una ficha o un documento. */
export const AUDIENCES = ["ventas", "operaciones", "ambos"] as const;
export type Audience = (typeof AUDIENCES)[number];

/** 025 — Tipos de etapa. `won`, `operation` y `closed` son trato vendido. */
export const STAGE_KINDS = ["open", "won", "lost", "operation", "closed"] as const;

export const pipelineStage = pgTable(
  "pipeline_stage",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    position: integer("position").notNull(),
    /**
     * open = etapa normal · won / lost = anclas no borrables.
     * 025 — operation (servicio en curso) y closed (servicio finalizado): también
     * anclas; para los totales de venta cuentan como vendido igual que `won`.
     */
    kind: text("kind", { enum: STAGE_KINDS })
      .notNull()
      .default("open"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("stage_org_pos_idx").on(t.organizationId, t.position)]
);

export const lead = pgTable(
  "lead",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    /** 023: marca a la que pertenece (NOT NULL desde 0024). */
    brandId: text("brand_id")
      .notNull()
      .references(() => brand.id),
    contactId: text("contact_id")
      .notNull()
      .references(() => contact.id, { onDelete: "cascade" }),
    stageId: text("stage_id")
      .notNull()
      .references(() => pipelineStage.id),
    position: integer("position").notNull().default(0),
    /**
     * Monto de la negociación en CENTAVOS ENTEROS. NULL = nadie lo capturó, que
     * no es lo mismo que cero: un trato sin monto no vale $0, simplemente no se
     * sabe, y el tablero lo dice con palabras en vez de sumar un cero.
     */
    amountCents: integer("amount_cents"),
    /** Moneda del monto; la del negocio al capturarlo (Ajustes → Marca). */
    currency: text("currency"),
    /**
     * Prioridad de cierre. NULL = nadie la ha decidido, que NO es lo mismo que
     * "media": nada la escribe automáticamente, así que el dueño puede confiar
     * en que lo que ve es lo que él puso.
     */
    priority: text("priority", { enum: ["alta", "media", "baja"] }),
    priorityUpdatedAt: timestamp("priority_updated_at"),
    /**
     * 025 — Fechas del servicio vendido (sin hora: el día se lee en la zona de
     * la marca). El barrido pasa el lead a `operation` el día de inicio y a
     * `closed` el día después del fin.
     */
    serviceStartDate: date("service_start_date", { mode: "string" }),
    serviceEndDate: date("service_end_date", { mode: "string" }),
    /** Datos libres del servicio: pasajeros, punto de recojo, guía… */
    serviceDetails: jsonb("service_details").$type<Record<string, unknown>>(),
    /** Avisos del servicio ya emitidos (internos y al cliente); idempotencia del barrido. */
    serviceRemindersSent: jsonb("service_reminders_sent")
      .$type<ServiceReminderRecord[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    /**
     * Una persona movió la tarjeta hacia atrás (p. ej. de «En curso» a
     * «Cliente»): el barrido ya no la mueve. Cambiar la fecha de inicio lo limpia.
     */
    serviceStageLocked: boolean("service_stage_locked").notNull().default(false),
    lastActivityAt: timestamp("last_activity_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    // 024: un lead por contacto y marca.
    uniqueIndex("lead_contact_brand_uq").on(t.contactId, t.brandId),
    index("lead_org_brand_idx").on(t.organizationId, t.brandId),
    index("lead_org_stage_idx").on(t.organizationId, t.stageId, t.position),
  ]
);

/** 025 — Un aviso del servicio ya emitido (o descartado con su motivo). */
export type ServiceReminderRecord = {
  kind: "interno_7d" | "interno_3d" | "interno_1d" | "cliente_1d";
  /** Cuándo se registró (ISO). */
  at: string;
  /** Fecha de inicio a la que se refería. */
  forStart: string;
  /** Por dónde salió el recordatorio al cliente. */
  via?: "texto" | "plantilla";
  /** No se envió: `sin_plantilla`, `sin_conversacion`, `baja`, `error`… */
  skipped?: string;
};

/**
 * Bitácora de movimientos de etapa: append-only. Nada se actualiza ni se borra;
 * corregir un dato es agregar un movimiento nuevo.
 *
 * Es el cimiento de todo lo histórico: sin ella el CRM solo sabe dónde está
 * cada lead HOY, y "¿cuánto cerré en julio?" no tiene respuesta.
 *
 * Regla dura: la ÚNICA puerta que escribe aquí —y que escribe `lead.stage_id`—
 * es `src/server/leads/stage-history.ts`. Un unit test de vigilancia falla si
 * aparece otra escritura, porque un camino que mueva el lead sin registrar el
 * evento no truena: solo hace que las gráficas mientan meses después.
 */
export const leadStageEvent = pgTable(
  "lead_stage_event",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    leadId: text("lead_id")
      .notNull()
      .references(() => lead.id, { onDelete: "cascade" }),
    /** Denormalizado a propósito: casi toda agregación cruza con el contacto,
     *  y el join extra se pagaría en cada consulta. */
    contactId: text("contact_id")
      .notNull()
      .references(() => contact.id, { onDelete: "cascade" }),
    /** NULL = el lead nació en `toStage` (evento de creación). */
    fromStageId: text("from_stage_id").references(() => pipelineStage.id, {
      onDelete: "set null",
    }),
    fromStageName: text("from_stage_name"),
    toStageId: text("to_stage_id").references(() => pipelineStage.id, {
      onDelete: "set null",
    }),
    /** Snapshots: sobreviven al renombre y al borrado de la etapa, para que
     *  reorganizar el tablero de hoy no reescriba el embudo del pasado. */
    toStageName: text("to_stage_name").notNull(),
    toStageKind: text("to_stage_kind", { enum: STAGE_KINDS })
      .notNull()
      .default("open"),
    /** Cuándo PASÓ (no cuándo se registró). */
    occurredAt: timestamp("occurred_at").notNull().defaultNow(),
    /** NULL = no lo movió una persona (bot, sistema, migración). */
    actorUserId: text("actor_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    source: text("source", {
      // 023 paso 10c: `cliente_de_la_casa` = nació siendo cliente de otra marca.
      enum: ["dueno", "bot", "sistema", "migracion", "cliente_de_la_casa"],
    })
      .notNull()
      .default("dueno"),
    /** true = fecha SEMBRADA en la migración, no observada. Cuenta para los
     *  totales pero jamás para promedios de tiempo. */
    approximate: boolean("approximate").notNull().default(false),
    lossReason: text("loss_reason", {
      enum: [
        "precio",
        "no_es_perfil",
        "sin_presupuesto",
        "eligio_otro",
        "nunca_contesto",
        "otro",
      ],
    }),
    lossNote: text("loss_note"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("lse_org_occurred_idx").on(t.organizationId, t.occurredAt),
    index("lse_lead_occurred_idx").on(t.leadId, t.occurredAt),
    index("lse_org_kind_occurred_idx").on(
      t.organizationId,
      t.toStageKind,
      t.occurredAt
    ),
    // Perder un trato sin motivo es imposible a nivel de BASE, no por
    // disciplina de cada ruta. La excepción es la siembra de la migración: no
    // puede inventar un motivo que nadie capturó.
    check(
      "lse_loss_reason_ck",
      sql`${t.toStageKind} <> 'lost' OR ${t.approximate} = true OR ${t.lossReason} IS NOT NULL`
    ),
  ]
);

export const conversation = pgTable(
  "conversation",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    /** 023: marca a la que pertenece (NOT NULL desde 0024). */
    brandId: text("brand_id")
      .notNull()
      .references(() => brand.id),
    contactId: text("contact_id")
      .notNull()
      .references(() => contact.id, { onDelete: "cascade" }),
    /** Conversación del Laboratorio: jamás toca la API de WhatsApp. */
    isTest: boolean("is_test").notNull().default(false),
    /**
     * 014: canal de la conversacion. Denormalizado del contacto a proposito:
     * el ruteo de salida y el filtro de la bandeja lo leen en cada mensaje.
     */
    channel: text("channel", { enum: ["whatsapp", "instagram", "messenger"] })
      .notNull()
      .default("whatsapp"),
    /**
     * 014: identificador del hilo en la plataforma de origen. Zernio entrega
     * un conversationId opaco ("no asumas su formato") que hace falta para
     * responder; WhatsApp no lo necesita y queda null.
     */
    channelThreadRef: text("channel_thread_ref"),
    aiEnabled: boolean("ai_enabled").notNull().default(true),
    /** 020: conversación marcada como publicidad masiva y la regla que la marcó. */
    spamAt: timestamp("spam_at"),
    spamRule: text("spam_rule", { enum: ["masivo", "rafaga", "contenido"] }),
    /** 020: el dueño la declaró legítima; el detector ya no la vuelve a marcar. */
    spamExempt: boolean("spam_exempt").notNull().default(false),
    /** 021: idioma en que escribe el cliente (es|en|pt). Null ⇒ el principal del negocio. */
    language: text("language"),
    handoffAt: timestamp("handoff_at"),
    handoffReason: text("handoff_reason", {
      // 008: manual_reply = el dueño respondió desde la app del teléfono.
      // hostilidad = el lead se puso agresivo y el agente se retiró.
      // cita_agendada = el agente cerró una cita y le pasa el hilo al equipo.
      enum: [
        "cliente",
        "modelo",
        "error",
        "ventana",
        "hostilidad",
        "manual_reply",
        "cita_agendada",
        "borrar_datos",
        // pais_restringido = Meta no deja escribir a ese país (130497).
        "pais_restringido",
        // relacion = la etiqueta del contacto (conflicto, amigo…) pide que lo atienda una persona (028).
        "relacion",
        // pregunta_bot = el cliente preguntó si habla con un bot; contesta la persona (030).
        "pregunta_bot",
      ],
    }),
    /**
     * 030 — Reporte para quien sigue tras el traspaso: qué quiere el cliente,
     * qué se le dijo y qué falta. Lo redacta el agente al pasar la conversación.
     */
    handoffSummary: text("handoff_summary"),
    lastInboundAt: timestamp("last_inbound_at"),
    lastMessageAt: timestamp("last_message_at"),
    unreadCount: integer("unread_count").notNull().default(0),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    // Una conversación real por contacto y marca (024); las de prueba no compiten.
    uniqueIndex("conversation_org_contact_brand_real_uq")
      .on(t.organizationId, t.contactId, t.brandId)
      .where(sql`${t.isTest} = false`),
    index("conversation_org_last_idx").on(t.organizationId, t.lastMessageAt),
    index("conversation_org_brand_idx").on(t.organizationId, t.brandId),
  ]
);

export const message = pgTable(
  "message",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => conversation.id, { onDelete: "cascade" }),
    /** ID de WhatsApp — UNIQUE (idempotencia). Nullable en salientes de prueba. */
    waMessageId: text("wa_message_id").unique(),
    direction: text("direction", { enum: ["in", "out"] }).notNull(),
    type: text("type").notNull().default("text"),
    text: text("text"),
    status: text("status", {
      enum: ["pending", "sent", "delivered", "read", "failed"],
    })
      .notNull()
      .default("pending"),
    error: text("error"),
    aiGenerated: boolean("ai_generated").notNull().default(false),
    /** 020: transcripción de una nota de voz y cómo salió. */
    transcript: text("transcript"),
    transcriptStatus: text("transcript_status", { enum: ["ok", "failed", "skipped"] }),
    /**
     * 008 — Origen del saliente: IA (bot), operador del CRM, manual desde la
     * app de WhatsApp Business del teléfono (echo), o plantilla. En entrantes
     * queda el default y la UI lo ignora.
     */
    origin: text("origin", {
      enum: ["ai", "operator", "manual", "template"],
    })
      .notNull()
      .default("operator"),
    /** 008 — Adjunto del mensaje (imagen, doc, ubicación…), si lo hay. */
    mediaAssetId: text("media_asset_id").references(() => mediaAsset.id, {
      onDelete: "set null",
    }),
    waTimestamp: timestamp("wa_timestamp"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("message_org_conv_idx").on(
      t.organizationId,
      t.conversationId,
      t.createdAt
    ),
  ]
);

/**
 * 008 — Adjuntos: archivo (imagen/video/audio/documento/sticker) copiado al
 * volumen local (`MEDIA_DIR`) o contenido estructurado (location/contacts) en
 * `payload`. Meta expira sus archivos (~30 días): el disco propio es la
 * fuente durable (constitución II: sin S3/R2).
 */
export const mediaAsset = pgTable(
  "media_asset",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    kind: text("kind", {
      enum: [
        "image",
        "video",
        "audio",
        "document",
        "sticker",
        "location",
        "contacts",
      ],
    }).notNull(),
    /** media id de Graph (entrantes/salientes subidos); NULL en location/contacts. */
    waMediaId: text("wa_media_id"),
    mimeType: text("mime_type"),
    fileName: text("file_name"),
    fileSize: integer("file_size"),
    caption: text("caption"),
    /** location {latitude, longitude, name?, address?} o contacts (subset). */
    payload: jsonb("payload"),
    /** Ruta relativa dentro de MEDIA_DIR; NULL si aún no descargado o no aplica. */
    storagePath: text("storage_path"),
    fetchStatus: text("fetch_status", {
      enum: ["available", "pending", "failed"],
    })
      .notNull()
      .default("pending"),
    fetchError: text("fetch_error"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("media_asset_org_idx").on(t.organizationId, t.createdAt),
    index("media_asset_wa_media_idx").on(t.waMediaId),
  ]
);

export const metaCredentials = pgTable(
  "meta_credentials",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    /** 023: marca a la que pertenece (NOT NULL desde 0024). */
    brandId: text("brand_id")
      .notNull()
      .references(() => brand.id),
    wabaId: text("waba_id").notNull(),
    phoneNumberId: text("phone_number_id").notNull(),
    displayPhoneNumber: text("display_phone_number"),
    verifiedName: text("verified_name"),
    tokenCipher: text("token_cipher").notNull(),
    tokenIv: text("token_iv").notNull(),
    tokenTag: text("token_tag").notNull(),
    status: text("status", { enum: ["connected", "reconnect_required"] })
      .notNull()
      .default("connected"),
    /**
     * 026 — Cómo se dio de alta el número: `manual` (número solo de la API) o
     * `coexistence` (el número sigue en la app WhatsApp Business del teléfono).
     */
    onboardingMode: text("onboarding_mode", { enum: ["manual", "coexistence", "embedded"] })
      .notNull()
      .default("manual"),
    /**
     * 027 — PIN de verificación en dos pasos con el que Soci registró un
     * número nuevo dado de alta por Embedded Signup (`embedded`). Meta puede
     * pedirlo después; se guarda cifrado como el token. Nulo en los demás modos.
     */
    pinCipher: text("pin_cipher"),
    pinIv: text("pin_iv"),
    pinTag: text("pin_tag"),
    /**
     * 026 — Estado de la sincronización de coexistencia (contactos e
     * historial, una sola vez cada una, plazo de 24 h) y la última
     * desconexión avisada por `account_update`. Forma: `CoexistenceSyncState`
     * en `src/server/whatsapp/coexistence.ts`.
     */
    syncState: jsonb("sync_state"),
    /** 026 — Cuándo terminó la importación del historial (o se supo que no llega). */
    syncedAt: timestamp("synced_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    // 024: un número por marca; la empresa puede tener varios.
    uniqueIndex("meta_credentials_brand_uq").on(t.brandId),
    // El webhook enruta por phone_number_id: debe ser único en la instancia.
    uniqueIndex("meta_credentials_phone_uq").on(t.phoneNumberId),
  ]
);

/**
 * 014 - Credenciales del canal de Instagram. Tabla explicita (no un jsonb
 * generico) porque unas credenciales tienen forma fija y conocida: asi
 * conservan tipado e indices. El token se cifra con los mismos helpers que el
 * de WhatsApp; un segundo mecanismo de cifrado seria un segundo mecanismo que
 * auditar.
 */
export const instagramCredentials = pgTable(
  "instagram_credentials",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    /** 023: marca a la que pertenece. Nula solo mientras la migración la rellena. */
    brandId: text("brand_id").references(() => brand.id),
    /** De donde vienen los mensajes: API unificada o app propia de Meta. */
    source: text("source", { enum: ["zernio", "meta"] }).notNull(),
    /** IG_ID del perfil profesional: por el enruta el webhook. */
    igUserId: text("ig_user_id").notNull(),
    /** Zernio: accountId de la cuenta conectada. Meta directo: null. */
    accountRef: text("account_ref"),
    username: text("username"),
    tokenCipher: text("token_cipher").notNull(),
    tokenIv: text("token_iv").notNull(),
    tokenTag: text("token_tag").notNull(),
    /** Secreto HMAC de las entregas (Zernio); null en modo Meta. */
    webhookSecret: text("webhook_secret"),
    status: text("status", { enum: ["connected", "reconnect_required"] })
      .notNull()
      .default("connected"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("instagram_credentials_org_uq").on(t.organizationId),
    uniqueIndex("instagram_credentials_ig_user_uq").on(t.igUserId),
    index("instagram_credentials_account_ref_idx").on(t.accountRef),
  ]
);

/**
 * 017 — Credenciales del canal de Messenger: la página de Facebook y su token
 * de acceso, cifrado con el mismo AES-256-GCM que los demás. Tabla propia y
 * explícita, como la de Instagram: unas credenciales tienen forma fija y
 * conocida, y esconderlas en un jsonb perdería el tipado y los índices.
 */
export const messengerCredentials = pgTable(
  "messenger_credentials",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    /** 023: marca a la que pertenece. Nula solo mientras la migración la rellena. */
    brandId: text("brand_id").references(() => brand.id),
    /** De donde vienen los mensajes: API unificada o app propia de Meta. */
    source: text("source", { enum: ["zernio", "meta"] })
      .notNull()
      .default("meta"),
    /**
     * ID de la página de Facebook: por él enruta el webhook de Meta
     * (`entry[].id`). En modo Zernio puede no conocerse — ahí enruta
     * `account_ref` — así que es opcional.
     */
    pageId: text("page_id"),
    pageName: text("page_name"),
    /** Zernio: accountId de la cuenta conectada. Meta directo: null. */
    accountRef: text("account_ref"),
    tokenCipher: text("token_cipher").notNull(),
    tokenIv: text("token_iv").notNull(),
    tokenTag: text("token_tag").notNull(),
    /** Secreto HMAC de las entregas (Zernio); null en modo Meta. */
    webhookSecret: text("webhook_secret"),
    status: text("status", { enum: ["connected", "reconnect_required"] })
      .notNull()
      .default("connected"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("messenger_credentials_org_uq").on(t.organizationId),
    uniqueIndex("messenger_credentials_page_uq").on(t.pageId),
    index("messenger_credentials_account_ref_idx").on(t.accountRef),
  ]
);

export const agentProfile = pgTable(
  "agent_profile",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    /** 023: marca a la que pertenece (NOT NULL desde 0024). */
    brandId: text("brand_id")
      .notNull()
      .references(() => brand.id),
    enabled: boolean("enabled").notNull().default(false),
    name: text("name").notNull().default("Asistente"),
    tone: text("tone"),
    instructions: text("instructions"),
    escalationRules: text("escalation_rules"),
    greeting: text("greeting"),
    /**
     * `cita`: pedir un humano se convierte en agendar una llamada; la IA solo
     * se calla tras la cita. `humano`: pedir un humano pausa la IA (clásico).
     */
    escalationMode: text("escalation_mode", { enum: ["cita", "humano"] })
      .notNull()
      .default("cita"),
    /** 020: reglas deterministas del turno. `shadow` registra sin aplicar. */
    guardMode: text("guard_mode", { enum: ["off", "shadow", "on"] })
      .notNull()
      .default("shadow"),
    allowedDomains: jsonb("allowed_domains").$type<string[]>().notNull().default([]),
    maxReplyChars: integer("max_reply_chars").notNull().default(900),
    /**
     * 021: idiomas en que atiende el agente. El primero es el principal (el de
     * las instrucciones, las fichas y las frases propias). Ver `lib/languages`.
     */
    languages: jsonb("languages").$type<("es" | "en" | "pt")[]>().notNull().default(["es"]),
    /**
     * Jev (TypeSafe) en el turno: `off` no se consulta; `shadow` decide y se
     * registra pero responde el LLM; `on` responde directo cuando su confianza
     * alcanza el umbral y deja el resto al LLM. Solo aplica con la bandera JEV.
     */
    /** Trato al cliente: de él salen las frases fijas del banco de respuestas. */
    formality: text("formality", { enum: ["usted", "tu"] })
      .notNull()
      .default("usted"),
    /**
     * 026 — Oficio del rubro que se suma al prompt como REFERENCIA (no voz):
     * `turismo` agrega lo aprendido de conversaciones reales de agencias.
     * `general` no agrega nada (el prompt queda como antes).
     */
    playbook: text("playbook", { enum: ["general", "turismo"] })
      .notNull()
      .default("general"),
    /**
     * 026 — Calidez de base de ESTA marca. El agente la ajusta según la
     * procedencia y la forma de escribir del cliente, sin bajar de la cortesía.
     */
    warmth: text("warmth", { enum: ["sobria", "equilibrada", "calida"] })
      .notNull()
      .default("equilibrada"),
    jevMode: text("jev_mode", { enum: ["off", "shadow", "on"] })
      .notNull()
      .default("off"),
    /**
     * 030 — El agente es una persona del equipo (p. ej. Herminia) y no «el
     * asistente»: habla siempre en primera persona y nunca de «un asesor»;
     * quien sigue tras el traspaso es esa misma persona, con el reporte.
     */
    humanPersona: boolean("human_persona").notNull().default(false),
    /** Retraso "humano" antes de contestar, en segundos (T1.2). */
    delayMinSec: integer("delay_min_sec").notNull().default(10),
    delayMaxSec: integer("delay_max_sec").notNull().default(300),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("agent_profile_brand_uq").on(t.brandId)]
);

export const kbEntry = pgTable(
  "kb_entry",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    /** 023: marca dueña de la información; null ⇒ compartida por todas las marcas. */
    brandId: text("brand_id").references(() => brand.id),
    kind: text("kind", { enum: ["qa", "block"] }).notNull(),
    /**
     * 025 — A quién sirve: `ventas` (turno normal), `operaciones` (cliente con
     * servicio en curso) o `ambos`.
     */
    audience: text("audience", { enum: AUDIENCES }).notNull().default("ambos"),
    question: text("question"),
    answer: text("answer"),
    content: text("content"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [index("kb_org_idx").on(t.organizationId)]
);

export const template = pgTable(
  "template",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    /** 023: marca a la que pertenece (NOT NULL desde 0024). */
    brandId: text("brand_id")
      .notNull()
      .references(() => brand.id),
    name: text("name").notNull(),
    language: text("language").notNull(),
    category: text("category").notNull(),
    body: text("body").notNull(),
    status: text("status", {
      enum: ["draft", "pending", "approved", "rejected"],
    })
      .notNull()
      .default("draft"),
    rejectionReason: text("rejection_reason"),
    waTemplateId: text("wa_template_id"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("template_org_brand_name_lang_uq").on(
      t.organizationId,
      t.brandId,
      t.name,
      t.language
    ),
  ]
);

export const agentTestRun = pgTable(
  "agent_test_run",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    /** 023: marca a la que pertenece. Nula solo mientras la migración la rellena. */
    brandId: text("brand_id").references(() => brand.id),
    status: text("status", { enum: ["running", "done", "failed"] })
      .notNull()
      .default("running"),
    score: integer("score"),
    error: text("error"),
    startedAt: timestamp("started_at").notNull().defaultNow(),
    finishedAt: timestamp("finished_at"),
  },
  (t) => [
    // Lock de concurrencia en BD: máximo 1 corrida activa por marca (024).
    uniqueIndex("test_run_org_brand_running_uq")
      .on(t.organizationId, t.brandId)
      .where(sql`${t.status} = 'running'`),
    index("test_run_org_idx").on(t.organizationId, t.startedAt),
  ]
);

/* ============================================================
 * 015 — Motor de agenda (detrás de la bandera AGENDA)
 *
 * Las tablas se crean SIEMPRE, encendida o apagada la bandera: una tabla
 * vacía es inerte, y a cambio todas las instancias del mundo comparten la
 * misma estructura y la misma cadena de migraciones (ADR-001).
 * ============================================================ */

/** Configuración de la agenda del negocio: una fila por organización. */
export const calendarSettings = pgTable(
  "calendar_settings",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    /** 023: marca a la que pertenece (NOT NULL desde 0024). */
    brandId: text("brand_id")
      .notNull()
      .references(() => brand.id),
    /** `{"mon":[{"start":"09:00","end":"18:00"}]}` — hora de PARED, no UTC. */
    weeklyHours: jsonb("weekly_hours").notNull(),
    slotMinutes: integer("slot_minutes").notNull().default(30),
    bufferMinutes: integer("buffer_minutes").notNull().default(0),
    minNoticeHours: integer("min_notice_hours").notNull().default(2),
    maxDaysAhead: integer("max_days_ahead").notNull().default(7),
    timezone: text("timezone").notNull().default("America/Lima"),
    /**
     * Modalidades que el negocio ofrece: `["presencial","llamada"]` por
     * defecto — ninguna depende de un enlace. `videollamada` se enciende aparte.
     */
    modalities: jsonb("modalities").notNull().default(["presencial", "llamada"]),
    /** Dirección del local; va en la confirmación de las citas presenciales. */
    address: text("address"),
    /**
     * Cómo se entrega la reunión. `enlace-fijo` no habla con nadie: es el
     * default y la razón de que encender la agenda no exija terceros.
     * Un fork agrega el suyo al catálogo del código sin tocar esta columna.
     */
    connector: text("connector").notNull().default("enlace-fijo"),
    /** Sala fija del conector `enlace-fijo`; null ⇒ citas sin link. */
    meetingLink: text("meeting_link"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("calendar_settings_brand_uq").on(t.brandId)]
);

/**
 * La cita. Una sola tabla para sesiones y bloqueos manuales: un bloqueo es
 * una cita sin contacto que ocupa agenda igual.
 */
export const booking = pgTable(
  "booking",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    /** 023: marca a la que pertenece (NOT NULL desde 0024). */
    brandId: text("brand_id")
      .notNull()
      .references(() => brand.id),
    kind: text("kind", { enum: ["session", "block"] })
      .notNull()
      .default("session"),
    status: text("status", {
      enum: ["agendada", "realizada", "no_show", "cancelada"],
    })
      .notNull()
      .default("agendada"),
    source: text("source", { enum: ["manual", "ai"] })
      .notNull()
      .default("manual"),
    contactId: text("contact_id").references(() => contact.id, {
      onDelete: "cascade",
    }),
    conversationId: text("conversation_id").references(() => conversation.id, {
      onDelete: "set null",
    }),
    leadId: text("lead_id").references(() => lead.id, { onDelete: "set null" }),
    /**
     * Cómo se atiende: presencial | llamada | videollamada. Null en citas
     * anteriores a la columna (se leen como videollamada, que era lo único).
     */
    modality: text("modality", {
      enum: ["presencial", "llamada", "videollamada"],
    }),
    /** Instante UTC. El horario semanal es de pared; esto ya está resuelto. */
    scheduledAt: timestamp("scheduled_at").notNull(),
    /** Capturada al crear: cambiar la configuración no reescribe el pasado. */
    durationMinutes: integer("duration_minutes").notNull(),
    /**
     * Con qué conector nació la ENTREGA. Reprogramar y cancelar hablan con
     * ESTE, no con el activo: si el negocio cambia de proveedor, las citas ya
     * confirmadas siguen viviendo donde se crearon.
     */
    connector: text("connector"),
    /** Id de la reunión/evento en el proveedor; null en `enlace-fijo`. */
    externalRef: text("external_ref"),
    /**
     * El link que se le dio al cliente. Se COPIA, no se lee de la
     * configuración: la cita es un hecho histórico, no una vista del presente.
     */
    meetingLink: text("meeting_link"),
    /**
     * El proveedor falló al crear la reunión. La cita existe igual —un tercero
     * caído no cuesta la conversión— y el operador reintenta desde "Citas".
     */
    linkPending: boolean("link_pending").notNull().default(false),
    /** Conversación del Laboratorio: jamás llama a un conector real. */
    isTest: boolean("is_test").notNull().default(false),
    notes: text("notes"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("booking_org_when_idx").on(t.organizationId, t.scheduledAt),
    index("booking_org_status_idx").on(t.organizationId, t.status),
    /**
     * Anti doble-booking ATÓMICO. La re-validación al confirmar deja una
     * ventana entre leer y escribir; esto la cierra en la BASE: dos
     * confirmaciones simultáneas del mismo instante no pueden ganar las dos, y
     * la perdedora recibe un 23505 que el servicio traduce a `slot_taken` con
     * alternativas frescas. Las citas de prueba quedan fuera: no consumen la
     * agenda real.
     */
    uniqueIndex("booking_org_brand_active_slot_uq")
      .on(t.organizationId, t.brandId, t.scheduledAt)
      .where(
        sql`${t.status} in ('agendada','realizada') and ${t.isTest} = false`
      ),
  ]
);

/**
 * La memoria de lo ofrecido. Es lo que hace verificable el requisito
 * innegociable: sin fila aquí, no hay reserva.
 *
 * Vive en el CRM y no en quien conduce la conversación porque Vocero promete
 * "conecta TU propio cerebro": con la garantía del lado del cliente, cualquier
 * cerebro podría reservar un instante que jamás se ofreció y el CRM lo
 * aceptaría.
 */
export const offeredSlot = pgTable(
  "offered_slot",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => conversation.id, { onDelete: "cascade" }),
    startUtc: timestamp("start_utc").notNull(),
    /** La etiqueta EXACTA que se le mostró al cliente. */
    label: text("label").notNull(),
    offeredAt: timestamp("offered_at").notNull().defaultNow(),
  },
  (t) => [index("offered_slot_conv_idx").on(t.conversationId, t.startUtc)]
);

/**
 * Credenciales del conector Zoom (app Server-to-Server del propio negocio).
 * Tabla explícita como las de WhatsApp e Instagram: unas credenciales tienen
 * forma fija y conocida, y así conservan tipado e índices. El secreto se cifra
 * con los mismos helpers; un segundo mecanismo sería otro que auditar.
 */
export const zoomCredentials = pgTable(
  "zoom_credentials",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    accountId: text("account_id").notNull(),
    clientId: text("client_id").notNull(),
    secretCipher: text("secret_cipher").notNull(),
    secretIv: text("secret_iv").notNull(),
    secretTag: text("secret_tag").notNull(),
    /** `error` SE ESCRIBE cuando el proveedor rechaza la autenticación. */
    status: text("status", { enum: ["connected", "error"] })
      .notNull()
      .default("connected"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("zoom_credentials_org_uq").on(t.organizationId)]
);

/**
 * Credenciales del conector Google (Calendar + Meet), de la app de Google
 * Cloud del propio negocio. DOS secretos cifrados: el client secret y el
 * refresh token pegado una sola vez.
 */
export const googleCredentials = pgTable(
  "google_credentials",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    clientId: text("client_id").notNull(),
    clientSecretCipher: text("client_secret_cipher").notNull(),
    clientSecretIv: text("client_secret_iv").notNull(),
    clientSecretTag: text("client_secret_tag").notNull(),
    refreshTokenCipher: text("refresh_token_cipher").notNull(),
    refreshTokenIv: text("refresh_token_iv").notNull(),
    refreshTokenTag: text("refresh_token_tag").notNull(),
    calendarId: text("calendar_id").notNull().default("primary"),
    status: text("status", { enum: ["connected", "error"] })
      .notNull()
      .default("connected"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("google_credentials_org_uq").on(t.organizationId)]
);

export const agentTestCase = pgTable(
  "agent_test_case",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    runId: text("run_id")
      .notNull()
      .references(() => agentTestRun.id, { onDelete: "cascade" }),
    persona: text("persona").notNull(),
    conversationId: text("conversation_id").references(() => conversation.id, {
      onDelete: "set null",
    }),
    transcript: jsonb("transcript"),
    veredicto: text("veredicto", { enum: ["verde", "amarillo", "rojo"] }),
    hallazgos: jsonb("hallazgos"),
    status: text("status", {
      enum: ["pending", "running", "done", "judge_failed"],
    })
      .notNull()
      .default("pending"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("test_case_run_idx").on(t.runId)]
);

/* ============================================================
 * 016 — Atribución de anuncios y Conversions API
 * (detrás de la bandera ATRIBUCION)
 * ============================================================ */

/**
 * De qué anuncio vino una conversación. El primer referral gana: el UNIQUE de
 * abajo es lo que vuelve idempotente la captura ante los reintentos de Meta,
 * en vez de un "consulta y luego inserta" que dos webhooks simultáneos
 * ganarían los dos.
 */
export const adAttribution = pgTable(
  "ad_attribution",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    contactId: text("contact_id")
      .notNull()
      .references(() => contact.id, { onDelete: "cascade" }),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => conversation.id, { onDelete: "cascade" }),
    /**
     * El identificador del clic en el anuncio. Es la llave de TODO: sin él no
     * hay nada que reportarle a Meta. Nullable porque hay referrals sin clid.
     */
    ctwaClid: text("ctwa_clid"),
    sourceId: text("source_id"),
    sourceType: text("source_type"),
    sourceUrl: text("source_url"),
    headline: text("headline"),
    body: text("body"),
    mediaType: text("media_type"),
    /**
     * Payload íntegro del referral. Es la póliza contra "Meta agregó un campo":
     * nada se pierde y un fork puede pintar el creativo sin migrar nada.
     */
    raw: jsonb("raw").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("ad_attribution_org_conversation_uq").on(
      t.organizationId,
      t.conversationId
    ),
    index("ad_attribution_org_contact_idx").on(t.organizationId, t.contactId),
  ]
);

/**
 * Cada intento de reportarle un desenlace a Meta. Las filas `skipped` no son
 * basura: son la respuesta a "¿por qué este lead no aparece en Meta?", que sin
 * ellas se contesta adivinando.
 */
export const conversionEvent = pgTable(
  "conversion_event",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => conversation.id, { onDelete: "cascade" }),
    attributionId: text("attribution_id").references(() => adAttribution.id, {
      onDelete: "set null",
    }),
    /** Nombre del catálogo de Meta tal cual (`QualifiedLead`, `Purchase`). */
    eventName: text("event_name").notNull(),
    status: text("status", { enum: ["pending", "sent", "failed", "skipped"] })
      .notNull()
      .default("pending"),
    /** Motivo legible: por qué se omitió, o qué contestó Meta. */
    error: text("error"),
    /**
     * Acuse del envío. Es la única referencia que Meta pide para rastrear un
     * evento de su lado; sin persistirla, un `sent` no se puede reclamar.
     */
    fbTraceId: text("fb_trace_id"),
    sentAt: timestamp("sent_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    // El dedup ES este índice: la fila se inserta ANTES de hablar con Meta y
    // con ON CONFLICT DO NOTHING. Dos movimientos simultáneos del mismo lead
    // no pueden mandar dos compras.
    uniqueIndex("conversion_event_org_conv_name_uq").on(
      t.organizationId,
      t.conversationId,
      t.eventName
    ),
    index("conversion_event_org_created_idx").on(
      t.organizationId,
      t.createdAt
    ),
  ]
);

/** Conexión del negocio con su dataset de Meta (token cifrado en reposo). */
export const capiSettings = pgTable(
  "capi_settings",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    /** 023: marca a la que pertenece (NOT NULL desde 0024). */
    brandId: text("brand_id")
      .notNull()
      .references(() => brand.id),
    datasetId: text("dataset_id").notNull(),
    tokenCipher: text("token_cipher").notNull(),
    tokenIv: text("token_iv").notNull(),
    tokenTag: text("token_tag").notNull(),
    /**
     * Qué etapa significa "lead calificado" PARA ESTE NEGOCIO. Las etapas
     * sembradas de Vocero no incluyen ninguna con ese nombre y cada quien
     * renombra las suyas, así que se elige en vez de adivinarse. NULL = ese
     * evento no se emite. `set null` a propósito: borrar la etapa apaga el
     * evento, no rompe la configuración.
     */
    qualifiedStageId: text("qualified_stage_id").references(
      () => pipelineStage.id,
      { onDelete: "set null" }
    ),
    status: text("status", { enum: ["connected", "error"] })
      .notNull()
      .default("connected"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("capi_settings_brand_uq").on(t.brandId)]
);

// T1.1/T1.6 — configuración de IA por organización y medición de uso.
export * from "./schema/ai";
// 019 — conocimiento documental (fuentes y fragmentos).
export * from "./schema/knowledge";

/**
 * Banco de respuestas: varias formas de decir lo mismo por clave (saludo,
 * acuse, despedida…). El bot elige una al azar sin repetir en la conversación.
 * Sin filas para una clave, se usan las de fábrica (`server/replies/keys.ts`).
 */
export const replyVariant = pgTable(
  "reply_variant",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    /** 023: marca dueña de la información; null ⇒ compartida por todas las marcas. */
    brandId: text("brand_id").references(() => brand.id),
    key: text("key").notNull(),
    text: text("text").notNull(),
    /** owner = escrita a mano · mined = sacada de chats reales · ai = generada. */
    source: text("source", { enum: ["owner", "mined", "ai"] })
      .notNull()
      .default("owner"),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [index("reply_variant_org_key_idx").on(t.organizationId, t.key)]
);

/**
 * Lo que Jev decidió en cada turno (modos shadow y on): auditoría, y la base
 * para comparar a Jev contra el LLM antes de dejarlo responder.
 */
export const turnDecision = pgTable(
  "turn_decision",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    conversationId: text("conversation_id").notNull(),
    /** bank | ficha | book | offer | send | handoff | llm */
    plan: text("plan").notNull(),
    detail: text("detail"),
    answers: jsonb("answers").notNull(),
    latencyMs: integer("latency_ms").notNull().default(0),
    model: text("model").notNull(),
    /** true ⇒ la respuesta salió del carril directo (modo on). */
    applied: boolean("applied").notNull().default(false),
    /** Qué acción tomó el LLM en ese turno, si respondió él. */
    llmAction: text("llm_action"),
    /**
     * 019 — Qué se recuperó del conocimiento documental en ese turno, cómo lo
     * juzgó Jev y si la respuesta del LLM pasó la verificación.
     */
    retrieval: jsonb("retrieval"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("turn_decision_org_idx").on(t.organizationId, t.createdAt)]
);

/**
 * T5.1 — Catálogo del agente: archivos (PDF, imágenes) con título, descripción
 * y precio que el bot puede ENVIAR por WhatsApp (`send_product`). El texto de
 * los PDF se extrae al subir y entra al conocimiento: así el bot responde
 * precios sin que nadie los transcriba a mano. El binario vive en MEDIA_DIR.
 */
export const catalogItem = pgTable(
  "catalog_item",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    /** 023: marca dueña de la información; null ⇒ compartida por todas las marcas. */
    brandId: text("brand_id").references(() => brand.id),
    title: text("title").notNull(),
    description: text("description"),
    /** Texto libre: "S/ 80 el millar". El bot lo cita tal cual. */
    price: text("price"),
    kind: text("kind", { enum: ["pdf", "image"] }).notNull(),
    mimeType: text("mime_type").notNull(),
    fileName: text("file_name").notNull(),
    fileSize: integer("file_size").notNull(),
    /** Ruta relativa dentro de MEDIA_DIR. */
    storagePath: text("storage_path").notNull(),
    /** Texto extraído del PDF (vacío en imágenes). Va al prompt con presupuesto. */
    extractedText: text("extracted_text"),
    active: boolean("active").notNull().default(true),
    position: integer("position").notNull().default(0),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [index("catalog_item_org_idx").on(t.organizationId, t.position)]
);

/**
 * T1.2 — La cola persistente. Un turno programado sobrevive a un redeploy.
 * `conversation_id` va desnormalizado del payload para el índice único
 * parcial: una conversación tiene como mucho UN trabajo de cada tipo en cola.
 */
export const agentJob = pgTable(
  "agent_job",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["agent_turn", "agent_typing", "agent_bubble"] }).notNull(),
    conversationId: text("conversation_id").notNull(),
    payload: jsonb("payload").notNull().default({}),
    runAt: timestamp("run_at").notNull(),
    status: text("status", {
      enum: ["queued", "running", "done", "failed", "cancelled"],
    })
      .notNull()
      .default("queued"),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(3),
    lastError: text("last_error"),
    lockedAt: timestamp("locked_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("agent_job_due_idx").on(t.status, t.runAt),
    uniqueIndex("agent_job_queued_uq")
      .on(t.kind, t.conversationId)
      .where(sql`${t.status} = 'queued'`),
  ]
);
export * from "./schema/guard";

/* ============================================================
 * 027 — Leads de formulario (CSV de Meta → WhatsApp + correo)
 * ============================================================ */

export const LEAD_IMPORT_STATUSES = ["activo", "pausado", "terminado"] as const;
/** Estado de cada canal en una fila importada. */
export const LEAD_SEND_STATUSES = ["pendiente", "enviado", "saltado", "fallo", "no_aplica"] as const;
export type LeadSendStatus = (typeof LEAD_SEND_STATUSES)[number];

/** Asignación de columnas guardada con la importación (ver `lib/lead-csv`). */
export type LeadImportMapping = {
  /** Cabecera del CSV → campo del lead (`ignore` = no se usa). */
  columns: Record<string, string>;
  /** Formularios de Meta del archivo: con ellos se recupera la asignación la próxima vez. */
  formIds?: string[];
};

/** De dónde sale cada variable `{{n}}` de la plantilla de WhatsApp. */
export type LeadTemplateVar =
  | { source: "firstName" | "agentName" | "brandName" | "trip" }
  | { source: "literal"; value: string };

/** Lo que se leyó de una fila del CSV (y que alimenta los textos del envío). */
export type LeadRowData = {
  line: number;
  name: string | null;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  phone: string | null;
  country: string | null;
  nationality: string | null;
  days: string | null;
  language: "es" | "en" | "pt";
  metaLeadId?: string | null;
  createdTime?: string | null;
  campaignId?: string | null;
  campaignName?: string | null;
  adsetId?: string | null;
  adsetName?: string | null;
  adId?: string | null;
  adName?: string | null;
  formId?: string | null;
  formName?: string | null;
  platform?: string | null;
  extra?: Record<string, string>;
};

export const leadImport = pgTable(
  "lead_import",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    brandId: text("brand_id")
      .notNull()
      .references(() => brand.id),
    fileName: text("file_name").notNull(),
    formLanguage: text("form_language", { enum: ["es", "en", "pt"] }),
    mapping: jsonb("mapping").$type<LeadImportMapping>().notNull(),
    /** Nombre de la plantilla de WhatsApp; la variante por idioma se elige al enviar. Nulo = sin WhatsApp. */
    templateName: text("template_name"),
    templateVars: jsonb("template_vars").$type<LeadTemplateVar[]>().notNull().default(sql`'[]'::jsonb`),
    sendEmail: boolean("send_email").notNull().default(false),
    extraTags: text("extra_tags").array().notNull().default(sql`'{}'::text[]`),
    status: text("status", { enum: LEAD_IMPORT_STATUSES }).notNull().default("activo"),
    total: integer("total").notNull().default(0),
    created: integer("created").notNull().default(0),
    existing: integer("existing").notNull().default(0),
    invalid: integer("invalid").notNull().default(0),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("lead_import_org_created_idx").on(t.organizationId, t.createdAt),
    index("lead_import_org_brand_idx").on(t.organizationId, t.brandId),
  ]
);

export const leadImportRow = pgTable(
  "lead_import_row",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    importId: text("import_id")
      .notNull()
      .references(() => leadImport.id, { onDelete: "cascade" }),
    /** Id del lead de Meta sin `l:`; si no viene, sha1(teléfono|email|formulario|fecha). */
    rowKey: text("row_key").notNull(),
    contactId: text("contact_id").references(() => contact.id, { onDelete: "set null" }),
    data: jsonb("data").$type<LeadRowData>().notNull(),
    waStatus: text("wa_status", { enum: LEAD_SEND_STATUSES }).notNull(),
    waReason: text("wa_reason"),
    /** Id interno (`msg_…`) del mensaje de plantilla enviado. */
    waMessageId: text("wa_message_id"),
    emailStatus: text("email_status", { enum: LEAD_SEND_STATUSES }).notNull(),
    emailReason: text("email_reason"),
    /** Reintentos automáticos del correo (el WhatsApp fallido se reintenta a mano). */
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at"),
    /** Cuándo salió la plantilla de WhatsApp (cuenta para el tope diario). */
    sentAt: timestamp("sent_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    // Por empresa, no por importación: reimportar el mismo lead no reenvía.
    uniqueIndex("lead_import_row_org_key_uq").on(t.organizationId, t.rowKey),
    index("lead_import_row_import_idx").on(t.importId, t.createdAt),
    index("lead_import_row_org_contact_idx").on(t.organizationId, t.contactId),
  ]
);

/** 027 — Conector opcional `EMAIL`: SMTP de la marca (contraseña cifrada como `EncryptedValue`). */
export const brandEmail = pgTable("brand_email", {
  brandId: text("brand_id")
    .primaryKey()
    .references(() => brand.id, { onDelete: "cascade" }),
  organizationId: text("organization_id")
    .notNull()
    .references(() => organization.id, { onDelete: "cascade" }),
  host: text("host").notNull(),
  port: integer("port").notNull().default(587),
  secure: boolean("secure").notNull().default(false),
  username: text("username").notNull(),
  passwordCipher: text("password_cipher").notNull(),
  passwordIv: text("password_iv").notNull(),
  passwordTag: text("password_tag").notNull(),
  fromName: text("from_name").notNull(),
  fromEmail: text("from_email").notNull(),
  replyTo: text("reply_to"),
  enabled: boolean("enabled").notNull().default(true),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

/** 027 — Texto de un correo por marca, clave e idioma. Sin fila ⇒ el de `server/email/defaults`. */
export const emailTemplate = pgTable(
  "email_template",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    brandId: text("brand_id")
      .notNull()
      .references(() => brand.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    language: text("language", { enum: ["es", "en", "pt"] }).notNull(),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("email_template_brand_key_lang_uq").on(t.brandId, t.key, t.language)]
);

/**
 * Conector opcional `WA_WEB_EXT`: token personal con el que la extensión de
 * WhatsApp Web se autentica ante una marca. Solo se guarda el hash SHA-256;
 * el valor en claro se muestra una vez y no se puede recuperar.
 */
export const waWebToken = pgTable(
  "wa_web_token",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    brandId: text("brand_id")
      .notNull()
      .references(() => brand.id, { onDelete: "cascade" }),
    /** De quién es. Borrar al usuario borra sus tokens. */
    userId: text("user_id").references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    lastUsedAt: timestamp("last_used_at"),
    revokedAt: timestamp("revoked_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("wa_web_token_org_idx").on(t.organizationId)]
);

/* ============================================================
 * Campañas de WhatsApp Web (mismo conector opcional `WA_WEB_EXT`). Soci guarda
 * y decide; la extensión reclama un destinatario, lo envía y reporta.
 * ============================================================ */

export const WAWEB_CAMPAIGN_STATUSES = ["borrador", "activa", "pausada", "terminada", "cancelada"] as const;
export type WaWebCampaignStatus = (typeof WAWEB_CAMPAIGN_STATUSES)[number];
export const WAWEB_RECIPIENT_STATUSES = ["pendiente", "en_curso", "enviado", "fallido", "omitido"] as const;
export type WaWebRecipientStatus = (typeof WAWEB_RECIPIENT_STATUSES)[number];
export const WAWEB_RECIPIENT_REASONS = [
  "baja",
  "numero_invalido",
  "bloqueado",
  "duplicado",
  "error",
  "cancelado",
] as const;
export type WaWebRecipientReason = (typeof WAWEB_RECIPIENT_REASONS)[number];

export const waWebCampaign = pgTable(
  "waweb_campaign",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    brandId: text("brand_id")
      .notNull()
      .references(() => brand.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    status: text("status", { enum: WAWEB_CAMPAIGN_STATUSES }).notNull().default("borrador"),
    greetings: jsonb("greetings").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    /** Puede estar vacío en un borrador; para iniciar hace falta al menos uno. */
    bodies: jsonb("bodies").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    /** `junto`: saludo + salto + cuerpo en un mensaje · `separado`: dos mensajes. */
    textMode: text("text_mode", { enum: ["junto", "separado"] }).notNull().default("junto"),
    captionMode: text("caption_mode", { enum: ["texto_aparte", "comentario_del_primer_adjunto"] })
      .notNull()
      .default("texto_aparte"),
    delayMinSec: integer("delay_min_sec").notNull().default(45),
    delayMaxSec: integer("delay_max_sec").notNull().default(120),
    typingSim: boolean("typing_sim").notNull().default(true),
    /** Envíos en 24 h del token que ejecuta, sumando todas sus campañas. */
    dailyCap: integer("daily_cap").notNull().default(40),
    /** Se envía en `[windowStartHour, windowEndHour)` de `timezone`. */
    windowStartHour: integer("window_start_hour").notNull().default(9),
    windowEndHour: integer("window_end_hour").notNull().default(20),
    timezone: text("timezone").notNull().default("America/Lima"),
    /** Dígitos (`51`) que se anteponen al importar números sin código de país. Nulo = no se completa. */
    defaultCountryCode: text("default_country_code"),
    consentAt: timestamp("consent_at"),
    consentBy: text("consent_by").references(() => user.id, { onDelete: "set null" }),
    total: integer("total").notNull().default(0),
    sent: integer("sent").notNull().default(0),
    failed: integer("failed").notNull().default(0),
    skipped: integer("skipped").notNull().default(0),
    /** Fallos seguidos: a los 3 la campaña se pausa sola. Un envío o reanudar lo pone en 0. */
    consecutiveFailures: integer("consecutive_failures").notNull().default(0),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
    startedAt: timestamp("started_at"),
    finishedAt: timestamp("finished_at"),
  },
  (t) => [
    index("waweb_campaign_org_brand_idx").on(t.organizationId, t.brandId, t.createdAt),
    check("waweb_campaign_daily_cap_ck", sql`${t.dailyCap} between 1 and 200`),
    check("waweb_campaign_delay_ck", sql`${t.delayMinSec} >= 20 and ${t.delayMaxSec} >= ${t.delayMinSec}`),
  ]
);

export const waWebCampaignRecipient = pgTable(
  "waweb_campaign_recipient",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    brandId: text("brand_id")
      .notNull()
      .references(() => brand.id, { onDelete: "cascade" }),
    campaignId: text("campaign_id")
      .notNull()
      .references(() => waWebCampaign.id, { onDelete: "cascade" }),
    /** En cascada: borrar a la persona (privacidad) borra también su teléfono y su texto de aquí. */
    contactId: text("contact_id").references(() => contact.id, { onDelete: "cascade" }),
    /** Solo dígitos, normalizado como la identidad del contacto. */
    phone: text("phone").notNull(),
    name: text("name"),
    /** Columnas del CSV, disponibles en el texto como `{{columna}}`. */
    vars: jsonb("vars").$type<Record<string, string>>().notNull().default(sql`'{}'::jsonb`),
    status: text("status", { enum: WAWEB_RECIPIENT_STATUSES }).notNull().default("pendiente"),
    reason: text("reason", { enum: WAWEB_RECIPIENT_REASONS }),
    /** Mientras no venza, nadie más puede reclamarlo. */
    leaseUntil: timestamp("lease_until"),
    claimedByToken: text("claimed_by_token").references(() => waWebToken.id, { onDelete: "set null" }),
    /** Saludo, salto de línea y cuerpo ya sorteados. Un nuevo reclamo reutiliza el mismo texto. */
    renderedText: text("rendered_text"),
    attempts: integer("attempts").notNull().default(0),
    sentAt: timestamp("sent_at"),
    position: integer("position").notNull(),
  },
  (t) => [
    // Un teléfono se envía una sola vez por campaña. Las filas `duplicado` son
    // solo registro (nacen omitidas), por eso quedan fuera del índice.
    uniqueIndex("waweb_campaign_recipient_phone_uq")
      .on(t.campaignId, t.phone)
      .where(sql`${t.reason} is distinct from 'duplicado'`),
    index("waweb_campaign_recipient_queue_idx").on(t.campaignId, t.status, t.position),
    index("waweb_campaign_recipient_contact_idx").on(t.contactId),
    // Tope diario por token.
    index("waweb_campaign_recipient_token_sent_idx").on(t.claimedByToken, t.sentAt),
  ]
);

export const waWebCampaignAttachment = pgTable(
  "waweb_campaign_attachment",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    brandId: text("brand_id")
      .notNull()
      .references(() => brand.id, { onDelete: "cascade" }),
    campaignId: text("campaign_id")
      .notNull()
      .references(() => waWebCampaign.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["pdf", "image", "video", "audio", "document"] }).notNull(),
    mimeType: text("mime_type").notNull(),
    fileName: text("file_name").notNull(),
    fileSize: integer("file_size").notNull(),
    /** Ruta relativa dentro de MEDIA_DIR. */
    storagePath: text("storage_path").notNull(),
    position: integer("position").notNull().default(0),
  },
  (t) => [index("waweb_campaign_attachment_campaign_idx").on(t.campaignId, t.position)]
);

/**
 * Licencia de la extensión de WhatsApp Web, una por empresa: cuántos tokens
 * activos puede tener y hasta cuándo vale. La da la plataforma.
 */
export const waWebLicense = pgTable("waweb_license", {
  organizationId: text("organization_id")
    .primaryKey()
    .references(() => organization.id, { onDelete: "cascade" }),
  seats: integer("seats").notNull().default(1),
  /** Nulo: sin vencimiento. */
  validUntil: timestamp("valid_until"),
  notes: text("notes"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

/**
 * 028 — Cola de salida de las marcas con transporte `web`: lo que Soci (el
 * agente o una persona) mandó y la extensión todavía tiene que enviar desde
 * WhatsApp Web. Una fila por mensaje; el arriendo evita que dos pestañas lo
 * envíen dos veces.
 */
export const WAWEB_OUTBOX_STATUSES = ["pendiente", "tomado", "enviado", "fallido"] as const;

export const waWebOutbox = pgTable(
  "waweb_outbox",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    brandId: text("brand_id")
      .notNull()
      .references(() => brand.id, { onDelete: "cascade" }),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => conversation.id, { onDelete: "cascade" }),
    messageId: text("message_id")
      .notNull()
      .references(() => message.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["text", "file"] }).notNull(),
    text: text("text"),
    mediaAssetId: text("media_asset_id").references(() => mediaAsset.id, { onDelete: "set null" }),
    status: text("status", { enum: WAWEB_OUTBOX_STATUSES }).notNull().default("pendiente"),
    claimedByToken: text("claimed_by_token").references(() => waWebToken.id, { onDelete: "set null" }),
    leaseUntil: timestamp("lease_until"),
    attempts: integer("attempts").notNull().default(0),
    /** Id del mensaje en WhatsApp Web cuando salió. */
    waId: text("wa_id"),
    error: text("error"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    sentAt: timestamp("sent_at"),
  },
  (t) => [
    uniqueIndex("waweb_outbox_message_uq").on(t.messageId),
    index("waweb_outbox_queue_idx").on(t.brandId, t.status, t.createdAt),
  ]
);

/**
 * 028 — File del cliente: lo que hay que saber de un cliente recurrente
 * (empresa, trabajos, pendientes). Uno por contacto. `accesses` guarda solo
 * dónde está cada acceso en Sword, jamás el valor.
 */
export type ClientFileWork = { title: string; status: "en_curso" | "terminado" | "pausado"; since?: string | null; until?: string | null };
export type ClientFileAccess = { label: string; swordPath: string };

export const clientFile = pgTable(
  "client_file",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    contactId: text("contact_id")
      .notNull()
      .references(() => contact.id, { onDelete: "cascade" }),
    company: text("company"),
    industry: text("industry"),
    summary: text("summary"),
    works: jsonb("works").$type<ClientFileWork[]>().notNull().default(sql`'[]'::jsonb`),
    pending: jsonb("pending").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    accesses: jsonb("accesses").$type<ClientFileAccess[]>().notNull().default(sql`'[]'::jsonb`),
    /** Internas: el agente no las lee. */
    notes: text("notes"),
    source: text("source", { enum: ["generado", "editado"] }).notNull().default("editado"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("client_file_contact_uq").on(t.organizationId, t.contactId)]
);

/**
 * 029 — Borrador del asistente personal (MCP) que espera el «sí» de la
 * persona antes de salir. Vence solo; confirmado pasa a la cola de envío.
 */
export const ASSISTANT_DRAFT_STATUSES = ["pendiente", "enviado", "descartado"] as const;
export const assistantDraft = pgTable(
  "assistant_draft",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    brandId: text("brand_id")
      .notNull()
      .references(() => brand.id, { onDelete: "cascade" }),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => conversation.id, { onDelete: "cascade" }),
    tokenId: text("token_id").references(() => waWebToken.id, { onDelete: "set null" }),
    text: text("text").notNull(),
    status: text("status", { enum: ASSISTANT_DRAFT_STATUSES }).notNull().default("pendiente"),
    messageId: text("message_id").references(() => message.id, { onDelete: "set null" }),
    expiresAt: timestamp("expires_at").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("assistant_draft_org_idx").on(t.organizationId, t.createdAt)]
);
