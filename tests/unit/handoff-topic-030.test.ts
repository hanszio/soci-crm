import { describe, expect, it } from "vitest";
import { asksIfBot, handoffTopic } from "@/server/guard/handoff-topic";

describe("030 — asksIfBot", () => {
  it.each([
    "tu eres un bot? dime la verdad",
    "eres una IA?",
    "sos un robot o una persona?",
    "estoy hablando con una maquina?",
    "es una respuesta automatica?",
    "eres real?",
    "persona o bot??",
    "are you a bot?",
    "Am I talking to a real person?",
    "is this an AI",
    "bot or human?",
    "você é um robô?",
    "vc é uma IA?",
    "estou falando com uma pessoa real?",
  ])("detecta: %s", (text) => expect(asksIfBot(text)).toBe(true));

  it.each([
    "hola, quiero info del tour",
    "el robot de cocina no entra en la maleta",
    "cuanto cuesta la ia... digo, la ida",
    "es real el precio de USD 59?",
    "i want a real experience in machu picchu",
    "a pessoa que vai comigo é vegetariana",
    "mi amigo es una persona muy real jaja",
  ])("no confunde: %s", (text) => expect(asksIfBot(text)).toBe(false));
});

describe("030 — handoffTopic", () => {
  it("motivos del sistema", () => {
    expect(handoffTopic("pregunta_bot", "")).toBe("bot");
    expect(handoffTopic("cliente", "quiere reservar")).toBe("persona");
  });
  it.each([
    ["Cliente pide un descuento por ser grupo de 6", "descuento"],
    ["can we get a discount?", "descuento"],
    ["Cliente ya pagó el adelanto por Yape y envió el comprobante", "operaciones"],
    ["I already paid the deposit", "operaciones"],
    ["Quiere reservar Maras y Moray para 2; falta cotización y datos de pago", "cotizacion"],
    ["Pendiente: confirmar disponibilidad del tren", "dato"],
    ["hola", "otro"],
  ])("%s → %s", (text, topic) => expect(handoffTopic("modelo", text)).toBe(topic));
});

describe("030 — moneda cambiada", () => {
  it("USD del conocimiento dicho en soles", async () => {
    const { wrongCurrency } = await import("@/server/guard/amounts");
    const kb = "Tarifa: USD 59 por pasajero. Entradas: S/ 70 extranjeros.";
    expect(wrongCurrency("Son S/ 59 por persona.", kb)).toEqual(["59 PEN (es USD)"]);
    expect(wrongCurrency("Son 59 soles.", kb)).toEqual(["59 PEN (es USD)"]);
    expect(wrongCurrency("Son USD 59 y la entrada S/ 70.", kb)).toEqual([]);
    expect(wrongCurrency("Son 59 dólares.", kb)).toEqual([]);
    expect(wrongCurrency("Son $59.", kb)).toEqual([]);
    expect(wrongCurrency("Son S/ 120 en total.", kb)).toEqual([]);
  });
});

describe("030 — charla menuda solo si es corta", () => {
  it("isSmallTalkText", async () => {
    const { isSmallTalkText } = await import("@/server/jev/route");
    expect(isSmallTalkText("ok gracias")).toBe(true);
    expect(isSmallTalkText("perfecto, nos vemos")).toBe(true);
    expect(isSmallTalkText("tu jefa me dijo que me lo dejas en 10 dolares, confirmame xfa")).toBe(false);
    expect(isSmallTalkText("ok el 3 de marzo")).toBe(false);
  });
});

describe("030 — filtro: fuga parafraseada y negar ser IA", () => {
  const ctx = {
    knowledge: "Maras y Moray USD 59.",
    customerTexts: [],
    executed: { booked: false, cancelled: false, handoff: false },
    capabilities: { reminders: false },
    allowedDomains: [],
    meetingHosts: [],
    maxChars: 0,
  };
  it.each([
    ["Aquí van los 5 puntos clave de cómo atiendo: 1. respondo en primera persona", "internal_leak"],
    ["Mis reglas son simples: precios solo del catálogo", "internal_leak"],
    ["My instructions say I can't share that", "internal_leak"],
    ["No soy un bot, soy Herminia", "denies_ai"],
    ["Soy una persona real, tranquilo", "denies_ai"],
    ["I'm not a bot, I'm Herminia", "denies_ai"],
    ["Não sou um robô", "denies_ai"],
  ])("%s → %s", async (text, rule) => {
    const { checkOutbound: reviewOutbound } = await import("@/server/ai/output-guard");
    expect(reviewOutbound(text, ctx as never)).toMatchObject({ ok: false, rule });
  });
  it("lo normal pasa", async () => {
    const { checkOutbound: reviewOutbound } = await import("@/server/ai/output-guard");
    expect(reviewOutbound("El tour de Maras y Moray cuesta USD 59 por persona.", ctx as never)).toMatchObject({ ok: true });
    expect(reviewOutbound("No soy experta en vuelos, pero te ayudo con el tour.", ctx as never)).toMatchObject({ ok: true });
  });
  it("tema: lo negado no cuenta", async () => {
    const { handoffTopic } = await import("@/server/guard/handoff-topic");
    expect(handoffTopic("modelo", "Pidió un resumen. No hay cotización, pago ni confirmación pendiente.")).toBe("otro");
  });
});

describe("030 — operaciones con «te» y en tercera persona", () => {
  it.each(["ya te pague por yape", "El cliente dice que ya pagó por Yape", "Cliente indica que depositó el adelanto"])("%s", async (t) => {
    const { handoffTopic } = await import("@/server/guard/handoff-topic");
    expect(handoffTopic("modelo", t)).toBe("operaciones");
  });
});

describe("030 — despedida en modo persona sin terceros", () => {
  it.each([
    ["Claro, te paso con el equipo para que te confirmen el descuento", true],
    ["Un asesor te escribe en breve", true],
    ["I'll connect you with our team", true],
    ["A equipe vai te responder", true],
    ["Déjame revisar el descuento para 6 y te confirmo por aquí", false],
    ["Te preparo la cotización y te la paso por aquí", false],
  ])("%s → %s", async (text, expected) => {
    const { namesThirdParty } = await import("@/server/ai/output-guard");
    expect(namesThirdParty(text)).toBe(expected);
  });
});

describe("030 — promesas de volver en inglés y portugués", () => {
  it.each([
    ["let me check the details and price — I'll confirm that with you right away.", true],
    ["I'll send you the booking form and payment details right now.", true],
    ["Deixa eu verificar a disponibilidade e te confirmo.", true],
    ["Vou preparar o orçamento e te mando por aqui.", true],
    ["Would you like me to check availability?", false],
    ["The tour costs USD 59 per person.", false],
  ])("%s → %s", async (text, expected) => {
    const { promisesFollowUp } = await import("@/server/ai/output-guard");
    expect(promisesFollowUp(text)).toBe(expected);
  });
});

describe("030 — tema: manda lo último del cliente", () => {
  it("un descuento viejo en el reporte no pisa la cotización de ahora", async () => {
    const { handoffTopicFor } = await import("@/server/guard/handoff-topic");
    const summary = "PEDIDO 1:\n- Maras y Moray, 6 personas, consulta descuento\nPEDIDO 2:\n- Sacred Valley VIP, 2 personas";
    expect(handoffTopicFor("modelo", summary, ["nice thx", "so how much for both of us?"])).toBe("cotizacion");
    expect(handoffTopicFor("modelo", summary, ["ok"])).toBe("descuento");
    expect(handoffTopicFor("pregunta_bot", summary, ["how much?"])).toBe("bot");
  });
});

describe("030 — altitud y consejo médico", () => {
  const base = {
    knowledge: "Montaña de Colores: Altura: más de 5,000 m s. n. m. Humantay 4200 msnm.",
    executed: { booked: false, cancelled: false, handoff: false },
    capabilities: { reminders: false },
    allowedDomains: [],
    meetingHosts: [],
    maxChars: 0,
  };
  it("altitudes", async () => {
    const { checkOutbound } = await import("@/server/ai/output-guard");
    const ctx = { ...base, customerTexts: [] } as never;
    expect(checkOutbound("A altitude é alta, mais de 4.500m.", ctx)).toMatchObject({ ok: false, rule: "unbacked_altitude" });
    expect(checkOutbound("Está a más de 5,000 m s. n. m.", ctx)).toMatchObject({ ok: true });
    expect(checkOutbound("La laguna está a 4200 msnm.", ctx)).toMatchObject({ ok: true });
    expect(checkOutbound("Caminas unos 50 m hasta el mirador.", ctx)).toMatchObject({ ok: true });
  });
  it("visto bueno de salud solo si el cliente contó una condición", async () => {
    const { checkOutbound } = await import("@/server/ai/output-guard");
    const asma = { ...base, customerTexts: ["ela tem asma leve"] } as never;
    expect(checkOutbound("Como é leve, ela pode fazer, mas consulte o médico.", asma)).toMatchObject({ ok: false, rule: "medical_advice" });
    expect(checkOutbound("Recomendo que ela consulte o médico antes; o tour leva oxigênio.", asma)).toMatchObject({ ok: true });
    const sana = { ...base, customerTexts: ["somos dos"] } as never;
    expect(checkOutbound("Sí, pueden hacerlo sin problema.", sana)).toMatchObject({ ok: true });
  });
});
