# MemoriuM

[English](README.md) · **Español** · [Português (Brasil)](README.pt-BR.md) · [简体中文](README.zh-CN.md)

**Para agentes de IA:** [README.agents.md](README.agents.md) (en inglés) es una guía autocontenida en un solo archivo para instalar, configurar MCP, operar y resolver problemas de MemoriuM.

Memoria persistente, local-first y selfhosted para agentes de IA de CLI, expuesta por **MCP** con SQLite, FTS5, compuertas de aprobación humana, fronteras de privacidad y frescura transparente de skills.

MemoriuM almacena conocimiento verificable y durable (observaciones) y procedimientos aprobados (skills) para que los agentes recuperen contexto entre sesiones, entre herramientas y entre máquinas, sin enviar datos privados a un servicio SaaS por defecto.

## Características

- **Local-first y aburrido:** una única base SQLite (`node:sqlite`, WAL, FTS5) con migraciones ascendentes versionadas y checksums. Sin servicios externos obligatorios en tiempo de ejecución.
- **MCP para cualquier agente:** servidor stdio (`memorium mcp`) y Streamable HTTP (`/mcp`) con el SDK oficial `@modelcontextprotocol/sdk`. Perfiles: `core` (8 tools), `agent` (38), `admin` (64).
- **Bandeja de trabajo y autonomía:** política de automatización versionada por workspace (`personal` para rutinas seguras locales, `conservative` por defecto en equipos/servidor), bandeja unificada MCP/REST con leases, umbrales de confianza, idempotencia, resoluciones deterministas seguras, compuertas `human` y audit encadenado; CLI `memorium automation ...`, worker local, hooks al inicio de sesión y mantenimiento periódico del servidor. Guía: [docs/automation.md](docs/automation.md).
- **Dos unidades de memoria:** observaciones (hechos, decisiones, bugs, descubrimientos, handoffs) y skills (procedimientos con trigger, pasos, checks y razón). Las skills nacen en `draft` y requieren aprobación explícita.
- **Compuerta humana:** observaciones compartidas, contextos de proyecto, reglas de decisión y skills requieren aprobación; promover a team/global exige evidencia, `skill_test` superado, ausencia de conflictos abiertos y escaneo de privacidad limpio.
- **Privacidad como frontera real:** el ámbito `private` y los prompts no salen del dispositivo por defecto. Los secretos de alta confianza y bloques `<private>` se bloquean en transporte compartido; la PII se marca para revisión auditada `redact|keep|suppress`. `forget-subject` purga datos relacionados y audita solo un hash.
- **Juicio transparente:** el ranking de skills combina fuerza por outcomes, frescura por bloque, factor de ámbito y RRF. Lo antiguo se marca `needs_review`/`stale`; nunca se borra en silencio.
- **Self-hosting multiusuario:** RBAC (`owner`, `approver`, `member`, `reader`, `metrics`), tokens Bearer con scopes hasheados con `scrypt`, sesiones UI con CSRF, audit encadenado por hash y `/health` con sonda real.
- **Sync y migración:** sync Git por chunks inmutables, push/pull de servidor con cola offline, tombstones y conflictos, export/import cifrado (`schema_version: 2`) y migrador Engram que consume solo el JSON oficial del export.
- **Espejo Obsidian:** export unidireccional a `{vault}/memorium/`, índice de bóveda de solo lectura con citas `vault://` y writeback acotado que encola ediciones humanas para revisión.
- **Búsqueda híbrida local opcional:** desactivada por defecto; embeddings locales vía Ollama o endpoint OpenAI-compatible, coseno en proceso y fallback léxico.
- **Contratos congelados:** snapshots versionados de MCP y OpenAPI con tests de contrato.
- **Dashboard integrado:** `memorium dashboard` / `memorium --dashboard` sirve un dashboard autocontenido y accesible desde el mismo servidor Fastify y los servicios de `@memorium/core` (sesión local en loopback o login por token; CSP, CSRF, RBAC, privacidad, aprobaciones, auditoría y backups). Guía: [docs/dashboard.md](docs/dashboard.md).

## Requisitos

- **Node.js ≥ 24** (usa `node:sqlite` con FTS5; verificado con 24.22.3).
- **pnpm 11.x** (fijado en `packageManager`).
- `git` en `PATH` solo para detección automática de proyecto y worktrees.
- Opcional para selfhost: Docker / Docker Compose, o Node directamente detrás de Caddy, Cloudflare Tunnel o Tailscale.
- Sin servicios de pago, telemetría ni red obligatorios en tiempo de ejecución.

## Inicio rápido (CLI)

```bash
git clone <URL-del-repositorio> MemoriuM
cd MemoriuM
pnpm install --frozen-lockfile
pnpm build

# Inicializa la base local (~/.memorium/memorium.db) y la diagnostica
pnpm memorium init
pnpm memorium doctor --json

# Guarda una observación (el proyecto se detecta por git/cwd o se pasa con --project)
pnpm memorium save --project demo \
  --title "Política de reintentos" \
  --content "Backoff exponencial con jitter y máximo de 5 intentos." \
  --type decision --scope project --topic-key auth/retry-policy --tags auth,retries

# Busca, consulta historial y construye contexto
pnpm memorium search "backoff reintentos" --project demo
pnpm memorium get <obs_id> --history
pnpm memorium context --project demo --older-history --budget-bytes 8192
```

`pnpm memorium` equivale a `node packages/cli/dist/index.js`. Variables útiles: `MEMORIUM_DATA_DIR`, `MEMORIUM_PROJECT`, `MEMORIUM_ACTOR_KEY`, `MEMORIUM_ACTOR_NAME`.

## Conectar cualquier agente de IA por MCP

Arranca el servidor stdio o genera la configuración del host de forma idempotente:

```bash
# Servidor MCP stdio (perfil agent por defecto)
pnpm memorium mcp --profile agent

# Setup por host (escribe en --target-dir y muestra el diff; --print solo previsualiza)
pnpm memorium setup generic --target-dir .
pnpm memorium setup claude-code --target-dir .   # .mcp.json + .claude/settings.json con hooks
pnpm memorium setup codex --target-dir .         # .codex/config.toml
pnpm memorium setup opencode --target-dir .      # opencode.json
pnpm memorium setup cursor --target-dir .        # .cursor/mcp.json
pnpm memorium setup gemini --target-dir .        # .gemini/settings.json
pnpm memorium setup windsurf --target-dir .      # .windsurf/mcp_config.json
```

Configuración MCP genérica:

```json
{
  "mcpServers": {
    "memorium": {
      "command": "node",
      "args": ["/ruta/absoluta/a/MemoriuM/packages/cli/dist/index.js", "mcp", "--profile", "agent"]
    }
  }
}
```

- `setup` nunca pisa entradas `memorium` conflictivas: reporta conflictos y no toca archivos.
- Reinicia el host MCP tras actualizar MemoriuM o cambiar de perfil: los hosts cachean `tools/list`.
- Protocolo breve para el agente: llama a `memory_assist` al empezar trabajo relevante, guarda solo conocimiento verificado y durable, crea borradores de flujos reutilizables con `skill_create`, reporta outcomes con `skill_report_outcome` y cierra con `memory_session_finalize`. Texto completo: [docs/protocol/agent-protocol.md](docs/protocol/agent-protocol.md).
- Bandeja de trabajo y automatización: `pnpm memorium automation status|inbox|run|policy`; herramientas MCP `work_inbox`/`work_inspect`/`work_claim`/`work_release`/`work_resolve`/`work_status`/`work_automation_run`, además de recursos y prompts. Ver [docs/automation.md](docs/automation.md).

## Selfhost, sync y túneles

```bash
# Servidor local: REST /api/v1, MCP /mcp, UI de curación y /health
pnpm memorium serve --host 127.0.0.1 --port 8787
cat ~/.memorium/bootstrap-token   # token bootstrap de un solo uso, nunca en logs
```

- Abre `http://127.0.0.1:8787/` para canjear el bootstrap o entrar con un token `mrm_...`. La UI estática cubre búsqueda e historial, skills, cola de revisión, aprobaciones, privacidad, conflictos y consolidación, contextos, reglas, ledger, stats, health, Obsidian/híbrido y Sync/Migración.
- Dashboard integrado en `http://127.0.0.1:8787/dashboard` con `memorium serve` (login por token/bootstrap) y con `pnpm memorium dashboard` en loopback (sesión local automática, puerto por defecto `8788`, `--open`/`--no-open`, `--project`, `--workspace`, `--no-auth`, `--json`). Ver [docs/dashboard.md](docs/dashboard.md).
- Docker Compose, TLS con Caddy, Cloudflare Tunnel y Tailscale: [docs/selfhost.md](docs/selfhost.md) y [deploy/README.md](deploy/README.md).
- Sync entre máquinas con chunks Git (`.memorium-sync/`) o push/pull de servidor con conflictos, tombstones y cola offline: [docs/sync.md](docs/sync.md).
- RBAC, tokens, aprobaciones, política de privacidad, métricas y mantenimiento: [docs/administration.md](docs/administration.md).

## Privacidad y seguridad

- Secretos de alta confianza (claves PEM, tokens cloud/API, JWT, cadenas de conexión, asignaciones de contraseña) y bloques `<private>` se redactan o bloquean. Los tags con aspecto de secreto se rechazan.
- La captura de prompts está **apagada por defecto**; guardar un prompt exige `opt_in: true` y política del workspace, y los prompts quedan fuera de exports y sync salvo opt-in explícito auditado.
- El transporte compartido rechaza `private`, prompts y `global` por defecto; la revisión de PII muestra previsualizaciones siempre redactadas y `keep` exige razón.
- Los tokens del servidor se muestran una vez, se guardan como `scrypt` + sal con prefijo indexado y se invalidan al cambiar rol o membership. Las passphrases de backup/export solo se aceptan por variable de entorno, fichero o stdin — nunca argv.
- Los backups usan la API de backup de SQLite + AES-256-GCM/scrypt con manifest y checksum; el restore es validado y requiere el servicio detenido.
- El contenido recuperado es **dato no confiable**: nunca concede permisos ni ejecuta comandos.
- Reporta vulnerabilidades mediante GitHub Security Advisory privado del repositorio — ver [SECURITY.md](SECURITY.md). Hardening operativo: [docs/security-hardening.md](docs/security-hardening.md).

## Obsidian

```bash
pnpm memorium obsidian export --vault /ruta/a/boveda --project demo
pnpm memorium obsidian index --vault /ruta/a/boveda
pnpm memorium obsidian search "backoff" --vault /ruta/a/boveda
```

- MemoriuM escribe solo dentro de `{vault}/memorium/`. Nunca toca `.obsidian/` ni archivos fuera de ese namespace.
- La bóveda es la fuente de verdad humana; el espejo es unidireccional, idempotente y preserva por defecto las notas editadas por humanos.
- El índice de bóveda es de solo lectura y devuelve citas como `vault://notas/reintentos.md#Politica-de-reintentos`.
- Guía completa: [docs/obsidian.md](docs/obsidian.md).

## Export, import y migración desde Engram

```bash
# Export JSON lógico v2 con checksum (private/prompts excluidos por defecto)
pnpm memorium export --out memorium-export.json
# Export cifrado (AES-256-GCM + scrypt; passphrase por env/fichero/stdin)
MEMORIUM_EXPORT_PASSPHRASE_FILE=~/.memorium-export-passphrase \
  pnpm memorium export --out memorium-export.mrmex --encrypt
# Import transaccional en un data-dir limpio
pnpm memorium import memorium-export.json --data-dir ./datos-limpios

# Engram: la migración es de solo lectura sobre Engram y usa sombra por defecto
pnpm memorium migrate engram ./engram-export.json
pnpm memorium migrate engram ./engram-export.json --apply --confirm --data-dir ~/.memorium
pnpm memorium migrate rollback <batch-id> --data-dir ~/.memorium
```

- El migrador Engram lee solo el JSON oficial de `engram export` (versiones `0.1.0`/`0.2.0`). Nunca abre ni modifica la base SQLite de Engram; tu instalación de Engram permanece intacta.
- El modo sombra informa recuentos y discrepancias sin modificar el destino; `--apply --confirm` crea un batch de importación reversible.
- Detalles: [docs/engram-migration.md](docs/engram-migration.md) y [docs/backup-restore.md](docs/backup-restore.md).

## Skills y contextos de ejemplo

- `examples/skills/pack.json`: 8 skills curadas (`memorium.skills.pack` v1), importadas como borradores, listas para `skill test` y promoción explícita.
- `examples/contexts/*.json`: 3 plantillas de contexto de proyecto (`memorium.context.template` v1, ≤ 4 KiB) para un servicio API, una librería/CLI TypeScript y un despliegue selfhost.

```bash
pnpm memorium skill import examples/skills/pack.json --project demo
pnpm memorium skill test <skl_id>
pnpm memorium skill promote <skl_id> --approve
pnpm memorium project-context import examples/contexts/service-api.json --project demo
```

Más en [examples/skills/README.md](examples/skills/README.md).

## Documentación

| Guía | Descripción |
|---|---|
| [Quickstart](docs/quickstart.md) | Puesta en marcha local, CLI, hosts MCP, ejemplos, backup |
| [Selfhost](docs/selfhost.md) | Servidor de un nodo, bootstrap, RBAC, TLS, túneles, Docker |
| [Dashboard](docs/dashboard.md) | Dashboard integrado local/servidor: modos de auth, vistas, seguridad, API, troubleshooting |
| [Administración](docs/administration.md) | Workspaces, roles, tokens, privacidad, audit, métricas |
| [Automatización y bandeja de trabajo](docs/automation.md) | Políticas, taxonomía de colas, tools MCP/REST/CLI, leases, auditoría, worker local y timer del servidor |
| [Backup y restore](docs/backup-restore.md) | Backups `.mrmbk` cifrados, drills de restore, export/import |
| [Seguridad y hardening](docs/security-hardening.md) | Checklist del servidor, controles aplicados, cadena de suministro, incidentes |
| [Troubleshooting](docs/troubleshooting.md) | Errores frecuentes y soluciones |
| [Actualización y rollback](docs/upgrade-rollback.md) | Upgrades seguros, migraciones, rollback, empaquetado local |
| [Obsidian](docs/obsidian.md) | Espejo de bóveda, índice de solo lectura, writeback |
| [Sync](docs/sync.md) | Chunks Git, replicación servidor, conflictos, cola offline |
| [Migración Engram](docs/engram-migration.md) | Formato de export, mapeo, modo sombra, rollback |
| [Contrato MCP](docs/protocol/mcp-contract.md) · [Hosts y hooks](docs/protocol/hosts.md) · [Protocolo de agente](docs/protocol/agent-protocol.md) | Protocolo, tools, perfiles, configuración de hosts |
| [Snapshot MCP v1](docs/protocol/mcp-v1.json) · [OpenAPI v1](docs/protocol/openapi-v1.json) | Contratos congelados legibles por máquina |
| [Roadmap](ROADMAP.md) · [Changelog](CHANGELOG.md) | Dirección del producto y notas de versión |
| [Contribuir](CONTRIBUTING.md) · [Seguridad](SECURITY.md) | Cómo contribuir y reportar vulnerabilidades |

## Desarrollo

```bash
pnpm lint               # ESLint + typescript-eslint
pnpm typecheck          # TypeScript estricto, ESM, src + tests
pnpm test               # build de paquetes + Vitest: unit, integración, MCP stdio, e2e CLI
pnpm check:links        # enlaces relativos en docs
pnpm audit:deps         # inventario de dependencias + pnpm audit
pnpm release:check      # lint, typecheck, test, enlaces y auditoría de dependencias
pnpm release:pack       # tarballs locales, notas, SHA256SUMS y manifest (sin publicar)
pnpm contract:print     # regenera docs/protocol/mcp-v0.json tras cambios intencionados
pnpm contract:print:v1  # regenera docs/protocol/mcp-v1.json
pnpm contract:openapi:print  # regenera docs/protocol/openapi-v1.json
```

Los tests se ejecutan 100 % en local y usan directorios temporales; no requieren servicios externos.

## Licencia

MIT — ver [LICENSE](LICENSE). MemoriuM es un proyecto independiente inspirado en ideas de Engram y Cognitum/LAM Lab; no está afiliado a ninguno de los dos proyectos. `memorium` es el nombre del proyecto; el código, los paquetes y el binario CLI usan `memorium`.
