#!/usr/bin/env node
/**
 * 028 — Sube un respaldo de chats de WhatsApp (exportaciones `chat.txt`
 * ordenadas por categoría, con `indice.json`) a una marca de Soci, por
 * `POST /api/settings/import/whatsapp`. Idempotente: cada mensaje lleva una
 * llave estable, así que repetir la subida no duplica nada.
 *
 * - Tacha secretos ANTES de subir (contraseñas, claves, códigos, números de
 *   cuenta, tokens): el agente lee este historial y no debe ver ninguno.
 * - Deja fuera la categoría «Personal y familia» y los grupos.
 * - Con `--relaciones` pone la etiqueta aprobada a cada contacto (solo si no
 *   tiene una).
 * - Toda conversación importada queda con el automático apagado.
 *
 *   SOCI_URL=https://… SOCI_EMAIL=… SOCI_PASSWORD=… \
 *     node scripts/wa-import-respaldo.mjs --dir "<respaldo>/conversaciones" \
 *       [--relaciones <relaciones.json>] [--brand <id>] [--dry-run]
 */
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const args = process.argv.slice(2);
const arg = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const DIR = arg("--dir");
const RELATIONS = arg("--relaciones");
const BRAND = arg("--brand");
const DRY = args.includes("--dry-run");
const BASE = process.env.SOCI_URL ?? "http://localhost:3100";
const EXCLUDED = new Set(["Personal y familia"]);
/** Diferencia de la hora del teléfono que exportó (Lima). */
const UTC_OFFSET_H = Number(process.env.WA_EXPORT_UTC_OFFSET ?? "-5");


/* ---------------- Tachado de secretos ---------------- */

// Palabras que casi siempre anuncian un secreto: el valor va después, con o sin «es», «:» o «=».
const STRONG = "contrase(?:ñ|n)a|password|passwd|pass|clave|token|api[ _-]?key|secret";
// Palabras comunes que solo anuncian un secreto con «:» o «=» («usuario: x», «pin: 1234»).
const WEAK = "usuario|user|login|c[oó]digo|pin";
const RULES = [
  [new RegExp(`(\\b(?:${STRONG})\\b\\s*(?:es|:|=|->)?\\s*)(\\S{3,})`, "giu"), "$1[tachado]"],
  [new RegExp(`(\\b(?:${WEAK})\\b\\s*[:=]\\s*)(\\S{3,})`, "giu"), "$1[tachado]"],
  // Números de cuenta, CCI, tarjetas.
  [/\b\d(?:[ -]?\d){12,}\b/g, "[número tachado]"],
  // Cadenas tipo token: 20+ caracteres con letras y dígitos.
  [/\b(?=[A-Za-z0-9_\-]*\d)(?=[A-Za-z0-9_\-]*[A-Za-z])[A-Za-z0-9_\-]{20,}\b/g, "[tachado]"],
];

export function redact(text) {
  let out = text;
  for (const [re, rep] of RULES) out = out.replace(re, rep);
  return out;
}

/* ---------------- Lectura del chat ---------------- */

const LINE = /^(\d{2})\/(\d{2})\/(\d{4}),? (\d{1,2}):(\d{2})(?::\d{2})?\s*(?:[ap]\.?\s?m\.?)?\s*-\s([^:]+):\s?(.*)$/i;

export function parseChat(raw) {
  const messages = [];
  for (const line of raw.split(/\r?\n/)) {
    const m = LINE.exec(line);
    if (m) {
      const [, dd, mm, yyyy, hh, mi, who, text] = m;
      const ts = Date.UTC(+yyyy, +mm - 1, +dd, +hh - UTC_OFFSET_H, +mi) / 1000;
      messages.push({ fromMe: who.trim() === "Yo", timestamp: ts, text });
    } else if (messages.length && line.trim()) {
      messages[messages.length - 1].text += `\n${line}`;
    }
  }
  return messages
    .filter((m) => m.text && !/^<(?:Multimedia omitido|Media omitted)>$/i.test(m.text.trim()) && !m.text.includes("[adjunto"))
    .map((m, i) => ({ id: String(i + 1), fromMe: m.fromMe, timestamp: m.timestamp, text: redact(m.text).slice(0, 20000) }));
}

/* ---------------- Subida ---------------- */

let cookie = "";
async function api(path, opts = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...opts,
    headers: { "content-type": "application/json", origin: BASE, ...(cookie ? { cookie } : {}) },
  });
  const set = res.headers.getSetCookie?.() ?? [];
  if (set.length) cookie = set.map((c) => c.split(";")[0]).join("; ");
  return { res, json: await res.json().catch(() => null) };
}

function loadRelations() {
  if (!RELATIONS) return new Map();
  const data = JSON.parse(readFileSync(RELATIONS, "utf8"));
  const map = new Map();
  for (const [relation, names] of Object.entries(data.etiquetas ?? {})) for (const n of names) map.set(relationKey(n), relation);
  return map;
}

/** Nombre sin marcas invisibles de dirección; si el nombre es un teléfono, solo sus dígitos. */
function relationKey(name) {
  const clean = name.replace(/[\u202a-\u202e\u2066-\u2069\u200e\u200f]/g, "").trim();
  return /^\+?[\d\s-]+$/.test(clean) ? clean.replace(/\D/g, "") : clean;
}

function relationFor(relations, chat) {
  return relations.get(relationKey(chat.nombre)) ?? relations.get(String(chat.telefono).replace(/\D/g, ""));
}

async function main() {
  if (!DIR) throw new Error("Falta --dir <carpeta conversaciones>");
  const index = JSON.parse(readFileSync(join(DIR, "indice.json"), "utf8"));
  const relations = loadRelations();
  const categories = (await import("node:fs")).readdirSync(DIR, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  const threads = [];
  let redactedChats = 0;
  for (const chat of index) {
    if (chat.tipo !== "individual" || !chat.telefono) continue;
    const category = categories.find((c) => existsSync(join(DIR, c, chat.carpeta, "chat.txt")));
    if (!category || EXCLUDED.has(category)) continue;
    const raw = readFileSync(join(DIR, category, chat.carpeta, "chat.txt"), "utf8");
    const messages = parseChat(raw);
    if (!messages.length) continue;
    if (raw.length && messages.some((m) => m.text.includes("tachado"))) redactedChats++;
    threads.push({
      phone: chat.telefono,
      name: chat.nombre.replace(/[\u202a-\u202e\u2066-\u2069]/g, "").trim().slice(0, 120) || chat.telefono,
      notes: `Categoría del respaldo: ${category}`,
      aiEnabled: false,
      ...(relationFor(relations, chat) ? { relation: relationFor(relations, chat) } : {}),
      messages,
    });
  }
  const labeled = threads.filter((t) => t.relation).length;
  console.log(`${threads.length} chats · ${threads.reduce((n, t) => n + t.messages.length, 0)} mensajes · ${labeled} con etiqueta · ${redactedChats} con algo tachado`);
  if (DRY) return;

  const email = process.env.SOCI_EMAIL;
  const password = process.env.SOCI_PASSWORD;
  if (!email || !password) throw new Error("Faltan SOCI_EMAIL y SOCI_PASSWORD");
  const login = await api("/api/auth/sign-in/email", { method: "POST", body: JSON.stringify({ email, password }) });
  if (!login.res.ok) throw new Error(`no pude entrar (${login.res.status})`);

  let inserted = 0;
  for (let i = 0; i < threads.length; i += 5) {
    const batch = threads.slice(i, i + 5);
    const r = await api("/api/settings/import/whatsapp", {
      method: "POST",
      body: JSON.stringify({ ...(BRAND ? { brandId: BRAND } : {}), threads: batch }),
    });
    if (!r.res.ok) throw new Error(`lote ${i / 5 + 1}: ${r.res.status} ${JSON.stringify(r.json).slice(0, 300)}`);
    inserted += r.json.results.reduce((n, x) => n + x.inserted, 0);
    process.stdout.write(`  ${Math.min(i + 5, threads.length)}/${threads.length}\r`);
  }
  console.log(`\nListo: ${inserted} mensajes nuevos (los repetidos se saltan).`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(String(err?.message ?? err));
    process.exit(1);
  });
}
