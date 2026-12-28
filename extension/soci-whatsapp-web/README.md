# Soci para WhatsApp Web

Extensión de Chrome que trabaja dentro de web.whatsapp.com con los datos de una
marca de Soci: atiende el chat abierto con el agente, envía campañas y muestra
el conocimiento del agente. Guía completa: `docs/extension-whatsapp-web.md`.

## Cargarla

1. En el servidor, la extensión debe estar activada (`WA_WEB_EXT=on`) y la
   empresa debe tener una licencia vigente.
2. En Soci, en Ajustes → Extensión de WhatsApp Web, crea un token para la marca
   y cópialo.
3. Chrome → `chrome://extensions` → activa «Modo de desarrollador» →
   «Cargar descomprimida» → elige esta carpeta.
4. Abre (o recarga) https://web.whatsapp.com y pulsa **Soci**.
5. En **Ajustes** elige el servidor, pega el token y pulsa «Probar conexión»
   (también guarda).

## Licencia

Es por empresa y la administra el proveedor de Soci: tiene puestos (tokens sin
revocar) y vencimiento. Sin licencia vigente, o si el token excede los puestos,
la extensión muestra «Licencia vencida o sin puestos».

## Qué hace

- **Atender:**
  - «Sugerir respuesta» sobre el chat abierto; cada respuesta se puede editar,
    «Usar» o «Usar y enviar».
  - Los archivos que manda el agente se adjuntan y envían con «Enviar archivo»
    (o después del texto con «Usar y enviar»).
  - **Itinerarios:** busca en el catálogo de la marca, abre la vista previa en
    WhatsApp y tú decides «Enviar» o «Cancelar».
  - **Automático en este chat:** apagado de fábrica. Contesta solo los mensajes
    que llegan con el chat abierto, tras una demora al azar. No pisa un
    borrador, no atiende grupos, calla mientras corre una campaña y se apaga si
    el agente pide una persona.
  - El agente no agenda citas en estos chats.
- **Campañas:** se crean e inician en Soci; aquí se ejecutan con «Ejecutar», una
  persona a la vez, con pausas al azar, tope diario y horario. Deja la pestaña
  de WhatsApp Web abierta; si la recargas, se reanuda. Si el contacto está
  guardado con otro nombre, la extensión abre «Información de contacto» para
  comprobar el número antes de enviar.
- **Conocimiento:** lista los sitios, textos y catálogo del agente, permite
  «Agregar sitio web» y «Subir PDF o imagen» (dueño o admin) y «Abrir en Soci».

**Riesgo:** WhatsApp no permite automatizar cuentas normales; el modo automático
y las campañas pueden hacer que bloqueen el número. Escribe solo a quien te dio
su número o ya es cliente.

## Límites

- Solo lee mensajes de texto (no audios ni fotos sin pie).
- Archivos de hasta 45 MB.
- El número del cliente se toma de la cabecera; si el contacto está guardado, el
  chat se identifica por su nombre (dos contactos homónimos comparten historial).
- Si WhatsApp Web cambia su HTML, los selectores están en `content/selectors.js`.
