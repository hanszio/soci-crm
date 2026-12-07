import {
  index,
  integer,
  pgTable,
  real,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { brand, organization } from "../schema";

/**
 * 019 — Conocimiento documental. Una fuente es un documento del negocio (una
 * página de su web o un texto pegado); sus fragmentos son lo que el agente
 * recupera por turno. Las fichas (`kb_entry`) siguen siendo lo corto y exacto;
 * esto es lo largo.
 */
export const knowledgeSource = pgTable(
  "knowledge_source",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    /** 023: marca dueña de la información; null ⇒ compartida por todas las marcas. */
    brandId: text("brand_id").references(() => brand.id),
    kind: text("kind", { enum: ["text", "url"] }).notNull(),
    /**
     * 025 — A quién sirve: `ventas` (turno normal), `operaciones` (cliente con
     * servicio en curso) o `ambos`.
     */
    audience: text("audience", { enum: ["ventas", "operaciones", "ambos"] })
      .notNull()
      .default("ambos"),
    title: text("title").notNull(),
    /** Solo en `url`: la dirección de la página, ya normalizada. */
    url: text("url"),
    /** La dirección desde la que se recorrió el sitio, si esta página salió de un recorrido. */
    siteUrl: text("site_url"),
    /** Solo en `text`: lo que pegó el dueño (la fuente de verdad para reindexar). */
    rawText: text("raw_text"),
    status: text("status", { enum: ["pending", "indexing", "ready", "error"] })
      .notNull()
      .default("pending"),
    error: text("error"),
    chars: integer("chars").notNull().default(0),
    chunkCount: integer("chunk_count").notNull().default(0),
    /** Huella del texto indexado: reindexar sin cambios no reescribe nada. */
    contentHash: text("content_hash"),
    indexedAt: timestamp("indexed_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("knowledge_source_org_idx").on(t.organizationId, t.createdAt),
    uniqueIndex("knowledge_source_org_url_uq")
      .on(t.organizationId, t.url)
      .where(sql`${t.url} is not null`),
  ]
);

export const knowledgeChunk = pgTable(
  "knowledge_chunk",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    /** 023: marca dueña de la información; null ⇒ compartida por todas las marcas. */
    brandId: text("brand_id").references(() => brand.id),
    sourceId: text("source_id")
      .notNull()
      .references(() => knowledgeSource.id, { onDelete: "cascade" }),
    ordinal: integer("ordinal").notNull(),
    /** Ruta de títulos bajo la que está el fragmento ("Servicios › Planillas"). */
    heading: text("heading"),
    text: text("text").notNull(),
    /** Huella del texto normalizado: lo repetido entre páginas se guarda una vez. */
    hash: text("hash").notNull(),
    /** Vector del fragmento, si la organización tiene modelo de embeddings. */
    embedding: real("embedding").array(),
    embedModel: text("embed_model"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("knowledge_chunk_org_source_idx").on(t.organizationId, t.sourceId),
    uniqueIndex("knowledge_chunk_org_hash_uq").on(t.organizationId, t.hash),
  ]
);
