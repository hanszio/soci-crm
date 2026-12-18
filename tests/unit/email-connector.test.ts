import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_EMAIL_TEMPLATES } from "@/server/email/defaults";
import { emailEnabled, emailMockEnabled, parseEmailFlag } from "@/server/email/flag";
import { clearMockOutbox, createMockTransport, mockOutbox, setMockFailing } from "@/server/email/mock";
import { toSendError } from "@/server/email/smtp";
import { fillVariables, renderEmail, type EmailVars } from "@/server/email/templates";
import { EmailSendError } from "@/server/email/transport";
import {
  createUnsubscribeToken,
  unsubscribeHeaders,
  unsubscribePageUrl,
  verifyUnsubscribeToken,
} from "@/server/email/unsubscribe";

/** 027 — Conector de correo: bandera, mock, errores SMTP, render y token de baja. */

const SECRET = "secreto-de-prueba-de-32-caracteres!!";

const vars: EmailVars = {
  firstName: "Ana",
  agentName: "Killa",
  brandName: "Andean <Treks>",
  trip: "uma viagem de 4 a 7 dias",
  company: "Andean Treks SAC · RUC 20123456789",
  platform: "instagram",
  formDate: "2026-12-15T15:00:00Z",
  timezone: "America/Lima",
};

afterEach(() => {
  vi.unstubAllEnvs();
  clearMockOutbox();
});

describe("bandera EMAIL", () => {
  it("apagada por defecto; on/true/1 la encienden", () => {
    expect(parseEmailFlag(undefined)).toBe(false);
    expect(parseEmailFlag("")).toBe(false);
    expect(parseEmailFlag("off")).toBe(false);
    expect(parseEmailFlag("on")).toBe(true);
    expect(parseEmailFlag(" TRUE ")).toBe(true);
    vi.stubEnv("EMAIL", "on");
    expect(emailEnabled()).toBe(true);
  });

  it("EMAIL_MOCK solo vale con el entorno de pruebas y fuera de producción", () => {
    vi.stubEnv("EMAIL_MOCK", "on");
    vi.stubEnv("WA_MOCK_ENABLED", "true");
    vi.stubEnv("NODE_ENV", "development");
    expect(emailMockEnabled()).toBe(true);
    vi.stubEnv("NODE_ENV", "production");
    expect(emailMockEnabled()).toBe(false);
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("WA_MOCK_ENABLED", "false");
    expect(emailMockEnabled()).toBe(false);
  });
});

describe("transporte simulado", () => {
  it("guarda en el outbox y simula un SMTP caído", async () => {
    const t = createMockTransport("br_1");
    await t.send({ from: { email: "a@x.co" }, to: "b@y.co", subject: "s", text: "t", html: "<p>t</p>" });
    expect(mockOutbox()).toHaveLength(1);
    expect(mockOutbox()[0]).toMatchObject({ to: "b@y.co", brandId: "br_1" });
    setMockFailing(true);
    await expect(
      t.send({ from: { email: "a@x.co" }, to: "c@y.co", subject: "s", text: "t", html: "t" })
    ).rejects.toMatchObject({ name: "EmailSendError", retryable: true });
    expect(mockOutbox()).toHaveLength(1);
  });
});

describe("errores SMTP", () => {
  it("se traducen sin copiar el mensaje crudo del servidor", () => {
    const auth = toSendError({ code: "EAUTH", message: "535 user ana@x.co bad password", response: "535 ana@x.co" });
    expect(auth).toBeInstanceOf(EmailSendError);
    expect(auth.code).toBe("auth");
    expect(auth.retryable).toBe(false);
    expect(auth.message).not.toContain("ana@x.co");
    expect(toSendError({ code: "ETIMEDOUT" })).toMatchObject({ code: "connection", retryable: true });
    expect(toSendError({ code: "EENVELOPE", responseCode: 550 })).toMatchObject({ code: "rejected", retryable: false });
    expect(toSendError({ responseCode: 451 })).toMatchObject({ code: "connection", retryable: true });
    expect(toSendError(new Error("x"))).toMatchObject({ code: "unknown", retryable: true });
  });
});

describe("render del correo", () => {
  it("portugués de fábrica: variables, botón al WhatsApp, firma y pie con la baja", () => {
    const r = renderEmail({
      texts: DEFAULT_EMAIL_TEMPLATES.lead_bienvenida.pt,
      lang: "pt",
      vars,
      waUrl: "https://wa.me/51984000001",
      unsubscribeUrl: "https://crm.example.com/u/tok",
    });
    expect(r.subject).toBe("Ana, vamos planejar a sua viagem ao Peru? 🏔️");
    expect(r.text).toContain("Olá, Ana!");
    expect(r.text).toContain("Aqui é a Killa, da Andean <Treks>.");
    expect(r.text).toContain("Vi que você pensa em uma viagem de 4 a 7 dias.");
    expect(r.text).toContain("Falar comigo no WhatsApp: https://wa.me/51984000001");
    expect(r.text).toContain("Andean Treks SAC · RUC 20123456789");
    expect(r.text).toContain("no Instagram em 15 de dezembro de 2026");
    expect(r.text).toContain("Cancelar inscrição: https://crm.example.com/u/tok");
    // HTML escapado, con botón y enlace de baja.
    expect(r.html).toContain("Andean &lt;Treks&gt;");
    expect(r.html).not.toContain("<Treks>");
    expect(r.html).toContain('href="https://wa.me/51984000001"');
    expect(r.html).toContain('href="https://crm.example.com/u/tok"');
    expect(r.html).toContain('lang="pt"');
  });

  it("sin nombre, sin datos de empresa y sin número: queda bien escrito", () => {
    const r = renderEmail({
      texts: DEFAULT_EMAIL_TEMPLATES.lead_bienvenida.es,
      lang: "es",
      vars: { ...vars, firstName: null, company: null, platform: null, formDate: null },
      waUrl: null,
      unsubscribeUrl: "https://crm.example.com/u/tok",
    });
    expect(r.subject).toBe("¿Planeamos tu viaje a Perú? 🏔️");
    expect(r.text.startsWith("¡Hola!")).toBe(true);
    expect(r.text).not.toContain("{{");
    expect(r.text).not.toContain("Escríbeme por WhatsApp:");
    expect(r.text).toContain("en Facebook o Instagram.");
    expect(r.html).not.toContain("wa.me");
    // La línea de empresa desaparece en vez de quedar vacía.
    expect(r.text).toContain("Andean <Treks> · Cusco, Perú\n\n—");
  });

  it("inglés y variables en cualquiera de los tres idiomas", () => {
    const r = renderEmail({
      texts: DEFAULT_EMAIL_TEMPLATES.lead_bienvenida.en,
      lang: "en",
      vars: { ...vars, trip: "a 4 to 7 day trip", platform: "facebook" },
      waUrl: "https://wa.me/1",
      unsubscribeUrl: "u",
    });
    expect(r.text).toContain("I see you're planning a 4 to 7 day trip.");
    expect(r.text).toContain("form on Facebook on December 15, 2026.");
    expect(fillVariables("{{nome}}/{{nombre}}/{{name}} {{agência}} {{viagem}} {{desconocida}}", vars)).toBe(
      "Ana/Ana/Ana Andean <Treks> uma viagem de 4 a 7 dias {{desconocida}}"
    );
  });
});

describe("token de baja", () => {
  it("ida y vuelta; manipulado o mal formado no vale", () => {
    const token = createUnsubscribeToken({ organizationId: "org_1", contactId: "ct_1", lang: "pt" }, SECRET);
    expect(verifyUnsubscribeToken(token, SECRET)).toEqual({ organizationId: "org_1", contactId: "ct_1", lang: "pt" });
    expect(verifyUnsubscribeToken(token, "otro-secreto-de-32-caracteres!!!!!")).toBeNull();
    const [payload, mac] = token.split(".");
    const forged = `${Buffer.from("org_2.ct_1.pt").toString("base64url")}.${mac}`;
    expect(verifyUnsubscribeToken(forged, SECRET)).toBeNull();
    expect(verifyUnsubscribeToken(`${payload}`, SECRET)).toBeNull();
    expect(verifyUnsubscribeToken("a.b.c", SECRET)).toBeNull();
    expect(verifyUnsubscribeToken("", SECRET)).toBeNull();
  });

  it("cabeceras de baja de un clic (RFC 8058) y URL de la página", () => {
    const h = unsubscribeHeaders("tok", "https://crm.example.com/");
    expect(h["List-Unsubscribe"]).toBe("<https://crm.example.com/api/email/unsubscribe?token=tok>");
    expect(h["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    expect(unsubscribePageUrl("tok", "https://crm.example.com")).toBe("https://crm.example.com/u/tok");
  });
});
