# Tareas — 024 File del pasajero

## Fase 1 (hecha en local, 2026-12-17; sin commit ni deploy)

- [x] Esquema: columnas del titular en `contact`, tabla `trip`, migración `drizzle/0028_file_pasajero.sql` re-ejecutable con relleno de viajes desde leads ganados.
- [x] `src/lib/countries.ts` (países, banderas, gentilicios, sugerencia por prefijo) y `src/lib/traveller.ts` (validación, precedencia manual > cliente).
- [x] Viajes: `syncTripForLead` dentro de `moveLeadToStage` y al editar fechas/monto del trato.
- [x] API: `PATCH /api/contacts/[id]` con `traveller`, `GET /api/contacts/[id]/file`, export de privacidad con File y viajes, `/api/bot/context` con `traveller`.
- [x] IA: campo `traveller` en toda acción, File en el prompt del turno siguiente, nunca deduce nacionalidad.
- [x] UI: `FilePanel` en Bandeja y Pipeline, página completa `/contacts/[id]`, selector de país.
- [x] Filtros de nacionalidad (y marca) en Bandeja, Pipeline, Operaciones, Citas y Contactos; marcas aplicadas también en Citas, Operaciones y Contactos.
- [x] Pruebas: `tests/unit/file-pasajero.test.ts`, `scripts/e2e-file-pasajero.mjs` (31/31 con JEV off y on), regresión `e2e-selftest` (471/471 JEV off, 486/486 JEV on), guion `tests/e2e/us-file-pasajero.md`.
- [x] Revisión en navegador: Andean (Pipeline, Citas, Operaciones, Contactos, File completo, edición) e Inkas Mundo (Bandeja con 3 marcas + nacionalidad), móvil 390 px.

## Pendiente

- [ ] Ejemplo real de file de Andean/Inkas (pedido a Hans) para ajustar campos.
      Al 2026-12-18 la agencia aún no le pasa su formato de file. F2 espera ese
      formato.
- [ ] F2: acompañantes, documentos cifrados, pagos.
- [ ] F3: PDF con logo (`@react-pdf/renderer`).
- [ ] F4: memoria IA y promociones con vigencia.
- [ ] Antes de staging: respaldo, aplicar 0028, revisar relleno de viajes con datos reales.
