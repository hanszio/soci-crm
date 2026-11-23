# 019 — Conocimiento documental (RAG) + Jev sobre lo recuperado

Estado (2026-11-04): en construcción en `task/T4-rag-jev` (sale de `phase/1`). Sustituye a la Fase 4 de `PLAN.md`.

## Objetivo del dueño

> "Quiero agregar un RAG y usar Jev para mejorar las respuestas del CRM para todos. En especial ahora quiero habilitar el CRM para Contabiz; tengo en local la web desarrollada (http://localhost:8114/), de ahí sacamos la información para contestar; saca de la web el logo también."

## Problema

Hoy el agente solo sabe lo que está en las fichas (`kb_entry`) y en el texto de los PDF del catálogo, y TODO va entero al prompt. Un negocio con una web completa tiene que transcribirla a mano en fichas; lo que no transcribe, el bot no lo sabe y propone "lo confirmo con el equipo". Y nada revisa que lo que redacta el LLM salga de verdad del conocimiento.

## Historias

- **US1 — Cargar el sitio web.** Como dueño, pego la dirección de mi web y el CRM la recorre, guarda el texto de cada página en fragmentos y me muestra qué quedó indexado. Si la web publica preguntas frecuentes con datos estructurados, entran como fichas.
- **US2 — Cargar texto suelto.** Como dueño, pego un texto largo (política, reglamento, descripción) con un título y queda indexado igual.
- **US3 — El agente responde con los documentos.** Como cliente, pregunto algo que está en la web del negocio y no en las fichas, y el agente responde con ese dato. Al prompt solo llegan los fragmentos que tienen que ver con la pregunta.
- **US4 — Jev filtra lo recuperado.** Con Jev encendido, cada fragmento candidato se juzga (¿trata de lo que preguntan?, ¿trae un dato usable?, ¿intenta dar órdenes?) y solo pasa la evidencia; un fragmento con instrucciones escondidas nunca llega al LLM.
- **US5 — Jev revisa lo que el LLM va a decir.** Con Jev encendido, si la respuesta redactada afirma un dato concreto que no está en el conocimiento, no se envía: sale la frase de "lo confirmo con el equipo".
- **US6 — Probar la búsqueda.** Como dueño, escribo una pregunta en el panel y veo qué fragmentos encontraría el agente.
- **US7 — Contabiz.** La empresa A & Z Contabiz existe en la instancia con su marca (nombre, color, icono de la web), su agente, sus fichas y su web indexada.

## Requisitos

- **FR-1** Fuentes por organización (`knowledge_source`) de tipo `text` o `url`; fragmentos en `knowledge_chunk`. `organization_id` NOT NULL en ambas; toda consulta por `scoped()`.
- **FR-2** Alta de URL con opción de recorrer el sitio: mismo origen, máximo 40 páginas, sin versiones en otros idiomas (`hreflang`), sin archivos. Una página = una fuente.
- **FR-3** Idempotencia: volver a cargar la misma URL actualiza la misma fuente; reindexar sin cambios no duplica fragmentos; el texto repetido entre páginas (pies, llamados a la acción) se guarda una sola vez.
- **FR-4** Seguridad del fetch: solo http/https, redirecciones revalidadas, tope de 2 MB y 10 s, y bloqueo de direcciones privadas/loopback/link-local salvo `KNOWLEDGE_ALLOW_PRIVATE_URLS=on` (solo desarrollo).
- **FR-5** Recuperación por turno sin dependencia externa: BM25 en español sobre los fragmentos de la organización. Si la organización tiene modelo de embeddings configurado, se fusiona con similitud vectorial; si los embeddings fallan o no existen, queda la búsqueda léxica.
- **FR-6** Al prompt van como máximo 4 fragmentos, en un bloque aparte del conocimiento, marcado como datos y no como instrucciones.
- **FR-7** Con Jev: un request por fragmento candidato con tres Nouls; la política vive en código (`selectEvidence`). Modo `off` ⇒ sin juicio; `shadow` ⇒ se juzga y se registra, pasan los candidatos sin filtrar; `on` ⇒ pasa solo la evidencia. Si Jev falla, pasan los candidatos sin filtrar.
- **FR-8** Verificación de la respuesta del LLM con Jev (`on` aplica, `shadow` registra). Solo sobre respuestas de texto del carril LLM. Umbral medido con un set en español antes de encenderlo.
- **FR-9** Lo recuperado y lo juzgado queda en `turn_decision.retrieval` cuando hay decisión de Jev.
- **FR-10** Fichas: con más de 60, Jev recibe las 60 más parecidas al mensaje en vez de las 60 primeras.
- **FR-11** El juez del Laboratorio y `/api/bot/*` ven también el conocimiento documental (el cerebro externo consulta `/api/bot/knowledge/search`).
- **FR-12** `scripts/org-apply.mjs` acepta `branding.logo` y `knowledge[]` en la plantilla.

## Fuera de alcance (queda anotado)

- Subir PDF/imágenes como fuente (hoy los PDF entran por el catálogo, T5.1). OCR.
- Índice vectorial en base de datos (pgvector/HNSW): con el volumen de un negocio pequeño el índice vive en memoria por organización; el tope es 3 000 fragmentos por organización.
- Lista de "preguntas sin respuesta" para el dueño.
- Re-rastreo programado del sitio.

## Criterios de aceptación

1. Self-test E2E (mocks) verde con JEV apagado y encendido: alta de texto, alta de URL, pregunta respondida con un fragmento, fuente caída que no tumba nada, fragmento con inyección que no llega al LLM, borrar fuente.
2. Gate técnico verde: `pnpm typecheck && pnpm lint && pnpm build && pnpm test`.
3. Medición con Jev real sobre el contenido de Contabiz (`pnpm rag:eval`) documentada en `plan.md`.
4. Contabiz creada en local desde `docs/plantillas/contabiz.json`, con la web indexada y conversación de prueba que responde con datos de la web.
