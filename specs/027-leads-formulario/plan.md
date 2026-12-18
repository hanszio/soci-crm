# 027 — Plan de implementación (fase 1: CSV)

Spec: [spec.md](spec.md) · Textos: [textos.md](textos.md) · Tareas: [tasks.md](tasks.md)
Rama `phase/2`, local, sin commit ni deploy hasta que Hans lo pida.

## Decisiones técnicas

| Tema | Decisión | Motivo |
|---|---|---|
| Lectura del CSV | Parser propio en `src/lib/lead-csv.ts` (sin dependencia): BOM → UTF-16 LE/BE o UTF-8; separador por conteo (tab, `;`, `,`); comillas RFC 4180 | El archivo de Meta es UTF-16 con tabs; un parser de 80 líneas evita una dependencia por un solo formato |
| Dónde se parsea | En el **servidor** (`POST` multipart con el archivo) | Una sola implementación probada; el cliente solo sube |
| Identidad | Teléfono normalizado con `resolveIdentity` (mismo camino que el webhook). Sin teléfono válido y con email → identidad `email:<minúsculas>` (prefijo como `bsuid:`), `phone = null` | La llave única `(org, channel, wa_identity)` exige una identidad; nunca asumir teléfono |
| Duplicados | Busca por identidad de teléfono; si no, por `contact.email` (minúsculas) en la empresa | Quien llenó dos formularios es una sola persona |
| Teléfono sin código de país | Si no empieza con `+` y no empieza con el prefijo del país de la fila → antepone el prefijo del país (`país` del CSV) | 4 de 40 filas del CSV real vienen así |
| "Ya escribió" | Existe `message` con `direction = 'in'` en una conversación del contacto **en esa marca** (incluye historial importado) | Es lo que Hans describe: escribió directo al WhatsApp |
| Seguimiento | Etiqueta `seguimiento` en el contacto (además de `formulario`) | Filtrable sin pantalla nueva |
| Envío | Barrido periódico propio (`startLeadImportSweep`, cada 20 s, protegido contra solapes, arrancado en `instrumentation-node.ts`). **Una fila por marca por pasada** + pausa aleatoria 20–60 s entre envíos de la misma marca, solo 09:00–20:00 en `brand.timezone`, tope 200/día por marca | La cola `agent_job` es por conversación; esto es por fila de importación. Mismo patrón que `service-sweep.ts` |
| Plantilla de WhatsApp | La importación guarda el **nombre** de plantilla; al enviar se elige la variante **aprobada** de esa marca en el idioma del lead (`pt*`, `es*`, `en*`), si no la del primer idioma de la marca | `template` es única por (marca, nombre, idioma) |
| Variables | Fuentes fijas: `firstName`, `agentName` (`agent_profile.name` de la marca), `brandName`, `trip` (frase de viaje por idioma, ver textos.md) o texto literal. Por defecto `{{1}}..{{4}}` = esas cuatro | Coincide con textos.md |
| Idioma del lead | 1) idioma de las cabeceras/`form_name` del formulario (pt/es/en por palabras clave); 2) nacionalidad/país; 3) primer idioma de la marca | En el CSV real, residentes de EE. UU. llenaron en portugués |
| País vs nacionalidad | Columna `país/country` → ficha "País de residencia" y `nationality` **solo si está vacía**, con `nationalitySource = "telefono"` (sugerencia, no fija). Columna `nacionalidad/nationality` → `nationality` con fuente `cliente` (no pisa una `manual`) | `país` es residencia |
| Correo | Conector opcional `EMAIL` (bandera, 404 apagado), transporte SMTP con `nodemailer`; credenciales por marca cifradas con `encryptSecret`; modo mock en desarrollo (outbox en memoria tras `dev-guard`) para el E2E | Constitución II + ADR-001 |
| Baja de correo | Token HMAC-SHA256 (clave derivada de `BETTER_AUTH_SECRET`, contexto `email-unsub`) con `contactId`; `GET /u/<token>` página de confirmación, `POST` = baja de un clic (RFC 8058). Cabeceras `List-Unsubscribe` y `List-Unsubscribe-Post` | Gmail/Yahoo lo exigen |
| Etiquetas | `contact.tags text[] not null default '{}'` + índice GIN; filtro `tags=` en `/api/contacts`, Pipeline y Bandeja; chips editables en el File | Mínimo útil, general |

## Modelo de datos — migración `0030_leads_formulario`

- `contact.tags text[] NOT NULL DEFAULT '{}'` + `contact_tags_gin` (GIN).
- `contact.email_opted_out_at timestamp NULL`.
- `lead_import`: `id (li_)`, `organization_id`, `brand_id`, `file_name`,
  `form_language` (`es|en|pt|null`), `mapping jsonb`, `template_name text NULL`,
  `template_vars jsonb` (fuentes), `send_email bool`, `extra_tags text[]`,
  `status` (`activo|pausado|terminado`), contadores (`total`, `created`,
  `existing`, `invalid`), `created_by`, `created_at`, `updated_at`.
- `lead_import_row`: `id (lir_)`, `organization_id`, `import_id`, `row_key`
  (id del lead de Meta sin `l:`; si no hay, sha1(teléfono|email|form_id|fecha)),
  `contact_id NULL`, `data jsonb` (nombre, email, teléfono, país, días,
  idioma, campaña/anuncio/formulario/plataforma/fecha), `wa_status`
  (`pendiente|enviado|saltado|fallo|no_aplica`), `wa_reason text`,
  `wa_message_id`, `email_status` (mismos valores), `email_reason`,
  `attempts int`, `next_attempt_at`, `sent_at`, timestamps.
  **Único `(organization_id, row_key)`** (por empresa, no por importación:
  reimportar el mismo lead no reenvía).
- `brand_email`: `brand_id` PK, `organization_id`, `host`, `port`,
  `secure bool`, `username`, `password_cipher/iv/tag` (formato de
  `EncryptedValue`), `from_name`, `from_email`, `reply_to`, `enabled`,
  timestamps.
- `email_template`: `id (etpl_)`, `organization_id`, `brand_id`, `key`
  (`lead_bienvenida`), `language`, `subject`, `body` (texto con variables
  `{{nombre}}` etc.), único `(brand_id, key, language)`. Sin fila → textos por
  defecto de `src/server/email/defaults.ts` (los de textos.md).

## Archivos

Nuevos:
- `src/lib/lead-csv.ts` (+ `.test.ts`): decodificar, parsear, mapear columnas
  (sinónimos multilingües), normalizar teléfono/país/días, detectar idioma,
  frase de viaje.
- `src/server/lead-imports/{preview,commit,sweep,send,index}.ts` (+ tests).
- `src/server/email/{flag,transport,smtp,mock,settings,templates,defaults,unsubscribe,index}.ts` (+ tests).
- API: `src/app/api/lead-imports/route.ts` (GET lista, POST crear),
  `…/preview/route.ts` (POST multipart → vista previa),
  `…/[id]/route.ts` (GET detalle con filas, PATCH pausar/reanudar),
  `…/[id]/retry/route.ts`; `src/app/api/settings/email/route.ts` (GET/PUT por
  marca, POST prueba), `src/app/api/settings/email/templates/route.ts`;
  `src/app/u/[token]/page.tsx` + `src/app/api/email/unsubscribe/route.ts`;
  `src/app/api/dev/email-mock/route.ts`.
- UI: `src/app/(app)/contacts/import/page.tsx` (+ cliente),
  `src/app/(app)/contacts/import/[id]/page.tsx`,
  `src/app/(app)/settings/email/page.tsx`.
- `drizzle/0030_leads_formulario.sql` (+ snapshot/journal de drizzle-kit).
- `scripts/e2e-leads-formulario.mjs`, `tests/e2e/us-leads-formulario.md`,
  fixture sintético `tests/fixtures/meta-leads-pt.csv` (UTF-16, datos
  inventados).

Modificados: `src/lib/db/schema.ts`, `src/lib/db/ids.ts`, `src/lib/env.ts`
(`EMAIL`, `EMAIL_MOCK`), `.env.example`, `src/instrumentation-node.ts`,
`src/app/api/contacts/route.ts` (filtro `tags`), filtros de Pipeline y Bandeja,
File del pasajero (chips de etiquetas, País de residencia ya va en ficha),
botón "Importar leads" en Contactos, pestaña "Correo" en Ajustes (solo con
bandera), `package.json` (`nodemailer`, `@types/nodemailer`, script
`test:e2e:leads`).

## Verificación

1. Gate: `tsc --noEmit`, `eslint src`, `vitest run`, `next build`.
2. Unit: parser con el fixture UTF-16 (cabeceras pt, `p:`, teléfono local),
   idempotencia de `row_key`, decisión por fila (tabla del spec), selección de
   variante de plantilla, ventana horaria y tope, token de baja.
3. E2E (`scripts/e2e-leads-formulario.mjs`, mocks encendidos, `EMAIL=on`,
   `EMAIL_MOCK=on`): 5 filas (ya escribió, baja, sin teléfono, repetida,
   normal) → outbox wa-mock y email-mock con exactamente lo esperado;
   reimportar = 0 envíos; `EMAIL` apagado = 404 y solo WhatsApp; SMTP que falla
   = WhatsApp sale y correo queda `fallo`.
4. En el navegador: subir el CSV real de Hans **sin confirmar el envío**
   (solo vista previa) para ver que lee las 40 filas.
