import { afterEach, describe, expect, it } from "vitest";
import { canonicalUrl, isCrawlable, pageKey } from "@/server/knowledge/crawl";
import { assertSafeUrl, isPrivateAddress, UnsafeUrlError } from "@/server/knowledge/ssrf";

describe("019 — direcciones privadas", () => {
  it("reconoce loopback, redes internas, enlace local y metadatos de la nube", () => {
    for (const ip of [
      "127.0.0.1", "127.9.9.9", "10.0.0.5", "172.16.0.1", "172.31.255.255", "192.168.1.1",
      "169.254.169.254", "0.0.0.0", "100.64.0.1", "::1", "::", "fe80::1", "fd00::1", "fc00::abcd",
      "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:10.0.0.1", "[::1]", "no-es-ip",
    ]) {
      expect(isPrivateAddress(ip), ip).toBe(true);
    }
  });

  it("deja pasar direcciones públicas", () => {
    for (const ip of ["8.8.8.8", "1.1.1.1", "172.32.0.1", "172.15.255.255", "192.167.1.1", "2606:4700:4700::1111", "::ffff:8.8.8.8"]) {
      expect(isPrivateAddress(ip), ip).toBe(false);
    }
  });
});

describe("019 — validación de la URL", () => {
  afterEach(() => {
    delete process.env.KNOWLEDGE_ALLOW_PRIVATE_URLS;
  });

  it("rechaza protocolos raros, credenciales y redes internas", async () => {
    for (const url of [
      "ftp://ejemplo.pe/x",
      "file:///etc/passwd",
      "javascript:alert(1)",
      "http://usuario:clave@8.8.8.8/",
      "http://localhost:8114/",
      "http://127.0.0.1/",
      "http://[::1]/",
      "http://169.254.169.254/latest/meta-data/",
      "http://192.168.1.10/",
      "http://servicio.internal/",
      "no es una url",
    ]) {
      await expect(assertSafeUrl(url), url).rejects.toBeInstanceOf(UnsafeUrlError);
    }
  });

  it("acepta una IP pública sin tocar DNS", async () => {
    await expect(assertSafeUrl("https://8.8.8.8/pagina")).resolves.toBeInstanceOf(URL);
  });

  it("con KNOWLEDGE_ALLOW_PRIVATE_URLS=on acepta localhost (solo desarrollo)", async () => {
    process.env.KNOWLEDGE_ALLOW_PRIVATE_URLS = "on";
    await expect(assertSafeUrl("http://localhost:8114/")).resolves.toBeInstanceOf(URL);
    await expect(assertSafeUrl("ftp://localhost/")).rejects.toBeInstanceOf(UnsafeUrlError);
  });
});

describe("019 — qué enlaces sigue el recorrido", () => {
  const origin = "https://ejemplo.pe";

  it("sigue páginas del mismo origen", () => {
    expect(isCrawlable("https://ejemplo.pe/servicios/planillas/", origin)).toBe(true);
    expect(isCrawlable("https://ejemplo.pe/", origin)).toBe(true);
  });

  it("no sigue otros dominios, archivos, parámetros ni paneles", () => {
    for (const link of [
      "https://otro.pe/servicios/",
      "http://ejemplo.pe/servicios/",
      "https://ejemplo.pe/tarifas.pdf",
      "https://ejemplo.pe/wp-content/uploads/logo.svg",
      "https://ejemplo.pe/?p=12",
      "https://ejemplo.pe/buscar?q=x",
      "https://ejemplo.pe/wp-admin/",
      "https://ejemplo.pe/wp-json/wp/v2/pages",
      "https://ejemplo.pe/feed/",
    ]) {
      expect(isCrawlable(link, origin), link).toBe(false);
    }
  });

  it("dos formas de la misma página comparten clave", () => {
    expect(pageKey("https://Ejemplo.pe/sedes/")).toBe(pageKey("https://ejemplo.pe/sedes"));
    expect(pageKey("https://ejemplo.pe/sedes/#mapa")).toBe(pageKey("https://ejemplo.pe/sedes"));
    expect(pageKey("https://ejemplo.pe")).toBe("https://ejemplo.pe/");
    expect(canonicalUrl("https://ejemplo.pe/sedes/?utm=1#mapa")).toBe("https://ejemplo.pe/sedes/");
  });
});
