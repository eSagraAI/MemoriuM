# Skills: árbol, frescura selectiva, consenso y `SKILL.md` portable

- **Fecha:** 2026-12-28
- **Alcance:** mejoras de inteligencia de skills de la release 1.1.0 (sin migración de esquema; esquema v7).
- **Referencias:** [PLAN](PLAN.md) · [dashboard](dashboard.md) · [protocolo MCP](protocol/mcp-contract.md) · [OpenAPI](protocol/openapi-v1.json) · [ejemplo portable](../examples/skills/SKILL.md).

## 1. Árbol de skills (`skill_tree`)

`skill_tree` es una vista **de solo lectura** por proyecto y ámbito (`private`, `project`, `team`, `global` según los scopes existentes). Agrupa `groups[].scopes[].skills[]` y para cada skill devuelve:

- `strength`, `band` (`strong >= 1.2`, `medium >= 0.7`, `weak < 0.7`) y `freshness` con estado/motivo por campo (`blocks[].state`, `blocks[].reason`) y `expired_fields`.
- `usage`: `outcome_count`, `positive_count`, `negative_count`, `positive_actors`, `positive_sessions`, `positive_actor_days`, `posterior`, `weighted_success`, `diversity`, `consensus`, `recency`, `strength`, `last_outcome_at`.
- `review_candidate`: `eligible` y `reasons[]` con criterios explícitos y visibles también en `criteria.retirement`:
  - `deprecated_or_archived`: estado `deprecated` o `archived`.
  - `old_draft`: borrador con `30` días o más.
  - `unused`: skill aprobada sin outcomes y con `90` días o más.
  - `persistent_needs_refresh`: `needs_refresh` con `min_fresh < 0.25` (dos semividas o más del campo más viejo).
  - `low_strength`: `strength < 0.7` con `3` outcomes o más.
- `recommended_action`: `approve_draft`, `refresh_field` (con `field`), `report_outcome`, `review_retirement` o `none`, con `reason`.

**Nunca archiva, degrada ni borra automáticamente.** Los candidatos a retirada solo se señalan para revisión humana.

Superficie:

- MCP `skill_tree` (perfiles `agent` y `admin`; `core` sigue en 8 tools): `{ project?, cwd?, all_projects?, scopes?, statuses? }`.
- CLI: `memorium skill tree [--project X | --all-projects] [--scope <ámbito>] [--status <estado>] [--json]`.
- REST: `GET /api/v1/skills/tree?project=&all_projects=&scopes=&statuses=`.
- Dashboard: pestaña **Árbol** dentro de *Skills y reglas* (`#/skill-tree`), solo lectura, con búsqueda, filtros de ámbito/estado/atención, estados accesibles, ES/EN, claro/oscuro y diseño adaptable.

Respeta RBAC/scopes: los borradores solo son visibles para su autor; en transporte compartido se excluyen `private` salvo `shared_transport_allow_private`, y `global` si `global_sharing_enabled=false`; los tokens con proyectos permitidos solo ven sus proyectos.

## 2. Decaimiento selectivo por campo y refresco guiado

La frescura usa `freshness_json` existente (sin migración) y semividas configurables por bloque en `skill_freshness_half_lives_days`:

| Campo/bloque | Contenido | Semivida por defecto | Motivo |
| --- | --- | ---: | --- |
| `details` | referencias, anti-patrones y detalles técnicos (comandos, rutas, versiones) | 30 días | caduca rápido |
| `steps` | pasos concretos del procedimiento | 60 días | caduca rápido |
| `checks` | comprobaciones verificables | 180 días | envejece despacio |
| `trigger` | cuándo debe dispararse | 180 días | envejece despacio |
| `why` | principio/por qué funciona | 365 días | envejece despacio |

Fórmula por campo: `freshness_campo = 2^(-dias / semivida)` acotado a `[0,1]`. Cada campo expone:

- `needs_refresh`: `freshness < skill_needs_refresh_threshold` (0.5 por defecto).
- `state`: `fresh` (`>= 0.75`), `aging` (`< 0.75` pero por encima del umbral) o `expired` (`< umbral`).
- `reason`: explicación determinista del estado (por ejemplo `expired: freshness 0.489 below threshold 0.50 ...`).
- La skill añade `expired_fields` con los campos caducados en orden canónico.

`needs_refresh` de la skill sigue siendo `min_fresh < umbral || stale_reported`; nunca se oculta ni se borra una skill por frescura.

Refresco guiado (`skill_refresh`; MCP `agent+admin`, CLI `memorium skill refresh`, REST `POST /api/v1/skills/:id/refresh`):

- Sin `blocks` ni contenido nuevo, refresca solo los `expired_fields`; si la skill está `stale` sin campos caducados, reverifica todos.
- Con `blocks` (subconjunto de `why|trigger|steps|checks|details`) reverifica solo esos campos; acepta contenido nuevo para `trigger`/`steps`/`checks`/`why`/`anti_patterns`/`references`.
- Crea **siempre una versión nueva** del skill, actualiza solo las marcas de tiempo de los bloques refrescados y preserva contenido y frescura del resto.
- Una skill aprobada vuelve a `draft` (compuerta humana intacta) y se registra `skill_refresh` en el ledger con `refreshed_blocks`.
- Nunca borra ni archiva; si no hay campos caducados y no se pasan `blocks`, devuelve `invalid_argument`.
- `skill_update` mantiene su comportamiento y ahora expone `refreshed_blocks`; los bloques tocados por contenido también se refrescan.

## 3. Consenso por agentes/sesiones distintos

El resumen de outcomes añade componentes aditivos sin romper los campos existentes:

- `positive_actors`: actores distintos con outcome positivo.
- `positive_sessions`: sesiones distintas con outcome positivo (`session_id`).
- `positive_actor_days`: días-actor distintos con outcome positivo (máximo uno por actor y día UTC).
- `consensus = 1 + skill_consensus_weight * ln(1 + unidades_independientes)` con `unidades = positive_actors + 0.5 * sesiones_extra_del_mismo_actor` (sesiones distintas por actor menos la primera).
- `strength = posterior * diversity * consensus * recency`, con `diversity = 1 + ln(1 + positive_actors)`.

`skill_consensus_weight` es configurable (`0` desactiva el componente; por defecto `0.5`, rango `0–2`). Repetir el mismo actor en el mismo día/sesión no añade independencia; varios agentes/sesiones independientes pesan más que repeticiones del mismo actor. El componente se expone en `skill_get`/`skill_search` (`outcome_summary`), en el diagnóstico `reason` y en el ledger `skill_load`/`assist`.

## 4. `SKILL.md` portable (Agent Skills / Claude Code)

Formato `skill-md-v1`: frontmatter YAML + cuerpo Markdown.

Mapeo:

| `SKILL.md` | Memorium |
| --- | --- |
| `name` (frontmatter, obligatorio) | `name` |
| `description` (frontmatter, obligatorio) | `summary` |
| `slug` (extensión Memorium opcional) | `slug` (si falta se deriva del nombre) |
| `tags` (extensión Memorium) | `tags` |
| `language` (extensión Memorium) | `language` |
| `## When to fire` | `trigger` |
| `## Steps` (lista numerada) | `steps[]` |
| `## Checks` (lista) | `checks[]` |
| `## Why it works` | `why` |
| `## Anti-patterns` (opcional) | `anti_patterns[]` |
| `## References` (opcional) | `references[]` |

El parser acepta también encabezados alternativos en inglés/español (`Trigger`, `When to use`, `Pasos`, `Comprobaciones`, `Por qué funciona`, `Qué evitar`, `Referencias`) e ignora claves YAML desconocidas (`license`, `allowed-tools`, `metadata`) para leer skills de otros hosts.

Superficie:

- MCP `skill_export_md` y `skill_import_md` (perfiles `agent` y `admin`).
- CLI `memorium skill export-md <id|slug> [--out SKILL.md] [--include-private] [--json]` y `memorium skill import-md <SKILL.md> [--project <n>] [--scope <ámbito>] [--on-conflict error|skip] [--json]`.
- REST `GET /api/v1/skills/:id/export-md?include_private=true` y `POST /api/v1/skills/import-md`.
- Ejemplo público: [`examples/skills/SKILL.md`](../examples/skills/SKILL.md).

Garantías:

- **Importar crea siempre un borrador** (`skill`/`status=draft`, `promotion_state=pending_approval`) y pasa por la misma compuerta humana que `skill_create`; nunca aprueba ni publica. Valida frontmatter y secciones y devuelve `invalid_argument` estructurado si faltan `name`, `description`, `trigger`, `steps`, `checks` o `why`.
- **Duplicados explícitos:** el mismo contenido es idempotente (mismo id); distinto contenido con el mismo slug devuelve `revision_conflict` con `{ slug, existing_id }`, o se omite devolviendo `outcome=skipped` con `on_conflict=skip` / `--on-conflict skip`.
- **Exportación permitida:** redacta secretos y bloques `<private>` antes de serializar (informe en `redaction`). Las skills `private` requieren `include_private=true`/`--include-private` explícito y ser autor o aprobador; en transporte compartido se rechazan si la política no permite private. Respeta scopes de token y `global` deshabilitado.
- Round-trip sin pérdida de `trigger`, `steps`, `checks`, `why`, `anti_patterns`, `tags`, `language` y `slug` (incluidos ítems multilínea).
