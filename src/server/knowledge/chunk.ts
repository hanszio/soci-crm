/**
 * 019 — Partir un documento en fragmentos. El texto llega con sus títulos
 * marcados como líneas `## Título` (así lo deja `html.ts`; en un texto pegado
 * el dueño puede escribirlos igual). PURO.
 *
 * Un fragmento es lo que el agente cita: tiene que entenderse solo. Por eso se
 * arma por secciones completas y nunca se corta un párrafo por la mitad salvo
 * que él solo ya pase del máximo.
 */
export const CHUNK_TARGET_CHARS = 800;
export const CHUNK_MAX_CHARS = 1300;

export type Chunk = { heading: string | null; text: string };

type Block = { heading: string | null; lines: string[] };

function splitBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  let current: Block = { heading: null, lines: [] };
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/\s+/g, " ").trim();
    if (!line) continue;
    const heading = line.match(/^#{1,6}\s*(.*)$/);
    if (heading) {
      if (current.heading !== null || current.lines.length) blocks.push(current);
      current = { heading: heading[1]!.trim() || null, lines: [] };
    } else {
      current.lines.push(line);
    }
  }
  if (current.heading !== null || current.lines.length) blocks.push(current);
  return blocks;
}

/** Una línea más larga que el máximo se corta en frases. */
function splitLongLine(line: string): string[] {
  if (line.length <= CHUNK_MAX_CHARS) return [line];
  const out: string[] = [];
  let buffer = "";
  for (const sentence of line.split(/(?<=[.!?…])\s+/)) {
    if (buffer && buffer.length + sentence.length + 1 > CHUNK_TARGET_CHARS) {
      out.push(buffer);
      buffer = "";
    }
    if (sentence.length > CHUNK_MAX_CHARS) {
      if (buffer) {
        out.push(buffer);
        buffer = "";
      }
      for (let i = 0; i < sentence.length; i += CHUNK_MAX_CHARS) out.push(sentence.slice(i, i + CHUNK_MAX_CHARS));
      continue;
    }
    buffer = buffer ? `${buffer} ${sentence}` : sentence;
  }
  if (buffer) out.push(buffer);
  return out;
}

const render = (block: Block): string =>
  [block.heading ? `${block.heading}:` : null, ...block.lines].filter(Boolean).join("\n");

export function chunkText(text: string): Chunk[] {
  const chunks: Chunk[] = [];
  let heading: string | null = null;
  let parts: string[] = [];
  let size = 0;
  // Un fragmento hecho solo de títulos no responde nada: no se guarda.
  let hasBody = false;
  const flush = () => {
    const body = parts.join("\n").trim();
    if (body && hasBody) chunks.push({ heading, text: body });
    parts = [];
    size = 0;
    heading = null;
    hasBody = false;
  };

  for (const block of splitBlocks(text)) {
    // Un título sin cuerpo se conserva para encabezar lo que venga
    // ("Sedes" → "Urubamba: …").
    const rendered = render(block);
    if (rendered.length > CHUNK_MAX_CHARS) {
      flush();
      // Sección larga: se reparte en varios fragmentos, todos con su título.
      let buffer: string[] = [];
      let length = 0;
      const emit = () => {
        if (buffer.length) chunks.push({ heading: block.heading, text: [block.heading ? `${block.heading}:` : null, ...buffer].filter(Boolean).join("\n") });
        buffer = [];
        length = 0;
      };
      for (const line of block.lines.flatMap(splitLongLine)) {
        if (length && length + line.length + 1 > CHUNK_TARGET_CHARS) emit();
        buffer.push(line);
        length += line.length + 1;
      }
      emit();
      continue;
    }
    if (size && size + rendered.length + 1 > CHUNK_TARGET_CHARS) flush();
    if (!parts.length) heading = block.heading;
    parts.push(rendered);
    size += rendered.length + 1;
    if (block.lines.length) hasBody = true;
  }
  flush();
  return chunks;
}
