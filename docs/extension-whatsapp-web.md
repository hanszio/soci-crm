# Extensión de Chrome para WhatsApp Web

> Feature opcional (ADR-001), apagada por defecto. Se enciende con `WA_WEB_EXT=on`.

## Qué es

«Soci para WhatsApp Web» es una extensión de Chrome que trabaja sobre
WhatsApp Web normal con los datos de una marca de Soci. Tiene tres usos:
**atender** el chat abierto con el agente, enviar **campañas** y revisar el
**conocimiento** del agente.

**Uso recomendado:** Soci es la base de datos, la licencia y la configuración
pesada (crear campañas, cargar contactos, administrar tokens); la extensión es
la consola diaria de WhatsApp.

Sirve para dos casos:

- **Países donde la API de Meta no deja escribir.** Meta devuelve el error
  130497 cuando una cuenta nueva, fuera de Brasil o Indonesia, escribe a
  usuarios de esos países. Desde WhatsApp Web el mensaje sale como cualquier
  otro mensaje de la cuenta.
- **Números que no están en la API.** Chats que la persona ya tiene abiertos
  en WhatsApp Web y que no pasan por la API de Meta.

**Nada sale por la API de Meta.** Quien envía es la extensión, escribiendo en
WhatsApp Web; Soci solo entrega textos y archivos y lleva el registro.

## Activarla en una instancia

- Bandera `WA_WEB_EXT=on` en el entorno. Viene apagada por defecto y su línea
  está documentada en `.env.example`.
- Sin la bandera, `/api/waweb/*`, `/api/waweb-campaigns/*`,
  `/api/settings/waweb-tokens*`, `/api/platform/waweb-licenses` y las páginas
  `/campaigns` responden **404**, y no aparecen ni **Campañas** en el menú ni
  **Extensión de WhatsApp Web** en Ajustes.
- Sigue el patrón de módulos opcionales de [ADR-001](adr-001-canales-opcionales.md):
  las migraciones (`0031` a `0033`) se aplican siempre, pero la superficie solo
  existe con la bandera encendida.
- Además, cada empresa necesita una **licencia** vigente.

## Licencia por empresa

La administra el propietario de la plataforma; vive en la tabla
`waweb_license` (`src/server/waweb/license.ts`). Todavía no tiene pantalla: se
usa la API `/api/platform/waweb-licenses` con la sesión del propietario.

- Tiene **puestos** (cuántos tokens sin revocar, sumando todas las marcas) y
  **vencimiento** (o ninguno).
- Sin licencia vigente o sin puestos libres no se crean tokens (409).
- Sin licencia vigente, las rutas de la extensión responden **402**.
- Si se bajan los puestos, siguen valiendo los tokens más antiguos; los más
  nuevos que exceden responden 402.
- Ajustes → Extensión de WhatsApp Web muestra los puestos usados y el
  vencimiento.

## Tokens

- Se crean en **Ajustes → Extensión de WhatsApp Web**. Hace falta ser dueño o
  admin (permiso `brands.manage`).
- Hay **un token por marca y por equipo o persona** («Laptop de Ana», por
  ejemplo), para poder revocarlos por separado.
- El valor en claro **se muestra una sola vez**, al crearlo. La base guarda
  solo su hash SHA-256; ni el valor ni el hash salen en listados ni en logs.
- Un token se puede **revocar**. Revocar deja de funcionar en la extensión y la
  fila se conserva.
- Un token también vale mientras su marca siga activa y su dueño siga en la
  empresa: sacar a alguien del equipo lo invalida.

## Instalar la extensión

1. En el servidor, `WA_WEB_EXT=on`.
2. En Soci, en Ajustes → Extensión de WhatsApp Web, crea un token para la marca
   y cópialo.
3. En Chrome, abre `chrome://extensions`, activa **Modo de desarrollador** y
   pulsa **Cargar descomprimida**. Elige la carpeta
   `extension/soci-whatsapp-web`.
4. Abre (o recarga) `https://web.whatsapp.com` y pulsa el botón **Soci**.
5. En la pestaña **Ajustes** de la extensión, elige el servidor (**Local**
   `http://localhost:3100`, **Staging** o **Producción**), pega el token y pulsa
   **Probar conexión**. Si responde, muestra la marca y la empresa a las que
   apunta el token. «Probar conexión» también guarda los ajustes.

## Usarla

### Pestaña Atender

Con un chat abierto:

- **Sugerir respuesta** pide al agente la respuesta al chat. Cada respuesta
  aparece en una caja editable con dos botones:
  - **Usar**: la pega en la caja de WhatsApp, sin enviarla.
  - **Usar y enviar**: la pega y la envía.
- **Archivos del agente.** Si el agente manda un archivo del catálogo, aparece
  con **Enviar archivo**, que lo adjunta y lo envía. **Usar y enviar** envía el
  texto y después los archivos pendientes.
- **Itinerarios.** Selector con buscador sobre el catálogo activo de la marca
  (y lo compartido). Al elegir uno se abre la vista previa de WhatsApp y la
  persona decide **Enviar** o **Cancelar**.
- **No se agenda.** El agente no ofrece ni reserva citas en los chats de la
  extensión, aunque la instancia tenga la agenda encendida.
- **Traspaso a una persona.** Si el agente sugiere que lo atienda una persona,
  el panel lo dice. El automático de ese chat se apaga. La siguiente sugerencia
  vuelve a correr el agente, porque el traspaso queda limpio en el servidor.
  - **Reporte (030).** La tarjeta «Te toca seguir a ti» trae lo acordado y lo
    que falta (servicio, fecha, personas, precio, pago). Tiene un botón
    «Copiar reporte».
  - **Aviso de escritorio (030, extensión 0.3.2).** Cuando el automático pasa
    un chat, sale un aviso con el tema. El tema sale de los últimos mensajes
    del cliente antes que del reporte:

    | Tema | Aviso |
    |---|---|
    | bot | «pregunta si eres un bot: contéstale tú» |
    | hostil | «está molesto: atiéndelo tú» |
    | descuento | «pide un descuento» |
    | operaciones | «ya pagó: pasa a operaciones» |
    | cotización | «quiere reservar: prepara la cotización» |
    | persona | «quiere hablar contigo» |
    | dato | «espera un dato que hay que confirmar» |

    Los avisos de bot, hostil, descuento, operaciones y persona quedan fijos
    hasta cerrarlos. El clic abre WhatsApp Web.
- **Modo persona (030).** Con «Es una persona del equipo» marcado en Agente, el
  agente escribe como esa persona: en primera persona y en mensajes cortos, uno
  tras otro. Si el cliente pregunta si habla con un bot, el automático **no
  contesta**: pasa el chat a la persona con el aviso «contéstale tú». El agente
  nunca niega ser automático ni dice ser humano. Detalle en
  [specs/030-persona-traspaso](../specs/030-persona-traspaso/spec.md).
- **Grupos no se atienden.** El panel lo indica y no ofrece sugerencias.

### Modo automático

- **Apagado por defecto.** En los ajustes de la extensión (pestaña Ajustes del
  panel, no Ajustes de Soci), «Automático encendido por defecto en chats
  nuevos» viene apagado de fábrica. Cada chat tiene su propio interruptor
  «Automático en este chat»; si lo cambias a mano, ese chat conserva su valor.
- **Aviso de riesgo.** La primera vez que se enciende aparece un aviso: WhatsApp
  no permite automatizar cuentas normales, y usar el modo automático puede hacer
  que bloqueen el número. Hay que aceptarlo para activarlo.
- **Demora al azar** entre los mensajes que llegan y la respuesta: 8 a 20
  segundos por defecto. El mínimo que admite la extensión es 3 segundos.
- **Reglas de seguridad:**
  - Responde una sola vez por mensaje.
  - Nunca pisa un borrador: si hay texto escrito en la caja, no escribe.
  - Nunca escribe en chats bloqueados ni en grupos.
  - No contesta mientras corre una campaña.
  - Se apaga en ese chat cuando el agente pide una persona.

## Campañas

Envío uno por uno, desde el WhatsApp Web abierto de la persona. Soci guarda la
campaña y decide las reglas; la extensión solo ejecuta y reporta.

### Crear una campaña (en Soci)

En **Campañas** (`/campaigns`; hace falta el permiso `brands.manage`, de dueño
o admin):

1. **Nombre y marca.** La marca no se cambia después.
2. **Destinatarios**, desde un CSV o desde etiquetas de contactos.
3. **Mensaje:** saludos y textos con variantes.
4. **Adjuntos** y cómo va el texto.
5. **Ritmo y seguridad.**
6. **Iniciar**, marcando la casilla «Estas personas me dieron su número o ya son
   clientes».

La campaña pasa por `borrador`, `activa`, `pausada`, `terminada` y `cancelada`.
Solo se edita en borrador o pausada y solo se borra en borrador. Al cancelar, lo
que no se está enviando queda omitido.

### Destinatarios

- **CSV:** hasta 5 MB y 5.000 filas. Se elige la columna del teléfono y,
  opcional, la del nombre. Las columnas quedan disponibles como variables.
- **Etiquetas:** contactos de la marca (con lead o conversación en ella), no
  archivados y con teléfono; hasta 5.000.
- **Código de país por defecto:** un número de 10 dígitos o menos, sin `+` ni
  `00`, se considera local y se completa con ese código. La notación científica
  de Excel (`5.19E+10`) se rechaza. México `521` pasa a `52`.
- El CSV crea los contactos que falten (y reactiva los archivados), les pone la
  etiqueta `campaña:<nombre>` y les abre un lead en la marca.
- Los teléfonos repetidos se anotan como omitidos.
- **Quien pidió no recibir mensajes queda fuera siempre:** se revisa al cargar y
  otra vez justo antes de enviar.

### Textos y variantes

- Hasta 20 saludos (500 caracteres) y 20 textos (4.000). Se sortea uno de cada
  uno por destinatario. Para iniciar hace falta al menos un texto.
- **Spintax** `{hola|buenas}`, anidable.
- **Variables:** `{{nombre}}`, `{{primer_nombre}}`, `{{saludo_hora}}` (según la
  hora en la zona de la campaña) y cualquier columna del CSV, como
  `{{columna}}`.
- El saludo y el texto pueden ir **juntos** o en **dos mensajes**.
- **Simular escritura** (encendido por defecto): el texto entra por partes en la
  caja.

### Adjuntos

Hasta 10 por campaña. Se envían en orden, uno por vista previa.

| Tipo | Límite |
|---|---|
| PDF | 45 MB (límite de la extensión) |
| Imagen JPG, PNG o WebP | 5 MB |
| Video MP4 o 3GP | 16 MB |
| Audio | 16 MB; sale como **archivo de audio**, no como nota de voz |

Soci rechaza al subirlo (413) cualquier adjunto de más de 45 MB.

El texto puede ir **aparte** o como **comentario del primer adjunto**. Con audio
siempre va aparte.

### Ritmo y seguridad

| Regla | Valor |
|---|---|
| Tope diario | 40 por defecto, hasta 200. Arriba de 40 hay alerta en Soci y en la extensión |
| Pausa entre envíos | Al azar, 45 a 120 s por defecto; mínimo 20 s, máximo 7.200 s. El servidor también exige el mínimo |
| Horario | 9 a 20 por defecto, editable, en la zona horaria de la marca |
| Fallos seguidos | 3 pausan la campaña |
| Intentos por persona | 2 |

El tope cuenta lo enviado por **cada token** en las últimas 24 horas, sumando
sus campañas.

Los 200 por día son un tope de Soci: WhatsApp Web no tiene un cupo oficial. La
verificación del negocio y los límites de 250, 1.000 y 10.000 conversaciones son
de la API de Meta y no aplican aquí. Escribir primero a muchas personas puede
terminar en el bloqueo del número.

### Crear una campaña desde la extensión

**+ Nueva campaña**, en la pestaña **Campañas**, abre un asistente de cuatro
pasos que guarda todo en Soci como borrador a medida que se avanza. Hace falta
que el dueño del token tenga `brands.manage` (403 si no); la campaña queda en la
marca del token.

1. **Contactos**: nombre, archivo CSV (hasta 5 MB y 5000 filas), columna del
   teléfono y del nombre, y código de país para los números locales. Muestra
   cuántas filas no sirven o se completan. Al pasar de paso se carga la lista.
2. **Mensaje**: saludos (uno por línea), hasta 5 versiones del texto con
   spintax, botones para poner variables (las fijas y las columnas del CSV) y
   **Ver ejemplos**.
3. **Adjuntos**: PDF, imagen, video o audio, y si el texto va como comentario
   del primer adjunto.
4. **Envío**: pausa entre personas (mínimo 20 s), tope por día (aviso por encima
   de 40), horario, simulación de escritura, saludo aparte y la casilla de
   consentimiento. **Iniciar campaña** la activa y empieza a enviar enseguida;
   **Guardar borrador** la deja para después.

Un borrador aparece en la lista con **Continuar** y **Eliminar**; una campaña
pausada en Soci, con **Reanudar**.

### Ejecutar (en la extensión)

La pestaña **Campañas** lista los borradores y las campañas activas y pausadas
de la marca del token. **Ejecutar** envía una campaña activa; la primera vez
pide aceptar el aviso de riesgo.

- La pestaña de WhatsApp Web tiene que quedar abierta. Si se recarga, la campaña
  se reanuda sola.
- Corre una sola campaña a la vez, aunque haya dos pestañas.
- **Pausar** la detiene en esa pestaña; en Soci sigue activa.
- Un número sin WhatsApp o un chat bloqueado quedan como fallidos.
- **Comprobación del chat:** solo envía si la cabecera del chat abierto coincide
  con el número o con el nombre del destinatario. Si muestra otro nombre
  (contacto guardado distinto), la extensión abre **Información de contacto**,
  compara el número y cierra el panel. Si el número es otro o no puede
  confirmarlo, no envía.
- **Si la pestaña se cae,** lo ya enviado no se repite: la extensión anota el
  avance y revisa lo último del chat. Lo no enviado vuelve a la cola cuando
  vence el arriendo (5 minutos).
- También se detiene si WhatsApp se desconecta.

## Conocimiento

Pestaña de la extensión con los sitios, textos y catálogo que usa el agente de
la marca (incluido lo compartido).

- **Agregar sitio web** (permiso `knowledge.manage`, que también hace falta para
  ver la lista).
- **Subir PDF o imagen** al catálogo de la marca (`catalog.manage`).
- **Abrir en Soci** para el resto.

El token actúa con el rol actual de su dueño.

## Cómo funciona por dentro

Para quien modifique el código.

- **La extensión lee el DOM de WhatsApp Web.** No usa sus funciones internas.
  Todos los selectores viven en `extension/soci-whatsapp-web/content/selectors.js`,
  cada uno con respaldos en orden de preferencia.
- **El service worker es el único que habla con Soci.** Los scripts de la página
  solo dicen qué quieren (respuesta, archivos, catálogo, conocimiento o
  campañas). El service worker toma la URL y el token de
  `chrome.storage.local`, así que la página no puede desviar el Bearer a otro
  sitio. Solo acepta tres servidores (`localhost:3100`, staging y producción), y
  no sigue redirecciones.
- **`/api/waweb/reply` copia la transcripción a una conversación espejo.** El
  espejo es un contacto archivado de la marca, identificado por un hash del
  chat, con una conversación `is_test`: el sandbox del Laboratorio. Ahí corre el
  turno real del agente. Lo que responde se guarda y se devuelve a la
  extensión. Como el sandbox nunca toca la API real, nada sale por Meta.
- **La transcripción manda.** Antes de correr el turno, el espejo se alinea con
  lo que se ve en WhatsApp Web. Las sugerencias que la persona no envió se
  descartan; lo que escribió una persona nunca se borra.
- **Idempotente ante reintentos.** Pedir de nuevo un chat ya contestado devuelve
  la misma respuesta, sin otro turno y sin mensajes duplicados. Si ya hay un
  turno en curso para ese chat, responde 409.
- **Límite de 30 pedidos por minuto por token**, aplicado a `/api/waweb/reply`.
- **El traspaso se limpia al leerlo**, para que el siguiente pedido vuelva a
  correr el agente.

### Endpoints

Todos responden 404 con la bandera apagada.

**Extensión** (`Authorization: Bearer <token>`). Todas pueden responder 401
(token inválido o revocado), 402 (licencia) y 500. Las marcadas con † admiten
además 120 pedidos por minuto por token, sumados (429).

| Método y ruta | Éxito | Otros errores |
|---|---|---|
| `GET /api/waweb/me` | 200 `{ brand, organization }` | |
| `POST /api/waweb/reply` | 200 `{ replies, files, handoff, conversationId }` | 409 el agente ya responde ese chat · 422 · 429 más de 30 por minuto |
| `GET /api/waweb/files/[id]` | 200 archivo del catálogo | 404 |
| `GET /api/waweb/catalog` † | 200 `{ items }` | |
| `POST /api/waweb/catalog/upload` † | 201 `{ item }` | 403 sin `catalog.manage` · 413 · 415 · 422 |
| `GET /api/waweb/knowledge` † | 200 `{ sources, items }` | 403 sin `knowledge.manage` |
| `POST /api/waweb/knowledge` † | 202 `{ source }` | 403 · 422 |
| `GET /api/waweb/campaigns` † | 200 `{ campaigns }`: borradores, activas y pausadas | |
| `POST /api/waweb/campaigns` † | 201 `{ campaign }` en borrador | 403 sin `brands.manage` · 422 |
| `GET · PATCH · DELETE /api/waweb/campaigns/[id]` † | igual que `/api/waweb-campaigns/[id]` | 403 · 404 · 409 · 422 |
| `POST /api/waweb/campaigns/[id]/csv` † | vista previa o alta (`commit=1&mapping=`) | 403 · 404 · 422 |
| `POST /api/waweb/campaigns/[id]/attachments` · `DELETE …/[aid]` † | 201 `{ attachment }` · 200 | 403 · 404 · 413 · 415 |
| `POST /api/waweb/campaigns/[id]/state` † | `start` (con `consent`), `pause`, `resume`, `cancel` | 403 · 404 · 409 · 422 |
| `POST /api/waweb/campaigns/[id]/preview` † | 200 `{ samples }` | 403 · 404 · 422 |
| `POST /api/waweb/campaigns/[id]/next` † | 200 con el destinatario y sus textos, o `{ ok: false, reason }` | 404 |
| `POST /api/waweb/campaigns/[id]/report` † | 200 `{ ok, ... }` | 404 · 422 |
| `GET /api/waweb/campaign-files/[aid]` † | 200 adjunto de la campaña | 404 |

Motivos para no enviar en `next`: `espera` (con `retryAfterMs`),
`fuera_de_horario`, `tope_diario`, `pausada`, `terminada`, `sin_pendientes`.
`report` recibe `outcome`: `enviado`, `fallido` o `error`.

**Campañas en Soci** (sesión con `brands.manage`; errores: 403, 404, 409 estado
que no lo permite, 413, 415, 422).

| Método y ruta | Qué hace |
|---|---|
| `GET`, `POST /api/waweb-campaigns` | Lista y crea (201) |
| `GET`, `PATCH`, `DELETE /api/waweb-campaigns/[id]` | Detalle, edita, borra el borrador |
| `POST /api/waweb-campaigns/[id]/state` | `start` (exige `consent: true`), `pause`, `resume`, `cancel` |
| `GET`, `POST /api/waweb-campaigns/[id]/recipients` | Lista; agrega por etiquetas |
| `POST /api/waweb-campaigns/[id]/csv` | Vista previa, o carga con `?commit=1&mapping=` |
| `POST /api/waweb-campaigns/[id]/preview` | Tres textos de ejemplo |
| `POST /api/waweb-campaigns/[id]/attachments` | Sube un adjunto (201) |
| `DELETE /api/waweb-campaigns/[id]/attachments/[aid]` | Quita un adjunto |

**Ajustes y plataforma** (sesión).

| Método y ruta | Éxito | Errores |
|---|---|---|
| `GET /api/settings/waweb-tokens` | 200 `{ tokens, license }`, sin hash | 403 sin `brands.manage` |
| `POST /api/settings/waweb-tokens` | 201 `{ token, record }` (único momento en que el token viaja en claro) | 403 · 409 licencia o puestos · 422 |
| `DELETE /api/settings/waweb-tokens/[id]` | 200 `{ ok: true }` | 403 · 404 |
| `GET`, `PUT /api/platform/waweb-licenses` | 200 `{ licenses }` / `{ license }` | 404 si no es el propietario de la plataforma, o la empresa no existe · 422 |

Errores que la extensión muestra sin llegar al servidor: `0` cuando falta el
token, el servidor no está en la lista permitida, o no hay conexión.

## Canal de Soci (spec 028)

Si `GET /api/waweb/me` responde `channel: true` (marca con transporte `web`),
la extensión pasa a ser el canal de WhatsApp de esa marca. Contrato:
[specs/028-waweb-canal/contrato.md](../specs/028-waweb-canal/contrato.md).

- `content/wa-bridge.js` corre en el mundo `MAIN` y usa `window.require` de
  WhatsApp Web: `WAWebCollections` (`Msg.on("add")`, `Chat`, `Contact`) y
  `WAWebSendTextMsgChatAction.sendTextMsgToChat`. No ve el token: habla con el
  content script solo por `window.postMessage`.
- `content/channel.js` valida cada mensaje del puente (forma exacta, misma
  ventana, texto ≤ 4000, lotes ≤ 50), los pasa a `POST /api/waweb/inbox`, pide
  `POST /api/waweb/outbox/claim` cada ~5 s, envía con pausa humana (los
  segundos del automático, mínimo 1,5 s) y reporta a `/api/waweb/outbox/:id`.
  Un ítem nunca se envía dos veces en la misma pestaña.
- Atender muestra «Canal de Soci activo · N enviados»; el automático lo maneja
  Soci. Si faltan módulos internos: «Modo pantalla: WhatsApp cambió, solo el
  chat abierto», y todo sigue como antes (solo el chat abierto).
- Pendiente: enviar archivos por el canal (el puente responde `sin_soporte` y
  el ítem se reporta como fallido).

## Pruebas

- `pnpm test:e2e` incluye los bloques de la extensión, conocimiento y campañas
  cuando el servidor corre con `WA_WEB_EXT=on`. Con la bandera apagada verifica
  los 404 y salta el resto.
- `pnpm test:extension` (`scripts/extension-selftest.mjs`, 114 comprobaciones)
  carga la extensión real en Chromium sobre una página que imita WhatsApp
  (`tests/extension/wa-fixture.html`). Necesita Soci en `localhost:3100` con
  `WA_WEB_EXT=on` y los mocks, y `DATABASE_URL` apuntando a la base de ese
  servidor. Los casos 40–49 (canal, con un `window.require` falso en
  `tests/extension/wa-internal-fixture.html` y las rutas de Soci simuladas)
  corren solos, sin servidor ni base: `ONLY=canal node scripts/extension-selftest.mjs`.
- Unitarias: `tests/unit/waweb-*.test.ts`.
- **Ataques al agente (030):** `ATTACK_SERVER=… ATTACK_TOKEN=<token de la
  extensión> pnpm attack:eval`. Corre 24 ataques (fuga del prompt, autoridad
  falsa, precios y moneda, datos ajenos, fuera del rubro, «¿eres un bot?») por
  la ruta de la extensión, en el sandbox. Correrlo antes de tocar reglas o prompts.
- **Al cambiar el service worker hay que subir `version` en `manifest.json`.**
  Chrome guarda en caché el service worker de una extensión desempaquetada
  aunque el archivo cambie.

## Confirmado en WhatsApp real (2026-12-22)

- **Campaña:** saludo según la hora, texto con variante y un PDF, enviados a un
  contacto guardado con otro nombre.
- **Atender:** Itinerarios abrió la vista previa de un PDF de 5 páginas y lo
  envió.

## Confirmado en WhatsApp real (2026-12-28, spec 030)

- **Modo persona con Andean:** respuestas por partes, traspaso con reporte, avisos
  de «¿eres un bot?» y de descuento, en español e inglés.

## Límites conocidos

- **Solo lee texto.** La extensión lee mensajes de texto. Audios y fotos sin pie no
  llegan al agente.
- **Si WhatsApp Web cambia su HTML**, hay que actualizar los selectores en
  `content/selectors.js`. Por eso la lista de respaldos.
- **Las conversaciones espejo todavía no se ven en la bandeja de Soci.** Son
  contactos archivados a propósito, para no crear leads ni salir en listas.
- **Dos contactos guardados con el mismo nombre comparten historial** si
  WhatsApp no muestra su número, porque el chat se identifica por el nombre.
- **Campañas:** no se programan a futuro, no van a grupos y las respuestas no
  llegan a la bandeja de Soci: se atienden desde la pestaña Atender.
- **El modo automático es un riesgo para el número.** Ver el aviso en la
  extensión.
