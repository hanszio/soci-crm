import { describe, expect, it, vi } from "vitest";
import { isReplyKey, defaultVariants, REPLY_KEYS } from "@/server/replies/keys";

const insertMock = vi.fn();
vi.mock("@/lib/db", () => ({ getDb: () => ({ insert: insertMock }) }));

import { logGuardEvent } from "@/server/guard/log";

describe("logGuardEvent", () => {
  it("no lanza cuando la base falla", async () => {
    insertMock.mockImplementation(() => {
      throw new Error("db caída");
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(
      logGuardEvent({ organizationId: "org_1", kind: "output", applied: false })
    ).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("no lanza cuando el insert rechaza", async () => {
    insertMock.mockReturnValue({ values: () => Promise.reject(new Error("x")) });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(
      logGuardEvent({ organizationId: "org_1", kind: "spam", applied: true, detail: { score: 3 } })
    ).resolves.toBeUndefined();
  });
});

describe("frases del guard en el banco", () => {
  for (const key of ["respuesta_segura", "baja_confirmada", "borrar_datos_recibido", "audio_no_entendido"]) {
    it(`${key}: clave válida con 5 variantes por trato`, () => {
      expect(isReplyKey(key)).toBe(true);
      expect(REPLY_KEYS).toContain(key);
      for (const f of ["usted", "tu"] as const) {
        expect(defaultVariants(f)[key as keyof ReturnType<typeof defaultVariants>]).toHaveLength(5);
      }
    });
  }
  it("baja_confirmada no promete escribir y borrar_datos no afirma borrado", () => {
    for (const f of ["usted", "tu"] as const) {
      const v = defaultVariants(f);
      for (const t of v.baja_confirmada) expect(t.toLowerCase()).not.toMatch(/escribiremos|te escribimos|le escribimos/);
      for (const t of v.borrar_datos_recibido) expect(t).toContain("{negocio}");
    }
  });
});
