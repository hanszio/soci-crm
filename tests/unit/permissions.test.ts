import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 023 — Tabla de permisos por rol y alcance por marca (paso 7).
 *
 * `can()` es la única puerta de las rutas: esta prueba fija la tabla COMPLETA
 * (rol × acción), para que relajar un permiso sea un cambio visible aquí y no
 * un efecto colateral. `resolveBrandParam` decide sobre qué marca actúa una
 * ruta de ajustes: una ajena se esconde (404), con varias hay que decir cuál.
 */

type BrandRow = { id: string; isDefault: boolean; archivedAt: Date | null };
let brands: BrandRow[] = [];

vi.mock("@/lib/db", () => ({ getDb: () => ({}), schema: {} }));
vi.mock("@/server/brands", () => {
  class BrandError extends Error {
    code: string;
    constructor(code: string, message: string) {
      super(message);
      this.code = code;
    }
  }
  return {
    BrandError,
    listBrands: async () => brands.filter((b) => !b.archivedAt),
    getBrand: async (_org: string, id: string) => {
      const b = brands.find((x) => x.id === id);
      if (!b) throw new BrandError("not_found", "no");
      return b;
    },
  };
});

const {
  ACTIONS,
  allowedBrandIds,
  BrandAccessError,
  BrandRequiredError,
  can,
  canSeeBrand,
  resolveBrandParam,
  resolveContentBrand,
} = await import("@/lib/auth/permissions");

const TABLA: Record<string, Record<(typeof ACTIONS)[number], boolean>> = {
  owner: {
    "brands.manage": true,
    "whatsapp.manage": true,
    "agent.manage": true,
    "knowledge.manage": true,
    "catalog.manage": true,
    "templates.manage": true,
    "calendar.manage": true,
    "ads.manage": true,
    "team.manage": true,
    "contacts.privacy": true,
    "pipeline.view": true,
    "pipeline.amounts": true,
    "inbox.view": true,
    "operations.view": true,
  },
  admin: {
    "brands.manage": true,
    "whatsapp.manage": true,
    "agent.manage": true,
    "knowledge.manage": true,
    "catalog.manage": true,
    "templates.manage": true,
    "calendar.manage": true,
    "ads.manage": true,
    "team.manage": false,
    "contacts.privacy": true,
    "pipeline.view": true,
    "pipeline.amounts": true,
    "inbox.view": true,
    "operations.view": true,
  },
  member: {
    "brands.manage": false,
    "whatsapp.manage": false,
    "agent.manage": false,
    "knowledge.manage": false,
    "catalog.manage": false,
    "templates.manage": false,
    "calendar.manage": false,
    "ads.manage": false,
    "team.manage": false,
    "contacts.privacy": false,
    "pipeline.view": true,
    "pipeline.amounts": true,
    "inbox.view": true,
    "operations.view": false,
  },
  operaciones: {
    "brands.manage": false,
    "whatsapp.manage": false,
    "agent.manage": false,
    "knowledge.manage": false,
    "catalog.manage": false,
    "templates.manage": false,
    "calendar.manage": false,
    "ads.manage": false,
    "team.manage": false,
    "contacts.privacy": false,
    "pipeline.view": false,
    "pipeline.amounts": false,
    "inbox.view": true,
    "operations.view": true,
  },
};

describe("can(): tabla completa rol × acción", () => {
  for (const [role, fila] of Object.entries(TABLA)) {
    for (const action of ACTIONS) {
      it(`${role} · ${action} → ${fila[action]}`, () => {
        expect(can({ role }, action)).toBe(fila[action]);
      });
    }
  }

  it("la tabla de la prueba cubre todas las acciones", () => {
    for (const fila of Object.values(TABLA)) {
      expect(Object.keys(fila).sort()).toEqual([...ACTIONS].sort());
    }
  });

  it("un rol desconocido no puede nada (falla cerrado)", () => {
    for (const action of ACTIONS) expect(can({ role: "dios" }, action)).toBe(false);
  });
});

describe("allowedBrandIds()", () => {
  it("dueño y admin ven todas aunque tengan filas", () => {
    expect(allowedBrandIds({ role: "owner", brandIds: ["br_1"] })).toBeNull();
    expect(allowedBrandIds({ role: "admin", brandIds: ["br_1"] })).toBeNull();
  });
  it("member y operaciones: las asignadas; sin filas, todas", () => {
    expect(allowedBrandIds({ role: "member", brandIds: ["br_2"] })).toEqual(["br_2"]);
    expect(allowedBrandIds({ role: "operaciones", brandIds: null })).toBeNull();
    expect(allowedBrandIds({ role: "member", brandIds: [] })).toBeNull();
  });
  it("canSeeBrand respeta la lista", () => {
    const s = { role: "member", brandIds: ["br_2"] };
    expect(canSeeBrand(s, "br_2")).toBe(true);
    expect(canSeeBrand(s, "br_1")).toBe(false);
  });
});

describe("resolveBrandParam()", () => {
  const owner = { userId: "u", organizationId: "org", role: "owner", brandIds: null };
  const soloDos = { ...owner, role: "member", brandIds: ["br_2"] };

  beforeEach(() => {
    brands = [
      { id: "br_1", isDefault: true, archivedAt: null },
      { id: "br_2", isDefault: false, archivedAt: null },
      { id: "br_3", isDefault: false, archivedAt: null },
      { id: "br_vieja", isDefault: false, archivedAt: new Date() },
    ];
  });

  it("con una sola marca, sin parámetro toma esa", async () => {
    brands = [{ id: "br_1", isDefault: true, archivedAt: null }];
    expect((await resolveBrandParam(owner, undefined)).id).toBe("br_1");
  });

  it("con varias, sin parámetro exige la marca", async () => {
    await expect(resolveBrandParam(owner, undefined)).rejects.toBeInstanceOf(BrandRequiredError);
  });

  it("con fallback, sin parámetro toma la por defecto", async () => {
    expect((await resolveBrandParam(owner, null, { fallback: true })).id).toBe("br_1");
  });

  it("un usuario limitado a una marca no necesita decir cuál", async () => {
    expect((await resolveBrandParam(soloDos, undefined)).id).toBe("br_2");
  });

  it("una marca ajena al usuario, inexistente o archivada se esconde (404)", async () => {
    await expect(resolveBrandParam(soloDos, "br_1")).rejects.toBeInstanceOf(BrandAccessError);
    await expect(resolveBrandParam(owner, "br_nada")).rejects.toBeInstanceOf(BrandAccessError);
    await expect(resolveBrandParam(owner, "br_vieja")).rejects.toBeInstanceOf(BrandAccessError);
  });

  it("`shared` es contenido compartido (null)", async () => {
    expect(await resolveContentBrand(owner, "shared")).toBeNull();
    expect(await resolveContentBrand(owner, "br_3")).toBe("br_3");
  });
});
