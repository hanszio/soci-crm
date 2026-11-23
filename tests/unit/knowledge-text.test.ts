import { describe, expect, it } from "vitest";
import { Bm25Index } from "@/server/knowledge/bm25";
import { chunkText, CHUNK_MAX_CHARS } from "@/server/knowledge/chunk";
import { contentWordCount, normalize, queryTerms, stem, tokenize } from "@/server/knowledge/text";

describe("019 — texto en español para la búsqueda", () => {
  it("normaliza sin tildes y conserva la ñ", () => {
    expect(normalize("Declaración ANUAL del año")).toBe("declaracion anual del año");
  });

  it("singular, plural y sin tilde caen en la misma raíz", () => {
    for (const family of [
      ["declaraciones", "declaración", "declaracion", "declarar"],
      ["planilla", "planillas"],
      ["sede", "sedes"],
      ["cobran", "cobra", "cobro"],
      ["multa", "multas"],
      ["empresa", "empresas"],
      ["trabajadores", "trabajador"],
    ]) {
      const roots = new Set(family.map((w) => stem(normalize(w))));
      expect(roots.size, family.join(", ")).toBe(1);
    }
  });

  it("no toca palabras cortas ni con números", () => {
    expect(stem("ruc")).toBe("ruc");
    expect(stem("igv")).toBe("igv");
    expect(stem("2015")).toBe("2015");
  });

  it("descarta el relleno de chat", () => {
    expect(tokenize("hola buenas tardes, quisiera saber por favor")).toEqual([]);
    expect(contentWordCount("ok gracias")).toBe(0);
    expect(contentWordCount("¿hacen planillas?")).toBe(1);
  });

  it("amplía la consulta por familias con menos peso que lo escrito", () => {
    const terms = queryTerms("cuanto cobran por la contabilidad?");
    const weight = (word: string) => terms.find((t) => t.term === stem(normalize(word)))?.weight;
    expect(weight("cobran")).toBe(1);
    expect(weight("contabilidad")).toBe(1);
    expect(weight("honorarios")).toBeLessThan(1);
    expect(weight("honorarios")).toBeGreaterThan(0);
    // "cuanto" delata la familia pero no cuenta como palabra buscada.
    expect(weight("cuanto")).toBeLessThan(1);
  });

  it("una consulta sin familia no se amplía", () => {
    expect(queryTerms("planillas").map((t) => t.term)).toEqual([stem("planillas")]);
  });
});

describe("019 — BM25", () => {
  const docs = [
    { id: "sedes", tokens: tokenize("Sedes: Urubamba, Av. 9 de Noviembre frente a SUNAT. Calca, calle La Mar.") },
    { id: "honorarios", tokens: tokenize("Honorarios: dependen del volumen de operaciones, del régimen tributario y de los trabajadores en planilla.") },
    { id: "planillas", tokens: tokenize("Planillas y gestión laboral: altas, bajas, boletas de pago y beneficios sociales. Planilla mensual PLAME.") },
    { id: "horario", tokens: tokenize("Horario de atención: lunes a viernes de 8:00 a 18:30 y sábados de 9:00 a 13:00.") },
  ];
  const index = new Bm25Index(docs);
  const top = (q: string) => index.search(queryTerms(q), 3)[0]?.id;

  it("encuentra por palabra escrita, con o sin tilde", () => {
    expect(top("hacen planillas?")).toBe("planillas");
    expect(top("que horario tienen")).toBe("horario");
  });

  it("encuentra por familia aunque el documento use otra palabra", () => {
    expect(top("cuanto cobran")).toBe("honorarios");
    expect(top("donde quedan")).toBe("sedes");
  });

  it("sin coincidencias devuelve vacío", () => {
    expect(index.search(queryTerms("venden pizzas hawaianas"), 3)).toEqual([]);
    expect(new Bm25Index([]).search(queryTerms("planillas"), 3)).toEqual([]);
  });
});

describe("019 — fragmentos", () => {
  it("junta secciones cortas y conserva los títulos dentro del texto", () => {
    const chunks = chunkText(
      ["## Urubamba", "Av. 9 de Noviembre s/n.", "982 590 120", "## Calca", "Calle La Mar.", "936 001 137"].join("\n")
    );
    expect(chunks).toHaveLength(1);
    expect(chunks[0]!.heading).toBe("Urubamba");
    expect(chunks[0]!.text).toContain("Urubamba:\nAv. 9 de Noviembre s/n.");
    expect(chunks[0]!.text).toContain("Calca:\nCalle La Mar.");
  });

  it("abre un fragmento nuevo cuando la sección siguiente no cabe", () => {
    const section = (name: string) => `## ${name}\n${"Texto de relleno de la sección. ".repeat(20)}`;
    const chunks = chunkText([section("Uno"), section("Dos"), section("Tres")].join("\n"));
    expect(chunks.map((c) => c.heading)).toEqual(["Uno", "Dos", "Tres"]);
  });

  it("reparte una sección larga sin pasar del máximo y repite su título", () => {
    const lines = Array.from({ length: 40 }, (_, i) => `Línea ${i} con algo de contenido para llenar espacio.`);
    const chunks = chunkText(`## Reglamento\n${lines.join("\n")}`);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) {
      expect(c.text.length).toBeLessThanOrEqual(CHUNK_MAX_CHARS);
      expect(c.text.startsWith("Reglamento:")).toBe(true);
    }
  });

  it("corta en frases un párrafo que solo ya pasa del máximo", () => {
    const paragraph = "Esta es una frase bastante normal del documento. ".repeat(60);
    const chunks = chunkText(paragraph);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) expect(c.text.length).toBeLessThanOrEqual(CHUNK_MAX_CHARS);
  });

  it("texto vacío o solo títulos no produce fragmentos vacíos", () => {
    expect(chunkText("")).toEqual([]);
    expect(chunkText("\n\n  \n")).toEqual([]);
    expect(chunkText("## Solo título\n## Otro")).toEqual([]);
  });
});

describe("019 — siglas y verbos en nosotros", () => {
  it("una sigla con puntos se indexa como se escribe en un chat", () => {
    expect(tokenize("Te explicamos las opciones, como E.I.R.L. o S.A.C., en una conversación.")).toEqual(
      expect.arrayContaining(["eirl", "sac"])
    );
    expect(queryTerms("que es mejor eirl o sac?").map((t) => t.term)).toEqual(expect.arrayContaining(["eirl", "sac"]));
  });

  it("\"necesitamos\" y \"ofrecemos\" encuentran a \"necesito\" y \"ofrecen\"", () => {
    expect(tokenize("qué documentos necesitamos")).toContain(tokenize("necesitan")[0]);
    expect(tokenize("ofrecemos planillas")).toContain(tokenize("ofrecen")[0]);
  });

  it("un sustantivo que termina igual conserva su raíz de siempre", () => {
    expect(tokenize("préstamos")).toContain(tokenize("préstamo")[0]);
    expect(tokenize("reclamos")).toEqual(tokenize("reclamo"));
  });

  it("\"trabajan\" ya no trae la familia de servicios", () => {
    expect(queryTerms("tengo 5 trabajadores").map((t) => t.term)).not.toContain(tokenize("servicios")[0]);
  });
});
