import { describe, expect, it } from "vitest";
import { parseChat, redact } from "../../scripts/wa-import-respaldo.mjs";

describe("importar respaldo de WhatsApp (028)", () => {
  it("tacha secretos y deja el texto común", () => {
    expect(redact("la contraseña es Hola123!")).toBe("la contraseña es [tachado]");
    expect(redact("usuario: admin@web.pe")).toBe("usuario: [tachado]");
    expect(redact("CCI 002-19312345678901234")).toContain("[número tachado]");
    expect(redact("token ab12cd34ef56gh78ij90kl")).not.toContain("ab12cd34");
    expect(redact("dame tu opinión del usuario final")).toBe("dame tu opinión del usuario final");
    expect(redact("la secretaria llega a las 9")).toBe("la secretaria llega a las 9");
    expect(redact("te llamo al 984 123 456")).toBe("te llamo al 984 123 456");
  });

  it("lee el formato de exportación, con líneas de continuación y lo omitido", () => {
    const raw = [
      "08/12/2026 10:05 - Ana: hola",
      "segunda línea",
      "08/12/2026 10:06 - Yo: <Multimedia omitido>",
      "08/12/2026 10:07 - Yo: listo, te envío",
    ].join("\n");
    const msgs = parseChat(raw);
    expect(msgs).toHaveLength(2);
    expect(msgs[0]).toMatchObject({ id: "1", fromMe: false, text: "hola\nsegunda línea" });
    expect(msgs[1]).toMatchObject({ fromMe: true, text: "listo, te envío" });
    // 10:05 en Lima = 15:05 UTC.
    expect(new Date(msgs[0]!.timestamp * 1000).toISOString()).toBe("2026-12-08T15:05:00.000Z");
  });
});
