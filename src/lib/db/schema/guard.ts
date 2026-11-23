import { boolean, index, jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { conversation, organization } from "../schema";

/**
 * 020 — Registro de las reglas deterministas del turno. Cada decisión del
 * guard (salida, baja, borrado, publicidad, turno viejo, purga) deja una fila.
 * `detail` nunca lleva texto de mensajes ni datos personales.
 */
export const GUARD_EVENT_KINDS = ["output", "optout", "deletion", "spam", "stale", "purge"] as const;
export type GuardEventKind = (typeof GUARD_EVENT_KINDS)[number];

export const guardEvent = pgTable(
  "guard_event",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    conversationId: text("conversation_id").references(() => conversation.id, {
      onDelete: "cascade",
    }),
    kind: text("kind", { enum: GUARD_EVENT_KINDS }).notNull(),
    rule: text("rule"),
    /** false = modo sombra: se registró pero no se aplicó. */
    applied: boolean("applied").notNull(),
    detail: jsonb("detail").$type<Record<string, string | number | boolean | null>>(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("guard_event_org_created_idx").on(t.organizationId, t.createdAt)]
);
