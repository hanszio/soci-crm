# 021 — Idiomas del agente

**Estado:** implementado en local (rama `phase/2`), sin desplegar. **Origen:** Andean Treks Machupicchu (2026-12-03): agencia de turismo cuyos clientes llegan por anuncios y escriben en español, inglés o portugués.

## Problema

El prompt del agente ordenaba «SIEMPRE en español» y todas las frases fijas (saludo, banco de respuestas, confirmación de baja) estaban en español. Un turista que escribe en inglés recibía español.

## Qué hace

- Cada empresa marca en **Agente → Idioma principal** en qué idiomas atiende (`es`, `en`, `pt`). El primero es el principal: en él se escriben instrucciones, saludo, fichas y frases propias. Por defecto solo español: una empresa que no toca nada se comporta igual que antes.
- En cada turno se detecta el idioma del último mensaje del cliente, sin modelo (`src/server/ai/language.ts`). El idioma es **pegajoso**: un «ok» no lo cambia; queda guardado en `conversation.language`.
- En un idioma que no es el principal:
  - el prompt ordena responder en ese idioma y traducir instrucciones y conocimiento, sin traducir nombres propios, montos ni enlaces;
  - el saludo y las frases fijas salen de las variantes de fábrica de ese idioma (`src/server/replies/keys.ts`), no de las propias del negocio;
  - una ficha que Jev iba a pegar tal cual pasa al modelo, que la traduce.
- Pedir una persona y pedir la baja se reconocen también en inglés y portugués.

## Decisiones

- **Detección sin modelo.** Palabras frecuentes + señales de escritura. Si no hay ventaja clara no decide y se conserva el idioma anterior. Cero costo y cero latencia por turno.
- **Las frases propias del negocio solo valen en el idioma principal.** No hay variantes propias por idioma todavía: en los otros hablan las de fábrica.
- **El conocimiento no se duplica por obligación.** El modelo traduce; si el sitio tiene páginas en varios idiomas conviene indexarlas todas (así lo hace la plantilla de Andean Treks).

## Fuera de alcance (pendiente)

- Etiquetas de horarios de la agenda (`vie 4 sep, 09:00`) siguen en español.
- El guard de salida (`output-guard.ts`) solo conoce expresiones en español: en inglés y portugués valen las reglas que no dependen del idioma (montos, enlaces, longitud, fugas de JSON), no las de promesas o traspasos.
- Borrado de datos (`asksDataDeletion`) y publicidad (`spam.ts`) siguen solo en español.
- Variantes propias por idioma, y más idiomas.
- Personas del Laboratorio en otros idiomas.

## Datos

Migración `0022_idiomas`: `agent_profile.languages jsonb not null default '["es"]'`, `conversation.language text null`.

## Verificación

- Unitarias: `tests/unit/idiomas.test.ts`, `tests/unit/agent-prompt.test.ts`.
- E2E: bloque «021» de `scripts/e2e-selftest.mjs` (guion en `tests/e2e/us-idiomas.md`).
- `pnpm guard:eval` sin regresión tras agregar las bajas en inglés y portugués.
