import { z } from "zod";

/** 020 — Máximo de dominios del negocio que el agente puede mencionar. */
export const MAX_ALLOWED_DOMAINS = 20;

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const TLD = /^[a-z]{2,63}$/;

/**
 * Deja un dominio en su forma canónica: minúsculas, sin esquema, sin usuario,
 * sin puerto, sin `www.` y sin ruta. Devuelve null si no es un dominio válido.
 */
export function normalizeDomain(raw: string): string | null {
  let d = raw.trim().toLowerCase();
  if (!d) return null;
  d = d.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
  d = d.split(/[/?#]/)[0] ?? "";
  d = d.replace(/^[^@]*@/, "").replace(/:\d+$/, "").replace(/\.$/, "");
  d = d.replace(/^www\./, "");
  if (!d || d.length > 253) return null;
  const labels = d.split(".");
  if (labels.length < 2) return null;
  if (!labels.every((l) => LABEL.test(l))) return null;
  if (!TLD.test(labels[labels.length - 1] ?? "")) return null;
  return d;
}

export type NormalizedDomains = {
  domains: string[];
  /** Entradas que no son un dominio válido, tal como las escribió el operador. */
  invalid: string[];
  tooMany: boolean;
};

/** Normaliza una lista: quita duplicados y vacíos, y reporta lo inválido. */
export function normalizeDomains(list: readonly string[]): NormalizedDomains {
  const domains: string[] = [];
  const invalid: string[] = [];
  for (const raw of list) {
    if (!raw.trim()) continue;
    const d = normalizeDomain(raw);
    if (d === null) invalid.push(raw.trim());
    else if (!domains.includes(d)) domains.push(d);
  }
  return { domains, invalid, tooMany: domains.length > MAX_ALLOWED_DOMAINS };
}

/** Zod para la ruta: entra texto libre, sale la lista canónica. */
export const allowedDomainsSchema = z
  .array(z.string().max(300))
  .max(MAX_ALLOWED_DOMAINS * 2)
  .transform((list, ctx) => {
    const r = normalizeDomains(list);
    if (r.invalid.length > 0) {
      ctx.addIssue({
        code: "custom",
        message: `Dominio no válido: ${r.invalid.slice(0, 3).join(", ")}`,
      });
    }
    if (r.tooMany) {
      ctx.addIssue({
        code: "custom",
        message: `Máximo ${MAX_ALLOWED_DOMAINS} dominios`,
      });
    }
    return r.domains;
  });
