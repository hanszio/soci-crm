import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Guardarraíl de marcas (023).
 *
 * Desde 023 el mismo contacto puede tener una conversación real y un lead POR
 * MARCA. Buscar "el lead del contacto" o "la conversación del contacto" sin
 * decir de qué marca no truena: con una sola marca devuelve lo de siempre, y
 * el día que una empresa conecta un segundo número mueve la tarjeta de otra
 * marca, reporta a Meta la conversación equivocada o le muestra a un cerebro
 * externo el embudo de otro negocio.
 *
 * Este test escanea `src/` y falla si una consulta sobre `schema.lead` o
 * `schema.conversation` filtra (o une) por `contactId` sin mencionar `brandId`
 * en la misma consulta, o si un `.insert(schema.conversation)` /
 * `.insert(schema.lead)` no asigna `brandId`. Si estás leyendo esto porque se
 * puso rojo: no lo relajes — toma la marca de la conversación (o la marca por
 * defecto de la empresa) y añádela a la consulta.
 */

const SRC = path.resolve(import.meta.dirname, "..", "..", "src");

/**
 * Excepciones justificadas: recorren a propósito TODAS las marcas del
 * contacto.
 */
const EXCEPCIONES: Record<string, string> = {
  // Descarga y borrado de datos de la persona: son suyos en todas las marcas.
  [path.join("server", "contacts", "privacy.ts")]:
    "derechos del titular: descarga y borrado recorren todas las marcas",
  // La demo se limpia a sí misma: borra los contactos de la corrida anterior
  // con todo lo suyo, sea de la marca que sea.
  [path.join("server", "seed", "demo.ts")]:
    "limpieza de la demo anterior: borra todo lo de sus contactos",
  // 028: el file del cliente es uno por contacto; lo propone leyendo su
  // historial en todas las marcas (solo dueño o admin, que ven todas).
  [path.join("server", "contacts", "client-file.ts")]:
    "file del cliente: uno por contacto, se arma con su historial en todas las marcas",
};

function archivosTs(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...archivosTs(full));
    } else if (/\.(ts|tsx)$/.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

/** Quita comentarios para que un `;` o un "brandId" escrito en prosa no cuente. */
function sinComentarios(code: string): string {
  return code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

/**
 * Sentencias del archivo: trozos entre `;`. Una cadena de Drizzle
 * (`db.select()…from()…where()…limit(1);`) cae entera en un trozo.
 */
function sentencias(code: string): string[] {
  return sinComentarios(code).split(";");
}

const CONTACT_COL = /schema\.(lead|conversation)\.contactId/;

/** Operandos de cada `eq(a, b)` / `inArray(a, b)` que toca `contactId`. */
function filtrosPorContacto(
  stmt: string
): { table: string; other: string }[] {
  const out: { table: string; other: string }[] = [];
  const re = /\b(eq|inArray)\(\s*([^,()]+?)\s*,\s*([^()]+?)\s*\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(stmt)) !== null) {
    const a = m[2] ?? "";
    const b = m[3] ?? "";
    const ma = a.match(CONTACT_COL);
    const mb = b.match(CONTACT_COL);
    if (ma && a.trim() === ma[0]) out.push({ table: ma[1]!, other: b.trim() });
    else if (mb && b.trim() === mb[0]) out.push({ table: mb[1]!, other: a.trim() });
  }
  return out;
}

const UNE_SU_CONTACTO =
  /Join\(\s*schema\.contact\s*,\s*eq\(\s*(?:schema\.(?:lead|conversation)\.contactId\s*,\s*schema\.contact\.id|schema\.contact\.id\s*,\s*schema\.(?:lead|conversation)\.contactId)\s*\)/g;

/** Problemas de una sentencia (vacío si cumple). */
function revisar(stmt: string): string[] {
  const problemas: string[] = [];
  const mencionaMarca = /\bbrandId\b/.test(stmt);

  // 1) Altas: toda conversación y todo lead nacen con marca.
  const insert = stmt.match(/\.insert\(\s*schema\.(lead|conversation)\s*\)/);
  if (insert && !mencionaMarca) {
    problemas.push(`insert(schema.${insert[1]}) sin brandId`);
  }

  // 2) Búsquedas por contacto. Unir una fila con SU contacto
  // (`…Join(schema.contact, eq(schema.conversation.contactId, schema.contact.id))`)
  // no es buscar por contacto: a la fila se llegó por otro lado (su id). Se
  // retira antes de mirar; lo que quede sí necesita la marca.
  const sinUnionesASuContacto = stmt.replace(UNE_SU_CONTACTO, "");
  for (const f of filtrosPorContacto(sinUnionesASuContacto)) {
    if (!mencionaMarca) {
      problemas.push(`schema.${f.table}.contactId sin brandId`);
    }
  }
  return problemas;
}

describe("guardarraíl: lead y conversación se buscan por contacto Y marca", () => {
  it("ninguna consulta de src/ busca lead o conversación solo por contacto", () => {
    const infractores: string[] = [];

    for (const file of archivosTs(SRC)) {
      const rel = path.relative(SRC, file);
      if (EXCEPCIONES[rel]) continue;
      const code = readFileSync(file, "utf8");
      if (!/schema\.(lead|conversation)\b/.test(code)) continue;

      for (const stmt of sentencias(code)) {
        for (const p of revisar(stmt)) infractores.push(`${rel}: ${p}`);
      }
    }

    expect(
      infractores,
      `Estas consultas ignoran la marca. Añade brandId (el de la conversación ` +
        `o la marca por defecto):\n` +
        infractores.map((f) => `  · ${f}`).join("\n")
    ).toEqual([]);
  });

  it("las excepciones siguen existiendo y siguen buscando por contacto", () => {
    // Si un archivo de la lista desaparece o deja de buscar por contacto, la
    // excepción sobra: quítala para que no tape un caso nuevo.
    for (const rel of Object.keys(EXCEPCIONES)) {
      const code = readFileSync(path.join(SRC, rel), "utf8");
      expect(CONTACT_COL.test(code), rel).toBe(true);
    }
  });

  it("detecta los patrones que vigila (el test no está ciego)", () => {
    const sinMarca = `await db.select().from(schema.lead).where(scoped(schema.lead.organizationId, org, eq(schema.lead.contactId, contactId))).limit(1)`;
    const conMarca = `await db.select().from(schema.lead).where(scoped(schema.lead.organizationId, org, eq(schema.lead.contactId, contactId), eq(schema.lead.brandId, brandId))).limit(1)`;
    const joinPropio = `await db.select().from(schema.conversation).innerJoin(schema.contact, eq(schema.conversation.contactId, schema.contact.id)).where(eq(schema.conversation.id, id))`;
    const joinPorOtroLado = `await db.select().from(schema.conversionEvent).leftJoin(schema.conversation, eq(schema.conversation.id, schema.conversionEvent.conversationId)).leftJoin(schema.contact, eq(schema.contact.id, schema.conversation.contactId))`;
    const joinTablero = `await db.select().from(schema.lead).innerJoin(schema.contact, eq(schema.lead.contactId, schema.contact.id)).leftJoin(schema.conversation, and(eq(schema.conversation.contactId, schema.contact.id), eq(schema.conversation.isTest, false)))`;
    const joinAjeno = `await db.select().from(schema.lead).leftJoin(schema.conversation, and(eq(schema.conversation.contactId, schema.lead.contactId), eq(schema.conversation.isTest, false)))`;
    const insertSin = `await db.insert(schema.conversation).values({ id, organizationId, contactId })`;
    const insertCon = `await db.insert(schema.lead).values({ id, organizationId, brandId, contactId })`;

    expect(revisar(sinMarca)).not.toEqual([]);
    expect(revisar(conMarca)).toEqual([]);
    expect(revisar(joinPropio)).toEqual([]);
    expect(revisar(joinPorOtroLado)).toEqual([]);
    expect(revisar(joinTablero)).not.toEqual([]);
    expect(revisar(joinAjeno)).not.toEqual([]);
    expect(revisar(insertSin)).not.toEqual([]);
    expect(revisar(insertCon)).toEqual([]);
  });
});
