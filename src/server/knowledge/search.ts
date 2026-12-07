import { jevEnabled } from "@/server/jev/flag";
import { gradePassages, MAX_GRADED, selectEvidence, verdictOf, type Grade, type Verdict } from "@/server/knowledge/grade";
import { retrieve } from "@/server/knowledge/retrieve";

export type SearchResult = {
  /** ¿Jev juzgó los fragmentos? (bandera encendida y respondió). */
  judged: boolean;
  passages: {
    id: string;
    title: string;
    url: string | null;
    heading: string | null;
    text: string;
    verdict: Verdict;
    grade: Grade | null;
    /** ¿Llegaría al LLM con Jev en modo `on`? */
    used: boolean;
  }[];
};

/**
 * Búsqueda con el mismo camino que el turno del agente: candidatos por
 * parecido y, si hay Jev, el juicio de cada uno. La usan el panel ("probar
 * búsqueda") y el cerebro externo (`/api/bot/knowledge/search`).
 */
export async function searchKnowledge(
  organizationId: string,
  query: string,
  /** 023: lo de esta marca más lo compartido; sin ella, la de por defecto. */
  brandId?: string
): Promise<SearchResult> {
  const candidates = await retrieve(organizationId, query, { brandId, limit: MAX_GRADED });
  if (candidates.length === 0) return { judged: false, passages: [] };
  const graded = jevEnabled()
    ? await gradePassages({ organizationId, query, history: [], passages: candidates }).catch(() => [])
    : [];
  const judged = graded.some((g) => g.grade !== null);
  const rows = graded.length ? graded : candidates.map((passage) => ({ passage, grade: null }));
  const used = new Set(selectEvidence(rows).map((p) => p.id));
  return {
    judged,
    passages: rows.map(({ passage, grade }) => ({
      id: passage.id,
      title: passage.title,
      url: passage.url,
      heading: passage.heading,
      text: passage.text,
      verdict: verdictOf(grade),
      grade,
      used: used.has(passage.id),
    })),
  };
}
