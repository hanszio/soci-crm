# Guion E2E — Leads de formulario (027, fase 1: CSV de Meta)

Automatizado en `scripts/e2e-leads-formulario.mjs`, en dos fases porque la
bandera `EMAIL` se lee al arrancar el servidor. Base limpia, mocks encendidos
(`WA_MOCK_ENABLED=true`, Graph → wa-mock):

1. Servidor con `EMAIL=on EMAIL_MOCK=on`:
   `node --env-file=.env scripts/e2e-leads-formulario.mjs` (o `pnpm test:e2e:leads`)
2. Reiniciar el MISMO servidor (misma base) con `EMAIL` apagado:
   `node --env-file=.env scripts/e2e-leads-formulario.mjs --email-off`

El barrido de envío se fuerza con `POST /api/dev/lead-import-sweep` (sin
ventana horaria ni pausa): el resultado no depende de la hora. El CSV es
sintético y se arma en el script: UTF-16 LE con BOM, tabuladores, cabeceras
en portugués como las de Meta (`nome_completo`, `phone`, `país`,
`quantos_dias_você_pretende_viajar?`), teléfonos con `p:`.

## Fase 1 — `EMAIL` encendido

0. Setup: operador, WhatsApp conectado, agente apagado (para que un inbound no
   genere respuestas) con nombre "Maria", plantilla `lead_formulario_bienvenida`
   pt_BR de 4 variables creada y aprobada en el mock de Meta, SMTP de la marca
   guardado (la contraseña no vuelve al cliente). La pestaña Correo aparece en
   Ajustes.
1. Antes de importar: (a) escribe al WhatsApp de la marca; (b) escribe y se le
   marca baja de WhatsApp; (f) entra por una importación previa sin plantilla,
   recibe el correo de bienvenida con `List-Unsubscribe` +
   `List-Unsubscribe-Post`, y se da de baja con el POST de un clic (sin sesión)
   → `emailOptedOutAt` puesto, WhatsApp intacto. Token manipulado → 400.
2. Vista previa de 8 filas (a, b, c sin teléfono, d, e con teléfono local
   `(11) 9XXXX-XXXX` sin +55, d repetida, f, g): UTF-16/tab detectado, idioma
   pt, 7 a importar + 1 repetida, el teléfono de (e) se completa con +55,
   nada se escribe.
3. Confirmar → 7 filas. Estado por fila según la tabla del punto 2 del spec:
   (a) WhatsApp `saltado/ya_escribio`, correo pendiente · (b) `saltado/baja`
   en los dos · (c) `no_aplica/sin_telefono`, correo pendiente · (d) y (e)
   ambos pendientes · (f) WhatsApp pendiente, correo `saltado/baja_correo` ·
   (g) pendiente.
4. (g) escribe al WhatsApp DESPUÉS de importar y ANTES del barrido → al barrer
   queda `saltado/ya_escribio` (re-chequeo justo antes de enviar) y con
   etiqueta `seguimiento`.
5. Barrido: outbox del wa-mock con exactamente 3 plantillas (d, e, f), una por
   número, `lead_formulario_bienvenida` en `pt_BR`, variables `{{1}}` primer
   nombre, `{{2}}` "Maria", `{{3}}` nombre de la marca, `{{4}}` "uma viagem de
   4 a 7 dias"; ningún otro mensaje. Email-mock con exactamente 5 correos (a,
   c, d, e, g), todos con las cabeceras de baja; asunto con el nombre, cuerpo
   en portugués con el viaje y el enlace `/u/…`. La importación queda
   `terminado`.
6. Contactos: cada fila con su contacto ((a) y (f) reutilizan el existente),
   etiquetas `formulario` + la extra (+ `seguimiento` en a y g), (c) sin
   teléfono y con email, `?tags=formulario` los trae, 7 leads en la primera
   etapa del pipeline.
7. Reimportar el mismo archivo: la vista previa dice 7 ya importadas; cero
   plantillas y cero correos nuevos.
8. SMTP caído (`POST /api/dev/email-mock {failing:true}`): (h) recibe su
   plantilla igual; su correo queda `fallo` con `nextAttemptAt`, sin detalles
   del servidor en el motivo, la importación sigue activa. Se levanta el SMTP,
   `POST /api/lead-imports/:id/retry {channel:"email"}` reabre 1, el barrido
   lo envía (un solo correo, sin segunda plantilla) y la importación termina.
9. Una importación posterior de (f) salta su correo (`baja_correo`).
10. La lista de importaciones trae los contadores por canal (3 WhatsApp, 5
    correos).

## Fase 2 — `EMAIL` apagado

1. `GET`/`PUT /api/settings/email` → 404. La página `/settings/email` pinta la
   frontera 404 (Next responde 200 porque el `loading.tsx` de Ajustes ya
   mandó el armazón; lo mismo pasa con `/settings/messenger` o `/settings/ads`
   apagados) y la pestaña Correo no aparece.
2. Importar una fila con `sendEmail: true`: la vista previa dice correo
   apagado (`correo_apagado`); el barrido manda solo la plantilla de WhatsApp,
   el correo queda `no_aplica/correo_apagado`, ningún correo sale y la
   importación termina.

## Revisión manual en navegador

Contactos → Importar leads con el CSV real (solo vista previa, F4), detalle de
la importación (barras de avance, filtros por estado, Pausar/Reanudar,
Reintentar fallidos), Ajustes → Correo, página pública `/u/<token>`.
