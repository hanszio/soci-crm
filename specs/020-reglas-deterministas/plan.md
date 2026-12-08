# 020 — Plan técnico

Fuente revisada (2026-11-22): `cuentas-Ailink/crm-whatsapp-ia` v1.0.2, copia local en `../repo-review/crm-whatsapp-ia`. Archivos de referencia: `lib/guion.ts` y `lib/guion.test.ts` (control de la respuesta y detectores), `lib/spam.ts`, `lib/buzon.ts`, `lib/transcripcion.ts`, `lib/sistema.ts`, `lib/errores.ts`.

## Decisiones

1. **Se portan reglas y casos de prueba, no arquitectura.** Soci ya tiene lo que a ese repositorio le falta (multi-tenancy, cola persistente, Jev, RAG). Lo que se trae es la capa de reglas puras que deciden por encima del modelo.
2. **Licencia.** El origen es MIT (© 2026 Agustín Medina, AILINK). Al copiar expresiones o listas de casos se añade su aviso en `THIRD_PARTY_NOTICES.md`.
3. **Adaptar el idioma, no traducir a ciegas.** Las expresiones del origen están en español de España (vosotros: «borrad», «escribáis»). Se reescriben para tú, usted y ustedes, y se conservan las formas de vosotros solo donde no añaden falsos positivos. Cada detector lleva su lista de casos en el test.
4. **Convive con Jev, no lo sustituye.** Orden en el turno: reglas deterministas (gratis) → `verifyReply` de Jev (si está encendido). Una respuesta descartada por una regla no llega a Jev.
5. **`shadow` antes de `on`.** Igual que con Jev y con los umbrales del RAG: primero se mide con `guard_event` y `pnpm guard:eval`, después se enciende por empresa.
6. **Registro propio.** `turn_decision` solo existe cuando decide Jev, así que las reglas escriben en una tabla nueva `guard_event`. No guarda texto de mensajes.
7. **Turno fresco sin abortar.** En vez de cancelar la llamada al modelo (el adaptador no propaga señal de aborto en todos los proveedores), el turno compara el último mensaje entrante justo antes de actuar. Es más simple y cubre el mismo caso; el coste es una llamada desperdiciada.
8. **Ventanas de publicidad en memoria.** Las ventanas deslizantes viven en `globalThis` por empresa. Se pierden en un reinicio, y es aceptable: el peor caso es que un envío masivo necesite 3 mensajes más para detectarse.
9. **La transcripción es un conector opcional** (constitución, principio II): bandera `VOICE_NOTES`, apagada por defecto, usa el proveedor de IA que la empresa ya configuró y degrada a una frase del banco.
10. **Una sola tarea toca `pipeline.ts`** y otra sola toca `ingest.ts`, como en la Fase 2 de `PLAN.md`: el resto entrega funciones puras con pruebas.
11. **Migración única `0021`** para todo el tramo A, B y C (regla del flujo: una por fase). El tramo D no toca el esquema.

## Datos (migración 0021)

```
contact
  + opted_out_at      timestamp null
  + opted_out_source  text null            -- 'cliente' | 'manual'

conversation
  + spam_at           timestamp null
  + spam_rule         text null            -- 'masivo' | 'rafaga' | 'contenido'
  + spam_exempt       boolean not null default false

message
  + transcript        text null
  + transcript_status text null            -- 'ok' | 'failed' | 'skipped'

agent_profile
  + guard_mode        text not null default 'shadow'   -- off | shadow | on
  + allowed_domains   jsonb not null default '[]'
  + max_reply_chars   integer not null default 900

guard_event (id ge_, organization_id → cascade, conversation_id → cascade null,
             kind text,        -- output | optout | deletion | spam | stale | purge
             rule text null,
             applied boolean not null,
             detail jsonb null,   -- sin texto de mensajes ni datos personales
             created_at timestamp not null default now())
  idx (organization_id, created_at)
```

Todas las columnas nuevas son aditivas y con valor por defecto: una fila existente significa lo mismo que antes. Prefijo nuevo `ge_` en `src/lib/db/ids.ts`.

Frases nuevas en el banco (`src/server/replies/keys.ts`): `respuesta_segura`, `baja_confirmada`, `borrar_datos_recibido`, `audio_no_entendido`.

## Piezas

| Archivo | Qué hace | Tramo |
|---|---|---|
| `src/server/guard/normalize.ts` | Minúsculas, sin acentos, espacios colapsados (reutiliza `knowledge/text.ts` si su normalizador sirve) | A |
| `src/server/guard/intents.ts` | `asksOptOut`, `asksDataDeletion`, `isCourtesyOnly` (puro) | A |
| `src/server/ai/output-guard.ts` | `checkOutbound` y sus reglas (puro) | A |
| `src/server/guard/amounts.ts` | Extraer montos de un texto y comprobar respaldo (puro) | A |
| `src/server/guard/spam.ts` | Puntuación de contenido y decisión (puro) | A |
| `src/server/guard/spam-window.ts` | Ventanas deslizantes por empresa | A |
| `src/server/guard/log.ts` | Escritura en `guard_event` | A |
| `src/server/contacts/privacy.ts` | `exportContact`, `purgeContact` | A |
| `src/app/api/contacts/[id]/export/route.ts` · `purge/route.ts` · `opt-out/route.ts` | Superficie de la ficha | A |
| `src/app/api/conversations/[id]/spam/route.ts` | Marcar y desmarcar publicidad | A |
| `src/server/inbox/ingest.ts` | Cableado de entrada: baja, borrado, publicidad | A |
| `src/server/inbox/send.ts` | Rechazo `opted_out` para plantillas y envíos del agente | A |
| `src/server/ai/pipeline.ts` | Cableado de salida: guard, nueva redacción, comprobación de turno fresco | A, B |
| `scripts/guard-eval.ts` | Medición de detectores | A |
| `src/server/voice/flag.ts` · `transcribe.ts` | Bandera y transcripción | C |
| `src/lib/ai/` | Capacidad `transcribe` en el adaptador | C |
| `src/server/health/checks.ts` · `redact.ts` · `fix.ts` | Diagnóstico | D |
| `src/app/api/settings/health/route.ts` · `fix/route.ts` | Superficie del diagnóstico | D |
| `src/components/…` | Ficha (baja, descargar, borrar), filtro «Publicidad», transcripción bajo el audio, ajustes del guard, pantalla de diagnóstico | A, C, D |

## Flujo de entrada (en `ingest.ts`, antes de `maybeRunAgentTurn`)

```
mensaje entrante real (no is_test)
  │
  ├─ ¿contacto con baja?
  │     ├─ solo cortesía  → guardar, sin turno
  │     └─ otra cosa      → levantar la baja, seguir
  │
  ├─ asksOptOut        → marcar baja, enviar `baja_confirmada`, guard_event, sin turno
  ├─ asksDataDeletion  → applyHandoff("borrar_datos"), enviar `borrar_datos_recibido`, sin turno
  │
  ├─ ¿exenta de publicidad? (cita activa, alta manual, atribución de anuncio, spam_exempt)
  │     └─ no → evaluar spam → si marca: spam_at, guard_event, sin turno
  │
  └─ maybeRunAgentTurn
```

Los detectores de baja y borrado se evalúan también en conversaciones que lleva una persona: ahí no envían frase, solo marcan y avisan.

En `shadow`, las tres ramas registran el evento y dejan seguir el flujo normal.

## Flujo de salida (en `pipeline.ts`)

```
acción decidida por el modelo
  │
  ├─ action === "reply" y guard_mode != off
  │     checkOutbound(texto, { conocimiento, mensajes del cliente, acción, capacidades, dominios })
  │       ├─ ok                 → seguir
  │       ├─ falla, 1.ª vez     → nueva redacción con nota correctiva → volver a evaluar
  │       └─ falla, 2.ª vez     → texto = say("respuesta_segura")
  │     (en shadow: registrar y seguir con el texto original)
  │
  ├─ verifyReply de Jev (sin cambios)
  ├─ política de cierre, guardarraíl de horarios, agenda (sin cambios)
  │
  ├─ ¿entró un mensaje nuevo desde el inicio del turno?     ← tramo B
  │     └─ sí y descartes < 2 → guard_event(stale), reprogramar ya, terminar sin efectos
  │
  └─ ejecutar la acción y entregar
```

El guardarraíl que ya existe (`looksLikeInventedSlots`) se mantiene donde está; `claims_booking` cubre el caso contrario, cuando el texto afirma una cita que no se creó.

La comprobación de turno fresco va **antes** de cualquier efecto. Para eso hay que confirmar en T00 que ninguna acción con efecto se ejecuta antes de ese punto en el código actual.

## Qué se verifica antes de escribir código (T00)

| Pregunta | Dónde mirar |
|---|---|
| ¿Qué recibe hoy el agente cuando el último mensaje es un audio? | `pipeline.ts`, `prompts.ts` |
| ¿Qué métodos tiene ya `/api/contacts/[id]` y qué borra? | `src/app/api/contacts/[id]/route.ts` |
| ¿El adaptador de IA puede exponer transcripción con los proveedores en uso? | `src/lib/ai/`, documentación vigente del proveedor |
| ¿Dónde vive la detección de «quiero hablar con una persona» por expresión? | `pipeline.ts`, `policy.ts` |
| ¿Hay algún efecto antes del punto de entrega en el turno? | `pipeline.ts` líneas 440–600 |
| ¿Qué tablas referencian al contacto, y con qué `onDelete`? | `src/lib/db/schema.ts` |
| ¿Qué comprueba ya `settings/whatsapp/test` y `settings/ai/test`? | Sus rutas; el diagnóstico las reutiliza |

### Resultado de T00 (2026-11-22)

- **Efectos antes de la entrega:** en el carril del LLM nada envía, agenda ni traspasa antes del bloque de agenda; lo único que escribe es `markDecision`. El atajo de «pide una persona» ocurre antes del LLM y no pasa por el turno fresco.
- **Cola:** ante `"busy"` el poller reprograma el turno a los 3 s, así que un descarte por turno viejo no pierde el mensaje.
- **`/api/contacts/[id]`:** solo tenía `GET` y `PATCH`; el borrado es nuevo.
- **Tablas del contacto:** `lead`, `lead_stage_event`, `conversation` (→ `message`), `booking` y `ad_attribution` caen por cascada. `turn_decision`, `agent_job` y `media_asset` no: el borrado los quita de forma explícita, y de `media_asset` solo los adjuntos que no comparte con otro contacto.
- **Plantillas:** no se envían por `inbox/send.ts` sino por `whatsapp/templates.ts`; el rechazo por baja se enganchó ahí.
- **Audio y transcripción, diagnóstico:** sin verificar; son de los tramos C y D.

## Despliegue gradual

1. Migración y código con `guard_mode = shadow` en todas las empresas. Baja y borrado **sí aplican desde el primer día** (son obligaciones, no optimizaciones); publicidad y guard de salida solo registran.
2. Una semana de `guard_event` en staging y con Contabiz en local; `pnpm guard:eval` sobre conversaciones exportadas.
3. Ajuste de expresiones y umbrales con los falsos positivos encontrados.
4. `on` empresa por empresa, empezando por la de pruebas.
5. Producción solo con visto bueno explícito del dueño.

## Riesgos

| Riesgo | Mitigación |
|---|---|
| Un falso positivo de baja calla a un cliente real | Umbral de cero falsos positivos en el conjunto negativo; se levanta sola al escribir algo sustantivo; botón en la ficha |
| El guard de salida descarta respuestas buenas | `shadow` primero; un solo reintento; frase segura, nunca silencio |
| `unbacked_amount` choca con formatos de moneda | Comparar números normalizados, no cadenas; pruebas con S/, $, puntos y comas |
| La regla de publicidad marca a clientes de un anuncio | Exención por atribución; lista revisable; deshacer en un clic |
| El purgado deja filas huérfanas | Prueba que cuenta filas por tabla antes y después; revisar cada `onDelete` en T00 |
| El turno fresco deja sin respuesta a quien escribe sin parar | Tope de 2 descartes |
| Coste de la segunda redacción | Solo ocurre al fallar la regla; se mide en `guard_event` |

## Medición (se completa al ejecutar)

### Banco de casos (`pnpm guard:eval`, 2026-11-22)

| Banco | Casos | Falsos positivos | Falsos negativos |
|---|---|---|---|
| Respuestas del agente | 127 | 1 de 77 (1,3 %; umbral 2 %) | 0 |
| Mensajes entrantes | 128 | 0 de 68 | 0 |
| Publicidad | 60 | 0 de 30 | 1 |

Fallos conocidos, sin corregir a propósito:
- «Su gerente de cuenta del banco la llamará…» se marca como `claims_handoff`: «gerente» está en la lista de personas del equipo.
- Un anuncio de venta de seguidores con una sola señal no llega al umbral de publicidad.

### Conversaciones reales

Pendiente. Con `guard_mode = shadow` en una instancia con tráfico, `pnpm guard:eval --events` da los contadores por regla. La decisión de pasar cada empresa a `on` se toma con esos datos.

Punto a vigilar en esa medición: `unbacked_amount` marca cifras de conocimiento general («el IGV es 18 %») si no están en el conocimiento del negocio.
