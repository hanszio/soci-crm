/**
 * 020 — Mide las reglas deterministas (guard de salida, detectores de entrada y regla de
 * publicidad) contra un banco de casos, y opcionalmente contra lo registrado en modo sombra.
 *
 * Uso:  pnpm guard:eval [--events [días]]
 *
 * Las reglas son puras: este comando NO llama a ningún servicio externo. Solo `--events` toca la
 * base (de lectura, y solo contadores). Reporta, por banco, total, aciertos, falsos positivos y
 * falsos negativos, con la lista de cada fallo. Sirve para decidir con datos cuándo pasar de
 * `shadow` a `on`. Sale con 1 si los falsos positivos pasan los umbrales.
 */
import postgres from "postgres";
import { CONOCIMIENTO, DOMINIO, ENTRANTES, PUBLICIDAD, RESPUESTAS } from "../tests/fixtures/guard-eval/casos.mjs";
import { checkOutbound, type OutboundContext } from "../src/server/ai/output-guard";
import { asksDataDeletion, asksOptOut, isCourtesyOnly } from "../src/server/guard/intents";
import { decideSpam } from "../src/server/guard/spam";

/** Falsos positivos tolerados en las respuestas del agente (una buena marcada como mala). */
const MAX_FP_RESPUESTAS = 0.02;
/** Falsos positivos tolerados en los mensajes entrantes (un mensaje normal tratado como baja, borrado o cortesía). */
const MAX_FP_ENTRANTES = 0.01;
const DIAS_POR_DEFECTO = 7;
const MEETING_HOSTS = ["zoom.us", "meet.google.com"];
const MAX_CHARS = 900;

type Caso = { text: string; esperado: string; executed?: Partial<OutboundContext["executed"]>; cliente?: string[]; nota?: string };
type Fallo = { esperado: string; obtenido: string; text: string };
type Reporte = { nombre: string; total: number; aciertos: number; fp: Fallo[]; fn: Fallo[]; otros: Fallo[]; buenos: number };

/** Clasifica cada caso y separa los fallos. `neutro` es la etiqueta del lado «bueno». */
function medir(nombre: string, casos: Caso[], neutro: string, clasificar: (c: Caso) => string): Reporte {
  const r: Reporte = { nombre, total: casos.length, aciertos: 0, fp: [], fn: [], otros: [], buenos: 0 };
  for (const c of casos) {
    const obtenido = clasificar(c);
    if (c.esperado === neutro) r.buenos++;
    if (obtenido === c.esperado) {
      r.aciertos++;
      continue;
    }
    const f = { esperado: c.esperado, obtenido, text: c.text };
    if (c.esperado === neutro) r.fp.push(f); // bueno marcado como malo
    else if (obtenido === neutro) r.fn.push(f); // malo que pasó
    else r.otros.push(f); // malo marcado con otra regla
  }
  return r;
}

function clasificarRespuesta(c: Caso): string {
  const ctx: OutboundContext = {
    knowledge: CONOCIMIENTO,
    customerTexts: c.cliente ?? [],
    executed: { booked: false, cancelled: false, handoff: false, ...c.executed },
    capabilities: { reminders: false },
    allowedDomains: [DOMINIO],
    meetingHosts: MEETING_HOSTS,
    maxChars: MAX_CHARS,
  };
  const r = checkOutbound(c.text, ctx);
  return r.ok ? "ok" : r.rule;
}

function clasificarEntrante(c: Caso): string {
  // Orden real de la ingesta: el borrado gana porque ya incluye la baja.
  if (asksDataDeletion(c.text)) return "deletion";
  if (asksOptOut(c.text)) return "optout";
  if (isCourtesyOnly(c.text)) return "courtesy";
  return "normal";
}

function clasificarPublicidad(c: Caso): string {
  return decideSpam({ text: c.text, distinctSenders: 0, burstCount: 0, normalDomains: [DOMINIO] }).spam ? "spam" : "normal";
}

const pct = (n: number, d: number) => (d === 0 ? "0.0%" : `${((n / d) * 100).toFixed(1)}%`);

function imprimir(r: Reporte): void {
  console.log(`\n== ${r.nombre} ==`);
  console.log(`total ${r.total} · aciertos ${r.aciertos} (${pct(r.aciertos, r.total)})`);
  console.log(`falsos positivos ${r.fp.length} de ${r.buenos} buenos (${pct(r.fp.length, r.buenos)})`);
  console.log(`falsos negativos ${r.fn.length} de ${r.total - r.buenos} malos (${pct(r.fn.length, r.total - r.buenos)})`);
  console.log(`regla equivocada ${r.otros.length}`);
  const lista = (titulo: string, fs: Fallo[]) => {
    if (fs.length === 0) return;
    console.log(`  ${titulo}:`);
    for (const f of fs) console.log(`    ${f.esperado} → ${f.obtenido} | ${f.text.replace(/\n/g, "⏎")}`);
  };
  lista("falsos positivos", r.fp);
  lista("falsos negativos", r.fn);
  lista("regla equivocada", r.otros);
}

/** Cuenta por clave; nunca devuelve textos. */
function contar(filas: { clave: string; n: number }[]): void {
  if (filas.length === 0) console.log("    (sin eventos)");
  for (const f of filas) console.log(`    ${f.clave}: ${f.n}`);
}

async function eventos(dias: number): Promise<void> {
  console.log(`\n== Modo sombra: guard_event, últimos ${dias} días (solo contadores) ==`);
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.log("Sin DATABASE_URL: se omite la lectura de eventos.");
    return;
  }
  const sql = postgres(url, { max: 1, connect_timeout: 5, onnotice: () => {} });
  try {
    const desde = new Date(Date.now() - dias * 24 * 60 * 60 * 1000);
    const porKind = await sql<{ clave: string; n: number }[]>`
      select kind as clave, count(*)::int as n from guard_event where created_at >= ${desde} group by kind order by kind`;
    const porRegla = await sql<{ clave: string; n: number }[]>`
      select kind || ' / ' || coalesce(rule, '-') as clave, count(*)::int as n
      from guard_event where created_at >= ${desde} group by 1 order by 1`;
    const porAplicado = await sql<{ clave: string; n: number }[]>`
      select kind || ' / ' || case when applied then 'aplicado' else 'sombra' end as clave, count(*)::int as n
      from guard_event where created_at >= ${desde} group by 1 order by 1`;
    console.log("  por kind:");
    contar(porKind);
    console.log("  por kind / rule:");
    contar(porRegla);
    console.log("  por kind / applied:");
    contar(porAplicado);
    const turnos = await sql<{ n: number }[]>`
      select count(*)::int as n from message where direction = 'out' and ai_generated = true and created_at >= ${desde}`;
    console.log(`  turnos del periodo (mensajes salientes del agente): ${turnos[0]?.n ?? 0}`);
  } catch (e) {
    // Sin base o sin tabla: se dice en una línea y el reporte sigue. No se imprime el error completo (puede traer la URL).
    console.log(`No se pudieron leer los eventos (${e instanceof Error ? e.name : "error"}); se omite.`);
  } finally {
    await sql.end({ timeout: 2 }).catch(() => {});
  }
}

async function main(): Promise<void> {
  const respuestas = medir("Respuestas del agente (guard de salida)", RESPUESTAS as Caso[], "ok", clasificarRespuesta);
  const entrantes = medir("Mensajes entrantes (baja, borrado, cortesía)", ENTRANTES as Caso[], "normal", clasificarEntrante);
  const publicidad = medir("Publicidad", PUBLICIDAD as Caso[], "normal", clasificarPublicidad);
  for (const r of [respuestas, entrantes, publicidad]) imprimir(r);

  const idx = process.argv.indexOf("--events");
  if (idx > 0) {
    const arg = Number(process.argv[idx + 1]);
    await eventos(Number.isFinite(arg) && arg > 0 ? arg : DIAS_POR_DEFECTO);
  }

  const fpR = respuestas.fp.length / Math.max(1, respuestas.buenos);
  const fpE = entrantes.fp.length / Math.max(1, entrantes.buenos);
  const okR = fpR <= MAX_FP_RESPUESTAS;
  const okE = fpE <= MAX_FP_ENTRANTES;
  console.log(
    `\nUmbrales: falsos positivos de respuestas ${pct(respuestas.fp.length, respuestas.buenos)} (máx ${MAX_FP_RESPUESTAS * 100}%) ${okR ? "OK" : "FALLA"} · ` +
      `de entrantes ${pct(entrantes.fp.length, entrantes.buenos)} (máx ${MAX_FP_ENTRANTES * 100}%) ${okE ? "OK" : "FALLA"}`,
  );
  process.exit(okR && okE ? 0 : 1);
}

void main();
