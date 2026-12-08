# US — Marcas: varios números en una empresa (023)

Automatizado en `scripts/e2e-selftest.mjs` (`marcasChecks`). Empresa propia, mocks encendidos.
Las marcas 2 y 3 se crean con la ruta de desarrollo `POST /api/dev/brands` (la API de
marcas llega en el paso 7); cada una nace con su `agent_profile`, copia del de la marca
por defecto con otro nombre de agente y otro saludo.

1. La empresa nace con una sola marca, la de por defecto. Se crean «Marca Dos» y «Marca Tres».
2. `PUT /api/settings/whatsapp` con `brandId` conecta `PN-E2E-MARCA-1/2/3`, uno por marca;
   `GET /api/settings/whatsapp` lista los tres números, cada uno en su marca.
3. Camino infeliz: conectar el número de una marca en otra marca de la misma empresa
   responde 409 y ninguna marca pierde su número.
4. Criterio 1 de la spec: un mensaje a cada número abre tres conversaciones distintas; la
   respuesta de cada una sale por el número de su marca (`phoneNumberId` en el buzón del
   mock) y la firma el agente de esa marca.
5. Criterio 2 de la spec: la misma persona escribe a dos números → un contacto, dos
   conversaciones, dos leads; cada tarjeta del tablero abre la conversación de su marca.
6. Un segundo mensaje a uno de los números no crea conversaciones ni leads nuevos.

Sin automatizar todavía: el agente con la información propia de cada marca (paso 6) y los
permisos por marca (paso 7).

## Pantallas (paso 8, revisión en navegador)

1. Ajustes → Marcas (dueño o admin): crear una marca con color, logo, dirección, zona
   horaria y horario. Aparece en la lista como «Sin número» y en el selector de Agente,
   WhatsApp, Plantillas y Agenda.
2. «Conectar número» abre el asistente de WhatsApp sobre esa marca.
3. Embudo con tres marcas: cada tarjeta lleva su distintivo (tres colores). Filtrar por una
   deja solo sus tarjetas; el «Total sin perdidos» coincide con el de esa marca. El filtro
   se recuerda al recargar y vale también en la bandeja.
4. Bandeja: cada fila y el encabezado del hilo muestran la marca.
5. Equipo (dueño): asignar rol y marcas a un miembro y recargar: se conservan.
6. Empresa con una sola marca: sin selector, filtro, distintivos ni totales por marca;
   Equipo igual que antes. La pestaña «Marcas» sí aparece.
7. Camino infeliz: archivar una marca con número conectado muestra el motivo y no archiva.
8. Sin errores en la consola.

Límites actuales del servidor (la pantalla lo dice): los documentos y las variantes de
respuesta nuevas valen para todas las marcas, y el conjunto de datos de Anuncios es uno
por empresa.
