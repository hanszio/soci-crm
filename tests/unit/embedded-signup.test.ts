import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const save = vi.fn();
const sync = vi.fn(async () => ({ requested: [], skipped: [], failed: [] }));

vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  withAuth:
    (handler: (session: unknown, req: Request) => Promise<Response>) =>
    (req: Request) =>
      handler({ organizationId: "org_1", role: "owner" }, req),
}));
vi.mock("@/lib/auth/permissions", () => ({
  can: () => true,
  resolveBrandParam: async () => ({ id: "br_1" }),
}));
vi.mock("@/server/whatsapp/credentials", () => ({
  saveCredentials: save,
  CredentialsError: class extends Error {},
}));
vi.mock("@/server/whatsapp/coexistence", () => ({ startCoexistenceSync: sync }));

const URL_ES = "http://app.test/api/settings/whatsapp/embedded";
const post = (body: unknown) =>
  new Request(URL_ES, { method: "POST", body: JSON.stringify(body) });

const VARS = {
  WA_EMBEDDED_SIGNUP: "on",
  META_APP_ID: "app-1",
  META_ES_CONFIG_ID: "cfg-1",
  META_APP_SECRET: "secreto-1",
  WA_MOCK_ENABLED: "true",
  APP_BASE_URL: "http://app.test",
  DATABASE_URL: "postgresql://x:x@localhost/x",
  BETTER_AUTH_SECRET: "secreto-de-pruebas-largo",
  ENCRYPTION_KEY: Buffer.alloc(32).toString("base64"),
  META_WEBHOOK_VERIFY_TOKEN: "token-de-pruebas",
  META_GRAPH_BASE_URL: "http://app.test/api/dev/wa-mock/graph",
};

describe("Embedded Signup (026)", () => {
  beforeEach(() => {
    vi.resetModules();
    save.mockClear();
    sync.mockClear();
    for (const [k, v] of Object.entries(VARS)) vi.stubEnv(k, v);
    // El cliente de Graph habla con el mock real, sin red.
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      const mock = await import("@/app/api/dev/wa-mock/graph/[...path]/route");
      const req = new Request(url, init);
      const path = new URL(url).pathname.split("/graph/")[1]!.split("/");
      const handler = req.method === "POST" ? mock.POST : mock.GET;
      return handler(req, { params: Promise.resolve({ path }) });
    });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it.each(["WA_EMBEDDED_SIGNUP", "META_APP_ID", "META_APP_SECRET"])(
    "sin %s la ruta responde 404",
    async (name) => {
      vi.stubEnv(name, name === "META_APP_ID" ? "REEMPLAZA_x" : "");
      const route = await import("@/app/api/settings/whatsapp/embedded/route");
      expect((await route.GET(new Request(URL_ES))).status).toBe(404);
      expect((await route.POST(post({ code: "c", wabaId: "w" }))).status).toBe(404);
    }
  );

  it("canjea el código y guarda en coexistencia sin devolver el token", async () => {
    const route = await import("@/app/api/settings/whatsapp/embedded/route");
    const res = await route.POST(post({ code: "abc", wabaId: "WABA1" }));
    expect(res.status).toBe(200);
    expect(await res.text()).not.toContain("tok-es-");
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        brandId: "br_1",
        wabaId: "WABA1",
        phoneNumberId: "PN-WABA1",
        token: "tok-es-abc",
        onboardingMode: "coexistence",
      })
    );
    expect(sync).toHaveBeenCalledWith("org_1", "br_1");
  });

  it("número nuevo (027): registra con un PIN de 6 dígitos, lo guarda y no pide historial", async () => {
    const calls: { url: string; body: string | null }[] = [];
    const inner = globalThis.fetch;
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      calls.push({ url, body: typeof init?.body === "string" ? init.body : null });
      return inner(url, init);
    });
    const route = await import("@/app/api/settings/whatsapp/embedded/route");
    const res = await route.POST(post({ code: "abc", wabaId: "WABA2", phoneNumberId: "PN-NEW", mode: "new" }));
    expect(res.status).toBe(200);
    const reg = calls.find((c) => c.url.endsWith("/PN-NEW/register"));
    expect(reg).toBeTruthy();
    const pin = JSON.parse(reg!.body!).pin as string;
    expect(pin).toMatch(/^\d{6}$/);
    expect(await res.text()).not.toContain(pin);
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ phoneNumberId: "PN-NEW", onboardingMode: "embedded", pin })
    );
    expect(sync).not.toHaveBeenCalled();
  });

  it("coexistencia nunca llama a /register", async () => {
    const calls: string[] = [];
    const inner = globalThis.fetch;
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      calls.push(url);
      return inner(url, init);
    });
    const route = await import("@/app/api/settings/whatsapp/embedded/route");
    expect((await route.POST(post({ code: "abc", wabaId: "WABA1" }))).status).toBe(200);
    expect(calls.some((u) => u.endsWith("/register"))).toBe(false);
  });

  it("un código vencido no guarda nada", async () => {
    const route = await import("@/app/api/settings/whatsapp/embedded/route");
    const res = await route.POST(post({ code: "abc-invalid", wabaId: "WABA1" }));
    expect(res.status).toBe(422);
    expect(save).not.toHaveBeenCalled();
  });
});
