# 028 — WhatsApp Web como canal de Soci, y file del cliente recurrente

Estado: **aprobado e implementado salvo la fase D**; en staging (2026-12-30). Pedido de Hans.

## Qué pidió Hans

1. «Una programación que me permita usar Soci web con la extensión simultáneamente, como también solo la extensión y Soci web independientemente.»
2. «Crear de una vez el *file* de los clientes recurrentes.» Viven en Vibe Life a futuro; por ahora también en Soci.

Decisiones de Hans (2026-12-23):

- La extensión lee todos los chats con los **módulos internos de WhatsApp Web** (no solo la pantalla). Ojo: Rocket es solo de pantalla; los módulos internos ya se usaron en la spec 026 para exportar chats. Comprobado en el WhatsApp de Hans: `window.require("WAWebCollections")` da `Chat` (158) y `Msg`; existen `WAWebSendTextMsgChatAction.sendTextMsgToChat`, `WAWebSendMsgChatAction.addAndSendMsgToChat` y `WAWebChatLoadMessages.loadEarlierMsgs`.
- Prueba real en **staging, empresa Vibe Digital**; producción después con su OK.
- Recurrente = chat individual que no es «Personal y familia», con 30 o más mensajes y actividad en los últimos 12 meses. Hans revisa la lista antes de crear los files.

## Los tres modos

| Modo | Cómo entra y sale WhatsApp | Qué cambia |
|---|---|---|
| Solo Soci web | API de Meta (como hoy) | Nada |
| Solo extensión | La extensión en WhatsApp Web, sin mirar Soci web | Como hoy (sugerir, automático, campañas), pero las conversaciones ya no son espejos de prueba: quedan en Soci como conversaciones reales |
| Juntos | La extensión transporta; Soci web es la bandeja | Lo que llega a WhatsApp aparece en la bandeja de Soci; lo que se responde en Soci web (o el agente) sale por la extensión |

La marca elige su **transporte de WhatsApp**: `api` (Meta) o `web` (extensión). Una marca con transporte `web` nunca llama a Meta: el envío va a una cola que la extensión despacha. Es la misma garantía que el sandbox (`is_test`), ahora por marca.

## Historias

**H1. Todo lo que llega se ve en Soci.** Con la extensión abierta, cada mensaje nuevo de un chat individual (entrante o escrito por Hans desde el teléfono) entra a Soci en la conversación del contacto, identificado por su teléfono: es el **mismo contacto** que el historial importado. Los grupos no entran. Idempotente por el id del mensaje de WhatsApp.

**H2. Responder desde Soci web.** Una respuesta escrita en la bandeja de una conversación de marca `web` queda «por enviar» y la extensión la envía en segundos. Si la extensión está cerrada, la bandeja lo dice («se enviará cuando abras WhatsApp Web») y sale al abrirla. Un mensaje nunca se envía dos veces (cola con arriendo, como las campañas).

**H3. El agente responde solo.** Con la IA encendida en la conversación (el mismo interruptor de Soci web), el agente responde en el servidor al recibir el mensaje, con su ritmo humano (022), y la respuesta sale por la extensión. El interruptor «Automático en este chat» de la extensión pasa a ser ese mismo interruptor.

**H4. Solo la extensión.** Sin abrir Soci web: sugerir, usar, automático y campañas siguen funcionando igual desde el panel.

**H5. Si WhatsApp cambia.** Si los módulos internos no responden, la extensión lo dice en el panel y vuelve al modo pantalla de hoy (solo el chat abierto). No se queda callada.

**H6. File del cliente recurrente.** Cada cliente recurrente tiene en Soci un *file*: empresa y rubro, trato que le da Hans (perfil 1–4 de `voz-hans.md`), trabajos hechos y en curso, pendientes, dónde están sus accesos (solo la referencia a Sword, nunca el valor) y un resumen. Se generan desde los chats importados y Hans los corrige.

**H7. El agente usa el file.** Al responder a un cliente con file, el agente lee su resumen y su trato: le habla como Hans le habla a esa persona y sabe qué trabajos tiene.

**H8. Exportable a Vibe Life.** El file se exporta en un JSON con formato documentado, para importarlo después en Vibe Life.

**H9. Etiqueta de relación.** Cada contacto tiene una etiqueta de relación que pone Hans (la IA solo propone). Manda sobre el trato que usa el agente:

| Etiqueta | Qué hace el agente |
|---|---|
| Cliente formal | Trato 2: de usted |
| Cliente de confianza | Trato 3: de tú, sin jerga |
| Cliente-amigo | Trato 4: de pata, pero serio con plazos, pagos y accesos |
| Proveedor | Formal; no compromete pagos ni pedidos: «lo veo y te confirmo» |
| Proveedor-amigo | De pata; igual no compromete pagos ni pedidos |
| Equipo | Corto y práctico; lo laboral (pagos, horarios) lo ve Hans |
| Conflicto | No conversa (colaborador o cliente en conflicto). Avisa a Hans y no responde nada |
| Amigo (no cliente) | Saludo breve y pasa a Hans; no conversa en su nombre |
| Postulante | Respuesta fija de recepción del CV («lo revisamos y te escribimos»); nada sobre sueldos ni plazos |
| Difusor | Ignora cadenas, links y contenido reenviado; responde solo si hace una pregunta de trabajo (puede volverse cliente) |
| Bloqueado | Nada: ni se lee para el agente ni se responde |

La primera clasificación (47 contactos) la hizo Claude desde el respaldo y la corrigió Hans el 2026-12-24. Queda **fuera del repo** (tiene nombres de clientes), en el respaldo local `relaciones.json`. Se carga en Soci con el historial (fase E).

## Reglas

- Una marca `web` jamás toca la API de Meta: el envío de Soci lanza excepción si lo intenta (no se «arregla»).
- Los secretos no entran al file ni al agente. Antes de resumir un chat se tachan contraseñas, claves, tokens y números de cuenta.
- El chat interno con contraseñas y cuentas bancarias no se usa como conocimiento (regla de 026).
- «Personal y familia» queda fuera de Soci.
- Ritmo y tope contra bloqueo: los mismos de la extensión (pausa mínima, tope diario en envíos que no son respuesta).
- Todo tras la bandera `WA_WEB_EXT` (ya existe); las marcas `api` no cambian.

## Fuera de alcance

- Que la API de Meta y la extensión atiendan el **mismo número** a la vez (coexistencia).
- Grupos.
- Llamadas y estados.
- El link de un solo uso de Sword (`vibe-life/PLAN-SWORD-SOCI.md`).
