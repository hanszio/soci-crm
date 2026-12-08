// Ventanas deslizantes en memoria para la regla de publicidad. Separadas por empresa
// (`organizationId`): el mismo texto repartido entre dos empresas no suma. Guarda el hash del
// texto normalizado, nunca el texto. Se pierde en un reinicio y es aceptable (plan, decisión 8).
import { createHash } from "node:crypto";
import { normalizeText } from "./spam";

const HOUR_MS = 60 * 60_000;
const MINUTE_MS = 60_000;
const MAX_ENTRIES_PER_ORG = 5_000;

type Entry = { hash: string; identity: string; ts: number };

export class SpamWindow {
  private readonly byOrg = new Map<string, Entry[]>();

  /** Registra el mensaje y devuelve los contadores para decidir. `now` llega siempre por parámetro. */
  record(input: { organizationId: string; identity: string; text: string; now: number }): {
    distinctSenders: number;
    burstCount: number;
  } {
    this.prune(input.now);
    const hash = createHash("sha256").update(normalizeText(input.text)).digest("hex");
    let entries = this.byOrg.get(input.organizationId);
    if (!entries) {
      entries = [];
      this.byOrg.set(input.organizationId, entries);
    }
    entries.push({ hash, identity: input.identity, ts: input.now });
    // Tope de memoria: descarta las más antiguas.
    if (entries.length > MAX_ENTRIES_PER_ORG) entries.splice(0, entries.length - MAX_ENTRIES_PER_ORG);

    const senders = new Set<string>();
    let burstCount = 0;
    for (const e of entries) {
      if (e.hash === hash) senders.add(e.identity);
      if (e.identity === input.identity && input.now - e.ts < MINUTE_MS) burstCount += 1;
    }
    return { distinctSenders: senders.size, burstCount };
  }

  /** Quita lo vencido (más de una hora). Se llama sola dentro de `record`. */
  prune(now: number): void {
    for (const [org, entries] of this.byOrg) {
      const kept = entries.filter((e) => now - e.ts < HOUR_MS);
      if (kept.length === 0) this.byOrg.delete(org);
      else if (kept.length !== entries.length) this.byOrg.set(org, kept);
    }
  }

  /** Solo para pruebas: entradas guardadas en total. */
  size(): number {
    let total = 0;
    for (const entries of this.byOrg.values()) total += entries.length;
    return total;
  }
}

const globalForSpam = globalThis as unknown as { __soci_spam_window?: SpamWindow };

/** Instancia única del proceso (vive en `globalThis`, como el bus de eventos). */
export function getSpamWindow(): SpamWindow {
  if (!globalForSpam.__soci_spam_window) globalForSpam.__soci_spam_window = new SpamWindow();
  return globalForSpam.__soci_spam_window;
}
