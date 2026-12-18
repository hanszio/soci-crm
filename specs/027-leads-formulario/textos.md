# 027 — Textos de arranque (borrador para revisión de Hans)

Base: el ejemplo de Hans (2026-12-18) y `docs/turismo-oficio.md` (conversaciones
reales de Andean Treks). Criterios:

- Cálido y personal: saluda por su nombre, dice quién escribe y **por qué**
  escribe ("recibí tu formulario"), retoma lo que el lead contestó (los días de
  viaje) y cierra con **una sola pregunta** como siguiente paso.
- Sin promesas que el número no cumple: se quitó "me ligar" del ejemplo,
  porque el número de la API no recibe llamadas.
- Sin precios ni datos que no estén escritos (regla madre del oficio).
- Español con tú (trato de Andean). EE. UU.: un escalón más sobrio, menos
  emojis.

## Variables

| Variable | Valor | Si falta |
|---|---|---|
| `{{1}}` nombre | primer nombre del lead (`firstName`) | plantilla sin nombre no se usa: se salta a "Hola!" con la variante B |
| `{{2}}` quien escribe | nombre del agente de la marca (`agent_profile.name`, ej. "Killa") | — |
| `{{3}}` agencia | nombre de la marca | — |
| `{{4}}` viaje | respuesta de días, ya convertida: "uma viagem de 4 a 7 dias" / "un viaje de 4 a 7 días" / "a 4 to 7 day trip" | "uma viagem pelo Peru" / "un viaje por Perú" / "a trip to Peru" |

El idioma sale del **formulario** (sus preguntas están en portugués → `pt`); la
nacionalidad solo decide si el formulario no lo dice. En el CSV de ejemplo, los
5 leads con país EE. UU. llenaron el formulario en portugués: reciben `pt`.

Respuestas de días del formulario de ejemplo y su conversión:

| Valor en el CSV | pt | es | en |
|---|---|---|---|
| `-_de_1_a_3_dias` | uma viagem de 1 a 3 dias | un viaje de 1 a 3 días | a 1 to 3 day trip |
| `-_de_4_a_7_dias` | uma viagem de 4 a 7 dias | un viaje de 4 a 7 días | a 4 to 7 day trip |
| `-_mais_de_7_dias` | uma viagem de mais de 7 dias | un viaje de más de 7 días | a trip of more than 7 days |

## WhatsApp — plantilla de marketing `lead_formulario_bienvenida`

### Português (pt_BR)

```
Olá, {{1}}! 😊 Aqui é a {{2}}, da {{3}}.

Recebi o seu formulário e fiquei muito feliz em saber que você está pensando em conhecer o Peru e Machu Picchu! 🏔️

Vi que você pensa em {{4}}. Vou te ajudar a montar o roteiro ideal em Cusco, com todo o carinho e cuidado, para você viver a melhor experiência possível.

Qualquer dúvida, é só me responder por aqui. 💛

Me conta: para quando você está pensando em fazer essa viagem? ✈️
```

### Español (es)

```
¡Hola, {{1}}! 😊 Te saluda {{2}}, de {{3}}.

Recibí tu formulario y me alegra mucho saber que estás pensando en conocer Perú y Machu Picchu. 🏔️

Vi que piensas en {{4}}. Con mucho gusto te ayudo a armar el itinerario ideal en Cusco, con todo el cuidado, para que vivas la mejor experiencia posible.

Cualquier duda, respóndeme por aquí. 💛

Cuéntame: ¿para cuándo estás pensando hacer este viaje? ✈️
```

### English (en_US)

```
Hi {{1}}! This is {{2}} from {{3}}.

I received your form, and I'm so glad to hear you're thinking about visiting Peru and Machu Picchu. 🏔️

I see you're planning {{4}}. I'd love to help you put together the right itinerary in Cusco, with all the care it deserves, so you can have the best possible experience.

If you have any questions, just reply here.

Tell me: when are you thinking of traveling? ✈️
```

Nota: "Aqui é a {{2}}" asume agente en femenino (como "Killa" o "Maria"). Si
una marca usa un nombre masculino, su variante dice "Aqui é o {{2}}".

## Correo de arranque

Sale del correo corporativo de la agencia. "Responder" llega a ese mismo buzón.
El botón abre el WhatsApp de la marca (`https://wa.me/<número>`).

### Português

**Assunto:** {{nome}}, vamos planejar a sua viagem ao Peru? 🏔️

```
Olá, {{nome}}!

Aqui é a {{agente}}, da {{agência}}. Agradeço muito por preencher o nosso formulário: fiquei muito feliz em saber que você quer conhecer o Peru e Machu Picchu.

Vi que você pensa em {{viagem}}. Vou te ajudar a montar o roteiro ideal em Cusco, com todo o carinho e cuidado, para que você viva a melhor experiência possível.

Para começarmos, me conta:
• Para quando você está pensando em viajar?
• Quantas pessoas vão com você?

[ Falar comigo no WhatsApp ]

Se preferir, é só responder este e-mail.

Com carinho,
{{agente}}
{{agência}} · Cusco, Peru
{{dados da empresa: razão social, RUC, licença}}

—
Você recebeu este e-mail porque preencheu um formulário da {{agência}} no {{Instagram|Facebook}} em {{data}}.
Não quer receber mais e-mails? [Cancelar inscrição]
```

### Español

**Asunto:** {{nombre}}, ¿planeamos tu viaje a Perú? 🏔️

```
¡Hola, {{nombre}}!

Te saluda {{agente}}, de {{agencia}}. Gracias por llenar nuestro formulario: me alegra mucho saber que quieres conocer Perú y Machu Picchu.

Vi que piensas en {{viaje}}. Con mucho gusto te ayudo a armar el itinerario ideal en Cusco, con todo el cuidado, para que vivas la mejor experiencia posible.

Para empezar, cuéntame:
• ¿Para cuándo estás pensando viajar?
• ¿Cuántas personas viajan contigo?

[ Escríbeme por WhatsApp ]

Si prefieres, responde este correo.

Con cariño,
{{agente}}
{{agencia}} · Cusco, Perú
{{datos de la empresa: razón social, RUC, licencia}}

—
Recibiste este correo porque llenaste un formulario de {{agencia}} en {{Instagram|Facebook}} el {{fecha}}.
¿No quieres recibir más correos? [Darte de baja]
```

### English

**Subject:** {{name}}, shall we plan your trip to Peru?

```
Hi {{name}},

This is {{agent}} from {{agency}}. Thank you for filling out our form. I'm so glad to hear you'd like to visit Peru and Machu Picchu.

I see you're planning {{trip}}. I'd love to help you put together the right itinerary in Cusco, with all the care it deserves, so you can have the best possible experience.

To get started, tell me:
• When are you thinking of traveling?
• How many people are traveling with you?

[ Message me on WhatsApp ]

Or simply reply to this email.

Warm regards,
{{agent}}
{{agency}} · Cusco, Peru
{{company details: legal name, tax ID (RUC), license}}

—
You're receiving this email because you filled out a {{agency}} form on {{Instagram|Facebook}} on {{date}}.
Don't want more emails? [Unsubscribe]
```

Los datos de empresa (razón social, RUC, licencia) van en la firma porque la
desconfianza ("¿son formales?") es uno de los frenos de compra que muestran
las conversaciones reales.
