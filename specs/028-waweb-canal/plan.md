# 028 — Plan

Orden: primero el canal (A–E), luego los files (F–H). Cada fase cierra con su prueba de comportamiento y con el selftest de la extensión en verde.

## A. Transporte por marca y cola de salida (servidor)

- Migración: `brand.whatsapp_transport` (`api` | `web`, por defecto `api`) y tabla `waweb_outbox` (organización, marca, conversación, mensaje, tipo texto/archivo, estado `pendiente|tomado|enviado|fallido`, token que lo tomó, arriendo, intentos, id de WhatsApp al enviar).
- `src/server/inbox/send.ts`: si la marca es `web`, el envío crea el mensaje con estado «por enviar» y una fila en la cola; nunca llama a Meta (excepción si algo lo intenta).
- Ingesta: `POST /api/waweb/inbox` (token de la extensión) con `{waId, chatId (teléfono), fromMe, text, at, media?}`. Usa `ingest` normal con canal `whatsapp` e identidad por teléfono, así cae en el contacto existente (el del historial importado). `wa_message_id = waweb:<id>`. Si `fromMe`, se guarda como saliente (Hans escribió desde el teléfono).
- Turno del agente al ingerir, igual que el webhook de Meta, si la conversación tiene la IA encendida.
- Cola: `POST /api/waweb/outbox/claim` (toma hasta N con arriendo de 2 min) y `POST /api/waweb/outbox/:id` (enviado con id de WhatsApp, o fallido con motivo).
- Prueba: E2E con un cliente HTTP que hace de extensión (ingesta → respuesta del agente en cola → reporte enviado → bandeja muestra «enviado»).

## B. Puente a WhatsApp Web (extensión)

- `content/wa-bridge.js` en el mundo `MAIN` (`"world": "MAIN"` en el manifest): usa `window.require` para `WAWebCollections.Msg.on("add")` y para enviar con `WAWebSendTextMsgChatAction` / `WAWebSendMsgChatAction`. Habla con el content script solo por `window.postMessage` con un canal y forma fijos; el content script valida cada mensaje. El puente no ve el token.
- Filtros: solo chats individuales; sin estados, llamadas ni mensajes del sistema; texto y tipo de archivo.
- Comprobación al arrancar: si faltan módulos, panel «modo pantalla» (H5) y se usa el camino de hoy.
- Prueba: fixture de página con un `require` falso que imita los módulos (como el fixture DOM de hoy) + prueba manual en el WhatsApp de Hans solo con «Hans PRS».

## C. Despacho (extensión)

- El service worker, mientras haya una pestaña de WhatsApp con la extensión, pide la cola cada 5 s (o al recibir un mensaje), toma, envía por el puente con la pausa humana y reporta.
- Panel: «Soci envió N» y errores.
- Prueba: E2E extensión + servidor: respuesta escrita en Soci web llega al chat del fixture.

## D. Interruptor único y bandeja

- «Automático en este chat» = `conversation.ai_enabled` cuando la marca es `web`.
- Bandeja: conversaciones de marca `web` con su estado de envío y el aviso «extensión desconectada» (último pedido de cola > 1 min).
- La ruta de espejo (`reply`) queda para marcas `api` (modo solo extensión sobre un número que no es el de la API).

## E. Carga del historial en staging

- Script `scripts/wa-import-respaldo.mjs`: lee `conversaciones/*/chat.txt` del respaldo (sin «Personal y familia») y lo sube con `POST /api/settings/import/whatsapp` a la marca Vibe de staging. Idempotente (`import:<tel>:<id>`).

## E2. Etiqueta de relación

- Campo `contact.relation` (enum de H9, nulo = sin etiqueta) + selector en la ficha del contacto y filtro en Bandeja/Contactos.
- `src/server/ai/prompts.ts`: el trato sale de la etiqueta. `conflicto`, `amigo` y `bloqueado` cortan el turno antes del LLM (regla determinista, como 020): avisan a Hans o no responden. `postulante` usa respuesta fija. `difusor` solo pasa al LLM si el mensaje es una pregunta.
- La fase E carga `relaciones.json` del respaldo a los contactos de staging.
- Prueba: un mensaje por etiqueta; las que cortan no llaman al LLM (contador del ai-mock en 0).

## F. File del cliente (servidor y UI)

- Tabla `client_file` por contacto: `empresa`, `rubro`, `trato` (1–4), `resumen`, `trabajos` (lista: título, estado, fechas), `pendientes`, `accesos` (lista: etiqueta y ruta en Sword, sin valores), `notas`, `fuente` (`generado|editado`), fechas.
- UI en la ficha del contacto (pestaña «File»), editable. Exportar JSON (H8).

## G. Generar los files

- Script `scripts/client-files.mjs`: toma la lista aprobada por Hans, lee cada chat del respaldo, **tacha secretos** (contraseñas, claves, tokens, CBU/CCI/números de cuenta, códigos) y pide al LLM (OpenRouter de staging) el file en JSON estricto, con reintento y extracción robusta. Sube a la marca Vibe de staging como `generado`.
- Hans revisa y corrige en Soci web.

## H. El agente lee el file

- `src/server/ai/prompts.ts`: si el contacto tiene file, se agrega su resumen, trato y trabajos en curso (no notas internas ni accesos).
- Prueba con el modelo real: 6 preguntas por 3 perfiles de trato; la respuesta usa el trato correcto y no inventa trabajos.

## Riesgos

- WhatsApp cambia sus módulos internos → H5 (modo pantalla) y la prueba de humo al arrancar.
- Bloqueo del número: el canal solo responde a quien escribe; los envíos nuevos siguen por campañas con tope.
- Dos pestañas o dos computadoras: el arriendo de la cola evita dobles envíos; los puestos de licencia limitan tokens.
- Datos de clientes al LLM para generar files: se tachan secretos antes y se usa el proveedor de Hans.

## Estado (2026-12-30)

- En staging: commits `89e4d7e`, `a40f039`, `f39ab9b` y `2992825`. File del cliente generado en staging para 38/38 contactos; la empresa Vibe usa la llave de Anthropic de Hans con `claude-haiku-5-5`.

- A, B, C, E2: hechos. `pnpm test:waweb-canal` 48/48; extensión 161/161.
- E: `scripts/wa-import-respaldo.mjs` (tacha secretos, sin «Personal y familia», IA apagada, etiqueta de relación). Probado en local: 48 chats, 32 236 mensajes, 44 etiquetas; repetirlo no duplica. Tres números etiquetados no están en el respaldo.
- F: `GET/PUT /api/contacts/:id/client-file` (+ `?download=1` en JSON); rechaza contraseñas y números de cuenta (422). Panel «File del cliente» en la ficha. Se quitó `trato` del file: lo da la etiqueta de relación.
- G: lo genera el servidor (`POST /api/contacts/:id/client-file/generate`, solo dueño o admin) desde el historial ya en Soci, tachado otra vez; `scripts/client-files.mjs` lo corre por lote (`/api/contacts?relations=`). No pisa un file editado. Sin modelo real en local: degrada a 502 sin colgarse.
- H: `renderClientFile` entra al prompt (empresa, resumen, trabajos, pendientes; nunca notas ni accesos).
- Falta: D (interruptor por chat en la extensión conectado a `conversation.ai_enabled`, aviso «extensión desconectada»), prueba en vivo con «Hans PRS», medir H con el modelo real. La llave OpenRouter de staging no tiene créditos: las empresas sin llave propia quedan sin IA.
- Producción solo con el OK de Hans.
