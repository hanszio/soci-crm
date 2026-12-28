# 027 — Leads de formulario (CSV de Meta → WhatsApp + correo)

Estado: **fase 1 implementada y verificada en local** (2026-12-18), rama
`phase/2`, migración 0030, sin commit ni deploy. Textos aprobados por Hans.
Detalle en [tasks.md](tasks.md). Carril:
**ciclo completo** (toca el modelo de datos y agrega un conector opcional nuevo).
Después de aprobarla siguen plan, data-model y tasks.

## Pedido (Hans, 2026-12-18)

Las agencias corren campañas de Meta de tipo **clientes potenciales** (formulario
instantáneo). Meta entrega un CSV con lo que pide el formulario; en el caso de
Hans: nombre, teléfono, email, nacionalidad y cuántos días quiere viajar.

Quiere subir ese CSV al CRM y que, **uno por uno**, a cada lead le llegue:

1. un mensaje de **WhatsApp**, y
2. un **correo electrónico**.

Muchos, después de llenar el formulario, escriben directo al WhatsApp. A esos
**no** se les manda el mensaje de arranque: solo se les hace seguimiento.

Se revisó [libredesk](https://github.com/abhinavxd/libredesk) como posible base:
es un helpdesk (Go + Vue, **AGPL-3.0**) sin importación de contactos ni envíos
masivos; sus "campañas" son ventanas del chat web. No se copia código (la AGPL
obligaría a cambiar la licencia MIT de Soci). Sirve solo como **referencia de
lectura** para el canal de correo (IMAP/SMTP, hilos, rebotes) cuando llegue la
fase de respuestas por correo.

## Lo que ya existe y se reutiliza

| Pieza | Dónde |
|---|---|
| Contacto con `nationality` (ISO), `email`, `firstName`/`lastName`, `source = "anuncio"` | `contact` en `src/lib/db/schema.ts` (024) |
| Normalización de teléfono → identidad (`521→52`) | `src/server/inbox/identity.ts` (`resolveIdentity`) |
| Nombres de países → ISO | `src/lib/countries.ts` |
| Iniciar conversación con plantilla aprobada, por marca | `POST /api/contacts/[id]/start-conversation` + `src/server/whatsapp/templates.ts` |
| Baja del cliente (no volver a escribirle) | `contact.optedOutAt` (020) |
| Marcas: número, plantillas y pipeline por marca | `src/server/brands/` (023) |
| Cola de trabajo en el mismo proceso | `src/server/jobs/queue.ts` |

## Alcance — Fase 1 (CSV)

### 1. Importar el CSV

- Pantalla **Contactos → Importar leads**. Se elige la **marca** (define
  número de WhatsApp, plantilla y pipeline) y se sube el archivo.
- Lectura robusta del archivo de Meta: detectar codificación (Meta suele
  exportar en **UTF-16 con tabuladores**; también aceptar UTF-8 con coma o
  punto y coma) y quitar el prefijo `p:` que Meta pone a los teléfonos.
  *Supuesto a confirmar con un CSV real.*
- **Asignación de columnas** con sugerencia automática por nombre
  (`full_name`, `phone_number`, `email`, preguntas propias del formulario) y la
  opción de ignorar columnas. La asignación queda guardada por marca y
  formulario para la próxima vez.
- **Vista previa** antes de confirmar: filas válidas, filas con error (sin
  teléfono ni email, teléfono imposible) y qué se hará con cada una (ver 2).
- Por cada fila válida:
  - contacto nuevo o existente (misma identidad de teléfono en la empresa);
  - `source = "anuncio"`; nombre; email; etiqueta `formulario`;
    nacionalidad como ISO (`nationalitySource = "cliente"`) solo si el
    formulario pregunta nacionalidad; si pregunta país, va como país de
    residencia (ver "CSV real de Meta");
  - las respuestas que no tienen campo fijo (por ejemplo "días de viaje") van a
    la ficha del contacto con su etiqueta, visibles en el File;
  - un **lead** en la primera etapa del pipeline de la marca (si ya tenía uno
    abierto, no se crea otro: se anota el nuevo formulario en su historial).
- **Idempotente**: subir dos veces el mismo CSV no duplica contactos ni
  reenvía mensajes. Llave por fila: el `id` del lead de Meta si viene; si no,
  teléfono + formulario + fecha.

### 2. Decidir qué recibe cada lead

| Situación del contacto | WhatsApp | Correo |
|---|---|---|
| Ya escribió al WhatsApp de la marca (tiene mensaje entrante) | **No** se manda plantilla; se marca **"Seguimiento"** y el asesor lo ve en la Bandeja | Sí, si tiene email |
| Nunca escribió | Plantilla aprobada | Sí, si tiene email |
| Tiene baja de WhatsApp (`optedOutAt`) | Nada | Nada |
| Solo baja de correo (`email_opted_out_at`) | Sí, según las filas de arriba | Nada |
| Sin teléfono válido | — | Sí, si tiene email |

El número que escribe por su cuenta **después** de importado pero **antes** de
que salga su plantilla también se salta (se revisa justo antes de cada envío,
no solo al importar).

### 3. WhatsApp: envío uno por uno

- Meta solo deja iniciar la conversación con una **plantilla aprobada**; se
  cobra como mensaje de **marketing** por cada envío. La plantilla la elige el
  usuario en la importación, con sus variables (por ejemplo `{{1}}` = nombre).
- Se elige la plantilla en el **idioma** del lead cuando existe esa variante
  (por nacionalidad: Brasil → `pt`, EE. UU. → `en`; si no, la de la marca).
- Envío **en cola, de uno en uno**, con pausa entre envíos y solo dentro del
  horario de la marca; tope diario configurable para no dañar la calidad del
  número.
- Cuando el lead responde, el agente toma la conversación como cualquier otra,
  y ya ve en el File la nacionalidad y los días de viaje del formulario.

### 4. Correo: conector opcional `EMAIL`

La constitución (Principio II) prohíbe meter correo en el núcleo. Entra como
**conector opcional** con el patrón de ADR-001:

- Bandera de despliegue `EMAIL`, **apagada** por defecto; con la bandera
  apagada, su superficie responde 404 y la importación solo hace WhatsApp.
- Adaptador con contrato público (`EmailTransport.send`) y una sola
  implementación inicial: **SMTP**. Sirve igual para el correo de la agencia
  (Google Workspace, Microsoft 365) o para un servicio de envío que ofrezca
  SMTP. Sin dependencia de un proveedor concreto.
- Credenciales SMTP **por marca**, cifradas con `lib/crypto`; jamás al cliente
  ni a logs.
- Plantillas de correo por marca e idioma (asunto + cuerpo con variables
  como en WhatsApp) en Ajustes.
- Cada correo lleva **enlace para darse de baja** y la cabecera
  `List-Unsubscribe` de un clic (Gmail y Yahoo la exigen a quien envía en
  volumen). La baja de correo es aparte de la de WhatsApp.
- Si el SMTP falla, el lead sigue su curso por WhatsApp: el fallo del correo
  nunca bloquea la operación (degradación definida).
- Requisito del lado de la agencia, fuera del código: dominio con **SPF, DKIM
  y DMARC**; sin eso, los correos caen en spam.

### 5. Seguimiento visible

- Cada importación queda registrada: filas, creados, existentes, enviados por
  WhatsApp, enviados por correo, saltados (y por qué), errores.
- Estado por fila (pendiente, enviado, saltado, falló) para reintentar solo lo
  que falló.

## Fase 2 — Sin CSV (después)

Meta puede avisar cada lead del formulario **apenas se llena** (webhook de
`leadgen` de la página). Escribirle en minutos convierte mucho mejor que
importar un CSV al día siguiente. Reutiliza todo lo de la fase 1: solo cambia
la entrada. *Supuesto a confirmar en la documentación de Meta: qué permiso
pide (`leads_retrieval`) y si exige revisión de la app propia de cada agencia.*

## Fase 3 — Respuestas por correo (después)

Recibir en la Bandeja lo que el lead responde al correo (IMAP), con hilos y
rebotes. Aquí sirve leer el canal de correo de libredesk como referencia de
diseño, sin copiar código.

## Fuera de alcance

- Boletines o campañas de correo a toda la base (esto es seguimiento uno a uno
  de leads de formulario, no email marketing masivo).
- Editor visual de correos.
- Proveedores de correo por API propia (solo SMTP en la fase 1).

## Datos (borrador para data-model)

- Migración `0030`:
  - `lead_import` (empresa, marca, archivo, asignación de columnas, plantilla de
    WhatsApp y de correo elegidas, contadores, estado);
  - `lead_import_row` (importación, llave idempotente única, contacto, estado
    de WhatsApp y de correo, motivo si se saltó);
  - `contact.email_opted_out_at`;
  - `contact.tags` (lista de texto + índice GIN);
  - credenciales SMTP y plantillas de correo por marca (cifradas).

## Riesgos

- **Calidad del número**: muchas plantillas de marketing a gente que no las
  espera bajan la calificación del número en Meta. Mitigan: tope diario,
  pausas, solo leads recientes, plantilla que recuerde el formulario que llenó.
- **Costo**: cada plantilla de marketing se paga a Meta.
- **Spam de correo** si el dominio de la agencia no está configurado.
- **Formato real del CSV de Meta**: la detección de codificación y columnas se
  valida con un archivo real antes de cerrar el diseño.

## Respuestas de Hans (2026-12-18)

1. **CSV de ejemplo:** `Anuncio Brasil - Paquete de 8 días_Leads_…csv`
   (queda fuera del repo: tiene datos personales). Lo que muestra, en
   "CSV real de Meta" abajo.
2. **Correo de salida:** el **correo corporativo** de cada agencia (dominio
   propio, no Gmail). Confirma SMTP como única vía de la fase 1.
3. **Textos:** redactados a partir de su ejemplo y de las conversaciones de
   Andean, cálidos y personales. Borrador en [textos.md](textos.md).
4. **Tope y horario:** de acuerdo (9:00–20:00 hora de la marca, 200 por día).
   Para **envíos masivos** usará aparte una herramienta libre tipo Mailchimp
   (ver "Correo masivo" abajo); queda fuera de Soci.
5. **"Formulario" es una etiqueta** para filtrar después. El pipeline no
   cambia: el lead entra a la primera etapa, como cualquier otro.

## CSV real de Meta (muestra de Hans, 40 filas)

- **UTF-16 LE con BOM, separado por tabuladores.** Confirma el supuesto.
- Columnas fijas de Meta: `id` (`l:…`), `created_time`, `ad_id`/`ad_name`,
  `adset_id`/`adset_name`, `campaign_id`/`campaign_name`, `form_id`/`form_name`,
  `is_organic`, `platform` (`ig`/`fb`), `lead_status`. Los id vienen con
  prefijo (`l:`, `ag:`, `as:`, `c:`, `f:`): se quitan.
- Columnas del formulario, **con los nombres en el idioma del formulario**:
  `nome_completo`, `email`, `phone`, `país`, y la pregunta propia
  `quantos_dias_você_pretende_viajar?`. La asignación automática no puede
  depender de nombres en español.
- **Teléfono** con prefijo `p:`. 36 de 40 en formato internacional (`+55…`);
  4 sin `+` o en formato local brasileño (`(11) 98765-4321`). Regla: si no
  trae código de país, se completa con el de la columna `país`; si aun así no
  es un número posible, la fila va a "sin WhatsApp" (sigue el correo).
- **`país`** viene en ISO (`BR`, `US`, `PE`). Es país de **residencia**, no
  nacionalidad: se guarda como "País de residencia" en la ficha y se propone
  como nacionalidad sugerida (igual que hoy la sugerencia por teléfono), sin
  fijarla. Si un formulario pregunta nacionalidad, esa columna sí va a
  `nationality`.
- **Respuestas codificadas** (`-_de_4_a_7_dias`): se guardan legibles
  ("de 4 a 7 dias") y alimentan la variable de viaje de los textos.
- **Idioma:** sale del formulario. Los 5 leads con país `US` llenaron el
  formulario en portugués: probablemente brasileños que viven allá, y reciben
  el texto en portugués.
- Campaña, anuncio y formulario se guardan en el lead (atribución del
  origen), para saber qué anuncio trajo cada venta.

## Etiqueta "formulario"

Soci hoy no tiene etiquetas. Se agrega lo mínimo: `contact.tags` (lista de
texto, índice GIN) con filtro por etiqueta en Contactos, Pipeline y Bandeja,
combinable con marca y nacionalidad. La importación pone `formulario`; el
usuario puede escribir etiquetas extra al importar (por ejemplo, el nombre de
la campaña).

## Correo masivo (fuera de Soci)

Hans buscará una herramienta libre tipo Mailchimp para campañas a toda la base.
Candidatas revisadas en GitHub (2026-12-18):

| Proyecto | Stack | Licencia | Nota |
|---|---|---|---|
| **listmonk** (recomendada) | Go + Postgres, un binario | AGPL-3.0 | ~25k estrellas, activa; listas, campañas, plantillas, API, rebotes. Se instala aparte en Coolify. |
| Mautic | PHP | GPL | automatización de marketing completa; pesada para este uso |
| Keila | Elixir | AGPL-3.0 | boletines simples, comunidad chica |
| Dittofeed | TypeScript | MIT | multicanal (correo, WhatsApp, SMS); más compleja |
| Postal | Ruby | MIT | es un servidor de envío (MTA), no gestor de campañas |

La AGPL no afecta si listmonk corre aparte sin modificar. Más adelante, Soci
podría pasarle contactos y etiquetas por su API (conector opcional). Para
volumen alto, el correo corporativo no basta: los hostings limitan los envíos
por hora. listmonk debe salir por un servicio de envío (por ejemplo, Amazon
SES) con el mismo dominio y SPF/DKIM/DMARC.

## Verificación prevista (Definición de Hecho)

- E2E con mocks: importar un CSV UTF-16 de Meta (columnas en portugués, un
  teléfono en formato local sin `+55`) con 5 filas (una ya escribió,
  una con baja, una sin teléfono, una repetida, una normal) y comprobar en el
  outbox del wa-mock y en un SMTP de prueba local exactamente los envíos que
  dice la tabla del punto 2.
- Reimportar el mismo archivo: cero envíos nuevos.
- Con `EMAIL` apagado: la pantalla de correo da 404 y la importación hace solo
  WhatsApp.
- SMTP caído: los WhatsApp salen igual y la fila de correo queda "falló" con
  reintento.
