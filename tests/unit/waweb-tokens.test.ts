import { describe, expect, it } from "vitest";
import { parseWaWebFlag } from "@/server/waweb/flag";
import { generateWaWebToken, hashWaWebToken, looksLikeWaWebToken } from "@/server/waweb/tokens";

describe("bandera WA_WEB_EXT", () => {
  it("enciende con los valores afirmativos", () => {
    for (const raw of ["on", "sí", " ON ", "1", "true", "si", "yes"]) {
      expect(parseWaWebFlag(raw)).toBe(true);
    }
  });

  it("queda apagada con cualquier otra cosa", () => {
    for (const raw of [undefined, "", "off", "0", "no"]) {
      expect(parseWaWebFlag(raw)).toBe(false);
    }
  });
});

describe("tokens de la extensión", () => {
  it("genera tokens con prefijo, largo fijo y sin repetirse", () => {
    const token = generateWaWebToken();
    expect(token.startsWith("soci_wwt_")).toBe(true);
    expect(token).toHaveLength("soci_wwt_".length + 43);
    expect(looksLikeWaWebToken(token)).toBe(true);
    expect(generateWaWebToken()).not.toBe(token);
  });

  it("guarda un hash determinista que no contiene el token", () => {
    const token = generateWaWebToken();
    const hash = hashWaWebToken(token);
    expect(hashWaWebToken(token)).toBe(hash);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain(token.slice("soci_wwt_".length));
    expect(hashWaWebToken(generateWaWebToken())).not.toBe(hash);
  });

  it("rechaza lo que no tiene forma de token", () => {
    const body = "a".repeat(43);
    for (const raw of [
      "",
      "soci_wwt_",
      body,
      `otro_wwt_${body}`,
      `soci_wwt_${body}a`,
      `soci_wwt_${"a".repeat(10_000)}`,
      `soci_wwt_${"a".repeat(42)}=`,
    ]) {
      expect(looksLikeWaWebToken(raw)).toBe(false);
    }
  });
});
