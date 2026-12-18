import { isMockEnabled } from "@/lib/env";

/**
 * 027 — Conector opcional de correo (`EMAIL`). Mismo trato que la atribución
 * (016) y los canales (ADR-001): el código viaja siempre y una variable de
 * despliegue decide si existe. Apagado, sus rutas responden 404, Ajustes no
 * muestra la pestaña y la importación de leads solo hace WhatsApp.
 *
 * Se lee de `process.env` directo (no por `getEnv()`): preguntar si una
 * función existe no puede depender de que todo el entorno valide.
 */

const ON_VALUES = new Set(["on", "1", "true", "si", "sí", "yes"]);

export function parseEmailFlag(raw: string | undefined): boolean {
  return ON_VALUES.has((raw ?? "").trim().toLowerCase());
}

export function emailEnabled(): boolean {
  return parseEmailFlag(process.env.EMAIL);
}

/**
 * Transporte simulado (outbox en memoria) para el self-test. Solo vale con
 * el entorno de pruebas habilitado (`WA_MOCK_ENABLED=true` fuera de
 * producción): en producción `EMAIL_MOCK` no hace nada.
 */
export function emailMockEnabled(): boolean {
  return parseEmailFlag(process.env.EMAIL_MOCK) && isMockEnabled();
}

/** 404 y no 403: con la bandera apagada, la superficie no existe. */
export function emailDisabledResponse(): Response {
  return new Response(null, { status: 404 });
}
