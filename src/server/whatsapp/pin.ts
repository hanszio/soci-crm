import { randomInt } from "node:crypto";

/** 027 — PIN de verificación en dos pasos para registrar un número: 6 dígitos al azar. */
export function newTwoStepPin(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}
