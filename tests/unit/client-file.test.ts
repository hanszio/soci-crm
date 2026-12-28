import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ getDb: () => ({}), schema: {} }));
const { clientFileSchema, redactSecrets, renderClientFile } = await import("@/server/contacts/client-file");

const base = {
  contactId: "ct_1",
  company: "Acme Tours",
  industry: "turismo",
  summary: "Agencia de Cusco; le hacemos la web y los anuncios.",
  works: [
    { title: "Web nueva", status: "en_curso" as const },
    { title: "Logo", status: "terminado" as const },
  ],
  pending: ["Mandar el presupuesto de anuncios"],
  accesses: [{ label: "Hosting", swordPath: "Clientes/Acme/Hosting" }],
  notes: "Paga tarde",
  source: "editado" as const,
  updatedAt: "2026-12-24T00:00:00.000Z",
};

describe("file del cliente (028)", () => {
  it("el agente lee empresa, trabajos y pendientes, nunca notas ni accesos", () => {
    const out = renderClientFile(base)!;
    expect(out).toContain("Acme Tours (turismo)");
    expect(out).toContain("trabajos en curso: Web nueva");
    expect(out).toContain("trabajos anteriores: Logo");
    expect(out).toContain("Mandar el presupuesto");
    expect(out).not.toContain("Paga tarde");
    expect(out).not.toContain("Clientes/Acme/Hosting");
    expect(out).toMatch(/no lo inventes/);
  });

  it("sin datos no agrega nada al prompt", () => {
    expect(renderClientFile(null)).toBeNull();
    expect(renderClientFile({ ...base, company: null, summary: null, works: [], pending: [] })).toBeNull();
  });

  it("no acepta contraseñas ni números de cuenta", () => {
    expect(clientFileSchema.safeParse({ notes: "contraseña: Hola123" }).success).toBe(false);
    expect(clientFileSchema.safeParse({ summary: "CCI 00219312345678901234" }).success).toBe(false);
    expect(clientFileSchema.safeParse({ accesses: [{ label: "Hosting", swordPath: "Clientes/Acme" }] }).success).toBe(true);
  });

  it("tacha secretos antes de mandar el historial a la IA", () => {
    expect(redactSecrets("la clave es Hola123")).toBe("la clave es [tachado]");
    expect(redactSecrets("usuario: admin")).toBe("usuario: [tachado]");
    expect(redactSecrets("CCI 00219312345678901234")).toBe("CCI [número tachado]");
    expect(redactSecrets("mi opinión del usuario final")).toBe("mi opinión del usuario final");
  });
});
