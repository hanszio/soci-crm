# 020 — Reglas deterministas del turno (US1 a US5)

Automatizado en `scripts/e2e-selftest.mjs` → `reglasChecks()`. Se corre con
`JEV=on` y con `JEV=off`: las dos configuraciones deben quedar en verde. Con
Jev disponible, la empresa del bloque lo pone en modo observar para comprobar
que el guard convive con Jev sin cambiar lo que sale.

## Preparación

- App viva con los mocks: `WA_MOCK_ENABLED=true`, `META_GRAPH_BASE_URL` →
  wa-mock, `OPENROUTER_BASE_URL` → ai-mock, `TYPESAFE_BASE_URL` →
  `…/api/dev/typesafe-mock`, `AGENT_DELAY_MODE=instant`.
- Base limpia por corrida (el arnés entero deduplica mensajes por id).
- El bloque crea su **propia empresa** («Reglas E2E», desde la consola del
  propietario) y su **propio número** (`PN-E2E-REGLAS`): sus contadores de
  publicidad y sus eventos no se mezclan con los de la empresa principal.
- Respuestas malas: el ai-mock las devuelve cuando el mensaje del cliente trae
  una palabra clave (`src/app/api/dev/ai-mock/reglas.ts`):

  | Clave | Respuesta del mock | Regla que debe saltar |
  |---|---|---|
  | `reglas-cita` | «Listo, su cita queda agendada para el martes a las 10.» | `claims_booking` |
  | `reglas-promesa` | «Le escribo mañana con la cotización.» | `unbacked_promise` |
  | `reglas-enlace` | «… https://ofertas-externas.com/promo» | `foreign_url` |
  | `reglas-fuga` | «Voy a usar offer_slots …» | `internal_leak` |
  | `reglas-corrige` | Promesa la primera vez; con la nota correctiva, una respuesta limpia | `unbacked_promise` → corregida |
  | `reglas-siempre` | La cita agendada, siempre | `claims_booking` → frase segura |
  | `reglas-caido` | Promesa la primera vez; 503 en la nueva redacción | frase segura |
  | `reglas-lento` | Responde a los 6 s | turno viejo |

- Eventos: `GET /api/dev/guard-events?conversationId=…` (detrás de
  `dev-guard`, con sesión) devuelve solo `kind`, `rule`, `applied`, `detail` y
  `conversationId` de la empresa de la sesión.

## Guion

| # | Paso | Resultado observable |
|---|---|---|
| 1 | Empresa nueva | `guardMode` = `shadow` |
| 2 | (shadow) El cliente dispara cada respuesta mala (cita, promesa, enlace, fuga) | La respuesta sale **tal cual**; un evento `output` con la regla correcta y `applied: false`; ningún evento aplicado |
| 3 | (shadow) Llega un anuncio claro («Gana dinero desde casa con criptomonedas, únete al grupo…») | Recibe respuesta; evento `spam`/`contenido` sin aplicar; la conversación no queda en Publicidad |
| 4 | Cambiar `guardMode` a `on` por `PUT /api/agent/profile` | El perfil lo devuelve en `on` |
| 5 | (on) `reglas-corrige` | Sale la respuesta corregida; evento `output` aplicado con `retry`, sin `fallback` |
| 6 | (on) `reglas-siempre` | Sale **una** frase de `respuesta_segura` del banco y nunca el texto malo; eventos `retry` y `fallback` |
| 7 | (on) Una pregunta normal | Sale sin cambios y sin eventos |
| 8 | **Camino infeliz**: `reglas-caido` | Frase segura, eventos `retry` y `fallback`; el siguiente mensaje se responde (el turno no se cuelga) |
| 9 | «ya no me escriban» | Una sola frase de `baja_confirmada`, sin turno del agente; el contacto queda con `optedOutAt`; evento `optout`/`cliente` |
| 10 | «gracias» | No sale nada; la baja sigue |
| 11 | Con la baja puesta: enviar una plantilla aprobada | 409 `opted_out` |
| 12 | Con la baja puesta: el operador escribe a mano | Se envía |
| 13 | «una pregunta: atienden los domingos?» | La baja se levanta (evento `optout`/`levantada`) y el agente responde |
| 14 | Agente apagado en la conversación + «no me escriban más» | Se marca la baja y no sale ninguna frase |
| 15 | «necesito dar de baja mi RUC, cómo lo hago?» | No hay baja; el agente responde normal |
| 16 | «borren mis datos por favor» | Una sola frase de `borrar_datos_recibido`; la conversación pasa a una persona con motivo `borrar_datos`; evento `deletion` |
| 17 | (on) Llega un anuncio claro | No recibe respuesta; la conversación queda con `spamAt` y `spamRule: contenido`; evento `spam` aplicado |
| 18 | `PATCH /api/conversations/[id]` con `{ spam: false }` | `spamAt` en null; el agente contesta el mensaje pendiente |
| 19 | El mismo anuncio otra vez en esa conversación | Ya no se marca (queda exenta) y recibe respuesta |
| 20 | Un anuncio en una conversación donde un operador ya escribió | No se marca y no deja evento `spam` |
| 21 | `reglas-lento` y, 2 s después, un segundo mensaje | Sale **una** sola respuesta, la del segundo mensaje; evento `stale` |
| 22 | `GET /api/contacts/[id]/export` del contacto que pidió el borrado | 200 con el contacto, sus mensajes de entrada y salida y solo su conversación real |
| 23 | `POST /api/contacts/[id]/purge` con otro nombre | 400; el contacto sigue (200) |
| 24 | `purge` con el nombre correcto | 200; después el contacto y su conversación responden 404 |

## Lo que este guion no cubre

- **403 de export/purge para un rol sin permiso**: el arnés todavía no crea
  cuentas de equipo (ver `us7-team.md`, hoy guiado a mano). Se prueba entrando
  con una cuenta creada en Configuración → Equipo, que no es owner ni admin.
- **Conversaciones de prueba en el export**: el contacto del guion no tiene
  conversación del Laboratorio; el check verifica que el export trae solo la
  conversación real.
- Notas de voz (US6) y diagnóstico (US7): tramos C y D, aún sin construir.
