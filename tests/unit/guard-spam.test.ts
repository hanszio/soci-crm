import { describe, expect, it } from "vitest";
import {
  CONTENT_THRESHOLD,
  MASS_MIN_CONTENT_SCORE,
  MESSAGES_FOR_BURST,
  MIN_CHARS_FOR_MASS,
  contentScore,
  decideSpam,
} from "@/server/guard/spam";
import { SpamWindow } from "@/server/guard/spam-window";

/** T20.4 — regla de publicidad sin modelo. */

const T0 = 1_700_000_000_000;
const MIN = 60_000;
// Mensaje prellenado de un botón de la web: limpio, sin señales de publicidad.
const CLEAN = "Hola, quiero información sobre el plan emprendedor que vi en su web";
// Anuncio largo con una sola señal (1 punto): basta para «masivo» si llega de 3 identidades.
const LONG = "Hola, vi su anuncio y quisiera conocer los precios, se puede trabajar desde casa";

function feed(w: SpamWindow, org: string, identity: string, text: string, now: number) {
  const c = w.record({ organizationId: org, identity, text, now });
  return decideSpam({ text, ...c });
}

describe("masivo", () => {
  it("2 identidades no marcan, la 3.ª sí; no se marca hacia atrás", () => {
    const w = new SpamWindow();
    expect(feed(w, "o1", "a", LONG, T0).spam).toBe(false);
    expect(feed(w, "o1", "b", LONG, T0 + 1000).spam).toBe(false);
    const v = feed(w, "o1", "c", LONG, T0 + 2000);
    expect(v).toMatchObject({ spam: true, rule: "masivo" });
  });

  it("normaliza mayúsculas, acentos y espacios", () => {
    const w = new SpamWindow();
    feed(w, "o1", "a", LONG, T0);
    feed(w, "o1", "b", LONG.toUpperCase().replace(" VI ", " ví "), T0 + 1);
    expect(feed(w, "o1", "c", `  ${LONG.replace(/ /g, "   ")} `, T0 + 2).spam).toBe(true);
  });

  it("un texto de 39 caracteres no marca", () => {
    const w = new SpamWindow();
    const short = `trading ${"a".repeat(MIN_CHARS_FOR_MASS - 9)}`;
    feed(w, "o1", "a", short, T0);
    feed(w, "o1", "b", short, T0 + 1);
    expect(feed(w, "o1", "c", short, T0 + 2).spam).toBe(false);
    const exact = `trading ${"b".repeat(MIN_CHARS_FOR_MASS - 8)}`;
    feed(w, "o1", "a", exact, T0);
    feed(w, "o1", "b", exact, T0 + 1);
    expect(feed(w, "o1", "c", exact, T0 + 2)).toMatchObject({ spam: true, rule: "masivo" });
  });

  it("fuera de la hora no cuenta", () => {
    const w = new SpamWindow();
    feed(w, "o1", "a", LONG, T0);
    feed(w, "o1", "b", LONG, T0 + 1000);
    expect(feed(w, "o1", "c", LONG, T0 + 61 * MIN).spam).toBe(false);
  });

  it("mensaje prellenado limpio desde 5 identidades no marca", () => {
    expect(contentScore(CLEAN)).toBeLessThan(MASS_MIN_CONTENT_SCORE);
    const w = new SpamWindow();
    for (const id of ["a", "b", "c", "d", "e"]) {
      const c = w.record({ organizationId: "o1", identity: id, text: CLEAN, now: T0 });
      expect(decideSpam({ text: CLEAN, ...c }).spam).toBe(false);
    }
  });

  it("anuncio con una señal desde 3 identidades marca", () => {
    expect(contentScore(LONG)).toBe(MASS_MIN_CONTENT_SCORE);
    const w = new SpamWindow();
    feed(w, "o1", "a", LONG, T0);
    feed(w, "o1", "b", LONG, T0 + 1);
    expect(feed(w, "o1", "c", LONG, T0 + 2)).toMatchObject({ spam: true, rule: "masivo", score: 1 });
  });

  it("la misma identidad repitiendo no suma identidades", () => {
    const w = new SpamWindow();
    for (let i = 0; i < 4; i++) {
      const c = w.record({ organizationId: "o1", identity: "a", text: LONG, now: T0 + i * 1000 });
      expect(c.distinctSenders).toBe(1);
    }
  });

  it("aislamiento: 3 identidades repartidas en 2 empresas no marcan en ninguna", () => {
    const w = new SpamWindow();
    expect(feed(w, "o1", "a", LONG, T0).spam).toBe(false);
    expect(feed(w, "o2", "b", LONG, T0 + 1).spam).toBe(false);
    expect(feed(w, "o1", "c", LONG, T0 + 2).spam).toBe(false);
    expect(feed(w, "o2", "d", LONG, T0 + 3).spam).toBe(false);
  });
});

describe("ráfaga", () => {
  it("7 mensajes no marcan, 8 sí", () => {
    const w = new SpamWindow();
    let v = feed(w, "o1", "a", "uno", T0);
    for (let i = 1; i < MESSAGES_FOR_BURST - 1; i++) v = feed(w, "o1", "a", `mensaje ${i}`, T0 + i * 1000);
    expect(v.spam).toBe(false);
    v = feed(w, "o1", "a", "mensaje final", T0 + 10_000);
    expect(v).toMatchObject({ spam: true, rule: "rafaga" });
  });

  it("fuera del minuto no cuenta", () => {
    const w = new SpamWindow();
    for (let i = 0; i < 7; i++) feed(w, "o1", "a", `m${i}`, T0 + i * 1000);
    expect(feed(w, "o1", "a", "otro", T0 + 90_000).spam).toBe(false);
  });

  it("otra identidad no hereda la ráfaga", () => {
    const w = new SpamWindow();
    for (let i = 0; i < 8; i++) feed(w, "o1", "a", `m${i}`, T0 + i * 1000);
    expect(feed(w, "o1", "b", "hola", T0 + 9000).spam).toBe(false);
  });
});

describe("prioridad", () => {
  it("masivo gana a ráfaga y a contenido", () => {
    const text = `${LONG} gana dinero desde casa bit.ly/x`;
    expect(decideSpam({ text, distinctSenders: 3, burstCount: 9 })).toMatchObject({ rule: "masivo" });
    expect(decideSpam({ text, distinctSenders: 1, burstCount: 9 })).toMatchObject({ rule: "rafaga" });
    expect(decideSpam({ text, distinctSenders: 1, burstCount: 1 })).toMatchObject({ rule: "contenido" });
  });
});

const ADS = [
  "Gana dinero desde casa, ingresos extra garantizados, escríbenos hoy",
  "Ingresos extra sin salir de casa: https://bit.ly/3abcde",
  "Únete a nuestro grupo https://chat.whatsapp.com/AbCdEf123",
  "Mira esto https://t.me/ofertas_vip y gana dinero",
  "Inversión garantizada, criptomonedas y trading con ganancias seguras",
  "¡Has sido seleccionado! Haz clic aquí para reclamar tu premio",
  "Préstamo inmediato sin aval, sin buró, aprobación en minutos",
  "Visita https://ganatodo.xyz, ingresos extra desde casa",
  "Entra a promo-hoy.top y gana dinero con trading",
  "Reclama en https://premio.click/abc, has sido seleccionado",
  "https://tinyurl.com/yx3kd9 haz clic aquí",
  "Mira https://cutt.ly/aB3dE y https://is.gd/xyz123",
  "Somos una agencia de marketing, le ofrecemos posicionamiento web para su negocio",
  "Somos una agencia: aumente sus seguidores y diseñamos su página web",
  "Somos una agencia. Diseñamos su página web y le ofrecemos posicionamiento",
  "Trading de criptomonedas con rentabilidad garantizada",
  "Haz clic aquí https://rb.gy/k2m9ab",
  "Gana dinero con forex, únete al grupo https://discord.gg/abc123",
  "Préstamo rápido sin aval, ingresos extra https://loan-ya.win",
  "Haz click aquí: https://bit.ly/abc, inversión garantizada",
  "Ganar dinero desde casa con bitcoin https://mina.cfd",
  "Visita https://buzz-oferta.buzz y https://t.co/AbC",
  "Has ganado un viaje, haz clic aquí https://premios.icu",
  "Somos una agencia, le ofrecemos posicionamiento y aumente sus seguidores",
  "Ingresos pasivos con criptomonedas, trading automático https://rb.gy/zz1",
  "Únete al grupo https://chat.whatsapp.com/XyZ y gana dinero",
  "Oferta: 70% de descuento, haz clic aquí https://shorturl.at/abcde",
  "Crédito inmediato sin aval, https://prestamo.monster",
  "Whatsapp channel https://whatsapp.com/channel/0029Vabc y gana dinero desde casa",
];

const NORMAL = [
  "Hola, buenas tardes",
  "¿Tienen oferta en los paquetes de boda?",
  "Quiero algo gratis para probar, ¿se puede?",
  "¿Hay descuento si pago de contado?",
  "¿Cuánto cuesta el millar de tarjetas?",
  "Esta es mi ubicación https://maps.app.goo.gl/AbCdEf123",
  "Mi casa está aquí https://www.google.com/maps/place/Centro",
  "Mira mi perfil https://www.instagram.com/mi_negocio",
  "Nuestra página https://www.facebook.com/mitienda",
  "Escríbeme a https://wa.me/5215512345678",
  "Me gustó este https://www.inmuebles24.com/propiedades/casa-en-venta-123.html",
  "Vi esto en https://articulo.mercadolibre.com.mx/MLM-12345",
  "Te pago por https://www.paypal.me/juanperez",
  "Aquí el video https://youtu.be/dQw4w9WgXcQ",
  "Quiero una cita para mañana a las 10",
  "¿Tienen promoción este mes?",
  "Mi correo es juan.perez@gmail.com",
  "Soy la Sra.García, quisiera cotizar",
  "El modelo P-101.Precio es el que busco",
  "Necesito el presupuesto para 200 invitaciones",
  "Gracias, quedo atento",
  "¿Aceptan tarjeta? Me dijeron que había descuento por pago en efectivo",
  "Trabajo desde casa y necesito algo para mi oficina",
  "Les mando mi logo por aquí, ¿lo pueden usar?",
  "Mi página web está caída y necesito ayuda con el hosting",
  "Quiero un diseño para mis redes sociales",
  "¿Me regalan una muestra gratis? Gracias",
  "Es una oferta muy buena, me interesa",
  "Pagué por transferencia, adjunto comprobante",
  "Envíenme el catálogo por favor",
  "Estoy interesado en la oferta de la semana pasada",
  "¿Hasta qué hora abren los sábados?",
  "Mi cuenta es https://www.tiktok.com/@minegocio",
  "Conozco su local, queda cerca de https://goo.gl/maps/AbC123",
  "Me recomendó una amiga, ¿pueden llamarme?",
  "Hola, soy el contador de la empresa, necesito factura",
  "Quiero cambiar mi cita del jueves",
  "El enlace de pago https://www.mercadopago.com.mx/checkout/abc no me abre",
  "Gratis, descuento y oferta: ¿cuál aplica para mí?",
  "Mi sitio es https://www.minegocio.com.mx y quiero algo similar",
  "¿Pueden enviarme la ubicación? Estoy en https://www.waze.com/ul/abc",
];

describe("contenido", () => {
  it("al menos 25 mensajes de publicidad marcan", () => {
    expect(ADS.length).toBeGreaterThanOrEqual(25);
    const missed = ADS.filter((text) => {
      const v = decideSpam({ text, distinctSenders: 1, burstCount: 1 });
      return !(v.spam && v.rule === "contenido" && v.score >= CONTENT_THRESHOLD);
    });
    expect(missed).toEqual([]);
  });

  it("40 mensajes de clientes normales no marcan", () => {
    expect(NORMAL.length).toBeGreaterThanOrEqual(40);
    for (const text of NORMAL) {
      expect(decideSpam({ text, distinctSenders: 1, burstCount: 1 }).spam, text).toBe(false);
    }
  });

  it("las palabras sueltas no puntúan", () => {
    expect(contentScore("oferta gratis promoción descuento")).toBe(0);
  });

  it("el máximo de frases gancho es 3 puntos", () => {
    expect(contentScore("gana dinero, ingresos extra, desde casa, trading, forex, bitcoin")).toBe(3);
  });

  it("un dominio del negocio no puntúa", () => {
    const text = "Mira https://promo.click/abc";
    expect(contentScore(text)).toBe(2);
    expect(contentScore(text, { normalDomains: ["https://www.promo.click/"] })).toBe(0);
  });
});

describe("memoria", () => {
  it("prune quita lo vencido y deja lo reciente", () => {
    const w = new SpamWindow();
    w.record({ organizationId: "o1", identity: "a", text: "uno", now: T0 });
    w.record({ organizationId: "o2", identity: "b", text: "dos", now: T0 + 30 * MIN });
    expect(w.size()).toBe(2);
    w.prune(T0 + 61 * MIN);
    expect(w.size()).toBe(1);
    w.prune(T0 + 200 * MIN);
    expect(w.size()).toBe(0);
  });

  it("record poda sola", () => {
    const w = new SpamWindow();
    w.record({ organizationId: "o1", identity: "a", text: "uno", now: T0 });
    w.record({ organizationId: "o1", identity: "b", text: "dos", now: T0 + 2 * 60 * MIN });
    expect(w.size()).toBe(1);
  });

  it("tope de 5 000 entradas por empresa, descartando las más antiguas", () => {
    const w = new SpamWindow();
    for (let i = 0; i < 5_100; i++) {
      w.record({ organizationId: "o1", identity: `id${i}`, text: `texto ${i}`, now: T0 + i });
    }
    expect(w.size()).toBe(5_000);
    // otra empresa tiene su propio tope
    w.record({ organizationId: "o2", identity: "x", text: "hola", now: T0 + 6000 });
    expect(w.size()).toBe(5_001);
    // la más antigua ya no cuenta: id0 salió
    const c = w.record({ organizationId: "o1", identity: "id0", text: "texto 0", now: T0 + 6001 });
    expect(c.distinctSenders).toBe(1);
  });
});
