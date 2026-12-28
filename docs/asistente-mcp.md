# Asistente personal por MCP (029)

Un agente que te escucha (Hermes, Claude, u otro cliente MCP) puede leer tus
chats de WhatsApp Web, redactar con tu estilo y enviar mensajes por la
extensión. Soci expone las herramientas; la extensión, con el navegador
abierto, ejecuta los envíos desde la cola que ya usa el canal WhatsApp Web
(028).

```
Tú (voz/texto) → Hermes (Android, Mac o VPS) ──MCP──▶ Soci /api/waweb/asistente
                                                         │ cola waweb_outbox
                                      extensión en WhatsApp Web ◀┘ → WhatsApp
```

## Requisitos

- Banderas `WA_WEB_EXT=on` y `ASISTENTE_MCP=on` en la instancia. Apagado, la
  ruta responde 404.
- La marca atiende por WhatsApp Web (`whatsapp_transport = web`). Con
  transporte `api` el asistente puede leer pero no enviar.
- Un token de la extensión (Ajustes → Extensión de WhatsApp Web) creado por un
  **dueño o admin**. Crea uno aparte con nombre «Hermes» para revocarlo sin
  tocar el de la extensión. El token ocupa un puesto de la licencia.
- La extensión encendida en el navegador para que los envíos salgan. Si está
  apagada, el mensaje queda en cola y `estado_envio` responde
  `extension_conectada: false`.

## Herramientas

| Herramienta | Qué hace |
|---|---|
| `buscar_contacto` | Por nombre o dígitos del teléfono. Devuelve `contacto_id`, relación y envío directo. El teléfono sale solo con los últimos 4 dígitos. |
| `chats_recientes` | Chats con movimiento; `pendientes: true` = el último mensaje es del contacto. |
| `leer_chat` | Últimos mensajes (máx. 60) con contraseñas y números largos tachados. |
| `redactar_mensaje` | Escribe el mensaje con tu estilo a partir de una idea («dile que me yapee»). No envía. |
| `enviar_mensaje` | Con **envío directo** va a la cola; si no, devuelve `requiere_confirmacion` con un `borrador_id`. |
| `confirmar_envio` | Envía el borrador tras tu «sí». Vence a los 15 minutos; dos confirmaciones envían una vez. |
| `descartar_borrador` | Lo descarta. |
| `estado_envio` | `en_cola`, `enviado`, `entregado`, `leido` o `fallido`, y si la extensión está conectada. |

## Reglas

- **Familia y bloqueados no existen** para el asistente: ni los busca, ni los
  lee, ni les escribe. Marca a tu familia con la relación «Familia
  (privado)» en la ficha del contacto; el agente de Soci tampoco les responde.
- **Envío directo** se marca contacto por contacto en la ficha (debajo de
  «Relación»). Sin marcar, todo envío espera confirmación.
- Solo chats individuales de la marca que ya están en Soci (importados o vistos
  por la extensión). Un número nuevo no se puede escribir desde el asistente.
- Lo que se envía queda en la bandeja como mensaje del operador y la extensión
  no lo duplica al verlo en WhatsApp Web.

## Configurar Hermes

En `~/.hermes/.env`:

```bash
SOCI_ASISTENTE_TOKEN=soci_wwt_...   # el token «Hermes»; nunca lo pegues en un chat
```

En `~/.hermes/config.yaml`:

```yaml
mcp_servers:
  soci:
    url: "https://TU-SOCI/api/waweb/asistente"
    headers:
      Authorization: "Bearer ${SOCI_ASISTENTE_TOKEN}"
```

Luego `/reload mcp` dentro de una sesión. Hermes se conecta por Streamable
HTTP, que es el transporte por defecto cuando la entrada tiene `url`.

Si quieres que Hermes pida permiso antes de cualquier herramienta (también las
de lectura), agrega `trust: untrusted`. No hace falta para los envíos: Soci ya
exige la confirmación con el borrador.

En Android, Mac o VPS la configuración es la misma: Soci está en internet y la
extensión del navegador es la que envía.

## Claude u otro cliente

Cualquier cliente MCP con Streamable HTTP y cabeceras sirve. Por ejemplo, en
Claude Code:

```bash
claude mcp add --transport http soci https://TU-SOCI/api/waweb/asistente \
  --header "Authorization: Bearer $SOCI_ASISTENTE_TOKEN"
```

## Probar

```bash
node --env-file=.env scripts/asistente-selftest.mjs [organization_id]
```

Crea una marca de prueba con transporte `web` que ninguna extensión atiende
(nada sale por WhatsApp), conversa con un cliente MCP real y borra todo al
terminar.
