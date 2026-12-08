import { createHash } from "node:crypto";
import { mockGuard } from "@/lib/dev-guard";

export const dynamic = "force-dynamic";

const DIMS = 1536;

/**
 * Vector determinista por texto para el self-test: bolsa de palabras con
 * "hashing trick" (cada palabra suma en una dimensión elegida por su hash) y
 * norma 1. No es un modelo, pero dos textos que comparten palabras quedan
 * cerca: la similitud coseno significa algo y la búsqueda vectorial se puede
 * probar de punta a punta.
 */
function vectorFor(text: string): number[] {
  const out = new Array<number>(DIMS).fill(0);
  const words = text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .split(/[^a-z0-9ñ]+/)
    .filter((w) => w.length >= 3);
  for (const word of words) {
    const digest = createHash("sha256").update(word).digest();
    const index = digest.readUInt32BE(0) % DIMS;
    out[index]! += digest[4]! % 2 === 0 ? 1 : -1;
  }
  const norm = Math.sqrt(out.reduce((sum, v) => sum + v * v, 0));
  // Texto sin palabras: un vector fijo no nulo (la API real nunca devuelve ceros).
  if (norm === 0) {
    out[0] = 1;
    return out;
  }
  return out.map((v) => v / norm);
}

export async function POST(req: Request) {
  const guard = mockGuard();
  if (guard) return guard;
  const body = (await req.json().catch(() => ({}))) as { input?: string | string[]; model?: string };
  const inputs = Array.isArray(body.input) ? body.input : body.input ? [body.input] : [];
  return Response.json({
    object: "list",
    model: body.model ?? "aimock-embed",
    data: inputs.map((text, index) => ({ object: "embedding", index, embedding: vectorFor(text) })),
    usage: { prompt_tokens: inputs.join(" ").length, total_tokens: inputs.join(" ").length },
  });
}
