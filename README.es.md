# MemoriuM

[English](README.md) · **Español** · [Português (Brasil)](README.pt-BR.md) · [简体中文](README.zh-CN.md)

**Memoria persistente que tus agentes poseen de verdad.** Memoria
local-first y self-hosted para agentes IA de CLI por **MCP**: observaciones
verificables y skills aprobadas, en una sola base SQLite en tu máquina.
Sin nube, sin lock-in.

**Para agentes IA:** [README.agents.md](README.agents.md) (en inglés) es la
guía autocontenida en un solo archivo para instalar, configurar MCP, operar
y resolver problemas de MemoriuM.

## Qué incluye

- **Dos unidades de memoria** — observaciones (hechos, decisiones, bugs,
  handoffs) y skills (procedimientos con trigger, pasos, checks y porqué).
  Las skills nacen como borrador y necesitan aprobación explícita.
- **MCP para cualquier agente** — stdio (`memorium mcp`) y Streamable HTTP
  (`/mcp`) con el SDK oficial. Perfiles: `core` (8 tools), `agent` (44),
  `admin` (69). Setup de host en un comando para Claude Code, Codex,
  OpenCode, Cursor, Gemini y Windsurf.
- **Panel local** — `memorium dashboard` sirve un panel autocontenido (Hoy,
  Bandeja, Memoria, Skills y reglas, Sistema) con tema claro/oscuro,
  español/inglés, escritorio y móvil, sin recursos externos.
  ([docs](docs/dashboard.md))
- **Bandeja de trabajo agéntica** — bandeja unificada de nueve colas con
  leases, políticas de automatización versionadas, resolución determinista
  con evidencia, puertas solo-humanas y auditoría encadenada. CLI:
  `memorium automation status|inbox|run|policy`. ([docs](docs/automation.md))
- **Humanos en el bucle** — compartir y promover exige aprobación y
  evidencia; lo viejo se marca `needs_review`/`stale`, nunca se borra en
  silencio.
- **Privacidad como frontera** — el scope `private` y los prompts no salen
  del dispositivo por defecto; los secretos de alta confianza se bloquean
  en transporte compartido. Lo recuperado es dato no confiable: no concede
  permisos.
- **Local-first y aburrido** — una sola base SQLite (`node:sqlite`, WAL,
  FTS5), migraciones versionadas, búsqueda híbrida local opcional, sin
  servicio externo, telemetría ni API de pago en tiempo de ejecución.
- **Self-hosting** — RBAC, tokens con scope hasheados, sesiones UI con
  CSRF, backups cifrados, sync Git/servidor con reintento offline y
  migrador de Engram que solo lee el export JSON oficial.
- **Espejo Obsidian** — export de una vía a `{vault}/memorium/` e índice
  del vault en solo lectura con citas `vault://`.

## Inicio rápido

Necesitas **Node.js ≥ 22 LTS** y **pnpm 11.x**.

```bash
git clone https://github.com/eSagraAI/MemoriuM.git
cd MemoriuM
pnpm install --frozen-lockfile
pnpm build

pnpm memorium init
pnpm memorium doctor --json
pnpm memorium dashboard        # panel local en tu navegador
pnpm memorium mcp --profile agent
```

Guardar y recordar desde el CLI:

```bash
pnpm memorium save --project demo --title "Retry policy" \
  --content "Exponential backoff with jitter, max 5 attempts." \
  --type decision --scope project
pnpm memorium search "backoff retries" --project demo

# Guardado rápido de una línea: el título se deriva del texto
pnpm memorium save "Política de reintentos: backoff exponencial con jitter, máx 5 intentos."
```

La salida de la CLI usa inglés por defecto salvo que el locale del sistema sea español. Elige el idioma de forma determinista con el flag global `--lang en|es` o la variable `MEMORIUM_LANG` (`--help`, `doctor`, `search`, `save` e `init` están localizados; la salida JSON no cambia).

Guía completa: [docs/quickstart.md](docs/quickstart.md). Última release:
[github.com/eSagraAI/MemoriuM/releases](https://github.com/eSagraAI/MemoriuM/releases)

## Documentación

[Inicio rápido](docs/quickstart.md) ·
[Panel](docs/dashboard.md) ·
[Automatización](docs/automation.md) ·
[Self-hosting](docs/selfhost.md) ·
[Administración](docs/administration.md) ·
[Backup y restauración](docs/backup-restore.md) ·
[Endurecimiento](docs/security-hardening.md) ·
[Actualización y rollback](docs/upgrade-rollback.md) ·
[Obsidian](docs/obsidian.md) ·
[Recibo de valor](docs/value-receipt.md) ·
[Sync](docs/sync.md) ·
[Migración desde Engram](docs/engram-migration.md) ·
[Contrato MCP](docs/protocol/mcp-contract.md) ·
[Hosts y hooks](docs/protocol/hosts.md) ·
[Protocolo de agente](docs/protocol/agent-protocol.md) ·
[Problemas frecuentes](docs/troubleshooting.md) ·
[Roadmap](ROADMAP.md) · [Changelog](CHANGELOG.md) ·
[Contribuir](CONTRIBUTING.md) · [Seguridad](SECURITY.md)

## Desarrollo

```bash
pnpm lint
pnpm typecheck
pnpm test               # unit, integración, MCP stdio, CLI e2e — todo local
pnpm release:check      # lint, typecheck, tests, enlaces, auditoría deps
```

## Licencia

**MIT** — ver [`LICENSE`](LICENSE). MemoriuM es un proyecto independiente
inspirado en ideas de Engram y Cognitum/LAM Lab; no está afiliado a
ninguno. «MemoriuM» es el nombre del proyecto; el código, los paquetes y el
binario CLI usan `memorium`.
