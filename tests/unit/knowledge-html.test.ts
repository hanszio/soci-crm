import { describe, expect, it } from "vitest";
import { decodeEntities, parseHtml } from "@/server/knowledge/html";

const PAGE = `<!doctype html>
<html lang="es-ES">
<head>
  <title>Sedes &#8211; A &amp; Z Contabiz</title>
  <link rel="alternate" hreflang="es" href="https://ejemplo.pe/sedes/" />
  <link rel="alternate" hreflang="en" href="https://ejemplo.pe/en/locations/" />
  <link rel="alternate" hreflang="x-default" href="https://ejemplo.pe/sedes/" />
  <style>.x{color:red}</style>
  <script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"WebPage"},{"@type":"FAQPage","mainEntity":[
    {"@type":"Question","name":"¿Cuál es su horario?","acceptedAnswer":{"@type":"Answer","text":"<p>De lunes a viernes de 8:00 a 18:30.</p>"}},
    {"@type":"Question","name":"¿Cuál es su horario?","acceptedAnswer":{"@type":"Answer","text":"Repetida"}},
    {"@type":"Question","name":"Sin respuesta"}
  ]}]}</script>
  <script type="application/ld+json">{ esto no es json</script>
</head>
<body>
  <header><a href="/">Inicio</a> <a href="/servicios/">Servicios</a></header>
  <nav>Menú que no importa</nav>
  <main>
    <h1>Cuatro <span>sedes</span><br> en el Valle</h1>
    <p>Atenci&oacute;n presencial en Urubamba y Calca.</p>
    <!-- comentario <h2>oculto</h2> -->
    <h2>Urubamba</h2>
    <ul><li>Av. 9 de Noviembre s/n</li><li>982 590 120</li></ul>
    <p>Texto repetido</p><p>Texto repetido</p>
    <form><input name="q"><button>Enviar</button></form>
    <a href="contacto/#mapa">Cómo llegar</a>
    <a href="mailto:hola@ejemplo.pe">Correo</a>
    <a href="tel:+51982590120">Llamar</a>
    <a href="https://otro.com/x">Fuera</a>
    <script>alert("no")</script>
  </main>
  <footer>Pie de página</footer>
</body></html>`;

describe("019 — HTML a conocimiento", () => {
  const page = parseHtml(PAGE, "https://ejemplo.pe/sedes/");

  it("saca el título sin el nombre del sitio y el idioma", () => {
    expect(page.title).toBe("Sedes");
    expect(page.lang).toBe("es");
  });

  it("deja el texto del contenido con sus títulos y sin menú, pie, formularios ni scripts", () => {
    expect(page.text).toContain("## Cuatro sedes en el Valle");
    expect(page.text).toContain("Atención presencial en Urubamba y Calca.");
    expect(page.text).toContain("## Urubamba\nAv. 9 de Noviembre s/n\n982 590 120");
    for (const noise of ["Menú que no importa", "Pie de página", "alert", "Enviar", "oculto", "color:red"]) {
      expect(page.text).not.toContain(noise);
    }
  });

  it("no repite líneas seguidas idénticas", () => {
    expect(page.text.match(/Texto repetido/g)).toHaveLength(1);
  });

  it("resuelve los enlaces contra la página y descarta correo, teléfono y fragmentos", () => {
    expect(page.links).toContain("https://ejemplo.pe/");
    expect(page.links).toContain("https://ejemplo.pe/servicios/");
    expect(page.links).toContain("https://ejemplo.pe/sedes/contacto/");
    expect(page.links).toContain("https://otro.com/x");
    expect(page.links.some((l) => l.startsWith("mailto:") || l.startsWith("tel:") || l.includes("#"))).toBe(false);
  });

  it("lista solo las versiones en otro idioma", () => {
    expect(page.alternates).toEqual(["https://ejemplo.pe/en/locations/"]);
  });

  it("lee las preguntas frecuentes del JSON-LD, sin duplicados ni incompletas, y tolera JSON roto", () => {
    expect(page.faqs).toEqual([{ question: "¿Cuál es su horario?", answer: "De lunes a viernes de 8:00 a 18:30." }]);
  });

  it("una página sin <main> usa el body; una vacía no revienta", () => {
    const plain = parseHtml("<html><body><h2>Hola</h2><p>Mundo</p></body></html>", "http://x.test/");
    expect(plain.text).toBe("## Hola\nMundo");
    expect(plain.title).toBe("http://x.test/");
    expect(parseHtml("", "http://x.test/").text).toBe("");
  });

  it("decodifica entidades con nombre y numéricas", () => {
    expect(decodeEntities("A &amp; Z &#8211; &ntilde; &#x41; &desconocida;")).toBe("A & Z – ñ A &desconocida;");
  });
});
