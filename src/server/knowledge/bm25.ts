import type { QueryTerm } from "@/server/knowledge/text";

/**
 * 019 — BM25 en memoria. Un negocio tiene cientos de fragmentos, no millones:
 * el índice entero de una organización cabe en unos pocos KB y se arma en
 * milisegundos. A cambio no depende de ninguna extensión de Postgres.
 */
const K1 = 1.4;
const B = 0.75;

export type Bm25Doc = { id: string; tokens: string[] };
export type Bm25Hit = { id: string; score: number };

export class Bm25Index {
  private readonly postings = new Map<string, Map<number, number>>();
  private readonly lengths: number[] = [];
  private readonly ids: string[] = [];
  private readonly avgLength: number;

  constructor(docs: Bm25Doc[]) {
    let total = 0;
    docs.forEach((doc, i) => {
      this.ids.push(doc.id);
      this.lengths.push(doc.tokens.length);
      total += doc.tokens.length;
      for (const token of doc.tokens) {
        let posting = this.postings.get(token);
        if (!posting) this.postings.set(token, (posting = new Map()));
        posting.set(i, (posting.get(i) ?? 0) + 1);
      }
    });
    this.avgLength = docs.length ? total / docs.length : 0;
  }

  get size(): number {
    return this.ids.length;
  }

  search(terms: QueryTerm[], limit: number): Bm25Hit[] {
    const n = this.ids.length;
    if (n === 0 || terms.length === 0) return [];
    const scores = new Map<number, number>();
    for (const { term, weight } of terms) {
      const posting = this.postings.get(term);
      if (!posting) continue;
      const idf = Math.log(1 + (n - posting.size + 0.5) / (posting.size + 0.5));
      for (const [doc, tf] of posting) {
        const norm = 1 - B + B * ((this.lengths[doc] ?? 0) / (this.avgLength || 1));
        const gain = (idf * (tf * (K1 + 1))) / (tf + K1 * norm);
        scores.set(doc, (scores.get(doc) ?? 0) + weight * gain);
      }
    }
    return [...scores]
      .sort((a, b) => b[1] - a[1])
      .slice(0, limit)
      .map(([doc, score]) => ({ id: this.ids[doc]!, score }));
  }
}
