# Guía selfhost — MemoriuM 1.0

- **Fecha:** 2026-12-27
- **Alcance:** un nodo SQLite con `memorium serve` (Fastify): REST `/api/v1`, MCP Streamable HTTP `/mcp`, UI completa de curación y `/health`. Pensado para equipo pequeño selfhosted, sin SaaS ni servicios de pago.
- **Referencias:** [dashboard.md](dashboard.md) · [administration.md](administration.md) · [backup-restore.md](backup-restore.md) · [security-hardening.md](security-hardening.md) · [sync.md](sync.md) · [engram-migration.md](engram-migration.md) · [obsidian.md](obsidian.md) · [deploy/README.md](../deploy/README.md).

## 1. Modelo de despliegue

```text
Agentes MCP (stdio local) ── SQLite local
Agentes MCP / clientes HTTP ── HTTPS (reverse proxy) ── memorium serve ── SQLite /data + FTS5
Navegador (UI de curación) ── HTTPS (reverse proxy) ── memorium serve
```

- **Un solo proceso servidor:** `memorium serve` expone API REST, MCP Streamable HTTP, UI de curación, dashboard integrado (`/dashboard`) y health. No requiere Postgres, Redis ni servicios externos.
- **Bind por defecto loopback** (`127.0.0.1:8787`, `MEMORIUM_HOST`/`MEMORIUM_PORT`). Para contenedores, `MEMORIUM_HOST=0.0.0.0` dentro de la red de Compose y publica solo en `127.0.0.1` salvo que pongas delante un proxy TLS o un túnel.
- **Datos:** SQLite en `MEMORIUM_DATA_DIR` (`/data` en Docker). WAL, `busy_timeout`, `foreign_keys=ON`. No usar NFS/SMB: el arranque rechaza rutas UNC y falla si WAL no se puede activar.
- **TLS:** no se termina dentro del proceso Node. Usa Caddy/Nginx/Traefik o Cloudflare Tunnel/Tailscale (`--profile tls` incluido para Caddy). Activa `MEMORIUM_COOKIE_SECURE=1` (o `MEMORIUM_PUBLIC_URL=https://...`) cuando haya HTTPS para que la cookie de sesión salga con `Secure`. El healthcheck del contenedor `memorium` solo valida la API interna (`/health` con `status=ok`); con proxy TLS verifica aparte DNS/certificado con `curl -fsS https://<dominio>/health` o un monitor externo (Uptime Kuma, healthchecks.io, etc.).

## 2. Primer arranque y bootstrap de admin

No hay contraseñas de usuario ni registro público. El acceso inicial usa un **token de bootstrap de un solo uso** (`mboot_<prefix>_<secret>`) que se canjea por una sesión de UI:

1. **Automático en servidor vacío:** si la base no tiene workspaces, el arranque crea `default` (`kind=team`) con actor owner `admin`, membership `owner` y escribe el token de bootstrap en `<data-dir>/bootstrap-token` con permisos `0600`. **El token nunca se escribe en logs.** Para desactivarlo: `MEMORIUM_AUTO_BOOTSTRAP=0`.
2. **Manual por CLI** (sobre la misma base, p. ej. `docker compose exec memorium ...`):

```bash
memorium workspace create --slug acme --name "Acme" --kind team --owner-key owner --owner-name "Owner"
# imprime el bootstrap_token UNA vez
memorium workspace bootstrap --workspace acme          # nuevo token de un solo uso
```

3. **Canje por API/UI:**

```bash
curl -sS -c cookies.txt -X POST http://127.0.0.1:8787/api/v1/auth/bootstrap \
  -H 'content-type: application/json' -d '{"token":"mboot_..."}'
# Set-Cookie: memorium_session (HttpOnly, SameSite=Lax, Secure si TLS) + memorium_csrf (legible por JS, SameSite=Lax)
curl -sS -b cookies.txt http://127.0.0.1:8787/api/v1/me
```

El token de bootstrap se marca `used_at` en una transacción; un segundo intento devuelve `401 token_revoked`. La UI (`GET /`) permite canjear bootstrap o entrar con un token API (`mrm_...`) y muestra la sesión/health; las mutaciones con cookie exigen `x-memorium-csrf` con el valor de la cookie `memorium_csrf`.

## 3. Identidades, roles, tokens y RBAC

- **Workspaces:** `personal | team | org`, con `settings_json` versionado (fórmulas, política de transporte, autonomía, umbrales de métricas, edad de backup).
- **Actores:** `user | agent | service`, por workspace (`actor_key` único).
- **Memberships:** `owner > approver > member > reader`; `metrics` es un rol aislado solo para agregados.
  - `owner`: administra workspace, settings, memberships y tokens.
  - `approver`: aprueba/rechaza solicitudes, decide privacidad, lee audit/ledger, resuelve conflictos con `take_remote`.
  - `member`: lee y escribe observaciones/skills/outcomes/sesiones; no publica `approved` por sync ni aprueba.
  - `reader`: solo lectura.
  - `metrics`: solo `/api/v1/metrics/team` (y health/doctor/stats de solo lectura vía MCP).
- **Tokens API:** formato `mrm_<prefix>_<secret>`. Se guarda **solo** `scrypt` + sal (`scrypt$N$r$p$salt$hash`) y el prefijo indexado (`prefix`). El secreto se muestra una vez. `expires_at` opcional, `revoked_at` revocación inmediata, `last_used_at` con escritura como máximo 1/minuto. Comparación con `timingSafeEqual`.
- **Scopes de token (`scopes_json`):** `role` (debe coincidir con el rol del token), `profile` (`core|agent|admin` para MCP HTTP), `projects` (allowlist de nombres de proyecto; bloquea `all_projects` y se aplica también a operaciones por ID), `scopes` (`private|project|team|global` permitidos en capturas/consultas), `tools` (allowlist de tools MCP).
- **Autorización en el servicio:** el `workspace_id` del payload se ignora; siempre se usa el del token/sesión. Un token de otro workspace no accede a recursos ajenos (`404`/`403`/`401` según caso); las sesiones MCP quedan ligadas a workspace+actor (`403` si otra identidad reutiliza el `mcp-session-id`).
- **Cookies de UI:** `HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` con TLS; CSRF double-submit (`memorium_csrf` + header `x-memorium-csrf`) verificado contra el hash de la sesión. TTL de sesión: `MEMORIUM_UI_SESSION_TTL_HOURS` (12 por defecto).
- **Invalidación:** quitar una membership o cambiar el rol invalida los tokens antiguos del actor; hay que reemitirlos.

### CLI de administración

```bash
memorium workspace create --slug acme --name "Acme" --kind team --owner-key owner
memorium workspace list
memorium workspace bootstrap --workspace acme [--actor-key owner] [--expires-minutes 60]
memorium workspace settings --workspace acme --set '{"global_sharing_enabled":true}'

memorium membership add --workspace acme --actor-key ana --actor-name "Ana" --role member
memorium membership list --workspace acme
memorium membership remove --workspace acme --actor-key ana

memorium token create --workspace acme --actor-key ana --role member \
  --label ci --expires-days 30 --scopes '{"profile":"agent","projects":["checkout-api"],"scopes":["project","team"]}'
memorium token list --workspace acme
memorium token revoke --workspace acme --id <tok_id|prefix>
```

Los mismos comandos existen como tools MCP **admin** (`approval_list`, `approval_decide`, `privacy_review`, `memory_forget_subject`, `memory_health`, `audit_log`, `team_metrics`, `workspace_create`, `workspace_list`, `workspace_update_settings`, `workspace_bootstrap_token`, `token_create`, `token_list`, `token_revoke`, `membership_add`, `membership_list`, `membership_remove`). `core` tiene 8 tools, `agent` 48 (incluye las 7 work tools `work_inbox`, `work_inspect`, `work_claim`, `work_release`, `work_resolve`, `work_status`, `work_automation_run`, además de `memory_ledger` acotado al rastro propio y `memory_decision_for`, `memory_pin`/`memory_unpin`, `memory_project_archive`/`memory_project_rename`, y las de inteligencia de skills `skill_tree`, `skill_refresh`, `skill_export_md`, `skill_import_md`) y `admin` 74 (añade `memory_project_delete`). La política de automatización se guarda en `workspaces.settings_json.automation` (versionada/auditada) y la bandeja/worker se detallan en [automation.md](automation.md).

## 4. Política de ámbito y privacidad

En modo servidor (`sharedTransport=true`, `strictPrivacy=true`):

| Entrada | Política por defecto | Opt-in |
|---|---|---|
| `scope=private` | **Rechazada** en captura/lectura/export/sync (`403 scope_forbidden`) | `shared_transport_allow_private=true` por owner + audit |
| Prompts | **Rechazados** (`422 privacy_blocked`); fuera de export/sync | `shared_transport_allow_prompts=true` por owner + audit |
| `scope=global` | **Desactivado** (`403 scope_forbidden`) | `global_sharing_enabled=true` por owner; requiere aprobación |
| `scope=project/team` | Observaciones `team` nacen `draft`; `project` en workspace `team/org` nace `draft` por defecto (`shared_observation_auto_approve=false`) | Autonomía graduada por workspace |
| Skills | **Siempre borrador** (`draft`) hasta aprobación | — |
| Secretos de alta confianza (PEM, AKIA, ghp_, sk-, Stripe, Slack, Google, JWT, Bearer/Basic, credenciales en URI, asignaciones password/token/secret/api_key) | **Bloqueo duro** en captura del servidor (`422 secret_detected`) con previsualización **siempre redactada**; nunca se guarda el valor | — |
| PII (email, teléfono, dirección, documento) | **Flag suave**: se guarda y crea `privacy_review` pendiente con previsualización redactada ítem por ítem | Decisión `redact` / `keep` (con razón; prohibido si hay secretos) / `suppress` por approver/owner, auditada |
| `<private>…</private>` / `[private]` | Redacción en adaptador/núcleo; en servidor estricto bloqueo duro al capturar | — |
| Contenido con patrones de inyección | En transporte compartido se fuerza `draft` | Aprobación humana explícita |

`decideApproval` de una observación con PII pendiente devuelve `422 privacy_blocked` hasta que la revisión se decide (`redact` o `keep`), y registra `approval.blocked` en audit. `keep` exige razón; `redact` limpia secretos+PII del contenido; `suppress` oculta la entidad y cancela aprobaciones pendientes.

`memory_forget_subject <subject>` / `memorium forget-subject <subject>` purga observaciones, skills, prompts y evidencia de outcomes que contengan el sujeto (dry-run disponible), deja tombstones `hard_delete` y limpia copias de sync. El sujeto **nunca** se escribe en audit/ledger; solo su hash normalizado.

## 5. Aprobaciones, promoción y auditoría

- Al guardar observaciones `draft` en ámbito compartido se crea una solicitud `approve_observation` en `approval_requests`.
- `skill_create`/`skill_update` en borrador crean `approve_skill:<scope>`; `skill_promote` sin `approve:true` crea/actualiza `approve_skill:<target_scope>` y devuelve `403 approval_required`.
- `approval_list` (`owner`/`approver`) y `approval_decide` (`approve|reject`; rechazo exige razón) auditan cada decisión (`approval.approve`, `approval.reject`, `approval.blocked`).
- **Gates de skill al aprobar/promover:**
  - `skill_test` determinista superado (estructura, concisión, frescura, trigger, privacidad).
  - Escaneo de privacidad limpio (`privacy_blocked` si hay secretos o `<private>`).
  - Sin conflictos abiertos (`conflicts_with` pendientes del proyecto).
  - Evidencia automática solo para `team`/`global`: ≥3 actores distintos con outcome positivo y éxito bayesiano ponderado ≥0.70; si no, `gate_failed` con detalle.
  - Aprobación humana de rol `approver`/`owner` (el aprobador puede aprobar borradores ajenos sin ser autor; `approved_by` es el aprobador).
- **Audit log append-only encadenado:** `seq`, `ts`, `workspace_id`, `actor_id`, `action`, `entity_type`, `entity_id`, `payload_json` (sin contenido sensible; razones redactadas), `payload_hash`, `prev_hash`, `hash = sha256(prev_hash|ts|workspace|actor|action|entity_type|entity_id|payload_hash)`. Cada fila enlaza con la anterior; `verifyAuditLog`/`audit_log`/`memorium audit` comprueban contigüidad de `seq`, `payload_hash`, `prev_hash` y `hash` y reportan el primer `seq` roto. `doctor` y `health` lo verifican.

```bash
memorium approval list --workspace acme --status pending
memorium approval decide <approval_id> --decision approve --reason "revisado" --workspace acme
memorium privacy list --workspace acme --status pending
memorium privacy scan observation <obs_id> --workspace acme
memorium privacy decide <review_id> --decision redact --reason "sin PII" --workspace acme
memorium audit --workspace acme --verify
memorium forget-subject persona --workspace acme --dry-run
```

## 6. REST `/api/v1`, MCP `/mcp` y UI

- **REST:** JSON `{ok:true,data}` / `{ok:false,error:{code,message,remediation,details?}}`. Auth por `Authorization: Bearer mrm_...` o cookie de sesión (+ CSRF en mutaciones). Endpoints principales:
  - Auth/UI: `POST /api/v1/auth/bootstrap`, `POST /api/v1/auth/login`, `POST /api/v1/auth/logout`, `GET /api/v1/me`, `GET /` + `/ui.js` + `/ui.css` (UI completa de curación estática sin recursos externos), y `GET /dashboard` + `/dashboard.js` + `/dashboard.css` (dashboard integrado; en `memorium serve` exige login por token/bootstrap, sin sesión local automática).
  - Dashboard: `GET /api/v1/dashboard/overview`, `GET /api/v1/dashboard/observations`, `GET /api/v1/dashboard/sessions`, `GET /api/v1/dashboard/sessions/:id`, `GET /api/v1/dashboard/prompts`, `DELETE /api/v1/dashboard/prompts/:id`, `POST /api/v1/dashboard/backup`, `POST /api/v1/observations/:id/pin`; guía en [dashboard.md](dashboard.md).
  - Memoria: `/api/v1/observations` (`POST`, `GET/:id`, `PATCH/:id`, `DELETE/:id`), `/api/v1/search`, `/api/v1/assist`, `/api/v1/context`, `/api/v1/timeline`, `/api/v1/projects`, `/api/v1/projects/aliases`, `/api/v1/sessions/{start,end,summary,finalize}`, `/api/v1/skills` (+ `/:id`, `/:id/test`, `/:id/outcomes`, `/:id/promote`, `/:id/deprecate`), `/api/v1/skills-candidates`, `/api/v1/ledger`, `/api/v1/stats`, `/api/v1/export`, `/api/v1/import`.
  - Gobernanza: `/api/v1/approvals` (`GET`, `POST /:id/decide`; entidades `observation`, `skill`, `project_context`, `decision_rule`), `/api/v1/privacy/reviews` (`GET`, `POST`, `POST /:id/decide`), `/api/v1/privacy/forget-subject`, `/api/v1/audit`, `/api/v1/metrics/team`, `/api/v1/workspaces` (`GET`, `POST`, `PATCH /settings`, `POST /bootstrap-token`), `/api/v1/tokens` (`GET`, `POST`, `POST /:id/revoke`), `/api/v1/memberships` (`GET`, `POST`, `DELETE /:actorId`).
  - Contexto, decisiones, híbrido y Obsidian: `/api/v1/contexts` (`GET`, `POST`, `DELETE /:id`, `GET /current`), `/api/v1/decision-rules` (`GET`, `POST`, `PATCH /:id`, `POST /:id/decide`), `/api/v1/decisions/evaluate`, `/api/v1/decisions/journal`, `/api/v1/conflicts`, `/api/v1/relations/judge`, `/api/v1/relations/compare`, `/api/v1/consolidate`, `/api/v1/embeddings/status`, `/api/v1/embeddings/reindex`, `/api/v1/obsidian/{export,index,search,writeback,status}`, `GET/POST /api/v1/reviews` (`confirm/approve/archive`). Roles: mutaciones nuevas requieren `member`+; consolidación y export/index Obsidian requieren `owner|approver`; `reader` solo lectura.
  - Sync y migración: `POST /api/v1/sync/push` (lote `{mutations:[{id, entity, entity_id, op, payload, base_revision, client_ts}]}`, máx 500; idempotencia por `id`; `server_seq` monótono por workspace; `base_revision` caducada/colisión → `sync_conflicts`, nunca sobrescritura silenciosa; entidades `observation|skill|project_context|decision_rule|relation|prompt`; prompt/private/draft rechazados por defecto con `privacy_blocked`/`scope_forbidden`); `GET /api/v1/sync/pull?since=<seq>&limit=<1..500>` (ordenado por `server_seq`, `next_cursor`, `has_more`, tombstones incluidos, filtrado por RBAC/scopes/proyecto/ámbito); `GET /api/v1/sync/status`; `GET /api/v1/sync/conflicts`; `POST /api/v1/sync/conflicts/:id/resolve` (`keep_local|take_remote|dismissed`); `GET /api/v1/sync/queue`; `GET /api/v1/migrations/batches`; `POST /api/v1/migrations/rollback`; `GET /api/v1/repair/preview`; `POST /api/v1/repair`.
  - `GET /health` (público, sin contenido) y `GET /api/v1/health` (autenticado): estado real; `healthy=false` si falla DB, migraciones, integridad, FKs, FTS5, cadena de audit o la sonda persistente de escritura en ledger. `status=degraded` si solo falta backup reciente.
- **MCP Streamable HTTP:** `POST/GET/DELETE /mcp` con `Authorization: Bearer mrm_...` (o cookie+CSRF). El perfil se deriva del rol (owner/approver/metrics → `admin`, member/reader → `agent`) o `scopes.profile`; `scopes.tools` y `scopes.projects` restringen llamadas; `reader` no puede llamar tools mutantes; `metrics` solo health/doctor/stats/team_metrics. Las sesiones son stateful (`mcp-session-id`), se ligan a workspace+actor y devuelven `403` si otra identidad intenta reutilizarlas. Un token revocado/expirado devuelve `401`.
- **Dashboard integrado (`/dashboard`):** SPA vanilla autocontenida (ES/EN, tema claro/oscuro, paleta de comandos, grafo SVG, sesiones, skills, contextos, reglas, conflictos, aprobaciones, privacidad, prompts, sync, ledger, audit, sistema) servida por el mismo Fastify y con los mismos servicios/RBAC/compuertas que la API. En loopback puede abrirse con `memorium dashboard` (sesión local automática solo si el Host es loopback exacto, el socket/IP son loopback y no hay cabeceras de proxy; `--no-auth` la desactiva; host no-loopback la desactiva siempre). Detalles en [dashboard.md](dashboard.md).
- **Automatización y bandeja de trabajo:** `GET /api/v1/automation/status`, `POST /api/v1/automation/run`, `GET /api/v1/work/inbox`, `GET /api/v1/work/items/:queue/:id`, `GET /api/v1/work/items/:queue/:id/context`, `POST /api/v1/work/items/:queue/:id/{claim,release,resolve}`. El servidor ejecuta mantenimiento determinista periódico cada `MEMORIUM_AUTOMATION_INTERVAL_SECONDS` (60 s por defecto; `0` lo desactiva) bajo `trigger=server_timer`, con guard single-flight, política por workspace y `sharedTransport/strictPrivacy` de servidor. Los tokens `approver`/`owner` pueden resolver aprobaciones/privacidad/`take_remote`; `member` sólo colas permitidas; `reader` es solo lectura. La sección Bandeja del dashboard permite decidir las tareas y controlar la automatización. Ver [automation.md](automation.md).
- **UI de curación:** HTML+CSS+JS estáticos propios sin frameworks ni recursos remotos, CSP estricta sin scripts/handlers inline, `lang="es"`, labels/`aria-live`/`aria-label` y foco visible. Vistas: búsqueda+detalle (historial/relaciones), skills con frescura, cola de revisión (refrescar/aprobar/archivar), aprobaciones, privacidad (preview redactada + `redact/keep/suppress`), conflictos/juicio y consolidación (preview+fingerprint+confirm), contextos, reglas/evaluación/journal, ledger/no-matches, stats con frescura/temas débiles/retención, ajustes/tokens/audit, health, Obsidian/híbrido y **Sync/Migración** (estado de chunks/cola/batches y resolución de conflictos).
- **Seguridad HTTP:** headers `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `CSP` estricta (`default-src 'self'`, sin inline scripts), `COOP`, `Permissions-Policy`; CORS por allowlist `MEMORIUM_CORS_ORIGINS` (vacío = mismo origen; preflight de origen no permitido → `403`); `bodyLimit` (`MEMORIUM_BODY_LIMIT_BYTES`, 1 MiB por defecto); rate limit en memoria por IP (`MEMORIUM_RATE_LIMIT_PER_MINUTE`, 240 por defecto; `/health` exento; `429` con `Retry-After`); logs JSON de request sin query ni contenido.

### Configuración de agentes MCP vía HTTP

```json
{
  "mcpServers": {
    "memorium": {
      "type": "http",
      "url": "https://memorium.example.com/mcp",
      "headers": { "Authorization": "Bearer mrm_..." }
    }
  }
}
```

No pongas el token en el comando visible ni en logs; usa variables de entorno/gestor del host o fichero con permisos restringidos. Clientes MCP locales pueden seguir usando `memorium mcp` por stdio.

## 7. Métricas de equipo

`GET /api/v1/metrics/team?days=14` (rol `metrics` u `owner`), tool `team_metrics`, o `memorium metrics --workspace <slug>`:

- Cuenta eventos del ledger (`search`, `no_match`, `assist`, `skill_outcome`, `save`, total), actores activos distintos por día UTC (solo `actor_id` no nulos), frescura de observaciones y aprendidos recientemente **en conteos**.
- **Supresión:** días con menos de `metrics_min_active_actors` (3 por defecto) actores activos se publican como `{date, suppressed:true}` sin cifras. Si existe al menos un día suprimido, **todos** los totales agregados y `weak_topics` se anulan (`null` / `[]`, `totals_suppressed:true`) para no revelar el día suprimido. `metrics_window_days` configura la ventana (14 por defecto).
- **Nunca contenido:** no hay títulos, textos, consultas ni ids de entidad; `never_content: true`, `measured: true` y `basis` visible.

## 8. Backup, restore y salud

```bash
# passphrase SOLO por env, fichero o stdin (nunca argv)
export MEMORIUM_BACKUP_PASSPHRASE_FILE=~/.memorium-backup-passphrase   # fichero 0600
memorium backup --out ./backup.mrmbk --json
memorium backup --passphrase-stdin --json < passphrase.txt

memorium restore ./backup.mrmbk --passphrase-file ~/.memorium-backup-passphrase --json
```

- **Snapshot consistente con WAL** vía API de backup de SQLite (`node:sqlite` `backup`).
- **Cifrado:** AES-256-GCM con clave derivada `scrypt` (sal aleatoria de 16 B por backup; `N=16384,r=8,p=1`), IV 12 B, tag 16 B; cabecera mágica `MRMBK1`. No contiene texto en claro.
- **Manifest:** `<archivo>.manifest.json` con `format/version/created_at/algorithm/kdf/sqlite_schema_version/database_sha256/encrypted_sha256/bytes/verified_at`. El backup se descifra y verifica inmediatamente tras crearse; si no coincide, falla.
- **Estado local:** `<data-dir>/backup-state.json` (0600) guarda `latest` y `last_restore`; lo leen `health`, `doctor` y `metrics` de operación.
- **Restore:** valida manifest, checksum cifrado y hash del snapshot, descifra, comprueba integridad/FKs/migraciones, **rechaza esquemas más nuevos**, guarda la base actual como `memorium.db.pre-restore-<ts>`, elimina `-wal/-shm` y sustituye atómicamente, reabre aplicando migraciones pendientes. **Detén `memorium serve` antes de restaurar** (la base abierta no se puede renombrar en Windows/POSIX).
- **Passphrase:** `MEMORIUM_BACKUP_PASSPHRASE`, `MEMORIUM_BACKUP_PASSPHRASE_FILE`, `--passphrase-file <fichero>` o `--passphrase-stdin`; longitud mínima 8. No existe opción de passphrase por argv. Guárdala **fuera** de `MEMORIUM_DATA_DIR` (nunca junto a los `.mrmbk`): un fichero `0600` en tu home/gestor de secretos, o pásala por stdin.
- **Permisos:** directorios `0700`, ficheros `0600` (ignorado en Windows; usa ACL NTFS). `assertLocalDataDir` rechaza UNC/red.
- **Health real:** `GET /health`, `memory_health`, `memorium health`: DB accesible, migraciones/checksum, esquema requerido, integridad SQLite, FKs, FTS5, cadena de audit, **sonda persistente en ledger** (`ledger_events` con `event_type=health`, `trigger=health_probe`) y backup reciente verificado (`backup_max_age_hours=168` por defecto). Si la persistencia falla, `healthy=false` y `/health` responde `503`. Sin backup: `healthy=true`, `status=degraded`, no `ok`.
- **Doctor:** `memorium doctor` / `memory_doctor` incluye todas las comprobaciones anteriores más backup/audit; sale con código 1 y `healthy=false` si algo falla.
- **Healthcheck Docker:** el `HEALTHCHECK` de la imagen y el de `deploy/docker-compose.yml` exigen HTTP 200 **y** `data.status == "ok"`; `degraded` (sin backup reciente verificado) y errores de persistencia fallan (`unhealthy`).

## 9. Variables de entorno

| Variable | Default | Uso |
|---|---|---|
| `MEMORIUM_DATA_DIR` | `~/.memorium` | Directorio de datos (SQLite, backup-state, bootstrap-token) |
| `MEMORIUM_MODE` | `local` | `local` o `server` (informativo) |
| `MEMORIUM_HOST` / `MEMORIUM_PORT` | `127.0.0.1` / `8787` | Bind de `memorium serve` |
| `MEMORIUM_PUBLIC_URL` | vacío | URL pública (si empieza por `https://` activa cookie `Secure`) |
| `MEMORIUM_COOKIE_SECURE` | `0` | `1`/`true` fuerza cookie `Secure` (detrás de TLS) |
| `MEMORIUM_TLS_PROXY` | `0` | `1` equivale a cookie `Secure` |
| `MEMORIUM_TRUST_PROXY` | `0` | Confía en `X-Forwarded-*` de Fastify para IP/rate limit |
| `MEMORIUM_CORS_ORIGINS` | vacío | Orígenes permitidos separados por coma |
| `MEMORIUM_BODY_LIMIT_BYTES` | `1048576` | Límite de body JSON |
| `MEMORIUM_RATE_LIMIT_PER_MINUTE` | `240` | Límite por IP (ventana 60 s) |
| `MEMORIUM_AUTO_BOOTSTRAP` | `1` | Crea workspace `default` + `bootstrap-token` si la base está vacía; `0` lo desactiva |
| `MEMORIUM_AUTOMATION_INTERVAL_SECONDS` | `60` | Intervalo del mantenimiento determinista del servidor (`0` desactiva el timer; el worker CLI y las pasadas manuales siguen disponibles) |
| `MEMORIUM_UI_SESSION_TTL_HOURS` | `12` | TTL de sesión de UI |
| `MEMORIUM_BOOTSTRAP_TTL_MINUTES` | `1440` | TTL de tokens bootstrap |
| `MEMORIUM_BACKUP_PASSPHRASE` / `MEMORIUM_BACKUP_PASSPHRASE_FILE` | vacío | Passphrase de backup/restore (nunca argv) |
| `MEMORIUM_EXPORT_PASSPHRASE` / `MEMORIUM_EXPORT_PASSPHRASE_FILE` | vacío | Passphrase de `memorium export --encrypt` / `import` cifrado (o `--passphrase-file`/`--passphrase-stdin`; nunca argv; fallback a `MEMORIUM_BACKUP_PASSPHRASE*`) |
| `MEMORIUM_SYNC_DIR` | `<data-dir>/.memorium-sync` | Directorio Git sync para `GET /api/v1/sync/status` en servidor (en CLI local el default es `cwd/.memorium-sync`); `?dir=` solo se acepta dentro de `MEMORIUM_DATA_DIR` o `MEMORIUM_SYNC_DIR` |
| `MEMORIUM_HTTP_TOKEN` | vacío | Token usado por `memorium sync push/server-pull` contra el servidor (o `--token-file`; nunca argv) |
| `MEMORIUM_LOG_LEVEL` | `info` | Nivel de log (JSON de requests sin contenido) |
| `MEMORIUM_PROFILE` | `agent` | Perfil MCP stdio (`core|agent|admin`) |
| `MEMORIUM_ACTOR_KEY` / `MEMORIUM_ACTOR_NAME` | `local-user` | Actor local en modo CLI/MCP stdio |
| `MEMORIUM_EMBEDDING_PROVIDER` | `none` | Proveedor local opt-in (`none|ollama|openai-compatible`); también por ajustes del workspace |
| `MEMORIUM_EMBEDDING_BASE_URL` / `MEMORIUM_EMBEDDING_MODEL` | vacío | Endpoint local y modelo de embeddings (nunca servicios de pago) |
| `MEMORIUM_EMBEDDING_API_KEY` | vacío | Opcional para endpoint local compatible; nunca en logs/docs |
| `MEMORIUM_HOOK_CAPTURE_PASSIVE` | `0` | Opt-in captura pasiva acotada de handbacks en `subagent-stop` |
| `MEMORIUM_VAULT_ROOTS` | vacío | Allowlist de directorios de bóveda Obsidian permitidos en servidor (separados por `path.delimiter` o comas). Sin ella, `vault_path` en `/api/v1/obsidian/{export,index,writeback,status}` se rechaza con 403 |

## 10. Docker Compose (resumen)

Ver [deploy/README.md](../deploy/README.md). Imagen multi-arquitectura local con `pnpm docker:multiarch` (buildx, OCI archive `linux/amd64`+`linux/arm64`, sin push), manteniendo `pnpm deploy` y `docker compose`; el `Dockerfile` instala con `--ignore-scripts`. Smoke:

```bash
docker compose -f deploy/docker-compose.yml config
docker compose -f deploy/docker-compose.yml up -d --build
docker compose -f deploy/docker-compose.yml exec memorium cat /data/bootstrap-token
# canjear bootstrap, crear token, MCP tools/list, backup, stop, restore, start, health
```

## 11. Cloudflare Tunnel y Tailscale (sin coste)

- **Cloudflare Tunnel:** instala `cloudflared`, crea un túnel gestionado localmente (`cloudflared tunnel login`, `cloudflared tunnel create memorium`, `cloudflared tunnel route dns memorium memorium.example.com`) y apunta el ingress a `http://127.0.0.1:8787`. Ejecuta `cloudflared tunnel run memorium` en el mismo host; no abras puertos ni publiques 8787. Configura `MEMORIUM_PUBLIC_URL=https://memorium.example.com` y `MEMORIUM_COOKIE_SECURE=1`. El tráfico final va cifrado por Cloudflare; si no confías en el proxy, usa Tailscale o Caddy con certificado propio.
- **Tailscale:** `tailscale up` + `tailscale serve --bg 8787` (solo tailnet) o `tailscale funnel 8787` (público, con HTTPS gestionado). Alternativa: bind `MEMORIUM_HOST=<ip-tailnet>` y acceso directo por la VPN; `MEMORIUM_COOKIE_SECURE=1` si usas HTTPS de Tailscale. Sin puertos abiertos a Internet.
- **Reverse proxy propio:** Caddy incluido (`deploy/Caddyfile`) o Nginx/Traefik: `reverse_proxy memorium:8787`, TLS, HSTS; activa `MEMORIUM_TRUST_PROXY=1` solo si el proxy es de confianza y está en la misma red.

## 12. Operación (systemd / Task Scheduler)

**Linux systemd** (`/etc/systemd/system/memorium.service`):

```ini
[Unit]
Description=MemoriuM selfhost
After=network.target

[Service]
User=memorium
Group=memorium
Environment=MEMORIUM_DATA_DIR=/var/lib/memorium
Environment=MEMORIUM_HOST=127.0.0.1
Environment=MEMORIUM_PORT=8787
Environment=MEMORIUM_COOKIE_SECURE=1
ExecStart=/usr/bin/node /opt/memorium/packages/cli/dist/index.js serve
Restart=on-failure
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

**Windows Task Scheduler:** crea una tarea al arranque con `node.exe C:\memorium\packages\cli\dist\index.js serve`, `MEMORIUM_DATA_DIR=C:\ProgramData\MemoriuM` (ACL restringidas) y usuario dedicado; el healthcheck puede programarse contra `http://127.0.0.1:8787/health`.

**Logs:** `memorium serve` emite una línea JSON por request (`method`, `route` sin query, `status`, `duration_ms`) y eventos de arranque (`host`, `port`, versión, nombre del fichero de bootstrap) — nunca tokens, cookies, cuerpos ni contenido. Redirige stdout/stderr a un colector local o rotación (`journald`, `logrotate`).

## 13. Troubleshooting

| Síntoma | Causa probable | Remedio |
|---|---|---|
| `503`/`healthy=false` en `/health` | DB no escribible, migraciones rotas, integridad/FTS/audit o sonda ledger fallan | Ejecuta `memorium doctor --json`; revisa permisos del volumen; restaura backup si corrupción |
| `status=degraded` | No hay backup reciente verificado | `memorium backup` y guarda `.mrmbk`+manifest fuera del host; el healthcheck de Docker marca el contenedor `unhealthy` hasta que exista un backup reciente verificado |
| Bootstrap `401 token_revoked` | Token ya canjeado/revocado o expirado | `memorium workspace bootstrap` para emitir otro |
| `403 CSRF token is required` | Mutación con cookie sin `x-memorium-csrf` | Envía el valor de la cookie `memorium_csrf` en el header (la UI ya lo hace) |
| `403 scope_forbidden` en servidor | `private`/`global` rechazados por política | No envíes privados al servidor; owner puede habilitar política explícita (auditada) |
| `422 secret_detected` | Secreto/`<private>` de alta confianza en captura | Redacta/elimina y reenvía; la previsualización recibida ya está redactada |
| `413 budget_exceeded` | Body > `MEMORIUM_BODY_LIMIT_BYTES` | Reduce payload o sube el límite del operador |
| `429 rate_limited` | Demasiadas peticiones/minuto por IP | Espera `Retry-After` o ajusta el límite |
| `EBUSY` al restaurar | Servicio aún abierto sobre la base | Para `memorium serve`/contenedor y reintenta; se conserva `.pre-restore-<ts>` |
| `WAL mode could not be enabled` | Directorio en NFS/SMB/red | Usa disco local; `assertLocalDataDir` rechaza UNC |

## 14. Límites conocidos de v1.0

- **Seguridad/operación:** los tokens `mrm_` quedan invalidados si cambia el rol o se elimina la membership (reemitir); un `member` no publica `approved` por sync (se demota a `draft`) ni resuelve conflictos con `take_remote`; `/health` público está cacheado 10 s y sin sonda de escritura (la sonda real está en `/api/v1/health`); el rate limit es por IP; Obsidian en servidor exige `MEMORIUM_VAULT_ROOTS`; los `cwd` de cliente se ignoran en servidor; el backend es SQLite; no hay binario único en v1.0; guía de hardening en [security-hardening.md](security-hardening.md).
- La federación cross-workspace de `scope=global` no se expone: `global_sharing_enabled` habilita la política y aprobación dentro del workspace; el aislamiento entre workspaces sigue siendo estricto en REST/MCP/sync (cada token solo ve su workspace). La replicación de `global` entre workspaces distintos requeriría un diseño federado posterior.
- Sync cubre observaciones, skills, contextos, reglas y relaciones (registro) por Git/servidor; outcomes/journal/consolidaciones se exportan en v2 pero no se replican por sync. Los conflictos de texto divergente no se fusionan automáticamente (`keep_local|take_remote|dismiss`). La cola offline procesa lotes secuenciales; el rate limit/healthcheck siguen siendo de un nodo SQLite.
- El repositorio Git de sincronización lo gestiona el usuario (privado/allowlist; MemoriuM no ejecuta `git` ni sube nada). `runDoctor` valida `.memorium-sync` del cwd solo si existe; en servidor usa `memorium sync status --verify --dir` equivalente.
- Migración Engram: solo JSON oficial `engram export` 0.1.0/0.2.0; sombra por defecto y cutover `--apply --confirm`; rollback solo de batches Engram; la instalación de Engram no se toca.
- La UI de curación es estática (sin framework): cubre el circuito completo en vistas recargables, no edición offline enriquecida.
- Embeddings: desactivados por defecto; proveedor local debe configurarse (Ollama/llama.cpp/OpenAI-compatible local). `sqlite-vec` no se empaqueta; se usa coseno en proceso. Si el proveedor falla, búsqueda/asistencia caen a léxico con warning y el guardado marca `candidate_detection_status: incomplete` sin revertir.
- Obsidian: el grafo se configura en `{vault}/memorium/graph-config.json` (nunca `.obsidian/`); parser de frontmatter/globs simple; writeback de notas gestionadas sin observación referenciada queda en cola (`queued`); la bóveda es fuente canónica humana, no se reescribe bidireccionalmente.
- Contextos/reglas: coincidencia de reglas léxica por tokens/tags (sin semántica); contextos y reglas compartidos pasan por aprobación humana; consolidación archiva el origen (no borra) y exige fingerprint.
- Hooks: `stuck-signal` es heurístico y local (umbrales configurables, estado podado tras 24 h); captura pasiva solo opt-in y acotada.
- OIDC/OAuth y recuperación de contraseña no existen: el acceso es por tokens/bootstrap.
- El rate limit es en memoria por proceso (un nodo SQLite); si reinicias se reinicia el contador.
- La cifración en reposo es solo por archivo `.mrmbk`; la base SQLite activa depende del cifrado del disco/sistema.
- Restore requiere servicio parado; la federación cross-workspace de `global` no está implementada.
