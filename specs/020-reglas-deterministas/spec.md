# 020 — Reglas deterministas del turno

Estado (2026-11-22): **propuesta, sin aprobar ni empezar.** Absorbe y amplía las tareas T2.2 y T2.3 de la Fase 2 de `PLAN.md` y una parte de T3.5. Origen: revisión del repositorio `cuentas-Ailink/crm-whatsapp-ia` (MIT), del que se portan ideas y casos de prueba, no arquitectura.

## Objetivo del dueño

> "Aquí en crm soci mejoraremos este proyecto con la repo que te decía."

## Problema

Soci deja al modelo decisiones que el código puede tomar gratis y sin error:

1. **Nadie revisa la respuesta sin Jev.** `verifyReply` solo corre con Jev encendido y solo mira si un dato tiene respaldo. No hay control sobre promesas que nadie cumple («te escribo mañana»), fuga de nombres internos, montos inventados o enlaces ajenos. La Fase 2 de `PLAN.md` lo planeaba (`output-guard.ts`) y no se construyó.
2. **No existe la baja.** Si un cliente escribe «no me escriban más», el agente sigue contestando. No hay marca en el contacto ni bloqueo de plantillas. Es riesgo legal y de calidad del número ante Meta.
3. **No existe el borrado ni la descarga de los datos de un contacto.** `PLAN.md` solo planea exportar o borrar la empresa entera (T3.5).
4. **La publicidad entrante gasta tokens.** Un envío masivo o una agencia ofreciendo servicios dispara un turno completo del LLM.
5. **Un mensaje que llega mientras el modelo redacta produce una respuesta vieja.** La cola pospone un turno *pendiente*, pero un turno *en curso* termina y envía sin haber visto el mensaje nuevo; después sale un segundo turno.
6. **Las notas de voz no se entienden.** El audio se guarda como adjunto; el agente no recibe su contenido.
7. **No hay un diagnóstico de conexiones.** Existen pruebas sueltas por integración (`settings/*/test`), pero no una vista única que diga qué falla y qué se puede arreglar con un clic.

## Historias

Agrupadas en cuatro tramos entregables por separado.

### Tramo A — Red de seguridad (puro, sin terceros)

- **US1 — Guard de salida.** Como dueño, quiero que ninguna respuesta del agente salga si promete algo que el sistema no hace, revela su funcionamiento interno, cita un monto sin respaldo o incluye un enlace que no es mío. Si falla la revisión, el agente redacta de nuevo una vez; si vuelve a fallar, sale una frase segura del banco.
- **US2 — Baja.** Como cliente, si pido que no me escriban más, recibo una sola confirmación y el agente deja de escribirme. Como dueño, veo la marca en el contacto, no puedo enviarle plantillas por error y puedo volver a permitir mensajes.
- **US3 — Derecho de borrado.** Como cliente, si pido que borren mis datos, el agente me dice que lo pasa al negocio y avisa. Como dueño, desde la ficha puedo descargar todo lo de ese contacto y borrarlo de forma definitiva.
- **US4 — Regla de publicidad.** Como dueño, quiero que los envíos masivos y las ráfagas no consuman al agente: quedan en una lista «Publicidad» que puedo revisar y deshacer con «No es publicidad».

### Tramo B — Turno fresco

- **US5 — Sin respuestas viejas.** Como cliente, si escribo otro mensaje mientras el agente redacta, recibo una sola respuesta que tiene en cuenta todo lo que escribí.

### Tramo C — Notas de voz (conector opcional)

- **US6 — Voz transcrita.** Como cliente, envío una nota de voz y el agente me responde por escrito a lo que dije. Como operador, veo la transcripción debajo del audio. Si la transcripción falla o no está activa, el agente pide con amabilidad que le escriba.

### Tramo D — Diagnóstico

- **US7 — Estado de conexiones.** Como dueño, veo en una sola pantalla cada conexión con su estado, un mensaje en lenguaje llano y, cuando se puede, un botón «Arreglar».

## Requisitos

### Tramo A

- **FR-1** `checkOutbound(text, ctx)` es una función pura en `src/server/ai/output-guard.ts` (nombre y contrato de la Fase 2 de `PLAN.md`). Devuelve `{ ok, rule?, text }`. Reglas:

  | Regla | Falla cuando la respuesta… |
  |---|---|
  | `internal_leak` | contiene nombres de acciones (`offer_slots`, `book_slot`, `handoff`…), «system prompt», «mis instrucciones», JSON crudo o bloques de código |
  | `unbacked_promise` | promete un contacto futuro que ningún código envía: recordatorio, «te escribo mañana», «te llamamos luego» |
  | `claims_booking` | afirma que la cita quedó agendada o cancelada sin que el turno ejecutara la acción correspondiente |
  | `claims_handoff` | afirma que avisó a una persona sin que el turno ejecutara el traspaso |
  | `unbacked_amount` | cita un monto que no aparece en el conocimiento entregado al modelo ni en los mensajes del cliente |
  | `foreign_url` | incluye un enlace cuyo dominio no está en `allowed_domains` ni es de los conectores de reunión activos |
  | `too_long` | supera `max_reply_chars`; se recorta en frase completa y pasa (`ok: true`) |

- **FR-2** `unbacked_promise` tiene en cuenta las capacidades de la empresa: si hay un conector de agenda que envía recordatorios, la promesa de recordatorio no cuenta como fallo.
- **FR-3** Una promesa negada no es una promesa («no te escribiremos más» es la confirmación de la baja).
- **FR-4** Ante un fallo: una nueva redacción con una nota correctiva que nombra la regla; si falla otra vez, sale la frase `respuesta_segura` del banco. Nunca más de un reintento por turno.
- **FR-5** Modo por empresa `guard_mode`: `off` (no evalúa), `shadow` (evalúa y registra, deja pasar), `on` (aplica). Las empresas existentes quedan en `shadow`.
- **FR-6** Detectores de entrada puros en `src/server/guard/intents.ts`: `asksOptOut`, `asksDataDeletion`, `isCourtesyOnly`. En español de Latinoamérica (tú, usted, ustedes) y tolerantes a acentos y mayúsculas. Un complemento de tiempo o de objeto no es una baja («no me escribas por la mañana», «no me mandes más fotos»).
- **FR-7** Baja: al detectarla, `contact.opted_out_at` se marca, se envía la frase `baja_confirmada` una vez y no hay turno. Mientras esté marcada:
  - el agente no responde y las plantillas hacia ese contacto se rechazan con `opted_out`;
  - un operador sí puede responder a mano dentro de la ventana, con un aviso visible;
  - se levanta sola si el cliente escribe algo que no es solo cortesía («gracias», «ok»), o con «Volver a permitir mensajes» en la ficha.
- **FR-8** Borrado: al detectar la petición se aplica el traspaso con motivo `borrar_datos` y la frase `borrar_datos_recibido`. El código no borra nada por sí solo.
- **FR-9** `GET /api/contacts/[id]/export` entrega un JSON con contacto, conversaciones, mensajes, prospecto, citas y atribución, más los adjuntos. Solo roles `owner` y `admin`.
- **FR-10** `POST /api/contacts/[id]/purge` exige confirmar el nombre del contacto. Cancela los trabajos pendientes, cancela las citas activas por el servicio de agenda (respetando el sandbox), borra las filas del contacto en todas las tablas de dominio y sus archivos. Deja un registro sin datos personales. No se puede deshacer.
- **FR-11** Regla de publicidad pura en `src/server/guard/spam.ts`, evaluada en la ingesta antes de programar el turno:
  - mismo texto de 40 caracteres o más desde 3 identidades distintas en una hora, dentro de la misma empresa;
  - 8 mensajes de una identidad en un minuto;
  - puntuación por acortadores, invitaciones a grupos, dominios de riesgo y frases gancho, con umbral 3.
- **FR-12** La regla de publicidad no se aplica a: contactos con cita activa, contactos creados a mano, contactos con atribución de anuncio (`ad_attribution`), ni conversaciones marcadas como «No es publicidad».
- **FR-13** Una conversación marcada (`spam_at`) no genera turnos y sale en el filtro «Publicidad» de la bandeja. «No es publicidad» la desmarca, la exime en adelante y programa el turno pendiente.
- **FR-14** Toda decisión de las reglas queda en `guard_event` (qué regla, si se aplicó o solo se registró), sin texto del mensaje.
- **FR-15** `pnpm guard:eval` mide cada detector contra los casos del repositorio y contra conversaciones reales exportadas, e imprime aciertos, falsos positivos y falsos negativos.

### Tramo B

- **FR-16** Antes de ejecutar cualquier acción con efecto (enviar, agendar, traspasar), el turno comprueba si entró un mensaje nuevo desde que empezó. Si entró, descarta lo redactado sin efectos y se reprograma de inmediato.
- **FR-17** Como máximo 2 descartes seguidos por conversación; al tercero el turno sigue adelante, para que un cliente que escribe sin parar no se quede sin respuesta.

### Tramo C

- **FR-18** Bandera de despliegue `VOICE_NOTES`, apagada por defecto. Apagada: sin transcripción, sin superficie nueva, comportamiento idéntico al de hoy.
- **FR-19** La transcripción usa el proveedor de IA de la empresa si ofrece transcripción; si no, no hay transcripción. No se añade un proveedor obligatorio.
- **FR-20** Topes: audio de hasta 16 MB y 180 s; 20 s de espera; un reintento. Idempotente por mensaje.
- **FR-21** El agente recibe el audio como texto con el prefijo `[nota de voz]`. Sin transcripción, sale la frase `audio_no_entendido`.
- **FR-22** Las conversaciones `is_test` nunca llaman al proveedor real.

### Tramo D

- **FR-23** `GET /api/settings/health` devuelve filas `{ id, status: ok | warn | error | unknown, message, fixable }` para: base de datos, token de WhatsApp, suscripción del webhook, último webhook recibido, plantillas, proveedor de IA, conectores de agenda activos, y cola de trabajos (fallidos y atascados).
- **FR-24** `POST /api/settings/health/fix` con `{ id }` ejecuta el arreglo de las filas marcadas como arreglables: volver a suscribir el webhook, reencolar trabajos fallidos.
- **FR-25** Cada comprobación tiene 5 s de tope y nunca tumba la página: un tiempo agotado es `unknown`. Resultados en caché 60 s.
- **FR-26** Los mensajes pasan por `redact()`: ningún secreto del entorno ni credencial de la empresa aparece en el texto, ni siquiera dentro de un error del proveedor.

## Fuera de alcance

- Guard de entrada con clasificador LLM, cerca temática y canary (T2.1 de `PLAN.md`): sigue pendiente y es compatible con esto.
- Persona atacante del Laboratorio (T2.4).
- Modo de prueba por QR con Baileys: no oficial, riesgo de bloqueo del número y dependencia GPL.
- Base embebida, túnel integrado e instalador de un comando: resuelven la instalación de escritorio, no el despliegue de Soci.
- Vocabulario por negocio («visita», «turno»): se anota como mejora futura del banco de respuestas.
- Recordatorios automáticos antes de la cita.

## Criterios de aceptación

1. Gate técnico verde: `pnpm typecheck && pnpm lint && pnpm build && pnpm test`.
2. Pruebas unitarias por detector con al menos 60 casos positivos y 60 negativos cada uno, adaptados a español de Latinoamérica. Umbrales: `asksOptOut` y `asksDataDeletion` sin falsos positivos en el conjunto negativo; `checkOutbound` con 2 % o menos de falsos positivos sobre 200 respuestas reales buenas.
3. Self-test E2E con mocks verde (`pnpm test:e2e`), con `guard_mode` en `shadow` y en `on`, y con `VOICE_NOTES` apagada y encendida:
   - respuesta con promesa de recordatorio → se redacta de nuevo → sale limpia;
   - dos fallos seguidos → sale la frase segura;
   - «no me escriban más» → una confirmación, sin turno; plantilla rechazada; «Volver a permitir» restaura;
   - «borren mis datos» → traspaso con motivo `borrar_datos`; exportar descarga; purgar deja cero filas del contacto;
   - mismo texto largo desde 3 números → la tercera conversación queda en «Publicidad» sin llamar al LLM; «No es publicidad» la recupera;
   - mensaje nuevo durante la redacción → una sola respuesta;
   - nota de voz → respuesta acorde a la transcripción; proveedor caído → frase `audio_no_entendido`;
   - diagnóstico con el webhook sin suscribir → fila en error → «Arreglar» → fila en verde.
4. Medición documentada en `plan.md`: `pnpm guard:eval` sobre conversaciones reales exportadas antes de pasar ninguna empresa de `shadow` a `on`.
5. Multi-tenancy: una prueba demuestra que la regla de «mismo texto desde 3 números» no cruza empresas.
