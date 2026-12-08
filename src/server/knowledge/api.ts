import { apiError } from "@/lib/api";
import { KnowledgeError, type KnowledgeSource } from "@/server/knowledge/sources";

/** Lo que baja a la UI: sin el texto crudo (puede pesar cientos de KB). */
export function publicSource(s: KnowledgeSource) {
  return {
    id: s.id,
    kind: s.kind,
    audience: s.audience,
    title: s.title,
    url: s.url,
    siteUrl: s.siteUrl,
    status: s.status,
    error: s.error,
    chars: s.chars,
    chunkCount: s.chunkCount,
    indexedAt: s.indexedAt,
    createdAt: s.createdAt,
  };
}

const STATUS_BY_CODE = { limit: 409, invalid: 422, not_found: 404, busy: 409 } as const;

export function knowledgeErrorResponse(err: unknown): Response | null {
  if (!(err instanceof KnowledgeError)) return null;
  return apiError(STATUS_BY_CODE[err.code], err.code, err.message);
}
