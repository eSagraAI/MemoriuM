# Changelog

Todos los cambios relevantes se documentan aquí. Formato basado en [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/); versionado semántico.

## [Unreleased]

### Añadido

- **Dashboard integrado (`memorium dashboard` / `memorium --dashboard`):** SPA vanilla autocontenida servida por el Fastify propio en `/dashboard` (+ `/dashboard.css`, `/dashboard.js`), sin CDN ni recursos externos, CSP estricta, CSRF double-submit, sin `innerHTML`/`eval` ni tokens en HTML/localStorage. Vistas: resumen con métricas reales y actividad (7/30/90 días), observaciones (FTS/híbrido, filtros, orden, paginación, crear/editar con lock optimista, historial, relaciones, pin, soft/hard delete), grafo SVG de relaciones, sesiones y finalización, proyectos/alias, prompts con política, revisión, skills (test, outcomes, promoción, deprecación, candidatos), contextos, reglas/evaluación/journal, conflictos (juzgar, comparar, consolidar con preview+fingerprint), aprobaciones, privacidad (redact/keep/suppress, dry-run/forget-subject), sync, ledger, auditoría, sistema (health, backup cifrado, ajustes, export/import, tokens/miembros/bootstrap, repair, embeddings, Obsidian, MCP, métricas), búsqueda y asistencia; i18n ES/EN, tema claro/oscuro, paleta de comandos y atajos, responsive y accesible.
- **API agregada del dashboard:** `GET /api/v1/dashboard/overview`, `GET /api/v1/dashboard/observations`, `GET /api/v1/dashboard/sessions`, `GET /api/v1/dashboard/sessions/:id`, `GET /api/v1/dashboard/prompts`, `DELETE /api/v1/dashboard/prompts/:id`, `POST /api/v1/dashboard/backup`, `POST /api/v1/observations/:id/pin`; actualizado el snapshot `docs/protocol/openapi-v1.json`.
- **Sesión local de loopback:** `memorium dashboard` emite una sesión de UI real (misma tabla/cookies/CSRF/auditoría) con rol `owner` del workspace personal; solo con host, Host header e IP remota loopback, con `--no-auth` o host no-loopback se exige token/bootstrap; `--open`/`--no-open`, `--project`, `--workspace`, `--port` (errores estructurados si ocupado), `--json` y parada limpia con Ctrl+C.
- **Tests y documentación:** `tests/api-dashboard.test.ts`, `tests/cli-dashboard.test.ts`, actualización de `tests/contract-openapi.test.ts` y nueva guía [docs/dashboard.md](docs/dashboard.md) enlazada desde READMEs (EN/ES/PT-BR/ZH-CN), quickstart y selfhost.
- **Endurecimiento y bordes del dashboard:** validación exacta de Host loopback (`127.0.0.0/8` IPv4, sin prefijos DNS ni Host ausente), rechazo de cabeceras de proxy y peticiones cross-site para la auto-sesión, buckets de rate limit no falseables con entradas izquierdas de `X-Forwarded-For`, `Cache-Control: no-store` en `/api/v1/*`, scoping de proyectos/scopes en overview, sesiones y `/api/v1/projects`, `pin`/lectura/mutación por ID respetando scopes, `clear_topic_key` en PATCH, `--workspace personal` en data dir vacío, cookie `--project` de un solo uso, confirmación `FORGET` integrada en el modal, checkboxes de formularios corregidos, deep links tolerantes a percent-encoding inválido y `DELETE` sin request body obligatorio en OpenAPI.

## [1.0.0] - 2026-12-27

Primera versión estable de MemoriuM: memoria persistente local-first y selfhosted para agentes de IA vía MCP.

### Añadido

- **Núcleo de memoria local:** SQLite con `node:sqlite` (`WAL`, `busy_timeout`, `foreign_keys=ON`), migraciones versionadas con checksum, FTS5 con `unicode61 remove_diacritics 2`, observaciones con versiones, tags, relaciones, sesiones, prompts opt-in, ledger append-only, IDs ULID con prefijo y timestamps UTC.
- **Privacidad y redacción:** detección y redacción de secretos de alta confianza y bloques `<private>` antes de persistir; truncado UTF-8 seguro con metadatos; bloqueo duro de secretos en transporte compartido; revisión de PII (`redact|keep|suppress`) auditada; `forget-subject` con limpieza de copias de sync; captura de prompts desactivada por defecto.
- **CLI `memorium`:** `init`, `doctor`, `save`, `search`, `get`, `timeline`, `context`, `update`, `delete`, `pin`/`unpin`, `review`, `project`, `export`/`import`, `skill`, `ledger`, `settings`, `serve`, `backup`/`restore`, `workspace`, `membership`, `token`, `approval`, `privacy`, `forget-subject`, `audit`, `health`, `metrics`, `project-context`, `decision`, `judge`, `compare`, `conflicts`, `consolidate`, `embeddings`, `obsidian`, `stuck`, `hook`, `setup`, `sync`, `migrate`, `repair`.
- **Servidor MCP stdio y Streamable HTTP:** SDK oficial `@modelcontextprotocol/sdk`; perfiles `core` (8 tools), `agent` (31), `admin` (57); envelopes `{ok,data,meta}` y errores estructurados sin stack ni rutas sensibles; presupuestos UTF-8 con truncado seguro; idempotencia por `client_request_id`.
- **Sesiones y handoff:** `memory_session_start/end/summary/finalize`; finalize atómico e idempotente con journal; `resume` enlazado a la raíz; hooks nativos fail-open (`session-start`, `pre-compact`, `session-end`, `user-prompt`, `stuck-signal`, `subagent-stop`).
- **Skills y outcomes:** ciclo de vida `draft → approved → deprecated → archived`; `skill_test` determinista; ranking transparente con fuerza por outcomes, frescura por bloque, factor de ámbito y RRF; no-match honesto con `suggested_queries`; compuerta de promoción con evidencia y aprobador en ámbitos compartidos; ledger explicable sin contenido.
- **Contexto, decisiones y conflictos:** contextos de proyecto versionados (≤ 4 KiB por defecto) y aprobación compartida; reglas IF/THEN (`apply|ask|refresh`, empate → `ask`) con journal; juicio de relaciones (`related|compatible|scoped|conflicts_with|supersedes|not_conflict`); consolidación con preview, `fingerprint` y confirmación; anotaciones en búsqueda.
- **Búsqueda híbrida local opcional:** proveedor `none|ollama|openai-compatible` desactivado por defecto, embeddings locales en SQLite, coseno en proceso, RRF y fallback léxico; nunca envía `private`, prompts ni secretos.
- **Gobernanza y selfhost:** RBAC (`owner|approver|member|reader|metrics`), tokens `mrm_<prefix>_<secret>` con `scrypt`+sal, expiración, revocación y scopes; bootstrap de un solo uso; cookies `HttpOnly`/`SameSite=Lax`/`Secure` + CSRF; aprobaciones, privacidad, audit encadenado por hash, métricas de equipo con supresión de días con pocos actores; servidor Fastify con REST `/api/v1`, MCP `/mcp`, UI de curación estática y `/health` con sonda real.
- **Backup y restore:** backup cifrado `.mrmbk` (SQLite backup API + AES-256-GCM/scrypt) con manifest y checksum; passphrase solo por env/fichero/stdin; restore validado y rechazo de esquemas más nuevos; drill de restore en tests.
- **Obsidian:** espejo idempotente en `{vault}/memorium/`, hubs y wikilinks, preservación de ediciones humanas, índice de bóveda de solo lectura con citas `vault://`, writeback acotado que encola revisión; namespace sin symlinks y allowlist `MEMORIUM_VAULT_ROOTS` en servidor.
- **Sync e import/export:** export/import `schema_version: 2` con adaptador legacy v1 y cifrado opcional; sync Git por chunks inmutables (`.memorium-sync/`) y replicación servidor push/pull con `server_seq`, conflictos, tombstones, cola offline con backoff y reparaciones auditadas.
- **Migración desde Engram:** importador del JSON oficial `engram export` 0.1.0/0.2.0, modo sombra por defecto, cutover `--apply --confirm` transaccional y rollback por batch; nunca toca la base SQLite de Engram.
- **Contratos congelados:** `docs/protocol/mcp-v0.json`, `docs/protocol/mcp-v1.json` y `docs/protocol/openapi-v1.json` con tests de compatibilidad; protocolo de agente inyectable en hosts sin hooks.
- **Setup multi-host:** `memorium setup` idempotente para `claude-code`, `codex`, `opencode`, `cursor`, `gemini`, `windsurf` y `generic`, con validación de JSON/TOML, plan/diff y conflictos sin escribir.
- **Contenido de ejemplo:** paquete de 8 skills curadas (`examples/skills/pack.json`) y 3 plantillas de contexto de proyecto (`examples/contexts/*.json`), importables como borradores.
- **Empaquetado y operación local:** `deploy/Dockerfile` con `--ignore-scripts` y multi-stage, `deploy/docker-compose.yml`, Caddy opcional, `pnpm docker:multiarch` (OCI local `linux/amd64`+`linux/arm64`, sin push), `pnpm release:check`, `pnpm release:pack` (tarballs node/source, `release-notes.md`, `SHA256SUMS`, manifest con `published: false`, firma GPG/minisign opcional), `pnpm audit:deps` y `pnpm check:links`.
- **Documentación:** quickstart, selfhost, administración, backup/restore, seguridad/hardening, troubleshooting, actualización/rollback, Obsidian, sync, migración Engram, protocolo MCP/OpenAPI, roadmap público y READMEs en inglés, español, portugués (Brasil) y chino simplificado.

### Seguridad

- Revisión de seguridad independiente con hallazgos corregidos y cubiertos por tests de regresión y fuzzing determinista (HTTP, JSON/TOML, FTS, export/import, sync, gzip, path traversal, XSS/CSP/CSRF, replay y aislamiento).
- Endurecimiento: confinamiento de rutas de servidor (`MEMORIUM_VAULT_ROOTS`, `cwd` ignorado en servidor, sync dir acotado), RBAC en servicio/MCP/sync, invalidación de tokens al cambiar membership/rol, límites de manifest/chunks/embeddings, rate limit por IP, `/health` cacheado sin sonda de escritura.
- Detección determinista multilingüe de inyección de prompts en captura/actualización con etiqueta `trust: untrusted_data` y forzado de `draft` en transporte compartido; profundidad JSON limitada; frontmatter null-prototype.

### Límites conocidos

- Backend SQLite de un solo nodo; no hay adapter Postgres ni federación `global` entre workspaces en v1.0.
- No hay binario único Node SEA/Bun en v1.0; se distribuyen el árbol Node (`pnpm deploy`/tarball) y la imagen Docker multi-arquitectura.
- OIDC/OAuth no está implementado: el acceso es por tokens API y bootstrap.
- La migración de una instalación real de Engram se ejecuta mediante el flujo sombra/cutover documentado; no se incluye ningún export real.
