---
name: coolify-infra
description: Coolify UUIDs, URLs y endpoints de API para deploy/monitoreo de Soci CRM (prod + staging)
metadata:
  type: project
---

- Panel Coolify: `http://2.25.152.115:8000/`. Proyecto **Soci**:
  `project/z6y6xfbinopynygampj8y5cu/environment/j5nuvci1uuolaza37r4bt2s2`.
- App producción `soci`: uuid `lggsp991scbhy7gstufmnk2w`, rama `main`, dominio
  `https://soci.vibedigital.agency`.
- App staging `soci-staging`: uuid `gfage7bfpteik9o8c5kfh13p`, rama de fase
  actual (`phase/1` al 2026-09-07, sube conforme avanzan las fases — verificar
  con `GET /api/v1/applications/<uuid>` antes de asumir), dominio
  `https://soci-staging.vibedigital.agency`.
- Credenciales (`COOLIFY_URL`, `COOLIFY_TOKEN`, `COOLIFY_APP_UUID`,
  `COOLIFY_STAGING_UUID`) viven en un `.env` fuera del repo (histórico: scratchpad
  de sesión `soci.env`) — pedir al usuario si no está disponible; nunca van al
  repo. Token root, expira ~2026-12-02.
- Endpoints usados: `POST /api/v1/deploy?uuid=<uuid>` → dispara deploy y
  devuelve `deployment_uuid`; `GET /api/v1/deployments/<deployment_uuid>` →
  `status` (`in_progress`/`finished`/`failed`) + `commit`; `GET
  /api/v1/applications/<uuid>/logs?lines=N` → tail de logs de contenedor; `GET
  /api/v1/applications/<uuid>` → `status` (`running:healthy`), `git_branch`,
  `fqdn`, `health_check_enabled/path`.
- Healthcheck de Coolify (`health_check_enabled`) está DESACTIVADO en ambas
  apps porque la imagen no trae `curl` — el Dockerfile tiene su propio
  healthcheck interno. `/api/health` SÍ responde bien vía HTTPS público en
  ambos entornos (verificar con curl directo, no confiar en el campo de
  Coolify). El `health_check_path` configurado en el recurso staging aparece
  como `/` (no `/api/health`) — es config de plataforma sin efecto real,
  ignorar y verificar siempre `/api/health` manualmente.
- Migraciones Drizzle corren al ARRANCAR el contenedor (no hay Pre-Deployment
  Command separado en Coolify) — confirmar en el log tail la línea
  `[migrate] migraciones aplicadas` antes de "Ready in Xms" de Next.js.
- `/api/health` responde `{"ok":true,"version":"...","commit":"<hash corto>"}`
  — usar el `commit` de la respuesta para confirmar que el deploy correcto
  quedó sirviendo (no solo que el deploy en Coolify marcó `finished`).
