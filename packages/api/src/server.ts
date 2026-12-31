import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import Fastify, {
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
} from 'fastify';
import {
  appendAuditEntry,
  assertLocalDataDir,
  AutomationService,
  backupStatePath,
  checkMemoryHealth,
  createBackup,
  databasePathForDataDir,
  DEFAULT_SETTINGS,
  DEFAULT_WORKSPACE_SLUG,
  ensurePrivateDir,
  evaluateBackupHealth,
  ensurePrivateFile,
  generateBootstrapToken,
  GovernanceService,
  MEMORIUM_VERSION,
  MemoriumError,
  MemoryService,
  SqliteDatabase,
  SqliteRepository,
  toMemoriumError,
  applyRepair,
  listImportBatches,
  listOfflineQueue,
  listSyncConflicts,
  previewRepair,
  pullServerMutations,
  pushServerMutations,
  resolveSettings,
  resolveSyncConflict,
  rollbackImportBatch,
  runDeterministicAutomation,
  syncStatus,
  type AuthContext,
  type AutomationCategory,
  type DoctorCheck,
  type Role,
  type TokenScopes,
  type WorkAction,
  type WorkResolveInput,
  type WorkView,
} from '@memorium/core';
import {
  createMemoriumMcpServer,
  profileHasTool,
  type ProfileName,
} from '@memorium/mcp';
import type { Server as McpLowLevelServer } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { UI_CSS, UI_HTML, UI_JS } from './ui.js';
import { DASHBOARD_CSS, DASHBOARD_HTML, DASHBOARD_ICON, DASHBOARD_JS } from './dashboard/index.js';

export interface ServerConfig {
  host: string;
  port: number;
  dataDir: string;
  cookieSecure: boolean;
  corsOrigins: string[];
  bodyLimitBytes: number;
  rateLimitPerMinute: number;
  autoBootstrap: boolean;
  logRequests: boolean;
  trustProxy: boolean;
  /**
   * Sólo efectivo cuando `host` es loopback: habilita la emisión automática de una
   * sesión de UI local al servir `/dashboard` (modo `memorium dashboard`). Nunca
   * se acepta en bindings no-loopback.
   */
  dashboardLocalAuth: boolean;
  /** Workspace elegido por `memorium dashboard --workspace`; por defecto `personal`. */
  dashboardWorkspace?: string | undefined;
  /** Proyecto inicial elegido por `memorium dashboard --project`. */
  dashboardProject?: string | undefined;
  now?: (() => Date) | undefined;
  env?: Record<string, string | undefined>;
  automationIntervalSeconds: number;
}

export interface BuildServerOptions {
  dataDir: string;
  env?: Record<string, string | undefined>;
  host?: string;
  port?: number;
  cookieSecure?: boolean;
  corsOrigins?: string[];
  bodyLimitBytes?: number;
  rateLimitPerMinute?: number;
  autoBootstrap?: boolean;
  logRequests?: boolean;
  trustProxy?: boolean;
  dashboardLocalAuth?: boolean;
  dashboardWorkspace?: string;
  dashboardProject?: string;
  automationIntervalSeconds?: number;
  now?: (() => Date) | undefined;
}

export function isLoopbackHost(host: string): boolean {
  const normalized = host.trim().toLowerCase().replace(/^\[|\]$/g, '');
  return (
    normalized === 'localhost' ||
    normalized === '127.0.0.1' ||
    normalized === '::1' ||
    normalized === '::ffff:127.0.0.1'
  );
}

function isLoopbackIpv4(host: string): boolean {
  const match = /^127\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  return match !== null && match.slice(1).every((part) => Number(part) <= 255);
}

function isLoopbackAddress(address: string | undefined): boolean {
  if (!address) return false;
  let normalized = address.trim().toLowerCase();
  if (normalized.startsWith('::ffff:')) normalized = normalized.slice('::ffff:'.length);
  return (
    normalized === '::1' ||
    normalized === 'localhost' ||
    normalized === '0:0:0:0:0:0:0:1' ||
    isLoopbackIpv4(normalized)
  );
}

function hostHeaderIsLoopback(hostHeader: string | undefined): boolean {
  if (!hostHeader) return false;
  let host = hostHeader.trim().toLowerCase();
  if (host.startsWith('[')) {
    const end = host.indexOf(']');
    if (end <= 1) return false;
    const rest = host.slice(end + 1);
    if (rest !== '' && !/^:\d{1,5}$/.test(rest)) return false;
    host = host.slice(1, end);
  } else {
    const colon = host.indexOf(':');
    if (colon !== -1) {
      if (host.indexOf(':', colon + 1) !== -1) return false;
      const port = host.slice(colon + 1);
      if (!/^\d{1,5}$/.test(port) || Number(port) > 65535) return false;
      host = host.slice(0, colon);
    }
  }
  return (
    host === 'localhost' ||
    isLoopbackIpv4(host) ||
    host === '::1' ||
    host === '0:0:0:0:0:0:0:1'
  );
}

function splitQueryList(value: unknown): string[] {
  const parts = Array.isArray(value) ? value : [value];
  return parts
    .flatMap((part) => (typeof part === 'string' ? part.split(',') : []))
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

function hasForwardingHeaders(request: FastifyRequest): boolean {
  return (
    request.headers['x-forwarded-for'] !== undefined ||
    request.headers['x-forwarded-host'] !== undefined ||
    request.headers['x-forwarded-proto'] !== undefined ||
    request.headers['x-real-ip'] !== undefined ||
    request.headers.forwarded !== undefined
  );
}

function isCrossSiteRequest(request: FastifyRequest): boolean {
  const site = request.headers['sec-fetch-site'];
  return typeof site === 'string' && site.length > 0 && site !== 'none' && site !== 'same-origin';
}

function rateLimitKeyForRequest(request: FastifyRequest, trustProxy: boolean): string {
  if (!trustProxy) return request.raw.socket?.remoteAddress ?? request.ip;
  // Con trustProxy, el cliente puede anteponer entradas falsas a X-Forwarded-For.
  // La última entrada es la añadida por el proxy más cercano (o la real si sobrescribe).
  const forwarded = request.headers['x-forwarded-for'];
  if (typeof forwarded === 'string') {
    const parts = forwarded
      .split(',')
      .map((part) => part.trim())
      .filter((part) => part.length > 0);
    const rightmost = parts[parts.length - 1];
    if (rightmost) return rightmost;
  }
  return request.raw.socket?.remoteAddress ?? request.ip;
}

export interface HttpRouteDescriptor {
  method: string;
  url: string;
}

export interface MemoriumHttpServer {
  app: FastifyInstance;
  repo: SqliteRepository;
  close: () => Promise<void>;
  config: ServerConfig;
  bootstrapTokenFile: string | null;
  routes: HttpRouteDescriptor[];
}

interface McpHttpSession {
  transport: StreamableHTTPServerTransport;
  server: McpLowLevelServer;
  auth: AuthContext;
  created_at: number;
  last_seen_at: number;
}

const MAX_MCP_SESSIONS = 64;
const MCP_SESSION_TTL_MS = 30 * 60 * 1000;
const PUBLIC_HEALTH_CACHE_MS = 10_000;
const MAX_RATE_BUCKETS = 50_000;

const SECURITY_HEADERS: Record<string, string> = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'cross-origin-opener-policy': 'same-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  'content-security-policy':
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};

const MUTATING_TOOLS = new Set([
  'memory_save',
  'memory_update',
  'memory_pin',
  'memory_unpin',
  'memory_delete',
  'memory_review',
  'memory_session_start',
  'memory_session_end',
  'memory_session_summary',
  'memory_session_finalize',
  'memory_save_prompt',
  'memory_import',
  'memory_forget_subject',
  'skill_create',
  'skill_update',
  'skill_refresh',
  'skill_report_outcome',
  'skill_candidates',
  'skill_promote',
  'skill_deprecate',
  'skill_import_md',
  'approval_decide',
  'workspace_create',
  'workspace_update_settings',
  'workspace_bootstrap_token',
  'token_create',
  'token_revoke',
  'membership_add',
  'membership_remove',
  'project_context_save',
  'decision_evaluate',
  'memory_judge',
  'memory_compare',
  'memory_consolidate',
  'obsidian_export',
  'obsidian_index',
  'embeddings_reindex',
  'work_claim',
  'work_release',
  'work_resolve',
  'work_automation_run',
  'memory_project_archive',
  'memory_project_rename',
  'memory_project_delete',
]);

function resolveServerConfig(options: BuildServerOptions): ServerConfig {
  const env = options.env ?? process.env;
  const dataDir = path.resolve(options.dataDir);
  const publicUrl = env.MEMORIUM_PUBLIC_URL ?? '';
  const cookieSecure =
    options.cookieSecure ??
    (env.MEMORIUM_COOKIE_SECURE === '1' ||
      env.MEMORIUM_COOKIE_SECURE === 'true' ||
      publicUrl.startsWith('https://') ||
      env.MEMORIUM_TLS_PROXY === '1');
  const corsRaw = env.MEMORIUM_CORS_ORIGINS ?? '';
  const corsOrigins =
    options.corsOrigins ??
    corsRaw
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
  const bodyLimit =
    options.bodyLimitBytes ??
    (Number(env.MEMORIUM_BODY_LIMIT_BYTES) > 0 ? Number(env.MEMORIUM_BODY_LIMIT_BYTES) : 1_048_576);
  const rateLimit =
    options.rateLimitPerMinute ??
    (Number(env.MEMORIUM_RATE_LIMIT_PER_MINUTE) > 0 ? Number(env.MEMORIUM_RATE_LIMIT_PER_MINUTE) : 240);
  const host = options.host ?? env.MEMORIUM_HOST?.trim() ?? '127.0.0.1';
  const port =
    options.port ?? (Number(env.MEMORIUM_PORT) > 0 ? Number(env.MEMORIUM_PORT) : 8787);
  const autoBootstrap =
    options.autoBootstrap ?? env.MEMORIUM_AUTO_BOOTSTRAP !== '0';
  const dashboardLocalAuth = (options.dashboardLocalAuth ?? false) && isLoopbackHost(host);
  const dashboardWorkspace = options.dashboardWorkspace?.trim() || undefined;
  const dashboardProject = options.dashboardProject?.trim() || undefined;
  const automationIntervalRaw =
    options.automationIntervalSeconds !== undefined
      ? options.automationIntervalSeconds
      : env.MEMORIUM_AUTOMATION_INTERVAL_SECONDS !== undefined
        ? Number(env.MEMORIUM_AUTOMATION_INTERVAL_SECONDS)
        : 60;
  const automationIntervalSeconds =
    Number.isFinite(automationIntervalRaw) && automationIntervalRaw > 0
      ? automationIntervalRaw
      : 0;
  return {
    host,
    port,
    dataDir,
    cookieSecure,
    corsOrigins,
    bodyLimitBytes: bodyLimit,
    rateLimitPerMinute: rateLimit,
    autoBootstrap,
    logRequests: options.logRequests ?? false,
    trustProxy: options.trustProxy ?? env.MEMORIUM_TRUST_PROXY === '1',
    dashboardLocalAuth,
    ...(dashboardWorkspace !== undefined ? { dashboardWorkspace } : {}),
    ...(dashboardProject !== undefined ? { dashboardProject } : {}),
    automationIntervalSeconds,
    now: options.now,
    env,
  };
}

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    try {
      out[key] = decodeURIComponent(value);
    } catch {
      out[key] = value;
    }
  }
  return out;
}

function bearerToken(header: string | undefined): string | undefined {
  if (!header) return undefined;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match?.[1]?.trim();
}

function withoutWorkspaceId(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return {};
  const copy: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(body as Record<string, unknown>)) {
    // Server mode never trusts client-chosen workspace ids or host filesystem paths.
    if (key === 'workspace_id' || key === 'workspaceId' || key === 'cwd') continue;
    copy[key] = value;
  }
  return copy;
}

function pathInsideRoots(candidate: string, roots: readonly string[]): boolean {
  for (const root of roots) {
    const resolvedRoot = path.resolve(root);
    const prefix = resolvedRoot.endsWith(path.sep) ? resolvedRoot : `${resolvedRoot}${path.sep}`;
    if (candidate === resolvedRoot || candidate.startsWith(prefix)) return true;
  }
  return false;
}

function assertAllowedVaultPath(env: Record<string, string | undefined>, rawPath: string): string {
  const roots = (env.MEMORIUM_VAULT_ROOTS ?? '')
    .split(path.delimiter)
    .flatMap((piece) => piece.split(','))
    .map((piece) => piece.trim())
    .filter(Boolean);
  if (!rawPath) {
    throw new MemoriumError(
      'forbidden',
      'A vault_path inside MEMORIUM_VAULT_ROOTS is required on the server.',
      'Configure MEMORIUM_VAULT_ROOTS on the server host (path-delimiter separated) and pass a path inside one root.',
    );
  }
  if (roots.length === 0) {
    throw new MemoriumError(
      'forbidden',
      'Obsidian vault access is disabled on the server unless MEMORIUM_VAULT_ROOTS is configured.',
      'Set MEMORIUM_VAULT_ROOTS to an allowlisted vault directory on the server host.',
    );
  }
  const resolved = path.resolve(rawPath);
  let real = resolved;
  try {
    real = fs.realpathSync(resolved);
  } catch {
    // Non-existent export targets are validated by their resolved path.
  }
  const ok = pathInsideRoots(resolved, roots) && pathInsideRoots(real, roots);
  if (!ok) {
    throw new MemoriumError(
      'forbidden',
      'Vault path is outside the server allowlist.',
      'Use a path inside MEMORIUM_VAULT_ROOTS; request-supplied paths cannot escape it.',
      { allowed_roots_configured: roots.length },
    );
  }
  return resolved;
}

function assertAllowedSyncDir(
  env: Record<string, string | undefined>,
  dataDir: string,
  rawDir: string,
): string {
  const roots = [path.resolve(dataDir), ...(env.MEMORIUM_SYNC_DIR ? [path.resolve(env.MEMORIUM_SYNC_DIR)] : [])];
  const resolved = path.resolve(rawDir);
  let real = resolved;
  try {
    real = fs.realpathSync(resolved);
  } catch {
    // non-existent directories are checked by their resolved path
  }
  if (!pathInsideRoots(resolved, roots) && !pathInsideRoots(real, roots)) {
    throw new MemoriumError(
      'forbidden',
      'Sync directory is outside the server allowlist.',
      'Use MEMORIUM_SYNC_DIR or a directory inside MEMORIUM_DATA_DIR.',
    );
  }
  return resolved;
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}
function bool(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined;
}
function num(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}
function strArray(value: unknown): string[] | undefined {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
    ? (value as string[])
    : undefined;
}

function statusForError(error: MemoriumError): number {
  switch (error.code) {
    case 'invalid_argument':
    case 'project_required':
      return 400;
    case 'not_found':
      return 404;
    case 'forbidden':
    case 'scope_forbidden':
    case 'owner_mismatch':
    case 'approval_required':
      return 403;
    case 'token_revoked':
      return 401;
    case 'unauthorized':
      return 401;
    case 'privacy_blocked':
    case 'secret_detected':
      return 422;
    case 'budget_exceeded':
      return 413;
    case 'revision_conflict':
    case 'lease_conflict':
    case 'project_ambiguous':
    case 'project_not_empty':
    case 'session_already_ended':
    case 'sync_conflict':
    case 'gate_failed':
    case 'ambiguous_id':
      return 409;
    case 'migration_failed':
    case 'integrity_failed':
    case 'unavailable':
      return 503;
    case 'database_error':
      return 500;
    default:
      return 400;
  }
}

function cookieString(
  name: string,
  value: string,
  options: { httpOnly: boolean; secure: boolean; maxAgeSeconds: number },
): string {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    'SameSite=Lax',
    `Max-Age=${Math.max(0, Math.floor(options.maxAgeSeconds))}`,
    ...(options.httpOnly ? ['HttpOnly'] : []),
    ...(options.secure ? ['Secure'] : []),
  ];
  return parts.join('; ');
}

function mcpProfileForAuth(auth: AuthContext): ProfileName {
  if (auth.scopes.profile) return auth.scopes.profile;
  if (auth.role === 'owner' || auth.role === 'approver' || auth.role === 'metrics') return 'admin';
  return 'agent';
}

const MCP_OWNER_ONLY_TOOLS = new Set([
  'workspace_create',
  'workspace_update_settings',
  'workspace_bootstrap_token',
  'token_create',
  'token_list',
  'token_revoke',
  'membership_add',
  'membership_list',
  'membership_remove',
  'memory_import',
]);

const MCP_APPROVER_ONLY_TOOLS = new Set([
  'approval_list',
  'approval_decide',
  'privacy_review',
  'memory_forget_subject',
  'audit_log',
  'skill_deprecate',
  'memory_delete',
  'obsidian_export',
  'obsidian_index',
  'memory_consolidate',
  'memory_project_delete',
]);

const MCP_OWNER_OR_METRICS_TOOLS = new Set(['team_metrics']);

function authorizeMcpTool(auth: AuthContext, toolName: string, args: unknown): void {
  if (auth.scopes.tools && !auth.scopes.tools.includes(toolName)) {
    throw new MemoriumError(
      'forbidden',
      `Token scope does not allow tool "${toolName}".`,
      'Issue a token with this tool in scopes.tools or use another token.',
      { tool: toolName },
    );
  }
  if (auth.role === 'reader' && MUTATING_TOOLS.has(toolName)) {
    throw new MemoriumError(
      'forbidden',
      'Reader role cannot call mutating tools.',
      'Use a member/approver/owner token.',
      { role: auth.role, tool: toolName },
    );
  }
  if (auth.role === 'metrics') {
    const allowed = new Set(['memory_health', 'memory_doctor', 'memory_stats', 'team_metrics']);
    if (!allowed.has(toolName)) {
      throw new MemoriumError(
        'forbidden',
        'Metrics role can only call read-only health/metrics tools.',
        'Use a member/approver/owner token for memory operations.',
        { role: auth.role, tool: toolName },
      );
    }
  }
  if (toolName === 'privacy_review' && auth.role === 'reader') {
    throw new MemoriumError('forbidden', 'Reader role cannot scan or decide privacy reviews.', 'Use an approver/owner token.');
  }
  if (auth.role === 'member' && (MCP_OWNER_ONLY_TOOLS.has(toolName) || MCP_APPROVER_ONLY_TOOLS.has(toolName) || MCP_OWNER_OR_METRICS_TOOLS.has(toolName))) {
    throw new MemoriumError(
      'forbidden',
      `Member role cannot call admin tool "${toolName}".`,
      'Use an approver/owner token for governance/curation tools.',
      { role: auth.role, tool: toolName },
    );
  }
  if (auth.role === 'approver' && (MCP_OWNER_ONLY_TOOLS.has(toolName) || MCP_OWNER_OR_METRICS_TOOLS.has(toolName))) {
    throw new MemoriumError(
      'forbidden',
      `Approver role cannot call owner tool "${toolName}".`,
      'Use an owner token for workspace/token/membership administration.',
      { role: auth.role, tool: toolName },
    );
  }
  if (auth.scopes.projects && auth.scopes.projects.length > 0) {
    const record = args && typeof args === 'object' && !Array.isArray(args) ? (args as Record<string, unknown>) : {};
    const project = str(record.project);
    if (project && !auth.scopes.projects.includes(project)) {
      throw new MemoriumError(
        'forbidden',
        'Token project scope does not include this project.',
        `Allowed projects: ${auth.scopes.projects.join(', ')}.`,
        { project, allowed_projects: auth.scopes.projects },
      );
    }
    if (record.all_projects === true || record.allProjects === true) {
      throw new MemoriumError(
        'forbidden',
        'Token scoped to specific projects cannot query all projects.',
        'Pass an allowed project explicitly.',
      );
    }
  }
}

function assertHttpRole(allowed: readonly Role[], auth: AuthContext, action: string): void {
  if (!allowed.includes(auth.role)) {
    throw new MemoriumError(
      'forbidden',
      `Role "${auth.role}" is not allowed to ${action}.`,
      `Use an account with role: ${allowed.join(' or ')}.`,
      { role: auth.role, required: [...allowed] },
    );
  }
}

function assertProjectScope(auth: AuthContext, project: string | undefined, allProjects = false): void {
  if (!auth.scopes.projects || auth.scopes.projects.length === 0) return;
  if (allProjects) {
    throw new MemoriumError(
      'forbidden',
      'Token scoped to specific projects cannot query all projects.',
      'Pass an allowed project explicitly.',
    );
  }
  if (!project) {
    throw new MemoriumError(
      'forbidden',
      'Token is scoped to specific projects; pass project.',
      `Allowed projects: ${auth.scopes.projects.join(', ')}.`,
    );
  }
  if (!auth.scopes.projects.includes(project)) {
    throw new MemoriumError(
      'forbidden',
      'Token project scope does not include this project.',
      `Allowed projects: ${auth.scopes.projects.join(', ')}.`,
      { project, allowed_projects: auth.scopes.projects },
    );
  }
}

export function buildMemoriumServer(options: BuildServerOptions): MemoriumHttpServer {
  const config = resolveServerConfig(options);
  const env = config.env ?? process.env;
  const nowFn = config.now ?? (() => new Date());
  assertLocalDataDir(config.dataDir);
  ensurePrivateDir(config.dataDir);
  const dbPath = databasePathForDataDir(config.dataDir);
  const db = new SqliteDatabase(dbPath);
  ensurePrivateFile(dbPath);
  const repo = new SqliteRepository(db);

  let bootstrapTokenFile: string | null = null;
  if (config.autoBootstrap && repo.listWorkspaces().length === 0) {
    const governance = new GovernanceService({
      repository: repo,
      localAdmin: true,
      dataDir: config.dataDir,
      env,
      now: nowFn,
    });
    const created = governance.createWorkspace({
      slug: 'default',
      name: 'Default',
      kind: 'team',
      ownerKey: 'admin',
      ownerName: 'Workspace admin',
      bootstrap: true,
    });
    if (created.bootstrap_token) {
      bootstrapTokenFile = path.join(config.dataDir, 'bootstrap-token');
      fs.writeFileSync(bootstrapTokenFile, `${created.bootstrap_token}\n`, { mode: 0o600 });
      ensurePrivateFile(bootstrapTokenFile);
    }
  }

  const localDashboard = config.dashboardLocalAuth;
  if (
    localDashboard &&
    config.dashboardWorkspace !== undefined &&
    config.dashboardWorkspace !== DEFAULT_WORKSPACE_SLUG &&
    !repo.getWorkspaceBySlug(config.dashboardWorkspace)
  ) {
    db.close();
    throw new MemoriumError(
      'not_found',
      `Workspace "${config.dashboardWorkspace}" was not found.`,
      'Check the slug with "memorium workspace list" or start the dashboard without --workspace to use the local personal workspace.',
      { entity: 'workspace', workspace: config.dashboardWorkspace },
    );
  }
  const app = Fastify({
    logger: false,
    bodyLimit: config.bodyLimitBytes,
    trustProxy: config.trustProxy,
  });

  const routes: HttpRouteDescriptor[] = [];
  app.addHook('onRoute', (route) => {
    const methods = Array.isArray(route.method) ? route.method : [route.method];
    for (const method of methods) {
      routes.push({ method: method.toUpperCase(), url: route.url });
    }
  });

  const rateBuckets = new Map<string, number[]>();
  const mcpSessions = new Map<string, McpHttpSession>();
  let publicHealthCache: {
    at: number;
    report: ReturnType<typeof checkMemoryHealth>;
    backupMaxAgeHours: number | undefined;
  } | null = null;

  const makeGovernanceForAuth = (auth: AuthContext): GovernanceService =>
    new GovernanceService({
      repository: repo,
      auth,
      dataDir: config.dataDir,
      env,
      now: nowFn,
    });

  const makeWorkForAuth = (auth: AuthContext): AutomationService =>
    new AutomationService({
      repository: repo,
      workspaceId: auth.workspace.id,
      actorId: auth.actor.id,
      role: auth.role,
      localAdmin: false,
      authKind: auth.kind === 'session' ? 'session' : 'token',
      sharedTransport: !localDashboard,
      strictPrivacy: !localDashboard,
      allowedScopes: auth.scopes.scopes,
      allowedProjects: auth.scopes.projects,
      dataDir: config.dataDir,
      cwd: config.dataDir,
      env,
      now: nowFn,
    });

  const workViewForAuth = (auth: AuthContext): WorkView =>
    auth.kind === 'session' ? 'human' : 'agent';

  const makeServiceForAuth = (
    auth: AuthContext,
    approverMode = false,
    options: { ledgerSelfOnly?: boolean } = {},
  ): MemoryService =>
    new MemoryService({
      repository: repo,
      workspaceId: auth.workspace.id,
      actorId: auth.actor.id,
      cwd: config.dataDir,
      dataDir: config.dataDir,
      env,
      now: nowFn,
      // El dashboard local en loopback usa la semántica de dispositivo local
      // (private/prompts locales permitidos); serve/selfhost mantiene la política
      // de transporte compartido y privacidad estricta.
      sharedTransport: !localDashboard,
      strictPrivacy: !localDashboard,
      approverMode,
      ...(options.ledgerSelfOnly ? { ledgerSelfOnly: true } : {}),
      ...(auth.scopes.scopes ? { allowedScopes: auth.scopes.scopes } : {}),
      ...(auth.scopes.projects ? { allowedProjects: auth.scopes.projects } : {}),
      role: auth.role,
    });

  const resolveAuth = (request: FastifyRequest, mutating: boolean): AuthContext => {
    const cookies = parseCookies(request.headers.cookie);
    const auth = new GovernanceService({
      repository: repo,
      dataDir: config.dataDir,
      env,
      now: nowFn,
    }).resolveRequestAuth(
      {
        bearer: bearerToken(request.headers.authorization),
        sessionToken: cookies.memorium_session,
        csrf: typeof request.headers['x-memorium-csrf'] === 'string' ? request.headers['x-memorium-csrf'] : undefined,
      },
      { mutating },
    );
    return auth;
  };

  // Security headers, CORS allowlist, preflight and rate limit.
  app.addHook('onRequest', async (request, reply) => {
    for (const [key, value] of Object.entries(SECURITY_HEADERS)) reply.header(key, value);
    if (request.url.startsWith('/api/v1/')) reply.header('cache-control', 'no-store');
    // Anti DNS-rebinding para el dashboard local: sólo Host loopback.
    if (localDashboard && !hostHeaderIsLoopback(request.headers.host)) {
      return reply.code(403).send(
        new MemoriumError(
          'forbidden',
          'Local dashboard only accepts loopback Host headers.',
          'Open the dashboard via http://127.0.0.1:<port>/dashboard or http://localhost:<port>/dashboard.',
        ).toJSON(),
      );
    }
    const origin = request.headers.origin;
    if (origin && config.corsOrigins.includes(origin)) {
      reply.header('access-control-allow-origin', origin);
      reply.header('vary', 'Origin');
      reply.header('access-control-allow-credentials', 'true');
      reply.header('access-control-allow-methods', 'GET, POST, PATCH, DELETE, OPTIONS');
      reply.header('access-control-allow-headers', 'authorization, content-type, x-memorium-csrf');
    }
    if (request.method === 'OPTIONS') {
      if (origin && config.corsOrigins.includes(origin)) {
        return reply.code(204).send();
      }
      if (origin) {
        return reply.code(403).send({
          ok: false,
          error: { code: 'forbidden', message: 'Origin is not allowed.', remediation: 'Add it to MEMORIUM_CORS_ORIGINS.' },
        });
      }
      return reply.code(204).send();
    }
    // Public health is cached and probe-free; it stays exempt from the general API rate limit.
    if (request.url === '/health' || request.url.startsWith('/health?')) return;
    // Rate limit by socket/rightmost trusted-proxy address only; unverified Authorization headers must not mint buckets.
    const key = rateLimitKeyForRequest(request, config.trustProxy);
    const nowMs = Date.now();
    const windowStart = nowMs - 60_000;
    const bucket = (rateBuckets.get(key) ?? []).filter((ts) => ts > windowStart);
    if (bucket.length >= config.rateLimitPerMinute) {
      const retryAfter = Math.max(1, Math.ceil((bucket[0]! + 60_000 - nowMs) / 1000));
      reply.header('retry-after', String(retryAfter));
      return reply.code(429).send({
        ok: false,
        error: {
          code: 'rate_limited',
          message: 'Too many requests.',
          remediation: `Retry after ${retryAfter}s or raise MEMORIUM_RATE_LIMIT_PER_MINUTE.`,
          details: { retry_after_seconds: retryAfter },
        },
      });
    }
    bucket.push(nowMs);
    rateBuckets.set(key, bucket);
    if (rateBuckets.size > 10_000) {
      for (const [bucketKey, entries] of rateBuckets) {
        if (entries.every((ts) => ts <= windowStart)) rateBuckets.delete(bucketKey);
      }
    }
    while (rateBuckets.size > MAX_RATE_BUCKETS) {
      const first = rateBuckets.keys().next().value as string | undefined;
      if (!first) break;
      rateBuckets.delete(first);
    }
    return undefined;
  });

  if (config.logRequests) {
    app.addHook('onResponse', async (request, reply) => {
      const line = {
        ts: new Date().toISOString(),
        level: 'info',
        msg: 'http_request',
        method: request.method,
        route: request.routeOptions.url ?? request.url.split('?')[0],
        status: reply.statusCode,
        duration_ms: Math.round(reply.elapsedTime * 100) / 100,
      };
      process.stdout.write(`${JSON.stringify(line)}\n`);
    });
  }

  app.setErrorHandler((error, _request, reply) => {
    const err = toMemoriumError(error);
    const statusCode =
      typeof (error as { statusCode?: unknown }).statusCode === 'number'
        ? (error as { statusCode: number }).statusCode
        : statusForError(err);
    if (statusCode === 413 || (error as { code?: string }).code === 'FST_ERR_CTP_BODY_TOO_LARGE') {
      return reply.code(413).send(
        new MemoriumError(
          'budget_exceeded',
          'Request body exceeds the configured limit.',
          `Use a body up to ${config.bodyLimitBytes} bytes or raise MEMORIUM_BODY_LIMIT_BYTES.`,
          { limit_bytes: config.bodyLimitBytes },
        ).toJSON(),
      );
    }
    const rawCode = (error as { code?: string }).code ?? '';
    if (
      (err.code === 'database_error' && /JSON|body|content type/i.test(err.message)) ||
      rawCode.startsWith('FST_ERR_CTP_') ||
      error instanceof SyntaxError ||
      error instanceof RangeError
    ) {
      return reply.code(400).send(
        new MemoriumError(
          'invalid_argument',
          'Invalid request body.',
          'Send valid JSON with Content-Type: application/json within the body limit.',
        ).toJSON(),
      );
    }
    return reply.code(statusCode).send(err.toJSON());
  });

  app.setNotFoundHandler((_request, reply) =>
    reply.code(404).send(
      new MemoriumError('not_found', 'Route not found.', 'Check the /api/v1 endpoint path.').toJSON(),
    ),
  );

  // ── Public health & UI ──────────────────────────────────────────────────

  app.get('/health', async (_request, reply) => {
    // Public probe: DB/integrity/sync checks cached 10 s; backup freshness is re-evaluated per
    // request (cheap stat) so creating a backup flips degraded->ok immediately. The persistent
    // ledger write probe stays on the authenticated /api/v1/health only.
    const nowMs = Date.now();
    if (!publicHealthCache || nowMs - publicHealthCache.at >= PUBLIC_HEALTH_CACHE_MS) {
      const workspaces = repo.listWorkspaces();
      const workspaceId = workspaces[0]?.id;
      const backupMaxAgeHours = workspaceId
        ? ((JSON.parse(repo.getWorkspaceById(workspaceId)?.settings_json ?? '{}') as Record<string, unknown>).backup_max_age_hours as number | undefined)
        : undefined;
      const report = checkMemoryHealth({
        repository: repo,
        dataDir: config.dataDir,
        ...(workspaceId ? { workspaceId } : {}),
        profile: 'server',
        skipLedgerProbe: true,
        ...(backupMaxAgeHours !== undefined ? { backupMaxAgeHours } : {}),
        now: nowFn,
      });
      publicHealthCache = { at: nowMs, report, backupMaxAgeHours };
    }
    const cached = publicHealthCache;
    const backup = evaluateBackupHealth({
      dataDir: config.dataDir,
      ...(cached.backupMaxAgeHours !== undefined ? { maxAgeHours: cached.backupMaxAgeHours } : {}),
      now: nowFn(),
    });
    const checks = cached.report.checks.map((check) =>
      check.id === 'backup' ? { ...check, ok: backup.ok, detail: backup.detail } : check,
    );
    const criticalOk = checks.filter((check) => check.critical).every((check) => check.ok);
    const allOk = checks.every((check) => check.ok);
    const status: 'ok' | 'degraded' | 'unhealthy' = !criticalOk ? 'unhealthy' : allOk ? 'ok' : 'degraded';
    const data = {
      ...cached.report,
      healthy: criticalOk,
      status,
      checks,
      backup,
      checked_at: nowFn().toISOString(),
    };
    reply.code(criticalOk ? 200 : 503);
    return { ok: criticalOk, data };
  });

  const setSessionCookies = (
    reply: FastifyReply,
    issued: { session_token: string; csrf_token: string; expires_at: string },
  ): void => {
    const maxAge = Math.max(1, Math.floor((Date.parse(issued.expires_at) - nowFn().getTime()) / 1000));
    reply.header('set-cookie', [
      cookieString('memorium_session', issued.session_token, {
        httpOnly: true,
        secure: config.cookieSecure,
        maxAgeSeconds: maxAge,
      }),
      cookieString('memorium_csrf', issued.csrf_token, {
        httpOnly: false,
        secure: config.cookieSecure,
        maxAgeSeconds: maxAge,
      }),
    ]);
  };

  app.get('/', async (_request, reply) => {
    reply.type('text/html; charset=utf-8');
    return UI_HTML;
  });
  app.get('/ui.css', async (_request, reply) => {
    reply.type('text/css; charset=utf-8');
    return UI_CSS;
  });
  app.get('/ui.js', async (_request, reply) => {
    reply.type('application/javascript; charset=utf-8');
    return UI_JS;
  });

  // ── Integrated local dashboard ──────────────────────────────────────────

  let dashboardProjectPending = config.dashboardProject !== undefined;
  const serveDashboardHtml = async (request: FastifyRequest, reply: FastifyReply): Promise<string> => {
    const socketAddress = request.raw.socket?.remoteAddress;
    const requestIsLoopback =
      socketAddress !== undefined &&
      isLoopbackAddress(socketAddress) &&
      isLoopbackAddress(request.ip) &&
      !hasForwardingHeaders(request);
    if (localDashboard && requestIsLoopback && !isCrossSiteRequest(request)) {
      // Loopback únicamente (config.dashboardLocalAuth ya exige host loopback; el Host
      // y la dirección remota también deben ser loopback, sin cabeceras de proxy).
      // Emite una sesión real de UI — misma que bootstrap/login — si no hay una del
      // workspace configurado con rol owner; /api/v1/* pasa por el RBAC habitual.
      const cookies = parseCookies(request.headers.cookie);
      let existingAuth: AuthContext | null = null;
      if (cookies.memorium_session) {
        try {
          existingAuth = new GovernanceService({
            repository: repo,
            dataDir: config.dataDir,
            env,
            now: nowFn,
          }).resolveRequestAuth({ sessionToken: cookies.memorium_session }, { mutating: false });
        } catch {
          existingAuth = null;
        }
      }
      const desiredWorkspaceSlug =
        config.dashboardWorkspace ??
        (repo.getWorkspaceBySlug(DEFAULT_WORKSPACE_SLUG)?.slug ??
          repo.listWorkspaces()[0]?.slug ??
          DEFAULT_WORKSPACE_SLUG);
      const hasUsableSession =
        existingAuth !== null &&
        existingAuth.role === 'owner' &&
        existingAuth.workspace.slug === desiredWorkspaceSlug;
      if (!hasUsableSession) {
        const governance = new GovernanceService({
          repository: repo,
          localAdmin: true,
          dataDir: config.dataDir,
          env,
          now: nowFn,
        });
        const issued = governance.issueLocalDashboardSession({
          ...(config.dashboardWorkspace !== undefined ? { workspaceSlug: config.dashboardWorkspace } : {}),
        });
        setSessionCookies(reply, issued);
      }
    }
    if (dashboardProjectPending && config.dashboardProject) {
      // Fastify acumula cabeceras set-cookie por llamada; no reemplazar el array previo.
      reply.header(
        'set-cookie',
        cookieString('memorium_project', config.dashboardProject, {
          httpOnly: false,
          secure: config.cookieSecure,
          maxAgeSeconds: 3600,
        }),
      );
      dashboardProjectPending = false;
    }
    reply.header('cache-control', 'no-store');
    reply.type('text/html; charset=utf-8');
    return DASHBOARD_HTML;
  };
  app.get('/dashboard', serveDashboardHtml);
  app.get('/dashboard/', serveDashboardHtml);
  app.get('/dashboard.css', async (_request, reply) => {
    reply.header('cache-control', 'no-cache');
    reply.type('text/css; charset=utf-8');
    return DASHBOARD_CSS;
  });
  app.get('/dashboard.js', async (_request, reply) => {
    reply.header('cache-control', 'no-cache');
    reply.type('application/javascript; charset=utf-8');
    return DASHBOARD_JS;
  });
  app.get('/favicon.ico', async (_request, reply) => {
    reply.header('cache-control', 'no-cache');
    reply.type('image/svg+xml; charset=utf-8');
    return DASHBOARD_ICON;
  });

  // ── Auth ────────────────────────────────────────────────────────────────

  app.post('/api/v1/auth/bootstrap', async (request, reply) => {
    const body = withoutWorkspaceId(request.body);
    const token = str(body.token);
    if (!token) {
      throw new MemoriumError('invalid_argument', 'token is required.', 'Send {"token":"mboot_..."}');
    }
    const governance = new GovernanceService({
      repository: repo,
      dataDir: config.dataDir,
      env,
      now: nowFn,
    });
    const issued = governance.exchangeBootstrapToken(token);
    setSessionCookies(reply, issued);
    return {
      ok: true,
      data: {
        expires_at: issued.expires_at,
        csrf_token: issued.csrf_token,
        workspace: { id: issued.workspace_id, slug: issued.workspace_slug },
        actor: { id: issued.actor_id },
        role: issued.role,
      },
    };
  });

  app.post('/api/v1/auth/login', async (request, reply) => {
    const body = withoutWorkspaceId(request.body);
    const token = str(body.token);
    if (!token) {
      throw new MemoriumError('invalid_argument', 'token is required.', 'Send {"token":"mrm_..."}');
    }
    const governance = new GovernanceService({
      repository: repo,
      dataDir: config.dataDir,
      env,
      now: nowFn,
    });
    const issued = governance.exchangeApiTokenForSession(token);
    setSessionCookies(reply, issued);
    return {
      ok: true,
      data: {
        expires_at: issued.expires_at,
        csrf_token: issued.csrf_token,
        workspace: { id: issued.workspace_id, slug: issued.workspace_slug },
        actor: { id: issued.actor_id },
        role: issued.role,
      },
    };
  });

  app.post('/api/v1/auth/logout', async (request, reply) => {
    const cookies = parseCookies(request.headers.cookie);
    if (cookies.memorium_session) {
      resolveAuth(request, true);
      new GovernanceService({
        repository: repo,
        dataDir: config.dataDir,
        env,
        now: nowFn,
      }).logoutSession(cookies.memorium_session);
    }
    reply.header('set-cookie', [
      cookieString('memorium_session', '', { httpOnly: true, secure: config.cookieSecure, maxAgeSeconds: 0 }),
      cookieString('memorium_csrf', '', { httpOnly: false, secure: config.cookieSecure, maxAgeSeconds: 0 }),
    ]);
    return { ok: true, data: { logged_out: true } };
  });

  app.get('/api/v1/me', async (request) => {
    const auth = resolveAuth(request, false);
    const governance = makeGovernanceForAuth(auth);
    return { ok: true, data: governance.me() };
  });

  // ── Dashboard aggregate API (reuses real services/RBAC/privacy gates) ───

  app.get('/api/v1/dashboard/overview', async (request) => {
    const auth = resolveAuth(request, false);
    const query = request.query as Record<string, string | undefined>;
    if (query.project) assertProjectScope(auth, query.project, false);
    const allProjects =
      query.all_projects === 'true' ? true : query.all_projects === 'false' ? false : query.project === undefined;
    return {
      ok: true,
      data: makeServiceForAuth(auth).dashboardOverview({
        ...(query.project ? { project: query.project } : {}),
        allProjects,
        ...(query.days !== undefined ? { days: Number(query.days) } : {}),
      }),
    };
  });

  app.get('/api/v1/dashboard/observations', async (request) => {
    const auth = resolveAuth(request, false);
    const query = request.query as Record<string, string | undefined>;
    if (query.project) assertProjectScope(auth, query.project, false);
    const allProjects =
      query.all_projects === 'true' ? true : query.all_projects === 'false' ? false : query.project === undefined;
    const scopes = splitQueryList(query.scopes);
    const statuses = splitQueryList(query.statuses);
    return {
      ok: true,
      data: makeServiceForAuth(auth).browseObservations({
        ...(query.project ? { project: query.project } : {}),
        allProjects,
        ...(scopes && scopes.length > 0 ? { scopes: scopes as never } : {}),
        ...(query.type ? { type: query.type as never } : {}),
        ...(statuses && statuses.length > 0 ? { statuses: statuses as never } : {}),
        ...(query.tag ? { tag: query.tag } : {}),
        ...(query.freshness ? { freshness: query.freshness as never } : {}),
        ...(query.pinned === 'true' ? { pinned: true } : query.pinned === 'false' ? { pinned: false } : {}),
        ...(query.sort ? { sort: query.sort as never } : {}),
        ...(query.limit !== undefined ? { limit: Number(query.limit) } : {}),
        ...(query.offset !== undefined ? { offset: Number(query.offset) } : {}),
      }),
    };
  });

  app.get('/api/v1/dashboard/sessions', async (request) => {
    const auth = resolveAuth(request, false);
    const query = request.query as Record<string, string | undefined>;
    if (query.project) assertProjectScope(auth, query.project, false);
    const allProjects =
      query.all_projects === 'true' ? true : query.all_projects === 'false' ? false : query.project === undefined;
    return {
      ok: true,
      data: makeServiceForAuth(auth).dashboardSessions({
        ...(query.project ? { project: query.project } : {}),
        allProjects,
        ...(query.status ? { status: query.status as never } : {}),
        ...(query.limit !== undefined ? { limit: Number(query.limit) } : {}),
        ...(query.offset !== undefined ? { offset: Number(query.offset) } : {}),
      }),
    };
  });

  app.get('/api/v1/dashboard/sessions/:id', async (request) => {
    const auth = resolveAuth(request, false);
    const params = request.params as { id: string };
    const query = request.query as Record<string, string | undefined>;
    return {
      ok: true,
      data: makeServiceForAuth(auth).dashboardSession(params.id, {
        ...(query.limit !== undefined ? { limit: Number(query.limit) } : {}),
      }),
    };
  });

  app.get('/api/v1/dashboard/prompts', async (request) => {
    const auth = resolveAuth(request, false);
    assertHttpRole(['owner', 'approver'], auth, 'read prompts');
    const query = request.query as Record<string, string | undefined>;
    if (query.project) assertProjectScope(auth, query.project, false);
    const allProjects =
      query.all_projects === 'true' ? true : query.all_projects === 'false' ? false : query.project === undefined;
    return {
      ok: true,
      data: makeServiceForAuth(auth).dashboardPrompts({
        ...(query.project ? { project: query.project } : {}),
        allProjects,
        ...(query.limit !== undefined ? { limit: Number(query.limit) } : {}),
      }),
    };
  });

  app.delete('/api/v1/dashboard/prompts/:id', async (request) => {
    const auth = resolveAuth(request, true);
    assertHttpRole(['owner'], auth, 'delete prompts');
    const params = request.params as { id: string };
    return { ok: true, data: makeServiceForAuth(auth).deletePrompt(params.id) };
  });

  app.post('/api/v1/dashboard/backup', async (request) => {
    const auth = resolveAuth(request, true);
    assertHttpRole(['owner'], auth, 'create backups');
    const body = withoutWorkspaceId(request.body);
    const passphrase = typeof body.passphrase === 'string' ? body.passphrase : '';
    if (passphrase.length < 8 || passphrase.length > 1024) {
      throw new MemoriumError(
        'invalid_argument',
        'Backup passphrase must be between 8 and 1024 characters.',
        'Enter a passphrase of at least 8 characters; it is sent in the request body and never stored or logged.',
      );
    }
    const result = await createBackup({ dataDir: config.dataDir, passphrase, now: nowFn });
    const file = path.basename(result.file);
    const manifestFile = path.basename(result.manifest_file);
    appendAuditEntry(
      repo,
      {
        workspaceId: auth.workspace.id,
        actorId: auth.actor.id,
        action: 'backup.create',
        entityType: 'backup',
        entityId: file,
        payload: {
          file,
          encrypted_sha256: result.manifest.encrypted_sha256,
          database_sha256: result.manifest.database_sha256,
          sqlite_schema_version: result.manifest.sqlite_schema_version,
        },
        ts: nowFn().toISOString(),
      },
      nowFn().toISOString(),
    );
    return {
      ok: true,
      data: {
        file,
        manifest_file: manifestFile,
        created_at: result.manifest.created_at,
        algorithm: result.manifest.algorithm,
        kdf: result.manifest.kdf,
        sqlite_schema_version: result.manifest.sqlite_schema_version,
        database_sha256: result.manifest.database_sha256,
        encrypted_sha256: result.manifest.encrypted_sha256,
        bytes: result.manifest.bytes,
        verified_at: result.manifest.verified_at,
      },
    };
  });

  app.get('/api/v1/health', async (request, reply) => {
    const auth = resolveAuth(request, false);
    const governance = makeGovernanceForAuth(auth);
    const health = governance.health('server');
    reply.code(health.healthy ? 200 : 503);
    return { ok: health.healthy, data: health };
  });

  // ── Memory REST mirror ──────────────────────────────────────────────────

  const saveFromBody = async (service: MemoryService, raw: unknown) => {
    const body = withoutWorkspaceId(raw);
    return service.saveAsync({
      title: str(body.title) ?? '',
      content: str(body.content) ?? '',
      ...(str(body.type) !== undefined ? { type: str(body.type) as never } : {}),
      ...(str(body.scope) !== undefined ? { scope: str(body.scope) as never } : {}),
      ...(str(body.origin) !== undefined ? { origin: str(body.origin) as never } : {}),
      ...(str(body.topic_key) !== undefined ? { topicKey: str(body.topic_key) } : {}),
      ...(strArray(body.tags) !== undefined ? { tags: strArray(body.tags) } : {}),
      ...(str(body.project) !== undefined ? { project: str(body.project) } : {}),
      ...(str(body.cwd) !== undefined ? { cwd: str(body.cwd) } : {}),
      ...(str(body.language) !== undefined ? { language: str(body.language) } : {}),
      ...(str(body.client_request_id) !== undefined ? { clientRequestId: str(body.client_request_id) } : {}),
    });
  };

  app.post('/api/v1/observations', async (request) => {
    const auth = resolveAuth(request, true);
    assertHttpRole(['owner', 'approver', 'member'], auth, 'save observations');
    const service = makeServiceForAuth(auth);
    return { ok: true, data: await saveFromBody(service, request.body) };
  });

  app.get('/api/v1/observations', async (request) => {
    const auth = resolveAuth(request, false);
    const query = request.query as Record<string, string | undefined>;
    if (query.project) assertProjectScope(auth, query.project, false);
    const allProjects =
      query.all_projects === 'true' ? true : query.all_projects === 'false' ? false : query.project === undefined;
    const scopes = splitQueryList(query.scopes);
    const statuses = splitQueryList(query.statuses);
    return {
      ok: true,
      data: makeServiceForAuth(auth).browseObservations({
        ...(query.project ? { project: query.project } : {}),
        allProjects,
        ...(scopes && scopes.length > 0 ? { scopes: scopes as never } : {}),
        ...(query.type ? { type: query.type as never } : {}),
        ...(statuses && statuses.length > 0 ? { statuses: statuses as never } : {}),
        ...(query.tag ? { tag: query.tag } : {}),
        ...(query.freshness ? { freshness: query.freshness as never } : {}),
        ...(query.pinned === 'true' ? { pinned: true } : query.pinned === 'false' ? { pinned: false } : {}),
        ...(query.sort ? { sort: query.sort as never } : {}),
        ...(query.limit !== undefined ? { limit: Number(query.limit) } : {}),
        ...(query.offset !== undefined ? { offset: Number(query.offset) } : {}),
      }),
    };
  });

  app.get('/api/v1/observations/:id', async (request) => {
    const auth = resolveAuth(request, false);
    const params = request.params as { id: string };
    const query = request.query as Record<string, string | undefined>;
    const service = makeServiceForAuth(auth);
    return {
      ok: true,
      data: service.getObservation(params.id, {
        history: query.history === 'true' || query.history === '1',
        ...(query.history_limit ? { historyLimit: Number(query.history_limit) } : {}),
        ...(query.cursor ? { historyCursor: query.cursor } : {}),
        includeDeleted: query.include_deleted === 'true' || query.include_deleted === '1',
      }),
    };
  });

  app.patch('/api/v1/observations/:id', async (request) => {
    const auth = resolveAuth(request, true);
    assertHttpRole(['owner', 'approver', 'member'], auth, 'update observations');
    const params = request.params as { id: string };
    const body = withoutWorkspaceId(request.body);
    if (body.clear_topic_key === true && body.topic_key !== undefined && body.topic_key !== null) {
      throw new MemoriumError(
        'invalid_argument',
        'clear_topic_key cannot be combined with topic_key.',
        'Provide topic_key to set it, or clear_topic_key=true to remove it.',
      );
    }
    const service = makeServiceForAuth(auth);
    return {
      ok: true,
      data: service.updateObservation(params.id, {
        ...(str(body.title) !== undefined ? { title: str(body.title) } : {}),
        ...(str(body.content) !== undefined ? { content: str(body.content) } : {}),
        ...(str(body.type) !== undefined ? { type: str(body.type) as never } : {}),
        ...(str(body.scope) !== undefined ? { scope: str(body.scope) as never } : {}),
        ...(str(body.topic_key) !== undefined ? { topicKey: str(body.topic_key) } : {}),
        ...(body.clear_topic_key === true ? { topicKey: null } : {}),
        ...(strArray(body.tags) !== undefined ? { tags: strArray(body.tags) } : {}),
        ...(str(body.reason) !== undefined ? { reason: str(body.reason) } : {}),
        ...(num(body.expected_revision) !== undefined ? { expectedRevision: num(body.expected_revision) } : {}),
        ...(str(body.client_request_id) !== undefined ? { clientRequestId: str(body.client_request_id) } : {}),
      }),
    };
  });

  app.delete('/api/v1/observations/:id', async (request) => {
    const auth = resolveAuth(request, true);
    assertHttpRole(['owner', 'approver'], auth, 'delete observations');
    const params = request.params as { id: string };
    const query = request.query as Record<string, string | undefined>;
    const service = makeServiceForAuth(auth);
    return {
      ok: true,
      data: service.deleteObservation(params.id, { hard: query.hard === 'true' || query.hard === '1' }),
    };
  });

  app.post('/api/v1/observations/:id/pin', async (request) => {
    const auth = resolveAuth(request, true);
    assertHttpRole(['owner', 'approver', 'member'], auth, 'pin observations');
    const params = request.params as { id: string };
    const body = withoutWorkspaceId(request.body);
    if (typeof body.pinned !== 'boolean') {
      throw new MemoriumError(
        'invalid_argument',
        'pinned boolean is required.',
        'Send {"pinned":true} to pin or {"pinned":false} to unpin.',
      );
    }
    return {
      ok: true,
      data: makeServiceForAuth(auth).pinObservation(params.id, { pinned: body.pinned }),
    };
  });

  app.post('/api/v1/search', async (request) => {
    const auth = resolveAuth(request, false);
    const body = withoutWorkspaceId(request.body);
    const project = str(body.project);
    const allProjects = bool(body.all_projects) ?? false;
    assertProjectScope(auth, project, allProjects);
    const service = makeServiceForAuth(auth);
    return {
      ok: true,
      data: await service.searchAsync({
        query: str(body.query) ?? '',
        allProjects,
        mode: (str(body.mode) ?? 'default') as never,
        forceNoMatch: bool(body.force_no_match) ?? false,
        ...(project !== undefined ? { project } : {}),
        ...(str(body.cwd) !== undefined ? { cwd: str(body.cwd) } : {}),
        ...(strArray(body.scopes) !== undefined ? { scopes: strArray(body.scopes) as never } : {}),
        ...(str(body.type) !== undefined ? { type: str(body.type) as never } : {}),
        ...(strArray(body.statuses) !== undefined ? { statuses: strArray(body.statuses) as never } : {}),
        ...(bool(body.pinned) !== undefined ? { pinned: bool(body.pinned) } : {}),
        ...(num(body.limit) !== undefined ? { limit: num(body.limit) } : {}),
      }),
    };
  });

  app.post('/api/v1/assist', async (request) => {
    const auth = resolveAuth(request, false);
    const body = withoutWorkspaceId(request.body);
    const project = str(body.project);
    assertProjectScope(auth, project, false);
    const service = makeServiceForAuth(auth);
    return {
      ok: true,
      data: await service.assistAsync({
        kind: (str(body.kind) ?? 'start') as never,
        intent: str(body.intent),
        project,
        cwd: str(body.cwd),
        files: strArray(body.files) ?? [],
        compact: bool(body.compact) ?? false,
        forceNoMatch: bool(body.force_no_match) ?? false,
        ...(strArray(body.scopes) !== undefined ? { scopes: strArray(body.scopes) as never } : {}),
        ...(num(body.max_bytes) !== undefined ? { budgetBytes: num(body.max_bytes) } : {}),
      }),
    };
  });

  app.post('/api/v1/context', async (request) => {
    const auth = resolveAuth(request, false);
    const body = withoutWorkspaceId(request.body);
    const project = str(body.project);
    const allProjects = bool(body.all_projects) ?? false;
    assertProjectScope(auth, project, allProjects);
    const service = makeServiceForAuth(auth);
    return {
      ok: true,
      data: service.context({
        allProjects,
        compact: bool(body.compact) ?? false,
        olderHistory: bool(body.older_history) ?? false,
        ...(project !== undefined ? { project } : {}),
        ...(str(body.cwd) !== undefined ? { cwd: str(body.cwd) } : {}),
        ...(strArray(body.scopes) !== undefined ? { scopes: strArray(body.scopes) as never } : {}),
        ...(str(body.type) !== undefined ? { type: str(body.type) as never } : {}),
        ...(num(body.budget_bytes) !== undefined ? { budgetBytes: num(body.budget_bytes) } : {}),
        ...(num(body.limit) !== undefined ? { limit: num(body.limit) } : {}),
      }),
    };
  });

  app.get('/api/v1/timeline', async (request) => {
    const auth = resolveAuth(request, false);
    const query = request.query as Record<string, string | undefined>;
    const service = makeServiceForAuth(auth);
    return {
      ok: true,
      data: service.timeline({
        ...(query.project ? { project: query.project } : {}),
        allProjects: query.all_projects === 'true',
        ...(query.cwd ? { cwd: query.cwd } : {}),
        ...(query.scopes ? { scopes: query.scopes.split(',') as never } : {}),
        ...(query.type ? { type: query.type as never } : {}),
        ...(query.statuses ? { statuses: query.statuses.split(',') as never } : {}),
        ...(query.pinned === 'true' ? { pinned: true } : query.pinned === 'false' ? { pinned: false } : {}),
        ...(query.since ? { since: query.since } : {}),
        ...(query.until ? { until: query.until } : {}),
        ...(query.limit ? { limit: Number(query.limit) } : {}),
        ...(query.offset ? { offset: Number(query.offset) } : {}),
      }),
    };
  });

  app.get('/api/v1/projects', async (request) => {
    const auth = resolveAuth(request, false);
    const query = request.query as Record<string, string | undefined>;
    return {
      ok: true,
      data: makeServiceForAuth(auth).listProjects({
        includeArchived: query.include_archived === 'true' || query.include_archived === '1',
      }),
    };
  });

  app.get('/api/v1/projects/:id/aliases', async (request) => {
    const auth = resolveAuth(request, false);
    const params = request.params as { id: string };
    return { ok: true, data: makeServiceForAuth(auth).listProjectAliases(params.id) };
  });

  app.post('/api/v1/projects/aliases', async (request) => {
    const auth = resolveAuth(request, true);
    assertHttpRole(['owner', 'approver', 'member'], auth, 'add project aliases');
    const body = withoutWorkspaceId(request.body);
    return {
      ok: true,
      data: makeServiceForAuth(auth).addProjectAlias({
        project: str(body.project) ?? '',
        alias: str(body.alias) ?? '',
      }),
    };
  });

  app.delete('/api/v1/projects/:id/aliases', async (request) => {
    const auth = resolveAuth(request, true);
    assertHttpRole(['owner', 'approver', 'member'], auth, 'remove project aliases');
    const params = request.params as { id: string };
    const body = withoutWorkspaceId(request.body);
    return {
      ok: true,
      data: makeServiceForAuth(auth).removeProjectAlias(params.id, {
        alias: str(body.alias) ?? '',
      }),
    };
  });

  app.post('/api/v1/projects/:id/archive', async (request) => {
    const auth = resolveAuth(request, true);
    assertHttpRole(['owner', 'approver', 'member'], auth, 'archive projects');
    const params = request.params as { id: string };
    return {
      ok: true,
      data: makeServiceForAuth(auth).archiveProject(params.id, { archived: true }),
    };
  });

  app.post('/api/v1/projects/:id/unarchive', async (request) => {
    const auth = resolveAuth(request, true);
    assertHttpRole(['owner', 'approver', 'member'], auth, 'unarchive projects');
    const params = request.params as { id: string };
    return {
      ok: true,
      data: makeServiceForAuth(auth).archiveProject(params.id, { archived: false }),
    };
  });

  app.patch('/api/v1/projects/:id', async (request) => {
    const auth = resolveAuth(request, true);
    assertHttpRole(['owner', 'approver', 'member'], auth, 'rename projects');
    const params = request.params as { id: string };
    const body = withoutWorkspaceId(request.body);
    return {
      ok: true,
      data: makeServiceForAuth(auth).renameProject(params.id, {
        name: str(body.name) ?? '',
      }),
    };
  });

  app.delete('/api/v1/projects/:id', async (request) => {
    const auth = resolveAuth(request, true);
    assertHttpRole(['owner', 'approver'], auth, 'delete projects');
    const params = request.params as { id: string };
    const query = request.query as Record<string, string | undefined>;
    const force =
      query.force === 'true' || query.force === '1' || query.purge === 'true' || query.purge === '1';
    return {
      ok: true,
      data: makeServiceForAuth(auth).deleteProject(params.id, {
        confirm: query.confirm ?? '',
        force,
      }),
    };
  });

  app.post('/api/v1/sessions/start', async (request) => {
    const auth = resolveAuth(request, true);
    assertHttpRole(['owner', 'approver', 'member'], auth, 'start sessions');
    const body = withoutWorkspaceId(request.body);
    const service = makeServiceForAuth(auth);
    return {
      ok: true,
      data: service.sessionStart({
        ...(str(body.project) !== undefined ? { project: str(body.project) } : {}),
        ...(str(body.cwd) !== undefined ? { cwd: str(body.cwd) } : {}),
        ...(str(body.host) !== undefined ? { host: str(body.host) } : {}),
        ...(str(body.agent) !== undefined ? { agent: str(body.agent) } : {}),
        ...(str(body.directory) !== undefined ? { directory: str(body.directory) } : {}),
        resume: bool(body.resume) ?? false,
        ...(str(body.parent_session_id) !== undefined ? { parentSessionId: str(body.parent_session_id) } : {}),
        ...(num(body.lease_minutes) !== undefined ? { leaseMinutes: num(body.lease_minutes) } : {}),
        ...(str(body.client_request_id) !== undefined ? { clientRequestId: str(body.client_request_id) } : {}),
      }),
    };
  });

  app.post('/api/v1/sessions/end', async (request) => {
    const auth = resolveAuth(request, true);
    assertHttpRole(['owner', 'approver', 'member'], auth, 'end sessions');
    const body = withoutWorkspaceId(request.body);
    const service = makeServiceForAuth(auth);
    return {
      ok: true,
      data: service.sessionEnd({
        sessionId: str(body.session_id) ?? '',
        ...(str(body.reason) !== undefined ? { reason: str(body.reason) } : {}),
        ...(str(body.client_request_id) !== undefined ? { clientRequestId: str(body.client_request_id) } : {}),
      }),
    };
  });

  const summaryFromBody = (body: Record<string, unknown>) => ({
    sessionId: str(body.session_id) ?? '',
    ...(str(body.title) !== undefined ? { title: str(body.title) } : {}),
    ...(str(body.summary) !== undefined ? { summary: str(body.summary) } : {}),
    ...(str(body.goal) !== undefined ? { goal: str(body.goal) } : {}),
    ...(strArray(body.instructions) !== undefined ? { instructions: strArray(body.instructions) } : {}),
    ...(strArray(body.discoveries) !== undefined ? { discoveries: strArray(body.discoveries) } : {}),
    ...(strArray(body.accomplished) !== undefined ? { accomplished: strArray(body.accomplished) } : {}),
    ...(strArray(body.next_steps) !== undefined ? { nextSteps: strArray(body.next_steps) } : {}),
    ...(strArray(body.relevant_files) !== undefined ? { relevantFiles: strArray(body.relevant_files) } : {}),
    ...(str(body.client_request_id) !== undefined ? { clientRequestId: str(body.client_request_id) } : {}),
  });

  app.post('/api/v1/sessions/summary', async (request) => {
    const auth = resolveAuth(request, true);
    assertHttpRole(['owner', 'approver', 'member'], auth, 'summarize sessions');
    const body = withoutWorkspaceId(request.body);
    return { ok: true, data: makeServiceForAuth(auth).sessionSummary(summaryFromBody(body)) };
  });

  app.post('/api/v1/sessions/finalize', async (request) => {
    const auth = resolveAuth(request, true);
    assertHttpRole(['owner', 'approver', 'member'], auth, 'finalize sessions');
    const body = withoutWorkspaceId(request.body);
    return { ok: true, data: makeServiceForAuth(auth).sessionFinalize(summaryFromBody(body) as never) };
  });

  // Skills REST mirror.
  const skillCreateFromBody = (body: Record<string, unknown>) => ({
    name: str(body.name) ?? '',
    trigger: str(body.trigger) ?? '',
    steps: strArray(body.steps) ?? [],
    checks: strArray(body.checks) ?? [],
    why: str(body.why) ?? '',
    ...(str(body.slug) !== undefined ? { slug: str(body.slug) } : {}),
    ...(str(body.summary) !== undefined ? { summary: str(body.summary) } : {}),
    ...(strArray(body.anti_patterns) !== undefined ? { antiPatterns: strArray(body.anti_patterns) } : {}),
    ...(strArray(body.references) !== undefined ? { references: strArray(body.references) } : {}),
    ...(strArray(body.tags) !== undefined ? { tags: strArray(body.tags) } : {}),
    ...(str(body.scope) !== undefined ? { scope: str(body.scope) as never } : {}),
    ...(str(body.project) !== undefined ? { project: str(body.project) } : {}),
    ...(str(body.cwd) !== undefined ? { cwd: str(body.cwd) } : {}),
    ...(str(body.language) !== undefined ? { language: str(body.language) } : {}),
    ...(str(body.client_request_id) !== undefined ? { clientRequestId: str(body.client_request_id) } : {}),
  });

  app.post('/api/v1/skills', async (request) => {
    const auth = resolveAuth(request, true);
    assertHttpRole(['owner', 'approver', 'member'], auth, 'create skills');
    const body = withoutWorkspaceId(request.body);
    return { ok: true, data: makeServiceForAuth(auth).skillCreate(skillCreateFromBody(body)) };
  });

  app.get('/api/v1/skills/tree', async (request) => {
    const auth = resolveAuth(request, false);
    const query = request.query as Record<string, string | undefined>;
    assertProjectScope(auth, query.project, query.all_projects === 'true');
    return {
      ok: true,
      data: makeServiceForAuth(auth).skillTree({
        ...(query.project ? { project: query.project } : {}),
        ...(query.cwd ? { cwd: query.cwd } : {}),
        allProjects: query.all_projects === 'true',
        ...(query.scopes ? { scopes: query.scopes.split(',') as never } : {}),
        ...(query.statuses ? { statuses: query.statuses.split(',') as never } : {}),
      }),
    };
  });

  app.post('/api/v1/skills/import-md', async (request) => {
    const auth = resolveAuth(request, true);
    assertHttpRole(['owner', 'approver', 'member'], auth, 'import skills');
    const body = withoutWorkspaceId(request.body);
    return {
      ok: true,
      data: makeServiceForAuth(auth).skillImportMd(str(body.markdown) ?? '', {
        ...(str(body.project) !== undefined ? { project: str(body.project) } : {}),
        ...(str(body.cwd) !== undefined ? { cwd: str(body.cwd) } : {}),
        ...(str(body.scope) !== undefined ? { scope: str(body.scope) as never } : {}),
        ...(str(body.on_conflict) !== undefined ? { onConflict: str(body.on_conflict) as never } : {}),
        ...(str(body.client_request_id) !== undefined ? { clientRequestId: str(body.client_request_id) } : {}),
      }),
    };
  });

  app.get('/api/v1/skills', async (request) => {
    const auth = resolveAuth(request, false);
    const query = request.query as Record<string, string | undefined>;
    assertProjectScope(auth, query.project, query.all_projects === 'true');
    return {
      ok: true,
      data: makeServiceForAuth(auth).skillSearch({
        ...(query.query ? { query: query.query } : {}),
        ...(query.project ? { project: query.project } : {}),
        allProjects: query.all_projects === 'true',
        ...(query.cwd ? { cwd: query.cwd } : {}),
        ...(query.scopes ? { scopes: query.scopes.split(',') as never } : {}),
        ...(query.statuses ? { statuses: query.statuses.split(',') as never } : {}),
        includeDrafts: query.include_drafts === 'true',
        ...(query.mode ? { mode: query.mode as never } : {}),
        ...(query.limit ? { limit: Number(query.limit) } : {}),
        forceNoMatch: query.force_no_match === 'true',
      }),
    };
  });

  app.get('/api/v1/skills/:id/export-md', async (request) => {
    const auth = resolveAuth(request, false);
    const params = request.params as { id: string };
    const query = request.query as Record<string, string | undefined>;
    return {
      ok: true,
      data: makeServiceForAuth(auth).skillExportMd(params.id, {
        includePrivate: query.include_private === 'true',
      }),
    };
  });

  app.post('/api/v1/skills/:id/refresh', async (request) => {
    const auth = resolveAuth(request, true);
    assertHttpRole(['owner', 'approver', 'member'], auth, 'refresh skills');
    const params = request.params as { id: string };
    const body = withoutWorkspaceId(request.body);
    return {
      ok: true,
      data: makeServiceForAuth(auth).skillRefresh(params.id, {
        ...(strArray(body.blocks) !== undefined ? { blocks: strArray(body.blocks) as never } : {}),
        ...(str(body.trigger) !== undefined ? { trigger: str(body.trigger) } : {}),
        ...(strArray(body.steps) !== undefined ? { steps: strArray(body.steps) } : {}),
        ...(strArray(body.checks) !== undefined ? { checks: strArray(body.checks) } : {}),
        ...(str(body.why) !== undefined ? { why: str(body.why) } : {}),
        ...(strArray(body.anti_patterns) !== undefined ? { antiPatterns: strArray(body.anti_patterns) } : {}),
        ...(strArray(body.references) !== undefined ? { references: strArray(body.references) } : {}),
        ...(str(body.reason) !== undefined ? { reason: str(body.reason) } : {}),
        ...(num(body.expected_version) !== undefined ? { expectedVersion: num(body.expected_version) } : {}),
        ...(str(body.client_request_id) !== undefined ? { clientRequestId: str(body.client_request_id) } : {}),
      }),
    };
  });

  app.get('/api/v1/skills/:id', async (request) => {
    const auth = resolveAuth(request, false);
    const params = request.params as { id: string };
    const query = request.query as Record<string, string | undefined>;
    return {
      ok: true,
      data: makeServiceForAuth(auth).skillGet(params.id, {
        history: query.history === 'true',
        ...(query.history_limit ? { historyLimit: Number(query.history_limit) } : {}),
      }),
    };
  });

  app.patch('/api/v1/skills/:id', async (request) => {
    const auth = resolveAuth(request, true);
    assertHttpRole(['owner', 'approver', 'member'], auth, 'update skills');
    const params = request.params as { id: string };
    const body = withoutWorkspaceId(request.body);
    return {
      ok: true,
      data: makeServiceForAuth(auth).skillUpdate(params.id, {
        ...(str(body.name) !== undefined ? { name: str(body.name) } : {}),
        ...(str(body.summary) !== undefined ? { summary: str(body.summary) } : {}),
        ...(str(body.trigger) !== undefined ? { trigger: str(body.trigger) } : {}),
        ...(strArray(body.steps) !== undefined ? { steps: strArray(body.steps) } : {}),
        ...(strArray(body.checks) !== undefined ? { checks: strArray(body.checks) } : {}),
        ...(str(body.why) !== undefined ? { why: str(body.why) } : {}),
        ...(strArray(body.anti_patterns) !== undefined ? { antiPatterns: strArray(body.anti_patterns) } : {}),
        ...(strArray(body.references) !== undefined ? { references: strArray(body.references) } : {}),
        ...(strArray(body.tags) !== undefined ? { tags: strArray(body.tags) } : {}),
        ...(str(body.reason) !== undefined ? { reason: str(body.reason) } : {}),
        ...(num(body.expected_version) !== undefined ? { expectedVersion: num(body.expected_version) } : {}),
        ...(str(body.client_request_id) !== undefined ? { clientRequestId: str(body.client_request_id) } : {}),
      }),
    };
  });

  app.post('/api/v1/skills/:id/test', async (request) => {
    const auth = resolveAuth(request, false);
    const params = request.params as { id: string };
    const body = withoutWorkspaceId(request.body);
    return {
      ok: true,
      data: makeServiceForAuth(auth).skillTest(params.id, {
        ...(str(body.query) !== undefined ? { query: str(body.query) } : {}),
        ...(strArray(body.queries) !== undefined ? { queries: strArray(body.queries) } : {}),
      }),
    };
  });

  app.post('/api/v1/skills/:id/outcomes', async (request) => {
    const auth = resolveAuth(request, true);
    assertHttpRole(['owner', 'approver', 'member'], auth, 'report skill outcomes');
    const params = request.params as { id: string };
    const body = withoutWorkspaceId(request.body);
    return {
      ok: true,
      data: makeServiceForAuth(auth).skillReportOutcome(params.id, {
        outcome: (str(body.outcome) ?? 'helped') as never,
        source: (str(body.source) ?? 'agent_reported') as never,
        ...(str(body.evidence) !== undefined ? { evidence: str(body.evidence) } : {}),
        ...(str(body.session_id) !== undefined ? { sessionId: str(body.session_id) } : {}),
        ...(str(body.host) !== undefined ? { host: str(body.host) } : {}),
        ...(num(body.skill_version) !== undefined ? { skillVersion: num(body.skill_version) } : {}),
        ...(str(body.actor_key) !== undefined ? { actorKey: str(body.actor_key) } : {}),
        ...(str(body.client_request_id) !== undefined ? { clientRequestId: str(body.client_request_id) } : {}),
      }),
    };
  });

  app.post('/api/v1/skills/:id/promote', async (request) => {
    const auth = resolveAuth(request, true);
    assertHttpRole(['owner', 'approver'], auth, 'promote skills');
    const params = request.params as { id: string };
    const body = withoutWorkspaceId(request.body);
    return {
      ok: true,
      data: makeServiceForAuth(auth).skillPromote(params.id, {
        approve: bool(body.approve) ?? false,
        ...(str(body.target_scope) !== undefined ? { targetScope: str(body.target_scope) as never } : {}),
        ...(str(body.reason) !== undefined ? { reason: str(body.reason) } : {}),
        ...(str(body.client_request_id) !== undefined ? { clientRequestId: str(body.client_request_id) } : {}),
      }),
    };
  });

  app.post('/api/v1/skills/:id/deprecate', async (request) => {
    const auth = resolveAuth(request, true);
    assertHttpRole(['owner', 'approver'], auth, 'deprecate skills');
    const params = request.params as { id: string };
    const body = withoutWorkspaceId(request.body);
    return {
      ok: true,
      data: makeServiceForAuth(auth).skillDeprecate(params.id, {
        archive: bool(body.archive) ?? false,
        ...(str(body.reason) !== undefined ? { reason: str(body.reason) } : {}),
        ...(str(body.client_request_id) !== undefined ? { clientRequestId: str(body.client_request_id) } : {}),
      }),
    };
  });

  app.get('/api/v1/skills-candidates', async (request) => {
    const auth = resolveAuth(request, false);
    const query = request.query as Record<string, string | undefined>;
    return {
      ok: true,
      data: makeServiceForAuth(auth).skillCandidates({
        ...(query.project ? { project: query.project } : {}),
        ...(query.cwd ? { cwd: query.cwd } : {}),
        ...(query.status ? { status: query.status as never } : {}),
        ...(query.limit ? { limit: Number(query.limit) } : {}),
      }),
    };
  });

  app.post('/api/v1/skills-candidates', async (request) => {
    const auth = resolveAuth(request, true);
    assertHttpRole(['owner', 'approver', 'member'], auth, 'offer skill candidates');
    const body = withoutWorkspaceId(request.body);
    return {
      ok: true,
      data: makeServiceForAuth(auth).skillCandidates({
        ...(str(body.project) !== undefined ? { project: str(body.project) } : {}),
        ...(str(body.cwd) !== undefined ? { cwd: str(body.cwd) } : {}),
        ...(str(body.status) !== undefined ? { status: str(body.status) as never } : {}),
        ...(num(body.limit) !== undefined ? { limit: num(body.limit) } : {}),
        ...(str(body.dedupe_key) !== undefined ? { dedupeKey: str(body.dedupe_key) } : {}),
        ...(body.evidence !== undefined ? { evidence: body.evidence as never } : {}),
        ...(str(body.decision) !== undefined ? { decision: str(body.decision) as never } : {}),
        ...(str(body.client_request_id) !== undefined ? { clientRequestId: str(body.client_request_id) } : {}),
      }),
    };
  });

  app.get('/api/v1/ledger', async (request) => {
    const auth = resolveAuth(request, false);
    assertHttpRole(['owner', 'approver'], auth, 'read ledger');
    const query = request.query as Record<string, string | undefined>;
    return {
      ok: true,
      data: makeServiceForAuth(auth).ledger({
        ...(query.limit ? { limit: Number(query.limit) } : {}),
        ...(query.event_type ? { eventType: query.event_type } : {}),
        ...(query.entity_type ? { entityType: query.entity_type } : {}),
        ...(query.entity_id ? { entityId: query.entity_id } : {}),
        ...(query.skill_id ? { skillId: query.skill_id } : {}),
        ...(query.query_hash ? { queryHash: query.query_hash } : {}),
        ...(query.session_id ? { sessionId: query.session_id } : {}),
        ...(query.actor_id ? { actorId: query.actor_id } : {}),
      }),
    };
  });

  app.get('/api/v1/stats', async (request) => {
    const auth = resolveAuth(request, false);
    const service = makeServiceForAuth(auth);
    return {
      ok: true,
      data: {
        ...service.stats(),
        measured: true,
        basis: 'Counts measured from SQLite tables and ledger_events; no content included.',
      },
    };
  });

  app.get('/api/v1/value-receipt', async (request) => {
    const auth = resolveAuth(request, false);
    const query = request.query as Record<string, string | undefined>;
    if (query.project) assertProjectScope(auth, query.project, false);
    return {
      ok: true,
      data: makeServiceForAuth(auth).valueReceipt({
        ...(query.days ? { days: Number(query.days) } : {}),
        ...(query.project ? { project: query.project } : {}),
        allProjects: query.all_projects === 'true',
      }),
    };
  });

  app.get('/api/v1/export', async (request) => {
    const auth = resolveAuth(request, false);
    assertHttpRole(['owner', 'approver'], auth, 'export');
    const query = request.query as Record<string, string | undefined>;
    return {
      ok: true,
      data: makeServiceForAuth(auth).exportData({
        ...(query.project ? { project: query.project } : {}),
        ...(query.scope ? { scope: query.scope as never } : {}),
        includePrompts: query.include_prompts === 'true',
        includeDrafts: query.include_drafts === 'true',
        includeArchived: query.include_archived === 'true',
      }),
    };
  });

  app.post('/api/v1/import', async (request) => {
    const auth = resolveAuth(request, true);
    assertHttpRole(['owner'], auth, 'import');
    const body = withoutWorkspaceId(request.body);
    return { ok: true, data: makeServiceForAuth(auth).importData(body.payload ?? body) };
  });

  // Server replication: monotonic workspace server_seq, idempotent mutations, tombstones and conflicts.
  app.get('/api/v1/sync/pull', async (request) => {
    const auth = resolveAuth(request, false);
    assertHttpRole(['owner', 'approver', 'member', 'reader'], auth, 'pull sync mutations');
    const query = request.query as Record<string, string | undefined>;
    const settings = resolveSettings(auth.workspace.settings_json, auth.workspace.kind);
    const sinceRaw = query.since;
    const since = sinceRaw && /^\d+$/.test(sinceRaw) ? Number(sinceRaw) : 0;
    const limitRaw = query.limit;
    const limit = limitRaw && /^\d+$/.test(limitRaw) ? Number(limitRaw) : 100;
    const includePrompts =
      query.include_prompts === 'true' && settings.shared_transport_allow_prompts;
    const nowIso = nowFn().toISOString();
    const result = pullServerMutations({
      repo,
      workspaceId: auth.workspace.id,
      since,
      limit,
      allowedScopes: auth.scopes.scopes ?? null,
      allowedProjects: auth.scopes.projects ?? null,
      includePrompts,
      settings,
      now: nowIso,
    });
    if (includePrompts) {
      appendAuditEntry(
        repo,
        {
          workspaceId: auth.workspace.id,
          actorId: auth.actor.id,
          action: 'sync.pull_prompts',
          entityType: 'workspace',
          entityId: auth.workspace.id,
          payload: { shared_transport_allow_prompts: true, since, count: result.count },
          ts: nowIso,
        },
        nowIso,
      );
    }
    return { ok: true, data: result };
  });

  app.post('/api/v1/sync/push', async (request) => {
    const auth = resolveAuth(request, true);
    assertHttpRole(['owner', 'approver', 'member'], auth, 'push sync mutations');
    const body = withoutWorkspaceId(request.body);
    const mutations: unknown[] = Array.isArray(request.body) && Array.isArray(body)
      ? (request.body as unknown[])
      : Array.isArray(body.mutations)
        ? body.mutations
        : body.entity !== undefined || body.payload !== undefined
          ? [body]
          : [];
    if (mutations.length === 0) {
      throw new MemoriumError('invalid_argument', 'Sync push requires at least one mutation.', 'Send {mutations:[{id, entity, entity_id, op, payload, base_revision, client_ts}]}.');
    }
    const limit = 500;
    if (mutations.length > limit) {
      throw new MemoriumError('budget_exceeded', `Sync batch exceeds ${limit} mutations.`, 'Split the push into smaller batches.');
    }
    const settings = resolveSettings(auth.workspace.settings_json, auth.workspace.kind);
    const data = pushServerMutations({
      repo,
      workspaceId: auth.workspace.id,
      actorId: auth.actor.id,
      actorKey: auth.actor.actor_key,
      actorName: auth.actor.display_name,
      canApprove: auth.role === 'owner' || auth.role === 'approver',
      settings,
      rawMutations: mutations,
      now: nowFn().toISOString(),
      originNode: 'server',
    });
    return { ok: true, data };
  });

  app.get('/api/v1/sync/status', async (request) => {
    const auth = resolveAuth(request, false);
    assertHttpRole(['owner', 'approver', 'member', 'reader'], auth, 'read sync status');
    const query = request.query as Record<string, string | undefined>;
    const dir = query.dir
      ? assertAllowedSyncDir(env, config.dataDir, query.dir)
      : env.MEMORIUM_SYNC_DIR ?? path.join(config.dataDir, '.memorium-sync');
    return {
      ok: true,
      data: syncStatus({ repo, workspaceId: auth.workspace.id, dir, now: nowFn().toISOString() }),
    };
  });

  app.get('/api/v1/sync/conflicts', async (request) => {
    const auth = resolveAuth(request, false);
    assertHttpRole(['owner', 'approver', 'member', 'reader'], auth, 'list sync conflicts');
    const query = request.query as Record<string, string | undefined>;
    const conflicts = listSyncConflicts(repo, auth.workspace.id, {
      ...(query.status ? { status: query.status } : {}),
      ...(query.limit ? { limit: Number(query.limit) } : {}),
    });
    return { ok: true, data: { workspace_id: auth.workspace.id, conflicts, count: conflicts.length } };
  });

  app.post('/api/v1/sync/conflicts/:id/resolve', async (request) => {
    const auth = resolveAuth(request, true);
    assertHttpRole(['owner', 'approver', 'member'], auth, 'resolve sync conflict');
    const params = request.params as { id?: string };
    const body = withoutWorkspaceId(request.body);
    const resolution = str(body.resolution);
    if (resolution !== 'keep_local' && resolution !== 'take_remote' && resolution !== 'dismissed') {
      throw new MemoriumError('invalid_argument', 'Invalid sync conflict resolution.', 'Use resolution: keep_local | take_remote | dismissed.');
    }
    return {
      ok: true,
      data: resolveSyncConflict({
        repo,
        workspaceId: auth.workspace.id,
        conflictId: params.id ?? '',
        resolution,
        actorId: auth.actor.id,
        canApprove: auth.role === 'owner' || auth.role === 'approver',
        now: nowFn().toISOString(),
      }),
    };
  });

  // ── Automation & work inbox ───────────────────────────────────────────────

  app.get('/api/v1/automation/status', async (request) => {
    const auth = resolveAuth(request, false);
    assertHttpRole(['owner', 'approver', 'member', 'reader'], auth, 'read automation status');
    return {
      ok: true,
      data: makeWorkForAuth(auth).status(workViewForAuth(auth)),
    };
  });

  app.post('/api/v1/automation/run', async (request) => {
    const auth = resolveAuth(request, true);
    assertHttpRole(['owner', 'approver'], auth, 'run automation');
    const body = withoutWorkspaceId(request.body);
    const queues = strArray(body.queues);
    const maxItems = num(body.max_items);
    const dryRun = bool(body.dry_run) ?? bool(body.dryRun);
    return {
      ok: true,
      data: makeWorkForAuth(auth).runAutomation({
        trigger: 'api',
        ...(dryRun !== undefined ? { dryRun } : {}),
        ...(queues !== undefined ? { queues: queues as AutomationCategory[] } : {}),
        ...(maxItems !== undefined ? { maxItems } : {}),
      }),
    };
  });

  app.get('/api/v1/work/inbox', async (request) => {
    const auth = resolveAuth(request, false);
    assertHttpRole(['owner', 'approver', 'member', 'reader'], auth, 'read work inbox');
    const query = request.query as Record<string, string | undefined>;
    const queues = query.queues
      ? query.queues.split(',').map((entry) => entry.trim()).filter(Boolean)
      : undefined;
    const limit = query.limit && /^\d+$/.test(query.limit) ? Number(query.limit) : undefined;
    return {
      ok: true,
      data: makeWorkForAuth(auth).inbox({
        view: workViewForAuth(auth),
        ...(queues && queues.length > 0 ? { queues: queues as AutomationCategory[] } : {}),
        ...(query.project ? { project: query.project } : {}),
        ...(limit !== undefined ? { limit } : {}),
      }),
    };
  });

  app.get('/api/v1/work/items/:queue/:id', async (request) => {
    const auth = resolveAuth(request, false);
    assertHttpRole(['owner', 'approver', 'member', 'reader'], auth, 'read work item');
    const params = request.params as { queue?: string; id?: string };
    return {
      ok: true,
      data: makeWorkForAuth(auth).status(workViewForAuth(auth), {
        queue: (params.queue ?? '') as AutomationCategory,
        id: params.id ?? '',
      }),
    };
  });

  app.get('/api/v1/work/items/:queue/:id/context', async (request) => {
    const auth = resolveAuth(request, false);
    assertHttpRole(['owner', 'approver', 'member', 'reader'], auth, 'inspect work item');
    const params = request.params as { queue?: string; id?: string };
    return {
      ok: true,
      data: makeWorkForAuth(auth).inspect({
        queue: (params.queue ?? '') as AutomationCategory,
        id: params.id ?? '',
        view: workViewForAuth(auth),
      }),
    };
  });

  app.post('/api/v1/work/items/:queue/:id/claim', async (request) => {
    const auth = resolveAuth(request, true);
    assertHttpRole(['owner', 'approver', 'member'], auth, 'claim work item');
    const params = request.params as { queue?: string; id?: string };
    const body = withoutWorkspaceId(request.body);
    const leaseSeconds = num(body.lease_seconds);
    return {
      ok: true,
      data: makeWorkForAuth(auth).claim(
        {
          queue: (params.queue ?? '') as AutomationCategory,
          id: params.id ?? '',
          ...(leaseSeconds !== undefined ? { leaseSeconds } : {}),
        },
        workViewForAuth(auth),
      ),
    };
  });

  app.post('/api/v1/work/items/:queue/:id/release', async (request) => {
    const auth = resolveAuth(request, true);
    assertHttpRole(['owner', 'approver', 'member'], auth, 'release work item');
    const params = request.params as { queue?: string; id?: string };
    const body = withoutWorkspaceId(request.body);
    const leaseToken = str(body.lease_token);
    if (!leaseToken) {
      throw new MemoriumError('invalid_argument', 'lease_token is required.', 'Pass the lease_token returned by claim.');
    }
    const outcome = str(body.outcome);
    const note = str(body.note);
    return {
      ok: true,
      data: makeWorkForAuth(auth).release({
        queue: (params.queue ?? '') as AutomationCategory,
        id: params.id ?? '',
        leaseToken,
        ...(outcome !== undefined ? { outcome: outcome as never } : {}),
        ...(note !== undefined ? { note } : {}),
      }),
    };
  });

  app.post('/api/v1/work/items/:queue/:id/resolve', async (request) => {
    const auth = resolveAuth(request, true);
    assertHttpRole(['owner', 'approver', 'member'], auth, 'resolve work item');
    const params = request.params as { queue?: string; id?: string };
    const body = withoutWorkspaceId(request.body);
    const action = str(body.action);
    const leaseToken = str(body.lease_token);
    const reason = str(body.reason);
    if (!action || !leaseToken || !reason) {
      throw new MemoriumError(
        'invalid_argument',
        'action, lease_token and reason are required.',
        'Inspect the item and call claim before resolve; include reason with evidence.',
      );
    }
    const evidence = str(body.evidence);
    const confidence = num(body.confidence);
    const relation = str(body.relation);
    const outcome = str(body.outcome);
    const source = str(body.source);
    const clientRequestId = str(body.client_request_id);
    const resolveInput: WorkResolveInput = {
      queue: (params.queue ?? '') as AutomationCategory,
      id: params.id ?? '',
      action: action as WorkAction,
      leaseToken,
      reason,
      ...(evidence !== undefined ? { evidence } : {}),
      ...(confidence !== undefined ? { confidence } : {}),
      ...(relation !== undefined ? { relation: relation as WorkResolveInput['relation'] } : {}),
      ...(outcome !== undefined ? { outcome: outcome as WorkResolveInput['outcome'] } : {}),
      ...(source !== undefined ? { source: source as WorkResolveInput['source'] } : {}),
      ...(clientRequestId !== undefined ? { clientRequestId } : {}),
    };
    return {
      ok: true,
      data: makeWorkForAuth(auth).resolve(resolveInput, workViewForAuth(auth)),
    };
  });

  app.get('/api/v1/sync/queue', async (request) => {
    const auth = resolveAuth(request, false);
    assertHttpRole(['owner', 'approver', 'member', 'reader'], auth, 'read offline sync queue');
    const query = request.query as Record<string, string | undefined>;
    const rows = listOfflineQueue({
      repo,
      workspaceId: auth.workspace.id,
      ...(query.target_key ? { targetKey: query.target_key } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.limit ? { limit: Number(query.limit) } : {}),
    });
    return { ok: true, data: { workspace_id: auth.workspace.id, queue: rows, count: rows.length } };
  });

  app.get('/api/v1/migrations/batches', async (request) => {
    const auth = resolveAuth(request, false);
    assertHttpRole(['owner', 'approver'], auth, 'list import batches');
    const batches = listImportBatches(repo, auth.workspace.id);
    return { ok: true, data: { workspace_id: auth.workspace.id, batches, count: batches.length } };
  });

  app.post('/api/v1/migrations/rollback', async (request) => {
    const auth = resolveAuth(request, true);
    assertHttpRole(['owner'], auth, 'rollback import batch');
    const body = withoutWorkspaceId(request.body);
    const batchId = str(body.batch_id);
    if (!batchId) {
      throw new MemoriumError('invalid_argument', 'batch_id is required.', 'Pass the batch id returned by the Engram migration.');
    }
    return {
      ok: true,
      data: rollbackImportBatch({
        repo,
        batchId,
        actorId: auth.actor.id,
        now: nowFn().toISOString(),
      }),
    };
  });

  app.get('/api/v1/repair/preview', async (request) => {
    const auth = resolveAuth(request, false);
    assertHttpRole(['owner', 'approver'], auth, 'preview repair');
    return {
      ok: true,
      data: previewRepair(repo, { workspaceId: auth.workspace.id, now: nowFn().toISOString() }),
    };
  });

  app.post('/api/v1/repair', async (request) => {
    const auth = resolveAuth(request, true);
    assertHttpRole(['owner'], auth, 'apply repair');
    const body = withoutWorkspaceId(request.body);
    if (body.confirm !== true) {
      throw new MemoriumError('invalid_argument', 'Repair requires confirm: true.', 'Preview with GET /api/v1/repair/preview, then confirm explicitly.');
    }
    return {
      ok: true,
      data: applyRepair(repo, {
        workspaceId: auth.workspace.id,
        actorId: auth.actor.id,
        now: nowFn().toISOString(),
      }),
    };
  });

  // ── REST endpoints: contexts, decisions, conflicts, hybrid, Obsidian ──

  app.get('/api/v1/contexts', async (request) => {
    const auth = resolveAuth(request, false);
    const query = request.query as Record<string, string | undefined>;
    const project = query.project;
    const allProjects = query.all_projects === 'true';
    assertProjectScope(auth, project, allProjects);
    return {
      ok: true,
      data: makeServiceForAuth(auth).projectContextList({
        ...(project ? { project } : {}),
        ...(query.cwd ? { cwd: query.cwd } : {}),
        allProjects,
      }),
    };
  });

  app.get('/api/v1/contexts/current', async (request) => {
    const auth = resolveAuth(request, false);
    const query = request.query as Record<string, string | undefined>;
    assertProjectScope(auth, query.project, false);
    return {
      ok: true,
      data: makeServiceForAuth(auth).projectContextGet({
        ...(query.project ? { project: query.project } : {}),
        ...(query.cwd ? { cwd: query.cwd } : {}),
        ...(query.scope ? { scope: query.scope as never } : {}),
        history: query.history === 'true',
        ...(query.history_limit ? { historyLimit: Number(query.history_limit) } : {}),
      }),
    };
  });

  app.post('/api/v1/contexts', async (request) => {
    const auth = resolveAuth(request, true);
    assertHttpRole(['owner', 'approver', 'member'], auth, 'save project contexts');
    const body = withoutWorkspaceId(request.body);
    return {
      ok: true,
      data: makeServiceForAuth(auth).projectContextSave({
        ...(str(body.project) !== undefined ? { project: str(body.project) } : {}),
        ...(str(body.cwd) !== undefined ? { cwd: str(body.cwd) } : {}),
        ...(str(body.name) !== undefined ? { name: str(body.name) } : {}),
        ...(str(body.scope) !== undefined ? { scope: str(body.scope) as never } : {}),
        ...(strArray(body.goals) !== undefined ? { goals: strArray(body.goals) } : {}),
        ...(strArray(body.conventions) !== undefined ? { conventions: strArray(body.conventions) } : {}),
        ...(strArray(body.constraints) !== undefined ? { constraints: strArray(body.constraints) } : {}),
        ...(strArray(body.references) !== undefined ? { references: strArray(body.references) } : {}),
        ...(str(body.reason) !== undefined ? { reason: str(body.reason) } : {}),
        ...(num(body.expected_version) !== undefined ? { expectedVersion: num(body.expected_version) } : {}),
        ...(str(body.client_request_id) !== undefined ? { clientRequestId: str(body.client_request_id) } : {}),
      }),
    };
  });

  app.delete('/api/v1/contexts/:id', async (request) => {
    const auth = resolveAuth(request, true);
    assertHttpRole(['owner', 'approver'], auth, 'delete project contexts');
    const params = request.params as { id: string };
    const body = withoutWorkspaceId(request.body);
    return {
      ok: true,
      data: makeServiceForAuth(auth).projectContextDelete(params.id, {
        ...(str(body.reason) !== undefined ? { reason: str(body.reason) } : {}),
      }),
    };
  });

  app.get('/api/v1/decision-rules', async (request) => {
    const auth = resolveAuth(request, false);
    const query = request.query as Record<string, string | undefined>;
    const allProjects = query.all_projects === 'true';
    assertProjectScope(auth, query.project, allProjects);
    return {
      ok: true,
      data: makeServiceForAuth(auth).decisionRuleList({
        allProjects,
        includeWorkspaceWide: query.include_workspace_wide !== 'false',
        ...(query.project ? { project: query.project } : {}),
        ...(query.cwd ? { cwd: query.cwd } : {}),
        ...(query.status ? { status: query.status as never } : {}),
        ...(query.limit ? { limit: Number(query.limit) } : {}),
      }),
    };
  });

  app.post('/api/v1/decision-rules', async (request) => {
    const auth = resolveAuth(request, true);
    assertHttpRole(['owner', 'approver', 'member'], auth, 'create decision rules');
    const body = withoutWorkspaceId(request.body);
    return {
      ok: true,
      data: makeServiceForAuth(auth).decisionRuleCreate({
        ifText: str(body.if_text) ?? '',
        thenText: str(body.then_text) ?? '',
        action: (str(body.action) ?? 'apply') as never,
        priority: num(body.priority) ?? 0,
        ...(strArray(body.if_tags) !== undefined ? { ifTags: strArray(body.if_tags) } : {}),
        ...(str(body.project) !== undefined ? { project: str(body.project) } : {}),
        ...(str(body.cwd) !== undefined ? { cwd: str(body.cwd) } : {}),
        ...(str(body.skill_id) !== undefined ? { skillId: str(body.skill_id) } : {}),
        ...(str(body.reason) !== undefined ? { reason: str(body.reason) } : {}),
        ...(str(body.client_request_id) !== undefined ? { clientRequestId: str(body.client_request_id) } : {}),
      }),
    };
  });

  app.patch('/api/v1/decision-rules/:id', async (request) => {
    const auth = resolveAuth(request, true);
    assertHttpRole(['owner', 'approver', 'member'], auth, 'update decision rules');
    const params = request.params as { id: string };
    const body = withoutWorkspaceId(request.body);
    return {
      ok: true,
      data: makeServiceForAuth(auth).decisionRuleUpdate(params.id, {
        ...(str(body.if_text) !== undefined ? { ifText: str(body.if_text) } : {}),
        ...(strArray(body.if_tags) !== undefined ? { ifTags: strArray(body.if_tags) } : {}),
        ...(str(body.then_text) !== undefined ? { thenText: str(body.then_text) } : {}),
        ...(str(body.action) !== undefined ? { action: str(body.action) as never } : {}),
        ...(num(body.priority) !== undefined ? { priority: num(body.priority) } : {}),
        ...(body.skill_id !== undefined ? { skillId: body.skill_id === null ? null : str(body.skill_id) ?? null } : {}),
        ...(str(body.reason) !== undefined ? { reason: str(body.reason) } : {}),
        ...(str(body.expected_updated_at) !== undefined ? { expectedUpdatedAt: str(body.expected_updated_at) } : {}),
      }),
    };
  });

  app.post('/api/v1/decision-rules/:id/decide', async (request) => {
    const auth = resolveAuth(request, true);
    assertHttpRole(['owner', 'approver'], auth, 'decide decision rules');
    const params = request.params as { id: string };
    const body = withoutWorkspaceId(request.body);
    return {
      ok: true,
      data: makeServiceForAuth(auth, auth.role === 'owner' || auth.role === 'approver').decisionRuleDecide(params.id, {
        decision: (str(body.decision) ?? 'approve') as never,
        ...(str(body.reason) !== undefined ? { reason: str(body.reason) } : {}),
      }),
    };
  });

  app.post('/api/v1/decisions/evaluate', async (request) => {
    const auth = resolveAuth(request, true);
    assertHttpRole(['owner', 'approver', 'member'], auth, 'evaluate decision rules');
    const body = withoutWorkspaceId(request.body);
    return {
      ok: true,
      data: makeServiceForAuth(auth).decisionEvaluate({
        situation: str(body.situation) ?? '',
        tags: strArray(body.tags) ?? [],
        ...(str(body.project) !== undefined ? { project: str(body.project) } : {}),
        ...(str(body.cwd) !== undefined ? { cwd: str(body.cwd) } : {}),
        ...(str(body.session_id) !== undefined ? { sessionId: str(body.session_id) } : {}),
      }),
    };
  });

  app.post('/api/v1/decisions/for', async (request) => {
    const auth = resolveAuth(request, false);
    const body = withoutWorkspaceId(request.body);
    return {
      ok: true,
      data: makeServiceForAuth(auth).decisionFor({
        situation: str(body.situation) ?? '',
        ...(str(body.project) !== undefined ? { project: str(body.project) } : {}),
        allProjects: body.all_projects === true,
        ...(num(body.budget_bytes) !== undefined ? { budgetBytes: num(body.budget_bytes) } : {}),
        ...(bool(body.include_superseded) !== undefined ? { includeSuperseded: bool(body.include_superseded) } : {}),
        ...(num(body.limit) !== undefined ? { limit: num(body.limit) } : {}),
      }),
    };
  });

  app.get('/api/v1/decisions/journal', async (request) => {
    const auth = resolveAuth(request, false);
    const query = request.query as Record<string, string | undefined>;
    return {
      ok: true,
      data: makeServiceForAuth(auth).decisionJournal({
        ...(query.rule_id ? { ruleId: query.rule_id } : {}),
        ...(query.limit ? { limit: Number(query.limit) } : {}),
      }),
    };
  });

  app.get('/api/v1/conflicts', async (request) => {
    const auth = resolveAuth(request, false);
    const query = request.query as Record<string, string | undefined>;
    const allProjects = query.all_projects === 'true';
    assertProjectScope(auth, query.project, allProjects);
    return {
      ok: true,
      data: makeServiceForAuth(auth).listConflicts({
        allProjects,
        includeNotConflict: query.include_not_conflict === 'true',
        ...(query.project ? { project: query.project } : {}),
        ...(query.cwd ? { cwd: query.cwd } : {}),
        ...(query.limit ? { limit: Number(query.limit) } : {}),
      }),
    };
  });

  app.post('/api/v1/relations/judge', async (request) => {
    const auth = resolveAuth(request, true);
    assertHttpRole(['owner', 'approver', 'member'], auth, 'judge relations');
    const body = withoutWorkspaceId(request.body);
    return {
      ok: true,
      data: makeServiceForAuth(auth).judge({
        relation: (str(body.relation) ?? 'related') as never,
        confidence: num(body.confidence) ?? 0,
        ...(str(body.judgment_id) !== undefined ? { judgmentId: str(body.judgment_id) } : {}),
        ...(str(body.relation_id) !== undefined ? { relationId: str(body.relation_id) } : {}),
        ...(str(body.source_id) !== undefined ? { sourceId: str(body.source_id) } : {}),
        ...(str(body.target_id) !== undefined ? { targetId: str(body.target_id) } : {}),
        ...(str(body.reason) !== undefined ? { reason: str(body.reason) } : {}),
        ...(str(body.evidence) !== undefined ? { evidence: str(body.evidence) } : {}),
        ...(str(body.client_request_id) !== undefined ? { clientRequestId: str(body.client_request_id) } : {}),
      }),
    };
  });

  app.post('/api/v1/relations/compare', async (request) => {
    const auth = resolveAuth(request, true);
    assertHttpRole(['owner', 'approver', 'member'], auth, 'compare observations');
    const body = withoutWorkspaceId(request.body);
    return {
      ok: true,
      data: makeServiceForAuth(auth).compare({
        sourceId: str(body.source_id) ?? '',
        targetId: str(body.target_id) ?? '',
        relation: (str(body.relation) ?? 'related') as never,
        confidence: num(body.confidence) ?? 0,
        ...(str(body.reason) !== undefined ? { reason: str(body.reason) } : {}),
        ...(str(body.evidence) !== undefined ? { evidence: str(body.evidence) } : {}),
        ...(str(body.client_request_id) !== undefined ? { clientRequestId: str(body.client_request_id) } : {}),
      }),
    };
  });

  app.post('/api/v1/consolidate', async (request) => {
    const auth = resolveAuth(request, true);
    assertHttpRole(['owner', 'approver'], auth, 'consolidate observations');
    const body = withoutWorkspaceId(request.body);
    return {
      ok: true,
      data: makeServiceForAuth(auth).consolidate({
        sourceId: str(body.source_id) ?? '',
        targetId: str(body.target_id) ?? '',
        confirm: bool(body.confirm) ?? false,
        ...(str(body.title) !== undefined ? { title: str(body.title) } : {}),
        ...(str(body.content) !== undefined ? { content: str(body.content) } : {}),
        ...(strArray(body.tags) !== undefined ? { tags: strArray(body.tags) } : {}),
        ...(str(body.reason) !== undefined ? { reason: str(body.reason) } : {}),
        ...(str(body.fingerprint) !== undefined ? { fingerprint: str(body.fingerprint) } : {}),
        ...(str(body.client_request_id) !== undefined ? { clientRequestId: str(body.client_request_id) } : {}),
      }),
    };
  });

  app.get('/api/v1/embeddings/status', async (request) => {
    const auth = resolveAuth(request, false);
    const query = request.query as Record<string, string | undefined>;
    return {
      ok: true,
      data: makeServiceForAuth(auth).embeddingsStatus({
        ...(query.all_projects === 'true' ? { allProjects: true } : {}),
        ...(query.project ? { project: query.project } : {}),
        ...(query.cwd ? { cwd: query.cwd } : {}),
      }),
    };
  });

  app.post('/api/v1/embeddings/reindex', async (request) => {
    const auth = resolveAuth(request, true);
    assertHttpRole(['owner', 'approver'], auth, 'reindex embeddings');
    const body = withoutWorkspaceId(request.body);
    return {
      ok: true,
      data: await makeServiceForAuth(auth).embeddingsReindex({
        allProjects: bool(body.all_projects) ?? false,
        force: bool(body.force) ?? false,
        ...(str(body.project) !== undefined ? { project: str(body.project) } : {}),
        ...(str(body.cwd) !== undefined ? { cwd: str(body.cwd) } : {}),
      }),
    };
  });

  app.post('/api/v1/obsidian/export', async (request) => {
    const auth = resolveAuth(request, true);
    assertHttpRole(['owner', 'approver'], auth, 'export to Obsidian');
    const body = withoutWorkspaceId(request.body);
    return {
      ok: true,
      data: makeServiceForAuth(auth).obsidianExport({
        vaultPath: assertAllowedVaultPath(env, str(body.vault_path) ?? ''),
        graphConfig: (str(body.graph_config) ?? 'preserve') as never,
        onHumanEdit: (str(body.on_human_edit) ?? 'preserve') as never,
        includeArchived: bool(body.include_archived) ?? false,
        ...(str(body.project) !== undefined ? { project: str(body.project) } : {}),
        ...(str(body.cwd) !== undefined ? { cwd: str(body.cwd) } : {}),
      }),
    };
  });

  app.post('/api/v1/obsidian/index', async (request) => {
    const auth = resolveAuth(request, true);
    assertHttpRole(['owner', 'approver'], auth, 'index Obsidian vault');
    const body = withoutWorkspaceId(request.body);
    return {
      ok: true,
      data: makeServiceForAuth(auth).obsidianIndex({
        vaultPath: assertAllowedVaultPath(env, str(body.vault_path) ?? ''),
        includePrivate: bool(body.include_private) ?? false,
        ...(strArray(body.include_globs) !== undefined ? { includeGlobs: strArray(body.include_globs) } : {}),
        ...(strArray(body.exclude_globs) !== undefined ? { excludeGlobs: strArray(body.exclude_globs) } : {}),
        ...(num(body.max_file_bytes) !== undefined ? { maxFileBytes: num(body.max_file_bytes) } : {}),
        ...(num(body.max_files) !== undefined ? { maxFiles: num(body.max_files) } : {}),
      }),
    };
  });

  app.post('/api/v1/obsidian/search', async (request) => {
    const auth = resolveAuth(request, false);
    const body = withoutWorkspaceId(request.body);
    return {
      ok: true,
      data: makeServiceForAuth(auth).obsidianSearch({
        query: str(body.query) ?? '',
        ...(num(body.limit) !== undefined ? { limit: num(body.limit) } : {}),
      }),
    };
  });

  app.post('/api/v1/obsidian/writeback', async (request) => {
    const auth = resolveAuth(request, true);
    assertHttpRole(['owner', 'approver', 'member'], auth, 'writeback managed notes');
    const body = withoutWorkspaceId(request.body);
    return {
      ok: true,
      data: makeServiceForAuth(auth).obsidianWriteback({
        vaultPath: assertAllowedVaultPath(env, str(body.vault_path) ?? ''),
        notePath: str(body.note_path) ?? '',
        ...(str(body.reason) !== undefined ? { reason: str(body.reason) } : {}),
      }),
    };
  });

  app.get('/api/v1/obsidian/status', async (request) => {
    const auth = resolveAuth(request, false);
    const query = request.query as Record<string, string | undefined>;
    return {
      ok: true,
      data: makeServiceForAuth(auth).obsidianStatus({
        ...(query.vault_path ? { vaultPath: assertAllowedVaultPath(env, query.vault_path) } : {}),
      }),
    };
  });

  app.get('/api/v1/reviews', async (request) => {
    const auth = resolveAuth(request, false);
    const query = request.query as Record<string, string | undefined>;
    const allProjects = query.all_projects === 'true';
    assertProjectScope(auth, query.project, allProjects);
    return {
      ok: true,
      data: makeServiceForAuth(auth).review({
        allProjects,
        limit: query.limit ? Number(query.limit) : 50,
        ...(query.project ? { project: query.project } : {}),
        ...(query.cwd ? { cwd: query.cwd } : {}),
        ...(query.scopes ? { scopes: query.scopes.split(',') as never } : {}),
      }),
    };
  });

  app.post('/api/v1/reviews', async (request) => {
    const auth = resolveAuth(request, true);
    assertHttpRole(['owner', 'approver', 'member'], auth, 'act on reviews');
    const body = withoutWorkspaceId(request.body);
    const action = str(body.action);
    const id = str(body.id) ?? '';
    if (action === 'confirm') return { ok: true, data: makeServiceForAuth(auth).review({ confirm: id }) };
    if (action === 'approve') return { ok: true, data: makeServiceForAuth(auth).review({ approve: id }) };
    if (action === 'archive') return { ok: true, data: makeServiceForAuth(auth).review({ archive: id }) };
    throw new MemoriumError('invalid_argument', 'Unknown review action.', 'Use confirm, approve or archive with id.');
  });

  // ── Governance REST endpoints ───────────────────────────────────────────

  app.get('/api/v1/approvals', async (request) => {
    const auth = resolveAuth(request, false);
    const query = request.query as Record<string, string | undefined>;
    const governance = makeGovernanceForAuth(auth);
    return {
      ok: true,
      data: governance.listApprovals({
        ...(query.status ? { status: query.status as never } : {}),
        ...(query.entity_type ? { entityType: query.entity_type } : {}),
        ...(query.entity_id ? { entityId: query.entity_id } : {}),
        ...(query.limit ? { limit: Number(query.limit) } : {}),
      }),
    };
  });

  app.post('/api/v1/approvals/:id/decide', async (request) => {
    const auth = resolveAuth(request, true);
    const params = request.params as { id: string };
    const body = withoutWorkspaceId(request.body);
    return {
      ok: true,
      data: makeGovernanceForAuth(auth).decideApproval({
        id: params.id,
        decision: (str(body.decision) ?? '') as never,
        ...(str(body.reason) !== undefined ? { reason: str(body.reason) } : {}),
      }),
    };
  });

  app.get('/api/v1/privacy/reviews', async (request) => {
    const auth = resolveAuth(request, false);
    const query = request.query as Record<string, string | undefined>;
    return {
      ok: true,
      data: makeGovernanceForAuth(auth).listPrivacyReviews({
        ...(query.status ? { status: query.status as never } : {}),
        ...(query.entity_type ? { entityType: query.entity_type } : {}),
        ...(query.entity_id ? { entityId: query.entity_id } : {}),
        ...(query.limit ? { limit: Number(query.limit) } : {}),
      }),
    };
  });

  app.post('/api/v1/privacy/reviews', async (request) => {
    const auth = resolveAuth(request, true);
    const body = withoutWorkspaceId(request.body);
    return {
      ok: true,
      data: makeGovernanceForAuth(auth).scanPrivacy({
        entityType: str(body.entity_type) ?? '',
        entityId: str(body.entity_id) ?? '',
      }),
    };
  });

  app.post('/api/v1/privacy/reviews/:id/decide', async (request) => {
    const auth = resolveAuth(request, true);
    const params = request.params as { id: string };
    const body = withoutWorkspaceId(request.body);
    return {
      ok: true,
      data: makeGovernanceForAuth(auth).decidePrivacy({
        reviewId: params.id,
        decision: (str(body.decision) ?? '') as never,
        ...(str(body.reason) !== undefined ? { reason: str(body.reason) } : {}),
      }),
    };
  });

  app.post('/api/v1/privacy/forget-subject', async (request) => {
    const auth = resolveAuth(request, true);
    const body = withoutWorkspaceId(request.body);
    return {
      ok: true,
      data: makeGovernanceForAuth(auth).forgetSubject({
        subject: str(body.subject) ?? '',
        dryRun: bool(body.dry_run) ?? false,
      }),
    };
  });

  app.get('/api/v1/audit', async (request) => {
    const auth = resolveAuth(request, false);
    const query = request.query as Record<string, string | undefined>;
    return {
      ok: true,
      data: makeGovernanceForAuth(auth).auditLog({
        ...(query.limit ? { limit: Number(query.limit) } : {}),
        ...(query.after_seq ? { afterSeq: Number(query.after_seq) } : {}),
        verify: query.verify !== 'false',
      }),
    };
  });

  app.get('/api/v1/metrics/team', async (request) => {
    const auth = resolveAuth(request, false);
    const query = request.query as Record<string, string | undefined>;
    return {
      ok: true,
      data: makeGovernanceForAuth(auth).teamMetrics(
        query.days ? { days: Number(query.days) } : {},
      ),
    };
  });

  app.get('/api/v1/workspaces', async (request) => {
    const auth = resolveAuth(request, false);
    return { ok: true, data: makeGovernanceForAuth(auth).listWorkspaces() };
  });

  app.post('/api/v1/workspaces', async (request) => {
    const auth = resolveAuth(request, true);
    assertHttpRole(['owner'], auth, 'create workspaces');
    const body = withoutWorkspaceId(request.body);
    return {
      ok: true,
      data: makeGovernanceForAuth(auth).createWorkspace({
        slug: str(body.slug) ?? '',
        name: str(body.name) ?? '',
        ...(str(body.kind) !== undefined ? { kind: str(body.kind) as never } : {}),
        ...(str(body.owner_key) !== undefined ? { ownerKey: str(body.owner_key) } : {}),
        ...(str(body.owner_name) !== undefined ? { ownerName: str(body.owner_name) } : {}),
        bootstrap: bool(body.bootstrap) ?? true,
      }),
    };
  });

  app.patch('/api/v1/workspaces/settings', async (request) => {
    const auth = resolveAuth(request, true);
    const body = withoutWorkspaceId(request.body);
    return {
      ok: true,
      data: makeGovernanceForAuth(auth).updateWorkspaceSettings(body.overrides ?? body),
    };
  });

  app.post('/api/v1/workspaces/bootstrap-token', async (request) => {
    const auth = resolveAuth(request, true);
    const body = withoutWorkspaceId(request.body);
    return {
      ok: true,
      data: makeGovernanceForAuth(auth).createBootstrapToken({
        ...(str(body.actor_key) !== undefined ? { actorKey: str(body.actor_key) } : {}),
        ...(num(body.expires_minutes) !== undefined ? { expiresMinutes: num(body.expires_minutes) } : {}),
      }),
    };
  });

  app.get('/api/v1/tokens', async (request) => {
    const auth = resolveAuth(request, false);
    return { ok: true, data: makeGovernanceForAuth(auth).listTokens() };
  });

  app.post('/api/v1/tokens', async (request) => {
    const auth = resolveAuth(request, true);
    const body = withoutWorkspaceId(request.body);
    return {
      ok: true,
      data: makeGovernanceForAuth(auth).createToken({
        actorKey: str(body.actor_key) ?? '',
        role: (str(body.role) ?? '') as never,
        ...(str(body.actor_name) !== undefined ? { actorName: str(body.actor_name) } : {}),
        ...(str(body.label) !== undefined ? { label: str(body.label) } : {}),
        ...(num(body.expires_in_days) !== undefined ? { expiresInDays: num(body.expires_in_days) } : {}),
        ...(str(body.expires_at) !== undefined ? { expiresAt: str(body.expires_at) } : {}),
        ...(body.scopes !== undefined ? { scopes: body.scopes } : {}),
      }),
    };
  });

  app.post('/api/v1/tokens/:id/revoke', async (request) => {
    const auth = resolveAuth(request, true);
    const params = request.params as { id: string };
    return {
      ok: true,
      data: makeGovernanceForAuth(auth).revokeToken({ tokenId: params.id }),
    };
  });

  app.get('/api/v1/memberships', async (request) => {
    const auth = resolveAuth(request, false);
    return { ok: true, data: makeGovernanceForAuth(auth).listMemberships() };
  });

  app.post('/api/v1/memberships', async (request) => {
    const auth = resolveAuth(request, true);
    const body = withoutWorkspaceId(request.body);
    return {
      ok: true,
      data: makeGovernanceForAuth(auth).addMembership({
        actorKey: str(body.actor_key) ?? '',
        role: (str(body.role) ?? '') as never,
        ...(str(body.actor_name) !== undefined ? { actorName: str(body.actor_name) } : {}),
        ...(str(body.actor_kind) !== undefined ? { actorKind: str(body.actor_kind) as never } : {}),
      }),
    };
  });

  app.delete('/api/v1/memberships/:actorId', async (request) => {
    const auth = resolveAuth(request, true);
    const params = request.params as { actorId: string };
    return {
      ok: true,
      data: makeGovernanceForAuth(auth).removeMembership({ actorId: params.actorId }),
    };
  });

  // ── MCP Streamable HTTP (/mcp) ──────────────────────────────────────────

  const handleMcp = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const auth = resolveAuth(request, true);
    const sessionHeader =
      typeof request.headers['mcp-session-id'] === 'string'
        ? request.headers['mcp-session-id']
        : undefined;
    let session = sessionHeader ? mcpSessions.get(sessionHeader) : undefined;
    if (session) {
      if (
        session.auth.workspace.id !== auth.workspace.id ||
        session.auth.actor.id !== auth.actor.id
      ) {
        throw new MemoriumError(
          'forbidden',
          'MCP session belongs to another identity.',
          'Start a new MCP session with your own token.',
        );
      }
    } else if (sessionHeader) {
      throw new MemoriumError(
        'not_found',
        'MCP session not found or expired.',
        'Reinitialize the MCP Streamable HTTP client.',
      );
    } else {
      const nowMs = Date.now();
      for (const [sid, entry] of [...mcpSessions.entries()]) {
        if (nowMs - entry.last_seen_at > MCP_SESSION_TTL_MS) {
          mcpSessions.delete(sid);
          try {
            await entry.transport.close();
            await entry.server.close();
          } catch {
            // ignore stale session cleanup errors
          }
        }
      }
      while (mcpSessions.size >= MAX_MCP_SESSIONS) {
        const oldest = [...mcpSessions.entries()].sort((a, b) => a[1].last_seen_at - b[1].last_seen_at)[0];
        if (!oldest) break;
        mcpSessions.delete(oldest[0]);
        try {
          await oldest[1].transport.close();
          await oldest[1].server.close();
        } catch {
          // ignore eviction errors
        }
      }
      const profile = mcpProfileForAuth(auth);
      const service = makeServiceForAuth(auth, false, {
        ledgerSelfOnly: profile === 'agent' || auth.role === 'member' || auth.role === 'reader',
      });
      const governance = makeGovernanceForAuth(auth);
      const server = createMemoriumMcpServer({
        service,
        governance,
        profile,
        version: MEMORIUM_VERSION,
        cwd: config.dataDir,
        work: {
          role: auth.role,
          localAdmin: false,
          authKind: auth.kind === 'session' ? 'session' : 'token',
          sharedTransport: !localDashboard,
          strictPrivacy: !localDashboard,
          allowedScopes: auth.scopes.scopes,
          allowedProjects: auth.scopes.projects,
          dataDir: config.dataDir,
          env,
          cwd: config.dataDir,
          now: nowFn,
        },
        authorize: (toolName, args) => authorizeMcpTool(auth, toolName, args),
      });
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
      });
      session = { transport, server, auth, created_at: nowMs, last_seen_at: nowMs };
      transport.onclose = () => {
        const sid = transport.sessionId;
        if (sid) mcpSessions.delete(sid);
      };
      await server.connect(transport);
    }
    for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
      reply.raw.setHeader(key, value);
    }
    reply.hijack();
    await session.transport.handleRequest(request.raw, reply.raw, request.body);
    const sid = session.transport.sessionId;
    if (sid) {
      session.last_seen_at = Date.now();
      mcpSessions.set(sid, session);
    } else if (!sessionHeader) {
      // Stateless/failed handshake: close to avoid leaking transports.
      try {
        await session.server.close();
      } catch {
        // ignore
      }
    }
  };

  app.post('/mcp', async (request, reply) => {
    await handleMcp(request, reply);
  });
  app.get('/mcp', async (request, reply) => {
    await handleMcp(request, reply);
  });
  app.delete('/mcp', async (request, reply) => {
    const auth = resolveAuth(request, true);
    const sessionHeader =
      typeof request.headers['mcp-session-id'] === 'string'
        ? request.headers['mcp-session-id']
        : undefined;
    const session = sessionHeader ? mcpSessions.get(sessionHeader) : undefined;
    if (session) {
      if (session.auth.workspace.id !== auth.workspace.id || session.auth.actor.id !== auth.actor.id) {
        throw new MemoriumError('forbidden', 'MCP session belongs to another identity.', 'Use your own token.');
      }
      mcpSessions.delete(sessionHeader!);
      try {
        await session.transport.close();
        await session.server.close();
      } catch {
        // ignore
      }
    }
    for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
      reply.raw.setHeader(key, value);
    }
    reply.hijack();
    if (session) {
      reply.raw.writeHead(204);
      reply.raw.end();
    } else {
      reply.raw.writeHead(404, { 'content-type': 'application/json' });
      reply.raw.end(
        JSON.stringify(
          new MemoriumError('not_found', 'MCP session not found.', 'Reinitialize the MCP client.').toJSON(),
        ),
      );
    }
  });

  // Debug/profile helper used by docs and tests.
  app.get('/api/v1/mcp-profile', async (request) => {
    const auth = resolveAuth(request, false);
    const profile = mcpProfileForAuth(auth);
    return {
      ok: true,
      data: {
        profile,
        tools: profileHasTool(profile, 'memory_search')
          ? 'profile_restricted'
          : 'unexpected',
      },
    };
  });

  let automationTimer: NodeJS.Timeout | null = null;
  let automationSweepRunning = false;
  const runScheduledAutomationSweep = (): void => {
    if (automationSweepRunning) return;
    automationSweepRunning = true;
    try {
      for (const workspace of repo.listWorkspaces()) {
        try {
          runDeterministicAutomation({
            repository: repo,
            workspaceId: workspace.id,
            trigger: 'server_timer',
            sharedTransport: !localDashboard,
            strictPrivacy: !localDashboard,
            dataDir: config.dataDir,
            cwd: config.dataDir,
            env,
            now: nowFn,
          });
        } catch {
          // Best effort: per-workspace failures must not stop other workspaces.
        }
      }
    } finally {
      automationSweepRunning = false;
    }
  };
  if (config.automationIntervalSeconds > 0) {
    automationTimer = setInterval(
      runScheduledAutomationSweep,
      Math.max(50, config.automationIntervalSeconds * 1_000),
    );
    automationTimer.unref?.();
  }

  const close = async (): Promise<void> => {
    if (automationTimer) {
      clearInterval(automationTimer);
      automationTimer = null;
    }
    for (const session of mcpSessions.values()) {
      try {
        await session.transport.close();
        await session.server.close();
      } catch {
        // ignore
      }
    }
    mcpSessions.clear();
    try {
      await app.close();
    } catch {
      // ignore
    }
    repo.close();
  };

  return { app, repo, close, config, bootstrapTokenFile, routes };
}

export interface RunningServer {
  app: FastifyInstance;
  url: string;
  host: string;
  port: number;
  close: () => Promise<void>;
  bootstrapTokenFile: string | null;
  config: ServerConfig;
}

export async function startMemoriumServer(options: BuildServerOptions): Promise<RunningServer> {
  const built = buildMemoriumServer(options);
  try {
    await built.app.listen({ host: built.config.host, port: built.config.port });
  } catch (error) {
    await built.close().catch(() => undefined);
    const rawCode = (error as { code?: string }).code;
    if (rawCode === 'EADDRINUSE') {
      throw new MemoriumError(
        'unavailable',
        `Port ${built.config.port} is already in use on ${built.config.host}.`,
        'Choose another port with --port <n> (or --port 0 for an ephemeral port).',
        { port: built.config.port, host: built.config.host, reason: 'EADDRINUSE' },
      );
    }
    if (rawCode === 'EACCES') {
      throw new MemoriumError(
        'forbidden',
        `Permission denied binding ${built.config.host}:${built.config.port}.`,
        'Use a port above 1024 or a different loopback host.',
        { port: built.config.port, host: built.config.host, reason: 'EACCES' },
      );
    }
    if (rawCode === 'EADDRNOTAVAIL' || rawCode === 'ENOTFOUND') {
      throw new MemoriumError(
        'invalid_argument',
        `Host "${built.config.host}" is not available on this machine.`,
        'Use a local address such as 127.0.0.1, ::1 or localhost.',
        { host: built.config.host, reason: rawCode },
      );
    }
    throw error;
  }
  const address = built.app.server.address();
  const actualPort = typeof address === 'object' && address ? address.port : built.config.port;
  const host = built.config.host;
  const printableHost = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host;
  const url = `http://${printableHost.includes(':') ? `[${printableHost}]` : printableHost}:${actualPort}`;
  if (built.config.logRequests) {
    process.stdout.write(
      `${JSON.stringify({
        ts: new Date().toISOString(),
        level: 'info',
        msg: 'server_started',
        host,
        port: actualPort,
        version: MEMORIUM_VERSION,
        schema_version: 7,
        data_dir_configured: true,
        bootstrap_token_file: built.bootstrapTokenFile ? path.basename(built.bootstrapTokenFile) : null,
      })}\n`,
    );
  }
  return {
    app: built.app,
    url,
    host,
    port: actualPort,
    close: built.close,
    bootstrapTokenFile: built.bootstrapTokenFile,
    config: built.config,
  };
}

export { DEFAULT_SETTINGS, backupStatePath, generateBootstrapToken, databasePathForDataDir };
export type { TokenScopes, DoctorCheck };
