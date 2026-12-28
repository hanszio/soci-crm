#!/usr/bin/env node
/**
 * 028 — Propone el file de cada cliente recurrente con la IA del servidor
 * (`POST /api/contacts/:id/client-file/generate`). Usa el historial que ya
 * está en Soci (importado con `wa-import-respaldo.mjs`, ya tachado); el
 * servidor vuelve a tachar secretos antes de llamar a la IA. No pisa un file
 * que una persona editó. Hans revisa y corrige en Soci.
 *
 *   SOCI_URL=https://… SOCI_EMAIL=… SOCI_PASSWORD=… node scripts/client-files.mjs \
 *     [--relaciones cliente_formal,cliente_confianza,cliente_amigo,proveedor,proveedor_amigo] [--max 50]
 */
const args = process.argv.slice(2);
const arg = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);
const BASE = process.env.SOCI_URL ?? "http://localhost:3100";
const RELATIONS = arg("--relaciones", "cliente_formal,cliente_confianza,cliente_amigo,proveedor,proveedor_amigo");
const MAX = Number(arg("--max", "60"));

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

const login = await api("/api/auth/sign-in/email", {
  method: "POST",
  body: JSON.stringify({ email: process.env.SOCI_EMAIL, password: process.env.SOCI_PASSWORD }),
});
if (!login.res.ok) {
  console.error(`no pude entrar (${login.res.status})`);
  process.exit(1);
}
const list = await api(`/api/contacts?relations=${encodeURIComponent(RELATIONS)}`);
const contacts = (list.json?.contacts ?? []).slice(0, MAX);
console.log(`${contacts.length} contactos con etiqueta (${RELATIONS})`);
const tally = { ok: 0, kept: 0, no_history: 0, error: 0 };
for (const [i, c] of contacts.entries()) {
  const r = await api(`/api/contacts/${c.id}/client-file/generate`, { method: "POST" });
  const code = r.res.ok ? "ok" : r.json?.error?.code === "kept" ? "kept" : r.json?.error?.code === "no_history" ? "no_history" : "error";
  tally[code]++;
  console.log(`  ${i + 1}/${contacts.length} ${code}${r.res.ok ? ` · ${r.json.file.works.length} trabajos` : ""}`);
}
console.log(tally);
