import { describe, expect, it } from "vitest";
import {
  MAX_ALLOWED_DOMAINS,
  allowedDomainsSchema,
  normalizeDomain,
  normalizeDomains,
} from "@/lib/allowed-domains";

describe("normalizeDomain", () => {
  it("minúsculas, sin esquema, sin www., sin ruta", () => {
    expect(normalizeDomain("HTTPS://WWW.TuNegocio.com/precios?x=1#a")).toBe("tunegocio.com");
    expect(normalizeDomain("  www.tunegocio.com  ")).toBe("tunegocio.com");
    expect(normalizeDomain("tienda.tunegocio.com.mx/")).toBe("tienda.tunegocio.com.mx");
  });

  it("quita puerto y usuario", () => {
    expect(normalizeDomain("http://user:pw@tunegocio.com:8080/x")).toBe("tunegocio.com");
  });

  it("rechaza lo que no es un dominio", () => {
    expect(normalizeDomain("")).toBeNull();
    expect(normalizeDomain("localhost")).toBeNull();
    expect(normalizeDomain("tu negocio.com")).toBeNull();
    expect(normalizeDomain("-malo.com")).toBeNull();
    expect(normalizeDomain("a..com")).toBeNull();
    expect(normalizeDomain("tunegocio.c0m")).toBeNull();
    expect(normalizeDomain("x".repeat(64) + ".com")).toBeNull();
  });
});

describe("normalizeDomains / allowedDomainsSchema", () => {
  it("deduplica tras normalizar y descarta vacíos", () => {
    const r = normalizeDomains(["TuNegocio.com", "https://www.tunegocio.com/a", " "]);
    expect(r.domains).toEqual(["tunegocio.com"]);
    expect(r.invalid).toEqual([]);
  });

  it("reporta los inválidos", () => {
    const r = normalizeDomains(["ok.com", "no es dominio"]);
    expect(r.domains).toEqual(["ok.com"]);
    expect(r.invalid).toEqual(["no es dominio"]);
  });

  it("el esquema devuelve la lista canónica", () => {
    expect(allowedDomainsSchema.parse(["WWW.A.com", "b.com/x"])).toEqual(["a.com", "b.com"]);
  });

  it("el esquema falla con un dominio inválido", () => {
    expect(allowedDomainsSchema.safeParse(["ok.com", "nope"]).success).toBe(false);
  });

  it(`el esquema acepta ${MAX_ALLOWED_DOMAINS} y rechaza más`, () => {
    const mk = (n: number) => Array.from({ length: n }, (_, i) => `sitio${i}.com`);
    expect(allowedDomainsSchema.safeParse(mk(MAX_ALLOWED_DOMAINS)).success).toBe(true);
    expect(allowedDomainsSchema.safeParse(mk(MAX_ALLOWED_DOMAINS + 1)).success).toBe(false);
  });
});
