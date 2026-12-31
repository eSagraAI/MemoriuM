# Contrato MCP `mcp-v0` / `mcp-v1`

- **Fecha:** 2026-12-31
- **Estado:** congelado para `mcp-v0` y **contrato congelado v1** (`contract_version: "mcp-v1"`, `memory_version: "1.2.0"`), retrocompatible con `mcp-v0` (mismas tools/esquemas/perfiles). Actualizado el 2026-12-31 con `memory_pin`/`memory_unpin`, filtro `pinned` y tools de proyecto (esquema v8).
- **Snapshot normativo:** [mcp-v0.json](mcp-v0.json) y [mcp-v1.json](mcp-v1.json). REST v1 congelado en [openapi-v1.json](openapi-v1.json).
- **Pruebas de contrato:** `packages/mcp/test/contract.test.ts` (v0), `contract-v1.test.ts` (v1 exacto + retrocompatibilidad con v0: tools, esquemas, descripciones, perfiles y códigos) y `tests/contract-openapi.test.ts` (snapshot exacto + cobertura bidireccional Fastify↔OpenAPI). Tras un cambio intencionado: `pnpm contract:print` (v0), `pnpm contract:print:v1` y `pnpm contract:openapi:print`, revisando el diff. Un cambio incompatible exige nueva versión mayor de contrato (p. ej. `mcp-v2`) sin romper hosts existentes.

## Transporte y perfiles

- `memorium mcp [--profile core|agent|admin] [--data-dir <ruta>]` sirve MCP **stdio** con el SDK oficial `@modelcontextprotocol/sdk` (`Server` de bajo nivel; validación propia con Zod y JSON Schema generado desde el mismo esquema).
- **MCP Streamable HTTP:** `memorium serve` expone `POST/GET/DELETE /mcp` con el mismo contrato y `StreamableHTTPServerTransport` del SDK (sesiones stateful con `mcp-session-id` ligadas a workspace+actor). Autenticación por `Authorization: Bearer mrm_...` o cookie de sesión + `x-memorium-csrf`; sin auth/revocado → `401`; sesión de otra identidad → `403`. El perfil se deriva del rol (`owner|approver|metrics` → `admin`; `member|reader` → `agent`) o de `scopes.profile`; `scopes.tools`/`scopes.projects` restringen llamadas; `reader` no puede llamar tools mutantes; `metrics` solo health/doctor/stats/team_metrics. Tool `memory_health` devuelve salud real (sonda de ledger + audit + backup); `team_metrics` solo `metrics|owner`.
- **Instrucciones, recursos y prompts MCP:** el servidor declara `instructions` con el texto de [agent-protocol.md](agent-protocol.md) (flujo de bandeja, leases y límites). Recursos: `memorium://protocol/agent`, `memorium://automation/policy`, `memorium://automation/inbox`. Prompts: `memorium_work_triage` (`queue?`) y `memorium_work_item` (`queue`, `id`). Son de solo lectura y respetan rol/scopes/proyectos; el contenido siempre va redactado.
- Perfil por defecto en stdio: `agent` (o `MEMORIUM_PROFILE`). Cambiar de perfil o actualizar MemoriuM cambia `tools/list`: **reinicia el host MCP** (no basta un chat nuevo).
- El servidor stdio no escribe logs ni contenido en stdout; solo JSON-RPC. No depende de ningún host ni de red. El servidor HTTP escribe logs JSON de request sin contenido.
- Actor local opcional: `MEMORIUM_ACTOR_KEY` / `MEMORIUM_ACTOR_NAME` atribuyen operaciones y outcomes a un actor distinto (base local multi-actor; en servidor manda el token/sesión; por defecto `local-user`).

| Perfil | Tools | Lista exacta |
|---|---:|---|
| `core` | 8 (≤ 8) | `memory_assist`, `memory_search`, `memory_get`, `memory_context`, `memory_save`, `memory_session_finalize`, `skill_create`, `skill_report_outcome` |
| `agent` | 48 | `core` + `memory_timeline`, `memory_update`, `memory_pin`, `memory_unpin`, `memory_review`, `memory_session_start`, `memory_session_end`, `memory_session_summary`, `memory_current_project`, `memory_list_projects`, `memory_project_archive`, `memory_project_rename`, `memory_stats`, `memory_doctor`, `memory_save_prompt`, `memory_ledger`, `skill_update`, `skill_refresh`, `skill_get`, `skill_tree`, `skill_search`, `skill_test`, `skill_candidates`, `skill_promote`, `skill_deprecate`, `skill_export_md`, `skill_import_md`, `project_context_get`, `project_context_save`, `decision_evaluate`, `memory_decision_for`, `memory_judge`, `memory_compare` + `work_inbox`, `work_inspect`, `work_claim`, `work_release`, `work_resolve`, `work_status`, `work_automation_run` |
| `admin` | 74 | Todas las anteriores + `memory_project_delete`, `memory_delete`, `memory_export`, `memory_import` + `approval_list`, `approval_decide`, `privacy_review`, `memory_forget_subject`, `memory_health`, `audit_log`, `team_metrics`, `workspace_create`, `workspace_list`, `workspace_update_settings`, `workspace_bootstrap_token`, `token_create`, `token_list`, `token_revoke`, `membership_add`, `membership_list`, `membership_remove` + `memory_consolidate`, `obsidian_export`, `obsidian_index`, `embeddings_status`, `embeddings_reindex` (las work tools ya están en `agent` y por tanto en `admin`) |

Llamar a una tool fuera del perfil devuelve `forbidden` con `{tool, profile}`. `memory_ledger` está disponible en `agent` y `admin`: en `agent` solo expone el rastro del actor autenticado (eventos no administrativos y entidades no privadas); el CLI `memorium ledger` sigue disponible sin MCP.

## Entradas y salida

- Nombres de herramientas: `memory_*`, `skill_*`, `project_context_*`, `decision_evaluate`, `obsidian_*`, `embeddings_*` y herramientas de gobernanza. Campos de entrada en **snake_case** (`topic_key`, `max_bytes`, `client_request_id`, `source_inbox_id`, `target_scope`, `dedupe_key`, `include_drafts`, `force_no_match`); el núcleo mantiene su API interna en camelCase y el adaptador MCP traduce sin duplicar dominio.
- Validación Zod estricta (`additionalProperties: false`). Argumentos inválidos devuelven el envelope de error `invalid_argument` con `details.issues`.

Respuesta correcta (`structuredContent`, además del mismo contenido en `content[0].text`):

```json
{
  "ok": true,
  "data": {},
  "meta": {
    "profile": "agent",
    "version": "1.2.0",
    "tool": "memory_assist",
    "request_id": "req_01J...",
    "project": { "name": "memorium", "source": "git_remote" },
    "budget_bytes": 4096,
    "bytes": 1732,
    "truncated": false,
    "original_bytes": 1732,
    "limit_bytes": 4096,
    "warnings": []
  }
}
```

- Texto compacto: `data.text` para `memory_assist` y `memory_context` (texto ya presupuestado); para el resto, JSON compacto del envelope. Los errores usan texto corto `error [code]: message` + `remediation`.
- Error (`isError: true` en MCP; `structuredContent.ok: false`; mismo JSON en texto):

```json
{
  "ok": false,
  "error": {
    "code": "invalid_argument",
    "message": "Invalid arguments for memory_assist.",
    "remediation": "Check the tool input schema in docs/protocol/mcp-v0.json and retry.",
    "details": { "issues": [] }
  }
}
```

- Sin stack traces, sin rutas absolutas sensibles y sin secretos en errores (se eliminan líneas `at ...` y se sustituyen rutas Windows/POSIX/`file://` por `<path>`).
- Códigos base: `invalid_argument`, `not_found`, `project_ambiguous`, `project_required`, `owner_mismatch`, `revision_conflict`, `lease_conflict`, `session_already_ended`, `approval_required`, `gate_failed`, `privacy_blocked`, `secret_detected`, `scope_forbidden`, `token_revoked`, `unauthorized`, `forbidden`, `budget_exceeded`, `sync_conflict`, `unavailable`; extensiones del núcleo listadas en `mcp-v0.json` (`import_failed`, `unsupported_version`, `ambiguous_id`, `database_error`, `migration_failed`, `integrity_failed`, `export_failed`, `project_not_empty`). `project_not_empty` (HTTP 409) devuelve `details.counts` y `details.suggestion` (`archive_or_export`) al intentar borrar un proyecto no vacío; `details.reason: "active_sessions"` bloquea la purga hasta cerrar sesiones activas. `unauthorized`: token mal formado, secreto incorrecto, sesión UI inexistente o autenticación ausente → HTTP 401; `token_revoked` cubre revocado/expirado/bootstrap usado → HTTP 401; `forbidden` es rol/scope/perfil insuficiente; `scope_forbidden`/`privacy_blocked` aplican política de transporte compartido.

## Presupuestos y truncado

| Tool | Default | Máximo por defecto (configurable) | Flags |
|---|---:|---:|---|
| `memory_assist` | 4 KiB (`max_bytes` omitido; `assist_default_budget_bytes=4096`) | 8 KiB (`assist_max_budget_bytes=8192`; por encima → `budget_exceeded`) | `budget_bytes`, `bytes`, `truncated`, `original_bytes`, `limit_bytes` en `data` y `meta` |
| `memory_context` | 16 KiB (`context_default_budget_bytes=16384`) | 64 KiB (`context_max_budget_bytes=65536`; por encima → `budget_exceeded`) | igual que `assist` |
| `memory_get` | contenido completo | — | `--history` paginado (50 por defecto, 100 máximo) |
| skills | `skill_max_bytes=8192` | — | `skill_test` comprueba concisión; `skill_update` trunca por campo |

- `memory_assist` incluye skills aprobadas relevantes (texto completo si cabe; si no, tarjeta con `skill_get <id>` y `truncated=true`), handoffs y `session_summary` recientes, observaciones relevantes (por `intent` con FTS o recientes), contexto de proyecto aprobado y `next_actions`; `no_match: true` cuando no hay nada, con `no_match_reason` y `suggested_queries`. `compact: true` quita vistas previas. Nunca incluye borradores.
- Cada skill en `data.skills` expone `trigger`, `steps`, `checks`, `why`, `anti_patterns`, `references`, `freshness` (`state`, `min_fresh`, `min_block`, `oldest_block`, `needs_refresh`, `stale_reported`, `blocks`), `outcome_summary` (`h`, `m`, `posterior`, `positive_actors`, `diversity`, `recency`, `strength`), `strength`, `score`, `rrf`, `scope_factor`, `freshness_factor`, `boosts`, `reason`, `must_confirm` (`true` si `needs_refresh`), `card_only`, `text`.
- `memory_context` mantiene `compact` y `older_history` (buckets semana/mes/trimestre con cupo `min(2 KiB, ¼ presupuesto)`); `original_bytes` es el tamaño completo sin truncar y `limit_bytes` el presupuesto.
- Todo truncado es UTF-8 válido (sin bytes partidos ni `U+FFFD`) y añade marcador `…` si cabe.

## No-match honesto

- `memory_search` y `skill_search` (y el assist con intención) devuelven `no_match: true` y `count=0` cuando no hay candidatos válidos: `reason` ∈ `no_candidates`, `below_coverage_threshold`, `no_complete_matches`, `below_score_threshold`, `forced`, `no_searchable_terms`, `project_not_found`; `suggested_queries` con hasta 5 alternativas; `warnings`.
- Umbrales por defecto (settings versionados): cobertura mínima de términos `search_min_term_coverage=0.5`; puntuación final mínima `skill_search_min_final_score=0.001` y `observation_search_min_score=0.01`. `force_no_match: true` fuerza `reason=forced`; `mode: all` exige cobertura completa.
- Cada no-match registra un evento `no_match` en ledger con `reason`, `suggested_queries`, `result_count=0`, umbrales y `query_hash` (nunca la consulta en claro). `memory_assist` también expone `no_match_reason`/`suggested_queries`.

## Escrituras, sesiones e idempotencia

- `client_request_id` opcional en `memory_save`, `memory_update`, `memory_session_start`, `memory_session_end`, `memory_session_summary` (y aceptado en `memory_session_finalize`), `skill_create`, `skill_update`, `skill_report_outcome`, `skill_candidates`, `skill_promote`, `skill_deprecate`. El resultado se persiste junto a la mutación en `idempotency_records`: repetir la petición devuelve el mismo resultado sin duplicar ni versionar de más.
- `memory_save`/`memory_update`: `topic_key` upsert y dedupe exacto (24 h configurables). `memory_update` soporta `expected_revision` (bloqueo optimista) y `clear_topic_key`.
- `memory_save_prompt`: **off por defecto**; exige `opt_in: true` (si falta → `privacy_blocked`). `source_inbox_id` actúa como clave de dedupe (`inbox_key` en el almacén). Los prompts son locales y quedan fuera de `memory_export` salvo `include_prompts: true`.
- Sesiones: `memory_session_start` resuelve proyecto y crea `ses_<ULID>` con lease local (`lease_minutes`, 30 por defecto). `resume: true` crea una sesión nueva (`parent_session_id`, `root_session_id`) sin reabrir ni modificar la raíz; `parent_session_id` exige `resume: true` y mismo proyecto.
- `memory_session_summary` crea/actualiza la observación `session_summary` (scope `project`, `topic_key` `session/<ulid>`); repetir contenido idéntico no versiona.
- `memory_session_finalize`: en una transacción escribe/actualiza el resumen, cierra la sesión y crea el journal `session_finalizations` (`summary_observation_id`, `summary_mutation_id`, `summary_hash`). Si el resumen no se envía, reutiliza el existente o crea `"Session closed without an explicit summary."`. Acepta `goal_outcome?: met|unmet` y `goal_skill_ids?`: `unmet` registra un evento local `goal_unmet` (sin contenido) y aplica `not_helped` a las skills usadas/primed en la sesión o a `goal_skill_ids`; `met` no penaliza. Cualquier reintento con el mismo `session_id` devuelve `already_finalized: true` con el mismo resumen y no duplica ni reabre. Una sesión cerrada con `memory_session_end` sin journal no se rellena (`session_already_ended`).
- `memory_delete` (admin): soft delete por defecto, `hard: true` permanente; ambos auditados en ledger.

## Skills: ciclo de vida, test, outcomes, candidates, promoción

- `skill_create` (core): `{name, slug?, summary?, trigger, steps[], checks[], why, anti_patterns?, references?, tags?, scope?, project?, cwd?, language?, client_request_id?}`. Siempre nace `draft` (`version=1`, `approved_by=null`) y no aparece en `skill_search` por defecto ni en `memory_assist`; visible para su autor vía `skill_get`/`include_drafts: true`. Requiere trigger, ≥1 paso, ≥1 check y `why`; `summary` cae a `name`.
- `skill_update` (agent): `{id, name?, summary?, trigger?, steps?, checks?, why?, anti_patterns?, references?, tags?, reason?, expected_version?, client_request_id?}`. Crea snapshot de versión nueva; si la skill estaba `approved`, vuelve a `draft` (`status_reset_to_draft: true`) y requiere nueva aprobación. Solo refresca los bloques de frescura tocados y devuelve `refreshed_blocks`; `deprecated`/`archived` no se editan. `expected_version` caducado → `revision_conflict`.
- `skill_refresh` (agent): `{id, blocks?: why|trigger|steps|checks|details[], trigger?, steps?, checks?, why?, anti_patterns?, references?, reason?, expected_version?, client_request_id?}`. Refresco guiado selectivo: sin `blocks` ni contenido refresca solo los campos en `freshness.expired_fields` (o todos si `stale_reported` y no hay campos caducados); con `blocks` reverifica solo esos campos. Crea versión nueva, actualiza solo las marcas de los bloques refrescados y preserva el resto (contenido y frescura); una skill `approved` vuelve a `draft`. Devuelve `refreshed_blocks` y `refreshed_fields`. Si no hay nada caducado ni `blocks` → `invalid_argument`. Nunca borra ni archiva.
- `skill_tree` (agent): `{project?, cwd?, all_projects?, scopes?, statuses?}`. Solo lectura: agrupa por proyecto y ámbito (`groups[].scopes[].skills[]`) con `strength`, `band` (`strong >= 1.2`, `medium >= 0.7`, `weak`), `freshness` (estado/motivo por campo, `expired_fields`), `usage` (outcomes, `positive_actors`, `positive_sessions`, `positive_actor_days`, `posterior`, `diversity`, `consensus`, `recency`), `review_candidate` (`eligible`, `reasons`: `deprecated_or_archived`, `old_draft` 30d, `unused` 90d, `persistent_needs_refresh` <0.25, `low_strength` <0.7 con ≥3 outcomes) y `recommended_action` (`approve_draft|refresh_field|report_outcome|review_retirement|none`). Incluye `criteria` visibles; nunca archiva, degrada ni borra. Respeta scopes, proyectos permitidos, borradores propios y política `private`/`global`.
- `skill_export_md` (agent): `{id, include_private?}`. Exporta una skill permitida como `SKILL.md` portable (`format: "skill-md-v1"`, `filename`, `content`, `redaction`); redacta secretos/`<private>` antes de serializar. `private` requiere `include_private: true` y autor o aprobador (y política compartida si aplica); `deprecated`/`archived`/ajenas no legibles → `not_found`/`forbidden`/`scope_forbidden`.
- `skill_import_md` (agent): `{markdown, project?, cwd?, scope?, on_conflict?: error|skip, client_request_id?}`. Valida frontmatter YAML (`name`, `description`; extensiones `slug`, `tags`, `language`) y secciones Markdown (`When to fire`, `Steps`, `Checks`, `Why it works`, `Anti-patterns`, `References` y alias ES). **Siempre crea un borrador** mediante la compuerta de `skill_create` (nunca aprueba/publica). Mismo contenido es idempotente; distinto contenido con el mismo slug → `revision_conflict` (`details: {slug, existing_id}`) o `outcome: "skipped"` con `on_conflict: "skip"`.
- `skill_get` (agent): `{id (skl_<ULID>, prefijo único o slug exacto), history?, history_limit?}`. Devuelve `skill` (con `freshness` — `expired_fields`, `blocks[].state/reason` —, `outcome_summary` con `consensus`/`positive_sessions`/`positive_actor_days`, `strength`, `needs_refresh`, `is_author`), `outcomes` e `history` (`versions`, `snapshot`, `count`, `total`). Borradores ajenos → `not_found`.
- `skill_search` (agent): `{query?, project?, all_projects?, scopes?, statuses?, include_drafts?, mode?, limit?, cwd?, force_no_match?}`. Ranking `rrf · factor_ámbito · strength · freshness_factor · boosts` sobre FTS5, con `strength = posterior · diversity · consensus · recency`; cada resultado expone componentes, `reason`, `needs_refresh`, `must_confirm`; `no_match`, `reason`, `suggested_queries`, `warnings`. Por defecto solo `approved`; borradores solo propios con `include_drafts=true`.
- `skill_test` (agent): `{id, query?, queries?}`. Determinista: `structure`, `concision` (`skill_max_bytes=8192`), `freshness` (`needs_refresh`), `trigger_test` (cobertura ≥0.5 frente a queries o el trigger) y `privacy` (`clean`, `issues`); devuelve `passed`, `checks`, `bytes`, `max_bytes`, `freshness`, `privacy`, `skill`.
- `skill_report_outcome` (core): `{id, outcome: helped|not_helped|stale|passed|failed, source: user_confirmed|agent_reported|inferred|ci, evidence?, session_id?, host?, skill_version?, actor_key? (alias actor), client_request_id?}`. `actor_key`/`actor` permite atribución local multi-actor (crea/reutiliza el actor por `actor_key`; en servidor lo sustituye el token autenticado). Pesos v1 por outcome/procedencia; límite 1 actor/día/signo; consenso `positive_actors`/`positive_sessions`/`consensus` expuesto en `outcome_summary`; evidencia redactada y truncada a 2048 B; `helped`/`passed` con evidencia refrescan `steps`/`checks`; `stale` abre refresco (`stale_reported`, `needs_refresh`); ledger `skill_outcome` sin evidencia. `skill_version` fuera de rango → `invalid_argument`.
- `skill_candidates` (agent): `{project?, cwd?, status?, limit?, dedupe_key?, evidence?, decision?: drafted|dismissed, client_request_id?}`. Con `dedupe_key` + `evidence` persiste **una** oferta por workspace (`already_offered` en repeticiones; no sustituye evidencia); `decision` actualiza un candidato existente; sin `dedupe_key` lista candidatos con filtros.
- `skill_promote` (agent): `{id, target_scope?, approve?, reason?, client_request_id?}`. Aprobación/promoción:
  - `approve: true` obligatorio para `project`/`team`/`global` y para `private` si `skill_auto_approve_private=false` (default); sin él → `approval_required`.
  - `skill_test` superado, `privacy.clean` (`privacy_blocked` si no) y `conflicts.open=0` (`gate_failed` si no; conflictos pendientes `conflicts_with` en observaciones del proyecto).
  - Evidencia automática solo para `team`/`global`: ≥3 actores distintos con outcome positivo y `weighted_success` (= posterior `(h+1)/(h+m+2)`) ≥0.70; si no → `gate_failed` con `details.gates`. Al aprobar queda `approved_by/approved_at`, ledger `approval`; `target_scope=team|global` deja `project_id=null` y factor de ámbito 0.85 en contexto de proyecto.
- `skill_deprecate` (agent): `{id, reason?, archive?, client_request_id?}`. `approved → deprecated`; `archive: true` archiva desde `deprecated`; nunca borra. Deprecado/archivado oculto en búsqueda/asist por defecto.

## Ledger explicable y settings

- `memory_ledger` (agent/admin): `{limit?, event_type?, entity_type?, entity_id?, skill_id?, query_hash?, session_id?, actor_id?}`. En `agent` solo eventos propios y no administrativos, sin entidades `private`. Eventos relevantes: `skill_load` (activación en `assist`/`skill_search` con `reason`, `score`, `rrf`, `scope_factor`, `strength`, `freshness_factor`, `min_fresh`, `oldest_block`, `needs_refresh`, `must_confirm`, `card_only`, `outcome_summary` y `query_hash`), `no_match` (`reason`, `suggested_queries`, `result_count=0`), `skill_outcome` (`outcome`, `source`, `sign`, `weight`, `skill_version`, `refresh_triggered`, `stale_opened`, `evidence_hash`, flags de redacción), `approval` (`action: promote|deprecate|archive`, ámbitos, aprobador, resumen de gates), `skill_candidate` y `save/update/get` de skills. Filtros `skill_id`/`entity_id` responden "por qué apareció o se ocultó esta skill".
- Fórmulas/umbrales configurables por `memorium settings --set '<json>'` o `MemoryService.updateSettings` (settings versionados en `workspaces.settings_json`): `skill_freshness_half_lives_days` (defaults por campo: `why` 365d, `trigger` 180d, `steps` 60d, `checks` 180d, `details` 30d), `skill_consensus_weight` (0.5; 0–2), `outcome_weights.{positive,negative,stale}`, `skill_recency_half_life_days`, `skill_freshness_floor/weight`, `skill_needs_refresh_threshold`, `rrf_k`, `skill_scope_factor_shared`, `observation_freshness_floor/weight`, `observation_pin_boost`, `observation_confirmation_boost_coeff`, `search_min_term_coverage`, `skill_search_min_final_score`, `observation_search_min_score`, `skill_max_bytes`, `skill_promote_min_positive_actors`, `skill_promote_min_weighted_success`, `skill_auto_approve_private`, `outcome_evidence_max_bytes`, `skill_candidate_max_bytes`. Valores por defecto y validación en `packages/core/src/config.ts`; cambio de fórmula/umbral documentado en ADR y tests de fórmulas. Frescura por campo: `freshness_campo = 2^(-dias/semivida)`, `state` (`fresh >=0.75`, `aging`, `expired` bajo umbral), `expired_fields`; consenso: `consensus = 1 + w · ln(1 + actores_positivos + 0.5·sesiones_extra)` y `strength = posterior · diversity · consensus · recency`.

## Campos clave por tool

- `memory_assist`: `{kind?: start|stuck|workflow, intent?, project?, cwd?, scopes?, files?, max_bytes?, compact?, force_no_match?}`.
- `memory_search`: `{query, project?, all_projects?, scopes?, type?, statuses?, mode?: default|any|all, pinned?, limit?, cwd?, force_no_match?}`. `pinned: true|false` filtra observaciones fijadas/no fijadas.
- `memory_get`: `{id, history?, history_limit?, history_cursor?, include_deleted?}`.
- `memory_context`: `{project?, all_projects?, scopes?, type?, budget_bytes?, compact?, older_history?, limit?, cwd?}`.
- `memory_save`: `{title, content, type?, scope?, origin?, topic_key?, tags?, project?, language?, cwd?, client_request_id?}`.
- `memory_update`: `{id, title?, content?, type?, scope?, topic_key?, clear_topic_key?, tags?, reason?, expected_revision?, client_request_id?}`.
- `memory_review`: `{project?, all_projects?, scopes?, limit?, confirm?, approve?, archive?, cwd?}`.
- `memory_delete`: `{id, hard?}` (admin).
- `memory_session_start`: `{host?, agent?, directory?, project?, cwd?, resume?, parent_session_id?, lease_minutes?, client_request_id?}`.
- `memory_session_end`: `{session_id, client_request_id?}`.
- `memory_session_summary`: `{session_id, title?, summary?, goal?, instructions?, discoveries?, accomplished?, next_steps?, relevant_files?, client_request_id?}` (requiere `summary` o alguna sección).
- `memory_session_finalize`: igual que `memory_session_summary` (el resumen es opcional), más `goal_outcome?: met|unmet` y `goal_skill_ids?: string[]`. Devuelve además `goal_report` en finalizaciones nuevas con `goal_outcome="unmet"`. El hook `user-prompt` no usa tools: hace priming local (`skill_prime`, sin persistir el prompt).
- `memory_current_project`: `{project?, cwd?}`. Devuelve `project`, `project_id`, `source`, `existed`; nunca rutas absolutas.
- `memory_list_projects`: `{include_archived?: boolean}` (por defecto `false`: oculta proyectos archivados). Devuelve `count`, `include_archived` y `projects[]` con `id`, `canonical_name`, `observation_count`, `created_at`, `archived_at`.
- `memory_pin` / `memory_unpin`: `{id: obs_<ULID>, cwd?}`. Pin nativo sincronizado e idempotente: si el estado ya coincide es no-op (sin bump de revisión ni evento); si cambia, incrementa `revision`, actualiza `updated_at`, asigna/limpia `pinned_at`/`pinned_by` (actor autenticado en servidor; `null` en local), registra ledger `pin` y devuelve `{observation}` con `pinned`, `pinned_at`, `pinned_by`. Errores `invalid_argument` (ID no completo), `not_found` (borrada/inexistente), `forbidden` (scope de proyecto).
- `memory_project_archive` (agent/admin): `{project, archived?: boolean}` (`archived` por defecto `true`; `false` desarchiva). Reversible vía `archived_at`; devuelve `{project, archived, changed}`; auditoría/ledger `project_archive`/`project.archive|unarchive`.
- `memory_project_rename` (agent/admin): `{project, name}`. Normaliza/valida el nombre; conflicto con nombre canónico o alias de otro proyecto → `invalid_argument`; conserva alias (elimina alias propio redundante con el nuevo nombre); devuelve `{project, previous_name, renamed}`; auditoría/ledger `project_rename`.
- `memory_project_delete` (solo admin): `{project, confirm, force?}`. `confirm` debe ser exactamente el `canonical_name` (si no, `invalid_argument`). Proyecto vacío (0 observaciones vivas o soft-deleted, 0 skills, 0 project_contexts, 0 decision_rules, 0 sesiones activas): borra con `confirm`. Proyecto no vacío sin `force: true` → `project_not_empty` con `details.counts` y sugerencia de archivar/exportar. Con `force: true` y sin sesiones activas: purga transaccional (observaciones, skills, contextos, reglas, prompts, candidatos) con tombstones de sync, auditoría `project.delete` y ledger `project_delete`; devuelve `mode: "empty"|"purged"` y `deleted_counts`. Roles `owner`/`approver` (el servidor bloquea `member`/`reader`/`metrics`).
- `memory_stats`: `{days?, project?, all_projects?}`. Mantiene la estadística operativa y añade `value_receipt` (tokens inyectados, baseline de volcado, ahorro estimado, hit rates, `no_match`, skills/actores, break-even y fórmulas); `memory_doctor`: `{}` (incluye check `mcp` con perfil/versión).
- `memory_save_prompt`: `{content, project?, cwd?, source_inbox_id?, opt_in?}`.
- `memory_export`: `{project?, scope?, include_prompts?, include_drafts?, include_archived?, include_private?, cwd?, encrypt?, passphrase?}` (`memory_export` es admin; export JSON v2 con checksum; cifrado vía CLI).
- `memory_import`: `{payload}` (admin; export `memorium.export` v2 o legacy v1).
- `memory_ledger`: `{limit?, event_type?, entity_type?, entity_id?, skill_id?, query_hash?, session_id?, actor_id?}`. Admin ve todo el workspace; en `agent` solo el rastro propio, filtra `session_id`/`actor_id` (otro actor → `forbidden`), excluye tipos administrativos/seguridad y entidades `private`, y redacta metadatos.

## Herramientas de gobernanza (solo `admin`)

- `approval_list`: `{status?: pending|approved|rejected|cancelled, entity_type?: observation|skill|project_context|decision_rule, entity_id?, limit?: 1..500}`. Requiere rol `owner|approver` en servidor. Devuelve solicitudes con `payload` (scope/target_scope/project_id).
- `approval_decide`: `{id, decision: approve|reject, reason?}`. Rechazo exige razón. Aprobar observación re-checkea privacidad (secretos bloquean; PII requiere revisión `redacted|kept`) y scope; aprobar skill re-ejecuta **todos** los gates (`skill_test`, privacidad, conflictos, evidencia ≥3 actores/≥0.70 para team/global) y devuelve `gate_failed`/`privacy_blocked` si fallan sin consumir la solicitud. Toda decisión/bloqueo queda en `audit_log`.
- `privacy_review`: `{action: list|scan|decide, status?, entity_type?, entity_id?, review_id?, decision?: redact|keep|suppress, reason?, limit?}`. `scan` crea/actualiza revisión pendiente con flags (kinds de secreto/PII) y `redacted_preview` ítem por ítem (secretos+PII+`<private>` siempre redactados). `keep` exige `reason` y está prohibido si hay secretos/`<private>`; `redact` limpia bloques de observación/skill; `suppress` oculta la entidad y cancela aprobaciones pendientes. Auditado (`privacy.decide`).
- `memory_forget_subject`: `{subject, dry_run?}`. Purga hard-delete de observaciones/skills/prompts relacionados y evidencia de outcomes; audit solo guarda `subject_hash` y conteos (nunca el sujeto).
- `memory_health`: `{}`. Salud real: DB, migraciones/checksum, esquema, integridad, FKs, FTS5, cadena de audit, sonda persistente de escritura en ledger (`event_type=health`, `trigger=health_probe`) y backup reciente verificado (`backup_max_age_hours=168`). `healthy=false` si falla cualquier check crítico; `status=degraded` si solo falta backup reciente; `/health` responde 503 si crítico falla.
- `audit_log`: `{limit?, after_seq?, verify?}`. Lista entradas del workspace (payload parseado, sin contenido sensible) y verifica la cadena global `seq`/`payload_hash`/`prev_hash`/`hash`, devolviendo `verification {ok, broken_at_seq, reason}`.
- `team_metrics`: `{days?: 1..90}`. Rol `metrics|owner`; días UTC con `<3` actores activos se suprimen sin cifras; si hay días suprimidos se anulan todos los totales y `weak_topics`; `never_content: true`, `measured: true`, `basis` visible.
- `workspace_create`: `{slug, name, kind?: personal|team|org, owner_key?, owner_name?, bootstrap?: true}`. Crea owner/membership y devuelve `bootstrap_token` (`mboot_...`) una vez; auditado.
- `workspace_list`: `{}`. En servidor solo el workspace autenticado; en local admin, todos.
- `workspace_update_settings`: `{overrides: {...}}`. Owner/local; settings versionados (política de transporte, global, autonomía, umbrales, fórmulas); audita claves cambiadas.
- `workspace_bootstrap_token`: `{actor_key?, expires_minutes?}`. Emite token bootstrap de un solo uso para owner/approver; se muestra una vez.
- `token_create`: `{actor_key, actor_name?, role, label?, expires_in_days?, expires_at?, scopes?: {profile?, projects?, scopes?, tools?}}`. Devuelve `token` `mrm_<prefix>_<secret>` una vez; `token_meta` sin hash/secreto; crea actor/membership si faltan; audita (`token.create`).
- `token_list`: `{}`. Metadatos: id, prefix, actor, scopes, expires_at, revoked_at, last_used_at; nunca `secret_hash` ni secreto.
- `token_revoke`: `{token_id?|prefix?}`. Revoca; a partir de ahí `401 token_revoked`; auditado.
- `membership_add`: `{actor_key, actor_name?, role, actor_kind?}`; `membership_list`: `{}`; `membership_remove`: `{actor_id?|actor_key?}` (no permite quitar el último owner). Auditados.

Campos de entrada en snake_case; `scopes` de token y `overrides` de settings son objetos JSON validados con Zod en el núcleo. La lista definitiva de esquemas está en [mcp-v0.json](mcp-v0.json) / [mcp-v1.json](mcp-v1.json).

## Bandeja de trabajo y automatización (perfil `agent` + `admin`)

Guía operativa completa: [automation.md](../automation.md). Las siete tools de automatización mantienen `core` en 8; el perfil `agent` actual tiene 48 tools (incluye `skill_tree`, `skill_refresh`, `skill_export_md`, `skill_import_md`, `memory_pin`/`memory_unpin` y `memory_project_archive`/`memory_project_rename`) y `admin` 74 (añade `memory_project_delete` y el resto de administración).

- `work_inbox`: `{queues?, project?, limit?}`. Bandeja derivada en vivo de aprobaciones, promociones de skill, revisiones de privacidad, relaciones pendientes, conflictos de sync, revisiones vencidas, borradores huérfanos, candidatos y skills `needs_refresh`. Devuelve política, conteos, ítems con `mode`, `actions`, `claimable`, lease, intentos, `exhausted`/`needs_human` y `restricted_queues`. Filtra por rol, scopes y proyectos del token; en vista de agente excluye categorías `human`/`off`.
- `work_inspect`: `{queue, id}`. Contexto/evidencia redactados y truncados (`trust: "untrusted_data"`), política de la categoría y acciones permitidas. En `privacy_reviews` sólo hay previsualización redactada y flags; nunca PII/secretos crudos.
- `work_claim`: `{queue, id, lease_seconds?}`. Lease exclusivo de 15–3600 s (renueva el propio), token opaco devuelto una vez (en base sólo hash SHA-256), `lease_conflict` si otro actor lo tiene; devuelve contexto inspeccionado. `reader`/`metrics` y categorías `human` quedan bloqueados.
- `work_release`: `{queue, id, lease_token, outcome?: released|needs_human|failed, note?}`. Sólo el holder con token válido y lease vigente; `needs_human` impide nuevos claims de agentes.
- `work_resolve`: `{queue, id, action: approve|reject|redact|keep|suppress|judge|keep_local|take_remote|dismissed|confirm|archive|drafted|report_outcome|deprecate, lease_token, reason, evidence?, confidence?, relation?, outcome?, source?, client_request_id?}`. Ejecuta la acción real con RBAC/compuertas, exige `confidence` en acciones de juicio y `gate_failed` si queda bajo `categories[queue].min_confidence`; `client_request_id` es idempotente; audita `automation.decision` y completa el lease.
- `work_status`: `{queue?, id?, limit?}`. Sin `id`: política, conteos visibles, leases activos, últimas pasadas y decisiones recientes (detalle sólo owner/approver sin restricciones). Con `queue+id`: ítem abierto o estado cerrado, leases e historial de decisiones/resultado.
- `work_automation_run`: `{dry_run?, queues?, max_items?}` (mutante; owner/approver/admin local). Ejecuta una pasada determinista permitida por la política; `dry_run` previsualiza sin escribir; `max_items` acota; dedupe por firma de estado + regla; nunca solapa con leases activos.

Límites de seguridad: `mode:'human'` no se puede reclamar desde MCP; el `human_override` sólo aplica a sesiones humanas owner/approver (REST/UI). Las acciones destructivas/irreversibles (hard delete, forget, tokens, memberships, workspace admin, prompts, keep/suppress de privacidad, `approve_skill:sync_conflict`, `take_remote` determinista) nunca se automatizan; las reglas deterministas respetan `allowed_scopes`, `sharedTransport`, `global_sharing_enabled` y todos los gates de aprobación/privacidad/skill existentes.

## Contexto, decisiones, híbrido y Obsidian

**Perfil `agent` (+5):**
- `project_context_get`: `{project?, cwd?, scope?, history?, history_limit?}`. Devuelve `context` (`{id, name, version, goals, conventions, constraints, references, scope, status, ...}`) e `history` opcional; solo contextos aprobados se cargan en `memory_assist` dentro del presupuesto.
- `project_context_save`: `{project?, cwd?, name?, scope?, goals?, conventions?, constraints?, references?, reason?, expected_version?, client_request_id?}`. Bundle versionado; presupuesto `project_context_max_bytes` (4 KiB por defecto); redacta secretos; en transporte compartido nace `draft` + solicitud `project_context` hasta aprobación; devuelve `approval_required`, `approval_id`, `redaction`.
- `decision_evaluate`: `{situation, tags?, project?, cwd?, session_id?}`. Evalúa solo reglas `approved` del proyecto + workspace-wide; primera por prioridad gana; empate → `ask` (`reason: priority_tie`); `apply` sugiere pasos/skill, `ask` devuelve `question`, `refresh` devuelve `must_review: true`. Deja `decision_journal` + ledger `decision_evaluate` sin texto de la situación (`situation_hash`).
- `memory_decision_for`: `{situation, project?, all_projects?, cwd?, budget_bytes?: 256..16384, include_superseded?, limit?: 1..20}`. Router sobre observaciones `type=decision` aprobadas y no privadas usando FTS/ranking determinista; devuelve decisiones vigentes citando `id/title/revision/updated_at`, aplicabilidad (`applicability`/`applies_when`) y alternativas/descartadas si están guardadas en el contenido, más `supersedes`/`superseded_by`; las reemplazadas no salen como vigentes y solo se incluyen marcadas con `include_superseded=true`. Presupuesto por defecto 4 KiB, truncado UTF-8 limpio (`bytes`, `truncated`).
- `memory_judge`: `{judgment_id? | relation_id? | source_id+target_id, relation, confidence, reason?, evidence?, client_request_id?}`. `relation ∈ related|compatible|scoped|conflicts_with|supersedes|not_conflict`. Confianza < 0.7 → `must_confirm: true` + `guidance`; `not_conflict` → `suppressed_future_candidates: true`. Actualiza la relación a `judged`.
- `memory_compare`: `{source_id, target_id, relation, confidence, reason?, evidence?, client_request_id?}`. Igual que `memory_judge` pero explícito entre dos observaciones; crea la relación si no existe.

**Perfil `admin` (+5):**
- `memory_consolidate`: `{source_id, target_id, title?, content?, tags?, reason?, confirm?, fingerprint?, client_request_id?}`. `confirm=false` previsualiza sin escribir observaciones (`wrote: false`, `fingerprint`); `confirm=true` exige repetir argumentos + `fingerprint`; fingerprint/owner/revisión caducados → nueva previsualización, `stale: true`, `wrote: false`. Al confirmar archiva el origen, versiona el destino, fusiona tags y crea relación juzgada `supersedes` (destino→origen). Escritura incierta → `failed_uncertain`, sin reintento automático. Auditado.
- `obsidian_export`: `{vault_path, project?, cwd?, graph_config?: preserve|force|skip, on_human_edit?: preserve|force, include_archived?}`. Idempotente en `{vault}/memorium/`; nunca toca fuera del namespace ni `.obsidian/`; excluye private/prompts/secretos; limpia renombrados/borrados con estado; `preserve` respeta ediciones humanas.
- `obsidian_index`: `{vault_path, include_globs?, exclude_globs?, max_file_bytes?, max_files?, include_private?}`. Solo lectura; devuelve `entries`, `citations` (`vault://ruta.md#ancla`), `excluded`, `skipped`, estado incremental.
- `embeddings_status`: `{project?, cwd?, all_projects?}`. Estado del proveedor local opt-in (`enabled`, `provider`, `model`, `reason`, `stored_vectors`, `eligible_observations`, `missing_vectors`, `stale_vectors`, `storage: "in_process_cosine"`, `min_cosine`). Desactivado por defecto (`disabled_by_default`).
- `embeddings_reindex`: `{project?, cwd?, all_projects?, force?}`. Indexa observaciones aprobadas no privadas (nunca `private`/prompts/secretos), caché por hash+modelo, limpia huérfanos; fallo del proveedor → `failed: true`, `error_code`, sin lanzar error y manteniendo léxico.

**Otros cambios:**
- `memory_search` devuelve además `embedding_mode` (`lexical|hybrid`), `hybrid_used`, `warnings` (p. ej. `embeddings_unavailable`) y `results[].annotations` (`supersedes`, `superseded_by`, `conflicts`, `conflict`, `related`). `memory_assist` devuelve `project_context` y `embedding_mode`; `memory_get` incluye `relations`; `memory_save` devuelve `candidate_detection_status` (`complete|incomplete`) y `candidates[]` con `judgment_id`, `relation_id`, `observation_id`, `score`, `detection_source`.
- `memory_assist` con `intent` usa búsqueda híbrida si hay proveedor activo; `memory_save` usa `saveAsync` (detección vectorial de candidatos si embeddings está activo). Si el proveedor falla, la operación no falla: fallback léxico / `incomplete` con warning.
- `MUTATING_TOOLS` del MCP HTTP añade `project_context_save`, `decision_evaluate`, `memory_judge`, `memory_compare`, `memory_consolidate`, `obsidian_export`, `obsidian_index`, `embeddings_reindex` para bloquear `reader`.
- REST: `/api/v1/contexts` (GET/POST/DELETE, `/contexts/current`), `/api/v1/decision-rules` (GET/POST/PATCH, `/decide`), `/api/v1/decisions/evaluate|for|journal`, `/api/v1/value-receipt`, `/api/v1/conflicts`, `/api/v1/relations/judge|compare`, `/api/v1/consolidate`, `/api/v1/embeddings/status|reindex`, `/api/v1/obsidian/export|index|search|writeback|status`, `GET/POST /api/v1/reviews`. La UI estática cubre todo el circuito.

## Compatibilidad y cambios

- Snapshot `mcp-v0.json` es la referencia histórica de contrato. `mcp-v1.json` mantiene todas las tools, esquemas, descripciones y perfiles de `mcp-v0` (`core` 8, `agent` 48, `admin` 74 tras el cambio del 2026-12-31; `memory_version` sigue 1.2.0). Cambios incompatibles (renombrar tool/campo, cambiar tipo o semántica) requieren nueva versión de contrato (`mcp-v2`) y actualización del snapshot y tests.
- Intercambio portable `SKILL.md`: ver [docs/skills.md](../skills.md) para mapeo YAML/Markdown, round-trip, redacción, duplicados y compuerta de borrador.
- El protocolo de agente está en [agent-protocol.md](agent-protocol.md); los hosts y hooks en [hosts.md](hosts.md).
