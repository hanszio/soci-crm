# 024 — File del pasajero

Estado: Fase 1 implementada y verificada en local (2026-12-17), rama `phase/2`, migración 0028, sin commit ni deploy. Estado de tareas en [tasks.md](tasks.md). F2–F4 pendientes.

Soci es un CRM para **agencias de turismo** (decisión de producto, 2026-12-17). La Ficha libre de clave/valor se queda corta: la agencia necesita un expediente por viajero —el "file"— que sirva para operar el viaje, para atenderlo si vuelve a escribir años después, y para entregarlo en PDF con el logo de la marca.

## Problema

- `contact.ficha` es un JSON libre (`schema.ts:223`). Cada quien escribe "Brasil", "brasileño" o "BR": no se puede filtrar ni contar.
- El contacto no tiene email, fecha de nacimiento, documento, nacionalidad ni tratamiento.
- El agente propio no escribe la ficha (solo un cerebro externo por `PUT /api/bot/ficha`); sus notas van a `contact.notes` con prefijo `[IA]`.
- Un viaje vive en el `lead` (`serviceStartDate`, `serviceEndDate`, `serviceDetails`), y hay **un solo lead por contacto y marca** (`lead_contact_brand_uq`). Un cliente que repite con la misma marca pisa su viaje anterior: no hay historia.

## Qué se quiere

1. Un **File** por viajero con titular, acompañantes, viajes, salud y preferencias, historial y notas internas.
2. **Nacionalidad** estructurada (ISO 3166-1), filtrable en Bandeja, Pipeline, Operaciones, Citas y Contactos, combinable con el filtro de marca.
3. La **IA** llena el File solo con lo que el cliente dice y lo **lee** para atenderlo ("Hola Sr. José…").
4. **PDF** con el logo y color de la marca: file interno y confirmación para el cliente, descargable y enviable por WhatsApp.
5. Datos sensibles (documento, nacimiento) **cifrados** y fuera del PDF del cliente salvo que se marque.

## Fases

| Fase | Alcance | Migración |
|---|---|---|
| **F1** | Titular estructurado + nacionalidad + filtros + historial automático + viajes | `0028_file_pasajero` |
| F2 | Acompañantes, documentos cifrados, pagos (adelanto/saldo) | `0029` |
| F3 | PDF interno y de confirmación; envío por WhatsApp | — |
| F4 | Memoria de la IA: resumen del File en contexto, saludo, promociones con vigencia | posible |

Esta spec detalla **F1**. F2–F4 se detallan al cerrar la anterior.

## F1 — Diseño

### Datos del titular (columnas en `contact`)

| Campo | Tipo | Notas |
|---|---|---|
| `treatment` | `sr` \| `sra` \| `srta` \| `dr` \| `dra` \| null | Para el saludo y el PDF |
| `first_name`, `last_name` | text | `name` sigue siendo el nombre visible (el de WhatsApp o el que se edite); estos son los "de pasaporte" |
| `nationality` | text (ISO alfa-2, mayúsculas) | `PE`, `BR`, `US`… Validado contra la lista |
| `nationality_source` | `cliente` \| `manual` \| `telefono` | `cliente` = lo dijo en el chat (IA). `manual` manda: la IA no lo pisa |
| `email` | text | Validado |
| `preferred_language` | `es` \| `en` \| `pt` | Hoy el idioma vive por conversación (021); este es el del viajero |
| `traveller` | jsonb | Lo semiestructurado de F1: `dieta`, `alergias`, `condicion_fisica`, `preferencias` (texto). Tipado en Zod, no libre |

Índice `(organization_id, nationality)` para el filtro y los conteos.

`contact.ficha` **se mantiene** como "Otros datos": `/api/bot/ficha` y `/api/bot/context` son contrato publicado. En la UI pasa a una sección plegable al final del File.

### Viajes: tabla `trip`

El `lead` sigue siendo **la oportunidad activa** con la marca (embudo, prioridad, monto). El viaje que se cierra queda en historia:

`trip`: `id` (`tr_`), `organization_id`, `brand_id`, `contact_id`, `lead_id` (nullable), `title` (tour), `start_date`, `end_date`, `pax`, `amount_cents`, `currency`, `status` (`confirmado` \| `realizado` \| `cancelado`), `details` jsonb (lo de `serviceDetails`: recojo, hotel…), `created_at`.

- Cuando un lead entra a una etapa `won`/`operation` con fecha de servicio, se crea (o actualiza) su `trip` abierto.
- Cuando pasa a `closed` (lo hace el sweep de Operaciones) el trip queda `realizado`; a `lost` tras ganado → `cancelado`.
- Corrección (implementación): hoy NO existe reapertura automática del lead. Si el asesor lo vuelve a mover a una etapa abierta, el viaje realizado no se toca; si después gana otra vez con otra fecha, nace un viaje nuevo. El viaje anterior queda a salvo en `trip`.
- No se quita `lead_contact_brand_uq`: medio CRM depende de él.
- Migración: un `trip` por cada lead que hoy tiene `serviceStartDate`.

### Historial automático (sin tabla nueva)

Se arma al leer el File, de lo que ya existe: conversaciones por marca, cambios de etapa (`lead_stage_event`), citas, viajes, anuncio de origen (atribución) y notas `[IA]`. Ordenado por fecha, lo más reciente arriba.

### Pantalla del File

- Reemplaza el `FichaPanel` en el panel de contacto de la Bandeja (`contact-panel.tsx:411`) y en el cajón del Pipeline (`lead-drawer.tsx:286`), y se abre completo en `/contacts/[id]` (página nueva).
- Secciones: **Titular** · **Viajes** · **Salud y preferencias** · **Historial** · **Notas internas** · **Otros datos** (la ficha libre).
- Nacionalidad: selector con buscador, bandera y nombre en español (`Intl.DisplayNames`, sin dependencias). Si está vacía y hay teléfono, sugerencia "¿Brasil? (por el +55)" que se acepta con un clic (`source = telefono`).
- Muestra quién llenó cada dato (IA, asesor, teléfono).

### La IA

- Desviación (implementación): en vez de una acción `update_traveller` aparte, TODA acción del agente acepta un campo opcional `traveller` (así el agente responde y anota en el mismo turno). Se sanea campo por campo con `sanitizeAiTraveller`; lo inválido se descarta sin tumbar el turno. Diseño original: acción `update_traveller` con campos opcionales: `treatment`, `firstName`, `lastName`, `nationality`, `email`, `preferredLanguage`, `diet`, `allergies`, `notes`. Validada con Zod; lo inválido se descarta sin tumbar el turno (`degradeAction`).
- Regla en el prompt: **solo lo que el cliente dijo** en esta conversación. Nunca deducir nacionalidad del idioma ni del teléfono.
- No pisa un campo con `source = manual`.
- El cliente conocido (`renderKnownCustomer`) ya recibe tratamiento, nombre y nacionalidad (el resto de la memoria es F4).
- Se agrega en `actions.ts`, `pipeline.ts` (switch y `withGreeting`), `prompts.ts`, `turn-guard.ts`, `output-guard.ts` y sus tests.

### Filtros de nacionalidad

- Hook `useNationalityFilter` y componente `<NationalityFilter>` que calcan `useBrandFilter`/`<BrandFilter>` (`brand-picker.tsx`): multiselección, vacío = todas, recordado en `localStorage` (`soci.nationalityFilter`). Solo ofrece países presentes en los datos, con conteo.
- DTOs que suman `nationality` (y `treatment`): `serializeConversation` (inbox), tablero del Pipeline, `/api/operations`, `listBookings`, `/api/contacts` (+ parámetro `?nationality=` en servidor, junto a `stage`).
- Bandera junto al nombre en listas y tarjetas.
- De paso, cerrar dos huecos vistos: **Citas** no aplica `allowedBrandIds` en `listBookings` y no tiene filtro de marca; **Operaciones** y **Contactos** tampoco. Los cuatro filtros (marca + nacionalidad) quedan en las cinco áreas.

### Privacidad

- `exportContact` incluye los campos nuevos y los viajes; `purgeContact` borra los viajes del contacto.
- Email y nombres de pasaporte se tratan como datos personales (no a logs). Documento y nacimiento llegan en F2, cifrados.

## Fuera de F1

Acompañantes, documentos, pagos, PDF, promociones con vigencia, reportes por país.

## Verificación de F1

- Unit: lista de países y banderas, validación ISO, sugerencia por prefijo, merge IA vs manual, creación/cierre de `trip` por etapa, migración de leads con servicio.
- E2E (Playwright + mocks): el cliente dice "somos de Brasil" → el File muestra 🇧🇷 Brasil (fuente cliente); el asesor la cambia a mano → la IA ya no la pisa; filtrar Brasil en Bandeja, Pipeline, Operaciones, Citas y Contactos, combinado con una marca de Inkas Mundo; un lead que pasa por Operaciones y se cierra deja un viaje en el File y el lead vuelve a Nuevo al escribir de nuevo.
- Contratos `/api/bot/ficha` y `/api/bot/context` siguen verdes (`scripts/e2e-selftest.mjs`, `e2e-ficha-lead.mjs`).

## Pendiente de Hans

- Un file real de Andean o Inkas Mundo (datos tachados) para ajustar campos y el diseño del PDF.


## Notas de implementación (F1)

- Citas sigue limitada a 200 citas por consulta; el filtro de nacionalidad y marca se aplica sobre ese lote en el cliente.
- El filtro de nacionalidad se guarda en el navegador (`soci.nationalityFilter`) y se comparte entre Bandeja, Pipeline, Operaciones y Citas; Contactos filtra en el servidor.
- La sugerencia por prefijo telefónico nunca se guarda sola: el asesor la acepta (fuente `telefono`).
