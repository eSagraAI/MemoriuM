# Migración desde Engram — guía, mapeo, sombra y rollback

- **Fecha:** 2026-12-27
- **Alcance:** importación reproducible de un export oficial de Engram a MemoriuM. Implementación: `packages/core/src/engram-migrate.ts`, CLI `memorium migrate`, REST `/api/v1/migrations/*`.

> **Nunca se abre ni se modifica la base SQLite interna de Engram.** El migrador consume únicamente el JSON oficial producido por `engram export`. El modo sombra es el flujo por defecto: revisa recuentos, discrepancias y muestras antes de aplicar el cutover.

## 1. Formato oficial consumido

Formato documentado a partir del código fuente público de Engram (`github.com/Gentleman-Programming/engram`, `internal/store/store.go`: `ExportData`, `Observation`, `Session`, `BackupRelation`, `Prompt`, `PromptTombstone`; `cmd/engram/main.go:cmdExport`).

`engram export [file] [--project <n> | --all]` produce (por defecto `engram-export.json`):

```json
{
  "version": "0.2.0",
  "exported_at": "2026-12-27T08:00:00.000Z",
  "sessions": [
    {
      "id": "session-id",
      "project": "my-project",
      "ownership_mode": "owned",
      "directory": "/repo",
      "started_at": "2026-12-20T09:00:00.000Z",
      "ended_at": "2026-12-20T10:00:00.000Z",
      "summary": "session summary text"
    }
  ],
  "observations": [
    {
      "id": 1,
      "sync_id": "01J...",
      "session_id": "session-id",
      "type": "decision",
      "title": "title",
      "content": "content",
      "project": "my-project",
      "scope": "project",
      "topic_key": "arch/topic",
      "revision_count": 2,
      "duplicate_count": 0,
      "last_seen_at": "2026-12-21T10:00:00.000Z",
      "review_after": "2027-06-21T10:00:00.000Z",
      "pinned": true,
      "created_at": "2026-12-20T09:10:00.000Z",
      "updated_at": "2026-12-21T09:10:00.000Z",
      "deleted_at": null
    }
  ],
  "prompts": [],
  "relations": [],
  "prompt_tombstones": []
}
```

Versiones aceptadas por el parser Zod estricto (`EngramExportSchema`):

- `0.2.0` (actual): incluye `pinned` en observaciones, `relations` (`BackupRelation`) y `prompt_tombstones`; en Go los slices nil pueden serializarse como `null` (`sessions`, `prompts`) u omitirse por `omitempty` (`relations`, `prompt_tombstones`). El migrador acepta `null`, `[]` u omisión en `sessions`, `prompts`, `relations` y `prompt_tombstones`, normalizándolos a lista vacía.
- `0.1.0` (legacy): mismas sesiones/observaciones/prompts; sin campos opcionales nuevos. Se acepta con valores por defecto.
- Cualquier otra versión → `unsupported_version`. JSON que no cumpla el esquema → `import_failed` con `issues` acotados (ruta + mensaje), sin volcar contenido.

Campos de sesión: `id`, `project`, `ownership_mode?`, `directory?`, `started_at`, `ended_at?`, `summary?`.
Observación: `id` (entero interno, no se usa como ID MemoriuM), `sync_id` (clave portable), `session_id?`, `type`, `title`, `content`, `tool_name?`, `project?`, `scope?` (`project|personal|global`; otros se normalizan), `org?`, `topic_key?`, `revision_count`, `duplicate_count`, `last_seen_at?`, `review_after?`, `superseded_by_sync_id?`, `pinned?`, `created_at`, `updated_at`, `deleted_at?`.
Prompt: `source_inbox_id?`, `id`, `sync_id`, `session_id?`, `content`, `project?`, `created_at`.
Relación (`BackupRelation`): `sync_id`, `source_id`, `target_id`, `relation`, `reason?`, `evidence?`, `confidence?`, `judgment_status`, `marked_by_actor?`, `marked_by_kind?`, `marked_by_model?`, `session_id?`, `superseded_at?`, `superseded_by_relation_sync_id?`, `created_at`, `updated_at`.
PromptTombstone: `sync_id`, `session_id?`, `project?`, `source_inbox_id?`, `deleted_at`.

> Si una futura versión del export cambia el esquema, el parser fallará de forma explícita con `unsupported_version`/`import_failed`; añade una versión nueva al adaptador y un fixture en lugar de relajar el parser.

## 2. Mapeo a MemoriuM

| Engram | MemoriuM | Notas |
|---|---|---|
| Proyecto (nombre) | `projects.canonical_name` | Normalizado (NFC, minúsculas, espacios → guiones). Reutiliza proyecto existente por nombre. |
| `sessions[]` | `sessions` (`ses_` determinista) | `agent:'engram'`, `host:null`, `directory`, `started_at`, `ended_at`, estado `ended` si tiene `ended_at` (si no `active`). Proyecto inferido de la sesión. |
| `session.summary` | Observación `type='session_summary'` | Título `Session summary: <session.id>`, `status=approved`, `origin=import`, enlazada en `sessions.summary_observation_id`. |
| `observations[].sync_id` | `observations.id` = `obs_<ULID determinista>` | Derivado de `"engram-observation:<workspace>:<sync_id>"`; reimportar el mismo export es idempotente (`skipped_existing`). |
| `project`, `scope` | `project_id`, `scope` | `project`→`project`; `global`→`global`; `team`→`team`; `personal`/`private`→`private` (**se salta por defecto**; solo `--include-private`, auditado); `org`→`team` con discrepancia; desconocido→`project`. |
| `type` | `type` | Tipos válidos MemoriuM directos; `bug|fix|hotfix|incident`→`bugfix`; `design|adr|refactor`→`architecture`; `fact|note|insight`→`discovery`; `guideline|standard`→`policy`; desconocido→`discovery` + discrepancia. |
| `topic_key` | `topic_key` | Normalizado a minúsculas y validado (`familia/tema`); inválido → `null` + discrepancia; si colisiona con una observación viva del mismo proyecto/ámbito → `null` + discrepancia `topic_key_collision`. |
| `revision_count` | `revision`, `revision_count` | `max(1, revision_count)`. Engram **no exporta historial de versiones**: si `revision_count>1` se sintetiza una versión previa (`revision_count-1`) con el contenido actual, `change_reason="synthesized from Engram revision_count (history not present in export)"` y discrepancia `synthesized_version`. |
| `review_after` | `review_after` | Copiado; la frescura de MemoriuM se calcula sobre él. |
| `last_seen_at`, `updated_at`, `created_at` | `last_seen_at`, `updated_at`/`created_at`, `last_confirmed_at` | `last_confirmed_at = updated_at`. |
| `pinned` | `pinned_local` (1/0) | Pin local. |
| `deleted_at` | — | Observaciones borradas se saltan (`skipped_deleted`) y generan discrepancia. |
| Autor | Actor `engram-import` (`display_name="Engram Import"`) | `origin='import'` en observaciones; `status='approved'` (las observaciones activas de Engram se consideran memoria consolidada). |
| `prompts[]` | `prompts` (`prm_` determinista) | **Excluidos por defecto** (`skipped_prompts`); solo `--include-prompts` (audita `migration.include_prompts`). Contenido redactado/truncado a `max_prompt_bytes`. |
| `relations[]` | `relations` (`rel_` determinista) | `related|compatible|scoped|conflicts_with|supersedes|not_conflict`; sinónimos (`superseded_by`, `conflict`, `duplicate`) mapeados con discrepancia. `judgment_status=pending|orphaned`→`pending`, otros→`judged`; `judgment_id` determinista, `detection_source="engram_import"`. Si un extremo no se importó (borrado/privado/omitido) → relación saltada (`skipped_dangling_relations`) + discrepancia. |
| `prompt_tombstones[]` | — | No se importan (se informa `skipped_prompt_tombstones`). |

Discrepancias y avisos se reportan por `kind`/`ref`/`detail` (sin contenido completo). `source_counts` y `counts` reconciliación: sesiones, resumen, observaciones, versiones sintetizadas, relaciones, prompts, `skipped_*`.

## 3. Modos: sombra (por defecto), cutover y rollback

### Sombra (obligatoria por defecto)

```bash
memorium migrate engram ./engram-export.json [--shadow-dir <dir>] [--json]
# equivale a --shadow
```

- Crea una base SQLite temporal nueva (o usa `--shadow-dir` si quieres conservarla), workspace `engram-shadow`, y ejecuta la importación ahí.
- **No modifica** la base real ni el JSON de origen: informe con `mode:"shadow"`, `shadow:true`, `target_modified:false`, `source_modified:false`, `rollback.available:false`.
- La base temporal se borra al terminar salvo `--shadow-dir`. Sirve para revisar recuentos, discrepancias, conflictos, márgenes de `topic_key` y muestras antes del cutover.
- Puedes comparar recall abriendo la base de sombra con `--data-dir <shadow-dir>` en comandos `search`/`get` (la base está en `<shadow-dir>/memorium.db`).

### Cutover (aplicación explícita)

```bash
memorium migrate engram ./engram-export.json --apply --confirm --data-dir <dir> [--workspace <slug>] [--json]
```

- Sin `--confirm` → error `invalid_argument` (confirmación explícita obligatoria). `--shadow` y `--apply` juntos se rechazan.
- Escribe en la base destino de forma transaccional; crea `import_batches` (`kind:"engram"`, `legacy_source:"engram"`, `source_version`, `checksum`, `status:"completed"`) y un `import_batch_items` por entidad insertada (proyectos, sesiones, observaciones, relaciones, prompts, actor).
- Audita `migration.engram` (y `migration.include_prompts`/`migration.include_private` si aplican); nunca escribe en Engram.

### Rollback

```bash
memorium migrate rollback <batch-id> --data-dir <dir> --json
memorium migrate batches --data-dir <dir> --json
```

- Elimina, en orden de dependencias (relaciones → prompts → observaciones → sesiones → proyectos → actor), **solo** las entidades registradas como insertadas por ese batch; respeta filas preexistentes (proyectos/actores con el mismo nombre/clave no se registran como insertados).
- Marca el batch `rolled_back` y audita `migration.rollback` (payload con recuentos, sin contenido). Un batch ya revertido/sombra no se puede revertir otra vez (`sync_conflict`/`invalid_argument`).
- El export JSON de Engram y la instalación Engram permanecen intactos; el rollback es local a MemoriuM. Repetir el cutover tras rollback vuelve a crear un batch nuevo.

### Opt-ins auditados

- `--include-prompts`: prompts con redacción/truncado normal; queda `migration.include_prompts` en audit.
- `--include-private`: importa observaciones `scope private` (locales; nunca salen luego por export/sync); queda `migration.include_private` en audit.
- Ambos son **off por defecto** y no cambian la política de transporte compartido.

## 4. Verificación con export de prueba

Las pruebas automatizadas usan un fixture sintético que replica el JSON oficial v0.2.0 (y un caso legacy v0.1.0):

- 1 sesión con resumen, 2 observaciones exportables (`architecture` con `revision_count=2` y `pinned=true`, `bugfix`), 1 `private` (`personal`), 1 borrada, 1 prompt, 1 relación `judged`.
- Se verifica: sombra sin tocar destino; recuentos (`sessions=1`, `session_summaries=1`, `observations=2`, `relations=1`, `skipped_private=1`, `skipped_deleted=1`, `skipped_prompts=1`, `observation_versions_synthesized=1`); discrepancias (`synthesized_version`); ninguna muestra privada/prompt en base ni en informe; cutover confirmado; rollback deja la base limpia, conserva el fixture byte a byte y registra audit; `--include-prompts`/`--include-private` auditados; versión desconocida y esquema inválido rechazados; legacy `0.1.0` aceptado.
- La CLI se prueba de extremo a extremo (`--shadow`, `--apply` sin/`--confirm`, `batches`, `rollback`) con fixture temporal.

## 5. Límites conocidos

- El export de Engram no incluye el historial completo de versiones; MemoriuM sintetiza **una** versión previa cuando `revision_count>1` y lo marca como discrepancia. No se inventan textos históricos.
- `pinned` solo está presente en el export v0.2.0; en v0.1.0 se asume `false`.
- Relaciones huérfanas/colgantes no se reconstruyen; se informan como discrepancia.
- Los `org` de Engram no tienen equivalente nativo en el esquema v6: se mapean a `team` (discrepancia) y no se guardan como campo aparte.
- `topic_key` fuera de la gramática de MemoriuM se descarta con discrepancia (el contenido se conserva).
- No se migran prompts por defecto ni `private`/`personal` sin opt-in; la UI de Engram y su dashboard no se tocan.
