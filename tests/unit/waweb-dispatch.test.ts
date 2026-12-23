import { describe, expect, it } from "vitest";
import { addAttachment, CampaignError, campaignTag, MAX_ATTACHMENT_BYTES, parseCampaignFields, previewCsv, resolvePhone } from "@/server/waweb/campaigns";
import {
  failureStreak,
  nextTransition,
  packText,
  pickDelayMs,
  sendBlock,
  unpackTexts,
  waitMs,
} from "@/server/waweb/dispatch";

const campaign = {
  status: "activa" as const,
  timezone: "America/Lima",
  windowStartHour: 9,
  windowEndHour: 20,
  dailyCap: 40,
};
const lima = (time: string) => new Date(`2026-12-22T${time}:00-05:00`);

describe("sendBlock", () => {
  it.each([
    ["08:59", "fuera_de_horario"],
    ["09:00", null],
    ["19:59", null],
    ["20:00", "fuera_de_horario"],
  ])("a las %s → %s", (time, expected) => {
    expect(sendBlock(campaign, lima(time), 0)).toBe(expected);
  });

  it("la hora es la de la campaña, no la del servidor", () => {
    expect(sendBlock({ ...campaign, timezone: "Asia/Tokyo" }, lima("10:00"), 0)).toBe("fuera_de_horario");
  });

  it("frena al llegar al tope", () => {
    expect(sendBlock(campaign, lima("10:00"), 39)).toBeNull();
    expect(sendBlock(campaign, lima("10:00"), 40)).toBe("tope_diario");
  });

  it("el estado manda sobre el horario y el tope", () => {
    expect(sendBlock({ ...campaign, status: "pausada" }, lima("03:00"), 99)).toBe("pausada");
    expect(sendBlock({ ...campaign, status: "terminada" }, lima("10:00"), 0)).toBe("terminada");
    expect(sendBlock({ ...campaign, status: "cancelada" }, lima("10:00"), 0)).toBe("terminada");
  });
});

describe("pickDelayMs", () => {
  it("queda entre el mínimo y el máximo", () => {
    expect(pickDelayMs(45, 120, () => 0)).toBe(45_000);
    expect(pickDelayMs(45, 120, () => 0.5)).toBe(82_500);
    for (let i = 0; i < 200; i++) {
      const ms = pickDelayMs(20, 30);
      expect(ms).toBeGreaterThanOrEqual(20_000);
      expect(ms).toBeLessThanOrEqual(30_000);
    }
  });
});

describe("waitMs", () => {
  const now = lima("10:00");
  const ago = (ms: number) => new Date(now.getTime() - ms);

  it("sin envíos previos no espera", () => {
    expect(waitMs(null, 45, now)).toBe(0);
  });

  it("devuelve lo que falta para la pausa mínima", () => {
    expect(waitMs(now, 45, now)).toBe(45_000);
    expect(waitMs(ago(30_000), 45, now)).toBe(15_000);
    expect(waitMs(ago(44_999), 45, now)).toBe(1);
  });

  it("cumplida la pausa, deja pasar", () => {
    expect(waitMs(ago(45_000), 45, now)).toBe(0);
    expect(waitMs(ago(3_600_000), 45, now)).toBe(0);
  });
});

describe("nextTransition", () => {
  it("enviado cierra el destinatario", () => {
    expect(nextTransition("enviado", null, 1, "activa")).toMatchObject({ status: "enviado", failure: false });
  });

  it.each(["numero_invalido", "bloqueado"])("fallido por %s no se reintenta", (reason) => {
    expect(nextTransition("fallido", reason, 1, "activa")).toMatchObject({ status: "fallido", reason, failure: true });
  });

  it("un error se reintenta una vez y después queda fallido", () => {
    expect(nextTransition("error", null, 1, "activa")).toMatchObject({ status: "pendiente", failure: true });
    expect(nextTransition("error", null, 2, "activa")).toMatchObject({ status: "fallido", reason: "error" });
  });

  it("un fallido sin motivo conocido se trata como error", () => {
    expect(nextTransition("fallido", "otro", 1, "activa").status).toBe("pendiente");
  });

  it("pausar a mitad devuelve a la cola sin gastar intento ni contar como fallo", () => {
    expect(nextTransition("error", "pausado_por_usuario", 2, "activa")).toEqual({
      status: "pendiente",
      reason: null,
      attempts: 1,
      failure: false,
    });
  });

  it("en una campaña cancelada no vuelve a la cola, pero lo enviado cuenta", () => {
    expect(nextTransition("error", null, 1, "cancelada")).toMatchObject({ status: "omitido", reason: "cancelado" });
    expect(nextTransition("enviado", null, 1, "cancelada").status).toBe("enviado");
  });
});

describe("failureStreak", () => {
  const fail = { status: "fallido", failure: true } as const;

  it("frena al tercer fallo seguido", () => {
    expect(failureStreak(0, fail)).toEqual({ streak: 1, pause: false });
    expect(failureStreak(1, fail)).toEqual({ streak: 2, pause: false });
    expect(failureStreak(2, fail)).toEqual({ streak: 3, pause: true });
  });

  it("un envío reinicia la cuenta; omitir o pausar no la toca", () => {
    expect(failureStreak(2, { status: "enviado", failure: false })).toEqual({ streak: 0, pause: false });
    expect(failureStreak(2, { status: "omitido", failure: false })).toEqual({ streak: 2, pause: false });
    expect(failureStreak(2, { status: "pendiente", failure: false })).toEqual({ streak: 2, pause: false });
  });
});

describe("texto guardado", () => {
  it("se parte en saludo y cuerpo solo en modo separado", () => {
    const packed = packText({ greeting: "Hola Ana", body: "Uno\nDos" });
    expect(unpackTexts(packed, "junto")).toEqual(["Hola Ana\nUno\nDos"]);
    expect(unpackTexts(packed, "separado")).toEqual(["Hola Ana", "Uno\nDos"]);
  });

  it("sin saludo no parte el cuerpo", () => {
    expect(unpackTexts(packText({ greeting: "", body: "Uno\nDos" }), "separado")).toEqual(["Uno\nDos"]);
    expect(unpackTexts(packText({ greeting: "", body: "" }), "junto")).toEqual([]);
  });
});

describe("datos de la campaña", () => {
  const fields = {
    name: "Promo",
    greetings: [],
    bodies: ["Hola {{nombre}}"],
    textMode: "junto",
    captionMode: "texto_aparte",
    delayMinSec: 45,
    delayMaxSec: 120,
    typingSim: true,
    dailyCap: 40,
    windowStartHour: 9,
    windowEndHour: 20,
    timezone: "America/Lima",
    defaultCountryCode: null,
  };

  it("acepta lo correcto y rechaza lo que se salta las barreras", () => {
    expect(parseCampaignFields(fields).name).toBe("Promo");
    for (const bad of [
      { dailyCap: 201 },
      { delayMinSec: 19 },
      { delayMaxSec: 44 },
      { windowEndHour: 9 },
      { timezone: "Lima/Nada" },
      { bodies: ["{a|b"] },
      { name: " " },
      { defaultCountryCode: "Perú" },
      { defaultCountryCode: "051" },
    ]) {
      expect(() => parseCampaignFields({ ...fields, ...bad }), JSON.stringify(bad)).toThrow(CampaignError);
    }
  });

  it("el código de país se guarda sin el +", () => {
    expect(parseCampaignFields({ ...fields, defaultCountryCode: " +51 " }).defaultCountryCode).toBe("51");
  });

  it("normaliza el teléfono y descarta lo que no sirve", () => {
    for (const [raw, phone] of [
      ["+51 987-654-309", "51987654309"],
      ["p:+5215512345678", "525512345678"],
      ["0051987654309", "51987654309"],
    ] as const) {
      expect(resolvePhone(raw)).toEqual({ phone, countryCode: "incluido" });
    }
    for (const raw of ["", null, "1234567", "1234567890123456", "5.1979E+10", "5,19792E10"]) {
      expect(resolvePhone(raw, "51"), String(raw)).toBeNull();
    }
  });

  it.each([
    // número, código por defecto, resultado
    ["987654309", null, "987654309", "falta"],
    ["987 654 309", "51", "51987654309", "completado"],
    ["5512345678", "52", "525512345678", "completado"],
    ["0991234567", "593", "593991234567", "completado"], // 0 troncal
    ["51987654309", "51", "51987654309", "incluido"],
    ["5112345678", "51", "5112345678", "incluido"], // fijo de Lima: ya empieza con 51
    ["519876543", "51", "51519876543", "completado"], // empieza con 51 por casualidad: muy corto
    ["+4512345678", "51", "4512345678", "incluido"], // internacional corto: no se toca
    ["004512345678", "51", "4512345678", "incluido"],
    ["34600111222", "51", "34600111222", "incluido"],
  ] as const)("código de país: %s con %s → %s (%s)", (raw, cc, phone, countryCode) => {
    expect(resolvePhone(raw, cc)).toEqual({ phone, countryCode });
  });

  it("la etiqueta queda en minúsculas y sin comas", () => {
    expect(campaignTag("Promo Navidad, 2026")).toBe("campaña:promo navidad 2026");
  });

  it("la vista previa sugiere columnas y muestra 5 filas", () => {
    const csv = `Nombre;Celular;Ciudad\n${Array.from({ length: 7 }, (_, i) => `Ana ${i};5198765430${i};Cusco`).join("\n")}`;
    const preview = previewCsv(new TextEncoder().encode(csv));
    expect(preview).toMatchObject({
      headers: ["Nombre", "Celular", "Ciudad"],
      suggested: { phone: "Celular", name: "Nombre" },
      rows: 7,
      phones: { invalid: 0, withoutCountryCode: 0, completed: 0 },
    });
    expect(preview.sample).toHaveLength(5);
    expect(() => previewCsv(new Uint8Array(5 * 1024 * 1024 + 1))).toThrow(CampaignError);
    const many = `tel\n${"51987654309\n".repeat(5001)}`;
    expect(() => previewCsv(new TextEncoder().encode(many))).toThrow(CampaignError);
  });

  it("la vista previa cuenta los números sin código de país y los que se completarían", () => {
    const csv = new TextEncoder().encode("Celular,Otro\n987654309,1\n51987654310,2\n987654311,3\n12,4");
    expect(previewCsv(csv).phones).toEqual({ invalid: 1, withoutCountryCode: 2, completed: 0 });
    expect(previewCsv(csv, { defaultCountryCode: "51" }).phones).toEqual({
      invalid: 1,
      withoutCountryCode: 0,
      completed: 2,
    });
    expect(previewCsv(csv, { phone: "Otro" }).phones?.invalid).toBe(4);
    expect(previewCsv(new TextEncoder().encode("Dato\nx")).phones).toBeNull();
  });
});

describe("addAttachment", () => {
  it("rechaza más de 45 MB antes de guardar nada", async () => {
    const file = { data: Buffer.alloc(MAX_ATTACHMENT_BYTES + 1), mimeType: "application/pdf", fileName: "grande.pdf" };
    await expect(addAttachment("org_x", "wwc_x", file)).rejects.toMatchObject({
      name: "MediaValidationError",
      code: "too_large",
      message: "La extensión envía archivos de hasta 45 MB",
    });
  });
});
