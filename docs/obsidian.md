# Obsidian en MemoriuM

- **Fecha:** 2026-12-27
- **Alcance:** espejo unidireccional en `{vault}/memorium/`, índice de bóveda en solo lectura con citas y escritura inversa acotada.
- **Referencias:** [security-hardening.md](security-hardening.md) · [quickstart.md](quickstart.md) · [sync.md](sync.md).

## Principio de autoridad y frontera

- **La bóveda es la fuente canónica del conocimiento humano.** MemoriuM es la fuente canónica de memoria operativa (observaciones, skills, outcomes, sesiones, ledger).
- MemoriuM **solo escribe dentro de `{vault}/memorium/`**. Nunca crea, modifica ni borra archivos fuera de ese namespace. La configuración de grafo también vive dentro del namespace (`{vault}/memorium/graph-config.json`), de modo que `.obsidian/` y el resto de la bóveda quedan intactos.
- El namespace `{vault}/memorium` debe ser un directorio real: si es un symlink (o no es directorio) se rechaza. En servidor, `vault_path` solo se acepta dentro de `MEMORIUM_VAULT_ROOTS`; sin esa variable, export/index/writeback/status con ruta devuelven `403`.
- Quedan excluidos siempre del export: `scope: private`, prompts, secretos (redactados en origen y re-redactados al exportar), borradores no aprobados y `global` si la política lo desactiva.
- Las notas indexadas con frontmatter `private: true`/`scope: private`/`visibility: private` solo las ven `owner/approver` en transporte compartido.

## Exportador (`memorium obsidian export --vault <ruta>`)

```text
{vault}/memorium/
├── .sync-state.json              # estado incremental (hash por ruta)
├── graph-config.json             # preserve (por defecto) | force | skip
├── observations/<proyecto>/<topic|id>.md
├── skills/<proyecto|global>/<slug>.md
└── hubs/
    ├── projects/<proyecto>.md
    ├── sessions/<sesión>.md
    ├── topics/<proyecto>/<tema>.md
    └── collections/{observations,skills}.md
```

- **Frontmatter:** `id`, `type`, `scope`, `topic_key`, `session`, `tags`, `author`, `created_at`, `updated_at`, `version`, `memorium_managed: true`, `memorium_hash` (SHA-256 del cuerpo).
- **Wikilinks:** cada nota enlaza a su hub de proyecto, sesión, tema y colecciones; los hubs listan notas con wikilinks.
- **Skills:** incluyen `Trigger`, `Steps`, `Checks`, `Why` y sello de frescura (`fresca` o `necesita refresco` con bloque más viejo).
- **Idempotencia:** reexportar sin cambios no reescribe archivos (`files_written: 0`, `files_updated: 0`, `files_unchanged > 0`).
- **Ediciones humanas:** si el cuerpo de una nota gestionada no coincide con `memorium_hash`, con `onHumanEdit: preserve` (por defecto) no se sobrescribe y se informa en `skipped_human_edited`; `onHumanEdit: force` permite sobrescribir explícitamente. Archivos no gestionados en la misma ruta se omiten (`skipped_foreign`).
- **Renombrados/borrados:** `.sync-state.json` registra rutas gestionadas; al renombrar (p. ej. cambio de `topic_key`) o borrar en MemoriuM, el archivo gestionado no editado se elimina y se podan directorios vacíos. Si había edición humana, se preserva.
- **Grafo:** `graph-config.json` con `preserve` (no pisa si existe), `force` (reescribe la configuración de MemoriuM) o `skip` (no toca nada). Nunca se modifica `.obsidian/graph.json`.
- **Frontera:** rutas con `..`, absolutas ajenas al namespace, symlinks o escapes del vault se rechazan.

CLI: `memorium obsidian export --vault <ruta> [--project <nombre>] [--graph-config preserve|force|skip] [--on-human-edit preserve|force] [--include-archived]`.
REST: `POST /api/v1/obsidian/export` (`owner`/`approver`). MCP admin: `obsidian_export`.

## Indexador de bóveda en solo lectura (`memorium obsidian index`)

- Escanea la bóveda sin escribir en ella: globs incluidos (por defecto `**/*.md`) y excluidos (por defecto `.obsidian/**`, `.trash/**`, `memorium/**`), tamaño máximo por archivo, máximo de archivos y exclusión por defecto de notas con frontmatter `private: true`/`scope: private`/`visibility: private` salvo `include_private: true`.
- Extrae frontmatter plano, headings (`#`–`######`) y wikilinks; ignora symlinks y archivos que escapan del vault real.
- Almacena entradas en `vault_index_entries` con hash SHA-256, `mtime`, tamaño, headings, wikilinks y texto acotado; incremental por hash+mtime+tamaño (sin cambios → `unchanged`; borrados → `removed`).
- **Citas:** cada nota produce `vault://ruta/relativa.md#ancla` (ancla del heading coincidente o el primero; `#note` si no hay headings). `memorium obsidian search <consulta>` y `POST /api/v1/obsidian/search` devuelven citas utilizables por agentes.
- CLI: `memorium obsidian index --vault <ruta> [...]`, `memorium obsidian search <consulta>`, `memorium obsidian status --vault <ruta>`.
- REST: `POST /api/v1/obsidian/index`, `POST /api/v1/obsidian/search`, `GET /api/v1/obsidian/status`. MCP admin: `obsidian_index`.

## Escritura inversa acotada (`memorium obsidian writeback`)

Solo actúa sobre notas dentro de `{vault}/memorium/` con `memorium_managed: true`:

1. Si `memorium_hash` coincide con el cuerpo → `unchanged` (la nota refleja el último export).
2. Si el humano editó la nota (hash no coincide) → **no se sobrescribe la nota**; se crea una nueva versión en `observation_versions`, la observación pasa a `draft` (o queda aprobada si es `private` local), se crea una aprobación pendiente y se encola en `vault_writebacks` (`pending_review`). Si la nota no referencia una observación existente, queda en cola (`queued`).
3. Notas no gestionadas → `ignored`; rutas fuera del namespace o con `..`/symlinks → rechazadas (`scope_forbidden`/`invalid_argument`).

CLI: `memorium obsidian writeback --vault <ruta> --note <ruta> [--reason <motivo>]`.
REST: `POST /api/v1/obsidian/writeback`. UI: vista `Obsidian/Híbrido`.

## Privacidad y límites

- La bóveda puede estar sincronizada a terceros: el export advierte implícitamente al excluir `private` y prompts. No se exportan vectores ni contenido de secretos.
- El parser de frontmatter es plano (clave: valor, booleanos, números, listas `[a, b]`), no YAML completo; los globs soportan `**`, `*` y `?`.
- `sqlite-vec` no se empaqueta; el índice de bóveda y los embeddings usan SQLite/FTS5 y coseno en proceso.
