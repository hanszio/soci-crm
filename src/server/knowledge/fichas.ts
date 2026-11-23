import { Bm25Index } from "@/server/knowledge/bm25";
import { queryTerms, tokenize } from "@/server/knowledge/text";

/**
 * 019 — Jev recibe como mucho `limit` fichas (más distraen, y Choice tiene un
 * tope de opciones). Con menos que eso van todas, en su orden. Con más, van
 * primero las que más se parecen al mensaje y se completa con el resto en
 * orden: antes iban las primeras cargadas, y una ficha nueva nunca competía.
 * PURA.
 */
export function rankFichas<T extends { id: string; question: string; answer?: string }>(
  fichas: T[],
  message: string,
  limit: number
): T[] {
  if (fichas.length <= limit) return fichas;
  if (!message.trim()) return fichas.slice(0, limit);
  const index = new Bm25Index(
    fichas.map((f) => {
      const question = tokenize(f.question);
      // La pregunta pesa doble: es lo que Jev va a comparar con el mensaje.
      return { id: f.id, tokens: [...question, ...question, ...tokenize(f.answer ?? "")] };
    })
  );
  const byId = new Map(fichas.map((f) => [f.id, f]));
  const ranked = index.search(queryTerms(message), limit).map((h) => byId.get(h.id)!);
  const taken = new Set(ranked.map((f) => f.id));
  for (const ficha of fichas) {
    if (ranked.length >= limit) break;
    if (!taken.has(ficha.id)) ranked.push(ficha);
  }
  return ranked;
}
