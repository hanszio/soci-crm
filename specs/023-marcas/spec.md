# 023 — Marcas: varias agencias dentro de una empresa

Estado: implementado en local (rama `phase/2`, sin commit); sin desplegar a staging ni producción. Avance en [tasks.md](tasks.md).

## Problema

Una empresa de turismo opera tres agencias con marcas distintas (otros países, otros tipos de cliente). Cada marca tiene su número de WhatsApp, su nombre, logo, colores, dirección, itinerarios y horario. La empresa es una sola: un equipo de ventas, un embudo, un total de ventas, y un área de operaciones que atiende al viajero de las tres.

Hoy Soci fija una empresa = un número, un agente, una base de conocimiento, una agenda (índices únicos por `organization_id` en `meta_credentials`, `agent_profile`, `calendar_settings`, `capi_settings`, y lo mismo en Instagram y Messenger).

## Qué se quiere

1. Tres números de WhatsApp Cloud API en una misma empresa.
2. El agente responde como la marca a la que escribió el cliente: su nombre, tono, itinerarios, precios, horario, dirección.
3. Un solo embudo. Cada tarjeta muestra de qué marca es (color y logo). Filtro por marca y total general.
4. Una sola bandeja, con la marca visible en cada conversación y filtro.
5. Operaciones: cuando el cliente ya compró y viaja, lo atiende un equipo único para las tres marcas, sin que el cliente cambie de chat.
6. Reportes por marca y consolidados.

## Diseño

### Entidad nueva: marca

`brand`: `id` (`br_`), `organization_id`, `name`, `slug`, `color`, `logo`, `address`, `timezone`, `languages`, `position`, `is_default`, `archived_at`.

Toda empresa tiene al menos una marca. La migración crea una marca por defecto en cada empresa existente y le asigna lo que hoy cuelga de la empresa. Una empresa con una sola marca no ve nada nuevo en pantalla.

### Qué pasa a ser por marca

| Tabla | Cambio |
|---|---|
| `meta_credentials` | + `brand_id`; único por marca (deja de ser único por empresa). `phone_number_id` sigue único en la instancia |
| `instagram_credentials`, `messenger_credentials` | + `brand_id`; único por marca |
| `agent_profile` | + `brand_id`; único por marca |
| `kb_entry`, fuentes de conocimiento (019), `catalog_item` | + `brand_id` **nullable**: null = vale para todas las marcas |
| `template` | + `brand_id` (una plantilla de Meta pertenece a una cuenta de WhatsApp) |
| `calendar_settings` | + `brand_id`; único por marca (horario propio) |
| `capi_settings`, `ad_attribution`, `conversion_event` | + `brand_id` (cada marca reporta a su conjunto de datos) |
| `reply_variant`, casos del Laboratorio | + `brand_id` |
| `conversation` | + `brand_id` NOT NULL |
| `lead` | + `brand_id` NOT NULL |
| `booking` | + `brand_id` |

### Qué sigue siendo de la empresa

Usuarios y permisos, contactos, etapas del embudo, conectores de reunión (Zoom, Google), proveedor de IA y su clave, modo de las reglas (020).

### Contacto que escribe a dos marcas

- El contacto es uno (misma `wa_identity`), con su ficha única.
- La conversación es por **contacto + marca + canal**. Escribir a otra marca abre otra conversación; la respuesta sale siempre por el número al que escribió.
- La ficha muestra "también es cliente de: …". El agente de una marca no menciona a las otras salvo que la empresa lo active (ajuste `cross_brand_mention`, apagado por defecto).
- El lead es por contacto + marca: una persona puede tener una venta abierta en cada una.

### Enrutado

- Entrada: `phone_number_id` → credencial → `brand_id` + `organization_id`. Ya se enruta por `phone_number_id`; solo cambia lo que devuelve.
- Salida: la conversación conoce su marca; el envío toma la credencial de esa marca. Nunca la de otra.
- El turno del agente carga perfil, conocimiento (de la marca + el compartido), catálogo, agenda y plantillas de la marca de la conversación.

### Embudo y bandeja

- Tarjeta y fila de conversación: punto de color + logo pequeño de la marca.
- Filtro por marca (varias a la vez), recordado por usuario.
- Totales arriba: general y por marca.
- Un usuario puede quedar limitado a ciertas marcas (`member_brand`); sin filas = ve todas.

### Operaciones

No es una cuarta marca ni otro número: el cliente sigue en el chat de la marca que conoce.

- Etapa nueva en el embudo, de tipo `operation` ("En viaje"), posterior a "ganado". Entra al confirmarse la venta o al llegar la fecha del servicio.
- Al entrar: la conversación pasa a la **cola de operaciones**, una sola para todas las marcas.
- Rol nuevo `operaciones`: ve la cola y los datos del viaje; no ve el embudo de ventas ni montos, salvo permiso.
- El agente cambia a **modo operaciones**: mismas señas de la marca (nombre, tono), con conocimiento operativo compartido (recojos, puntos de encuentro, qué llevar, emergencias) y regla de pasar a una persona ante cualquier incidencia. No vende.
- Datos del viaje en el lead: fechas, servicio, pasajeros, punto de recojo, guía.
- Al terminar el viaje: etapa "Finalizado", mensaje de cierre y pedido de reseña con la plantilla de la marca.

Operaciones se entrega en una segunda parte; la primera deja las tres marcas vendiendo.

### Ajustes

Sección "Marcas": crear, editar identidad, conectar número, elegir marca por defecto, archivar. Las pantallas de Agente, Conocimiento, Plantillas, Agenda y Anuncios ganan un selector de marca arriba.

### Sandbox y Laboratorio

Las pruebas eligen marca. Una conversación de prueba sigue sin tocar la API real, sea cual sea la marca.

### API de cerebro externo (`/api/bot/*`)

Las respuestas incluyen `brand_id` y `brand_slug`. Vibe Life y otros clientes de la API los ignoran si no los usan.

## Reglas de la constitución

- Multi-tenancy: `brand_id` nunca sustituye a `organization_id`; toda consulta sigue pasando por `scoped()`. Se añade comprobación de que la marca pertenece a la empresa.
- Idempotencia: la migración se puede volver a ejecutar; el dedup por `wa_message_id` no cambia.
- Sin bandera de despliegue: es núcleo, no módulo opcional. Con una sola marca el comportamiento y la pantalla son los de hoy.

## Entrega por partes

| Parte | Contenido | Resultado |
|---|---|---|
| A | Tabla `brand`, migración con marca por defecto, `brand_id` en credenciales, conversación y lead, enrutado de entrada y salida | varias marcas reciben y responden por su número |
| B | Perfil de agente, conocimiento, catálogo, plantillas y agenda por marca | cada marca contesta con su información |
| C | Embudo y bandeja: color, logo, filtros, totales; ajustes de marcas; permisos por marca | un CRM, tres marcas a la vista |
| D | Atribución y reporte a Meta por marca; reportes consolidados | ventas totales y por marca |
| E | Operaciones: etapa, cola, rol, modo del agente, datos del viaje | continuidad del viajero con un solo equipo |

Una migración por parte.

## Criterios de aceptación (E2E con mocks)

1. Empresa con tres marcas y tres números de prueba: un mensaje a cada número crea tres conversaciones, cada una con su marca, y la respuesta sale por el número correcto.
2. La misma persona escribe a dos números: un contacto, dos conversaciones, dos leads.
3. Pregunta por un itinerario que solo existe en la marca 2 hecha a la marca 1: el agente no lo ofrece. Una entrada compartida la responden las tres.
4. Fuera del horario de la marca 1 y dentro del de la marca 3: cada una se comporta según el suyo.
5. El embudo muestra las tres marcas mezcladas con su color; el filtro deja una sola; los totales cuadran con la suma.
6. Usuario limitado a la marca 2 no ve conversaciones ni leads de las otras, ni por URL directa.
7. Empresa existente con una sola marca: mismas pantallas y mismo comportamiento que antes de la migración; E2E actual verde sin cambios.
8. Lead ganado pasa a "En viaje": aparece en la cola de operaciones, el agente deja de vender y deriva una incidencia a una persona; el usuario con rol operaciones no ve montos.
9. Envío con la credencial de otra marca: imposible por construcción (prueba unitaria que lo intenta y falla).

## Decidido por Hans (2026-12-07)

1. Un vendedor atiende una o varias marcas según su rol y permisos.
2. El agente nunca mezcla marcas: cada una tiene su información y su elemento diferenciador. Se elimina el ajuste `cross_brand_mention`.
3. La tarjeta pasa sola a "En viaje" el primer día del itinerario, con recordatorios previos; una persona también puede moverla.
4. Operaciones firma como la marca.
5. Cada marca tiene su propia cuenta de Meta.
6. Primer cliente: Inkas Mundo Exploring, Qispi Team y Adventures Machupicchu, con información genérica de tours mientras terminan sus sitios web. Sus números ya están en WhatsApp Business y deben convivir con el CRM (coexistencia).
7. Debe servir para cualquier empresa con varios rubros: en el código se habla de "servicio", no de "viaje".

Plan de ejecución: `temp/plann/marcas/plan.md`.
