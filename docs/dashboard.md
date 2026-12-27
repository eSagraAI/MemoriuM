# Integrated dashboard

- **Date:** 2026-12-27
- **Scope:** local integrated dashboard served by MemoriuM's own Fastify server (`packages/api`) and CLI (`memorium dashboard` / `memorium --dashboard`).
- **References:** [README](../README.md) · [quickstart](quickstart.md) · [self-hosting](selfhost.md) · [administration](administration.md) · [backup and restore](backup-restore.md) · [security hardening](security-hardening.md) · [OpenAPI v1](protocol/openapi-v1.json).

MemoriuM includes a local, integrated dashboard for curating observations, sessions, skills, contexts, decision rules, conflicts, approvals, privacy reviews, sync, audit and backups. It is served by the same Fastify server and uses the same `@memorium/core` services as the REST API and MCP server: there is no duplicated business logic in the browser and no path that bypasses RBAC, privacy boundaries, approval gates, audit logging or encryption. The System view includes a minimal **Automation** card (preset/version, enabled, queue counts, per-category modes, last run, run/enable/preset controls) backed by `/api/v1/automation/*`; full work-queue operations and policies are documented in [automation.md](automation.md).

The browser application is a self-contained vanilla JavaScript SPA (no frameworks, no CDN, no external fonts or images, no telemetry) served from `/dashboard`, `/dashboard.css` and `/dashboard.js`. It uses hash routes such as `#/observations/obs_…`, `#/skills/skl_…`, `#/sessions/ses_…`, `#/system` and `#/conflicts` so views can be bookmarked or shared locally.

## Quick start

```bash
# Build once, then start the local dashboard
pnpm build
pnpm memorium dashboard

# Equivalent alias
pnpm memorium --dashboard

# Ephemeral port, no browser, machine-readable output
pnpm memorium dashboard --port 0 --no-open --json

# Preselect a project and workspace
pnpm memorium dashboard --project demo --workspace personal --open
```

Defaults:

- Host: `127.0.0.1` (loopback only).
- Port: `8788` (so it can run alongside `memorium serve` on `8787`).
- Data directory: `MEMORIUM_DATA_DIR` or `~/.memorium` (same SQLite database, schema v7; the dashboard never requires `memorium init` first).
- Browser: opened automatically only in an interactive TTY and when `--json` is not used.
- Stop: `Ctrl+C` closes the server and releases the port cleanly.

Example machine-readable output:

```json
{
  "ok": true,
  "data": {
    "url": "http://127.0.0.1:8788",
    "dashboard_url": "http://127.0.0.1:8788/dashboard",
    "api_url": "http://127.0.0.1:8788/api/v1",
    "host": "127.0.0.1",
    "port": 8788,
    "local_auth": true,
    "workspace": "personal",
    "project": "demo",
    "bootstrap_token_file": null,
    "open_browser": false
  },
  "meta": { "version": "1.0.0" }
}
```

### Flags

| Flag | Description |
| --- | --- |
| `--host <host>` | Bind host. Default `127.0.0.1`; loopback hosts (`127.0.0.1`, `localhost`, `::1`) enable the local loopback mode. Any other host disables local auto-auth and requires real authentication. |
| `--port <n>` | TCP port (`0–65535`). Default `8788`; use `0` for an ephemeral port. A busy port returns a structured `unavailable` error with remediation. |
| `--open` / `--no-open` | Force or disable opening the browser. Mutually exclusive. |
| `--project <name>` | Initial project filter. Delivered once on the first `/dashboard` response per server process through a non-secret `memorium_project` cookie and then stored in `localStorage`; later reloads keep the user's selection. |
| `--workspace <slug>` | Workspace for the local loopback session (default: `personal`, created on first use; falls back to the first workspace if `personal` does not exist). An unknown slug fails with `not_found`. |
| `--no-auth` | Disable automatic local sessions even on loopback. Requires login with an API token or bootstrap token. |
| `--data-dir <path>` | Local data directory (same meaning as in other CLI commands). |
| `--json` | Print a single JSON envelope on stdout and never open the browser. Errors are printed as structured JSON on stderr with exit code `1`. |
| `-h`, `--help` | Command help. |

Environment variables: `MEMORIUM_DATA_DIR`, `MEMORIUM_DASHBOARD_HOST`, `MEMORIUM_DASHBOARD_PORT`, `MEMORIUM_RATE_LIMIT_PER_MINUTE` (the dashboard defaults to 1200 requests/minute per IP; the env var overrides it), `MEMORIUM_ACTOR_KEY`, `MEMORIUM_ACTOR_NAME`. Workspace selection is explicit through `--workspace` (there is no workspace environment override for the dashboard).

Commands and help:

```bash
memorium dashboard --help
memorium --dashboard --help
memorium help --dashboard
```

## Authentication modes

### 1. Local loopback mode (`memorium dashboard` on a loopback host)

- `GET /dashboard` (and `/dashboard/`) verifies that the Host header is an exact loopback host (`localhost`, `127.0.0.0/8` IPv4 literal or `::1`), that the raw socket and request address are loopback, and that no proxy forwarding header (`x-forwarded-for`, `x-forwarded-host`, `x-forwarded-proto`, `x-real-ip`, `forwarded`) is present. If the browser has no usable UI session yet, the server issues a **real UI session** through `GovernanceService.issueLocalDashboardSession` (the same session table, cookie format, CSRF hash and `auth.local_dashboard` audit entry as bootstrap/login). Cross-site browser requests (`Sec-Fetch-Site` other than `none`/`same-origin`) never trigger automatic session creation.
- The session belongs to an actual membership with role `owner` in the local workspace:
  - `personal` workspace (created on demand with the default `local-user` actor) or the workspace given with `--workspace` (including `--workspace personal` on a fresh data directory); the default falls back to the first existing workspace if `personal` does not exist.
  - If an owner membership already exists, that owner actor is reused.
  - Explicit `MEMORIUM_ACTOR_KEY`/`MEMORIUM_ACTOR_NAME` selects/creates that actor; existing non-owner memberships are preserved.
- Cookies: `memorium_session` (`HttpOnly`, `SameSite=Lax`, `Secure` when TLS/cookie-secure is enabled) and `memorium_csrf` (readable by the same-origin SPA). No session token, CSRF token, API token or secret is embedded in the HTML, JavaScript or `localStorage`.
- An existing valid session is reused only when it is an `owner` session for the selected workspace (the `--workspace` value, or the default `personal`/first workspace); refreshing `/dashboard` does not create a new session. A cookie from another workspace or with a lower role is replaced by a local owner session for the selected workspace; expired/invalid cookies are also replaced.
- Local mode uses the personal-device memory semantics (`sharedTransport: false`, `strictPrivacy: false`): `private` observations and opt-in local prompts are manageable from the dashboard, and local observations follow `auto_approve_local`.
- Hardening:
  - Local auto-auth is only possible when the configured bind host is loopback.
  - The `/dashboard` route additionally requires an exact loopback Host header (anti DNS-rebinding, no `127.*` domain prefix matches, missing Host rejected), loopback raw socket/request addresses, and no proxy forwarding headers. With `trustProxy` enabled, a forwarded non-loopback (or spoofed `127.0.0.1`) client IP receives the HTML login screen without a session cookie.
  - Mutations authenticated by cookie require `x-memorium-csrf`; missing/wrong CSRF returns `403`.

Run `memorium dashboard --no-auth` to test the login flow without automatic local sessions.

### 2. Server mode (`memorium serve`, or `memorium dashboard --no-auth`, or non-loopback host)

- `GET /dashboard` is also served by `memorium serve` (the legacy `/` static curation UI remains available). No local session is ever issued when `dashboardLocalAuth` is false.
- On first start without workspaces, `autoBootstrap` creates the `default` team workspace and writes a one-time bootstrap token to `<data-dir>/bootstrap-token` (`0600`).
- The dashboard login screen supports:
  - API token (`mrm_<prefix>_<secret>`) → `POST /api/v1/auth/login`.
  - One-time bootstrap token (`mboot_<prefix>_<secret>`) → `POST /api/v1/auth/bootstrap`.
  - Both exchange the token for the HttpOnly session cookie and CSRF cookie; tokens are never stored in the browser.
- Server mode keeps the shared-transport policy: strict privacy, `private` scope rejected unless `shared_transport_allow_private` is enabled, prompts rejected unless `shared_transport_allow_prompts` is enabled and audited, drafts subject to `shared_transport_allow_drafts` / approval gates.
- Non-loopback bindings (`--host 0.0.0.0`, LAN IP, etc.) **always disable local auto-auth**, even if `dashboardLocalAuth` were requested programmatically. For production exposure prefer `memorium serve` behind TLS (`Caddy`, Cloudflare Tunnel or Tailscale) as described in [self-hosting](selfhost.md). There is no OAuth/OIDC in v1: access is token- or bootstrap-based.
- `--workspace` only applies to local loopback sessions; it does not select a workspace for token-authenticated requests (the workspace comes from the token/session, never from the payload). An explicit `--workspace` requires an existing workspace except for the default `personal` slug, which is created on first local dashboard load.

### 3. Roles and visibility

The UI adapts controls to the authenticated role, but **authorization is always enforced by the server**:

| Role | Dashboard behavior |
| --- | --- |
| `owner` | Full access: governance, privacy, prompts (when policy allows), tokens, memberships, workspace settings, export/import, repair, backup (passphrase in request body), backup encryption. |
| `approver` | Governance, approvals, privacy, repair preview, ledger, audit, skill promotion/deprecation, prompt management (when policy allows). Cannot create backups, manage tokens/memberships, or import. |
| `member` | Read views, save/update/pin observations, review actions, judge/compare relations, send skill outcomes, sync conflict resolution, start/end/finalize sessions. No approvals/privacy decisions, prompts, ledger/audit, backup, import. |
| `reader` | Read-only views (overview, observations, sessions, skills, contexts, rules, conflicts, graph, search, assist, sync status/queue). Mutating actions are rejected with `403`. |
| `metrics` | Read-only aggregates/health/metrics, overview/observations browse; write routes are rejected. |

Token scopes (`scopes.scopes`, `scopes.projects`, `scopes.profile`, `scopes.tools`) are applied through the same `MemoryService` instance. Project-scoped tokens only aggregate/browse allowed projects; querying another project returns `403`, and `GET /api/v1/dashboard/overview?all_projects=true` aggregates only the allowlisted projects.

## Security model

- **Strict CSP** on every response: `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`. No inline scripts, inline styles, inline event handlers, CDNs, fonts, images or remote modules. Additional headers: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Cross-Origin-Opener-Policy: same-origin`, restrictive `Permissions-Policy`.
- **No DOM XSS sinks:** the SPA builds every node with `document.createElement` / `textContent` / `createTextNode`. It does not use `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval`, `new Function`, or external URLs. Observation content, skill text, prompts, prompts previews, logs and metadata are always rendered as text. The skip link focuses the main view without changing the hash; malformed percent-encoded deep links fall back safely.
- **Untrusted recovered content:** observations with suspicious prompt-injection signals show a warning; recovered content never grants permissions or overrides system instructions.
- **CSRF:** double-submit cookie (`memorium_csrf` + `x-memorium-csrf` header) verified against the session hash on every cookie-authenticated mutation. Bearer tokens do not require CSRF.
- **Rate limiting and body limit:** same Fastify hooks as the rest of the API (`240/min` default for `serve`; `1200/min` default for `memorium dashboard`, overridable with `MEMORIUM_RATE_LIMIT_PER_MINUTE`), plus the configured body limit. Without `trustProxy` the socket address is the bucket key; with `trustProxy` the rightmost `x-forwarded-for` entry is used so clients cannot rotate buckets with forged leftmost entries.
- **Privacy boundary:** privacy scans produce redacted previews only; decisions (`redact`/`keep`/`suppress`) and `forget-subject` (dry run first; typing `FORGET` inside the same dialog confirms the real purge) are audited. Prompt records are only returned when policy allows (`local` or explicit `shared_transport_allow_prompts`) and prompts are redacted when stored. The dashboard never returns secrets or password fields.
- **Backups:** `POST /api/v1/dashboard/backup` accepts the passphrase only in the JSON request body (never in URL/query/logs), validates length `8–1024`, encrypts with AES-256-GCM + scrypt, verifies the snapshot hash, stores `.mrmbk` + manifest with private permissions under the data directory, and audits `backup.create` with filenames and checksums only. The passphrase is not stored and is not echoed in responses or audit entries. Restore remains a CLI operation (`memorium restore`) with the service stopped — see [backup and restore](backup-restore.md).
- **Anti DNS-rebinding (local mode):** exact loopback Host header and loopback socket/request checks on `/dashboard` and all API routes served by `memorium dashboard`; missing Host headers and forwarded proxy headers are rejected for local auto-auth. All `/api/v1/*` responses carry `Cache-Control: no-store`.
- **OpenAPI contract:** every `/api/v1` route remains frozen in `docs/protocol/openapi-v1.json`; new routes are added to `OPENAPI_OPERATIONS` and verified by `tests/contract-openapi.test.ts`. Non-API asset routes (`/dashboard`, `/dashboard.css`, `/dashboard.js`, `/favicon.ico`) are excluded from the API specification test just like `/`, `/ui.css` and `/ui.js`.

## Feature guide

| View | Route | What you can do |
| --- | --- | --- |
| Overview | `#/overview` | Real metrics from SQLite and `ledger_events`: totals, type/scope/status distribution, projects, top tags, 7/30/90-day activity chart and 24h/7d/30d windows, queues, weak topics, recent metadata-only events, backup health. |
| Observations | `#/observations` | FTS5/hybrid search with honest no-match, filters (project, type, scope, status, freshness, tag, sort, limit, offset/pagination), create observations, inspect detail. |
| Observation detail | `#/observations/obs_…` | Full content, trust/injection/freshness metadata, version history, relations, pin/unpin, edit with optimistic lock (`expected_revision`) and reason, confirm freshness, approve, privacy scan, soft delete, owner hard delete with typed ID confirmation. |
| Graph | `#/graph` | Deterministic SVG graph of visible observations and relations/conflicts, legend, relation filter, accessible node list and edge list. |
| Sessions | `#/sessions`, `#/sessions/ses_…` | Session timeline, start/end/finalize, structured summary, linked observations, project handoffs, ledger events, finalization journal. Closing without finalizing is warned (such sessions cannot be finalized later; resume instead). |
| Projects | `#/projects` | Per-project counts, freshness/pinned/archived metrics, filter observations, start an observation in a project, add project aliases. |
| Prompts | `#/prompts` | Policy-aware listing of opt-in, redacted prompts; owner hard delete with audit; explicit policy state when blocked. Hidden for non-governance roles. |
| Review | `#/review` | Overdue approved observations and drafts; confirm/approve/archive (archive is reversible; nothing is auto-deleted). |
| Skills | `#/skills`, `#/skills/skl_…` | Search/filter, create drafts, inspect trigger/steps/checks/why/freshness/outcomes/history, deterministic test, report outcomes, promote with gate feedback, deprecate/archive, skill candidate triage (dismiss/create draft). |
| Contexts | `#/contexts` | Versioned project contexts (goals, conventions, constraints, references), edit with optimistic version, history, soft delete with reason, approval-aware save feedback. |
| Rules | `#/decisions` | IF/THEN decision rules (`apply|ask|refresh`, priority, tags, skill link), approve/deprecate, evaluate situations against approved rules, decision journal (hashes only). |
| Conflicts | `#/conflicts` | `conflicts_with` relations and pending judgments; judge (relation, confidence, reason, evidence), compare, consolidate with preview + fingerprint and explicit confirmation. |
| Approvals | `#/approvals` | Owner/approver queue; approve/reject with reason; payload inspection. |
| Privacy | `#/privacy` | Redacted preview reviews; redact/keep/suppress with reason; scan observation/skill; `forget-subject` dry run and confirmed purge with counts. |
| Sync | `#/sync` | Sync status, manifest/chunk/queue counters, targets, conflicts with `keep_local|take_remote|dismissed` resolution, offline queue, import batches and owner rollback of Engram batches, server pull inspection. |
| Ledger | `#/ledger` | Owner/approver append-only event log with filters and metadata (no content). |
| Audit | `#/audit` | Owner/approver hash-chained audit log with chain verification status and payload inspection. |
| System | `#/system` | Health checks, backup status and creation, workspace/session details and owner settings editor, diagnostics, export JSON, owner import, tokens/memberships/bootstrap management, repair preview/apply, local embeddings status/reindex, Obsidian status, MCP profile, k-anonymized team metrics. |
| Search | `#/search` | Lexical/hybrid search with mode, type/status/scope filters, honest no-match and suggested queries, relation annotations. |
| Assist | `#/assist` | Budgeted assistance context (`start|stuck|workflow`), skills/handoffs/observations/project context, UTF-8-safe truncation, no-match honesty. |

Platform-wide UI features:

- Sidebar navigation with live counts; global project selector persisted locally.
- Command palette (`Ctrl/Cmd+K`) for sections, projects and actions.
- Keyboard shortcuts: `/` focus search, `n` new observation, `r` refresh view, `?` shortcut help, `Esc` close dialogs.
- Spanish (primary) and English UI toggle; light/dark/auto theme toggle; both stored in `localStorage` under `memorium.dashboard.lang`, `memorium.dashboard.theme` and `memorium.dashboard.project`.
- Accessible landmarks, skip link, focus-visible styles, labelled controls, `aria-current`, `aria-live` status/toasts, dialog semantics, responsive layout down to phone widths, reduced-motion support, print styles, and text-only rendering of all server data.
- Loading, empty and structured error states for every view, with retry buttons.

## API endpoints added for the dashboard

All `/api/v1` routes return `{ ok: true, data }` or `{ ok: false, error: { code, message, remediation, details? } }` and are documented in [OpenAPI v1](protocol/openapi-v1.json).

| Method and path | Auth / role | Purpose |
| --- | --- | --- |
| `GET /api/v1/dashboard/overview` | Any authenticated role | Aggregates visible observations, sessions, skills, relations/conflicts, activity series and windows, queues, weak topics, recent metadata events and backup health. Query: `project`, `all_projects`, `days` (1–90). Governance queue counts are `null` for non-governance roles. |
| `GET /api/v1/dashboard/observations` | Any authenticated role | Filtered/sorted observation summaries. Query: `project`, `all_projects`, `scopes`, `type`, `statuses`, `tag`, `freshness` (`all|fresh|needs_review`), `sort` (`updated_desc|created_desc|created_asc|title_asc|pinned_updated_desc|review_due_asc`), `limit` (1–200), `offset`. Respects token scopes/project allowlist. |
| `GET /api/v1/dashboard/sessions` | Any authenticated role | Session list with `active/ended/finalized` counts and summary titles. Query: `project`, `all_projects`, `status`, `limit`, `offset`. |
| `GET /api/v1/dashboard/sessions/:id` | Any authenticated role | Session detail: summary observation, finalization journal, linked observations, project handoffs and ledger events. |
| `GET /api/v1/dashboard/prompts` | `owner`, `approver` | Lists redacted prompts only when policy allows (local mode or `shared_transport_allow_prompts`); otherwise `{allowed:false, reason, policy:'disabled'}` and no records. |
| `DELETE /api/v1/dashboard/prompts/:id` | `owner` | Hard-deletes a prompt when policy allows; audited as `prompt.delete` with content hash (never content). |
| `POST /api/v1/dashboard/backup` | `owner` | Creates a verified encrypted local backup from `{ passphrase }` in the body; audited as `backup.create`. |
| `POST /api/v1/observations/:id/pin` | `owner`, `approver`, `member` | Pins/unpins an observation locally (`{ pinned: boolean }`), incrementing its revision. |

Non-API asset routes (not part of OpenAPI): `GET /dashboard`, `GET /dashboard/`, `GET /dashboard.css`, `GET /dashboard.js`, `GET /favicon.ico` (204). The existing `/`, `/ui.css` and `/ui.js` static curation UI from `memorium serve` remains unchanged.

The 25 existing REST areas (observations, search, assist, context, timeline, projects, sessions, skills, skills-candidates, ledger, stats, export, import, sync, migrations, repair, contexts, decision-rules/decisions, conflicts/relations/consolidate, embeddings, obsidian, reviews, approvals, privacy, audit, metrics, workspaces, tokens, memberships, mcp-profile, me, health, auth) are reused without duplicating their logic.

## Local storage and cookies

| Item | Purpose |
| --- | --- |
| `memorium_session` cookie | HttpOnly UI session token (never readable by JavaScript). |
| `memorium_csrf` cookie | CSRF double-submit token for `x-memorium-csrf` on mutating fetches. |
| `memorium_project` cookie | One-shot initial project selected by `--project`; cleared by the SPA after being stored locally. |
| `localStorage` `memorium.dashboard.lang` | `es` or `en`. |
| `localStorage` `memorium.dashboard.theme` | `auto`, `light` or `dark`. |
| `localStorage` `memorium.dashboard.project` | Active project filter name. |

No API token, bootstrap token, backup passphrase or observation content is written to `localStorage`, `sessionStorage` or the HTML shell.

## Testing and verification

Deterministic tests:

- `tests/api-dashboard.test.ts`: strict CSP/headers, cookie attributes, no secrets in HTML, no external resources or DOM XSS sinks in JS/CSS, Host anti-DNS-rebinding, trust-proxy remote IP not receiving a session, loopback local session + CSRF, overview/browse metrics and filters, project-scoped token isolation, RBAC per role, prompts local vs shared policy, session list/detail/finalize, XSS payloads rendered as data, backup passphrase validation/no echo/encryption/audit, non-loopback downgrade, unknown workspace.
- `tests/cli-dashboard.test.ts`: `dashboard` and `--dashboard` startup on ephemeral ports, project cookie, help, clean shutdown, `--no-auth` bootstrap login, busy port structured error, flag/workspace validation.
- `tests/contract-openapi.test.ts`: verifies the OpenAPI snapshot includes every `/api/v1` route and is in sync.

```bash
pnpm build
pnpm typecheck
pnpm lint
pnpm vitest run tests/api-dashboard.test.ts tests/cli-dashboard.test.ts tests/contract-openapi.test.ts
```

## Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| `Port 8788 is already in use` / `unavailable` | Another process owns the port. | Use `--port <other>` or `--port 0` for an ephemeral port. |
| `403 forbidden` when opening `/dashboard` | Host header is not loopback while local dashboard auth is enabled (DNS rebinding guard). | Open `http://127.0.0.1:<port>/dashboard` or `http://localhost:<port>/dashboard`. |
| Dashboard shows the login screen in local mode | Session cookie missing/expired, `--no-auth`, forwarded/proxy headers, a non-loopback bind host, or a cross-site navigation (`Sec-Fetch-Site`). | Open `http://127.0.0.1:<port>/dashboard` directly in a new tab; check `--host`/`--no-auth`; do not put a local dashboard behind a reverse proxy (use `memorium serve` for network exposure); sign in with API or bootstrap token if needed. |
| `403` on a mutation | Missing `x-memorium-csrf` header or insufficient role. | Use the dashboard UI (it sends the header) and confirm the role/scopes in System or the API `/api/v1/me`. |
| `404` reading `/dashboard` in local mode | `--workspace` slug does not exist. | Run `memorium workspace list` or omit `--workspace` to use/create `personal`. |
| Project shows `no encontrado` | Stored project filter no longer exists. | Pick another project or “All projects” in the top bar. |
| Prompts view says blocked | `shared_transport_allow_prompts=false` in server mode. | Owner can enable it explicitly (audited) or use local loopback mode; prompts always require opt-in. |
| Backup returns `invalid_argument` | Passphrase missing or shorter than 8 characters. | Enter a passphrase of 8–1024 characters; it is sent only in the request body and never stored. |
| `Source after` / consolidation `stale` | The preview fingerprint no longer matches current revisions/owners. | Re-open the consolidation preview and confirm the fresh fingerprint. |

## Limitations and notes

- The dashboard is a single-node local/admin UI over SQLite; it does not add multi-node coordination or Postgres support.
- Backup restore, Obsidian vault export/import and writeback remain CLI/API operations (the server restricts vault paths through `MEMORIUM_VAULT_ROOTS`; the dashboard shows Obsidian status only).
- No OAuth/OIDC; authentication is token/bootstrap or the loopback local session.
- Local auto-auth is a deliberate personal-device convenience for loopback only; for shared machines use `--no-auth`, and for network exposure use `memorium serve` behind TLS with tokens.
- `memorium serve` retains the original `/` static curation UI for compatibility; the integrated dashboard lives at `/dashboard` in both modes.
- Dashboard tokens with `scopes.scopes` filter list, search, observation by ID, mutations and session summary metadata by visible scope; tokens with `scopes.projects` see only allowlisted projects in `/api/v1/projects`, overview aggregates and dashboard browsing. Aggregated activity windows and weak-topic counts are filtered by project, not by observation scope, because ledger events do not carry a scope column.
- Cookies are host-scoped, not port-scoped: running `memorium dashboard` and a separately logged-in `memorium serve` on the same host in the same browser profile share the session cookie; the local dashboard may replace it with a local owner session for its workspace. Use separate browser profiles or close one before using the other when mixing both modes.
