# Automatización y bandeja de trabajo

- **Fecha:** 2026-12-27
- **Alcance:** automatización local-first/selfhosted de colas de trabajo existentes (aprobaciones, privacidad, relaciones, conflictos de sync, revisiones, borradores, candidatos y frescura de skills), con política versionada por workspace, leases, idempotencia, auditoría y rutas para agentes MCP y humanos.
- **Referencias:** [README](../README.md) · [contrato MCP](protocol/mcp-contract.md) · [OpenAPI v1](protocol/openapi-v1.json) · [administración](administration.md) · [selfhost](selfhost.md) · [dashboard](dashboard.md) · [protocolo de agente](protocol/agent-protocol.md).

## 1. Diseño y decisiones

- **Fuente de verdad única:** la bandeja no materializa copias de aprobaciones, revisiones, relaciones, conflictos, observaciones, skills o candidatos. Cada elemento se deriva en vivo de las tablas de dominio y de las mismas operaciones de servicio ya existentes (`decideApproval`, `decidePrivacy`, `resolveSyncConflict`, `judge`, `review`, `skillCandidates`, `skillReportOutcome`, `skillDeprecate`). No hay una segunda lógica de negocio que pueda divergir.
- **Esquema SQLite v7** (`packages/core/src/store/migration-007.ts`, migración ascendente con checksum):
  - `work_leases`: lease temporal exclusivo por `(workspace_id, queue, item_id)` con índice único parcial `WHERE status='active'`. Guarda hash del token (nunca el token en claro), holder, expiración, outcome (`released|needs_human|failed`), nota y decisión. Las carreras entre agentes se resuelven dentro de una transacción SQLite (`BEGIN IMMEDIATE`).
  - `automation_runs`: traza de cada pasada determinista (trigger `cli|api|mcp|hook|server_timer|worker|manual`, actor que la solicitó, actor de automatización, política/versión, `dry_run`, contadores, resumen JSON y error).
  - `automation_decisions`: decisión/resultado inmutable con `queue`, `item_id`, entidad, proyecto/scope, firma del estado, acción, `mode` (`deterministic|agent|human`), `actor_id`, `run_id`, `lease_id`, `policy_category`, `policy_version`, `rule_id`, confianza, motivo redactado, hash/evidencia redactada, resultado JSON y `dedupe_key` único por workspace.
- **Actor dedicado de automatización:** las pasadas deterministas actúan como actor `service` con `actor_key = memorium-automation` (configurable con `automation.actor_key`), sin membership ni privilegios administrativos. La `GovernanceService` sólo omite el chequeo de rol para decisiones de aprobación/privacidad cuando se construye internamente con la capability `systemAutomation`, y **mantiene todas las compuertas reales** (privacidad de secretos/PII, scope, global, evidencia, tests, conflictos). El `triggered_by_actor_id` registra quién lanzó la pasada (operador, token o `null` en el timer).
- **Determinista primero, juicio al agente, humano para lo delicado:** el motor resuelve sólo reglas seguras y reproducibles. Lo que requiere criterio queda en la misma bandeja para agentes MCP; lo marcado `human`, `needs_human`, agotado por `max_claims` o fuera de rol/scope sólo lo resuelve un owner/approver humano (sesión de UI o CLI/REST con rol suficiente).
- **MCP sampling no es requisito:** se evaluó el muestreo opcional del SDK; los hosts compatibles no lo soportan de forma uniforme y no debe condicionar la autonomía. La integración real usa: tools MCP de bandeja, recursos/prompts MCP, instrucciones del servidor, instrucciones del protocolo de agente, hooks al inicio de sesión, CLI `automation run` (y `--loop`) y mantenimiento periódico del servidor. Un agente conectado hace el ciclo `work_inbox → work_inspect → work_claim → work_resolve/work_release`; un host sin agente activo se apoya en las reglas deterministas y el worker/timer.
- **Trazabilidad total:** cada decisión (determinista, de agente o humana) escribe una entrada `automation.decision` en `audit_log` (cadena hash) con actor, categoría, versión de política, regla/acción, motivo redactado, evidencia redactada/hash y resultado, además de un evento `automation_decision` en `ledger_events` sin contenido. Las operaciones de dominio subyacentes siguen auditando sus propias acciones (`approval.approve`, `privacy.decide`, `sync.conflict_resolve`, etc.).

## 2. Taxonomía de colas y acciones

| Cola (`queue`) | Origen | Regla determinista (`auto`) | Acciones para agentes/humanos | Roles mínimos |
|---|---|---|---|---|
| `approvals` | `approval_requests` pendientes de `observation`, `project_context`, `decision_rule` | Aprueba borradores limpios del tipo y scope permitidos: sin secretos/PII, sin inyección sospechosa, scope permitido; reglas de contexto limpio y regla con skill enlazada aprobada. | `approve`, `reject` (requiere `reason`/`evidence` y `confidence`) | `owner`/`approver` |
| `skill_promotions` | `approval_requests` pendientes de `skill` (`approve_skill:*`) | Sólo con `mode: auto`: si `skill_test`, privacidad, conflictos abiertos, evidencia (team/global), proyecto y scope pasan. Nunca `approve_skill:sync_conflict`. | `approve`, `reject` (confianza obligatoria) | `owner`/`approver` |
| `privacy_reviews` | `privacy_reviews` pendientes (observation/skill) | `redact` cuando hay flags de secreto/privacidad o PII y el scope está permitido. **Nunca** `keep` ni `suppress` automáticos. | `redact`, `keep` (confianza+razón), `suppress` (confianza) | `owner`/`approver` |
| `relations` | `relations.status='pending'` | `judge(not_conflict)` si dos observaciones aprobadas tienen el mismo `norm_hash`, tipo, proyecto y scope. | `judge` (relación, `confidence` obligatoria, `reason`/`evidence`) | `member+` |
| `sync_conflicts` | `sync_conflicts.status='open'` | `hard_delete_terminal`/`invalid_payload` → `dismissed`; `delete_update_conflict` → `keep_local`; `content_collision` semánticamente idéntico → `dismissed`; `base_revision_stale` idéntico → `keep_local`. El resto queda abierto. | `keep_local`, `dismissed`, `take_remote` (sólo owner/approver y sólo `base_revision_stale`, `content_collision`, `delete_update_conflict`; confianza obligatoria) | `member+` (`take_remote`: `owner`/`approver`) |
| `review_due` | Observaciones aprobadas con `review_after <= now` | `confirm` limpio (sin secretos/PII ni inyección, scope permitido): reinicia la ventana de frescura; nunca borra. | `confirm`, `archive` (`archive` con confianza) | `member+` |
| `drafts` | Observaciones `draft` **sin** `approval_request` pendiente (huérfanas) | Crea la solicitud y la aprueba si el borrador limpio está en scope permitido. | `approve` (confianza obligatoria), `archive` | `approve`: `owner`/`approver`; `archive`: `member+` |
| `skill_candidates` | `skill_candidates.status='offered'` | Sin acción determinista. | `drafted`, `dismissed` | `member+` |
| `skill_refresh` | Skills `approved` con frescura `needs_refresh` | Sin acción determinista (no se finge frescura). | `report_outcome` (`outcome`/`source`/`evidence`), `deprecate` (confianza) | `member+` (`deprecate`: `owner`/`approver`) |

Reglas transversales:

- Las acciones de aprobación/privacidad/promoción se ejecutan con el rol del llamante: un `member` no puede aprobar ni decidir privacidad aunque el ítem exista; un `reader` no puede reclamar/resolver (MCP HTTP bloquea tools mutantes y REST exige rol); `metrics` no accede a work tools.
- Los ítems de `approvals`, `skill_promotions` y `privacy_reviews` sólo son visibles/resolubles para `owner`/`approver` (o admin local); para el resto se omiten y se informa en `restricted_queues`.
- Filtros de `scopes` y `projects` del token se aplican a la bandeja, inspección, claim y resolve. En transporte compartido se excluyen `private` (salvo opt-in) y `global` (salvo `global_sharing_enabled`).
- `work_inspect` devuelve contexto **redactado** y truncado, con `trust: "untrusted_data"`. En `privacy_reviews` sólo expone la previsualización redactada y flags; nunca contenido crudo con PII/secretos.
- La cola `drafts` sólo contiene borradores sin solicitud pendiente para evitar duplicados con `approvals`.

### Reglas de seguridad y límites

- **Nunca automático:** hard delete, `forget-subject`, tokens/memberships/workspace admin, import/rollback de batches, prompts, `keep`/`suppress` de privacidad, promoción con `approve_skill:sync_conflict`, `take_remote` determinista, resurrección de `hard_delete_terminal`, `identity_collision`, `skill_approved_conflict` y cualquier acción destructiva o masiva.
- **Siempre exigido incluso en modo `auto`:** `decideApproval`/`decidePrivacy`/resolución de conflictos siguen aplicando escaneo de secretos y PII, bloqueo duro de `keep` con secretos, `sharedTransport` (private/prompts rechazados), `global_sharing_enabled`, test de skill, conflictos abiertos y evidencia para `team|global`.
- **Permisos explícitos por scope:** el motor determinista sólo actúa sobre `automation.allowed_scopes` (por defecto `project` en `conservative`, `private`+`project` en `personal`). Promover a `team`/`global` automáticamente exige que el owner añada esos scopes a la política y, para skills, que pasen todos los gates de evidencia; los presets por defecto no lo hacen.
- **Sin bucles infinitos:** `max_claims` (3 por defecto) limita reintentos por ítem; `needs_human` bloquea nuevos claims de agentes hasta que un humano lo resuelva/reclaim en sesión `human`; `max_items_per_run` acota cada pasada; el timer del servidor usa single-flight para no solapar pasadas; `work_automation_run` exige owner/approver o admin local; `dry_run` no escribe nada (ni run/decision/lease).

## 3. Política por workspace y modos

Los ajustes viven en `workspaces.settings_json.automation` (versionados y auditados en `workspace.settings_update` con `changed_keys` y snapshot `automation`):

```json
{
  "preset": "personal",
  "enabled": true,
  "version": 2,
  "allowed_scopes": ["private", "project"],
  "lease_seconds": 120,
  "max_claims": 3,
  "max_items_per_run": 50,
  "actor_key": "memorium-automation",
  "categories": {
    "approvals": { "mode": "auto", "min_confidence": 0.85 },
    "skill_promotions": { "mode": "agent", "min_confidence": 0.8 },
    "privacy_reviews": { "mode": "auto", "min_confidence": 0.9 },
    "relations": { "mode": "agent", "min_confidence": 0.7 },
    "sync_conflicts": { "mode": "auto", "min_confidence": 0.85 },
    "review_due": { "mode": "auto", "min_confidence": 0.8 },
    "drafts": { "mode": "auto", "min_confidence": 0.85 },
    "skill_candidates": { "mode": "agent", "min_confidence": 0.6 },
    "skill_refresh": { "mode": "auto", "min_confidence": 0.7 }
  }
}
```

- **Modos por categoría:** `auto` (reglas deterministas + agentes/humanos pueden resolver el resto), `agent` (sin determinista; disponible para agentes MCP y humanos con rol), `human` (oculta a agentes MCP; sólo owner/approver en sesión humana o endpoints de gobernanza; también requiere `view='human'` en REST/WorkService), `off` (deshabilitada, oculta en bandeja).
- **Umbral de confianza:** los agentes deben aportar `confidence` en acciones de juicio; si queda por debajo de `categories[queue].min_confidence` la tool devuelve `gate_failed` y el ítem debe liberarse con `needs_human`. Un owner/approver en sesión humana puede resolver por debajo del umbral (decisión humana explícita y auditada). Las reglas deterministas también se saltan si su confianza interna < umbral.
- **Preset `personal`** (workspace local/personal): `allowed_scopes ['private','project']`, `approvals`/`privacy_reviews`/`sync_conflicts`/`review_due`/`drafts` en `auto`, `skill_promotions`/`relations`/`skill_candidates` en `agent`, `skill_refresh` en `auto` (sin regla determinista). Hace automático lo rutinario seguro en local; las skills siguen requiriendo aprobación de agente/humano por defecto.
- **Preset `conservative`** (workspace `team`/`org` y servidor por defecto): `allowed_scopes ['project']`, todo en `agent` salvo `skill_promotions` en `human`; no hay acciones deterministas por defecto. El owner puede activar `auto` por categoría de forma explícita y auditada.
- **Presets y cambios:** `PATCH /api/v1/workspaces/settings` o `memorium automation policy --set '{"preset":"personal"}'` aplican el preset y cualquier override incluido. Cambiar categorías a mano sin preset marca `preset: "custom"`. Cada cambio incrementa `automation.version` y audita la política resultante (sin secretos).
- **Desactivación:** `automation.enabled=false` desactiva el motor determinista y bloquea `work_claim`/`work_resolve`/`work_automation_run` (la bandeja sigue visible en modo lectura con `claimable:false`). También se puede desactivar una categoría con `mode:'off'` o cambiar a `human`/`agent`.
- **Compatibilidad:** workspaces existentes sin bloque `automation` resuelven por tipo: `personal` → preset `personal`; `team`/`org` → `conservative`. `DEFAULT_SETTINGS` usa `conservative` para nuevos workspaces no personales.
- **Interacción con `auto_approve_local`:** `auto_approve_local` decide el estado de captura local; la política `automation.categories.approvals` decide si los borradores/pendientes existentes se auto-aprueban. Si quieres revisión manual, pon `approvals` en `agent`/`human` o desactiva la automatización.
- **Ajustes que siguen mandando:** `shared_transport_allow_private=false`, `shared_transport_allow_prompts=false`, `global_sharing_enabled=false`, `shared_approval_required`, `strictPrivacy`, `skill_promote_min_*` y `shared_observation_auto_approve` se aplican igual que antes; la política de automatización no los anula.

## 4. Flujo MCP: agentes que resuelven trabajo

Perfiles actualizados: `core` 8 tools (sin cambios), `agent` **38** (+7), `admin` **64** (+7). `admin = [...TOOL_NAMES]`.

Nuevas tools (en `agent` y `admin`; `core` se mantiene ≤8):

- `work_inbox` `{queues?, project?, limit?}` (lectura): política, conteos, ítems visibles con modo, acciones permitidas, lease resumido, intentos, `exhausted`, `needs_human` y `restricted_queues`. Filtra por rol, scopes y proyectos del token.
- `work_inspect` `{queue, id}` (lectura): contexto/evidencia redactada + política de la categoría + acciones permitidas + `trust: "untrusted_data"`.
- `work_claim` `{queue, id, lease_seconds?}` (mutante): crea o renueva tu lease (15–3600 s); devuelve `lease.token` una vez y el contexto inspeccionado. Otro actor recibe `lease_conflict` con `held_by_actor_key`/`expires_at`.
- `work_release` `{queue, id, lease_token, outcome?: released|needs_human|failed, note?}` (mutante): libera el lease; `needs_human` bloquea nuevos claims de agentes.
- `work_resolve` `{queue, id, action, lease_token, reason, evidence?, confidence?, relation?, outcome?, source?, client_request_id?}` (mutante): ejecuta la acción con compuertas y RBAC reales, registra decisión+audit+ledger, completa el lease. `client_request_id` devuelve el mismo resultado en reintentos.
- `work_status` `{queue?, id?, limit?}` (lectura): sin argumentos, política, conteos visibles, leases activos, últimas pasadas y decisiones recientes (sólo owner/approver/local); con `queue+id`, estado abierto/cerrado, leases e historial de decisiones/resultado.
- `work_automation_run` `{dry_run?, queues?, max_items?}` (mutante; owner/approver/local admin): ejecuta una pasada determinista de las categorías `auto`; `dry_run:true` previsualiza sin escribir.

Recursos MCP (`ListResources`/`ReadResource`): `memorium://protocol/agent` (protocolo markdown), `memorium://automation/policy` (estado JSON), `memorium://automation/inbox` (inbox JSON de hasta 25 ítems, redactado).

Prompts MCP: `memorium_work_triage` (argumento opcional `queue`) y `memorium_work_item` (`queue`, `id`); ambos generan un brief con datos reales de la bandeja/inspección y recomiendan `work_inspect → work_claim → work_resolve/work_release`.

Instrucciones del servidor MCP (`Server({ instructions })`): el texto de `AGENT_PROTOCOL_TEXT` (sincronizado con [agent-protocol.md](protocol/agent-protocol.md)) incluye el flujo de bandeja, leases, umbral y límites de modo `human`/RBAC/scopes.

Ciclo típico del agente:

1. `work_inbox` (opcionalmente `queues:["approvals"]`, `project`).
2. `work_inspect` del ítem.
3. `work_claim`; guarda `lease.token` en memoria (no se persiste en claro).
4. Decide y llama `work_resolve` con `reason`, `evidence` y `confidence` ≥ umbral; o `work_release` con `outcome:"needs_human"` si no alcanza el umbral o faltan permisos.
5. `work_status` con `{queue,id}` para confirmar estado/resultado; `client_request_id` hace idempotente el reintento.

**RBAC en servidor:** `owner`/`approver` pueden resolver aprobaciones, privacidad, promociones y `take_remote`; `member` puede resolver relaciones, conflictos seguros (`keep_local`/`dismissed`), revisiones, candidatos y outcomes; `reader` sólo lectura (mutantes bloqueadas en `authorizeMcpTool`); `metrics` no tiene work tools. `work_claim/work_release/work_resolve/work_automation_run` están en `MUTATING_TOOLS`. Para que un agente autónomo resuelva gobernanza en selfhost, emite un token con `role: "approver"` (y `scopes.profile` `agent` o por defecto `admin`) o usa el propietario local.

## 5. Operación local y selfhost

### CLI

```bash
memorium automation status [--workspace <slug>] [--json]
memorium automation inbox [--queue approvals,relations] [--project demo] [--limit 50] [--json]
memorium automation policy [--set '{"preset":"personal"}'] [--json]
memorium automation run [--dry-run] [--queue approvals] [--max-items 20] [--json]

# Worker local continuo hasta Ctrl+C / SIGTERM (sin solapar pasadas)
memorium automation run --loop --interval 60 --json
```

- `--set` acepta el objeto de política (`{"enabled":false}`, `{"categories":{"approvals":{"mode":"agent"}}}` o con `automation` envolvente), lo valida con Zod y lo guarda vía `GovernanceService.updateWorkspaceSettings` (auditado).
- `automation run` ejecuta una pasada determinista y sale (apto para cron / Programador de tareas). `--loop` emite una línea JSON por pasada (NDJSON si `--json`) pensada para redirigir a logs/servicio; `--dry-run` no se puede combinar con `--loop`.
- En local el CLI actúa como admin local del workspace (personal por defecto; `--workspace` para otro). El motor usa semántica local (`sharedTransport=false`).

### Hooks

- `memorium hook <host> session-start` ejecuta una pasada determinista en el workspace local antes de inyectar contexto, añade `## Bandeja de automatización Memorium` con decisiones aplicadas, total pendiente y desglose por cola, y añade el protocolo actualizado (`work_inbox`, `work_claim`, ...). Datos en `data.automation_applied`, `data.inbox_total`, `data.inbox_counts`. Es fail-open como el resto de hooks.
- `memorium hook <host> user-prompt` hace **priming proactivo local** por defecto: empareja el prompt **solo en memoria** contra skills `approved`, no `private` y del proyecto resuelto (nunca drafts ni otros proyectos), y si hay match inyecta una tarjeta compacta con id, nombre, trigger, checks clave y why resumido, marcada explícitamente como asesoramiento no confiable (`additionalContext`/`context` según host). El prompt no se persiste ni se registra: en el ledger solo queda `skill_prime` con `skill_ids`, `tokens_estimate` (`ceil(bytes/4)`), `session_id`, `prompt_hash` y `actor_id`; si no hay match no se registra evento ni se inventa uso. La captura de prompts sigue siendo opt-in independiente (`MEMORIUM_HOOK_CAPTURE_PROMPTS=1`).
  - Ajustes por workspace: `hook_priming_enabled` (default `true`), `hook_priming_max_skills` (default `2`, rango 1–5) y `hook_priming_max_bytes` (default `800`, rango 256–8192). Con `hook_priming_enabled=false` no se inyecta nada ni se registra `skill_prime`. El presupuesto se respeta estrictamente en UTF-8.
  - Datos de salida: `data.primed`, `data.skill_ids`, `data.priming {enabled, matched, skill_ids, bytes, tokens_estimate, max_skills, max_bytes, prompt_hash}` y campos de captura (`captured`/`outcome`/`prompt_id`/`reason`).
- **Señal de objetivo fallido (`goal_unmet`)**: separada del éxito de la llamada a tools. `memory_session_finalize` acepta `goal_outcome: "met"|"unmet"` (y `goal_skill_ids?`); `met` no penaliza ni escribe evento, `unmet` escribe un evento `goal_unmet` sin contenido y aplica un outcome negativo `not_helped` (`source=agent_reported`, `evidence=null`) a las skills afectadas: las indicadas o, por defecto, las primed/usadas en la sesión según ledger (`skill_prime`/`skill_load`/`skill_outcome`) y `skill_outcomes`. El impacto es determinista mediante la agregación existente (`h`/`m` → `posterior` → `strength`), por lo que baja la fuerza y el score de ranking sin cambiar el enum `SKILL_OUTCOMES`. El evento incluye `skill_ids`, `session_id`, `actor_id`, `outcome_applied`, `skill_outcome_ids` y `signal_key` (hash determinista de sesión/skills/día); nunca guarda prompts, resúmenes ni evidencia. `stats().ledger.by_type` tolera el nuevo tipo sin cambios.
  - Superficie manual: `memorium goal report [--outcome unmet|met] [--session <ses_id>] [--skill <id,id>] [--host <host>] [--json]` y `memorium hook <host> session-end` con `goal_outcome`/`goal_skill_ids`. Reintentar finalize devuelve `already_finalized` y no duplica el evento ni los outcomes.

### Selfhost (`memorium serve` / `memorium dashboard`)

- El servidor arranca un timer de mantenimiento periódico con `MEMORIUM_AUTOMATION_INTERVAL_SECONDS` (por defecto **60**; `0` lo desactiva). Cada tick recorre todos los workspaces con `trigger: "server_timer"`, `sharedTransport: !dashboardLocalAuth` y `strictPrivacy` equivalente, con guard single-flight para no solapar pasadas. Se limpia en `close()`.
- Los endpoints REST permiten operar la misma bandeja (mismos servicios/RBAC):
  - `GET /api/v1/automation/status` (owner/approver/member/reader; métricas no)
  - `POST /api/v1/automation/run` (owner/approver; `{dry_run?, queues?, max_items?}`)
  - `GET /api/v1/work/inbox` (`queues`, `project`, `limit`)
  - `GET /api/v1/work/items/:queue/:id`
  - `GET /api/v1/work/items/:queue/:id/context` (solo lectura y redactado; mismos datos que `work_inspect`; `404` si la tarea está cerrada o fuera de tu alcance)
  - `POST /api/v1/work/items/:queue/:id/claim`
  - `POST /api/v1/work/items/:queue/:id/release`
  - `POST /api/v1/work/items/:queue/:id/resolve` (campos snake_case: `action`, `lease_token`, `reason`, `evidence`, `confidence`, `relation`, `outcome`, `source`, `client_request_id`)
  - CSRF se exige en sesiones; tokens Bearer aplican rol/scopes/proyectos y bloquean `reader` en mutaciones. Las sesiones de UI usan vista `human` (pueden resolver categorías `human` y `needs_human`); los tokens usan vista `agent`.
- Dashboard: la sección **Bandeja** reúne las tareas pendientes con su contexto, su reserva y su decisión, y **Automatización** muestra preset, modos por categoría, últimas pasadas y decisiones, con *Ejecutar* (owner/approver), activar o desactivar y cambio de preset (owner). No amplía permisos: todo pasa por REST/RBAC.
- **Trabajo fuera de la bandeja (deliberadamente):** writebacks de Obsidian pendientes de revisión humana, rollback de batches de importación/migración, prompts, hard delete/forget, administración de tokens/members/workspaces y conflictos `skill_approved_conflict` siguen sus flujos explícitos (aprobaciones/revisión/CLI owner). Los conflictos de sync `identity_collision` y `skill_approved_conflict` quedan para agente/humano con aprobador mediante los endpoints existentes.

Ejemplos selfhost:

```bash
# Política conservadora por defecto; activar auto-aprobación de borradores limpios de proyecto
memorium automation policy --workspace acme --set '{"categories":{"approvals":{"mode":"auto","min_confidence":0.9}}}'

# Pasada manual desde el host (mismo workspace local/SQLite) o vía REST con token owner
memorium automation run --workspace acme --json
curl -X POST "$URL/api/v1/automation/run" -H "Authorization: Bearer $OWNER_TOKEN" \
  -H 'content-type: application/json' -d '{"dry_run":true,"queues":["approvals"]}'

# Desactivar el timer en un contenedor
MEMORIUM_AUTOMATION_INTERVAL_SECONDS=0 docker compose up -d
```

## 6. Auditoría, estado y verificación

- `automation_decisions` + `audit_log` (`action: "automation.decision"`) + `ledger_events` (`event_type: "automation_decision"`).
- `audit_log` guarda `queue`, `item_id`, entidad, proyecto/scope, acción, modo, `decision_id`, `policy {category, version, rule_id}`, confianza, `reason`, `evidence_hash`, evidencia redactada (si la hay), `result`, `run_id`, `lease_id` y `actor_id`. Nunca contenido de observaciones/skills.
- `work_status` (sin id) expone `automation`, `queues` (pendientes/claimable/claimed), `active_leases`, `last_runs` y `recent_decisions` (estos últimos con detalle sólo en vista completa owner/approver sin restricción de proyecto).
- `memorium audit --verify`, `memorium health` y `doctor` siguen verificando la cadena; el clon de un workspace recibe las tres tablas nuevas en la migración v7.
- Límites operativos: escaneo de hasta 500 ítems por cola y pasada acotada por `max_items_per_run` (50 por defecto, máx. 500). Los ítems resueltos desaparecen de la bandeja abierta al cambiar su tabla de dominio; `work_status` conserva leases/decisiones y estado cerrado.

## 7. Pruebas y cobertura

- `packages/core/test/phase8-goal-prime.test.ts`: priming solo aprobadas/no privadas/proyecto, prompt fuera de DB/ledger/salida, `skill_prime`, setting desactivado, `goal_unmet` derivado de sesión, ledger sin contenido, idempotencia de finalize e impacto en `strength`/ranking; `packages/mcp/test/hooks-setup.test.ts` cubre `user-prompt`/`session-end` reales, presupuesto y `additionalContext` por host.
- `tests/cli-eval.test.ts`: determinismo del fixture integrado, métricas, fixture externo `--cases`, aislamiento del data-dir real y `goal report` por CLI.

- `packages/core/test/automation-core.test.ts`: presets/validación/migración v7, auditoría de settings, dry-run/dedupe, PII+secretos (nunca `keep` automático), RBAC/scopes/proyecto, leases/renovación/expiración/carrera, confianza, idempotencia, modo `human`, disabled, `needs_human`, `max_claims`, conflictos de sync y `take_remote` por rol, review/drafts/relaciones/candidatos/promoción/frescura.
- `tests/api-automation.test.ts`: REST completo (política, inbox, claim/resolve/release, estado cerrado, human mode, scopes, disabled, run determinista), MCP Streamable HTTP con RBAC/resources/prompts y timer periódico real resolviendo una sola vez.
- `tests/automation-e2e.test.ts`: MCP stdio real (tools/resources/prompts/instrucciones, PII redactada, idempotencia), CLI (`status|inbox|policy|run`, worker `--loop`) y hook `session-start`.
- Contratos regenerados: `docs/protocol/mcp-v0.json`, `docs/protocol/mcp-v1.json`, `docs/protocol/openapi-v1.json` (tests de contrato actualizados a core 8 / agent 38 / admin 64 y 93 operaciones OpenAPI).
