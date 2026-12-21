# Guion E2E — Pedir un programa por su duración

Automatizado en `scripts/e2e-programa-duracion.mjs` (app viva, mocks encendidos).

1. Llega el texto del anuncio («Gostaria de saber mais sobre o pacote de 7 dias e 6 noites»): sale el PDF de esa duración en el idioma del cliente, con el saludo, y después una pregunta por la fecha y las personas. Sin pasar por el modelo.
2. Si vuelve a nombrar el programa, el PDF no se repite.
3. Si el mensaje trae además una pregunta, contesta el modelo y el PDF va igual.
4. En español va el archivo en español.
5. Camino infeliz: piden una duración que no existe. No se envía otro PDF y el modelo recibe que no la hay y cuál es la más cercana.
