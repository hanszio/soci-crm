# Oficio de agencia de turismo: lo que enseñan las conversaciones reales

Fuente: el WhatsApp Business de una agencia de Cusco, exportado el 2026-12-18.
Son 396 chats y 13 139 mensajes, de julio a diciembre de 2026. Quedaron unos
320 chats de clientes; el resto eran proveedores, personal o spam. El documento
está **anonimizado**: no lleva nombres, teléfonos ni datos de clientes, y los
precios solo aparecen como rangos.

Es **referencia de oficio para cualquier agencia**, no la voz de ninguna. En el
CRM se aplica así (spec 026):

- **Oficio del rubro** (`agent_profile.playbook = turismo`). Son las pautas
  generales que el agente suma a su prompt. El código está en
  `src/server/ai/tourism.ts`.
- **Calidez** (`agent_profile.warmth`: sobria | equilibrada | cálida). Es la
  base de cada marca. El agente la mueve como mucho un escalón según cómo
  escribe el cliente y de dónde es, y nunca baja de la cortesía.
- **El tono, el trato y las frases** siguen siendo de cada marca: los campos
  Tono, Trato y Saludo de Ajustes → Agente.

## 1. Quién escribe y por qué

- **Origen.**
  - La mayoría llega por publicidad en redes: TikTok, reels, anuncios con botón
    a WhatsApp y el catálogo de WhatsApp.
  - Escriben "info", "precio", mandan una captura del anuncio o pegan el
    formulario "nombre / fecha / personas / tour".
  - Pocos llegan por recomendación y casi ninguno por la web.
- **Qué piden.** Sobre todo tours de un día de aventura y paisaje (cuatrimotos,
  glaciar, Montaña de Colores, Valle Sagrado) y Machu Picchu. Los paquetes de
  varios días piden mucha más asesoría.
- **Procedencia, por el prefijo del teléfono.**
  - Perú: alrededor del 60% (turismo interno).
  - Colombia: alrededor del 10%, empujado por un anuncio dirigido.
  - Chile, Costa Rica, Brasil, España, EEUU y otros: pocos chats.
  - Sin dato: alrededor del 25%.
- **Conversión.** Entre el 20% y el 30% de los chats llega a una reserva con
  pago. Casi todos los demás se quedan en "info enviada" sin seguimiento.

## 2. El embudo y lo que pide cada etapa

| Etapa | Pregunta el viajero | Necesita la agencia |
|---|---|---|
| Primer contacto | precio, "¿hay para mañana?" | tour, fecha, personas (y edades si hay niños) |
| Información | qué incluye, horario, recojo, dificultad, altura | PDF o ficha del catálogo, resumida |
| Cotización | total para su grupo, descuento de grupo | opciones (individual/doble, compartido/privado, nacional/extranjero) |
| Reserva y pago | cómo pago, si aceptan tarjeta, cuánto adelanto | nombre completo, celular, hotel; pasaporte en paquetes con tren |
| Previo al viaje | hora exacta de recojo, punto de encuentro, qué llevar | confirmación en formato fijo y lista de qué llevar |
| Durante | "no los veo", "¿dónde están?" | guía localizable y referencias visuales del punto |
| Posventa | casi nunca escribe | gracias, reseña (una vez, sin insistir) y fotos |

## 3. Lo que más frena la compra

1. **Silencio o demora.** "Disculpa la demora" aparece decenas de veces. Quien
   pregunta "para hoy" y espera una hora ya contrató a otra agencia.
2. **Precios incoherentes** entre chats: el mismo tour a dos precios, y el
   adelanto o el recargo por tarjeta que cambian según quién atiende.
3. **Extras descubiertos tarde,** como entradas, ducha caliente, bolsa de
   dormir o agua. Generan los peores reclamos.
4. **Políticas enviadas después del pago.** La cancelación de último momento
   sin política previa terminó en "esto es una estafa".
5. **Desconfianza.** Preguntan "¿tienen oficina?" o "¿son formales?". Se
   resuelve con calma, con razón social, RUC, licencia y reseñas.
6. **Pagos del extranjero.** Las tarjetas fallan por el bloqueo de compras
   internacionales del banco, y los enlaces de pago caducan.
7. **Cupos de Machu Picchu y trenes agotados.** Sin una alternativa (otra
   fecha u otro circuito), la venta se pierde.

## 4. Lo que funciona

- **Contestar lo que preguntaron,** con el dato real, y después pedir lo que
  falta, una cosa por mensaje.
- **Dar las dos opciones con el total para su grupo:** "Para 2: una doble por X
  o dos simples por Y".
- **El monto exacto del adelanto, no el porcentaje:** "Serían X de adelanto y Y
  el día del tour".
- **Confirmar la reserva en formato fijo:** fecha, nombre, tour, turno,
  modalidad, punto de encuentro con hora y saldo. Después, la lista de qué
  llevar.
- **Honestidad que cuida al cliente:** "con un niño de 6 no lo recomiendo, pero
  hay esta otra opción", o "descansa hoy, mañana el tour".
- **Urgencia legítima:** los permisos y entradas se agotan, y quedan pocos
  espacios el fin de semana.

## 5. Errores que el agente no debe repetir

- Mandar la plantilla de bienvenida dos veces, o después de que ya respondió
  una persona.
- Responder "¿para cuándo?" a quien preguntó "¿cuánto cuesta?".
- Pegar la ficha de 20 líneas a quien preguntó una sola cosa.
- Volver a pedir datos que el cliente ya dio.
- Mezclar tú y usted, usar apodos ("mami", "bella") o escribir con faltas
  ("haber", "a subido").
- Pedir pruebas médicas para tramitar un reembolso.
- Cerrar un mensaje sin un siguiente paso.

## 6. Calidez según procedencia (tendencias, no estereotipos)

La señal más fuerte es **cómo escribe el cliente**; el país solo ajusta.

| Procedencia | Lo que se observó | Ajuste |
|---|---|---|
| Perú | corto y directo ("info", "precio", "para mañana"), poca charla; valora la rapidez, la tarifa nacional y pagar fácil | igual que la marca, breve |
| Colombia | formal y respetuoso (usted, signos completos); algunos muy cercanos | igual que la marca |
| Costa Rica, Centroamérica, Caribe, Uruguay | conversador y afectuoso (diminutivos, "Dios le pague", corazones) | un escalón más cálido |
| Chile, Argentina | detallistas con lo que incluye; una omisión molesta más que el precio | igual que la marca, máxima claridad |
| Brasil | cordial; opciones claras con una recomendación razonada | igual que la marca |
| EEUU, Canadá, Europa del norte | preguntas concretas (horario, tamaño del grupo, idioma del guía) | un escalón más sobrio y más preciso |
| Japón, Corea, China | (sin datos propios) cortesía formal y precisión | un escalón más sobrio |

Peruanos y colombianos tienen datos de sobra. El resto viene de pocos chats y
de pautas generales de trato intercultural, y conviene revisarlo cuando haya
más conversaciones.

## 7. Lo que cada agencia debe cargar en su conocimiento

El agente solo dice lo que está escrito: el oficio **no** le da datos. Para que
pueda contestar lo que los viajeros preguntan siempre, la agencia debe cargar:

- Por tour:
  - qué incluye y qué no;
  - entradas aparte, con su monto y si se pagan en efectivo;
  - duración, turnos y horas de recojo y de regreso;
  - dificultad y altura;
  - edad mínima.
- Tarifas: individual y doble, compartido y privado, nacional y extranjero, y
  el descuento de grupo autorizado.
- Reserva: el porcentaje de adelanto, los medios de pago con su recargo y los
  datos que se piden al reservar.
- Políticas de cancelación, cambios y tardanza.
- Puntos de encuentro con referencia visual.
- Datos de la empresa: razón social, RUC y licencia.
- Machu Picchu: circuitos, anticipación necesaria, trenes y buses.
- Recomendaciones para la altura y qué llevar en cada tour.

> **Ojo al redactar las fichas.** Con Jev encendido, cuando el agente está
> seguro responde pegando la ficha tal cual. Cada ficha se escribe como se le
> diría al cliente. Las reglas internas ("cómo decirlo", "nunca confirmes…")
> van en Instrucciones del agente, nunca en una ficha.
