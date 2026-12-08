# 022 — Ritmo humano

**Estado:** implementado en local (rama `phase/2`), sin desplegar. **Origen:** Andean Treks Machupicchu (2026-12-05): el dueño pidió que el agente conteste "más humano" — escribir por partes, esperar, y no seguir hablando encima cuando el cliente interrumpe.

## Problema

El agente ya esperaba antes de contestar (T1.2) y mostraba "escribiendo…", pero una explicación salía como un solo bloque de texto, y nada podía interrumpirla. Además, la primera prueba con un modelo real destapó cuatro fallos que no dependían del ritmo.

## Qué hace

- **Mensajes cortos.** Una respuesta de más de 220 caracteres sale en 2 o 3 mensajes (`src/server/ai/bubbles.ts`): por párrafos si el modelo los separó, si no por frases. Nunca corta una lista, un monto, un enlace ni una abreviatura. El prompt pide un párrafo corto por idea.
- **Pausa entre mensajes.** 2 a 7 s según el largo del siguiente, con "escribiendo…" mientras tanto. Cada mensaje pendiente es un trabajo `agent_bubble` de la cola persistente (`src/server/jobs/bubbles.ts`): no bloquea al trabajador y sobrevive a un redeploy.
- **Interrupción.** Antes de cada mensaje pendiente se comprueba la conversación: si el cliente escribió, lo que falta no se envía (su mensaje ya tiene turno propio y el modelo ve qué alcanzó a salir); si un humano tomó la conversación, el agente calla. Queda registrado en `guard_event` (`kind: stale`, `detail.reason`).
- **Solo la respuesta conversacional se parte** (`reply`, y el texto de `update_lead` y `move_stage`). Un traspaso, una cita o la entrega de un archivo salen enteros.
- **Retraso inicial en tres idiomas.** Saludos, confirmaciones y pedidos de agenda se reconocen también en inglés y portugués (`src/server/jobs/delay.ts`).

Apagado: `AGENT_BUBBLES=off`. Con `AGENT_DELAY_MODE=instant` (tests, mocks) no actúa. El Laboratorio (`is_test`) nunca parte ni encola.

## Correcciones que salieron de la prueba con modelo real

- **La búsqueda perdía el tema.** "Explícame qué incluye" se buscaba tal cual y traía páginas de cualquier servicio; el modelo contestaba de memoria y la verificación (019) lo frenaba con razón. Ahora el anuncio de origen y los últimos mensajes del cliente entran a la búsqueda con medio peso (`buildRetrievalContext`, `withContextTerms` en `retrieve.ts`). No se tocó ningún umbral.
- **El agente no sabía de qué anuncio venía el cliente.** Con `ATRIBUCION` encendida, el título del anuncio llega al prompt como pista de contexto (saneado, nunca como instrucción).
- **Prosa en vez de JSON.** Un modelo pequeño a veces contesta texto suelto; eran tres llamadas perdidas y un reintento a los 30 s. Ahora se le pide el JSON una vez más y, si insiste, su texto sale como `reply` y pasa por las mismas revisiones (`proseFallback` en `chatJson`).
- **Redacción.** Voseo ("pensás", "querés") y palabras del español coladas en inglés o portugués ("asesor") se corrigen después del modelo, de forma determinista (`src/server/ai/wording.ts`). Un negocio que pide voseo en su tono lo conserva.
- **Traspaso anunciado pero no hecho.** El prompt ahora exige la acción `handoff` cuando el texto promete pasar con un asesor (fuera del modo `cita`).

## Decisiones

- **Cola, no `setTimeout`.** Misma razón que T1.2: una pausa no puede perderse en un despliegue.
- **Sin espera extra para "juntar" mensajes del cliente.** Ya existe: un mensaje nuevo mueve el turno pendiente y el turno fresco (020) descarta lo redactado si entró otro.
- **Tope bajo para leads de anuncios.** La plantilla de Andean Treks fija el retraso entre 5 y 45 s; el valor por defecto del producto (10–300 s) no cambia.
- **No se retomó lo que quedó sin enviar.** Tras una interrupción el modelo decide si lo repite; reinyectarlo a la fuerza contestaría una pregunta que el cliente ya dejó atrás.

## Verificación

- Unitarias: `tests/unit/bubbles.test.ts`, `wording.test.ts`, y casos nuevos en `agent-delay`, `ai-adapter`, `knowledge-grade`, `agent-jobs`.
- En vivo, con modelo real (Claude Haiku 4.5) y la empresa local de Andean Treks, `AGENT_DELAY_MODE=human`: respuesta larga en 3 mensajes con 7–11 s entre ellos; con un mensaje del cliente tras el primero, los otros 2 no salieron (`guard_event` lo registra) y la pregunta nueva recibió respuesta. Conversaciones en inglés, portugués y español contestan datos del tour sin "prefiero confirmarlo".

## Fuera de alcance (pendiente)

- El arnés `pnpm test:e2e` corre en modo `instant`, donde esta función no actúa: la entrega por mensajes y la interrupción no tienen todavía un guion automatizado de punta a punta.
- Instagram y Messenger reciben los mensajes partidos, pero sin "escribiendo…" (el indicador es solo de WhatsApp).
- El retraso inicial no distingue "lead que acaba de hacer clic en un anuncio" de un cliente antiguo.
- Las correcciones de redacción cubren una lista corta de formas; no son un corrector general.
