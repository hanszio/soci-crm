import { describe, expect, it } from "vitest";
import { wellFormed } from "@/lib/ai";

describe("texto hacia la IA", () => {
  it("repara un emoji partido por un recorte (Anthropic rechaza el medio par)", () => {
    const cut = "listo 😀".slice(0, 7); // deja solo la mitad alta del emoji
    const fixed = wellFormed(cut);
    expect(fixed.isWellFormed()).toBe(true);
    expect(fixed).toBe("listo \uFFFD");
    expect(wellFormed("hola 😀")).toBe("hola 😀");
  });
});
