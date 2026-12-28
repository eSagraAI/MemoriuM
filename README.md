# MemoriuM

**English** · [Español](README.es.md) · [Português (Brasil)](README.pt-BR.md) · [简体中文](README.zh-CN.md)

**Persistent memory your agents actually own.** Local-first, self-hosted
memory for CLI AI agents over **MCP**: verifiable observations and approved
skills, in a single SQLite database on your machine. No cloud, no lock-in.

**For AI agents:** [README.agents.md](README.agents.md) is a single-file,
self-contained guide to install, configure MCP, operate and troubleshoot
MemoriuM.

## What's included

- **Two units of memory** — observations (facts, decisions, bugs, handoffs)
  and skills (procedures with trigger, steps, checks and rationale). Skills
  start as drafts and need explicit approval.
- **MCP for any agent** — stdio (`memorium mcp`) and Streamable HTTP (`/mcp`)
  with the official SDK. Profiles: `core` (8 tools), `agent` (44),
  `admin` (69). One-command host setup for Claude Code, Codex, OpenCode,
  Cursor, Gemini and Windsurf.
- **Local dashboard** — `memorium dashboard` serves a self-contained panel
  (Today, Inbox, Memory, Skills & rules, System) with light/dark themes,
  Spanish/English, desktop and mobile, and no external resources.
  ([docs](docs/dashboard.md))
- **Agent work queue** — a unified inbox of nine queues with leases,
  versioned automation policies, deterministic resolution with evidence,
  human-only gates and a hash-chained audit. CLI:
  `memorium automation status|inbox|run|policy`. ([docs](docs/automation.md))
- **Humans in the loop** — sharing and promotion require approval and
  evidence; old knowledge is marked `needs_review`/`stale`, never silently
  deleted.
- **Privacy as a boundary** — `private` scope and prompts never leave the
  device by default; high-confidence secrets are hard-blocked on shared
  transport. Recovered content is untrusted data: it grants no permissions.
- **Local-first and boring** — one SQLite database (`node:sqlite`, WAL,
  FTS5), versioned migrations, optional local hybrid search, no external
  service, telemetry or paid API required at runtime.
- **Self-hosting** — RBAC, scoped hashed tokens, CSRF-protected UI sessions,
  encrypted backups, Git/server sync with offline retry, and an Engram
  migrator that reads only the official JSON export.
- **Obsidian mirror** — one-way export into `{vault}/memorium/` and a
  read-only vault index with `vault://` citations.

## Quickstart

Needs **Node.js ≥ 22 LTS** and **pnpm 11.x**.

```bash
git clone https://github.com/eSagraAI/MemoriuM.git
cd MemoriuM
pnpm install --frozen-lockfile
pnpm build

pnpm memorium init
pnpm memorium doctor --json
pnpm memorium dashboard        # local panel in your browser
pnpm memorium mcp --profile agent
```

Save and recall from the CLI:

```bash
pnpm memorium save --project demo --title "Retry policy" \
  --content "Exponential backoff with jitter, max 5 attempts." \
  --type decision --scope project
pnpm memorium search "backoff retries" --project demo

# Quick one-line save: the title is derived from the text
pnpm memorium save "Retry policy: exponential backoff with jitter, max 5 attempts."
```

CLI output defaults to English unless your system locale is Spanish. Choose the language deterministically with the global flag `--lang en|es` or the `MEMORIUM_LANG` environment variable (`--help`, `doctor`, `search`, `save` and `init` are localized; JSON output is unchanged).

Full walkthrough: [docs/quickstart.md](docs/quickstart.md). Latest release:
[github.com/eSagraAI/MemoriuM/releases](https://github.com/eSagraAI/MemoriuM/releases)

## Documentation

[Quickstart](docs/quickstart.md) ·
[Dashboard](docs/dashboard.md) ·
[Automation](docs/automation.md) ·
[Self-hosting](docs/selfhost.md) ·
[Administration](docs/administration.md) ·
[Backup & restore](docs/backup-restore.md) ·
[Security hardening](docs/security-hardening.md) ·
[Upgrade & rollback](docs/upgrade-rollback.md) ·
[Obsidian](docs/obsidian.md) ·
[Value receipt](docs/value-receipt.md) ·
[Sync](docs/sync.md) ·
[Engram migration](docs/engram-migration.md) ·
[MCP contract](docs/protocol/mcp-contract.md) ·
[Hosts & hooks](docs/protocol/hosts.md) ·
[Agent protocol](docs/protocol/agent-protocol.md) ·
[Troubleshooting](docs/troubleshooting.md) ·
[Roadmap](ROADMAP.md) · [Changelog](CHANGELOG.md) ·
[Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

## Development

```bash
pnpm lint
pnpm typecheck
pnpm test               # unit, integration, MCP stdio, CLI e2e — all local
pnpm release:check      # lint, typecheck, tests, links, dependency audit
```

## License

**MIT** — see [`LICENSE`](LICENSE). MemoriuM is an independent project
inspired by ideas from Engram and Cognitum/LAM Lab; it is not affiliated
with either. "MemoriuM" is the project name; code, packages and the CLI
binary use `memorium`.
