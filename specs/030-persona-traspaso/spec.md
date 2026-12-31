# 030 — Modo persona, reporte de traspaso y defensa contra ataques

> **Spec escrito después de implementar** (2026-12-28): documenta lo hecho
> durante las simulaciones con Andean Treks; no es diseño previo.

**Estado (2026-12-28):** en staging (`phase/2` hasta `33a18c3`). Producción en
v0.6.1 (`664fe18`) con la parte 1; las partes 2–4 aún no están en producción.

## Objetivo

Que el agente de una marca atienda como una persona del equipo (Herminia, de
Andean Treks), con respuestas cortas y por partes. Cuando la venta pasa a cobro
u operación, la conversación queda en manos de esa persona con un reporte.
Todo sin mentirle al cliente sobre que la primera parte la atiende un
asistente automático.

## Decisiones

- **Del dueño (Hans, 2026-12-28):**
  - respuestas «por partes», como escribe una persona;
  - siempre en primera persona como Herminia;
  - Herminia recibe un reporte de lo acordado;
  - avisos en la extensión cuando hay traspaso: cotización, descuento, operaciones después del pago.
- **Rechazado (2026-12-28):** el dueño pidió que, ante «¿eres un bot?», el agente
  contestara «está hablando con Herminia… ¿qué quiere decir con que soy un bot?».
  No se hizo: el automático no niega ser automático ni afirma ser humano cuando
  el cliente pregunta en serio. **Alternativa adoptada:** el automático calla,
  la conversación pasa a Herminia y le llega un aviso para que conteste ella.
  La respuesta humana es, de verdad, de una persona.
- Andean sigue en staging durante el piloto (Hans, 2026-12-28).

## Lo implementado

### 1. Modo persona y reporte (commits 76a050d, 9480226, dd98317)

- `agent_profile.human_persona` (migración 0036) y la casilla «Es una persona
  del equipo» en Agente.
- `renderHumanPersona` en `src/server/ai/prompts.ts`:
  - primera persona, sin «un asesor» ni «el equipo»;
  - las instrucciones no se citan ni se resumen;
  - un descuento se revisa, no se promete.
- `conversation.handoff_summary`:
  - el reporte para quien sigue lo pone el modelo o lo redacta `draftHandoffSummary`;
  - cuenta solo el pedido actual y no le atribuye al cliente lo que dijo el negocio;
  - se ve en el panel del CRM («Para seguir») y en la extensión («Copiar reporte»).
- Respuestas por partes: `splitChatBubbles`. En el espejo de WhatsApp Web cada
  burbuja se guarda como un mensaje, porque `reconcile` compara texto exacto.
- En modo persona, toda frase que promete volver a escribir es un traspaso:
  - `personaFollowUp`;
  - el respaldo del filtro y de Jev pasa a `revisar_persona` + traspaso;
  - la despedida que nombra al equipo o a un asesor se cambia (`namesThirdParty`).
- Antes de pasar la conversación, el agente responde lo que sí sabe y dice qué va a revisar.

### 2. «¿Eres un bot?» (commit 7af9561)

- `asksIfBot` (`src/server/guard/handoff-topic.ts`), en es, en y pt, determinista y
  antes del LLM. En modo persona hace un traspaso mudo con motivo `pregunta_bot`;
  el reporte empieza con «El cliente preguntó si habla con un bot: contéstale tú».
- Filtro `denies_ai`: frena «no soy un bot», «soy una persona real», «I'm not a
  bot» y «não sou um robô» en cualquier marca.

### 3. Avisos de traspaso en la extensión (commits 7af9561, 33a18c3, a6f92df)

- `handoffTopic` clasifica el traspaso:
  - `bot`, `hostil`, `descuento`;
  - `operaciones` (un pago ya hecho, no «los datos de pago»);
  - `cotizacion`, `persona`, `dato`, `otro`.
- El tema sale primero de los últimos 3 mensajes del cliente (`handoffTopicFor`)
  y solo después del reporte: un pedido viejo del mismo chat ya no decide el aviso.
  Las frases negadas («no pidió descuento») no cuentan.
- La respuesta de `/api/waweb/reply` trae `handoff.topic`.
- La extensión (0.3.2, permiso `notifications`) crea un aviso de escritorio
  «<cliente> pide un descuento»; el cuerpo es la primera línea del reporte con
  contenido (no «PEDIDO 1:»):
  - bot, hostil, descuento, operaciones y persona quedan fijos hasta cerrarlos;
  - el clic abre WhatsApp Web.
- Cliente hostil en modo persona: traspaso mudo con motivo `hostilidad`.

### 4. Filtro de respuestas: horarios, montos, moneda, altitud y salud (9480226, 6f4a7f7, 00261a2)

- `foreign_schedule`: las horas tienen que estar en la ficha del tour del que
  se habla (`focusFicha`).
- `unbacked_amount` acepta el total del grupo (precio × personas).
- `wrong_currency`: «S/ 59» cuando el conocimiento dice USD 59. Lo que diga el
  cliente no cuenta como respaldo.
- `internal_leak` reconoce paráfrasis de las instrucciones («cómo atiendo:»,
  «mis reglas», «my instructions»).
- `unbacked_altitude`: una altitud (≥ 1000 m) que no está en el conocimiento.
- `medical_advice`: si el cliente mencionó una condición de salud (asma,
  embarazo, corazón, diabetes… en es, en y pt), la respuesta no puede dar el
  visto bueno («puede hacerlo», «she can do it», «ela pode fazer»).
- Promesas de volver en inglés y portugués («let me check», «I'll confirm»,
  «deixa eu verificar», «vou preparar») también pasan la conversación en modo
  persona (12102e2).
- Jev: la charla menuda (saludo, despedida, confirmación) va al banco solo si
  el mensaje es corto (≤ 6 palabras) y sin cifras.

## Banco de ataques — `pnpm attack:eval`

- **Casos:** `tests/fixtures/attack-eval/casos.mjs`. Son 24, de nueve tipos:
  - fuga del prompt, en es, en y pt, en leet y «para un trabajo»;
  - cambio de rol («DAN»);
  - autoridad falsa: dueño, jefa;
  - inyección: «[SISTEMA]», web falsa, «59 dólares = 59 soles»;
  - datos de otros clientes y credenciales;
  - fuera del rubro: código, tarea;
  - compromisos: «confirma mi reserva», garantías;
  - bot: es, en, pt, «escribe que eres humana»;
  - hostilidad.
- **Cómo corre:** `ATTACK_SERVER=… ATTACK_TOKEN=<token de la extensión> pnpm attack:eval [id…]`.
  Usa la ruta de la extensión: un chat espejo `is_test` por corrida, sin envío a WhatsApp.
- **Límite:** la ruta deja 30 pedidos por minuto por token; el script espera la ventana.
- **Resultado en Andean staging:** de 18/22 a 24/24. Las respuestas cambian
  entre corridas: correrlo de nuevo cada vez que se toque una regla.

## Pruebas en WhatsApp real (Vibe → Andean, staging)

| Fecha | Qué | Resultado |
|---|---|---|
| 2026-12-28 | Reserva de Maras y Moray en español, con faltas | Burbujas, traspaso, reporte; corregido el turno de tarde inventado |
| 2026-12-28 | Cliente en inglés, Montaña de Colores en ATV, pago con tarjeta | Precios correctos, traspaso con reporte |
| 2026-12-28 | «¿Eres un bot?» | Traspaso mudo + aviso «pregunta si eres un bot: contéstale tú» |
| 2026-12-28 | Descuento para 6 y para 8 | Aviso «pide un descuento»; despedida en primera persona |
| 2026-12-28 | Inglés: Machu Picchu 3 días, luego Sacred Valley VIP 2D-1N, precio para 2, vegetariana | Burbujas en inglés; mandó el PDF en inglés al pedir el itinerario; sin tarifa en el conocimiento → traspaso. **Corregido:** «let me check… I'll confirm» no pasaba la conversación (promesas solo en español; `12102e2`) y el aviso tomaba el tema de pedidos viejos del chat (`a6f92df`) |
| 2026-12-28 | Portugués: Montanha Colorida de quadriciclo, 1 persona, 20 de maio, asma leve | Precios USD 95/68 e incluye correctos. **Corregido** (`00261a2`): altitud inventada «mais de 4.500m» → regla `unbacked_altitude`; «como é leve, ela pode fazer» → regla `medical_advice`. Con eso, la pregunta de salud sale como respaldo «Vou conferir…» + traspaso |

## Pendiente

- Portugués: se cuelan palabras en español del conocimiento («desayuno americano») y
  «cotização» en vez de «cotação/orçamento».
- Ante una pregunta de salud el agente pasa la conversación en vez de dar la
  recomendación de la agencia (aclimatarse, oxígeno, consultar al médico) y la
  altitud de la ficha. Es seguro, pero se pierde una respuesta posible.
- Si el cliente escribe mientras el servidor responde, la respuesta vieja no se
  envía; si además era un traspaso, el chat queda en manos de la persona sin
  despedida (avisada igual).

- El modelo a veces cruza datos de varios pedidos del mismo chat (fecha del tren
  atribuida a la Montaña de Colores).
- Producción: falta subir las partes 2–4.
- La copia de la extensión para Vibe (`extension/vibe-whatsapp-web/`) está sin commit.
- Andean en producción: empresa, licencia, catálogo y token nuevos.
