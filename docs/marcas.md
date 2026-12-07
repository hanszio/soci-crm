# Marcas: varias agencias dentro de una empresa

Diseño completo: [specs/023-marcas/spec.md](../specs/023-marcas/spec.md).

## Qué es por marca y qué por empresa

| Por marca | De la empresa |
|---|---|
| Número de WhatsApp (y cuenta de Meta), agente, agenda, plantillas, anuncios (CAPI), conversaciones, leads, citas | Usuarios, contactos, etapas del embudo, conectores de reunión, proveedor de IA |
| Fichas, documentos, catálogo y variantes: de una marca **o compartidos** (`brand_id` nulo) | |

Toda empresa tiene una marca por defecto. Con una sola marca la pantalla y el comportamiento no cambian.

Código: `src/server/brands/` (marcas) · `src/lib/auth/permissions.ts` (roles y marcas visibles) · `src/server/contacts/house-profile.ts` (cliente de la casa) · `src/server/jobs/service-sweep.ts` (paso a operaciones) · `src/server/whatsapp/coexistence.ts` (número que sigue en la app WhatsApp Business).

## Alta desde una plantilla

```bash
node scripts/org-apply.mjs --config docs/plantillas/inkasmundo.json \
  --base http://localhost:3100 \
  --admin-email tu@correo --admin-password ••• \
  --owner-email inkasmundo@local.test --owner-password •••
```

`brands` en la plantilla:

- Campos: `name`, `slug`, `color`, `logo`, `address`, `timezone`, `businessHours`, `profile`, `kb`, `knowledge`, `calendar`, `variants`, `catalog`, `waMockPn`.
- La marca con `default: true` (o la primera) es la marca por defecto; los bloques de primer nivel de la plantilla también van a ella.
- Las demás se reconocen por `slug`: repetir la carga no duplica marcas.
- `shared.kb` y `shared.knowledge` valen para todas. `audience` (`ventas`, `operaciones`, `ambos`) dice a quién sirven.
- `houseRecognition` (`interno` o `abierto`) y `stages` (`{ "En curso": "En viaje" }`).
- Lo que empieza con `PENDIENTE` no se carga.
- `waMockPn` conecta un número de prueba (solo funciona con wa-mock; contra Meta real responde error). Una marca con otro número conectado no se toca.
- Repetir la carga vuelve a aplicar identidad y agente de la plantilla: pisa lo editado en pantalla en esos campos.

## Pendientes de Inkas Mundo

Correo de la dueña, color, logo, dirección, horario y elemento diferenciador de cada marca (`differentiator` es solo una nota: llevarlo a las instrucciones del agente). Tours genéricos, provisionales y sin precios hasta que existan sus sitios web.
