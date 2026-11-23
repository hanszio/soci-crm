# 020 — Tareas

Estado: propuesta sin aprobar. Ninguna tarea empezada.

Rama sugerida: `task/T2-reglas-deterministas`, creada **después** de cerrar e integrar `task/T4-rag-jev` (hoy con cambios sin confirmar).

Asignación según `PLAN.md § 0.1`: Opus para lo que toca el turno, Sonnet para módulos con frontera clara, Codex para lo mecánico con spec cerrada.

## Preparación

- [ ] T00 Verificaciones previas de `plan.md` (audio hoy, rutas de contacto, transcripción en el adaptador, efectos antes de la entrega, `onDelete` por tabla). Resultado anotado en `plan.md` · **QA**

## Tramo A — Red de seguridad

- [ ] T01 Esquema: columnas en `contact`, `conversation`, `message`, `agent_profile`; tabla `guard_event`; prefijo `ge_`. Sin generar migración · **Codex**
- [ ] T02 `guard/normalize.ts` + `guard/intents.ts` (`asksOptOut`, `asksDataDeletion`, `isCourtesyOnly`) + tests con 60 casos positivos y 60 negativos por detector · **Sonnet**
- [ ] T03 `ai/output-guard.ts` con las siete reglas + `guard/amounts.ts` + tests (incluye promesas negadas, monedas y enlaces de reunión) · **Sonnet**
- [ ] T04 `guard/spam.ts` + `guard/spam-window.ts` + tests (masivo, ráfaga, contenido, exenciones, aislamiento entre empresas) · **Sonnet**
- [ ] T05 `guard/log.ts` + frases nuevas en el banco de respuestas · **Codex**
- [ ] T06 `contacts/privacy.ts` (`exportContact`, `purgeContact`) + rutas `export`, `purge`, `opt-out` + tests de conteo de filas · **Sonnet**
- [ ] T07 Cableado de entrada en `inbox/ingest.ts` y rechazo `opted_out` en `inbox/send.ts` · **Opus**
- [ ] T08 Cableado de salida en `ai/pipeline.ts`: guard, nueva redacción con nota correctiva, frase segura, modos `off`/`shadow`/`on` · **Opus** · depende de T03, T05
- [ ] T09 Ruta `conversations/[id]/spam` y filtro «Publicidad» en la bandeja · **Codex**
- [ ] T10 Interfaz de la ficha: marca de baja, «Volver a permitir mensajes», «Descargar sus datos», «Borrar sus datos» con confirmación · **Codex**
- [ ] T11 Ajustes del agente: modo del guard, dominios permitidos, largo máximo · **Codex**
- [ ] T12 `scripts/guard-eval.ts` + comando `pnpm guard:eval` + fixtures en `tests/fixtures/guard-eval/` · **Codex**
- [ ] T13 Mocks: `ai-mock` con respuestas que disparan cada regla (promesa, monto, fuga, enlace) · **Codex**
- [ ] T14 E2E del tramo A en `scripts/e2e-selftest.mjs` + `tests/e2e/us-reglas.md` · **Codex** · secuencial
- [ ] T15 `THIRD_PARTY_NOTICES.md` con el aviso MIT del origen · **QA**

## Tramo B — Turno fresco

- [ ] T16 Comprobación de mensaje nuevo antes de actuar, tope de 2 descartes, reprogramación inmediata, `guard_event(stale)` · **Opus** · va en el mismo PR que T08 para tocar `pipeline.ts` una sola vez
- [ ] T17 Test de carrera (mensaje durante la redacción) + escenario E2E · **Codex**

## Tramo C — Notas de voz

- [ ] T18 Bandera `VOICE_NOTES` en `env.ts` y `voice/flag.ts`; `.env.example` con guía · **Codex**
- [ ] T19 Capacidad `transcribe` en `src/lib/ai/` según el resultado de T00 · **Opus**
- [ ] T20 `voice/transcribe.ts` (topes, espera, reintento, idempotencia, sandbox) + tests · **Sonnet**
- [ ] T21 Cableado: transcribir en la ingesta, prefijo `[nota de voz]` en el prompt, frase `audio_no_entendido` · **Opus**
- [ ] T22 Transcripción visible bajo el audio en la conversación · **Codex**
- [ ] T23 Mock de transcripción en `ai-mock` + E2E con la bandera apagada y encendida · **Codex**

## Tramo D — Diagnóstico

- [ ] T24 `health/redact.ts` + tests (secretos del entorno y credenciales dentro de errores) · **Sonnet**
- [ ] T25 `health/checks.ts` (8 comprobaciones, tope de 5 s, caché de 60 s) + tests · **Sonnet**
- [ ] T26 `health/fix.ts` (volver a suscribir el webhook, reencolar fallidos) + rutas · **Sonnet**
- [ ] T27 Pantalla de diagnóstico en Ajustes · **Codex**
- [ ] T28 E2E del diagnóstico (webhook sin suscribir → «Arreglar» → verde) · **Codex**

## Integración

- [ ] T29 Migración `0021` generada por QA, SQL revisado a mano, aplicada sobre base limpia y sobre un volcado · **QA**
- [ ] T30 Gate técnico + E2E completo: `guard_mode` en `shadow` y en `on`; `VOICE_NOTES` apagada y encendida · **QA**
- [ ] T31 Medición con `pnpm guard:eval` sobre conversaciones reales; resultados en `plan.md § Medición` · **QA**
- [ ] T32 Documentación: `CLAUDE.md` (mapa del código), `PLAN.md` (Fase 2 y T3.5), `.env.example`, memoria · **QA**

## Orden de integración

`T01 → T02, T03, T04, T05, T06 (paralelo) → T07 → T08 + T16 → T09–T13 (paralelo) → T14, T17`. Los tramos C y D pueden ir después o en paralelo; solo T21 vuelve a tocar `ingest.ts` y `prompts.ts`.
