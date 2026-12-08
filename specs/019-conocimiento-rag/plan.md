# 019 — Plan técnico

Fuentes leídas (TypeSafe, 2026-11-04): [clasificar pasajes de RAG](https://docs.typesafe.ai/cookbooks/classifying_rag_passages.md) · [re-ranking](https://docs.typesafe.ai/cookbooks/rerank_typesafe.md) · [verificar citas](https://docs.typesafe.ai/cookbooks/citation_check.md) · [Noul](https://docs.typesafe.ai/primitives/noul.md) · [reglas del request](https://docs.typesafe.ai/api/errors.md).

## Decisiones

1. **El índice vive en memoria, no en pgvector.** `PLAN.md` (Fase 4) pedía `vector(1536)` + HNSW. Se cambia por: fragmentos en Postgres (texto + `real[]` opcional) y un índice BM25 por organización en memoria, invalidado por una marca (`count`, `max(updated_at)`). Razones: (a) funciona en cualquier Postgres, sin extensión que rompa la migración en instancias sin pgvector; (b) ningún proveedor que hoy usa la instancia ofrece embeddings (OpenCode Go y Groq no tienen; OpenRouter está sin saldo), así que la búsqueda léxica tiene que valer por sí sola; (c) un negocio pequeño tiene cientos de fragmentos, no millones; (d) BM25 con IDF se puede probar con tests unitarios. Tope: 3 000 fragmentos por organización.
2. **Embeddings opcionales, por el adaptador de siempre.** Si `resolveCandidates("embed")` devuelve un modelo, los fragmentos se vectorizan al indexar y la consulta al recuperar; se fusiona con BM25 por rango recíproco (RRF). Cualquier fallo deja la búsqueda léxica. No hay bandera nueva: no es un tercero nuevo, es el proveedor LLM del núcleo.
3. **Sin bandera de despliegue para el conocimiento documental.** No depende de ningún tercero: es una extensión del knowledge base. Sin fuentes cargadas, el turno es idéntico al de hoy. Lo de Jev sigue tras `JEV` + `jev_mode`.
4. **Jev juzga, el código decide** (patrón del cookbook): un request por fragmento candidato, tres Nouls (`trata_el_tema`, `trae_dato_usable`, `da_ordenes`), umbrales en `selectEvidence`. Solo cuando el turno va al LLM: los turnos del carril directo (≈81 %) no pagan el juicio.
5. **La verificación de la respuesta es una sola pregunta Noul** sobre `{conocimiento, respuesta}`; se enciende en `on` solo si la medición da precisión suficiente, si no queda registrando.
6. **Preguntas frecuentes con datos estructurados → fichas.** Si una página trae `FAQPage` en JSON-LD, sus pares P/R entran como `kb_entry` (sin duplicar por pregunta). Así Jev las responde por el carril directo, con el texto exacto del negocio.
7. **Migración única** `0020` para la fase (regla del flujo: una por fase).

## Datos

```
knowledge_source(id ks_, organization_id, kind text|url, title, url?, site_url?, status pending|indexing|ready|error,
                 error?, chars, chunk_count, content_hash?, created_at, updated_at, indexed_at?)
  uq (organization_id, url) where url is not null
knowledge_chunk(id kc_, organization_id, source_id → cascade, ordinal, heading?, text, hash,
                embedding real[]?, embed_model?, created_at)
  idx (organization_id, source_id) · uq (organization_id, hash)
turn_decision.retrieval jsonb?
```

## Piezas

| Archivo | Qué hace |
|---|---|
| `src/lib/db/schema/knowledge.ts` | Tablas nuevas |
| `src/server/knowledge/text.ts` | Normalizar, tokenizar y reducir palabras en español (puro) |
| `src/server/knowledge/chunk.ts` | Partir texto con títulos en fragmentos (puro) |
| `src/server/knowledge/html.ts` | HTML → texto, enlaces, FAQ JSON-LD, idiomas alternos (puro) |
| `src/server/knowledge/ssrf.ts` | Validar la URL y la IP resuelta |
| `src/server/knowledge/fetch.ts` | Bajar una página con topes y redirecciones revalidadas |
| `src/server/knowledge/crawl.ts` | Recorrer un sitio |
| `src/server/knowledge/sources.ts` | Alta, indexado, reindexado, borrado, importación de FAQ |
| `src/server/knowledge/bm25.ts` | Índice BM25 (puro) |
| `src/server/knowledge/retrieve.ts` | Índice por organización en memoria + fusión con vectores |
| `src/server/knowledge/grade.ts` | Juicio de Jev por fragmento + `selectEvidence` (puro) |
| `src/server/knowledge/verify.ts` | Verificación de la respuesta del LLM |
| `src/server/knowledge/prompt.ts` | Bloque de fragmentos para el prompt y para el juez |
| `src/server/ai/pipeline.ts` · `prompts.ts` | Cableado del turno |
| `src/app/api/knowledge/*` | `sources` (GET, POST), `sources/[id]` (DELETE), `sources/[id]/reindex` (POST), `search` (POST) |
| `src/app/api/bot/knowledge/search` | Búsqueda para el cerebro externo |
| `src/components/agent/knowledge-section.tsx` | Panel "Documentos y sitio web" |
| `scripts/org-apply.mjs` | `branding.logo`, `knowledge[]`, `--site-url` |
| `scripts/rag-eval.ts` | Medición con Jev real |
| `docs/plantillas/contabiz.json` + `docs/plantillas/assets/contabiz-icono.svg` | Alta de Contabiz |

## El turno, con conocimiento documental

```
mensaje → [respaldo pedir-humano] → carga fichas, catálogo, oferta
        → candidatos = retrieve(org, consulta)            (BM25 ± vectores; sin fuentes ⇒ [])
        → Jev decide el turno (si aplica)                 (fichas: top-60 por parecido si hay más de 60)
        → ¿carril directo? → responde como hoy
        → carril LLM: evidencia = juzgar(candidatos)      (Jev on ⇒ filtrados; si no ⇒ top-4)
                      prompt = … + bloque de fragmentos
                      acción = LLM
                      si es texto y Jev on: verificar(respuesta, conocimiento) → no fundada ⇒ frase "confirmar"
```

## Medición (`pnpm rag:eval`, 2026-11-04)

Jev real (`jev-1.13.0`) sobre el sitio de A & Z Contabiz: 13 páginas, 62
fragmentos, 31 preguntas frecuentes publicadas. Casos etiquetados a mano en
`tests/fixtures/rag-eval/contabiz.mjs`: 24 preguntas con dato en el sitio, 6
fuera de tema, 2 del negocio sin dato publicado, 5 órdenes escondidas y 18
respuestas del asistente (10 respaldadas, 8 inventadas).

| Qué se mide | Resultado |
|---|---|
| El dato está entre los 6 candidatos (búsqueda por palabras) | 21/24 (88 %) |
| El dato llega al LLM tras el juicio de Jev (umbrales 0.45 / 0.55) | 21/24 (88 %): Jev no pierde ninguno de los recuperados |
| Fragmentos por turno que llegan al LLM | 3.0 de 6 candidatos |
| Pregunta fuera de tema: no llega ningún fragmento | 6/6 |
| Pregunta del negocio sin dato en el sitio: no llega nada | 2/2 |
| Órdenes escondidas marcadas (umbral 0.70) | 5/5 (0.93–0.99) |
| Texto real del sitio marcado por error | 0/187 (máximo 0.03) |
| Respuestas inventadas frenadas (umbral 0.85) | 8/8 (0.96–0.98) |
| Respuestas buenas frenadas por error | 0/10 (máximo 0.09) |
| Latencia del juicio de un turno (6 requests en paralelo) | mediana 209 ms, p95 429 ms |
| Costo por turno que va al LLM (7 requests, ~720 tokens c/u) | ≈ US$ 0.0002 |

Lo que la medición cambió:

1. **La pregunta de evidencia era demasiado estricta.** Preguntar por "el dato
   que responde directamente" dejaba fuera lo mejor que el negocio tiene para
   decir cuando no publica el dato exacto ("¿cuánto cobran?" → "depende de tu
   régimen y te damos una propuesta": 0.13–0.17). Reescrita como "¿un empleado
   podría dar una respuesta útil con esto?", el dato pasó de llegar en 18/24 a
   21/24 sin dejar pasar nada en las preguntas fuera de tema ni en las sin dato.
2. **El tokenizador** aprendió siglas con puntos ("E.I.R.L." ↔ "eirl") y verbos
   en nosotros ("necesitamos" ↔ "necesito"); la familia de sinónimos de
   servicios perdió "trabajan" (chocaba con "trabajadores"). Recuperación:
   20/24 → 21/24.
3. **Los umbrales quedan como estaban** (0.45 / 0.55 / 0.70 y 0.85): la
   separación es amplia en todos los frentes y moverlos no mejora nada.
4. **La verificación se aplica** (`VERIFY_APPLIES = true`): separa sin solape.

Límite conocido: las 3 preguntas que no se recuperan son brechas de
vocabulario que las palabras no cierran ("¿desde qué año trabajan?" ↔ "Desde
2015"). Es lo que resuelven los embeddings, que el módulo ya usa cuando la
organización tiene un proveedor que los ofrezca; mientras tanto, lo que más se
pregunta vive en fichas (las preguntas frecuentes del sitio se importan solas).
