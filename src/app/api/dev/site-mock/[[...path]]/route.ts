import { mockGuard } from "@/lib/dev-guard";

export const dynamic = "force-dynamic";

/**
 * 019 — Sitio web de mentira para el self-test del conocimiento documental.
 * Tras `mockGuard()`: 404 incondicional en producción.
 *
 * Tiene lo que el rastreador debe saber manejar: una portada con enlaces, una
 * página con preguntas frecuentes en JSON-LD, la misma portada en otro idioma
 * (no se indexa), una página que falla (no tumba el resto) y un enlace a otro
 * dominio (no se sigue).
 */
type Ctx = { params: Promise<{ path?: string[] }> };

const BASE = "/api/dev/site-mock";

const page = (title: string, body: string, head = "", lang = "es") =>
  `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><title>${title} – Tienda Mock</title>${head}</head>` +
  `<body><header><nav><a href="${BASE}">Inicio</a> <a href="${BASE}/envios">Envíos</a> <a href="${BASE}/preguntas">Preguntas</a></nav></header>` +
  `<main>${body}</main><footer>Tienda Mock 2026 <a href="https://example.com/fuera">Otro sitio</a></footer></body></html>`;

const FAQ_LD = JSON.stringify({
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: [
    {
      "@type": "Question",
      name: "¿Aceptan pagos con tarjeta?",
      acceptedAnswer: { "@type": "Answer", text: "Sí, aceptamos Visa y Mastercard en tienda y por enlace de pago." },
    },
  ],
});

const PAGES: Record<string, () => string> = {
  "": () =>
    page(
      "Inicio",
      `<h1>Tienda Mock</h1><p>Vendemos herramientas para taller desde 2010.</p>
       <h2>Sucursales</h2><p>La sucursal central queda en Jirón Mock 742, segundo piso, frente al mercado.</p>
       <p><a href="${BASE}/envios">Envíos</a> <a href="${BASE}/preguntas">Preguntas</a> <a href="${BASE}/roto">Roto</a>
       <a href="${BASE}/en">English</a> <a href="${BASE}/envios?orden=1">Con parámetros</a></p>`,
      `<link rel="alternate" hreflang="en" href="${BASE}/en">`
    ),
  envios: () =>
    page(
      "Envíos",
      `<h1>Envíos</h1><p>Los despachos a provincia demoran 4 días hábiles con la agencia Mockexpress.</p>
       <script>window.secreto = "esto no se indexa";</script>`
    ),
  preguntas: () =>
    page(
      "Preguntas frecuentes",
      `<h1>Preguntas frecuentes</h1><h3>¿Aceptan pagos con tarjeta?</h3><p>Sí, aceptamos Visa y Mastercard en tienda y por enlace de pago.</p>`,
      `<script type="application/ld+json">${FAQ_LD}</script>`
    ),
  en: () => page("Home", `<h1>Mock Store</h1><p>We sell workshop tools since 2010.</p>`, "", "en"),
};

export async function GET(_req: Request, ctx: Ctx) {
  const denied = mockGuard();
  if (denied) return denied;
  const { path } = await ctx.params;
  const route = (path ?? []).join("/");
  if (route === "roto") return new Response("fallo de mentira", { status: 500 });
  const render = PAGES[route];
  if (!render) return new Response("no existe", { status: 404 });
  return new Response(render(), { headers: { "content-type": "text/html; charset=utf-8" } });
}
