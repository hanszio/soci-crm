# 028 — Contrato entre la extensión y Soci (canal WhatsApp Web)

Fijo para que la extensión (fases B y C) y el servidor (fase A) se construyan en paralelo. Cualquier cambio se anota aquí primero.

## Servidor (autenticación: `Authorization: Bearer soci_wwt_…`, como el resto de `/api/waweb/*`)

### `GET /api/waweb/me` (ya existe)

Agrega `channel: boolean`: `true` si la marca del token tiene transporte `web`. Con `false` la extensión sigue en el modo de hoy (espejo, sugerir) y no llama a `inbox` ni a `outbox`.

### `POST /api/waweb/inbox`

Cuerpo, hasta 50 mensajes:

```json
{ "messages": [ {
  "waId": "false_51999888777@c.us_3EB0…",
  "chatId": "51999888777@c.us",
  "phone": "+51999888777",
  "name": "Nombre del contacto o null",
  "fromMe": false,
  "type": "text",
  "text": "hola",
  "at": 1798080000
} ] }
```

- `waId`: id serializado del mensaje de WhatsApp (`msg.id._serialized`). Soci lo guarda como `waweb:<waId>` (idempotente).
- `chatId`: `chat.id._serialized`, `@c.us` o `@lid`. Los grupos (`@g.us`), `status@broadcast` y los boletines no se mandan.
- `phone`: E.164 si se conoce (en `@c.us` sale del id; en `@lid`, de `contact.phoneNumber` si WhatsApp lo da), si no `null`.
- `type`: `text | image | video | audio | document | sticker | other`. Para lo que no es texto, `text` es el pie o `null`.
- `fromMe: true`: Hans lo escribió desde el teléfono o desde WhatsApp Web a mano. **Los mensajes que envió la propia extensión por la cola no se mandan aquí.**
- `at`: segundos Unix (`msg.t`).

Respuesta `200 {"accepted": n, "duplicated": n, "skipped": n}`. `409 {"error":{"code":"not_channel"}}` si la marca no es `web`.

### `POST /api/waweb/outbox/claim`

Cuerpo `{"max": 3}` (1–5). Respuesta:

```json
{ "leaseMs": 120000, "items": [ {
  "id": "wob_…",
  "chatId": "51999888777@c.us",
  "phone": "+51999888777",
  "type": "text",
  "text": "lo veo y te aviso",
  "file": null
} ] }
```

- `chatId` puede ser `null` (contacto que nunca escribió por la extensión): la extensión arma el chat desde `phone`.
- `type: "file"`: `file = {"id": "wob_…", "fileName": "…", "mimeType": "…"}` y `text` es el pie. El archivo se baja de `GET /api/waweb/outbox/:id/file`.
- Lo tomado y no reportado vuelve a la cola al vencer el arriendo.

### `POST /api/waweb/outbox/:id`

`{"status": "sent", "waId": "true_51999888777@c.us_3EB0…"}` o `{"status": "failed", "reason": "texto corto"}`. Idempotente. `409` si el arriendo es de otro token.

## Extensión: puente en el mundo `MAIN`

`content/wa-bridge.js`, declarado en el manifest con `"world": "MAIN"`. Usa `window.require` de WhatsApp Web. No ve el token ni habla con Soci; solo con el content script por `window.postMessage`:

| De → a | Mensaje |
|---|---|
| puente → content | `{source:"soci-bridge", type:"ready", ok, missing:[nombres de módulo]}` |
| puente → content | `{source:"soci-bridge", type:"msg", payload:<mensaje como en inbox>}` |
| content → puente | `{source:"soci-content", type:"send", reqId, payload:{chatId, phone, text}}` |
| content → puente | `{source:"soci-content", type:"sendFile", reqId, payload:{chatId, phone, fileName, mimeType, base64, caption}}` |
| puente → content | `{source:"soci-bridge", type:"sent", reqId, ok, waId?, error?}` |
| content → puente | `{source:"soci-content", type:"hello"}` — agregado en la fase B (solo extensión, el servidor no cambia): el puente repite su `ready`, por si el content script empezó a escuchar después del anuncio |

Errores de `sent` que usa el puente: `chat_no_encontrado`, `no_individual`, `pedido_invalido`, `puente_no_listo`, `sin_respuesta`, `sin_confirmacion`, `sin_soporte` (archivos, todavía), `whatsapp: …`.

El content script ignora todo lo que no tenga exactamente esa forma, y valida tipos y tamaños antes de reenviarlo al service worker.
