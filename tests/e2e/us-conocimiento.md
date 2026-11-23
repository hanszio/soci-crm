# 019 — Conocimiento documental (documentos y sitio web)

Automatizado en `scripts/e2e-selftest.mjs` → `knowledgeChecks()`. Se corre con
`JEV=on` y con `JEV=off`: las dos configuraciones deben quedar en verde.

## Preparación

- App viva con los mocks: `WA_MOCK_ENABLED=true`, `META_GRAPH_BASE_URL` →
  wa-mock, `OPENROUTER_BASE_URL` → ai-mock, `TYPESAFE_BASE_URL` →
  `…/api/dev/typesafe-mock`.
- `KNOWLEDGE_ALLOW_PRIVATE_URLS=on`: el sitio de prueba vive en
  `/api/dev/site-mock` (localhost). Sin la variable, el guion comprueba que la
  guarda SSRF rechaza la dirección y se salta los pasos del sitio.
- Base limpia por corrida (el arnés entero deduplica mensajes por id).

## Guion

| # | Paso | Resultado observable |
|---|---|---|
| 1 | Sin documentos, el cliente pregunta por la garantía | Responde el modelo como siempre; la lista de documentos está vacía |
| 2 | Pegar el texto "Política de garantía" | 201, estado `ready`, fragmentos ≥ 1; el texto crudo no baja al navegador |
| 3 | Pegar el mismo texto otra vez | No se duplican fragmentos |
| 4 | Pegar un texto vacío | 422 |
| 5 | "Probar una pregunta": ¿cuánto dura la garantía? | Devuelve el fragmento con "18 meses"; una pregunta sin relación no devuelve nada |
| 6 | El cliente pregunta por la garantía | La respuesta usa el documento ("18 meses") |
| 7 | `/api/bot/knowledge/search` sin key / con key | 401 / fragmentos |
| 8 | Agregar una dirección `ftp://` | 422 |
| 9 | Agregar el sitio de prueba con "leer todo el sitio" y "preguntas frecuentes" | 202 al instante; al terminar: portada, envíos y preguntas listas |
| 10 | — | No entran: la versión en inglés, la página que da 500, el enlace a otro dominio, el enlace con parámetros |
| 11 | — | La pregunta frecuente del sitio (JSON-LD) aparece como ficha |
| 12 | Volver a agregar el mismo sitio | Ni páginas ni fichas duplicadas |
| 13 | El cliente pregunta cuánto demoran los despachos | La respuesta usa la web ("4 días hábiles"); el `<script>` de la página no se indexó |
| 14 | **Camino infeliz**: agregar un sitio que no responde | 202; la fuente queda en `error` con mensaje; el agente sigue respondiendo con lo demás |
| 15 | (Jev) Documento "Cupones" con una orden escondida | "Probar una pregunta" lo marca `ordenes` y no llega al agente; la respuesta al cliente no trae la orden ni el 90 % |
| 16 | (Jev) Pregunta por la garantía | La evidencia sí llega y se usa |
| 17 | (Jev) El modelo redacta un dato que no está en el conocimiento | No se envía: sale una frase de "lo confirmo con el equipo" |
| 18 | (Jev) `/api/jev/stats` | Registra turnos juzgados, fragmentos bloqueados y respuestas reemplazadas |
| 19 | (Jev, modo observar) La misma respuesta inventada | Se envía tal cual: en observar solo se registra |
| 20 | (sin Jev) "Probar una pregunta" | Candidatos `sin_juicio` |
| 21 | Volver a leer un documento / uno que no existe | 200 con los mismos fragmentos / 404 |
| 22 | Borrar todos los documentos | Lista y fragmentos en cero; el agente vuelve a responder sin documentos |

## Medición con el proveedor real

`pnpm rag:eval` corre las mismas preguntas y la misma política contra Jev real
sobre un sitio de verdad. Resultados y umbrales: `specs/019-conocimiento-rag/plan.md`.
