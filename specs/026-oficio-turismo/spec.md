# 026: Oficio de turismo y calidez variable

**Pedido (Hans, 2026-12-17):** exportar las conversaciones de clientes del
WhatsApp Business de Andean Treks y usarlas como referencia general del CRM para
agencias de turismo. El tono debe seguir siendo distinto en cada agencia, y la
cortesía debe tener una calidez variable que también depende de la procedencia
del cliente.

## Hecho (local, `phase/2`, sin commit)

- **Respaldo** en `~/Documents/Respaldo WhatsApp Andean Treks/2026-12-18/`:
  `raw.json`, `conversaciones/<chat>/chat.{txt,json}` e `INDICE.md`. Son 396
  chats y 13 139 mensajes. Se exportaron desde WhatsApp Web; el historial viejo
  se pidió al teléfono chat por chat. Queda fuera del repo.
- **Análisis** de unos 320 chats de clientes, anonimizado, en
  `docs/turismo-oficio.md`.
- **Migración `0029_agente_calidez`:** agrega a `agent_profile` las columnas
  `playbook` (`general`|`turismo`, por defecto `general`) y `warmth`
  (`sobria`|`equilibrada`|`calida`, por defecto `equilibrada`). Con los valores
  por defecto el prompt no cambia.
- **`src/server/ai/tourism.ts`:** contiene `TOURISM_PLAYBOOK` (el oficio,
  supeditado a una regla madre: no dar ningún dato que no esté escrito) y
  `renderWarmth`. Esta función toma la base de la marca y la ajusta un escalón
  según la procedencia. La procedencia dicha por el cliente en el File manda; el
  prefijo del teléfono es solo una pista que el agente no le menciona. El oficio
  no va en modo operaciones.
- **Prompt:** el bloque de CALIDEZ va después del Tono de la marca, y el OFICIO
  va después de la calidez.
- **Pipeline:** `loadTravellerFile` devuelve además el origen (nacionalidad y
  país por el teléfono).
- **Ajustes → Agente:** se agregaron los selectores «Calidez» y «Oficio del
  rubro». La API `/api/agent/profile` los lee y los guarda.
- **Plantillas de agencias** (andeantreks, allpandina, machupicchumax,
  urosexpeditions, inkasmundo): `playbook: turismo` y la calidez de cada una
  según su tono. Inkas Mundo queda en equilibrada, Qispi en cálida y Adventures
  en sobria. **Hans los aprobó el 2026-12-18**; cada empresa puede cambiar los
  suyos en Ajustes.

## Segunda vuelta (2026-12-18, a pedido de Hans)

- **Más vendidos en el conocimiento de Andean** (`docs/plantillas/andeantreks.json`):
  - Cuatrimotos a Piuray, Huaypo y Salineras: S/ 100 simple y S/ 150 doble.
  - Glaciar Quelccaya: S/ 130.
  - Montaña de Colores en ATV + Valle Rojo: USD 95 simple y USD 68 por persona
    en doble.
  - Cuatrimotos a Moray y Maras: USD 59.

  Las fuentes son las fichas que la agencia envía por WhatsApp (las de
  diciembre de 2026) y los PPTX de `Itinerarios`.
- **Regla aproximada del adelanto.** Hans indicó que el adelanto es interno y
  depende del tour, la fecha, el horario y la disponibilidad. Queda así:
  - Tours de un día: alrededor del 40–50% del total, o desde USD 10 por
    pasajero en las fichas en dólares.
  - Programas de 2 a 5 días: alrededor de USD 150 por pasajero.
  - Paquetes de una semana o más: desde unos USD 150 por pasajero.
  - Sube con una fecha cercana, temporada alta, servicio privado o grupo
    grande; baja con mucha anticipación.

  El agente siempre lo da como aproximado. La ficha está redactada para el
  cliente y la regla interna va en las instrucciones.
- **Lección:** con Jev en `on`, Jev pega la ficha tal cual. La primera versión
  de la ficha del adelanto, que traía notas internas, le llegó así al cliente.
  Las fichas se escriben para el cliente; las reglas van en Instrucciones.
- **PPTX con errores que no cargué** (avisados a Hans):
  - Ausangate dice "VISITA: Camino Inca y Machu Picchu".
  - El paquete Arequipa–Cusco–Puno de 9D/8N marca USD 9 999.
  - El paquete de 8D/7N (USD 3 479) cuesta más que el de 19D (USD 2 379.99).
  - En la página "incluye" de Maras y Moray dice "INCA JUNGLE".
  - Camino Inca, Inca Jungle, Ausangate y Valle VIP marcan todos USD 479.
- **Pendiente de Hans (2026-12-18):** está fijando los precios de los tours
  full day y de algunos paquetes. Cuando termine, regenerar los PDF de
  itinerarios (ES/EN/PT) con esos precios y cargarlos al catálogo. Hasta
  entonces no se carga ningún PDF de itinerario.

## Verificación

**Segunda vuelta (2026-12-18):**

- Typecheck, lint, 1967 tests unitarios y `next build` en verde.
- E2E (webpack, base limpia): 486/486 con JEV=on y 471/471 con JEV=off.
- Nuevo: Jev ya no pega tal cual una ficha de más de 450 caracteres
  (`fichaFitsDirect`). Esa ficha la redacta el modelo, que contesta solo lo que
  preguntaron.
- Prueba en vivo con el pipeline completo (Haiku de Andean, wa-mock):
  - Cliente de Colombia, adelanto del Quelccaya para 3: «el total sería
    S/ 390; el adelanto suele ser alrededor del 40% al 50%, unos S/ 156 a
    S/ 195; el monto exacto te lo confirma un asesor». Es correcto.
  - Cliente de Perú, cuatrimotos para 2: cita S/ 150 en doble y luego ofrece
    horarios de llamada con un asesor. Es el flujo de agenda de Andean en
    local; la frase de entrada no dice que esos horarios son de una llamada.
  - Cliente de Alemania, en inglés: Jev bloqueó la respuesta y salió «I'd
    rather confirm…». Es el límite de idioma ya conocido (021, conocimiento en
    español), no algo del 026.

**Primera vuelta:**

- 1966 tests unitarios verdes, incluidos los nuevos de `tourism.test.ts` y
  `agent-prompt.test.ts`. Typecheck y lint limpios.
- E2E completo (JEV=off) de otra sesión sobre el mismo árbol: 471/471.
- **En vivo con Haiku real** (la clave de Andean en local; el prompt real con su
  conocimiento, sin fragmentos):
  - La primera versión del oficio **aumentó las invenciones**: 4 de 5
    respuestas inventaban lo incluido y una inventó un precio. La línea base
    estaba en 1 de 6.
  - Reescrito con la "regla madre" y un ejemplo de qué decir si falta el dato:
    1 de 8 inventa lo incluido y ninguna inventa precios, al nivel de la línea
    base.
  - La calidez varía como se pidió: con la marca sobria no hay emojis y el
    texto es contenido; con la cálida aparecen emoji y "¡felicidades!".
  - Al cliente de EEUU se le bajó la efusividad.
- Pendiente: `pnpm build` (no puede correr junto al `next dev` de otra sesión).
  Falta también medir con fragmentos reales (en el pipeline completo) y con
  Sonnet.

## Hallazgos para el negocio (no son código)

- El producto que más se vende por WhatsApp (cuatrimotos) casi no aparece en el
  conocimiento local de Andean. Las fichas reales del WhatsApp deberían cargarse
  como conocimiento.
- Entre chats hay precios, adelantos (30/40/50%) y recargos por tarjeta
  (5/6/7/8%) distintos. Conviene fijar una sola tarifa para que el agente no
  herede la inconsistencia.
- Un chat interno de la agencia tiene contraseñas y cuentas bancarias en texto
  plano. No entra al CRM, pero conviene limpiarlo del teléfono.
