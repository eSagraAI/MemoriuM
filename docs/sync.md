# Sync (Git y servidor) — operación, conflictos y troubleshooting

- **Fecha:** 2026-12-27
- **Alcance:** Sync Git offline por chunks y replicación por servidor con cola offline. Contrato de referencia: [protocol/mcp-contract.md](protocol/mcp-contract.md) · [administration.md](administration.md) · [security-hardening.md](security-hardening.md).

## 1. Modelo común

Git y servidor usan el mismo motor (`applySyncMutation` en `packages/core/src/sync.ts`):

- **Identidad:** cada nodo tiene un `node_id` persistente (`node_<ULID>`) en `node_identity`.
- **Mutaciones:** `{id, entity, entity_id, op, payload, base_revision, client_ts}` con `entity ∈ observation|skill|project_context|decision_rule|relation|prompt`, `op ∈ upsert|delete|hard_delete|restore`.
- **Idempotencia:** `sync_mutations` tiene `UNIQUE(workspace_id, mutation_id)`; reaplicar la misma mutación devuelve `duplicate` (mismo `entity_id`/`server_seq`) sin duplicar.
- **Secuencia:** `server_seq` monótono por workspace (servidor y estado local).
- **Conflictos:** nunca hay sobrescritura silenciosa de texto. `sync_conflicts` registra `base_revision_stale`, `content_collision`, `identity_collision`, `delete_update_conflict`, `hard_delete_terminal`, `skill_approved_conflict`, `privacy_blocked`, `invalid_payload`.
- **Privacidad:** por defecto **nunca** cruzan `private`, borradores, archivados, prompts ni secretos/`<private>`. Los opt-in de workspace (`shared_transport_allow_private`, `shared_transport_allow_prompts`, `shared_transport_allow_drafts`) son explícitos y auditados (`sync.*` en `audit_log`). `--include-prompts` en Git o `include_prompts=true` en pull requieren la política activa.
- **Seguridad de lote:** push por lotes es atómico (transacción); un rol `member` no publica `approved` (se demota a `draft`; autoría del actor autenticado) y `take_remote` de conflictos exige `owner/approver`; `hard_delete` terminal y `delete_update_conflict` por timestamp se aplican también a contextos, reglas y prompts; los campos de contexto (`goals/conventions/constraints`) se escanean en busca de secretos; manifest ≤ 1 MiB/10 000 entradas y chunk comprimido ≤ 4 MiB se validan con `stat` antes de leer; tombstones de prompts no salen sin opt-in; `/api/v1/sync/status?dir=` queda confinado a `MEMORIUM_DATA_DIR`/`MEMORIUM_SYNC_DIR`.

## 2. Sync Git por chunks

### Estructura

```text
.memorium-sync/
  manifest.json                 # append-only (solo añade entradas), JSON validado
  chunks/
    <sha256-gzip>.jsonl.gz      # inmutable; ID = SHA-256 de los bytes gzip
```

`manifest.json`:

```json
{
  "format": "memorium.sync.manifest",
  "schema_version": 1,
  "entries": [
    {
      "chunk_id": "<64 hex>",
      "hash": "sha256:<64 hex>",
      "size_bytes": 1234,
      "created_at": "2026-12-27T10:00:00.000Z",
      "seq": 1,
      "origin_node": "node_...",
      "schema_version": 1,
      "mutations": 3
    }
  ]
}
```

Cada `.jsonl.gz` descomprimido contiene una cabecera `{"type":"chunk","schema_version":1,"origin_node":"node_..."}` y una línea JSON por mutación (`seq` local 1..n). Límites: comprimido ≤ 4 MiB, descomprimido ≤ 8 MiB (`gunzip` con `maxOutputLength`), ≤ 500 mutaciones o ~2 MiB de líneas por chunk.

### Comandos

```bash
# En el proyecto (cwd por defecto; --dir permite otro directorio)
memorium sync init                      # crea .memorium-sync/manifest.json y node_id
memorium sync export                    # escribe chunk(s) y añade entradas al manifest
memorium sync status [--verify]         # chunks pendientes/aplicados/rechazados, conflictos, cola, batches
memorium sync import [--dir <dir>]      # alias: memorium sync pull
memorium sync conflicts [--status open] # lista conflictos
memorium sync resolve <id> --keep-local|--take-remote|--dismiss
```

Flujo recomendado entre máquinas:

1. Nodo A: `memorium sync export` en el cwd del proyecto (`cd proyecto`; el manifest vive en `.memorium-sync/` del repo de trabajo, no en `--data-dir`).
2. En el repositorio Git de sincronización: commit y push de `.memorium-sync/` (repositorio **privado**; ver §6).
3. Nodo B: `git pull` del repo de sincronización y `memorium sync import --dir <ruta>/.memorium-sync`.
4. Nodo B exporta si tiene cambios; A importa. Los chunks propios (`origin_node` igual al nodo local) se marcan aplicados y no se reaplican.

Qué se exporta por defecto: observaciones y skills `approved` de ámbitos `project|team` (y `global` solo si `global_sharing_enabled`), contextos aprobados no privados y reglas aprobadas, más tombstones no privados. **Fuera:** `private`, `draft`, `archived`, prompts (salvo `--include-prompts` con política) y secretos detectados. `--include-private` solo funciona con `shared_transport_allow_private=true` y queda auditado.

### Validación al importar

Antes de aplicar un chunk se verifica: existencia, tamaño comprimido, `sha256` igual a `hash` y `chunk_id`, `gunzip` con límite, cabecera `schema_version`/`origin_node`, número de líneas igual a `mutations` y esquema de cada mutación. Un fallo marca el chunk como `rejected` en `sync_chunk_targets`, lanza `integrity_failed` y **no aplica** contenido. Los chunks existentes nunca se reescriben: si el archivo en disco no coincide con su ID, `export` aborta con `integrity_failed`.

## 3. Replicación por servidor

Endpoints (autenticación Bearer o cookie+CSRF; roles en servidor; `workspace_id` sale del token):

| Método | Ruta | Rol mínimo | Descripción |
|---|---|---|---|
| `POST` | `/api/v1/sync/push` | `member` | Lote `{mutations:[...]}` (máx 500). Acepta también `client_request_id` como id de mutación y observación plana legacy. Respuesta: `workspace_id`, `accepted[]` (`status: applied|duplicate|conflict`, `server_seq`, `revision`, `conflict_id`), `count`, `conflicts`, `applied`, `duplicates`. |
| `GET` | `/api/v1/sync/pull?since=<seq>&limit=<1..500>` | `reader` | Items ordenados por `server_seq`, `next_cursor`, `has_more`, tombstones incluidos, `policy`. Filtra por scopes/proyectos del token y excluye `private`/prompts/borradores por política. |
| `GET` | `/api/v1/sync/status` | `reader` | Estado de sync del workspace (node_id, chunks, conflictos, cola, batches). |
| `GET` | `/api/v1/sync/conflicts` | `reader` | Lista conflictos (`?status=open|resolved_keep_local|resolved_take_remote|dismissed`). |
| `POST` | `/api/v1/sync/conflicts/:id/resolve` | `member` | `{resolution: "keep_local"|"take_remote"|"dismissed"}`; auditado. |
| `GET` | `/api/v1/sync/queue` | `reader` | Cola offline del workspace (`?status=`, `?target_key=`). |
| `GET` | `/api/v1/migrations/batches` | `approver` | Batches de importación/migración. |
| `POST` | `/api/v1/migrations/rollback` | `owner` | `{batch_id}`; rollback de batches Engram. |
| `GET` | `/api/v1/repair/preview` | `approver` | Previsualización de reparaciones seguras. |
| `POST` | `/api/v1/repair` | `owner` | `{confirm: true}` aplica y audita. |

Rechazos por privacidad en `push`: prompt → `422 privacy_blocked`; `scope=private` → `403 scope_forbidden`; `status=draft` → `422 privacy_blocked`; secretos/`<private>` → `409/422 secret_detected` con preview redactada (nunca se guarda el valor). Solo con política explícita del owner se aceptan y se audita `sync.push_prompts`/`sync.push_private`.

`pull` solo devuelve mutaciones aplicadas/conflicto/duplicadas del workspace autenticado; `workspace_id` del query o payload se ignora.

### Cola offline del cliente

```bash
memorium sync queue list [--status pending] [--target server] [--json]
memorium sync queue enqueue [--target server] [--include-prompts] [--json]
memorium sync push --url http://127.0.0.1:8787 [--token-file token.txt] [--json]
memorium sync server-pull --url http://127.0.0.1:8787 [--since 0] [--limit 100] [--token-file token.txt] [--json]
```

- `sync push` encola las mutaciones locales elegibles (idempotentes por id) y procesa la cola en lotes ordenados por `(entity, seq)`.
- Fallo de red: cada fila pasa a `retry`, `attempts+1`, `next_retry_at = now + min(300 s, 2 s · 2^(attempts-1))`, `last_error` redactado ≤ 500 B. Antes de `next_retry_at` no se reintenta. Tras 8 intentos → `failed` (visible en `doctor`, `health`, `sync status`, UI y `repair`).
- Respuesta `status=conflict` → fila `conflict`; `applied`/`duplicate` → `synced`.
- El token se lee de `MEMORIUM_HTTP_TOKEN` o `--token-file`; nunca se pasa por argv. TLS y proxy los aporta el despliegue (ver [selfhost.md](selfhost.md)).

## 4. Tombstones, resurrección y conflictos

- **Soft delete** (`op=delete`): guarda `sync_tombstones.deleted_at` y marca `deleted_at` en la fila. Un upsert con `updated_at/client_ts ≤ deleted_at` se rechaza como `delete_update_conflict`. Un update **estrictamente más nuevo** que el tombstone restaura la fila, limpia el tombstone y conserva las versiones previas (`observation_versions`/`skill_versions`).
- **Delete antiguo vs update vivo:** si llega un soft-delete con timestamp ≤ `updated_at` local, se registra `delete_update_conflict` y se conserva el texto vivo (ambos nodos convergen al update más nuevo).
- **Hard delete** (`op=hard_delete`): borra la fila y deja `hard_delete=1`; cualquier upsert posterior (aunque sea más nuevo) es `hard_delete_terminal` y nunca resucita. Los IDs no se reutilizan.
- **Colisiones:** `base_revision` caducada con texto distinto → `base_revision_stale`; misma revisión con texto distinto → `content_collision`; ID existente en otro workspace → `identity_collision`.
- **Skills aprobadas:** versión aprobada entrante distinta de la aprobada local → `skill_approved_conflict`; la local no se toca, se guarda un snapshot pendiente (`sync_conflict_pending_review`) y se crea una aprobación (`approve_skill:sync_conflict`). Resolver con `take_remote` aplica la entrante; `keep_local` la descarta; ambas quedan auditadas (`sync.conflict_resolve`).
- **Resolución:** `memorium sync resolve <id> --keep-local|--take-remote|--dismiss`, REST `/api/v1/sync/conflicts/:id/resolve`, o UI → Sync/Migración. `take_remote` reaplica el payload entrante con `force` (y `base_revision=null`) conservando versión previa.

## 5. Convergencia y límites

Git y servidor comparten motor, reglas de tombstones, idempotencia y conflictos. Las pruebas automatizadas cubren dos nodos offline con insert/update/delete, update vs delete en ambos sentidos, replay duplicado/tras caída, tombstones y hard delete terminal; ambos transportes dejan el mismo estado final. Límites conocidos:

- Entidades replicadas: observaciones, skills, contextos de proyecto, reglas de decisión, relaciones (registro) y prompts solo opt-in. Outcomes, journal y consolidaciones se incluyen en export v2 pero no se replican por sync.
- Un conflicto de texto divergente no se fusiona automáticamente: requiere `keep_local`/`take_remote`/`dismiss` o edición manual.
- El repositorio Git remoto, su visibilidad y credenciales son responsabilidad del usuario; MemoriuM no ejecuta `git` ni sube nada.

## 6. Seguridad del repositorio Git

- Usa un repositorio **privado** para `.memorium-sync/` (o un directorio permitido por allowlist).
- No metas secretos, tokens, `.env` ni bases SQLite en ese repositorio. MemoriuM bloquea secretos detectados y excluye `private`/prompts por defecto, pero el contenido compartido `project`/`team` ya es visible para quienes tengan acceso al repo.
- Si compartes el repo con varios nodos, limita escritura a quienes deban exportar; el import valida hashes y rechaza chunks corruptos, pero no autentica autores del repositorio.
- No uses repositorios públicos ni forks no confiables: un actor con escritura podría borrar/manipular chunks (se detecta, no se evita). Mantén commits y revisión como cualquier otro dato compartido.

## 7. Troubleshooting

| Síntoma | Causa probable | Acción |
|---|---|---|
| `integrity_failed` al importar | chunk corrupto/truncado, manifest editado o gzip > límite | `memorium sync status --verify`; descarta el chunk/entrada corrupta desde una copia sana; `memorium repair --confirm` limpia el estado `rejected` para reintentar. |
| Chunks pendientes no bajan | otro nodo aún no ha hecho `git pull`/`import` o el `target_key` es otro directorio | `memorium sync status --dir ...`; importa desde el mismo `--dir`; el estado es por target (`git:<ruta absoluta>`). |
| `delete_update_conflict` repetido | un nodo antiguo sigue exportando el estado vivo tras un borrado o un delete antiguo llegó tarde | Conserva el texto más nuevo (`keep_local`/`take_remote`); re-exporta desde el nodo resuelto; no reutilices IDs. |
| `hard_delete_terminal` | intento de resucitar un ID borrado con `--hard` | Crea una observación nueva; los hard delete son terminales por diseño. |
| `skill_approved_conflict` | dos nodos editaron/aprobaron la misma skill | Revisa `memorium sync conflicts`; la versión aprobada local sigue intacta y hay una aprobación pendiente; resuelve con `take_remote` o `keep_local`. |
| Cola `failed`/`retry` atascada | servidor caído, URL/token incorrecto o 403/422 | `memorium health`/`doctor` muestran el estado; corrige URL/token y ejecuta `memorium sync push --url ...`; `memorium repair --confirm` reencola sin borrar datos. |
| Push `privacy_blocked`/`scope_forbidden` | intentas enviar prompt, `private` o borrador sin política | Aprueba/convierte el ámbito o habilita la política de workspace (opt-in auditado) según [selfhost.md](selfhost.md). |
| Pull vacío | `since` avanzado, scopes/proyectos del token, o no hay mutaciones visibles | Revisa `policy` en la respuesta; usa el `next_cursor` devuelto; comprueba scopes/allowlist del token. |
| `setup` reporta conflicto | ya existe una entrada `memorium` distinta o JSON/TOML inválido | No se modificó nada; corrige/elimina la entrada conflictiva o usa otro `--target-dir`. |

## 8. Diagnóstico y reparación

```bash
memorium doctor --json          # incluye sync_queue, sync_conflicts, sync_chunks, import_batches, sync_manifest
memorium health --json          # check no crítico sync (degradado si hay incidencias)
memorium repair                  # previsualización (no escribe)
memorium repair --confirm        # reencola cola retry/failed y limpia rejected chunks; audita repair.apply
```

`repair` **no** borra observaciones/skills, no fusiona textos y no resuelve conflictos abiertos: esos requieren `sync resolve` o `migrate rollback` (batches Engram). La previsualización lista acciones seguras y las incidencias manuales abiertas.
