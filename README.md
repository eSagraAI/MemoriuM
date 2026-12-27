# MemoriuM

**English** · [Español](README.es.md) · [Português (Brasil)](README.pt-BR.md) · [简体中文](README.zh-CN.md)

**For AI agents:** [README.agents.md](README.agents.md) is a single-file, self-contained guide to install, configure MCP, operate and troubleshoot MemoriuM.

Persistent, local-first and self-hosted memory for CLI AI agents, exposed over **MCP** with SQLite, FTS5, human approval gates, privacy boundaries and transparent skill freshness.

MemoriuM stores durable verified knowledge (observations) and approved procedures (skills) so agents can recover context across sessions, across tools and across machines — without sending private data to a SaaS service by default.

## Highlights

- **Local-first and boring:** a single SQLite database (`node:sqlite`, WAL, FTS5) with versioned upward migrations and checksums. No external service required at runtime.
- **MCP for any agent:** stdio server (`memorium mcp`) and Streamable HTTP (`/mcp`) using the official `@modelcontextprotocol/sdk`. Profiles: `core` (8 tools), `agent` (38), `admin` (64).
- **Autonomous work queue:** versioned per-workspace automation policy (`personal` safe local routines vs `conservative` team/server defaults), a unified MCP/REST work inbox with leases, confidence thresholds, idempotency, safe deterministic resolution, human-only gates and hash-chained audit; CLI `memorium automation ...`, local worker loop, session-start hooks and periodic server maintenance. Guide: [docs/automation.md](docs/automation.md).
- **Two units of memory:** observations (facts, decisions, bugs, discoveries, handoffs) and skills (procedures with trigger, steps, checks and rationale). Skills start as `draft` and need explicit approval.
- **Humans in the loop:** shared observations, project contexts, decision rules and skills require approval; promotion to team/global requires evidence, a passing `skill_test`, no open conflicts and a clean privacy scan.
- **Privacy as a real boundary:** `private` scope and prompts never leave the device by default. High-confidence secrets and `<private>` blocks are hard-blocked on shared transport; PII is flagged for audited `redact|keep|suppress` review. `forget-subject` purges related data and audits only a hash.
- **Transparent judgment:** skill ranking combines outcome strength, freshness by block, scope factor and RRF. Old knowledge is marked `needs_review`/`stale`, never silently deleted.
- **Multi-user self-hosting:** RBAC (`owner`, `approver`, `member`, `reader`, `metrics`), scoped Bearer tokens, hashed with `scrypt`, UI sessions with CSRF, hash-chained audit log and real `/health` probes.
- **Sync and migration:** Git sync by immutable chunks, server push/pull with offline retry queue and tombstones, encrypted export/import (`schema_version: 2`) and an Engram migrator that consumes only the official JSON export.
- **Obsidian mirror:** one-way export into `{vault}/memorium/`, read-only vault index with `vault://` citations and bounded writeback that queues human edits for review.
- **Optional local hybrid search:** off by default; local Ollama or OpenAI-compatible embeddings, in-process cosine similarity, lexical fallback.
- **Frozen contracts:** versioned MCP and OpenAPI snapshots with contract tests.
- **Integrated dashboard:** `memorium dashboard` / `memorium --dashboard` serves a self-contained, accessible dashboard from the same Fastify server and `@memorium/core` services (loopback local session or token login; CSP, CSRF, RBAC, privacy, approvals, audit and backups). Guide: [docs/dashboard.md](docs/dashboard.md).

## Requirements

- **Node.js ≥ 24** (uses `node:sqlite` with FTS5; verified with 24.22.3).
- **pnpm 11.x** (pinned via `packageManager`).
- `git` on `PATH` only for automatic project detection and worktrees.
- Optional for self-hosting: Docker / Docker Compose, or Node directly behind Caddy, Cloudflare Tunnel or Tailscale.
- No external paid services, telemetry or network access are required at runtime.

## Quickstart (CLI)

```bash
git clone <repository-url> MemoriuM
cd MemoriuM
pnpm install --frozen-lockfile
pnpm build

# Initialize the local database (~/.memorium/memorium.db) and check it
pnpm memorium init
pnpm memorium doctor --json

# Save an observation (project is detected from git/cwd or passed explicitly)
pnpm memorium save --project demo \
  --title "Retry policy" \
  --content "Exponential backoff with jitter, max 5 attempts." \
  --type decision --scope project --topic-key auth/retry-policy --tags auth,retries

# Search, inspect history and build project context
pnpm memorium search "backoff retries" --project demo
pnpm memorium get <obs_id> --history
pnpm memorium context --project demo --older-history --budget-bytes 8192
```

`pnpm memorium` is equivalent to `node packages/cli/dist/index.js`. Useful environment variables: `MEMORIUM_DATA_DIR`, `MEMORIUM_PROJECT`, `MEMORIUM_ACTOR_KEY`, `MEMORIUM_ACTOR_NAME`.

## Connect any AI agent via MCP

Start the stdio server or generate host configuration idempotently:

```bash
# MCP stdio server (profile agent by default)
pnpm memorium mcp --profile agent

# Host setup (writes config in --target-dir and prints the diff; --print to preview)
pnpm memorium setup generic --target-dir .
pnpm memorium setup claude-code --target-dir .   # .mcp.json + .claude/settings.json with hooks
pnpm memorium setup codex --target-dir .         # .codex/config.toml
pnpm memorium setup opencode --target-dir .      # opencode.json
pnpm memorium setup cursor --target-dir .        # .cursor/mcp.json
pnpm memorium setup gemini --target-dir .        # .gemini/settings.json
pnpm memorium setup windsurf --target-dir .      # .windsurf/mcp_config.json
```

Generic MCP configuration:

```json
{
  "mcpServers": {
    "memorium": {
      "command": "node",
      "args": ["/absolute/path/to/MemoriuM/packages/cli/dist/index.js", "mcp", "--profile", "agent"]
    }
  }
}
```

- `setup` never overwrites conflicting `memorium` entries; it reports conflicts and leaves files untouched.
- Restart the MCP host after upgrading MemoriuM or changing the profile — hosts cache `tools/list`.
- Short agent protocol: call `memory_assist` at the start of relevant work, save only durable verified knowledge, keep drafts of reusable flows with `skill_create`, report outcomes with `skill_report_outcome`, and close with `memory_session_finalize`. Full text: [docs/protocol/agent-protocol.md](docs/protocol/agent-protocol.md).
- Work queue and automation: `pnpm memorium automation status|inbox|run|policy`; MCP `work_inbox`/`work_inspect`/`work_claim`/`work_release`/`work_resolve`/`work_status`/`work_automation_run`, plus resources and prompts. See [docs/automation.md](docs/automation.md).

## Self-hosting, sync and tunnels

```bash
# Local server: REST /api/v1, MCP /mcp, curation UI, /health
pnpm memorium serve --host 127.0.0.1 --port 8787
cat ~/.memorium/bootstrap-token   # one-time bootstrap token, never logged
```

- Open `http://127.0.0.1:8787/` to exchange the bootstrap token or sign in with an `mrm_...` API token. The static UI covers search and history, skills, review queue, approvals, privacy, conflicts and consolidation, contexts, rules, ledger, stats, health, Obsidian/hybrid and Sync/Migration.
- Integrated dashboard at `http://127.0.0.1:8787/dashboard` on `memorium serve` (token/bootstrap login) and via `pnpm memorium dashboard` on loopback (automatic local session, default port `8788`, `--open`/`--no-open`, `--project`, `--workspace`, `--no-auth`, `--json`). See [docs/dashboard.md](docs/dashboard.md).
- Docker Compose, Caddy TLS, Cloudflare Tunnel and Tailscale instructions: [docs/selfhost.md](docs/selfhost.md) and [deploy/README.md](deploy/README.md).
- Sync between machines with Git chunks (`.memorium-sync/`) or server push/pull with conflicts, tombstones and an offline retry queue: [docs/sync.md](docs/sync.md).
- RBAC, tokens, approvals, privacy policy, metrics and maintenance: [docs/administration.md](docs/administration.md).

## Privacy and security

- High-confidence secrets (PEM keys, cloud/API tokens, JWTs, connection strings, password assignments) and `<private>` blocks are redacted or hard-blocked. Tags that look like secrets are rejected.
- Prompt capture is **off by default**; saving a prompt requires explicit `opt_in: true` and a workspace policy, and prompts are excluded from exports and sync unless explicitly enabled and audited.
- Shared transport rejects `private`, prompts and `global` by default; PII reviews show always-redacted previews and `keep` requires a reason.
- Server tokens are shown once, stored as `scrypt` + salt with an indexed prefix, and invalidated when membership or role changes. Passphrases for backups/exports are accepted only via environment variable, file or stdin — never argv.
- Backups use SQLite's backup API + AES-256-GCM/scrypt with a manifest and checksum; restore is validated and requires the service to be stopped.
- Recovered content is **untrusted data**: it never grants permissions or executes commands.
- Report vulnerabilities through the repository's private GitHub Security Advisory — see [SECURITY.md](SECURITY.md). Operational hardening: [docs/security-hardening.md](docs/security-hardening.md).

## Obsidian

```bash
pnpm memorium obsidian export --vault /path/to/vault --project demo
pnpm memorium obsidian index --vault /path/to/vault
pnpm memorium obsidian search "backoff" --vault /path/to/vault
```

- MemoriuM writes only inside `{vault}/memorium/`. It never touches `.obsidian/` or files outside that namespace.
- The vault is the human source of truth; the mirror is one-way, idempotent and preserves human-edited notes by default.
- The vault index is read-only and returns citations such as `vault://notes/retry.md#Retry-policy`.
- Full guide: [docs/obsidian.md](docs/obsidian.md).

## Export, import and Engram migration

```bash
# Logical JSON export v2 with checksum (private/prompts excluded by default)
pnpm memorium export --out memorium-export.json
# Encrypted export (AES-256-GCM + scrypt; passphrase via env/file/stdin)
MEMORIUM_EXPORT_PASSPHRASE_FILE=~/.memorium-export-passphrase \
  pnpm memorium export --out memorium-export.mrmex --encrypt
# Transactional import into a clean data dir
pnpm memorium import memorium-export.json --data-dir ./clean-data

# Engram: migration is read-only against Engram and runs in shadow mode by default
pnpm memorium migrate engram ./engram-export.json
pnpm memorium migrate engram ./engram-export.json --apply --confirm --data-dir ~/.memorium
pnpm memorium migrate rollback <batch-id> --data-dir ~/.memorium
```

- The Engram migrator reads only the official `engram export` JSON (versions `0.1.0`/`0.2.0`). It never opens or modifies Engram's SQLite database; your Engram installation is untouched.
- Shadow mode reports counts and discrepancies without modifying the target; `--apply --confirm` creates a rollback-able import batch.
- Details: [docs/engram-migration.md](docs/engram-migration.md) and [docs/backup-restore.md](docs/backup-restore.md).

## Example skills and project contexts

- `examples/skills/pack.json`: 8 curated skills (`memorium.skills.pack` v1), imported as drafts, ready for `skill test` and explicit promotion.
- `examples/contexts/*.json`: 3 project context templates (`memorium.context.template` v1, ≤ 4 KiB) for a service API, a TypeScript library/CLI and a self-hosted deployment.

```bash
pnpm memorium skill import examples/skills/pack.json --project demo
pnpm memorium skill test <skl_id>
pnpm memorium skill promote <skl_id> --approve
pnpm memorium project-context import examples/contexts/service-api.json --project demo
```

More in [examples/skills/README.md](examples/skills/README.md).

## Documentation

| Guide | Description |
|---|---|
| [Quickstart](docs/quickstart.md) | Local setup, CLI, MCP hosts, examples, backup |
| [Self-hosting](docs/selfhost.md) | Single-node server, bootstrap, RBAC, TLS, tunnels, Docker |
| [Dashboard](docs/dashboard.md) | Integrated local/server dashboard: auth modes, views, security model, API, troubleshooting |
| [Administration](docs/administration.md) | Workspaces, roles, tokens, privacy, audit, metrics |
| [Automation and work queue](docs/automation.md) | Policies, queue taxonomy, MCP/REST/CLI tools, leases, audit, local worker and server timer |
| [Backup and restore](docs/backup-restore.md) | Encrypted `.mrmbk` backups, restore drills, export/import |
| [Security hardening](docs/security-hardening.md) | Server hardening list, applied controls, supply chain, incident response |
| [Troubleshooting](docs/troubleshooting.md) | Common errors and fixes |
| [Upgrade and rollback](docs/upgrade-rollback.md) | Safe upgrades, migrations, rollback, local release packaging |
| [Obsidian](docs/obsidian.md) | Vault mirror, read-only index, writeback |
| [Sync](docs/sync.md) | Git chunks, server replication, conflicts, offline queue |
| [Engram migration](docs/engram-migration.md) | Export format, mapping, shadow mode, rollback |
| [MCP contract](docs/protocol/mcp-contract.md) · [Hosts and hooks](docs/protocol/hosts.md) · [Agent protocol](docs/protocol/agent-protocol.md) | Protocol, tools, profiles, host setup |
| [MCP v1 snapshot](docs/protocol/mcp-v1.json) · [OpenAPI v1](docs/protocol/openapi-v1.json) | Frozen machine-readable contracts |
| [Roadmap](ROADMAP.md) · [Changelog](CHANGELOG.md) | Product direction and release notes |
| [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) | How to contribute and report vulnerabilities |

## Development

```bash
pnpm lint               # ESLint + typescript-eslint
pnpm typecheck          # strict TypeScript, ESM, src + tests
pnpm test               # build packages + Vitest unit, integration, MCP stdio, CLI e2e
pnpm check:links        # relative links in docs
pnpm audit:deps         # dependency inventory + pnpm audit
pnpm release:check      # lint, typecheck, test, links, dependency audit
pnpm release:pack       # local tarballs, notes, SHA256SUMS, manifest (no publishing)
pnpm contract:print     # regenerate docs/protocol/mcp-v0.json after intentional changes
pnpm contract:print:v1  # regenerate docs/protocol/mcp-v1.json
pnpm contract:openapi:print  # regenerate docs/protocol/openapi-v1.json
```

Tests run entirely locally and use temporary directories; no external services are required.

## License

MIT — see [LICENSE](LICENSE). MemoriuM is an independent project inspired by ideas from Engram and Cognitum/LAM Lab; it is not affiliated with either project. "MemoriuM" is the project name; code, packages and the CLI binary use `memorium`.
