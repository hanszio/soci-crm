# US — Idiomas del agente (021)

Automatizado en `scripts/e2e-selftest.mjs` (`idiomasChecks`). Empresa propia, mocks encendidos.

1. Una empresa nueva atiende solo en español: a un mensaje en inglés le contesta con el saludo del negocio, en español.
2. `PUT /api/agent/profile` rechaza un idioma que no existe, idiomas repetidos y la lista vacía; acepta `["es","en","pt"]`.
3. Mensaje en inglés → saludo en inglés con el nombre del agente y del negocio. En portugués → saludo en portugués. En español → el saludo que escribió el negocio, intacto.
4. Tras un «ok», pedir una persona en inglés responde la frase de traspaso en inglés y la conversación queda en manos del equipo. Lo mismo en portugués y en español.
5. Camino infeliz: «Please stop messaging me» con las reglas en `on` → confirmación de baja en inglés, y el agente ya no le escribe.

Sin automatizar (necesita un LLM real): que la respuesta redactada salga en el idioma del cliente y traduzca bien el conocimiento.
