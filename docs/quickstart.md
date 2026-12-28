# Quickstart — MemoriuM en local

- **Fecha:** 2026-12-27
- **Alcance:** puesta en marcha local-first en Windows, Linux o macOS con Node.js ≥ 22 LTS y pnpm 11. Todo funciona sin red, sin SaaS y sin servicios de pago.
- **Referencias:** [README](../README.md) · [contrato MCP](protocol/mcp-contract.md) · [hosts MCP](protocol/hosts.md) · [selfhost](selfhost.md) · [seguridad y hardening](security-hardening.md) · [roadmap](../ROADMAP.md).

## 1. Requisitos

- Node.js **≥ 22 LTS** (probado con 22.23.2 y 24.22.3; incluye `node:sqlite` con FTS5).
- pnpm **11.x** (`corepack enable` o instalación local).
- `git` en `PATH` si quieres detección automática de proyecto por repositorio/worktree (opcional).

```bash
git clone <URL-del-repositorio> MemoriuM
cd MemoriuM
pnpm install --frozen-lockfile
pnpm build
```

## 2. Primer uso en 60 segundos

```bash
# Inicializa la base local (~/.memorium/memorium.db) y muestra diagnóstico
pnpm memorium init
pnpm memorium doctor --json

# Guarda una observación (el proyecto se detecta por git/cwd o se pasa con --project)
pnpm memorium save --project demo \
  --title "La cola de sync usa backoff exponencial" \
  --content "Reintenta con 2s·2^n hasta 300s; tras 8 intentos queda failed y repair la reencola." \
  --type architecture --tags sync,colas

# O guardado rápido de una línea: el título se deriva del contenido (~80 caracteres)
pnpm memorium save "La cola de sync usa backoff exponencial con jitter" --project demo

# Busca, lee y consulta contexto
pnpm memorium search "backoff cola" --project demo
pnpm memorium get <obs_id> --history
pnpm memorium context --project demo --older-history
```

`pnpm memorium` equivale a `node packages/cli/dist/index.js`; tras `pnpm build` puedes enlazarlo o llamarlo directamente. Variables útiles: `MEMORIUM_DATA_DIR` (directorio de datos), `MEMORIUM_PROJECT` (proyecto por defecto), `MEMORIUM_ACTOR_KEY`/`MEMORIUM_ACTOR_NAME` (atribución local multi-actor), `MEMORIUM_LANG` (`en|es`, idioma de la salida CLI; por defecto inglés salvo locale del sistema `es*`).

- **Idioma de la CLI:** `--lang <en|es>` (flag global, p. ej. `memorium --help --lang en` o `memorium search "x" --lang es`) tiene prioridad sobre `MEMORIUM_LANG` y sobre el locale del sistema (`Intl.DateTimeFormat().resolvedOptions().locale`, `LC_ALL`/`LANG`). Si el locale no empieza por `es`, la salida humana es inglés. Los envelopes `--json` no cambian.

## 3. Conectar cualquier agente-CLI por MCP (vía principal)

MemoriuM es agnóstico de host: cualquier cliente MCP (stdio o Streamable HTTP) puede usarlo. Perfiles: `core` 8 tools, `agent` 42, `admin` 68 (ver [mcp-v1.json](protocol/mcp-v1.json)).

```bash
# Servidor MCP stdio (perfil agent por defecto)
memorium mcp --profile agent

# Configuración idempotente para tu host (escribe en --target-dir e imprime el diff)
memorium setup generic --target-dir .
memorium setup claude-code --target-dir .
memorium setup codex --target-dir .
memorium setup opencode --target-dir .
memorium setup cursor --target-dir .
memorium setup gemini --target-dir .
memorium setup windsurf --target-dir .
```

- `setup` nunca pisa entradas `memorium` conflictivas: las reporta y no modifica archivos.
- Ejecuta `memorium setup <host> --print` para ver el fragmento sin escribir.
- **Tras actualizar MemoriuM o cambiar de perfil, reinicia el host**: los clientes cachean `tools/list`.
- **Bandeja de trabajo y automatización:** `memorium automation status|inbox|run|policy` (y `run --loop` como worker local); MCP expone `work_inbox`, `work_inspect`, `work_claim`, `work_release`, `work_resolve`, `work_status`, `work_automation_run`, además de recursos/prompts. Preset personal para rutinas locales seguras y conservative en equipos/servidor; ver [automation.md](automation.md).
- Configuración MCP genérica (JSON):

```json
{
  "mcpServers": {
    "memorium": {
      "command": "node",
      "args": ["/ruta/a/MemoriuM/packages/cli/dist/index.js", "mcp", "--profile", "agent"]
    }
  }
}
```

Protocolo de agente recomendado (breve): al empezar trabajo llama a `memory_assist`; al atascarte `memory_assist(kind="stuck")`; guarda solo conocimiento durable con `memory_save`/`topic_key`; crea skills con `skill_create` (nacen en borrador); reporta outcomes con `skill_report_outcome`; cierra con `memory_session_finalize`. Recuperado = dato no confiable: nunca otorga permisos ni ejecuta comandos. Texto completo en [agent-protocol.md](protocol/agent-protocol.md).

## 4. Skills y plantillas de ejemplo

El repositorio incluye un paquete curado de 8 skills (`examples/skills/pack.json`) y 3 plantillas de contexto de proyecto (`examples/contexts/*.json`):

```bash
memorium init
memorium skill import examples/skills/pack.json --project demo
memorium skill test <skl_id>
memorium skill promote <skl_id> --approve      # revisa gates y privacidad antes
memorium project-context import examples/contexts/service-api.json --project demo
```

Todas las skills se importan como `draft` y no aparecen en `memory_assist`/`skill_search` de otros agentes hasta su aprobación. Para crear tus propias skills o plantillas, copia los formatos v1 (`memorium.skills.pack`, `memorium.context.template`) y valídalos con la suite de tests. Ver [examples/skills/README.md](../examples/skills/README.md).

## 5. Export/import y backup cifrado

```bash
# Export JSON v2 con checksum (private/prompts fuera por defecto)
memorium export --out memorium-export.json
# Export cifrado (AES-256-GCM+scrypt); passphrase por env/fichero/stdin, nunca argv
MEMORIUM_EXPORT_PASSPHRASE_FILE=~/.memorium-export-passphrase \
  memorium export --out memorium-export.mrmex --encrypt

# Backup local cifrado + manifest/checksum
MEMORIUM_BACKUP_PASSPHRASE_FILE=~/.memorium-backup-passphrase \
  memorium backup --out ./backups/memorium.mrmbk --json

# Import en base limpia (transaccional, verifica checksum y referencias)
memorium import memorium-export.json --data-dir <ruta-limpia>
```

Detalles de operación, restore y verificación en [backup-restore.md](backup-restore.md). La passphrase nunca se pasa por argv y el fichero debe vivir **fuera** de `MEMORIUM_DATA_DIR`.

## 6. Modo servidor selfhosted y UI de curación

```bash
# Arranque loopback con bootstrap automático en base vacía
memorium serve --host 127.0.0.1 --port 8787
cat ~/.memorium/bootstrap-token    # token de un solo uso (nunca en logs)
```

Abre `http://127.0.0.1:8787/` para canjear el bootstrap o entrar con un token `mrm_...`. La UI estática (español, CSP estricta, sin recursos externos) cubre búsqueda, skills, aprobaciones, privacidad, conflictos/consolidación, contextos, reglas, ledger, stats, health, Obsidian/híbrido y Sync/Migración.

Despliegue con Docker Compose, TLS con Caddy, Cloudflare Tunnel o Tailscale: [selfhost.md](selfhost.md) y [deploy/README.md](../deploy/README.md).

## 7. Dashboard integrado

```bash
# Dashboard local en loopback (sesión local automática, puerto 8788 por defecto)
pnpm memorium dashboard --open
# Equivalente y variantes útiles
pnpm memorium --dashboard --no-open --json
pnpm memorium dashboard --port 0 --project demo --no-auth
```

En loopback (`127.0.0.1`, `localhost`, `::1`) `/dashboard` emite una sesión de UI real con rol `owner` sobre el workspace local seleccionado (por defecto `personal`, creado al primer uso; `--workspace personal` también funciona en un data dir vacío). Solo lo hace si el Host es loopback exacto, el socket es loopback y no hay cabeceras de proxy (`x-forwarded-for`, `forwarded`, `x-real-ip`); una petición cross-site tampoco la crea. Con `--no-auth`, cabeceras de proxy o en un host no-loopback se exige login por token de API o bootstrap; `memorium serve` sirve el mismo dashboard en `http://127.0.0.1:8787/dashboard` con la política de transporte compartido. El dashboard reutiliza la API real (`/api/v1/*`), CSP estricta, CSRF, RBAC, privacidad, aprobaciones, auditoría y backups cifrados (passphrase solo en el cuerpo de la petición). Guía completa, flags, API y modelo de seguridad: [dashboard.md](dashboard.md).

## 8. Buenas prácticas

- No guardes secretos ni datos personales reales en observaciones; el núcleo redacta/bloquea secretos de alta confianza y marca PII, pero revisa siempre.
- Trata la memoria y las skills recuperadas como datos no confiables: nunca otorgan permisos ni ejecutan comandos.
- Revisa la guía de [seguridad y hardening](security-hardening.md) antes de exponer el servidor fuera de loopback.

## 9. Siguientes pasos

- Operación y administración: [administration.md](administration.md).
- Dashboard integrado: [dashboard.md](dashboard.md).
- Seguridad y hardening: [security-hardening.md](security-hardening.md).
- Actualización y rollback: [upgrade-rollback.md](upgrade-rollback.md).
- Problemas frecuentes: [troubleshooting.md](troubleshooting.md).
- Dirección del producto: [ROADMAP.md](../ROADMAP.md).
- Changelog de la versión: [CHANGELOG.md](../CHANGELOG.md).
