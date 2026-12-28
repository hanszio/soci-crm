# 027 — Tareas (fase 1)

Estado durable del loop. Marcar `[x]` con una línea de cómo se verificó.

## A. Datos y lectura del CSV
- [x] A1 Migración 0030 + schema + ids (`li_`, `lir_`, `etpl_`).
  - Verificado: aplicada con `scripts/migrate.mjs` en `vocero`, re-ejecutada sin error (solo "already exists"); `drizzle-kit generate` dice "No schema changes".
- [x] A2 `src/lib/lead-csv.ts` + tests con fixture UTF-16 sintético.
  - Verificado: `tests/unit/lead-csv.test.ts` 19/19 con `tests/fixtures/meta-leads-pt.csv` (UTF-16 LE, tabs, datos inventados).

## B. Importación y envío
- [x] B1 Vista previa (decisión por fila sin escribir nada).
  - Verificado: integración contra Postgres local (8 filas → 6/1 inválida/1 repetida, cero escrituras) + tabla de decisión en `tests/unit/lead-imports.test.ts`.
- [x] B2 Confirmar: contactos, etiquetas, ficha, lead en primera etapa, filas idempotentes.
  - Verificado: integración: 4 creados/2 existentes, etiquetas `formulario`/`seguimiento`/extra, File+ficha, 6 leads; reimportar el mismo archivo = 0 filas y 0 envíos.
- [x] B3 Barrido de envío: ventana horaria, tope diario, pausa, re-chequeo "ya escribió"/baja justo antes de enviar, WhatsApp por plantilla en el idioma del lead.
  - Verificado: integración con Graph falso: 03:00 Lima no envía; 2 plantillas pt_BR con variables correctas; lead que escribe después de importar queda saltado; tope 3/día respetado. Arranca en `instrumentation-node.ts`.
- [x] B4 API `lead-imports` (lista, preview, crear, detalle, pausar, reintentar).
  - Verificado: tsc/eslint; la lógica de cada ruta (lista, detalle, pausa, reintento) ejercida en la integración. HTTP de punta a punta queda para F2.

## C. Conector de correo `EMAIL`
- [x] C1 Bandera, transporte SMTP (nodemailer) + mock de desarrollo.
  - Verificado: `tests/unit/email-connector.test.ts` (bandera, mock solo con WA_MOCK y fuera de prod, errores SMTP sin filtrar el mensaje crudo).
- [x] C2 Ajustes de correo por marca (credenciales cifradas, prueba de envío) y plantillas con textos por defecto.
  - Verificado: integración: contraseña cifrada en reposo; la vista solo da `hasPassword`. Render pt/es/en probado en unit.
- [x] C3 Baja de correo: token, página `/u/<token>`, un clic, cabeceras.
  - Verificado: unit (firma, manipulación, cabeceras RFC 8058) + integración (token del correo real → baja idempotente).
- [x] C4 Envío de correo desde el barrido; un fallo SMTP no frena WhatsApp.
  - Verificado: integración con SMTP simulado caído: WhatsApp sale, el correo queda `fallo` con reintento y sale a los 6 min.

## D. Etiquetas
- [x] D1 `contact.tags`: filtro en Contactos, Pipeline y Bandeja; chips en el File.
  - Backend hecho: `?tags=` en `/api/contacts`, `/api/pipeline/board` y `/api/conversations` (`arrayOverlaps`), PATCH `tags` en el contacto, `tags` en los DTO; verificado con tsc + consulta en la integración. UI hecha (`tag-filter.tsx`, `tag-editor.tsx`, conteo `tags` en `/api/contacts`).
  - Verificado en navegador (Playwright headless, dev en 3108): filtro en Contactos (6 filas, opciones con conteo), chips en Contactos y Pipeline, alta/baja de etiqueta en el File. Bandeja: mismo código, sin conversaciones de leads para ver chips.

## E. Interfaz
- [x] E1 Contactos → Importar leads (subir, marca, columnas, vista previa, plantilla, etiquetas extra, confirmar).
  - Verificado en navegador con `meta-leads-pt.csv`: 8 filas → 6 se importan, 1 inválida, 1 repetida; casilla de correo; confirmar → detalle. Selector de marca y plantilla aprobada sin ejercer (local: una marca, sin plantillas).
- [x] E2 Detalle de importación (progreso, estado por fila, pausar, reintentar).
  - Verificado: progreso por canal, tabla por fila, Pausar y Reanudar cambian el estado. Reintentar fallidos queda deshabilitado sin fallos (no ejercido).
- [x] E3 Ajustes → Correo (solo con bandera).
  - Verificado con `EMAIL=on EMAIL_MOCK=on`: pestaña visible, guardar SMTP (contraseña no se muestra), prueba de envío OK, texto propio por idioma y restaurar. Con bandera apagada: layout hace `notFound()` (no ejercido en navegador).

## F. Verificación
- [x] F1 Gate técnico verde.
  - Verificado (2026-12-18): `tsc --noEmit` 0 errores fuera de `.next/`, `eslint src` limpio, `vitest run` 97 archivos / 2010 tests verdes, `next build` OK (sin otro `next dev` sobre este `.next`).
- [x] F2 E2E `scripts/e2e-leads-formulario.mjs` verde (camino feliz + infelices).
  - Verificado contra la app real (dev webpack en 3109, base `vocero_e2e` limpia, wa-mock + email-mock): fase `EMAIL=on` **92/92**; mismo servidor reiniciado con `EMAIL` apagado (`--email-off`) **16/16**. Guion: `tests/e2e/us-leads-formulario.md`; script `pnpm test:e2e:leads`.
  - Hallazgo: con la bandera apagada `/settings/email` pinta la frontera 404 pero responde 200 (el `loading.tsx` de Ajustes ya mandó el armazón). Pasa igual con `/settings/messenger` y `/settings/ads`: comportamiento previo de Next, no de 027. El E2E acepta 404 o la frontera not-found.
  - Barra de avance "llena con 0 de 0" (captura de E2): ya no se reproduce con el código actual (`detail-client.tsx` sin nada por enviar: relleno 0 px sobre la pista `bg-accent` = `--bg-hover`, texto "Nada por enviar"). Comprobado en Chrome headless.
- [x] F3 E2E existentes siguen verdes (selftest, file-pasajero).
  - Verificado (2026-12-18, base `vocero_e2e` recreada por corrida, dev webpack en 3109): selftest `JEV=off` **470/471**, `JEV=on` **485/486**, `e2e-file-pasajero` **31/31**.
  - El único fallo en las dos corridas del selftest es «el texto del PDF se extrajo al subirlo» (catálogo T5.1), ajeno a 027 (027 no toca `src/server/catalog/`). Causa: `pdf-parse` 1.1.1 (pdf.js 1.10) en Node 26 lanza `bad XRef entry` de forma intermitente sobre el mismo PDF válido: reproducido fuera del servidor (`tests/fixtures/precios-e2e.pdf`, mismo proceso: las dos primeras lecturas fallan, las siguientes leen 5023 caracteres). En el servidor la primera subida extrajo el texto y las siguientes no. Producción usa Node 22: sin confirmar ahí.
- [x] F4 Vista previa del CSV real de Hans (sin enviar).
  - Verificado 2026-12-18 con el parser del proyecto, solo agregados: 40/40 filas válidas, UTF-16 LE + tab, 18 columnas asignadas solas, idioma pt, teléfonos normalizados (+55 en los locales, sin doble prefijo), días legibles. Pantalla vista con el fixture sintético.

## Pendiente de Hans (no bloquea)
- Crear y aprobar en Meta la plantilla `lead_formulario_bienvenida` (pt_BR, es, en_US) de textos.md.
- Datos SMTP del correo corporativo de cada agencia; SPF/DKIM/DMARC del dominio.
