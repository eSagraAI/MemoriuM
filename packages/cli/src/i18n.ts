export type CliLang = 'en' | 'es';

export interface HelpContext {
  version: string;
  observationTypes: readonly string[];
  profileNames: readonly string[];
  hookEvents: readonly string[];
  setupHosts: readonly string[];
}

export interface LangResolution {
  lang: CliLang;
  args: string[];
  invalidFlag?: string;
}

export function parseLangValue(raw: string | undefined): CliLang | undefined {
  if (raw === undefined) return undefined;
  const value = raw.trim().toLowerCase();
  if (value === 'es' || value.startsWith('es-') || value.startsWith('es_')) return 'es';
  if (value === 'en' || value.startsWith('en-') || value.startsWith('en_')) return 'en';
  return undefined;
}

function envLang(env: Record<string, string | undefined>): CliLang | undefined {
  const raw = env.MEMORIUM_LANG?.trim();
  if (!raw) return undefined;
  // Any explicit non-Spanish value maps to English (deterministic default).
  return parseLangValue(raw) === 'es' || raw.toLowerCase().startsWith('es') ? 'es' : 'en';
}

function systemLang(
  env: Record<string, string | undefined>,
  intlLocale: string | undefined,
): CliLang {
  const raw = (env.LC_ALL?.trim() || env.LANG?.trim() || intlLocale || '').toLowerCase();
  return parseLangValue(raw) === 'es' || raw.startsWith('es') ? 'es' : 'en';
}

export function resolveCliLang(
  argv: readonly string[],
  env: Record<string, string | undefined>,
  intlLocale: string | undefined = Intl.DateTimeFormat().resolvedOptions().locale,
): LangResolution {
  const args: string[] = [];
  let flagLang: CliLang | undefined;
  let invalidFlag: string | undefined;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === undefined) continue;
    if (arg === '--lang') {
      const raw = argv[index + 1];
      index += 1;
      if (raw === undefined) {
        invalidFlag = '';
      } else {
        const parsed = parseLangValue(raw);
        if (parsed) flagLang = parsed;
        else invalidFlag = raw;
      }
      continue;
    }
    if (arg.startsWith('--lang=')) {
      const raw = arg.slice('--lang='.length);
      const parsed = parseLangValue(raw);
      if (parsed) flagLang = parsed;
      else invalidFlag = raw;
      continue;
    }
    args.push(arg);
  }
  // An invalid explicit --lang always reports the error in the base language (English).
  const lang =
    invalidFlag !== undefined
      ? 'en'
      : (flagLang ?? envLang(env) ?? systemLang(env, intlLocale));
  return invalidFlag !== undefined ? { lang, args, invalidFlag } : { lang, args };
}

let activeLang: CliLang = 'en';

export function setCliLang(lang: CliLang): void {
  activeLang = lang;
}

export function getCliLang(): CliLang {
  return activeLang;
}

export function t(): CliMessages {
  return MESSAGES[activeLang];
}

export interface CliMessages {
  mainHelp(ctx: HelpContext): string;
  commandHelp(command: string, ctx: HelpContext): string | undefined;
  labels: {
    outcome(value: string): string;
    status(value: string): string;
    scope(value: string): string;
    freshness(value: string): string;
    doctorCheck(id: string): string;
  };
  doctor: {
    healthy(healthy: boolean): string;
    schema(version: number): string;
    check(ok: boolean, label: string, detail: string): string;
    counts(counts: Record<string, number>): string;
  };
  init: {
    initialized(dir: string): string;
    workspace(slug: string, id: string): string;
    actor(id: string): string;
    schema(version: number): string;
    autoApprove(value: boolean): string;
    reviewWindows(json: string): string;
  };
  save: {
    observation(id: string, outcome: string, project: string): string;
    meta(type: string, scope: string, status: string): string;
    revisions(revisions: number, duplicates: number): string;
    previous(revision: number): string;
    duplicateOf(id: string): string;
    redaction(privateTags: number, secrets: number): string;
    truncation: string;
  };
  search: {
    results(count: number, mode: string, project: string): string;
    allProjects: string;
    noResults: string;
    complete: string;
    partial: string;
    pinned: string;
    warningPartial: string;
    warningNoTerms: string;
  };
  stats: {
    title(project: string, days: number, from: string, to: string): string;
    sample(ownEvents: number, team: string): string;
    ownHeader(): string;
    assistLine(calls: number, injected: number, baseline: number, saved: number, percent: number, hitRate: string, noMatches: number): string;
    searchLine(memoryHits: number, memoryMisses: number, skillHits: number, skillMisses: number, hitRate: string): string;
    noMatchLine(count: number, rate: string, reasons: string): string;
    skillsHeader(): string;
    skillLine(name: string, loads: number, outcomes: number, positive: number, breakEven: string): string;
    none(): string;
    teamHeader(): string;
    teamSuppressed(minActive: number): string;
    teamLine(events: number, activeActors: number, assistCalls: number, saved: number, percent: number, hitRate: string): string;
    breakEvenHeader(): string;
    breakEvenLine(name: string, totalCost: number, saving: number, breakEven: string, recovered: string): string;
    basisHeader(): string;
    estimateNote(): string;
  };
  errors: {
    invalidCliArgs: string;
    runHelp: string;
    runHelpList: string;
    optionRequiresString(name: string): string;
    optionRequiresInteger(name: string): string;
    provideWholeNumber: string;
    invalidScope: string;
    useScopes: string;
    invalidStatus: string;
    useStatuses: string;
    invalidType: string;
    useTypes(types: readonly string[]): string;
    invalidOrigin: string;
    useOrigins(origins: readonly string[]): string;
    invalidMode: string;
    useModes: string;
    unknownHelpCommand: string;
    unknownCommand: string;
    notInitialized: string;
    notInitializedRemediation: string;
    unexpectedPositional(command: string): string;
    missingTitle: string;
    missingTitleRemediation: string;
    missingContent: string;
    missingContentRemediation: string;
    emptyContent: string;
    saveTooManyPositionals: string;
    savePositionalConflict: string;
    missingQuery: string;
    missingQueryRemediation: string;
    unsupportedLang(raw: string): string;
    unsupportedLangRemediation: string;
    errorLabel: string;
    remediationLabel: string;
  };
}

const EN_COMMAND_HELP: Record<string, string> = {
  init: `Usage: memorium init [--review-days type=days,...] [--auto-approve true|false] [--data-dir path] [--json]

Creates the data directory, applies migrations and ensures the local workspace/actor.
Also updates settings when --review-days or --auto-approve are passed.
Review types: __OBSERVATION_TYPES__.
Example: memorium init --review-days config=30,decision=90`,
  doctor: `Usage: memorium doctor [--data-dir path] [--json]

Checks schema/migrations (with checksums), integrity, foreign keys, FTS5 and PRAGMAs.`,
  save: `Usage: memorium save --title <title> --content <text|-> [--type <type>] [--scope <scope>]
       [--project <name>] [--topic-key family/topic] [--tags a,b] [--origin <origin>]
       [--language <code>] [--data-dir path] [--json]
       memorium save "<text>" [same options]   (quick save: title derived from content)

Defaults: type=discovery, scope=project, origin=agent.
In quick save mode, if --title is omitted it is derived from the content (readable ~80-char snippet).
Content is redacted (<private>, high-confidence secrets) before UTF-8 truncation.
Global options: --lang <en|es>, --data-dir <path>, --json, -h/--help.`,
  search: `Usage: memorium search <query> [--project <name> | --all-projects] [--scope <scope|all>]
       [--type <type>] [--status <status|all>] [--mode default|any|all] [--pinned | --unpinned]
       [--limit N] [--data-dir path] [--json]`,
  get: `Usage: memorium get <obs_id|prefix> [--history [--limit N] [--cursor C]] [--include-deleted]
       [--data-dir path] [--json]`,
  timeline: `Usage: memorium timeline [--project <name> | --all-projects] [--scope <scope|all>] [--type <type>]
       [--status <status|all>] [--pinned | --unpinned] [--since <ISO>] [--until <ISO>] [--limit N] [--offset N]
       [--data-dir path] [--json]`,
  context: `Usage: memorium context [--project <name> | --all-projects] [--scope <scope|all>] [--type <type>]
       [--budget-bytes N] [--compact] [--older-history] [--limit N] [--data-dir path] [--json]`,
  update: `Usage: memorium update <obs_id|prefix> [--title <title>] [--content <text|->] [--type <type>]
       [--scope <scope>] [--topic-key family/topic | --clear-topic-key] [--tags a,b] [--reason <reason>]
       [--expected-revision N] [--data-dir path] [--json]`,
  delete: `Usage: memorium delete <obs_id|prefix> [--hard] [--data-dir path] [--json]`,
  pin: `Usage: memorium pin <obs_id|prefix> [--data-dir path] [--json]`,
  unpin: `Usage: memorium unpin <obs_id|prefix> [--data-dir path] [--json]`,
  review: `Usage: memorium review [--project <name> | --all-projects] [--scope <scope|all>] [--limit N]
       [--confirm <obs_id|prefix>] [--approve <obs_id|prefix>] [--archive <obs_id|prefix>]
       [--data-dir path] [--json]

Without an action, lists due observations (review_after) and pending drafts.
--confirm resets review_after; --approve approves a draft; --archive archives. Never deletes.`,
  export: `Usage: memorium export [--out <file|->] [--project <name>] [--scope project|team|global|all]
       [--include-prompts] [--include-drafts] [--include-archived] [--data-dir path] [--json]

By default excludes private scope, prompts, drafts and archived items. The JSON carries schema_version and checksum.`,
  import: `Usage: memorium import <file.json> [--data-dir path] [--json]

Validates version, checksum, schema and references; writes in a single transaction.`,
  project: `Usage: memorium project <subcommand> [options] [--json]
  list [--include-archived]
  alias <alias> --project <name>
  aliases <name|id>
  alias-remove <alias> --project <name>
  rename <name|id> --name <new-name>
  archive <name|id>
  unarchive <name|id>
  delete <name|id> --confirm <canonical-name> [--force|--purge]
Delete only removes empty projects (0 observations, skills, contexts, rules and active sessions).
Non-empty projects return project_not_empty; use archive or export, or purge permanently with
--confirm <canonical-name> --force (transactional, audited, with sync tombstones).`,
  mcp: `Usage: memorium mcp [--profile core|agent|admin] [--data-dir path]

MCP stdio server (JSON-RPC over stdin/stdout). The profile is selected with --profile
or MEMORIUM_PROFILE (default agent). Profiles: __PROFILE_NAMES__.
Writes no logs or content to stdout; structured errors with code/message/remediation.
After upgrading Memorium and changing the tool list, restart the MCP host.`,
  hook: `Usage: memorium hook <host> <event> [--data-dir path]

Native hook runner: reads a JSON object from stdin and writes JSON to stdout.
Events: __HOOK_EVENTS__. No jq/curl/shell; fail-open (always exit code 0,
continue=true) and never writes content to logs. user-prompt primes approved
non-private project skills (setting hook_priming_enabled, default true) without
persisting the prompt, and only captures prompts when
MEMORIUM_HOOK_CAPTURE_PROMPTS=1 (explicit opt-in).`,
  skill: `Usage: memorium skill <subcommand> [options]
  create --name <n> --trigger <t> --steps "a|b" --checks "c|d" --why <w> [--summary <s>] [--scope project|private|team|global] [--project <n>] [--tags a,b]
  import <pack.json> [--project <n>] [--scope <scope>]
  update <id|prefix> [--name] [--summary] [--trigger] [--steps] [--checks] [--why] [--anti-patterns] [--references] [--tags] [--reason] [--expected-version N]
  refresh <id> [--blocks why|trigger|steps|checks|details] [--trigger] [--steps] [--checks] [--why] [--anti-patterns] [--references] [--reason] [--expected-version N]
  get <id|slug> [--history [--history-limit N]]
  tree [--project <n> | --all-projects] [--scope <scope>] [--status <status>]
  search [query] [--project <n> | --all-projects] [--scope <scope>] [--status <status>] [--include-drafts] [--mode default|any|all] [--limit N] [--force-no-match]
  test <id> [--query <q>] [--queries "a|b"]
  outcome <id> <helped|not_helped|stale|passed|failed> --source <user_confirmed|agent_reported|inferred|ci> [--evidence <text>] [--session <id>] [--host <host>] [--actor-key <k>]
  candidates [--dedupe-key <k> --evidence <text>] [--decision drafted|dismissed] [--status offered|drafted|dismissed] [--project <n>]
  promote <id> [--scope project|team|global|private] [--approve] [--reason <reason>]
  deprecate <id> [--reason <reason>] [--archive]
  export-md <id|slug> [--out SKILL.md] [--include-private]
  import-md <SKILL.md> [--project <n>] [--scope <scope>] [--on-conflict error|skip]
  Skills start as drafts; they never appear in assist/search until explicitly approved.
  SKILL.md import always creates a draft; export redacts secrets and private fields first.
  --steps/--checks/--anti-patterns/--references accept a JSON array or a list separated by | or newlines.`,
  ledger: `Usage: memorium ledger [--event-type <type>] [--entity-type <type>] [--entity-id <id>]
       [--skill <skl_id>] [--query-hash <sha256>] [--session <id>] [--actor <id>] [--limit N] [--data-dir path] [--json]

Explains activations (skill_load), searches/no_match, outcomes and approvals without plaintext content.`,
  stats: `Usage: memorium stats [--days N] [--project <name>] [--json] [--data-dir path]

Value receipt: estimated tokens injected by assist, reference corpus dump baseline,
estimated savings, search/assist hit rates, no_match rate, skill usage/outcomes per
actor, and per-skill capture break-even. Always shows sample size and formulas;
team aggregates are suppressed with too few active actors while your own trace stays
visible. Local only, never returns memory or prompt content.`,
  settings: `Usage: memorium settings [--set '<json>'] [--data-dir path] [--json]

Shows versioned settings or applies a validated override (formulas, half-lives, no_match thresholds, promotion).`,
  serve: `Usage: memorium serve [--host 127.0.0.1] [--port 8787] [--data-dir path] [--json]

Starts the Fastify selfhost server with REST /api/v1, MCP Streamable HTTP /mcp,
minimal login/session UI and /health. Variables: MEMORIUM_HOST, MEMORIUM_PORT,
MEMORIUM_DATA_DIR, MEMORIUM_CORS_ORIGINS, MEMORIUM_BODY_LIMIT_BYTES,
MEMORIUM_RATE_LIMIT_PER_MINUTE, MEMORIUM_COOKIE_SECURE (behind TLS),
MEMORIUM_AUTO_BOOTSTRAP=0 to disable automatic bootstrap on first start.
On first start without workspaces it creates "default" (team) and writes a single-use
bootstrap token to <data-dir>/bootstrap-token (0600, never logged).
TLS: put a reverse proxy (Caddy/Cloudflare Tunnel/Tailscale) in front; the default bind
is loopback 127.0.0.1.`,
  dashboard: `Usage: memorium dashboard [--port 8788] [--host 127.0.0.1] [--open|--no-open]
       [--project <name>] [--workspace <slug>] [--no-auth] [--data-dir path] [--json]
       (also: memorium --dashboard [options])

Opens the built-in dashboard served by MemoriuM's own Fastify with the real
@memorium/core services (RBAC, privacy, approvals, auditing).
On loopback (127.0.0.1, localhost, ::1) it automatically issues a local UI session
with owner role for the personal workspace; --no-auth disables it and requires
an API or bootstrap token. On a non-loopback host local auth is always disabled
("default" with bootstrap-token is created if needed).
--open opens the browser (default on an interactive TTY); --no-open prevents it.
--json prints {ok,data:{url,dashboard_url,host,port,local_auth,...}} and does not open
a browser. Ctrl+C stops the server cleanly. A port in use returns a structured error
with remediation (use --port 0 for an ephemeral port).
`,
  backup: `Usage: memorium backup [--out <file>] [--passphrase-file <file>] [--passphrase-stdin] [--data-dir path] [--json]

Consistent snapshot with the SQLite backup API (WAL) encrypted with AES-256-GCM
(key derived with scrypt) into a .mrmbk file + <file>.manifest.json (checksums).
The passphrase comes from MEMORIUM_BACKUP_PASSPHRASE, MEMORIUM_BACKUP_PASSPHRASE_FILE,
--passphrase-file or --passphrase-stdin; NEVER from argv. Permissions 0700/0600.`,
  restore: `Usage: memorium restore <file.mrmbk> [--passphrase-file <file>] [--passphrase-stdin] [--data-dir path] [--json]

Verifies the file and manifest checksum, decrypts, validates integrity/migrations,
saves the current database as memorium.db.pre-restore-<ts> and restores atomically.
The passphrase comes from env/file/stdin, never from argv.`,
  workspace: `Usage: memorium workspace <create|list|bootstrap|settings> [options]
  create --slug <slug> --name <name> [--kind personal|team|org] [--owner-key <k>] [--owner-name <n>] [--no-bootstrap]
  list
  bootstrap [--workspace <slug>] [--actor-key <k>] [--expires-minutes N]
  settings --workspace <slug> --set '<json>'
Creates workspaces, issues single-use bootstrap tokens or updates settings (owner).`,
  membership: `Usage: memorium membership <add|list|remove> [options]
  add --workspace <slug> --actor-key <k> --role owner|approver|member|reader|metrics [--actor-name <n>] [--actor-kind user|agent|service]
  list [--workspace <slug>]
  remove --workspace <slug> --actor-key <k> | --actor-id <id>`,
  token: `Usage: memorium token <create|list|revoke> [options]
  create --workspace <slug> --actor-key <k> --role <role> [--actor-name <n>] [--label <l>] [--expires-days N] [--expires-at ISO] [--scopes '<json>']
  list [--workspace <slug>]
  revoke [--workspace <slug>] --id <tok_id|prefix> | --prefix <prefix>
The secret mrm_<prefix>_<secret> is shown ONCE; the database only stores scrypt+salt.`,
  approval: `Usage: memorium approval list [--workspace <slug>] [--status pending|approved|rejected|cancelled] [--entity-type observation|skill] [--entity-id <id>] [--limit N]
       memorium approval decide <approval_id> --decision approve|reject [--reason <text>] [--workspace <slug>]
Every decision goes to audit_log; approving a skill re-evaluates its gates.`,
  privacy: `Usage: memorium privacy list [--workspace <slug>] [--status pending|redacted|kept|suppressed]
       memorium privacy scan <observation|skill> <entity_id> [--workspace <slug>]
       memorium privacy decide <review_id> --decision redact|keep|suppress [--reason <text>] [--workspace <slug>]
Preview is always redacted item by item; secrets are hard-blocked (keep forbidden).`,
  automation: `Usage: memorium automation <status|inbox|run|policy> [options]
  status [--workspace <slug>] [--json]
  inbox [--workspace <slug>] [--queue q1,q2] [--project <n>] [--limit N] [--json]
  run [--workspace <slug>] [--queue q1,q2] [--dry-run] [--max-items N] [--loop] [--interval S] [--json]
  policy [--workspace <slug>] [--set '<json>'] [--json]
Per-workspace policy (workspaces.settings_json.automation), versioned and audited. Modes per
category: auto|agent|human|off. Presets: personal (auto for safe local routines) and
conservative (team/selfhost: agent/human for decisions). "run" performs one deterministic
pass according to policy; --dry-run previews; --loop runs as a local worker until
SIGINT/SIGTERM with --interval seconds (default 60). The selfhost server runs periodic
maintenance with MEMORIUM_AUTOMATION_INTERVAL_SECONDS (default 60; 0 disables).`,
  'forget-subject': `Usage: memorium forget-subject <subject> [--dry-run] [--workspace <slug>] [--data-dir path] [--json]

Purges observations, skills, prompts and outcome evidence containing the subject.
The subject is never stored in audit/ledger (only its hash).`,
  audit: `Usage: memorium audit [--workspace <slug>] [--limit N] [--after-seq N] [--no-verify] [--data-dir path] [--json]

Lists the workspace audit_log and verifies the prev_hash/hash/payload_hash/seq chain.`,
  health: `Usage: memorium health [--workspace <slug>] [--data-dir path] [--json]

Real health: DB reachable, migrations, schema, integrity, FKs, FTS5, audit chain,
persistent ledger write probe and recent backup state (degraded if missing).`,
  metrics: `Usage: memorium metrics [--days N] [--workspace <slug>] [--data-dir path] [--json]

Aggregate team metrics: UTC days with <3 active actors are suppressed without figures;
when days are suppressed totals and weak topics are zeroed. Never returns content.`,
  'project-context': `Usage: memorium project-context <get|list|save|import|delete> [options]
  import <template.json> --project <n> [--name <n>] [--scope <scope>]
  get [--project <n>] [--scope project|team|global|private] [--history] [--history-limit N]
  list [--project <n>] [--all-projects]
  save --project <n> [--name <n>] [--scope ...] [--goals "a|b"] [--conventions ...] [--constraints ...] [--references ...] [--reason <r>] [--expected-version N]
  delete <ctx_id> [--reason <r>]
Default budget 4 KiB (project_context_max_bytes). Shared scopes start as draft until approved.`,
  decision: `Usage: memorium decision <subcommand> [options]
  create --if <situation> --then <action> --action apply|ask|refresh [--priority N] [--if-tags a,b] [--project <n>] [--skill <id>] [--reason <r>]
  update <rul_id> [--if] [--then] [--action] [--priority] [--if-tags] [--skill] [--reason]
  rules [--project <n> | --all-projects] [--status draft|approved|deprecated] [--limit N]
  decide <rul_id> approve|deprecate [--reason <r>]  (or approve/deprecate as subcommand)
  evaluate <situation> [--tags a,b] [--project <n>]
  for <situation> [--project <n> | --all-projects] [--budget-bytes N] [--include-superseded] [--limit N]
  journal [--rule <id>] [--limit N]
Only approved rules are evaluated; first by priority wins, tie -> ask; every evaluation goes to decision_journal.
"for" searches approved non-private decision observations (type=decision) by situation,
cites id/title/revision/updated_at, extracts applicability/alternatives when stored and
returns supersession links; superseded decisions are excluded as current unless marked.`,
  judge: `Usage: memorium judge [<judgment_id>] --relation <type> --confidence 0..1 [--relation-id <rel_id>] [--source <obs_id> --target <obs_id>] [--reason <r>] [--evidence <e>]
       memorium judge compare <source> <target> --relation <type> --confidence 0..1 [--reason] [--evidence]
Types: related, compatible, scoped, conflicts_with, supersedes, not_conflict.
Confidence < 0.7 returns must_confirm; not_conflict suppresses future candidates.`,
  compare: `Usage: memorium compare <source_id> <target_id> --relation <type> --confidence 0..1 [--reason <r>] [--evidence <e>]`,
  conflicts: `Usage: memorium conflicts [--project <n> | --all-projects] [--include-not-conflict] [--limit N]`,
  consolidate: `Usage: memorium consolidate <source_id> <target_id> [--title <t>] [--content <text|->] [--tags a,b] [--reason <r>] [--json]
       memorium consolidate <source_id> <target_id> ... --confirm --fingerprint <fp>
Without --confirm it only previews (no writes). Confirming requires the same arguments and fingerprint; if the fingerprint, owner or revision changes, it returns a fresh preview and does not write. Audited.`,
  embeddings: `Usage: memorium embeddings <status|reindex> [--project <n> | --all-projects] [--force] [--json]
Local opt-in provider via settings: embedding_provider=none|ollama|openai-compatible, embedding_base_url, embedding_model. Disabled by default; lexical fallback always works.`,
  obsidian: `Usage: memorium obsidian export --vault <path> [--project <n>] [--graph-config preserve|force|skip] [--on-human-edit preserve|force] [--include-archived]
       memorium obsidian index --vault <path> [--include-globs ...] [--exclude-globs ...] [--max-file-bytes N] [--max-files N] [--include-private]
       memorium obsidian search <query> [--limit N]
       memorium obsidian writeback --vault <path> --note <note_path> [--reason <r>]
       memorium obsidian status [--vault <path>]
Writes only inside {vault}/memorium/; never touches files outside the namespace and never exports private/prompts/secrets.`,
  stuck: `Usage: memorium stuck [status|reset] [--data-dir path] [--json]
Shows or clears the local state of hook stuck-signal signals. No remote telemetry.`,
  goal: `Usage: memorium goal report [--outcome unmet|met] [--session <ses_id>] [--skill <id,id>] [--host <host>] [--data-dir path] [--json]

Records a local goal signal separate from tool-call success. unmet writes a
goal_unmet ledger event (no content) and applies a negative not_helped outcome
to the affected skills (explicit --skill or skills primed/used in the session).`,
  eval: `Usage: memorium eval [--cases <file.json>] [--k N] [--json]

Deterministic offline evaluation on an ephemeral temp database (never touches
your real data directory). Runs the integrated versioned fixture or a custom
fixture file and reports Recall@1, Recall@k (default 5), MRR, abstention
false-positive rate and leak rate for private/secret/draft probes.`,
  setup: `Usage: memorium setup [host] [--profile core|agent|admin] [--data-dir path]
       [--target-dir path] [--print] [--json]

Hosts: __SETUP_HOSTS__. Writes the host's native MCP configuration idempotently
under --target-dir (default cwd): .mcp.json (generic/claude-code), .codex/config.toml
(TOML), opencode.json, .cursor/mcp.json, .gemini/settings.json or .windsurf/mcp_config.json.
"claude-code" also adds SessionStart/PreCompact/SessionEnd/UserPromptSubmit/PostToolUse/SubagentStop hooks.
Shows the plan/diff of changes; on conflicts it modifies no file and reports them.
--print shows the plan and snippet without writing.`,
  sync: `Usage: memorium sync init [--dir .memorium-sync] [--data-dir path] [--json]
       memorium sync export [--dir .memorium-sync] [--include-prompts] [--json]
       memorium sync import [--dir .memorium-sync] [--json]      (alias: pull)
       memorium sync status [--dir .memorium-sync] [--verify] [--json]
       memorium sync conflicts [--status open] [--json]
       memorium sync resolve <conflict-id> --keep-local|--take-remote|--dismiss [--json]
       memorium sync queue [list|enqueue] [--target server] [--status pending] [--json]
       memorium sync push --url <url> [--token-file <f>] [--include-prompts] [--json]
       memorium sync server-pull --url <url> [--token-file <f>] [--since N] [--limit N] [--json]

Git: immutable chunks chunks/<hash>.jsonl.gz + append-only manifest.json. Exports only
approved non-private project/team; --include-prompts requires a workspace policy and is audited.
Import validates hash/gzip/schema, applies by seq, is idempotent and records conflicts.
Server: the offline queue persists mutations (backoff retries, per-entity ordering)
and push/pull use POST /api/v1/sync/push and GET /api/v1/sync/pull with server_seq and tombstones.
The token is read from MEMORIUM_HTTP_TOKEN or --token-file, never from argv.`,
  migrate: `Usage: memorium migrate engram <engram-export.json> [--shadow] [--apply --confirm]
       [--shadow-dir <dir>] [--include-prompts] [--include-private] [--workspace <slug>] [--data-dir path] [--json]
       memorium migrate rollback <batch-id> [--data-dir path] [--json]
       memorium migrate batches [--workspace <slug>] [--limit N] [--data-dir path] [--json]

Reads only the official Engram JSON export (versions 0.1.0/0.2.0), never its internal SQLite.
By default runs in shadow mode on a temporary database and does not touch the real install. --apply
requires --confirm; prompts and private items are excluded by default (audited opt-in). Rollback removes
entities inserted by the batch while keeping Engram and previous projects/actors intact.`,
  repair: `Usage: memorium repair [--dry-run|--confirm] [--data-dir path] [--json]

Previews (default) or applies (--confirm) safe sync repairs: requeue failed/retry offline rows
without deleting content and clear rejected state of immutable chunks so they can be
reimported. It does not resolve conflicts or delete observations; it is audited.`,
};

const ES_COMMAND_HELP: Record<string, string> = {
  init: `Uso: memorium init [--review-days tipo=dias,...] [--auto-approve true|false] [--data-dir ruta] [--json]

Crea el directorio de datos, aplica migraciones y garantiza workspace/actor local.
También actualiza ajustes si se pasan --review-days o --auto-approve.
Tipos de revisión: __OBSERVATION_TYPES__.
Ejemplo: memorium init --review-days config=30,decision=90`,
  doctor: `Uso: memorium doctor [--data-dir ruta] [--json]

Comprueba esquema/migraciones (con checksum), integridad, claves foráneas, FTS5 y PRAGMAs.`,
  save: `Uso: memorium save --title <título> --content <texto|-> [--type <tipo>] [--scope <ámbito>]
       [--project <nombre>] [--topic-key familia/tema] [--tags a,b] [--origin <origen>]
       [--language <código>] [--data-dir ruta] [--json]
       memorium save "<texto>" [mismas opciones]   (guardado rápido: título derivado del contenido)

Valores por defecto: type=discovery, scope=project, origin=agent.
En guardado rápido, si no se pasa --title se deriva del contenido (recorte legible ~80 caracteres).
El contenido se redacta (<private>, secretos de alta confianza) antes de truncar en UTF-8.
Opciones globales: --lang <en|es>, --data-dir <ruta>, --json, -h/--help.`,
  search: `Uso: memorium search <consulta> [--project <nombre> | --all-projects] [--scope <ámbito|all>]
       [--type <tipo>] [--status <estado|all>] [--mode default|any|all] [--pinned | --unpinned]
       [--limit N] [--data-dir ruta] [--json]`,
  get: `Uso: memorium get <obs_id|prefijo> [--history [--limit N] [--cursor C]] [--include-deleted]
       [--data-dir ruta] [--json]`,
  timeline: `Uso: memorium timeline [--project <nombre> | --all-projects] [--scope <ámbito|all>] [--type <tipo>]
       [--status <estado|all>] [--pinned | --unpinned] [--since <ISO>] [--until <ISO>] [--limit N] [--offset N]
       [--data-dir ruta] [--json]`,
  context: `Uso: memorium context [--project <nombre> | --all-projects] [--scope <ámbito|all>] [--type <tipo>]
       [--budget-bytes N] [--compact] [--older-history] [--limit N] [--data-dir ruta] [--json]`,
  update: `Uso: memorium update <obs_id|prefijo> [--title <título>] [--content <texto|->] [--type <tipo>]
       [--scope <ámbito>] [--topic-key familia/tema | --clear-topic-key] [--tags a,b] [--reason <motivo>]
       [--expected-revision N] [--data-dir ruta] [--json]`,
  delete: `Uso: memorium delete <obs_id|prefijo> [--hard] [--data-dir ruta] [--json]`,
  pin: `Uso: memorium pin <obs_id|prefijo> [--data-dir ruta] [--json]`,
  unpin: `Uso: memorium unpin <obs_id|prefijo> [--data-dir ruta] [--json]`,
  review: `Uso: memorium review [--project <nombre> | --all-projects] [--scope <ámbito|all>] [--limit N]
       [--confirm <obs_id|prefijo>] [--approve <obs_id|prefijo>] [--archive <obs_id|prefijo>]
       [--data-dir ruta] [--json]

Sin acción lista observaciones vencidas (review_after) y borradores pendientes.
--confirm reinicia review_after; --approve aprueba un borrador; --archive archiva. Nunca borra.`,
  export: `Uso: memorium export [--out <archivo|->] [--project <nombre>] [--scope project|team|global|all]
       [--include-prompts] [--include-drafts] [--include-archived] [--data-dir ruta] [--json]

Por defecto excluye ámbito private, prompts, borradores y archivados. El JSON lleva schema_version y checksum.`,
  import: `Uso: memorium import <archivo.json> [--data-dir ruta] [--json]

Valida versión, checksum, esquema y referencias; escribe en una única transacción.`,
  project: `Uso: memorium project <subcomando> [opciones] [--json]
  list [--include-archived]
  alias <alias> --project <nombre>
  aliases <nombre|id>
  alias-remove <alias> --project <nombre>
  rename <nombre|id> --name <nuevo-nombre>
  archive <nombre|id>
  unarchive <nombre|id>
  delete <nombre|id> --confirm <nombre-canónico> [--force|--purge]
delete solo elimina proyectos vacíos (0 observaciones, skills, contextos, reglas y sesiones activas).
Si no está vacío devuelve project_not_empty; archiva o exporta, o purga con --confirm <nombre-canónico>
--force (transaccional, auditado y con tombstones de sync).`,
  mcp: `Uso: memorium mcp [--profile core|agent|admin] [--data-dir ruta]

Servidor MCP stdio (JSON-RPC por stdin/stdout). El perfil se elige con --profile
o MEMORIUM_PROFILE (por defecto agent). Perfiles: __PROFILE_NAMES__.
No escribe logs ni contenido en stdout; errores estructurados con code/message/remediation.
Tras actualizar Memorium y cambiar la lista de tools, reinicia el host MCP.`,
  hook: `Uso: memorium hook <host> <evento> [--data-dir ruta]

Runner nativo de hooks: lee un objeto JSON por stdin y escribe JSON por stdout.
Eventos: __HOOK_EVENTS__. Sin jq/curl/shell; fail-open (código 0 siempre,
continue=true) y nunca escribe contenido en logs. user-prompt hace priming de
skills aprobadas no privadas del proyecto (setting hook_priming_enabled, true
por defecto) sin persistir el prompt, y solo captura prompts si
MEMORIUM_HOOK_CAPTURE_PROMPTS=1 (opt-in explícito).`,
  skill: `Uso: memorium skill <subcomando> [opciones]
  create --name <n> --trigger <t> --steps "a|b" --checks "c|d" --why <w> [--summary <s>] [--scope project|private|team|global] [--project <n>] [--tags a,b]
  import <pack.json> [--project <n>] [--scope <ámbito>]
  update <id|prefijo> [--name] [--summary] [--trigger] [--steps] [--checks] [--why] [--anti-patterns] [--references] [--tags] [--reason] [--expected-version N]
  refresh <id> [--blocks why|trigger|steps|checks|details] [--trigger] [--steps] [--checks] [--why] [--anti-patterns] [--references] [--reason] [--expected-version N]
  get <id|slug> [--history [--history-limit N]]
  tree [--project <n> | --all-projects] [--scope <ámbito>] [--status <estado>]
  search [consulta] [--project <n> | --all-projects] [--scope <ámbito>] [--status <estado>] [--include-drafts] [--mode default|any|all] [--limit N] [--force-no-match]
  test <id> [--query <q>] [--queries "a|b"]
  outcome <id> <helped|not_helped|stale|passed|failed> --source <user_confirmed|agent_reported|inferred|ci> [--evidence <texto>] [--session <id>] [--host <host>] [--actor-key <k>]
  candidates [--dedupe-key <k> --evidence <texto>] [--decision drafted|dismissed] [--status offered|drafted|dismissed] [--project <n>]
  promote <id> [--scope project|team|global|private] [--approve] [--reason <motivo>]
  deprecate <id> [--reason <motivo>] [--archive]
  export-md <id|slug> [--out SKILL.md] [--include-private]
  import-md <SKILL.md> [--project <n>] [--scope <ámbito>] [--on-conflict error|skip]
  Las skills nacen en borrador; nunca aparecen en assist/search hasta aprobación explícita.
  import-md siempre crea un borrador; export-md redacta secretos y datos privados antes de escribir.
  Argumentos --steps/--checks/--anti-patterns/--references aceptan JSON array o lista separada por | o saltos de línea.`,
  ledger: `Uso: memorium ledger [--event-type <tipo>] [--entity-type <tipo>] [--entity-id <id>]
       [--skill <skl_id>] [--query-hash <sha256>] [--session <id>] [--actor <id>] [--limit N] [--data-dir ruta] [--json]

Explica activaciones (skill_load), búsquedas/no_match, outcomes y aprobaciones sin contenido en claro.`,
  stats: `Uso: memorium stats [--days N] [--project <nombre>] [--json] [--data-dir ruta]

Recibo de valor: tokens estimados inyectados por assist, baseline de volcado del corpus,
ahorro estimado, hit rates de búsqueda/assist, tasa de no_match, uso/outcomes por actor y
punto de equilibrio de captura por skill. Muestra siempre el tamaño de muestra y las
fórmulas; los agregados de equipo se suprimen con pocos actores activos mientras tu
rastro propio sigue visible. Solo local, nunca devuelve contenido de memorias ni prompts.`,
  settings: `Uso: memorium settings [--set '<json>'] [--data-dir ruta] [--json]

Muestra los ajustes versionados o aplica un override validado (fórmulas, semividas, umbrales de no_match, promoción).`,
  serve: `Uso: memorium serve [--host 127.0.0.1] [--port 8787] [--data-dir ruta] [--json]

Inicia el servidor selfhost Fastify con REST /api/v1, MCP Streamable HTTP /mcp,
UI mínima de login/sesión y /health. Variables: MEMORIUM_HOST, MEMORIUM_PORT,
MEMORIUM_DATA_DIR, MEMORIUM_CORS_ORIGINS, MEMORIUM_BODY_LIMIT_BYTES,
MEMORIUM_RATE_LIMIT_PER_MINUTE, MEMORIUM_COOKIE_SECURE (detrás de TLS),
MEMORIUM_AUTO_BOOTSTRAP=0 para desactivar el bootstrap automático en primer arranque.
En el primer arranque sin workspaces crea "default" (team) y escribe un token de
bootstrap de un solo uso en <data-dir>/bootstrap-token (0600, nunca en logs).
TLS: usa un reverse proxy (Caddy/Cloudflare Tunnel/Tailscale) delante; el bind
por defecto es loopback 127.0.0.1.`,
  dashboard: `Uso: memorium dashboard [--port 8788] [--host 127.0.0.1] [--open|--no-open]
       [--project <nombre>] [--workspace <slug>] [--no-auth] [--data-dir ruta] [--json]
       (también: memorium --dashboard [opciones])

Abre el dashboard integrado servido por el propio Fastify de MemoriuM con los
servicios reales de @memorium/core (RBAC, privacidad, aprobaciones, auditoría).
En loopback (127.0.0.1, localhost, ::1) emite automáticamente una sesión de UI
local con rol owner del workspace personal; --no-auth lo desactiva y exige
token de API o bootstrap. En un host no-loopback la autenticación local queda
desactivada siempre (se crea "default" con bootstrap-token si hace falta).
--open abre el navegador (por defecto en TTY interactivo); --no-open lo evita.
--json imprime {ok,data:{url,dashboard_url,host,port,local_auth,...}} y no abre
navegador. Ctrl+C detiene el servidor limpiamente. Puerto en uso devuelve error
estructurado con remediación (usa --port 0 para puerto efímero).
`,
  backup: `Uso: memorium backup [--out <archivo>] [--passphrase-file <fichero>] [--passphrase-stdin] [--data-dir ruta] [--json]

Snapshot consistente con la API de backup de SQLite (WAL) y lo cifra con AES-256-GCM
(clave derivada con scrypt) en un archivo .mrmbk + <archivo>.manifest.json (checksums).
La passphrase se toma de MEMORIUM_BACKUP_PASSPHRASE, MEMORIUM_BACKUP_PASSPHRASE_FILE,
--passphrase-file o --passphrase-stdin; JAMÁS por argv. Permisos 0700/0600.`,
  restore: `Uso: memorium restore <archivo.mrmbk> [--passphrase-file <fichero>] [--passphrase-stdin] [--data-dir ruta] [--json]

Verifica checksum del archivo y manifest, descifra, valida integridad/migraciones,
guarda la base actual como memorium.db.pre-restore-<ts> y restaura atómicamente.
La passphrase se toma de env/fichero/stdin, nunca por argv.`,
  workspace: `Uso: memorium workspace <create|list|bootstrap|settings> [opciones]
  create --slug <slug> --name <nombre> [--kind personal|team|org] [--owner-key <k>] [--owner-name <n>] [--no-bootstrap]
  list
  bootstrap [--workspace <slug>] [--actor-key <k>] [--expires-minutes N]
  settings --workspace <slug> --set '<json>'
Crea workspaces, emite tokens de bootstrap de un solo uso o actualiza settings (owner).`,
  membership: `Uso: memorium membership <add|list|remove> [opciones]
  add --workspace <slug> --actor-key <k> --role owner|approver|member|reader|metrics [--actor-name <n>] [--actor-kind user|agent|service]
  list [--workspace <slug>]
  remove --workspace <slug> --actor-key <k> | --actor-id <id>`,
  token: `Uso: memorium token <create|list|revoke> [opciones]
  create --workspace <slug> --actor-key <k> --role <rol> [--actor-name <n>] [--label <l>] [--expires-days N] [--expires-at ISO] [--scopes '<json>']
  list [--workspace <slug>]
  revoke [--workspace <slug>] --id <tok_id|prefix> | --prefix <prefijo>
El secreto mrm_<prefix>_<secret> se muestra UNA vez; en la base solo queda scrypt+sal.`,
  approval: `Uso: memorium approval list [--workspace <slug>] [--status pending|approved|rejected|cancelled] [--entity-type observation|skill] [--entity-id <id>] [--limit N]
       memorium approval decide <approval_id> --decision approve|reject [--reason <texto>] [--workspace <slug>]
Toda decisión queda en audit_log; aprobar una skill re-evalúa sus gates.`,
  privacy: `Uso: memorium privacy list [--workspace <slug>] [--status pending|redacted|kept|suppressed]
       memorium privacy scan <observation|skill> <entity_id> [--workspace <slug>]
       memorium privacy decide <review_id> --decision redact|keep|suppress [--reason <texto>] [--workspace <slug>]
Previsualización siempre redactada ítem por ítem; secretos bloquean duro (keep prohibido).`,
  automation: `Uso: memorium automation <status|inbox|run|policy> [opciones]
  status [--workspace <slug>] [--json]
  inbox [--workspace <slug>] [--queue q1,q2] [--project <n>] [--limit N] [--json]
  run [--workspace <slug>] [--queue q1,q2] [--dry-run] [--max-items N] [--loop] [--interval S] [--json]
  policy [--workspace <slug>] [--set '<json>'] [--json]
Política por workspace (workspaces.settings_json.automation), versionada y auditada. Modos por
categoría: auto|agent|human|off. Preajustes: personal (auto para rutinas seguras locales) y
conservative (equipo/selfhost: agente/humano para decisión). "run" ejecuta una pasada
determinista según la política; --dry-run previsualiza; --loop actúa como worker local hasta
SIGINT/SIGTERM con --interval segundos (por defecto 60). El servidor selfhost ejecuta
mantenimiento periódico con MEMORIUM_AUTOMATION_INTERVAL_SECONDS (60 por defecto; 0 desactiva).`,
  'forget-subject': `Uso: memorium forget-subject <subject> [--dry-run] [--workspace <slug>] [--data-dir ruta] [--json]

Purga observaciones, skills, prompts y evidencia de outcomes que contengan el sujeto.
El sujeto nunca se guarda en audit/ledger (solo su hash).`,
  audit: `Uso: memorium audit [--workspace <slug>] [--limit N] [--after-seq N] [--no-verify] [--data-dir ruta] [--json]

Lista el audit_log del workspace y verifica la cadena prev_hash/hash/payload_hash/seq.`,
  health: `Uso: memorium health [--workspace <slug>] [--data-dir ruta] [--json]

Salud real: DB accesible, migraciones, esquema, integridad, FKs, FTS5, cadena de audit,
sonda persistente de escritura en ledger y estado del backup reciente (degradado si falta).`,
  metrics: `Uso: memorium metrics [--days N] [--workspace <slug>] [--data-dir ruta] [--json]

Métricas agregadas de equipo: días UTC con <3 actores activos se suprimen sin cifras;
si hay días suprimidos se anulan totales y temas débiles. Nunca devuelve contenido.`,
  'project-context': `Uso: memorium project-context <get|list|save|import|delete> [opciones]
  import <plantilla.json> --project <n> [--name <n>] [--scope <ámbito>]
  get [--project <n>] [--scope project|team|global|private] [--history] [--history-limit N]
  list [--project <n>] [--all-projects]
  save --project <n> [--name <n>] [--scope ...] [--goals "a|b"] [--conventions ...] [--constraints ...] [--references ...] [--reason <r>] [--expected-version N]
  delete <ctx_id> [--reason <r>]
Presupuesto por defecto 4 KiB (project_context_max_bytes). En ámbito compartido nace draft hasta aprobación.`,
  decision: `Uso: memorium decision <subcomando> [opciones]
  create --if <situación> --then <acción> --action apply|ask|refresh [--priority N] [--if-tags a,b] [--project <n>] [--skill <id>] [--reason <r>]
  update <rul_id> [--if] [--then] [--action] [--priority] [--if-tags] [--skill] [--reason]
  rules [--project <n> | --all-projects] [--status draft|approved|deprecated] [--limit N]
  decide <rul_id> approve|deprecate [--reason <r>]  (o approve/deprecate como subcomando)
  evaluate <situación> [--tags a,b] [--project <n>]
  for <situación> [--project <n> | --all-projects] [--budget-bytes N] [--include-superseded] [--limit N]
  journal [--rule <id>] [--limit N]
Solo se evalúan reglas aprobadas; primera por prioridad gana, empate -> ask; cada evaluación queda en decision_journal.
"for" busca observaciones de decisión aprobadas y no privadas (type=decision) por situación,
cita id/título/revisión/updated_at, extrae aplicabilidad/alternativas si están guardadas y
devuelve enlaces de supersesión; las decisiones reemplazadas no se devuelven como vigentes
salvo que se pidan marcadas.`,
  judge: `Uso: memorium judge [<judgment_id>] --relation <tipo> --confidence 0..1 [--relation-id <rel_id>] [--source <obs_id> --target <obs_id>] [--reason <r>] [--evidence <e>]
       memorium judge compare <source> <target> --relation <tipo> --confidence 0..1 [--reason] [--evidence]
Tipos: related, compatible, scoped, conflicts_with, supersedes, not_conflict.
Confianza < 0.7 devuelve must_confirm; not_conflict suprime futuros candidatos.`,
  compare: `Uso: memorium compare <source_id> <target_id> --relation <tipo> --confidence 0..1 [--reason <r>] [--evidence <e>]`,
  conflicts: `Uso: memorium conflicts [--project <n> | --all-projects] [--include-not-conflict] [--limit N]`,
  consolidate: `Uso: memorium consolidate <source_id> <target_id> [--title <t>] [--content <texto|->] [--tags a,b] [--reason <r>] [--json]
       memorium consolidate <source_id> <target_id> ... --confirm --fingerprint <fp>
Sin --confirm solo previsualiza (no escribe). Confirmar exige repetir argumentos y fingerprint; si cambia el fingerprint, owner o revisión, devuelve nueva previsualización y no escribe. auditado.`,
  embeddings: `Uso: memorium embeddings <status|reindex> [--project <n> | --all-projects] [--force] [--json]
Proveedor local opt-in por ajustes: embedding_provider=none|ollama|openai-compatible, embedding_base_url, embedding_model. Desactivado por defecto; fallback léxico siempre operativo.`,
  obsidian: `Uso: memorium obsidian export --vault <ruta> [--project <n>] [--graph-config preserve|force|skip] [--on-human-edit preserve|force] [--include-archived]
       memorium obsidian index --vault <ruta> [--include-globs ...] [--exclude-globs ...] [--max-file-bytes N] [--max-files N] [--include-private]
       memorium obsidian search <consulta> [--limit N]
       memorium obsidian writeback --vault <ruta> --note <ruta_nota> [--reason <r>]
       memorium obsidian status [--vault <ruta>]
Solo escribe dentro de {vault}/memorium/; nunca toca archivos fuera del namespace ni exporta private/prompts/secretos.`,
  stuck: `Uso: memorium stuck [status|reset] [--data-dir ruta] [--json]
Muestra o limpia el estado local de señales de atascado del hook stuck-signal. Sin telemetría remota.`,
  goal: `Uso: memorium goal report [--outcome unmet|met] [--session <ses_id>] [--skill <id,id>] [--host <host>] [--data-dir ruta] [--json]

Registra una señal local de objetivo separada del éxito de la llamada a tools.
unmet escribe un evento goal_unmet en el ledger (sin contenido) y aplica un
outcome negativo not_helped a las skills afectadas (--skill o las primed/usadas
en la sesión). met se registra como reconocimiento sin penalización.`,
  eval: `Uso: memorium eval [--cases <archivo.json>] [--k N] [--json]

Evaluación determinista y offline sobre una base temporal efímera (nunca toca
tu directorio de datos real). Ejecuta el fixture versionado integrado o uno
personalizado e informa Recall@1, Recall@k (5 por defecto), MRR, tasa de falsos
positivos de abstención y tasa de fuga de sondas private/secreto/borrador.`,
  setup: `Uso: memorium setup [host] [--profile core|agent|admin] [--data-dir ruta]
       [--target-dir ruta] [--print] [--json]

Hosts: __SETUP_HOSTS__. Escribe la configuración MCP nativa del host de forma
idempotente en --target-dir (por defecto cwd): .mcp.json (generic/claude-code), .codex/config.toml
(TOML), opencode.json, .cursor/mcp.json, .gemini/settings.json o .windsurf/mcp_config.json.
"claude-code" añade además hooks SessionStart/PreCompact/SessionEnd/UserPromptSubmit/PostToolUse/SubagentStop.
Muestra plan/diff de cambios; si hay conflictos no modifica ningún archivo y lo reporta.
--print muestra el plan y el snippet sin escribir.`,
  sync: `Uso: memorium sync init [--dir .memorium-sync] [--data-dir ruta] [--json]
       memorium sync export [--dir .memorium-sync] [--include-prompts] [--json]
       memorium sync import [--dir .memorium-sync] [--json]      (alias: pull)
       memorium sync status [--dir .memorium-sync] [--verify] [--json]
       memorium sync conflicts [--status open] [--json]
       memorium sync resolve <conflict-id> --keep-local|--take-remote|--dismiss [--json]
       memorium sync queue [list|enqueue] [--target server] [--status pending] [--json]
       memorium sync push --url <url> [--token-file <f>] [--include-prompts] [--json]
       memorium sync server-pull --url <url> [--token-file <f>] [--since N] [--limit N] [--json]

Git: chunks inmutables chunks/<hash>.jsonl.gz + manifest.json append-only. Exporta solo
project/team aprobados no privados; --include-prompts exige política de workspace y audita.
Import valida hash/gzip/esquema, aplica por seq, es idempotente y registra conflictos.
Servidor: la cola offline persiste mutaciones (reintentos con backoff, orden por entidad)
y push/pull usan POST /api/v1/sync/push y GET /api/v1/sync/pull con server_seq y tombstones.
El token se lee de MEMORIUM_HTTP_TOKEN o --token-file, jamás de argv.`,
  migrate: `Uso: memorium migrate engram <engram-export.json> [--shadow] [--apply --confirm]
       [--shadow-dir <dir>] [--include-prompts] [--include-private] [--workspace <slug>] [--data-dir ruta] [--json]
       memorium migrate rollback <batch-id> [--data-dir ruta] [--json]
       memorium migrate batches [--workspace <slug>] [--limit N] [--data-dir ruta] [--json]

Consume solo el export JSON oficial de Engram (versiones 0.1.0/0.2.0), nunca su SQLite interno.
Por defecto ejecuta en sombra sobre una base temporal y no toca la instalación real. --apply
exige --confirm; prompts y privados se excluyen por defecto (opt-in auditado). Rollback elimina
las entidades insertadas por el batch conservando Engram y los proyectos/actores previos intactos.`,
  repair: `Uso: memorium repair [--dry-run|--confirm] [--data-dir ruta] [--json]

Previsualiza (por defecto) o aplica (--confirm) reparaciones seguras de sync: reencolar filas
offline fallidas/retry sin borrar contenido y limpiar estado rejected de chunks inmutables para
reimportar. No resuelve conflictos ni borra observaciones; queda auditado.`,
};

const EN_MAIN_HELP = (ctx: HelpContext): string => `Memorium ${ctx.version} — local-first operational memory for agents

Usage: memorium <command> [options]

Commands:
  init       Initializes the local database, workspace and settings
  doctor     Checks integrity, migrations, FTS and PRAGMAs
  save       Saves an observation (redacts and truncates before storing)
  search     Searches observations (accent-aware FTS5, best-complete-first mode)
  get        Gets an observation; --history shows paginated versions
  timeline   Lists recent observations with filters
  context    Builds context bounded by byte budget
  update     Updates an observation (snapshots the previous version)
  delete     Soft delete by default; --hard deletes permanently
  pin        Pins an observation natively (synced; sets pinned_at/pinned_by)
  unpin      Unpins an observation natively (synced; clears pinned_at/pinned_by)
  review     Lists reviews/drafts; --confirm/--approve/--archive act
  export     Exports versioned JSON (excludes private and prompts by default)
  import     Imports a versioned JSON export transactionally
  project    Projects: list|alias|aliases|alias-remove|rename|archive|unarchive|delete
  mcp        Serves MCP stdio (core|agent|admin profiles)
  hook       Native hook runner: memorium hook <host> <event> (JSON on stdin/stdout)
  setup      Idempotent MCP configuration (claude-code, generic, codex, opencode, ...)
  skill      Skills: create|update|refresh|get|tree|search|test|outcome|candidates|promote|deprecate|import-md|export-md
  ledger     Queries the append-only ledger (activations, no_match, outcomes, approvals)
  stats      Value receipt: estimated token savings, hit/no-match rates, skills, break-even
  settings   Shows or updates versioned settings (formulas, thresholds, budgets)
  serve      Selfhost Fastify server: REST /api/v1, MCP Streamable HTTP /mcp, UI and /health
  dashboard  Built-in loopback dashboard (or run as --dashboard); opens /dashboard
  backup     Consistent SQLite snapshot + AES-256-GCM encrypted file + manifest/checksum
  restore    Validates and restores an encrypted backup; applies pending migrations
  workspace  Workspaces: create|list|bootstrap|settings
  membership Memberships/RBAC: add|list|remove
  token      API tokens: create|list|revoke
  approval   Approval queue: list|decide
  privacy    Privacy reviews: list|scan|decide
  automation Work queue and automation: status|inbox|run|policy (run --loop as local worker)
  forget-subject  Purges entities related to an identifier (hash in audit)
  audit      Queries/verifies the audit_log chain
  health     Real health: DB, migrations, integrity, ledger, audit, backup
  metrics    Aggregate team metrics suppressing days with <3 active actors
  project-context  Versioned project contexts: get|list|save|delete
  decision   Decision rules (create|update|rules|decide|evaluate|journal) and decision router (for)
  judge      Judges relations (related|compatible|scoped|conflicts_with|supersedes|not_conflict)
  compare    Compares two observations and records a judged relation
  conflicts  Lists candidates and judged conflicts (not_conflict excluded)
  consolidate  Consolidates with preview + fingerprint + --confirm
  embeddings Local opt-in embeddings status/reindex (off by default)
  obsidian   Obsidian mirror: export|index|search|writeback|status --vault <path>
  stuck      Local state of hook stuck signals (no telemetry)
  goal       Records a local goal_unmet signal and penalizes affected skills (no content)
  eval       Deterministic offline retrieval evaluation (Recall@k, MRR, abstention, leaks)
  sync       Git chunk sync and server replication: init|export|import|pull|status|conflicts|resolve|queue|push|server-pull
  migrate    Engram migrator from the official JSON export: engram|rollback|batches
  repair     Preview/apply safe sync repairs (no content loss)

Global options:
  --data-dir <path>   Data directory (default MEMORIUM_DATA_DIR or ~/.memorium)
  --lang <en|es>      CLI output language (default: MEMORIUM_LANG, then system locale; non-es => en)
  --json              Structured JSON output {ok,data,meta} / {ok:false,error}
  -h, --help          Help (also: memorium help [command])
  --version           Shows the version

Examples:
  memorium init
  memorium dashboard --open
  memorium dashboard --port 8788 --no-open --json
  memorium save "Retry policy: exponential backoff, max 5 attempts"
  memorium save --title "Retry policy" --content "..." --type decision --topic-key auth/retries --tags auth,retries
  memorium search "retries" --project my-project
  memorium get obs_... --history
  memorium context --older-history --budget-bytes 8192
  memorium export --project my-project --out export.json
`;

const ES_MAIN_HELP = (ctx: HelpContext): string => `Memorium ${ctx.version} — memoria operativa local-first para agentes

Uso: memorium <comando> [opciones]

Comandos:
  init       Inicializa la base local, workspace y ajustes
  doctor     Comprueba integridad, migraciones, FTS y PRAGMAs
  save       Guarda una observación (redacta y trunca antes de almacenar)
  search     Busca observaciones (FTS5 con acentos y modo mejores-completas-primero)
  get        Obtiene una observación; --history muestra versiones paginadas
  timeline   Lista observaciones recientes con filtros
  context    Construye contexto acotado por presupuesto de bytes
  update     Actualiza una observación (snapshot de versión previa)
  delete     Soft delete por defecto; --hard borra definitivamente
  pin        Fija una observación de forma nativa (sincronizada; asigna pinned_at/pinned_by)
  unpin      Desfija una observación de forma nativa (sincronizada; limpia pinned_at/pinned_by)
  review     Lista revisiones/borradores; --confirm/--approve/--archive actúan
  export     Exporta JSON versionado (excluye private y prompts por defecto)
  import     Importa un export JSON versionado de forma transaccional
  project    Proyectos: list|alias|aliases|alias-remove|rename|archive|unarchive|delete
  mcp        Sirve MCP stdio (perfiles core|agent|admin)
  hook       Runner de hooks nativo: memorium hook <host> <evento> (JSON por stdin/stdout)
  setup      Configuración MCP idempotente (claude-code, generic, codex, opencode, ...)
  skill      Skills: create|update|refresh|get|tree|search|test|outcome|candidates|promote|deprecate|import-md|export-md
  ledger     Consulta el ledger append-only (activaciones, no_match, outcomes, aprobaciones)
  stats      Recibo de valor: ahorro estimado, hit/no_match, skills, punto de equilibrio
  settings   Muestra o actualiza ajustes versionados (fórmulas, umbrales, presupuestos)
  serve      Servidor selfhost Fastify: REST /api/v1, MCP Streamable HTTP /mcp, UI y /health
  dashboard  Dashboard local integrado en loopback (o invocable como --dashboard); abre /dashboard
  backup     Snapshot consistente SQLite + archivo cifrado AES-256-GCM + manifest/checksum
  restore    Valida y restaura un backup cifrado; aplica migraciones pendientes
  workspace  Workspaces: create|list|bootstrap|settings
  membership Memberships/RBAC: add|list|remove
  token      Tokens API: create|list|revoke
  approval   Cola de aprobaciones: list|decide
  privacy    Revisiones de privacidad: list|scan|decide
  automation Bandeja de trabajo y automatización: status|inbox|run|policy (run --loop como worker local)
  forget-subject  Purga entidades relacionadas por identificador (hash en audit)
  audit      Consulta/verifica la cadena de audit_log
  health     Salud real: DB, migraciones, integridad, ledger, audit, backup
  metrics    Métricas agregadas de equipo con supresión de días con <3 activos
  project-context  Contextos de proyecto versionados: get|list|save|delete
  decision   Reglas IF/THEN (create|update|rules|decide|evaluate|journal) y router (for)
  judge      Juzga relaciones (related|compatible|scoped|conflicts_with|supersedes|not_conflict)
  compare    Compara dos observaciones y registra una relación juzgada
  conflicts  Lista candidatos y conflictos juzgados (not_conflict excluido)
  consolidate  Consolida con previsualización + fingerprint + --confirm
  embeddings Estado/reindexado de embeddings locales opt-in (off por defecto)
  obsidian   Espejo Obsidian: export|index|search|writeback|status --vault <ruta>
  stuck      Estado local de señales de atascado de hooks (sin telemetría)
  goal       Registra una señal local goal_unmet y penaliza skills afectadas (sin contenido)
  eval       Evaluación determinista offline de recuperación (Recall@k, MRR, abstención, fugas)
  sync       Sync Git por chunks y replicación servidor: init|export|import|pull|status|conflicts|resolve|queue|push|server-pull
  migrate    Migrador Engram desde export JSON oficial: engram|rollback|batches
  repair     Previsualización/aplicación de reparaciones seguras de sync (sin pérdida de contenido)

Opciones globales:
  --data-dir <ruta>   Directorio de datos (por defecto MEMORIUM_DATA_DIR o ~/.memorium)
  --lang <en|es>      Idioma de la salida CLI (por defecto MEMORIUM_LANG y luego locale del sistema; no-es => en)
  --json              Salida JSON estructurada {ok,data,meta} / {ok:false,error}
  -h, --help          Ayuda (también: memorium help [comando])
  --version           Muestra la versión

Ejemplos:
  memorium init
  memorium dashboard --open
  memorium dashboard --port 8788 --no-open --json
  memorium save "Política de reintentos: backoff exponencial, máx 5 intentos"
  memorium save --title "Política de reintentos" --content "..." --type decision --topic-key auth/retries --tags auth,retries
  memorium search "reintentos" --project mi-proyecto
  memorium get obs_... --history
  memorium context --older-history --budget-bytes 8192
  memorium export --project mi-proyecto --out export.json
`;

function applyContext(template: string, ctx: HelpContext): string {
  return template
    .replaceAll('__OBSERVATION_TYPES__', ctx.observationTypes.join(', '))
    .replaceAll('__PROFILE_NAMES__', ctx.profileNames.join(', '))
    .replaceAll('__HOOK_EVENTS__', ctx.hookEvents.join(', '))
    .replaceAll('__SETUP_HOSTS__', ctx.setupHosts.join(', '));
}

export function mainHelp(lang: CliLang, ctx: HelpContext): string {
  return (lang === 'es' ? ES_MAIN_HELP : EN_MAIN_HELP)(ctx);
}

export function commandHelp(lang: CliLang, command: string, ctx: HelpContext): string | undefined {
  const table = lang === 'es' ? ES_COMMAND_HELP : EN_COMMAND_HELP;
  const template = table[command];
  return template === undefined ? undefined : applyContext(template, ctx);
}

const EN_LABELS = {
  outcomes: {
    created: 'created',
    updated: 'updated',
    deduplicated: 'duplicated (not inserted)',
  } as Record<string, string>,
  statuses: {
    draft: 'draft',
    approved: 'approved',
    archived: 'archived',
  } as Record<string, string>,
  scopes: {
    private: 'private',
    project: 'project',
    team: 'team',
    global: 'global',
  } as Record<string, string>,
  freshness: {
    fresh: 'fresh',
    needs_review: 'needs review',
    stale: 'stale',
  } as Record<string, string>,
  doctorChecks: {
    migrations: 'migrations',
    schema: 'schema',
    integrity: 'integrity',
    foreign_keys: 'foreign keys',
    fts: 'FTS5',
    pragmas: 'PRAGMAs',
    workspace: 'workspace/actor',
    audit_chain: 'audit chain',
    backup: 'backup',
    sync_queue: 'sync queue',
    sync_conflicts: 'sync conflicts',
    sync_state: 'sync state',
    sync_chunks: 'sync chunks',
    import_batches: 'import batches',
    sync_manifest: 'sync manifest',
  } as Record<string, string>,
};

const ES_LABELS = {
  outcomes: {
    created: 'creada',
    updated: 'actualizada',
    deduplicated: 'duplicada (sin insertar)',
  } as Record<string, string>,
  statuses: {
    draft: 'borrador',
    approved: 'aprobada',
    archived: 'archivada',
  } as Record<string, string>,
  scopes: {
    private: 'privado',
    project: 'proyecto',
    team: 'equipo',
    global: 'global',
  } as Record<string, string>,
  freshness: {
    fresh: 'fresca',
    needs_review: 'necesita revisión',
    stale: 'obsoleta',
  } as Record<string, string>,
  doctorChecks: {
    migrations: 'migraciones',
    schema: 'esquema',
    integrity: 'integridad',
    foreign_keys: 'claves foráneas',
    fts: 'FTS5',
    pragmas: 'PRAGMAs',
    workspace: 'workspace/actor',
    audit_chain: 'cadena de auditoría',
    backup: 'backup',
    sync_queue: 'cola de sync',
    sync_conflicts: 'conflictos de sync',
    sync_state: 'estado de sync',
    sync_chunks: 'chunks de sync',
    import_batches: 'batches de importación',
    sync_manifest: 'manifest de sync',
  } as Record<string, string>,
};

const EN_MESSAGES: CliMessages = {
  mainHelp: (ctx) => mainHelp('en', ctx),
  commandHelp: (command, ctx) => commandHelp('en', command, ctx),
  labels: {
    outcome: (value) => EN_LABELS.outcomes[value] ?? value,
    status: (value) => EN_LABELS.statuses[value] ?? value,
    scope: (value) => EN_LABELS.scopes[value] ?? value,
    freshness: (value) => EN_LABELS.freshness[value] ?? value,
    doctorCheck: (id) => EN_LABELS.doctorChecks[id] ?? id,
  },
  doctor: {
    healthy: (healthy) => `healthy: ${healthy ? 'yes' : 'no'}`,
    schema: (version) => `schema: v${version}`,
    check: (ok, label, detail) => `[${ok ? 'ok' : 'fail'}] ${label}: ${detail}`,
    counts: (counts) =>
      `counts: observations=${counts.observations ?? 0} versions=${counts.observation_versions ?? 0} projects=${counts.projects ?? 0} tags=${counts.tags ?? 0} prompts=${counts.prompts ?? 0} ledger=${counts.ledger_events ?? 0}`,
  },
  init: {
    initialized: (dir) => `Memorium initialized at ${dir}`,
    workspace: (slug, id) => `  workspace: ${slug} (${id})`,
    actor: (id) => `  actor: ${id}`,
    schema: (version) => `  schema: v${version}`,
    autoApprove: (value) => `  auto_approve_local: ${value}`,
    reviewWindows: (json) => `  review windows (days): ${json}`,
  },
  save: {
    observation: (id, outcome, project) =>
      `Observation ${id} ${outcome} in project "${project}".`,
    meta: (type, scope, status) => `  type: ${type} · scope: ${scope} · status: ${status}`,
    revisions: (revisions, duplicates) =>
      `  content revisions: ${revisions} · duplicates: ${duplicates}`,
    previous: (revision) => `  previous version saved: revision ${revision}`,
    duplicateOf: (id) => `  duplicate of: ${id}`,
    redaction: (privateTags, secrets) =>
      `  redaction: ${privateTags} private tag(s), ${secrets} secret(s)`,
    truncation: '  safe UTF-8 truncation applied (metadata saved)',
  },
  search: {
    results: (count, mode, project) => `Results: ${count} (mode: ${mode}, project: ${project})`,
    allProjects: 'all',
    noResults: 'No results (no_match).',
    complete: 'complete',
    partial: 'partial',
    pinned: 'pinned',
    warningPartial:
      'Warning: some matches are partial; use --mode all to require every term.',
    warningNoTerms: 'Warning: the query contains no letters or numbers.',
  },
  stats: {
    title: (project, days, from, to) =>
      `Value receipt · project=${project} · ${days} day(s) (${from} → ${to}, UTC)`,
    sample: (ownEvents, team) => `Sample: own events=${ownEvents} · team: ${team}`,
    ownHeader: () => 'Own trace (always visible):',
    assistLine: (calls, injected, baseline, saved, percent, hitRate, noMatches) =>
      `  assist: calls=${calls} injected_tokens=${injected} baseline_dump_tokens=${baseline} estimated_savings=${saved} (${percent.toFixed(1)}%) hit_rate=${hitRate} no_match=${noMatches}`,
    searchLine: (memoryHits, memoryMisses, skillHits, skillMisses, hitRate) =>
      `  search: memory hits=${memoryHits} misses=${memoryMisses} · skill hits=${skillHits} misses=${skillMisses} · combined_hit_rate=${hitRate}`,
    noMatchLine: (count, rate, reasons) =>
      `  no_match: events=${count} rate=${rate}${reasons ? ` reasons=${reasons}` : ''}`,
    skillsHeader: () => '  skills:',
    skillLine: (name, loads, outcomes, positive, breakEven) =>
      `    - ${name}: loads=${loads} outcomes=${outcomes} positive=${positive} break_even_reuses=${breakEven} (estimated)`,
    none: () => '  (no activity in the window)',
    teamHeader: () => 'Team (aggregated, no content):',
    teamSuppressed: (minActive) =>
      `  suppressed: fewer than ${minActive} active actors in the window; own trace stays visible.`,
    teamLine: (events, activeActors, assistCalls, saved, percent, hitRate) =>
      `  events=${events} active_actors=${activeActors} assist_calls=${assistCalls} estimated_savings=${saved} (${percent.toFixed(1)}%) assist_hit_rate=${hitRate}`,
    breakEvenHeader: () => 'Break-even estimate (explicit estimate, not measured model cost):',
    breakEvenLine: (name, totalCost, saving, breakEven, recovered) =>
      `  - ${name}: total_cost_tokens=${totalCost} saving_per_reuse_tokens=${saving} break_even_reuses=${breakEven} recovered=${recovered}`,
    basisHeader: () => 'Basis and formulas:',
    estimateNote: () => 'Token figures are estimates; counts are measured from the local ledger. No content is included.',
  },
  errors: {
    invalidCliArgs: 'Invalid CLI arguments.',
    runHelp: 'Run "memorium --help" or "memorium <command> --help" to see valid options.',
    runHelpList: 'Run "memorium --help" to list available commands.',
    optionRequiresString: (name) => `Option --${name} requires a string value.`,
    optionRequiresInteger: (name) => `Option --${name} must be an integer.`,
    provideWholeNumber: 'Provide a whole number.',
    invalidScope: 'Invalid scope option.',
    useScopes: 'Use one of: private, project, team, global.',
    invalidStatus: 'Invalid status option.',
    useStatuses: 'Use one of: draft, approved, archived, all.',
    invalidType: 'Invalid observation type option.',
    useTypes: (types) => `Use one of: ${types.join(', ')}.`,
    invalidOrigin: 'Invalid origin option.',
    useOrigins: (origins) => `Use one of: ${origins.join(', ')}.`,
    invalidMode: 'Invalid search mode option.',
    useModes: 'Use one of: default, any, all.',
    unknownHelpCommand: 'Unknown command.',
    unknownCommand: 'Unknown command.',
    notInitialized: 'Database has not been initialized.',
    notInitializedRemediation: 'Run "memorium init" first.',
    unexpectedPositional: (command) => `Unexpected positional argument for ${command}.`,
    missingTitle: 'Missing --title.',
    missingTitleRemediation:
      'Run "memorium save --title <title> --content <text|->" or "memorium save "<text>"".',
    missingContent: 'Missing --content.',
    missingContentRemediation:
      'Pass --content "<text>" or --content - to read from stdin, or pass a positional text.',
    emptyContent: 'Content must not be empty.',
    saveTooManyPositionals:
      'save accepts a single positional text (wrap multi-word text in quotes).',
    savePositionalConflict: 'Use either positional text or --content, not both.',
    missingQuery: 'Missing search query.',
    missingQueryRemediation: 'Run "memorium search \\"terms\\" --project <name>".',
    unsupportedLang: (raw) =>
      raw === ''
        ? 'Option --lang requires a value.'
        : `Unsupported --lang value "${raw}".`,
    unsupportedLangRemediation: 'Use --lang en or --lang es.',
    errorLabel: 'error',
    remediationLabel: 'remediation',
  },
};

const ES_MESSAGES: CliMessages = {
  mainHelp: (ctx) => mainHelp('es', ctx),
  commandHelp: (command, ctx) => commandHelp('es', command, ctx),
  labels: {
    outcome: (value) => ES_LABELS.outcomes[value] ?? value,
    status: (value) => ES_LABELS.statuses[value] ?? value,
    scope: (value) => ES_LABELS.scopes[value] ?? value,
    freshness: (value) => ES_LABELS.freshness[value] ?? value,
    doctorCheck: (id) => ES_LABELS.doctorChecks[id] ?? id,
  },
  doctor: {
    healthy: (healthy) => `sano: ${healthy ? 'sí' : 'no'}`,
    schema: (version) => `esquema: v${version}`,
    check: (ok, label, detail) => `[${ok ? 'ok' : 'fallo'}] ${label}: ${detail}`,
    counts: (counts) =>
      `recuentos: observaciones=${counts.observations ?? 0} versiones=${counts.observation_versions ?? 0} proyectos=${counts.projects ?? 0} etiquetas=${counts.tags ?? 0} prompts=${counts.prompts ?? 0} ledger=${counts.ledger_events ?? 0}`,
  },
  init: {
    initialized: (dir) => `Memorium inicializado en ${dir}`,
    workspace: (slug, id) => `  workspace: ${slug} (${id})`,
    actor: (id) => `  actor: ${id}`,
    schema: (version) => `  esquema: v${version}`,
    autoApprove: (value) => `  auto_approve_local: ${value}`,
    reviewWindows: (json) => `  ventanas de revisión (días): ${json}`,
  },
  save: {
    observation: (id, outcome, project) =>
      `Observación ${id} ${outcome} en proyecto "${project}".`,
    meta: (type, scope, status) =>
      `  tipo: ${type} · ámbito: ${scope} · estado: ${status}`,
    revisions: (revisions, duplicates) =>
      `  revisiones de contenido: ${revisions} · duplicados: ${duplicates}`,
    previous: (revision) => `  versión previa guardada: revisión ${revision}`,
    duplicateOf: (id) => `  duplicada de: ${id}`,
    redaction: (privateTags, secrets) =>
      `  redacción: ${privateTags} etiqueta(s) privada(s), ${secrets} secreto(s)`,
    truncation: '  truncado seguro UTF-8 aplicado (metadatos guardados)',
  },
  search: {
    results: (count, mode, project) =>
      `Resultados: ${count} (modo: ${mode}, proyecto: ${project})`,
    allProjects: 'todos',
    noResults: 'Sin resultados (no_match).',
    complete: 'completa',
    partial: 'parcial',
    pinned: 'fijada',
    warningPartial:
      'Aviso: algunas coincidencias son parciales; usa --mode all para exigir todos los términos.',
    warningNoTerms: 'Aviso: la consulta no contiene letras ni números.',
  },
  stats: {
    title: (project, days, from, to) =>
      `Recibo de valor · proyecto=${project} · ${days} día(s) (${from} → ${to}, UTC)`,
    sample: (ownEvents, team) => `Muestra: eventos propios=${ownEvents} · equipo: ${team}`,
    ownHeader: () => 'Tu rastro (siempre visible):',
    assistLine: (calls, injected, baseline, saved, percent, hitRate, noMatches) =>
      `  assist: llamadas=${calls} tokens_inyectados=${injected} baseline_volcado_tokens=${baseline} ahorro_estimado=${saved} (${percent.toFixed(1)}%) hit_rate=${hitRate} no_match=${noMatches}`,
    searchLine: (memoryHits, memoryMisses, skillHits, skillMisses, hitRate) =>
      `  búsqueda: memoria aciertos=${memoryHits} fallos=${memoryMisses} · skills aciertos=${skillHits} fallos=${skillMisses} · hit_rate_combinado=${hitRate}`,
    noMatchLine: (count, rate, reasons) =>
      `  no_match: eventos=${count} tasa=${rate}${reasons ? ` motivos=${reasons}` : ''}`,
    skillsHeader: () => '  skills:',
    skillLine: (name, loads, outcomes, positive, breakEven) =>
      `    - ${name}: cargas=${loads} outcomes=${outcomes} positivos=${positive} usos_break_even=${breakEven} (estimado)`,
    none: () => '  (sin actividad en la ventana)',
    teamHeader: () => 'Equipo (agregado, sin contenido):',
    teamSuppressed: (minActive) =>
      `  suprimido: menos de ${minActive} actores activos en la ventana; tu rastro propio sigue visible.`,
    teamLine: (events, activeActors, assistCalls, saved, percent, hitRate) =>
      `  eventos=${events} actores_activos=${activeActors} llamadas_assist=${assistCalls} ahorro_estimado=${saved} (${percent.toFixed(1)}%) hit_rate_assist=${hitRate}`,
    breakEvenHeader: () => 'Punto de equilibrio (estimación explícita, no coste medido del modelo):',
    breakEvenLine: (name, totalCost, saving, breakEven, recovered) =>
      `  - ${name}: coste_total_tokens=${totalCost} ahorro_por_uso_tokens=${saving} usos_break_even=${breakEven} recuperado=${recovered}`,
    basisHeader: () => 'Base de cálculo y fórmulas:',
    estimateNote: () => 'Las cifras de tokens son estimaciones; los recuentos se miden del ledger local. No incluye contenido.',
  },
  errors: {
    invalidCliArgs: 'Argumentos CLI inválidos.',
    runHelp:
      'Ejecuta "memorium --help" o "memorium <comando> --help" para ver opciones válidas.',
    runHelpList: 'Ejecuta "memorium --help" para listar los comandos disponibles.',
    optionRequiresString: (name) => `La opción --${name} requiere un valor de texto.`,
    optionRequiresInteger: (name) => `La opción --${name} debe ser un entero.`,
    provideWholeNumber: 'Indica un número entero.',
    invalidScope: 'Opción de ámbito inválida.',
    useScopes: 'Usa uno de: private, project, team, global.',
    invalidStatus: 'Opción de estado inválida.',
    useStatuses: 'Usa uno de: draft, approved, archived, all.',
    invalidType: 'Opción de tipo de observación inválida.',
    useTypes: (types) => `Usa uno de: ${types.join(', ')}.`,
    invalidOrigin: 'Opción de origen inválida.',
    useOrigins: (origins) => `Usa uno de: ${origins.join(', ')}.`,
    invalidMode: 'Opción de modo de búsqueda inválida.',
    useModes: 'Usa uno de: default, any, all.',
    unknownHelpCommand: 'Comando desconocido.',
    unknownCommand: 'Comando desconocido.',
    notInitialized: 'La base de datos no está inicializada.',
    notInitializedRemediation: 'Ejecuta "memorium init" primero.',
    unexpectedPositional: (command) => `Argumento posicional inesperado para ${command}.`,
    missingTitle: 'Falta --title.',
    missingTitleRemediation:
      'Ejecuta "memorium save --title <título> --content <texto|->" o "memorium save "<texto>""',
    missingContent: 'Falta --content.',
    missingContentRemediation:
      'Pasa --content "<texto>" o --content - para leer de stdin, o pasa un texto posicional.',
    emptyContent: 'El contenido no puede estar vacío.',
    saveTooManyPositionals:
      'save acepta un único texto posicional (entrecomilla el texto con espacios).',
    savePositionalConflict: 'Usa texto posicional o --content, no ambos.',
    missingQuery: 'Falta la consulta de búsqueda.',
    missingQueryRemediation: 'Ejecuta "memorium search \\"términos\\" --project <nombre>".',
    unsupportedLang: (raw) =>
      raw === ''
        ? 'La opción --lang requiere un valor.'
        : `Valor de --lang no soportado: "${raw}".`,
    unsupportedLangRemediation: 'Usa --lang en o --lang es.',
    errorLabel: 'error',
    remediationLabel: 'remediación',
  },
};

const MESSAGES: Record<CliLang, CliMessages> = {
  en: EN_MESSAGES,
  es: ES_MESSAGES,
};
