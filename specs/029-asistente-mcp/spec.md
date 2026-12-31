# 029 — Asistente personal por MCP

**Estado (2026-12-30):** commit `4b2eaf1`, desplegado en staging con `ASISTENTE_MCP=on`.
La ruta responde 401 sin token. Self-test local 26/26. Falta la prueba con Hermes real.

## Objetivo

El dueño maneja sus chats de WhatsApp Web hablando con un agente propio
(Hermes en Android, Mac o VPS, u otro cliente MCP): «escríbele a Herminia que
me yapee lo de la billetera». El agente lee el chat, redacta con el estilo del
dueño y envía por la extensión, como se hizo a mano el 2026-12-24.

## Decisiones (del dueño, 2026-12-24)

- Hermes corre en Android, Mac y VPS → el puente vive en Soci (HTTP), no en la Mac.
- Envío: directo solo a contactos marcados; al resto, confirmación.
- Alcance: todo menos familia. Se agrega la relación `familia` (y `bloqueado`
  queda igual de oculto).
- Construido en Soci para la empresa Vibe, detrás de bandera.

## Diseño

- Ruta `/api/waweb/asistente`: MCP Streamable HTTP sin sesión
  (`@modelcontextprotocol/sdk` 1.32, `WebStandardStreamableHTTPServerTransport`,
  respuestas JSON). Bandera `ASISTENTE_MCP` encima de `WA_WEB_EXT`.
- Auth: token de la extensión (`soci_wwt_…`) de un dueño o admin
  (`brands.manage`), limitado a la marca del token; 60 pedidos/min.
- Envío: `sendText` → `waweb_outbox` → la extensión lo toma (028). Nada nuevo
  en la extensión.
- Confirmación en el servidor: `assistant_draft` (pendiente → enviado o
  descartado, vence a 15 min, update condicional = una sola salida).
- `contact.assistant_direct` (bool) habilita el envío sin confirmar; se marca
  en la ficha.
- Privacidad: secretos tachados con `redactSecrets` en todo lo que sale hacia
  el agente externo y hacia el modelo; teléfonos solo con 4 dígitos.
- Redacción: `chatText` con ejemplos de lo que el dueño escribió a mano,
  trato por relación, file del cliente y los últimos 20 mensajes.

## Fuera de alcance

- Escribir a números que no están en Soci, enviar archivos, grupos.
- Confirmación fuera del agente (p. ej. botón en Soci).
- Hermes mismo: su instalación y voz son del dueño.

## Verificación

- `tests/unit/assistant-mcp.test.ts` (política, familia, limpieza del borrador, prompt).
- `scripts/asistente-selftest.mjs` contra la app viva: 26 comprobaciones.
- Interruptor de la ficha probado en navegador (guarda, persiste, se oculta con familia).

## Pendiente

- Hecho: despliegue a staging con `ASISTENTE_MCP=on` (commit `4b2eaf1`).
- Hans crea en staging el token «Hermes» con su cuenta de dueño y lo configura en
  Hermes (Android, Mac y VPS).
- Comprobar que la marca Vibe de staging tiene transporte `web`; con `api` el
  asistente lee pero no envía.
- Marcar en las fichas «Envío directo» (contactos de confianza) y «Familia
  (privado)».
- Prueba en vivo con Hermes y la extensión sobre el chat «Hans PRS».
- Medir la redacción con el modelo real (Haiku 5.5; local usa el mock).
- Producción solo con el OK de Hans.
