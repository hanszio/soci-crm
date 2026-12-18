# Guion E2E — File del pasajero (024, Fase 1)

Automatizado en `scripts/e2e-file-pasajero.mjs` (base limpia, mocks encendidos):
`node --env-file=.env scripts/e2e-file-pasajero.mjs`

1. Un cliente escribe por WhatsApp contando que viaja desde Brasil y es vegetariano. El agente responde y el File queda con nacionalidad BR (fuente `cliente`), "Sr. José" y dieta.
2. La Bandeja muestra la bandera; el prompt del siguiente turno trae el File ("no lo vuelvas a preguntar").
3. El asesor corrige la nacionalidad a Portugal y agrega email: queda como manual y la IA ya no lo pisa. Un país inválido responde 422 sin tocar nada.
4. Camino infeliz: el agente manda basura en `traveller` (país inexistente, email roto, tratamiento numérico). El turno sigue, el cliente recibe respuesta y no se guarda nada inválido.
5. Contactos filtra por `?nationality=PT`, `BR` y `__none`, con conteos por país.
6. Viajes: ganar con fecha crea un viaje confirmado; reprogramar mueve ese viaje; cerrar lo deja realizado; reabrir no lo toca; ganar otra vez crea un segundo viaje; perder cancela solo el abierto. El historial trae etapas y viajes.
7. La exportación de datos del contacto incluye File y viajes.

Revisión manual en navegador: panel del File en Bandeja y Pipeline, página `/contacts/[id]`, selector de país con búsqueda, sugerencia por prefijo, filtro de nacionalidad combinado con marcas en Inkas Mundo.
