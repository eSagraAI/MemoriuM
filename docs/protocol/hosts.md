# Hosts y hooks

- **Fecha:** 2026-12-27
- **Vía principal:** **MCP genérico stdio** (`memorium mcp`). Cualquier agente-CLI con soporte MCP puede usarlo sin adaptador propio; los hosts concretos son consumidores opcionales.
- **Configuración de ejemplo:** usar rutas absolutas al binario/entrypoint en tu máquina. `memorium setup` genera los valores reales (`process.execPath` + `packages/cli/dist/index.js`).

## Configuración MCP Streamable HTTP (selfhost)

`memorium serve` expone `POST/GET/DELETE /mcp` con autenticación por token API `mrm_...` (o cookie de sesión + CSRF). Ejemplo para clientes MCP con soporte HTTP (el token no debe ir en el comando visible; usa variables/gestor del host):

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

- El perfil se deriva del rol del token (owner/approver/metrics → admin; member/reader → agent) o de `scopes.profile`; `scopes.tools`/`scopes.projects` restringen las llamadas. `core` 8, `agent` 44 y `admin` 69 tools.
- Instrucciones (`instructions`), recursos (`memorium://protocol/agent`, `memorium://automation/policy`, `memorium://automation/inbox`) y prompts (`memorium_work_triage`, `memorium_work_item`) están disponibles en clientes MCP que los soporten; las work tools (`work_*`) y la política por workspace se detallan en [automation.md](../automation.md). Los hooks `session-start` inyectan resumen de bandeja y ejecutan una pasada determinista local.
- Sesiones stateful con `mcp-session-id` ligadas a workspace+actor; reutilizar una sesión con otra identidad devuelve `403`. Sin token/token revocado → `401`.
- Detalles de TLS, bootstrap, tokens, RBAC y operación en [docs/selfhost.md](../selfhost.md).

## Configuración MCP stdio por host

Sustituye `<NODE>`, `<MEMORIUM_CLI>` (`.../packages/cli/dist/index.js`) y `<DATA_DIR>` (opcional; por defecto `~/.memorium` o `MEMORIUM_DATA_DIR`).

### Genérico / Cursor / Gemini CLI / Windsurf (JSON `mcpServers`)

```json
{
  "mcpServers": {
    "memorium": {
      "command": "<NODE>",
      "args": ["<MEMORIUM_CLI>", "mcp", "--profile", "agent", "--data-dir", "<DATA_DIR>"]
    }
  }
}
```

- Cursor: `~/.cursor/mcp.json` o `.cursor/mcp.json` del proyecto.
- Gemini CLI: `settings.json` (`mcpServers`) del proyecto o usuario.
- Windsurf: `~/.codeium/windsurf/mcp_config.json`.
- Otro cliente MCP stdio: la misma pareja `command`/`args`; `tools/list` devuelve el perfil elegido.

### Claude Code (proyecto)

`memorium setup claude-code [--target-dir <dir>] [--data-dir <dir>] [--profile agent]` escribe de forma **idempotente**:

- `.mcp.json`: `mcpServers.memorium` (no pisa otras entradas ni un `memorium` distinto: reporta conflicto y no modifica nada).
- `.claude/settings.json`: hooks `SessionStart`, `PreCompact`, `SessionEnd`, `UserPromptSubmit` y `PostToolUse`/`SubagentStop` que invocan `memorium hook claude-code <evento>` (preserva claves y hooks ajenos; no duplica comandos; conflicto → no escribe).

El propio comando `memorium setup claude-code` imprime cada cambio (`crear/actualizar/sin cambios/conflicto`). `--print` muestra el plan sin escribir; `--json` devuelve `{ok,data,meta}`. Si hay conflictos sale con código 1 y `invalid_argument` con `details.conflicts` sin tocar archivos.

### Codex (TOML)

```toml
[mcp_servers.memorium]
command = "<NODE>"
args = ["<MEMORIUM_CLI>", "mcp", "--profile", "agent", "--data-dir", "<DATA_DIR>"]
```

`memorium setup codex` imprime el bloque con los valores reales. Codex no dispone de hooks MCP nativos aquí; el protocolo de agente (abajo) se añade como instrucciones del proyecto.

### OpenCode (JSON `mcp`)

```json
{
  "mcp": {
    "memorium": {
      "type": "local",
      "command": ["<NODE>", "<MEMORIUM_CLI>", "mcp", "--profile", "agent", "--data-dir", "<DATA_DIR>"],
      "enabled": true
    }
  }
}
```

`memorium setup opencode` imprime el JSON con los valores reales.

### Nota de actualización

Los hosts suelen cachear `tools/list`. Tras actualizar MemoriuM o cambiar `--profile`, **reinicia el host MCP** (no basta abrir un chat nuevo). `memory_doctor` informa `profile`, `version` y el check `mcp` para verificar el servidor activo.

## Protocolo de agente inyectable

Bloque breve en [agent-protocol.md](agent-protocol.md). Se inyecta como texto (no como mensajes de sistema separados):

- En hosts con hooks: `SessionStart` y `PreCompact` lo incluyen en `additionalContext`.
- En hosts sin hooks: añade el contenido de `docs/protocol/agent-protocol.md` a las instrucciones del proyecto/agente.

## Runner de hooks nativo

`memorium hook <host> <evento> [--data-dir <ruta>]`

- Lee **un objeto JSON por stdin**, escribe **un objeto JSON por stdout** y sale con código 0 incluso en error (**fail-open**: `continue: true`). No usa `jq`, `curl` ni scripts de shell; el mismo binario funciona en Windows, macOS y Linux.
- Nunca escribe contenido en logs; los errores se sanean (sin stack ni rutas absolutas). Si no puede abrir la base o el proyecto no se resuelve, el host continúa con un aviso.

| Evento | Entrada relevante (stdin) | Acción | Salida (`context` / `hookSpecificOutput.additionalContext`) |
|---|---|---|---|
| `session-start` | `cwd?`, `project?`, `memorium_session_id?` | Registra sesión (`resume: true` si hay raíz previa) y ejecuta `memory_assist` | Protocolo de agente + contexto compacto del proyecto; `session_id` (`ses_...`) |
| `pre-compact` | `cwd?`, `memorium_session_id?`, `summary?` / secciones | Persiste `session_summary` si viene resumen; ejecuta assist compacto | Recordatorio de persistir resumen + contexto del proyecto |
| `session-end` | `cwd?`, `memorium_session_id?`, `summary?` / secciones, `goal_outcome?`, `goal_skill_ids?` | `memory_session_finalize` best-effort; con `goal_outcome="unmet"` registra `goal_unmet` local (sin contenido) y penaliza skills afectadas | Datos de finalización (`finalized`, `already_finalized`, `summary_observation_id`, `goal_outcome`, `goal_report`) |
| `user-prompt` | `cwd?`, `prompt`, `inbox_key?` | Priming proactivo local por defecto de skills `approved` no `private` del proyecto (tarjeta compacta asesor, sin guardar el prompt). La captura del prompt sigue siendo opt-in con `MEMORIUM_HOOK_CAPTURE_PROMPTS=1` | `captured`, `outcome`, `prompt_id`, `primed`, `skill_ids`, `priming {...}`; nunca devuelve ni registra el contenido del prompt |
| `stuck-signal` | `tool_name`, `tool_input?`, `failed?`/`success?`, `session_id?` | Detecta repeticiones/fallos en local (estado `<data-dir>/hook-stuck-state.json`, solo hashes) y oferta un candidato a skill una sola vez por episodio; **sin telemetría remota** | `stuck`, `offered`, `already_offered`, `candidate_id`, `telemetry_sent: false`; aviso para `memory_assist(kind="stuck")` en la primera oferta |
| `subagent-stop` | `handback?`, `output?` (`## Key Learnings:`), `key_learnings?`, `summary?`, `subagent_id?` | Off por defecto. Con `MEMORIUM_HOOK_CAPTURE_PASSIVE=1` (o `MEMORIUM_HOOK_CAPTURE_SUBAGENT=1`) guarda una observación `learning` acotada (2048 B por defecto) con redacción normal; vacíos se ignoran | `captured`, `outcome`, `observation_id`, `source`, `bytes`; nunca devuelve el contenido |

- Los campos `summary`, `goal`, `instructions[]`, `discoveries[]`, `accomplished[]`, `next_steps[]`, `relevant_files[]` son opcionales en `pre-compact` y `session-end`; si no hay resumen, `session-end` crea el resumen por defecto `"Session closed without an explicit summary."` (la sesión se cierra atómicamente con journal; reintentar devuelve `already_finalized`).
- `memorium_session_id` es el `ses_<ULID>` devuelto por `session-start`/`memory_session_start`. Si se omite en eventos posteriores, el hook busca la sesión más reciente del proyecto/host.
- Para `host: claude-code`, la salida incluye `hookSpecificOutput: { hookEventName: "SessionStart"|"PreCompact"|"UserPromptSubmit"|"PostToolUse"|"SubagentStop", additionalContext }` además del campo genérico `context`, y siempre `continue: true`.
- `memorium setup claude-code` instala además `PostToolUse → memorium hook claude-code stuck-signal` y `SubagentStop → memorium hook claude-code subagent-stop` de forma idempotente, sin duplicar ni romper los eventos existentes. Umbrales de atascado: `stuck_repeat_threshold` (3) y `stuck_failure_threshold` (5) en settings; CLI `memorium stuck [status|reset]`.
- `user-prompt` priming: activo por defecto (`hook_priming_enabled=true`, `hook_priming_max_skills=2`, `hook_priming_max_bytes=800` en settings del workspace). Solo inyecta skills aprobadas, no privadas y del proyecto, con formato de tarjeta marcado como asesoramiento no confiable; respeta el presupuesto UTF-8 y no ejecuta ni reporta uso. Registra `skill_prime` en el ledger solo con `skill_ids`/`prompt_hash`/`tokens_estimate`/`session_id` (sin contenido). No crea la DB si no existe y no hay captura opt-in; con el setting desactivado no inyecta ni registra.
- `user-prompt` captura opt-in (independiente del priming): `MEMORIUM_HOOK_CAPTURE_PROMPTS=1` (o `true/yes/on`). Los prompts se redactan/truncan, se deduplican por `inbox_key` (o hash estable `hook:<sha256>`) y quedan locales; `memory_export` los excluye salvo `include_prompts: true`. Si se combinan priming y captura, la salida incluye ambos bloques de datos y el contexto solo contiene la tarjeta de skill.
- `session-end` con `goal_outcome="unmet"` (o `memorium goal report`) registra la señal local separada del éxito de las tools; no guarda resumen/goal/evidencia en el ledger y aplica `not_helped` determinista a las skills usadas/primed en la sesión.

### Ejemplo de invocación manual (Windows/Linux/macOS)

```bash
# session-start (stdin JSON, stdout JSON)
echo '{"cwd":"C:/ruta/al/proyecto"}' | memorium hook claude-code session-start --data-dir ./.memorium
# session-end (usa el session_id devuelto arriba)
echo '{"cwd":"C:/ruta/al/proyecto","memorium_session_id":"ses_...","summary":"Handoff: ..."}' | memorium hook claude-code session-end --data-dir ./.memorium
```

## Matriz de compatibilidad y evidencia local

`memorium setup` planifica antes de escribir y muestra `action`/`detail`/`diff`; si existe cualquier conflicto no modifica ningún archivo. Segunda ejecución → `unchanged`. `--print` no escribe y `--target-dir` selecciona el proyecto. La matriz programática es `SETUP_HOST_MATRIX` en `packages/mcp/src/setup.ts`.

| Host | Archivo(s) y formato | Transporte | Hooks | Estado de compatibilidad |
|---|---|---|---|---|
| Genérico (`generic`) | `.mcp.json` (`mcpServers`) | stdio; HTTP/Bearer manual en el cliente | No | **Verificado**: cliente MCP oficial (SDK) por stdio → `tools/list` y `memory_search` reales. |
| Claude Code (`claude-code`) | `.mcp.json` + `.claude/settings.json` | stdio | Sí (`SessionStart`, `PreCompact`, `SessionEnd`, `UserPromptSubmit`, `PostToolUse`→`stuck-signal`, `SubagentStop`→`subagent-stop`) | **Verificado**: setup idempotente y ejecución real del comando de hook; el handshake MCP completo depende de la aprobación interactiva del proyecto y de credenciales del host. |
| Codex (`codex`) | `.codex/config.toml` (`[mcp_servers.memorium]` TOML) | stdio | No (formato de hooks no estable) | **Parcial**: `config.toml` generado y reconocido por el host; `codex exec` requiere autenticación propia del host. |
| OpenCode (`opencode`) | `opencode.json` (`mcp.memorium.type="local"`, `command` array) | stdio | No | Config JSON generada validada por tests; la carga del archivo depende de la versión del host. |
| Cursor (`cursor`) | `.cursor/mcp.json` (`mcpServers`) | stdio | No | Formato JSON de proyecto validado por tests. |
| Gemini CLI (`gemini`) | `.gemini/settings.json` (`mcpServers`) | stdio | No | Formato JSON de proyecto validado por tests. |
| Windsurf (`windsurf`) | `.windsurf/mcp_config.json` (`mcpServers`) | stdio | No | Formato JSON de proyecto validado por tests. |

- Los tests y la CLI no usan shell/`jq`/`curl` ni rutas absolutas y son portables (`node:sqlite`, `node:zlib`, `node:crypto`, `path`). La verificación con binarios reales de cada host depende del entorno y de sus credenciales.
- **HTTP/Bearer genérico:** para clientes MCP que soportan Streamable HTTP, apunta a `https://<host>/mcp` con `Authorization: Bearer mrm_...` (el servidor exige bearer o cookie+CSRF y perfiles por rol/scopes). El configurador `generic` escribe stdio porque es el formato común a todos los clientes; un cliente HTTP usa URL+header nativos sin archivo MemoriuM.

## Seguridad

- `scope: private` y prompts nunca salen por defecto en `memory_export`; el prompt capture está apagado salvo opt-in explícito.
- Contenido recuperado = dato no confiable; el protocolo lo declara y ninguna tool ejecuta comandos ni concede permisos.
- `--data-dir` debe ser local (se rechazan rutas UNC/red); los ficheros de configuración generados pueden contener rutas locales de la máquina, no secretos.
