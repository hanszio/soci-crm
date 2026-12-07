import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * FR-040/FR-080s: el token se guarda cifrado (jamás texto plano en la fila)
 * y a la UI solo viajan los últimos 4 caracteres.
 *
 * 023: el número es la llave (conflicto por `phone_number_id`), pertenece a
 * una sola empresa y, si la marca ya tenía otro número, se reemplaza.
 */

const insertedRows: Record<string, unknown>[] = [];
const conflictTargets: unknown[] = [];
const updatedRows: Record<string, unknown>[] = [];
/** Respuestas de cada `select()` en orden. */
const selectRows: unknown[][] = [];

function makeChain(rows: unknown[]) {
  const chain: Record<string, unknown> = {};
  for (const m of ["from", "where", "orderBy"]) chain[m] = () => chain;
  chain.limit = () => Promise.resolve(rows);
  return chain;
}

vi.mock("@/lib/db", () => ({
  getDb: () => ({
    select: () => makeChain(selectRows.shift() ?? []),
    insert: () => ({
      values: (v: Record<string, unknown>) => {
        insertedRows.push(v);
        return {
          onConflictDoUpdate: (cfg: { target: unknown }) => {
            conflictTargets.push(cfg.target);
            return Promise.resolve();
          },
        };
      },
    }),
    update: () => ({
      set: (v: Record<string, unknown>) => {
        updatedRows.push(v);
        return { where: () => Promise.resolve() };
      },
    }),
  }),
  schema: {
    metaCredentials: {
      id: "id",
      organizationId: "organization_id",
      brandId: "brand_id",
      phoneNumberId: "phone_number_id",
      createdAt: "created_at",
    },
  },
}));

vi.mock("@/server/brands", () => ({
  getDefaultBrand: async () => ({ id: "br_default" }),
}));

beforeAll(() => {
  process.env.APP_BASE_URL = "http://localhost:3000";
  process.env.DATABASE_URL = "postgresql://t:t@localhost:5432/t";
  process.env.BETTER_AUTH_SECRET = "secret-de-test-suficiente";
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 9).toString("base64");
  process.env.META_WEBHOOK_VERIFY_TOKEN = "verify-test";
});

beforeEach(() => {
  insertedRows.length = 0;
  conflictTargets.length = 0;
  updatedRows.length = 0;
  selectRows.length = 0;
});

const base = {
  organizationId: "org_1",
  brandId: "br_1",
  wabaId: "waba1",
  phoneNumberId: "pn1",
};

describe("credenciales de WhatsApp", () => {
  it("saveCredentials cifra el token: la fila no contiene el texto plano", async () => {
    const { saveCredentials } = await import("@/server/whatsapp/credentials");
    const token = "EAAG-token-super-secreto-abcd";
    await saveCredentials({ ...base, token });
    const row = insertedRows[0]!;
    const serialized = JSON.stringify(row);
    expect(serialized).not.toContain(token);
    expect(row.tokenCipher).toBeTruthy();
    expect(row.tokenIv).toBeTruthy();
    expect(row.tokenTag).toBeTruthy();
    expect(row.brandId).toBe("br_1");

    // y el cifrado es reversible con la clave de la instancia
    const { decryptSecret } = await import("@/lib/crypto");
    expect(
      decryptSecret({
        cipher: row.tokenCipher as string,
        iv: row.tokenIv as string,
        tag: row.tokenTag as string,
      })
    ).toBe(token);
  });

  it("el conflicto se resuelve por phone_number_id, no por empresa", async () => {
    const { saveCredentials } = await import("@/server/whatsapp/credentials");
    await saveCredentials({ ...base, token: "tok-1234" });
    expect(conflictTargets).toEqual(["phone_number_id"]);
  });

  it("rechaza un número que ya es de otra empresa", async () => {
    selectRows.push([{ id: "cred_x", organizationId: "org_OTRA" }]);
    const { saveCredentials, CredentialsError } = await import(
      "@/server/whatsapp/credentials"
    );
    await expect(
      saveCredentials({ ...base, token: "tok-1234" })
    ).rejects.toBeInstanceOf(CredentialsError);
    expect(insertedRows).toHaveLength(0);
    expect(updatedRows).toHaveLength(0);
  });

  it("si la marca ya tenía otro número, reemplaza esa fila", async () => {
    selectRows.push([]); // nadie tiene el número nuevo
    selectRows.push([{ id: "cred_viejo" }]); // la marca ya tenía uno
    const { saveCredentials } = await import("@/server/whatsapp/credentials");
    await saveCredentials({ ...base, phoneNumberId: "pn_nuevo", token: "tok-1234" });
    expect(insertedRows).toHaveLength(0);
    expect(updatedRows[0]).toMatchObject({
      brandId: "br_1",
      phoneNumberId: "pn_nuevo",
      status: "connected",
    });
  });

  it("reconectar el mismo número de la empresa hace upsert", async () => {
    selectRows.push([{ id: "cred_1", organizationId: "org_1", brandId: "br_1" }]);
    const { saveCredentials } = await import("@/server/whatsapp/credentials");
    await saveCredentials({ ...base, token: "tok-1234" });
    expect(insertedRows).toHaveLength(1);
    expect(conflictTargets).toEqual(["phone_number_id"]);
  });

  it("024: el número de una marca no se pasa a otra marca de la empresa", async () => {
    selectRows.push([{ id: "cred_1", organizationId: "org_1", brandId: "br_otra" }]);
    const { saveCredentials } = await import("@/server/whatsapp/credentials");
    await expect(saveCredentials({ ...base, token: "tok-1234" })).rejects.toMatchObject({
      code: "number_taken",
    });
    expect(insertedRows).toHaveLength(0);
    expect(updatedRows).toHaveLength(0);
  });

  it("tokenLast4 expone solo los últimos 4 caracteres", async () => {
    const { tokenLast4 } = await import("@/server/whatsapp/credentials");
    expect(tokenLast4("EAAG-token-super-secreto-abcd")).toBe("abcd");
  });
});
