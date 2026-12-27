import { z } from 'zod';
import { appendAuditEntry, verifyAuditLog, type AuditVerification } from './audit.js';
import {
  generateApiToken,
  generateBootstrapToken,
  generateOpaqueToken,
  hashOpaqueToken,
  isRole,
  parseApiToken,
  parseBootstrapToken,
  parseTokenScopes,
  parseRawTokenScopes,
  timingSafeEqualString,
  verifySecret,
  verifySecretCached,
  type TokenScopes,
} from './auth.js';
import { checkMemoryHealth, type HealthReport } from './health.js';
import {
  DEFAULT_SETTINGS,
  defaultSettingsForWorkspaceKind,
  mergeSettingsJson,
  resolveSettings,
  summarizeAutomationSettings,
  type Settings,
} from './config.js';
import { MEMORIUM_VERSION } from './export-import.js';
import { MemoriumError, toMemoriumError } from './errors.js';
import { isFullId, newId } from './ids.js';
import type { MemoryRepository } from './repository.js';
import { normalizeForMatch, sha256Hex, truncateUtf8 } from './redact.js';
import {
  privacyBlockedError,
  privacyReviewView,
  redactObservationPrivacy,
  redactSecretsAndPii,
  redactSkillPrivacy,
  scanObservationPrivacy,
  scanPrivacyText,
  scanSkillPrivacyFull,
} from './privacy.js';
import { MemoryService } from './service.js';
import { DEFAULT_WORKSPACE_SLUG } from './store/sqlite-repository.js';
import {
  recordLocalObservationDeletion,
  recordLocalObservationSync,
  recordLocalSkillDeletion,
  recordLocalSkillSync,
} from './sync.js';
import {
  ROLES,
  WORKSPACE_KINDS,
  type ActorKind,
  type ActorRow,
  type ApprovalRequestRow,
  type AuditLogRow,
  type BootstrapTokenRow,
  type DecisionRuleRow,
  type MembershipRow,
  type ObservationRow,
  type PrivacyReviewRow,
  type ProjectContextRow,
  type Role,
  type SkillRow,
  type TokenRow,
  type UiSessionRow,
  type WorkspaceKind,
  type WorkspaceRow,
} from './types.js';

export interface AuthContext {
  kind: 'token' | 'session';
  workspace: WorkspaceRow;
  actor: ActorRow;
  role: Role;
  scopes: TokenScopes;
  membership: MembershipRow | null;
  tokenId: string | null;
  tokenPrefix: string | null;
  uiSessionId: string | null;
  csrfHash: string | null;
}

export interface GovernanceServiceOptions {
  repository: MemoryRepository;
  workspaceSlug?: string;
  workspaceId?: string;
  actorKey?: string;
  actorId?: string;
  localAdmin?: boolean;
  auth?: AuthContext;
  now?: () => Date;
  dataDir?: string;
  env?: Record<string, string | undefined>;
  /** Si es true y no hay workspaces, no crea el workspace personal por defecto. */
  noDefaultWorkspace?: boolean;
  /** Política explícita de transporte compartido (independiente de auth); para automatización. */
  sharedTransport?: boolean;
  /** Capability interna de automatización determinista ya autorizada por política. */
  systemAutomation?: { runId?: string | null; triggeredByActorId?: string | null } | undefined;
}

export interface TokenView {
  id: string;
  workspace_id: string;
  actor_id: string;
  label: string;
  prefix: string;
  scopes: TokenScopes;
  expires_at: string | null;
  revoked_at: string | null;
  last_used_at: string | null;
  created_at: string;
}

export interface MembershipView {
  workspace_id: string;
  workspace_slug: string;
  actor_id: string;
  actor_key: string;
  display_name: string;
  actor_kind: ActorKind;
  role: Role;
  created_at: string;
  updated_at: string;
}

export interface ApprovalView {
  id: string;
  workspace_id: string;
  entity_type: ApprovalRequestRow['entity_type'];
  entity_id: string;
  requested_by: string | null;
  action: string;
  payload: Record<string, unknown>;
  status: ApprovalRequestRow['status'];
  decided_by: string | null;
  decided_at: string | null;
  reason: string | null;
  created_at: string;
  updated_at: string;
}

export interface PrivacyView {
  id: string;
  workspace_id: string;
  entity_type: string;
  entity_id: string;
  flags: Record<string, unknown>;
  redacted_preview: string;
  status: PrivacyReviewRow['status'];
  decided_by: string | null;
  decision_reason: string | null;
  created_at: string;
  decided_at: string | null;
}

export interface AuditView {
  seq: number;
  ts: string;
  workspace_id: string;
  actor_id: string | null;
  action: string;
  entity_type: string | null;
  entity_id: string | null;
  payload: Record<string, unknown>;
  payload_hash: string;
  prev_hash: string;
  hash: string;
}

export interface ForgotSubjectResult {
  dry_run: boolean;
  subject_hash: string;
  counts: {
    observations: number;
    skills: number;
    prompts: number;
    outcome_evidence: number;
  };
}

export interface TeamMetricsDay {
  date: string;
  suppressed: boolean;
  active_actors: number | null;
  events: number | null;
  searches: number | null;
  assists: number | null;
  no_matches: number | null;
  skill_outcomes: number | null;
  saves: number | null;
}

export interface TeamMetricsResult {
  workspace_id: string;
  window: { from: string; to: string; days: number };
  measured: true;
  basis: string;
  suppression: {
    min_active_actors: number;
    rule: string;
  };
  days: TeamMetricsDay[];
  suppressed_days: number;
  totals_suppressed: boolean;
  totals: {
    active_actors: number | null;
    events: number | null;
    searches: number | null;
    assists: number | null;
    no_matches: number | null;
    skill_outcomes: number | null;
    saves: number | null;
  };
  weak_topics: Array<{ reason: string; count: number }>;
  freshness: {
    observations: { fresh: number; needs_review: number; drafts: number; archived: number };
    approved_skills: number;
  };
  recently_learned: {
    observations_approved: number;
    skills_created: number;
  };
  never_content: true;
}

const SlugSchema = z
  .string()
  .min(2)
  .max(48)
  .regex(/^[a-z0-9][a-z0-9-]*$/, 'Use lowercase letters, numbers and hyphens (start with letter/number).');
const ActorKeySchema = z
  .string()
  .min(2)
  .max(80)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, 'Use 2-80 characters: letters, numbers, dots, underscores or hyphens.');

function parseOrInvalid<T>(schema: z.ZodType<T>, value: unknown, context: string): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new MemoriumError(
      'invalid_argument',
      `Invalid ${context}.`,
      'Check the input fields and retry.',
      {
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      },
    );
  }
  return parsed.data;
}

function sanitizeReason(raw: string | undefined, maxBytes = 500): string | null {
  if (raw === undefined) return null;
  const cleaned = redactSecretsAndPii(raw).value.trim();
  if (!cleaned) return null;
  return truncateUtf8(cleaned, maxBytes).value;
}

function tokenView(row: TokenRow): TokenView {
  return {
    id: row.id,
    workspace_id: row.workspace_id,
    actor_id: row.actor_id,
    label: row.label,
    prefix: row.prefix,
    scopes: parseTokenScopes(row.scopes_json),
    expires_at: row.expires_at,
    revoked_at: row.revoked_at,
    last_used_at: row.last_used_at,
    created_at: row.created_at,
  };
}

function approvalView(row: ApprovalRequestRow): ApprovalView {
  let payload: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(row.payload_json) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      payload = parsed as Record<string, unknown>;
    }
  } catch {
    payload = {};
  }
  return {
    id: row.id,
    workspace_id: row.workspace_id,
    entity_type: row.entity_type,
    entity_id: row.entity_id,
    requested_by: row.requested_by,
    action: row.action,
    payload,
    status: row.status,
    decided_by: row.decided_by,
    decided_at: row.decided_at,
    reason: row.reason,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function auditView(row: AuditLogRow): AuditView {
  let payload: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(row.payload_json) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      payload = parsed as Record<string, unknown>;
    }
  } catch {
    payload = {};
  }
  return {
    seq: row.seq,
    ts: row.ts,
    workspace_id: row.workspace_id,
    actor_id: row.actor_id,
    action: row.action,
    entity_type: row.entity_type,
    entity_id: row.entity_id,
    payload,
    payload_hash: row.payload_hash,
    prev_hash: row.prev_hash,
    hash: row.hash,
  };
}

function workspaceSummary(row: WorkspaceRow): Record<string, unknown> {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    kind: row.kind,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export class GovernanceService {
  readonly repo: MemoryRepository;
  private readonly nowFn: () => Date;
  private readonly dataDir: string | undefined;
  private readonly env: Record<string, string | undefined>;
  private readonly localAdmin: boolean;
  private readonly auth: AuthContext | null;
  private readonly sharedTransportPolicy: boolean | undefined;
  private readonly systemAutomation:
    | { runId?: string | null; triggeredByActorId?: string | null }
    | undefined;
  private workspaceRow: WorkspaceRow;
  private actorRow: ActorRow | null;
  private roleValue: Role;

  constructor(options: GovernanceServiceOptions) {
    this.repo = options.repository;
    this.nowFn = options.now ?? (() => new Date());
    this.dataDir = options.dataDir;
    this.env = options.env ?? process.env;
    this.localAdmin = options.localAdmin ?? false;
    this.auth = options.auth ?? null;
    this.sharedTransportPolicy = options.sharedTransport;
    this.systemAutomation = options.systemAutomation;
    const now = this.nowIso();
    if (options.auth) {
      this.workspaceRow = options.auth.workspace;
      this.actorRow = options.auth.actor;
      this.roleValue = options.auth.role;
      return;
    }
    if (options.workspaceId) {
      const ws = this.repo.getWorkspaceById(options.workspaceId);
      if (!ws) {
        throw new MemoriumError('not_found', 'Workspace not found.', 'Check the workspace identifier.');
      }
      this.workspaceRow = ws;
    } else if (options.workspaceSlug) {
      const ws = this.repo.getWorkspaceBySlug(options.workspaceSlug);
      if (!ws) {
        throw new MemoriumError('not_found', 'Workspace not found.', 'Check the workspace slug or create it first.');
      }
      this.workspaceRow = ws;
    } else if (options.noDefaultWorkspace) {
      this.workspaceRow = {
        id: 'ws_uninitialized',
        slug: 'uninitialized',
        name: 'Uninitialized',
        kind: 'personal',
        settings_json: '{}',
        created_at: now,
        updated_at: now,
      };
    } else {
      this.workspaceRow = this.repo.getOrCreateDefaultWorkspace(now);
    }
    if (options.actorId) {
      const actor = this.repo.getActorById(options.actorId);
      if (!actor || actor.workspace_id !== this.workspaceRow.id) {
        throw new MemoriumError('forbidden', 'Actor does not belong to the workspace.', 'Use a valid actor.');
      }
      this.actorRow = actor;
    } else if (options.actorKey) {
      this.actorRow = this.repo.getActorByKey(this.workspaceRow.id, options.actorKey);
      if (!this.actorRow) {
        this.actorRow = this.repo.getOrCreateDefaultActor(this.workspaceRow.id, now);
      }
    } else if (options.noDefaultWorkspace && !this.repo.getWorkspaceById(this.workspaceRow.id)) {
      this.actorRow = null;
    } else {
      this.actorRow = this.repo.getOrCreateDefaultActor(this.workspaceRow.id, now);
    }
    const membership = this.actorRow
      ? this.repo.getMembership(this.workspaceRow.id, this.actorRow.id)
      : null;
    this.roleValue = membership?.role ?? (options.localAdmin ? 'owner' : 'member');
  }

  private nowIso(): string {
    return this.nowFn().toISOString();
  }

  get workspaceId(): string {
    return this.workspaceRow.id;
  }

  get workspace(): WorkspaceRow {
    return this.workspaceRow;
  }

  get actorId(): string | null {
    return this.actorRow?.id ?? null;
  }

  get role(): Role {
    return this.roleValue;
  }

  get authContext(): AuthContext | null {
    return this.auth;
  }

  get isLocalAdmin(): boolean {
    return this.localAdmin;
  }

  private usesSharedTransport(): boolean {
    return this.sharedTransportPolicy ?? Boolean(this.auth);
  }

  private requireRoles(allowed: readonly Role[], action: string): void {
    if (this.localAdmin) return;
    if (!allowed.includes(this.roleValue)) {
      throw new MemoriumError(
        'forbidden',
        `Role "${this.roleValue}" is not allowed to ${action}.`,
        `Use an account with role: ${allowed.join(' or ')}.`,
        { role: this.roleValue, required: [...allowed] },
      );
    }
  }

  private resolveTargetWorkspace(workspaceRef?: string): WorkspaceRow {
    if (this.auth) {
      if (
        workspaceRef !== undefined &&
        workspaceRef !== this.workspaceRow.id &&
        workspaceRef !== this.workspaceRow.slug
      ) {
        throw new MemoriumError(
          'forbidden',
          'Payload workspace does not match the authenticated workspace.',
          'Authorization is derived from the token/session; do not pass another workspace.',
        );
      }
      return this.workspaceRow;
    }
    if (!workspaceRef) return this.workspaceRow;
    const bySlug = this.repo.getWorkspaceBySlug(workspaceRef);
    if (bySlug) return bySlug;
    const byId = this.repo.getWorkspaceById(workspaceRef);
    if (byId) return byId;
    throw new MemoriumError('not_found', 'Workspace not found.', 'Check the workspace slug or id.', {
      entity: 'workspace',
    });
  }

  private ensureActor(workspaceId: string, actorKey: string, displayName?: string, kind: ActorKind = 'user'): ActorRow {
    const existing = this.repo.getActorByKey(workspaceId, actorKey);
    if (existing) return existing;
    const now = this.nowIso();
    const row: ActorRow = {
      id: newId('actor'),
      workspace_id: workspaceId,
      kind,
      display_name: displayName?.trim() || actorKey,
      actor_key: actorKey,
      created_at: now,
    };
    this.repo.insertActor(row);
    return row;
  }

  private ensureMembership(workspaceId: string, actorId: string, role: Role): MembershipRow {
    const existing = this.repo.getMembership(workspaceId, actorId);
    const now = this.nowIso();
    if (existing) {
      if (existing.role !== role) {
        if (existing.role === 'owner' && role !== 'owner') {
          const owners = this.repo.listMemberships(workspaceId).filter((membership) => membership.role === 'owner');
          if (owners.length <= 1) {
            throw new MemoriumError(
              'invalid_argument',
              'Cannot demote the last owner of the workspace.',
              'Add another owner before changing this role.',
            );
          }
        }
        const updated: MembershipRow = { ...existing, role, updated_at: now };
        this.repo.updateMembership(updated);
        return updated;
      }
      return existing;
    }
    const row: MembershipRow = {
      workspace_id: workspaceId,
      actor_id: actorId,
      role,
      created_at: now,
      updated_at: now,
    };
    this.repo.insertMembership(row);
    return row;
  }

  private audit(
    workspaceId: string,
    actorId: string | null,
    action: string,
    entityType: string | null,
    entityId: string | null,
    payload: Record<string, unknown>,
  ): AuditLogRow {
    return appendAuditEntry(this.repo, {
      workspaceId,
      actorId,
      action,
      entityType,
      entityId,
      payload,
      ts: this.nowIso(),
    });
  }

  private settingsFor(workspace: WorkspaceRow): Settings {
    return resolveSettings(workspace.settings_json, workspace.kind);
  }

  // ── Sessions y autenticación ─────────────────────────────────────────────

  private sessionTtlMs(): number {
    const raw = this.env.MEMORIUM_UI_SESSION_TTL_HOURS;
    const hours = raw && Number.isFinite(Number(raw)) && Number(raw) > 0 ? Number(raw) : 12;
    return hours * 3_600_000;
  }

  private bootstrapTtlMs(): number {
    const raw = this.env.MEMORIUM_BOOTSTRAP_TTL_MINUTES;
    const minutes =
      raw && Number.isFinite(Number(raw)) && Number(raw) > 0 ? Number(raw) : 24 * 60;
    return minutes * 60_000;
  }

  authenticateToken(rawToken: string): AuthContext {
    const parsed = parseApiToken(rawToken);
    if (!parsed) {
      throw new MemoriumError(
        'unauthorized',
        'Invalid API token.',
        'Use a token in the format mrm_<prefix>_<secret> issued by token_create.',
      );
    }
    const token = this.repo.getTokenByPrefix(parsed.prefix);
    if (!token || !verifySecretCached(parsed.secret, token.secret_hash)) {
      throw new MemoriumError(
        'unauthorized',
        'Invalid API token.',
        'Check the token; secrets are shown once when issued.',
      );
    }
    const now = this.nowFn();
    const nowIso = now.toISOString();
    if (token.revoked_at !== null) {
      throw new MemoriumError(
        'token_revoked',
        'API token has been revoked.',
        'Issue a new token with token_create.',
        { token_id: token.id, prefix: token.prefix },
      );
    }
    if (token.expires_at !== null && Date.parse(token.expires_at) <= now.getTime()) {
      throw new MemoriumError(
        'token_revoked',
        'API token has expired.',
        'Issue a new token with token_create.',
        { token_id: token.id, prefix: token.prefix },
      );
    }
    const workspace = this.repo.getWorkspaceById(token.workspace_id);
    const actor = this.repo.getActorById(token.actor_id);
    if (!workspace || !actor || actor.workspace_id !== workspace.id) {
      throw new MemoriumError(
        'forbidden',
        'Token identity no longer belongs to a valid workspace.',
        'Issue a new token or bootstrap the workspace.',
      );
    }
    const membership = this.repo.getMembership(workspace.id, actor.id);
    if (!membership) {
      throw new MemoriumError(
        'forbidden',
        'Token actor no longer has a workspace membership.',
        'Add a membership or reissue the token; removed memberships invalidate access immediately.',
      );
    }
    const scopes = parseTokenScopes(token.scopes_json);
    if (scopes.role !== undefined && scopes.role !== membership.role) {
      throw new MemoriumError(
        'forbidden',
        'Token role no longer matches the actor membership role.',
        'Reissue the token after a role change; downgraded or removed memberships invalidate old tokens.',
        { token_role: scopes.role, membership_role: membership.role },
      );
    }
    const role = membership.role;
    if (!token.last_used_at || now.getTime() - Date.parse(token.last_used_at) >= 60_000) {
      const updated: TokenRow = { ...token, last_used_at: nowIso };
      this.repo.updateToken(updated);
    }
    return {
      kind: 'token',
      workspace,
      actor,
      role,
      scopes,
      membership,
      tokenId: token.id,
      tokenPrefix: token.prefix,
      uiSessionId: null,
      csrfHash: null,
    };
  }

  authenticateSession(sessionToken: string): AuthContext {
    const sessionHash = hashOpaqueToken(sessionToken);
    const session = this.repo.getUiSessionByHash(sessionHash);
    if (!session) {
      throw new MemoriumError(
        'unauthorized',
        'Invalid UI session.',
        'Sign in again via /api/v1/auth/bootstrap or /api/v1/auth/login.',
      );
    }
    const now = this.nowFn();
    const nowIso = now.toISOString();
    if (session.revoked_at !== null) {
      throw new MemoriumError('token_revoked', 'UI session has been revoked.', 'Sign in again.');
    }
    if (Date.parse(session.expires_at) <= now.getTime()) {
      throw new MemoriumError('token_revoked', 'UI session has expired.', 'Sign in again.');
    }
    const workspace = this.repo.getWorkspaceById(session.workspace_id);
    const actor = this.repo.getActorById(session.actor_id);
    if (!workspace || !actor || actor.workspace_id !== workspace.id) {
      throw new MemoriumError('forbidden', 'UI session identity is no longer valid.', 'Sign in again.');
    }
    const membership = this.repo.getMembership(workspace.id, actor.id);
    if (!membership) {
      throw new MemoriumError('forbidden', 'Session actor has no workspace membership.', 'Sign in again.');
    }
    if (now.getTime() - Date.parse(session.last_seen_at) >= 60_000) {
      this.repo.updateUiSession({ ...session, last_seen_at: nowIso });
    }
    return {
      kind: 'session',
      workspace,
      actor,
      role: membership.role,
      scopes: {},
      membership,
      tokenId: null,
      tokenPrefix: null,
      uiSessionId: session.id,
      csrfHash: session.csrf_hash,
    };
  }

  verifyCsrf(auth: AuthContext, provided: string | undefined): void {
    if (auth.kind !== 'session') return;
    if (!provided || !auth.csrfHash) {
      throw new MemoriumError(
        'forbidden',
        'CSRF token is required for cookie-authenticated mutations.',
        'Send the x-memorium-csrf header with the csrf_token returned at login/me.',
      );
    }
    const providedHash = hashOpaqueToken(provided);
    if (!timingSafeEqualString(providedHash, auth.csrfHash)) {
      throw new MemoriumError(
        'forbidden',
        'CSRF token is invalid.',
        'Reload the UI session and reuse the csrf cookie value in x-memorium-csrf.',
      );
    }
  }

  private issueUiSession(auth: AuthContext, kind: 'bootstrap' | 'login' | 'local'): {
    session_token: string;
    csrf_token: string;
    expires_at: string;
    auth: AuthContext;
  } {
    const now = this.nowFn();
    const nowIso = now.toISOString();
    const sessionToken = generateOpaqueToken(32);
    const csrfToken = generateOpaqueToken(24);
    const expiresAt = new Date(now.getTime() + this.sessionTtlMs()).toISOString();
    const row: UiSessionRow = {
      id: newId('ui_session'),
      workspace_id: auth.workspace.id,
      actor_id: auth.actor.id,
      session_hash: hashOpaqueToken(sessionToken),
      csrf_hash: hashOpaqueToken(csrfToken),
      expires_at: expiresAt,
      revoked_at: null,
      created_at: nowIso,
      last_seen_at: nowIso,
    };
    this.repo.insertUiSession(row);
    const auditAction =
      kind === 'bootstrap' ? 'auth.bootstrap' : kind === 'local' ? 'auth.local_dashboard' : 'auth.login';
    this.audit(auth.workspace.id, auth.actor.id, auditAction, 'ui_session', row.id, {
      actor_id: auth.actor.id,
      role: auth.role,
      expires_at: expiresAt,
    });
    return {
      session_token: sessionToken,
      csrf_token: csrfToken,
      expires_at: expiresAt,
      auth: { ...auth, kind: 'session', uiSessionId: row.id, csrfHash: row.csrf_hash },
    };
  }

  exchangeBootstrapToken(rawToken: string): {
    session_token: string;
    csrf_token: string;
    expires_at: string;
    workspace_id: string;
    workspace_slug: string;
    actor_id: string;
    role: Role;
  } {
    const parsed = parseBootstrapToken(rawToken);
    if (!parsed) {
      throw new MemoriumError(
        'unauthorized',
        'Invalid bootstrap token.',
        'Use the one-time mboot_<prefix>_<secret> token shown when the workspace was bootstrapped.',
      );
    }
    const row = this.repo.getBootstrapTokenByPrefix(parsed.prefix);
    if (!row || !verifySecret(parsed.secret, row.token_hash)) {
      throw new MemoriumError('unauthorized', 'Invalid bootstrap token.', 'Request a new bootstrap token.');
    }
    const now = this.nowFn();
    const nowIso = now.toISOString();
    if (row.used_at !== null) {
      throw new MemoriumError(
        'token_revoked',
        'Bootstrap token has already been used.',
        'Bootstrap tokens are single-use; request a new one as owner.',
      );
    }
    if (Date.parse(row.expires_at) <= now.getTime()) {
      throw new MemoriumError('token_revoked', 'Bootstrap token has expired.', 'Request a new bootstrap token.');
    }
    const workspace = this.repo.getWorkspaceById(row.workspace_id);
    const actor = this.repo.getActorById(row.actor_id);
    if (!workspace || !actor) {
      throw new MemoriumError('forbidden', 'Bootstrap token identity is invalid.', 'Bootstrap the workspace again.');
    }
    const membership = this.repo.getMembership(workspace.id, actor.id);
    if (!membership) {
      throw new MemoriumError('forbidden', 'Bootstrap actor has no membership.', 'Check workspace bootstrap.');
    }
    const consumed = this.repo.transaction(() => {
      const fresh = this.repo.getBootstrapTokenByPrefix(parsed.prefix);
      if (!fresh || fresh.used_at !== null) return false;
      this.repo.updateBootstrapToken({ ...fresh, used_at: nowIso });
      return true;
    });
    if (!consumed) {
      throw new MemoriumError('token_revoked', 'Bootstrap token has already been used.', 'Bootstrap tokens are single-use.');
    }
    const auth: AuthContext = {
      kind: 'token',
      workspace,
      actor,
      role: membership.role,
      scopes: {},
      membership,
      tokenId: null,
      tokenPrefix: null,
      uiSessionId: null,
      csrfHash: null,
    };
    const issued = this.issueUiSession(auth, 'bootstrap');
    return {
      session_token: issued.session_token,
      csrf_token: issued.csrf_token,
      expires_at: issued.expires_at,
      workspace_id: workspace.id,
      workspace_slug: workspace.slug,
      actor_id: actor.id,
      role: membership.role,
    };
  }

  exchangeApiTokenForSession(rawToken: string): {
    session_token: string;
    csrf_token: string;
    expires_at: string;
    workspace_id: string;
    workspace_slug: string;
    actor_id: string;
    role: Role;
  } {
    const auth = this.authenticateToken(rawToken);
    const issued = this.issueUiSession(auth, 'login');
    return {
      session_token: issued.session_token,
      csrf_token: issued.csrf_token,
      expires_at: issued.expires_at,
      workspace_id: auth.workspace.id,
      workspace_slug: auth.workspace.slug,
      actor_id: auth.actor.id,
      role: auth.role,
    };
  }

  /**
   * Sesión de UI local emitida por `memorium dashboard` en loopback. Sólo puede
   * invocarse desde un contexto `localAdmin` (proceso CLI/servidor local, nunca
   * desde el payload de una petición HTTP). Garantiza una membership real para
   * que la sesión resultante pase por el mismo RBAC que cualquier otra sesión.
   */
  issueLocalDashboardSession(input: {
    workspaceSlug?: string;
    actorKey?: string;
    actorName?: string;
  } = {}): {
    session_token: string;
    csrf_token: string;
    expires_at: string;
    workspace_id: string;
    workspace_slug: string;
    workspace_name: string;
    actor_id: string;
    actor_key: string;
    display_name: string;
    role: Role;
  } {
    if (!this.localAdmin) {
      throw new MemoriumError(
        'forbidden',
        'Local dashboard sessions require a local admin context.',
        'Run "memorium dashboard" on the local device or sign in with a bootstrap/API token.',
      );
    }
    const now = this.nowFn();
    const nowIso = now.toISOString();
    let workspace: WorkspaceRow | null = null;
    if (input.workspaceSlug) {
      workspace = this.repo.getWorkspaceBySlug(input.workspaceSlug);
      if (!workspace && input.workspaceSlug === DEFAULT_WORKSPACE_SLUG) {
        workspace = this.repo.getOrCreateDefaultWorkspace(nowIso);
      }
      if (!workspace) {
        throw new MemoriumError(
          'not_found',
          'Workspace not found.',
          'Check the workspace slug with "memorium workspace list".',
          { entity: 'workspace' },
        );
      }
    } else {
      workspace =
        this.repo.getWorkspaceBySlug(DEFAULT_WORKSPACE_SLUG) ??
        this.repo.listWorkspaces()[0] ??
        this.repo.getOrCreateDefaultWorkspace(nowIso);
    }
    const requestedKey = input.actorKey ?? this.env.MEMORIUM_ACTOR_KEY?.trim();
    const requestedName =
      input.actorName?.trim() || this.env.MEMORIUM_ACTOR_NAME?.trim() || undefined;
    const existingMemberships = this.repo.listMemberships(workspace.id);
    let actor: ActorRow | null = null;
    let membership: MembershipRow | null = null;
    if (requestedKey) {
      actor = this.repo.getActorByKey(workspace.id, requestedKey);
      if (!actor) {
        actor = {
          id: newId('actor'),
          workspace_id: workspace.id,
          kind: 'user',
          display_name: requestedName || requestedKey,
          actor_key: requestedKey,
          created_at: nowIso,
        };
        this.repo.insertActor(actor);
      }
      membership = this.repo.getMembership(workspace.id, actor.id);
    } else {
      const ownerMembership = existingMemberships.find((membershipRow) => membershipRow.role === 'owner');
      if (ownerMembership) {
        membership = ownerMembership;
        actor = this.repo.getActorById(ownerMembership.actor_id);
      }
    }
    if (!actor) {
      actor = this.repo.getOrCreateDefaultActor(workspace.id, nowIso);
      membership = membership ?? this.repo.getMembership(workspace.id, actor.id);
    }
    const ownerExisted = existingMemberships.some((membershipRow) => membershipRow.role === 'owner');
    if (!membership) {
      const ensured: MembershipRow = {
        workspace_id: workspace.id,
        actor_id: actor.id,
        role: 'owner',
        created_at: nowIso,
        updated_at: nowIso,
      };
      this.repo.transaction(() => {
        this.repo.insertMembership(ensured);
        this.audit(workspace.id, actor.id, 'membership.bootstrap_local_dashboard', 'membership', actor.id, {
          actor_id: actor.id,
          role: 'owner',
        });
      });
      membership = ensured;
    } else if (!requestedKey && !ownerExisted && membership.role !== 'owner') {
      const previousRole = membership.role;
      const promoted: MembershipRow = { ...membership, role: 'owner', updated_at: nowIso };
      this.repo.transaction(() => {
        this.repo.updateMembership(promoted);
        this.audit(workspace.id, actor.id, 'membership.role_change', 'membership', actor.id, {
          actor_id: actor.id,
          from: previousRole,
          role: 'owner',
          reason: 'local_dashboard',
        });
      });
      membership = promoted;
    }
    const role = membership.role;
    const auth: AuthContext = {
      kind: 'token',
      workspace,
      actor,
      role,
      scopes: {},
      membership,
      tokenId: null,
      tokenPrefix: null,
      uiSessionId: null,
      csrfHash: null,
    };
    const issued = this.issueUiSession(auth, 'local');
    return {
      session_token: issued.session_token,
      csrf_token: issued.csrf_token,
      expires_at: issued.expires_at,
      workspace_id: workspace.id,
      workspace_slug: workspace.slug,
      workspace_name: workspace.name,
      actor_id: actor.id,
      actor_key: actor.actor_key,
      display_name: actor.display_name,
      role,
    };
  }

  logoutSession(sessionToken: string): { revoked: boolean } {
    const hash = hashOpaqueToken(sessionToken);
    const session = this.repo.getUiSessionByHash(hash);
    if (!session) return { revoked: false };
    if (session.revoked_at === null) {
      const now = this.nowIso();
      this.repo.updateUiSession({ ...session, revoked_at: now, last_seen_at: now });
      this.audit(session.workspace_id, session.actor_id, 'auth.logout', 'ui_session', session.id, {});
    }
    return { revoked: true };
  }

  // ── Workspaces, memberships y tokens ────────────────────────────────────

  createWorkspace(input: {
    slug: string;
    name: string;
    kind?: WorkspaceKind;
    ownerKey?: string;
    ownerName?: string;
    bootstrap?: boolean;
    bootstrapTtlMinutes?: number;
  }): {
    workspace: Record<string, unknown>;
    owner: { actor_id: string; actor_key: string; role: Role };
    bootstrap_token: string | null;
    bootstrap_expires_at: string | null;
  } {
    this.requireRoles(['owner'], 'create workspaces');
    const slug = parseOrInvalid(SlugSchema, input.slug, 'workspace slug');
    const name = input.name.trim();
    if (!name || name.length > 120) {
      throw new MemoriumError('invalid_argument', 'Invalid workspace name.', 'Use 1-120 characters.');
    }
    const kind = input.kind ?? 'team';
    if (!(WORKSPACE_KINDS as readonly string[]).includes(kind)) {
      throw new MemoriumError('invalid_argument', 'Invalid workspace kind.', `Use one of: ${WORKSPACE_KINDS.join(', ')}.`);
    }
    if (this.repo.getWorkspaceBySlug(slug)) {
      throw new MemoriumError('invalid_argument', 'Workspace slug already exists.', 'Choose another slug.');
    }
    const ownerKey = parseOrInvalid(ActorKeySchema, input.ownerKey ?? 'owner', 'owner actor key');
    const now = this.nowFn();
    const nowIso = now.toISOString();
    const workspaceRow: WorkspaceRow = {
      id: newId('workspace', now.getTime()),
      slug,
      name,
      kind,
      settings_json: JSON.stringify(defaultSettingsForWorkspaceKind(kind)),
      created_at: nowIso,
      updated_at: nowIso,
    };
    const ownerActor: ActorRow = {
      id: newId('actor', now.getTime()),
      workspace_id: workspaceRow.id,
      kind: 'user',
      display_name: input.ownerName?.trim() || ownerKey,
      actor_key: ownerKey,
      created_at: nowIso,
    };
    const membership: MembershipRow = {
      workspace_id: workspaceRow.id,
      actor_id: ownerActor.id,
      role: 'owner',
      created_at: nowIso,
      updated_at: nowIso,
    };
    let bootstrapToken: string | null = null;
    let bootstrapExpiresAt: string | null = null;
    this.repo.transaction(() => {
      this.repo.insertWorkspace(workspaceRow);
      this.repo.insertActor(ownerActor);
      this.repo.insertMembership(membership);
      this.audit(workspaceRow.id, ownerActor.id, 'workspace.create', 'workspace', workspaceRow.id, {
        slug,
        name,
        kind,
        owner_actor_id: ownerActor.id,
      });
      if (input.bootstrap !== false) {
        const generated = generateBootstrapToken();
        const ttlMinutes =
          input.bootstrapTtlMinutes ??
          (this.bootstrapTtlMs() / 60_000);
        bootstrapExpiresAt = new Date(now.getTime() + ttlMinutes * 60_000).toISOString();
        const row: BootstrapTokenRow = {
          id: newId('bootstrap'),
          workspace_id: workspaceRow.id,
          actor_id: ownerActor.id,
          prefix: generated.prefix,
          token_hash: generated.tokenHash,
          expires_at: bootstrapExpiresAt,
          used_at: null,
          created_at: nowIso,
        };
        this.repo.insertBootstrapToken(row);
        bootstrapToken = generated.token;
        this.audit(workspaceRow.id, ownerActor.id, 'bootstrap.create', 'bootstrap_token', row.id, {
          prefix: generated.prefix,
          actor_id: ownerActor.id,
          expires_at: bootstrapExpiresAt,
        });
      }
    });
    return {
      workspace: workspaceSummary(workspaceRow),
      owner: { actor_id: ownerActor.id, actor_key: ownerActor.actor_key, role: 'owner' },
      bootstrap_token: bootstrapToken,
      bootstrap_expires_at: bootstrapExpiresAt,
    };
  }

  listWorkspaces(): {
    workspaces: Array<Record<string, unknown> & { role: Role; actor_count: number }>;
  } {
    const rows = this.auth
      ? [this.workspaceRow]
      : this.localAdmin
        ? this.repo.listWorkspaces()
        : [this.workspaceRow];
    return {
      workspaces: rows.map((row) => {
        const memberships = this.repo.listMemberships(row.id);
        const role = this.auth
          ? this.roleValue
          : memberships.find((m) => m.actor_id === this.actorRow?.id)?.role ??
            (this.localAdmin ? 'owner' : this.roleValue);
        return {
          ...workspaceSummary(row),
          role,
          actor_count: memberships.length,
        };
      }),
    };
  }

  createBootstrapToken(input: {
    workspaceRef?: string;
    actorKey?: string;
    expiresMinutes?: number;
  } = {}): {
    bootstrap_token: string;
    prefix: string;
    expires_at: string;
    workspace_id: string;
    workspace_slug: string;
    actor_id: string;
    actor_key: string;
  } {
    this.requireRoles(['owner'], 'create bootstrap tokens');
    const target = this.resolveTargetWorkspace(input.workspaceRef);
    const now = this.nowFn();
    const nowIso = now.toISOString();
    let actor: ActorRow | null = null;
    if (input.actorKey) {
      const key = parseOrInvalid(ActorKeySchema, input.actorKey, 'actor key');
      actor = this.repo.getActorByKey(target.id, key);
      if (!actor) {
        throw new MemoriumError('not_found', 'Actor not found in workspace.', 'Add the membership first or omit actorKey.');
      }
      const membership = this.repo.getMembership(target.id, actor.id);
      if (!membership || (membership.role !== 'owner' && membership.role !== 'approver')) {
        throw new MemoriumError(
          'forbidden',
          'Bootstrap tokens can only be issued for owner/approver actors.',
          'Choose an owner/approver membership.',
        );
      }
    } else {
      const memberships = this.repo.listMemberships(target.id).filter((m) => m.role === 'owner');
      const ownerMembership = memberships[0];
      if (!ownerMembership) {
        throw new MemoriumError('not_found', 'Workspace has no owner membership.', 'Bootstrap the workspace first.');
      }
      actor = this.repo.getActorById(ownerMembership.actor_id);
    }
    if (!actor) {
      throw new MemoriumError('not_found', 'Actor not found.', 'Check the actor key.');
    }
    const generated = generateBootstrapToken();
    const minutes =
      input.expiresMinutes ??
      this.bootstrapTtlMs() / 60_000;
    const expiresAt = new Date(now.getTime() + minutes * 60_000).toISOString();
    const row: BootstrapTokenRow = {
      id: newId('bootstrap'),
      workspace_id: target.id,
      actor_id: actor.id,
      prefix: generated.prefix,
      token_hash: generated.tokenHash,
      expires_at: expiresAt,
      used_at: null,
      created_at: nowIso,
    };
    this.repo.transaction(() => {
      this.repo.insertBootstrapToken(row);
      this.audit(target.id, this.actorRow?.id ?? actor.id, 'bootstrap.create', 'bootstrap_token', row.id, {
        prefix: generated.prefix,
        actor_id: actor.id,
        expires_at: expiresAt,
      });
    });
    return {
      bootstrap_token: generated.token,
      prefix: generated.prefix,
      expires_at: expiresAt,
      workspace_id: target.id,
      workspace_slug: target.slug,
      actor_id: actor.id,
      actor_key: actor.actor_key,
    };
  }

  updateWorkspaceSettings(
    overrides: unknown,
    workspaceRef?: string,
  ): { workspace_id: string; workspace_slug: string; settings: Settings; changed_keys: string[] } {
    this.requireRoles(['owner'], 'update workspace settings');
    const target = this.resolveTargetWorkspace(workspaceRef);
    const fresh = this.repo.getWorkspaceById(target.id) ?? target;
    const merged = mergeSettingsJson(fresh.settings_json, overrides, { workspaceKind: fresh.kind });
    const now = this.nowIso();
    const changedKeys =
      overrides && typeof overrides === 'object' && !Array.isArray(overrides)
        ? Object.keys(overrides as Record<string, unknown>).sort()
        : [];
    if (changedKeys.includes('automation')) {
      const configuredKey = merged.settings.automation.actor_key;
      const existingActor = this.repo.getActorByKey(target.id, configuredKey);
      if (existingActor && existingActor.kind !== 'service') {
        throw new MemoriumError(
          'invalid_argument',
          `automation.actor_key "${configuredKey}" is already used by a non-service actor.`,
          'Choose a dedicated actor_key for automation (for example "memorium-automation").',
          { actor_key: configuredKey, actor_kind: existingActor.kind },
        );
      }
    }
    this.repo.transaction(() => {
      this.repo.updateWorkspaceSettings(target.id, merged.json, now);
      this.audit(target.id, this.actorRow?.id ?? null, 'workspace.settings_update', 'workspace', target.id, {
        changed_keys: changedKeys,
        ...(changedKeys.includes('automation')
          ? { automation: summarizeAutomationSettings(merged.settings.automation) }
          : {}),
      });
    });
    return {
      workspace_id: target.id,
      workspace_slug: target.slug,
      settings: merged.settings,
      changed_keys: changedKeys,
    };
  }

  addMembership(input: {
    actorKey: string;
    actorName?: string;
    role: Role;
    actorKind?: ActorKind;
    workspaceRef?: string;
  }): MembershipView {
    this.requireRoles(['owner'], 'manage memberships');
    const target = this.resolveTargetWorkspace(input.workspaceRef);
    const actorKey = parseOrInvalid(ActorKeySchema, input.actorKey, 'actor key');
    if (!isRole(input.role)) {
      throw new MemoriumError('invalid_argument', 'Invalid role.', `Use one of: ${ROLES.join(', ')}.`);
    }
    const actorKind: ActorKind = input.actorKind ?? 'user';
    const result = this.repo.transaction(() => {
      const actor = this.ensureActor(target.id, actorKey, input.actorName, actorKind);
      const membership = this.ensureMembership(target.id, actor.id, input.role);
      this.audit(target.id, this.actorRow?.id ?? null, 'membership.add', 'membership', actor.id, {
        actor_id: actor.id,
        actor_key: actor.actor_key,
        role: membership.role,
      });
      return { actor, membership };
    });
    return {
      workspace_id: result.membership.workspace_id,
      workspace_slug: target.slug,
      actor_id: result.actor.id,
      actor_key: result.actor.actor_key,
      display_name: result.actor.display_name,
      actor_kind: result.actor.kind,
      role: result.membership.role,
      created_at: result.membership.created_at,
      updated_at: result.membership.updated_at,
    };
  }

  listMemberships(workspaceRef?: string): { memberships: MembershipView[] } {
    this.requireRoles(['owner', 'approver'], 'list memberships');
    const target = this.resolveTargetWorkspace(workspaceRef);
    const memberships = this.repo.listMemberships(target.id).map((membership) => {
      const actor = this.repo.getActorById(membership.actor_id);
      return {
        workspace_id: membership.workspace_id,
        workspace_slug: target.slug,
        actor_id: membership.actor_id,
        actor_key: actor?.actor_key ?? '',
        display_name: actor?.display_name ?? '',
        actor_kind: actor?.kind ?? 'user',
        role: membership.role,
        created_at: membership.created_at,
        updated_at: membership.updated_at,
      };
    });
    return { memberships };
  }

  removeMembership(input: { actorId?: string; actorKey?: string; workspaceRef?: string }): {
    removed: boolean;
    actor_id: string;
    role: Role;
  } {
    this.requireRoles(['owner'], 'manage memberships');
    const target = this.resolveTargetWorkspace(input.workspaceRef);
    const actor = input.actorId
      ? this.repo.getActorById(input.actorId)
      : input.actorKey
        ? this.repo.getActorByKey(target.id, input.actorKey)
        : null;
    if (!actor || actor.workspace_id !== target.id) {
      throw new MemoriumError('not_found', 'Membership actor not found.', 'List memberships and retry.');
    }
    const membership = this.repo.getMembership(target.id, actor.id);
    if (!membership) {
      throw new MemoriumError('not_found', 'Membership not found.', 'List memberships and retry.');
    }
    if (membership.role === 'owner') {
      const owners = this.repo.listMemberships(target.id).filter((m) => m.role === 'owner');
      if (owners.length <= 1) {
        throw new MemoriumError(
          'invalid_argument',
          'Cannot remove the last owner of the workspace.',
          'Add another owner first.',
        );
      }
    }
    this.repo.transaction(() => {
      this.repo.deleteMembership(target.id, actor.id);
      this.audit(target.id, this.actorRow?.id ?? null, 'membership.remove', 'membership', actor.id, {
        actor_id: actor.id,
        role: membership.role,
      });
    });
    return { removed: true, actor_id: actor.id, role: membership.role };
  }

  createToken(input: {
    actorKey: string;
    actorName?: string;
    role: Role;
    label?: string;
    expiresInDays?: number;
    expiresAt?: string;
    scopes?: unknown;
    workspaceRef?: string;
  }): {
    token: string;
    token_meta: TokenView;
    actor: { actor_id: string; actor_key: string; role: Role };
    workspace: { id: string; slug: string };
    expires_at: string | null;
  } {
    this.requireRoles(['owner'], 'create tokens');
    const target = this.resolveTargetWorkspace(input.workspaceRef);
    const actorKey = parseOrInvalid(ActorKeySchema, input.actorKey, 'actor key');
    if (!isRole(input.role)) {
      throw new MemoriumError('invalid_argument', 'Invalid role.', `Use one of: ${ROLES.join(', ')}.`);
    }
    let scopesParsed: TokenScopes = {};
    if (input.scopes !== undefined) {
      try {
        scopesParsed = parseRawTokenScopes(input.scopes);
      } catch (error) {
        throw new MemoriumError(
          'invalid_argument',
          'Invalid token scopes.',
          'Use scopes with optional role, profile, projects, scopes (private|project|team|global) or tools.',
          { issues: error instanceof Error ? error.message : 'invalid scopes' },
        );
      }
    }
    if (scopesParsed.role !== undefined && scopesParsed.role !== input.role) {
      throw new MemoriumError(
        'invalid_argument',
        'Token scopes.role must match the token role.',
        'Set role once (argument or scopes.role, not both differently).',
      );
    }
    const scopes: TokenScopes = { ...scopesParsed, role: input.role };
    let expiresAt: string | null = null;
    if (input.expiresAt !== undefined) {
      const ms = Date.parse(input.expiresAt);
      if (!Number.isFinite(ms) || ms <= this.nowFn().getTime()) {
        throw new MemoriumError('invalid_argument', 'expiresAt must be a future ISO timestamp.', 'Use a future UTC timestamp.');
      }
      expiresAt = new Date(ms).toISOString();
    } else if (input.expiresInDays !== undefined) {
      if (!Number.isFinite(input.expiresInDays) || input.expiresInDays <= 0 || input.expiresInDays > 3650) {
        throw new MemoriumError('invalid_argument', 'expiresInDays must be between 1 and 3650.', 'Choose a positive duration.');
      }
      expiresAt = new Date(this.nowFn().getTime() + input.expiresInDays * 86_400_000).toISOString();
    }
    const generated = generateApiToken();
    const now = this.nowIso();
    const result = this.repo.transaction(() => {
      const actor = this.ensureActor(target.id, actorKey, input.actorName, 'user');
      const membership = this.ensureMembership(target.id, actor.id, input.role);
      const row: TokenRow = {
        id: newId('token'),
        workspace_id: target.id,
        actor_id: actor.id,
        label: input.label?.trim().slice(0, 120) ?? '',
        prefix: generated.prefix,
        secret_hash: generated.secretHash,
        scopes_json: JSON.stringify(scopes),
        expires_at: expiresAt,
        revoked_at: null,
        last_used_at: null,
        created_at: now,
      };
      this.repo.insertToken(row);
      this.audit(target.id, this.actorRow?.id ?? null, 'token.create', 'token', row.id, {
        prefix: row.prefix,
        actor_id: actor.id,
        actor_key: actor.actor_key,
        role: membership.role,
        scopes: {
          profile: scopes.profile ?? null,
          projects: scopes.projects ?? null,
          scopes: scopes.scopes ?? null,
          tools: scopes.tools ?? null,
        },
        expires_at: expiresAt,
      });
      return { actor, membership, row };
    });
    return {
      token: generated.token,
      token_meta: tokenView(result.row),
      actor: {
        actor_id: result.actor.id,
        actor_key: result.actor.actor_key,
        role: result.membership.role,
      },
      workspace: { id: target.id, slug: target.slug },
      expires_at: expiresAt,
    };
  }

  listTokens(workspaceRef?: string): { tokens: TokenView[] } {
    this.requireRoles(['owner'], 'list tokens');
    const target = this.resolveTargetWorkspace(workspaceRef);
    return { tokens: this.repo.listTokens(target.id).map(tokenView) };
  }

  revokeToken(input: { tokenId?: string; prefix?: string; workspaceRef?: string }): {
    revoked: boolean;
    token: TokenView;
  } {
    this.requireRoles(['owner'], 'revoke tokens');
    const target = this.resolveTargetWorkspace(input.workspaceRef);
    let row: TokenRow | null = null;
    if (input.tokenId) {
      const raw = input.tokenId.trim();
      if (isFullId(raw, 'token')) {
        row = this.repo.getTokenById(target.id, raw);
      } else {
        const matches = this.repo.listTokens(target.id).filter((token) => token.id.startsWith(raw) || token.prefix === raw);
        if (matches.length > 1) {
          throw new MemoriumError('ambiguous_id', 'Token prefix matches more than one token.', 'Use the full token id.');
        }
        row = matches[0] ?? null;
      }
    } else if (input.prefix) {
      const found = this.repo.getTokenByPrefix(input.prefix);
      row = found && found.workspace_id === target.id ? found : null;
    }
    if (!row) {
      throw new MemoriumError('not_found', 'Token not found.', 'List tokens with token_list.');
    }
    if (row.revoked_at !== null) {
      return { revoked: false, token: tokenView(row) };
    }
    const now = this.nowIso();
    const updated: TokenRow = { ...row, revoked_at: now };
    this.repo.transaction(() => {
      this.repo.updateToken(updated);
      this.audit(target.id, this.actorRow?.id ?? null, 'token.revoke', 'token', row.id, {
        prefix: row.prefix,
        actor_id: row.actor_id,
      });
    });
    return { revoked: true, token: tokenView(updated) };
  }

  // ── Aprobaciones ────────────────────────────────────────────────────────

  listApprovals(input: {
    status?: ApprovalRequestRow['status'];
    entityType?: string;
    entityId?: string;
    limit?: number;
    workspaceRef?: string;
  } = {}): { approvals: ApprovalView[]; count: number } {
    this.requireRoles(['owner', 'approver'], 'list approvals');
    const target = this.resolveTargetWorkspace(input.workspaceRef);
    const rows = this.repo.listApprovalRequests(target.id, {
      ...(input.status !== undefined ? { status: input.status } : {}),
      ...(input.entityType !== undefined ? { entityType: input.entityType } : {}),
      ...(input.entityId !== undefined ? { entityId: input.entityId } : {}),
      limit: Math.min(Math.max(input.limit ?? 100, 1), 500),
    });
    const approvals = rows.map(approvalView);
    return { approvals, count: approvals.length };
  }

  decideApproval(input: {
    id: string;
    decision: 'approve' | 'reject';
    reason?: string;
    workspaceRef?: string;
  }): {
    approval: ApprovalView;
    result: Record<string, unknown>;
  } {
    if (!this.systemAutomation) this.requireRoles(['owner', 'approver'], 'decide approvals');
    const target = this.resolveTargetWorkspace(input.workspaceRef);
    if (input.decision !== 'approve' && input.decision !== 'reject') {
      throw new MemoriumError('invalid_argument', 'decision must be approve or reject.', 'Use approve or reject.');
    }
    const now = this.nowFn();
    const nowIso = now.toISOString();
    const request = this.repo.getApprovalRequest(target.id, input.id);
    if (!request) {
      throw new MemoriumError('not_found', 'Approval request not found.', 'List approvals with approval_list.');
    }
    if (request.status !== 'pending') {
      throw new MemoriumError(
        'invalid_argument',
        `Approval request is already ${request.status}.`,
        'Only pending requests can be decided.',
        { status: request.status },
      );
    }
    const reasonClean = sanitizeReason(input.reason);
    if (input.decision === 'reject') {
      if (!reasonClean) {
        throw new MemoriumError('invalid_argument', 'Rejection requires a reason.', 'Provide a reason for the audit log.');
      }
      const updated: ApprovalRequestRow = {
        ...request,
        status: 'rejected',
        decided_by: this.actorRow?.id ?? null,
        decided_at: nowIso,
        reason: reasonClean,
        updated_at: nowIso,
      };
      this.repo.transaction(() => {
        this.repo.updateApprovalRequest(updated);
        this.audit(target.id, this.actorRow?.id ?? null, 'approval.reject', request.entity_type, request.entity_id, {
          approval_id: request.id,
          action: request.action,
          reason: reasonClean,
        });
      });
      return {
        approval: approvalView(updated),
        result: { rejected: true },
      };
    }

    const payload = approvalView(request).payload;
    if (request.entity_type === 'observation') {
      const row = this.repo.getObservation(target.id, request.entity_id);
      if (!row || row.deleted_at !== null) {
        throw new MemoriumError('not_found', 'Observation for approval not found.', 'The entity may have been deleted.');
      }
      const settings = this.settingsFor(target);
      if (this.usesSharedTransport() && row.scope === 'global' && !settings.global_sharing_enabled) {
        throw new MemoriumError(
          'scope_forbidden',
          'Global scope is disabled for this workspace.',
          'An owner must enable global_sharing_enabled.',
          { scope: 'global' },
        );
      }
      if (row.scope === 'private' && this.usesSharedTransport() && !settings.shared_transport_allow_private) {
        throw new MemoriumError(
          'scope_forbidden',
          'Private scope is rejected on shared transport by policy.',
          'Private observations stay local.',
          { scope: 'private' },
        );
      }
      const scan = scanObservationPrivacy(row);
      if (scan.blocked) {
        const review = this.ensurePrivacyReview(target.id, 'observation', row.id, scan);
        this.audit(target.id, this.actorRow?.id ?? null, 'approval.blocked', 'observation', row.id, {
          approval_id: request.id,
          code: 'privacy_blocked',
          review_id: review.id,
          secret_kinds: scan.flags.secret_kinds,
          pii_kinds: scan.flags.pii_kinds,
        });
        throw privacyBlockedError(
          scan,
          `Privacy review ${review.id} recorded; redact or suppress before approving.`,
        );
      }
      if (scan.flags.has_pii) {
        const resolved = this.repo
          .listPrivacyReviews(target.id, { entityType: 'observation', entityId: row.id })
          .some((review) => review.status === 'redacted' || review.status === 'kept');
        if (!resolved) {
          const review = this.ensurePrivacyReview(target.id, 'observation', row.id, scan);
          this.audit(target.id, this.actorRow?.id ?? null, 'approval.blocked', 'observation', row.id, {
            approval_id: request.id,
            code: 'privacy_blocked',
            review_id: review.id,
            secret_kinds: scan.flags.secret_kinds,
            pii_kinds: scan.flags.pii_kinds,
          });
          throw new MemoriumError(
            'privacy_blocked',
            'Observation has PII flags pending a privacy decision.',
            `Decide privacy review ${review.id} (redact/keep/suppress) before approving.`,
            {
              privacy_review_id: review.id,
              flags: {
                pii_kinds: scan.flags.pii_kinds,
                secret_kinds: scan.flags.secret_kinds,
                redacted_preview: scan.redacted_preview,
              },
            },
          );
        }
      }
      const updatedRow: ObservationRow = {
        ...row,
        status: 'approved',
        updated_at: nowIso,
        revision: row.revision + 1,
      };
      const updatedRequest: ApprovalRequestRow = {
        ...request,
        status: 'approved',
        decided_by: this.actorRow?.id ?? null,
        decided_at: nowIso,
        reason: reasonClean,
        updated_at: nowIso,
      };
      this.repo.transaction(() => {
        this.repo.updateObservation(updatedRow);
        recordLocalObservationSync(this.repo, target.id, updatedRow.id, nowIso);
        this.repo.updateApprovalRequest(updatedRequest);
        this.audit(target.id, this.actorRow?.id ?? null, 'approval.approve', 'observation', row.id, {
          approval_id: request.id,
          action: request.action,
          scope: row.scope,
          reason: reasonClean,
          privacy_clean: true,
        });
      });
      return {
        approval: approvalView(updatedRequest),
        result: { approved: true, entity_type: 'observation', entity_id: row.id, status: 'approved' },
      };
    }

    if (request.entity_type === 'project_context') {
      const context = this.repo.getProjectContext(target.id, request.entity_id);
      if (!context || context.deleted_at !== null) {
        throw new MemoriumError('not_found', 'Project context for approval not found.', 'The entity may have been deleted.');
      }
      const contextScan = scanPrivacyText([
        { field: 'name', value: context.name },
        { field: 'goals', value: context.goals_json },
        { field: 'conventions', value: context.conventions_json },
        { field: 'constraints', value: context.constraints_json },
        { field: 'references', value: context.references_json },
      ]);
      if (contextScan.blocked) {
        const review = this.ensurePrivacyReview(target.id, 'project_context' as never, context.id, contextScan);
        this.audit(target.id, this.actorRow?.id ?? null, 'approval.blocked', 'project_context', context.id, {
          approval_id: request.id,
          code: 'privacy_blocked',
          review_id: review.id,
          secret_kinds: contextScan.flags.secret_kinds,
        });
        throw privacyBlockedError(
          contextScan,
          `Privacy review ${review.id} recorded; redact or suppress before approving the context.`,
        );
      }
      const settings = this.settingsFor(target);
      if (context.scope === 'global' && !settings.global_sharing_enabled) {
        throw new MemoriumError(
          'scope_forbidden',
          'Global scope is disabled for this workspace.',
          'An owner must enable global_sharing_enabled.',
          { scope: 'global' },
        );
      }
      if (context.scope === 'private' && this.usesSharedTransport() && !settings.shared_transport_allow_private) {
        throw new MemoriumError(
          'scope_forbidden',
          'Private scope is rejected on shared transport by policy.',
          'Private contexts stay local.',
          { scope: 'private' },
        );
      }
      const actorId = this.actorRow?.id ?? null;
      const updatedContext: ProjectContextRow = {
        ...context,
        status: 'approved',
        approved_by: actorId,
        approved_at: nowIso,
        updated_by: actorId,
        updated_at: nowIso,
      };
      const updatedRequest: ApprovalRequestRow = {
        ...request,
        status: 'approved',
        decided_by: actorId,
        decided_at: nowIso,
        reason: reasonClean,
        updated_at: nowIso,
      };
      this.repo.transaction(() => {
        this.repo.updateProjectContext(updatedContext);
        this.repo.updateApprovalRequest(updatedRequest);
        this.audit(target.id, actorId, 'approval.approve', 'project_context', context.id, {
          approval_id: request.id,
          action: request.action,
          scope: context.scope,
          version: context.version,
          reason: reasonClean,
        });
      });
      return {
        approval: approvalView(updatedRequest),
        result: {
          approved: true,
          entity_type: 'project_context',
          entity_id: context.id,
          version: context.version,
          status: 'approved',
        },
      };
    }

    if (request.entity_type === 'decision_rule') {
      const rule = this.repo.getDecisionRule(target.id, request.entity_id);
      if (!rule || rule.deleted_at !== null) {
        throw new MemoriumError('not_found', 'Decision rule for approval not found.', 'The entity may have been deleted.');
      }
      if (rule.skill_id) {
        const skill = this.repo.getSkill(target.id, rule.skill_id);
        if (!skill || skill.deleted_at !== null || skill.status !== 'approved') {
          this.audit(target.id, this.actorRow?.id ?? null, 'approval.blocked', 'decision_rule', rule.id, {
            approval_id: request.id,
            code: 'gate_failed',
            reason: 'linked_skill_not_approved',
            skill_id: rule.skill_id,
          });
          throw new MemoriumError(
            'gate_failed',
            'The linked skill is not approved; the rule cannot be approved.',
            'Approve the linked skill first or update the rule.',
            { skill_id: rule.skill_id },
          );
        }
      }
      const actorId = this.actorRow?.id ?? null;
      const updatedRule: DecisionRuleRow = {
        ...rule,
        status: 'approved',
        approved_by: actorId,
        approved_at: nowIso,
        reason: reasonClean ?? rule.reason,
        updated_at: nowIso,
      };
      const updatedRequest: ApprovalRequestRow = {
        ...request,
        status: 'approved',
        decided_by: actorId,
        decided_at: nowIso,
        reason: reasonClean,
        updated_at: nowIso,
      };
      this.repo.transaction(() => {
        this.repo.updateDecisionRule(updatedRule);
        this.repo.updateApprovalRequest(updatedRequest);
        this.audit(target.id, actorId, 'approval.approve', 'decision_rule', rule.id, {
          approval_id: request.id,
          action: request.action,
          rule_action: rule.action,
          priority: rule.priority,
          reason: reasonClean,
        });
      });
      return {
        approval: approvalView(updatedRequest),
        result: {
          approved: true,
          entity_type: 'decision_rule',
          entity_id: rule.id,
          status: 'approved',
        },
      };
    }

    // Skill approval: re-evaluate all promotion gates in MemoryService.
    const skill = this.repo.getSkill(target.id, request.entity_id);
    if (!skill || skill.deleted_at !== null) {
      throw new MemoriumError('not_found', 'Skill for approval not found.', 'The entity may have been deleted.');
    }
    const actionTarget = request.action.startsWith('approve_skill:')
      ? (request.action.slice('approve_skill:'.length) as SkillRow['scope'])
      : null;
    const targetScope =
      (typeof payload.target_scope === 'string' ? (payload.target_scope as SkillRow['scope']) : null) ??
      actionTarget ??
      skill.scope;
    const service = new MemoryService({
      repository: this.repo,
      workspaceId: target.id,
      actorId: this.actorRow?.id,
      cwd: process.cwd(),
      dataDir: this.dataDir,
      now: this.nowFn,
      approverMode: true,
      ...(this.usesSharedTransport() ? { sharedTransport: true } : {}),
    });
    let promoted: ReturnType<MemoryService['skillPromote']>;
    try {
      promoted = service.skillPromote(skill.id, {
        targetScope,
        approve: true,
        ...(reasonClean ? { reason: reasonClean } : {}),
      });
    } catch (error) {
      const err = toMemoriumError(error);
      this.audit(target.id, this.actorRow?.id ?? null, 'approval.blocked', 'skill', skill.id, {
        approval_id: request.id,
        code: err.code,
        target_scope: targetScope,
        reason: reasonClean,
      });
      throw error;
    }
    const freshRequest = this.repo.getApprovalRequest(target.id, request.id) ?? request;
    const updatedRequest: ApprovalRequestRow = {
      ...freshRequest,
      status: 'approved',
      decided_by: this.actorRow?.id ?? null,
      decided_at: nowIso,
      reason: reasonClean,
      updated_at: nowIso,
    };
    this.repo.transaction(() => {
      this.repo.updateApprovalRequest(updatedRequest);
      this.audit(target.id, this.actorRow?.id ?? null, 'approval.approve', 'skill', skill.id, {
        approval_id: request.id,
        action: request.action,
        target_scope: targetScope,
        reason: reasonClean,
        gates: promoted.eligibility,
      });
    });
    return {
      approval: approvalView(updatedRequest),
      result: {
        approved: true,
        entity_type: 'skill',
        entity_id: skill.id,
        target_scope: targetScope,
        outcome: promoted.outcome,
        skill_status: promoted.skill.status,
        eligibility: promoted.eligibility,
      },
    };
  }

  // ── Privacidad ──────────────────────────────────────────────────────────

  private ensurePrivacyReview(
    workspaceId: string,
    entityType: 'observation' | 'skill',
    entityId: string,
    scan: ReturnType<typeof scanObservationPrivacy>,
  ): PrivacyReviewRow {
    const now = this.nowIso();
    const flags = {
      secret_kinds: scan.flags.secret_kinds,
      pii_kinds: scan.flags.pii_kinds,
      has_secrets: scan.flags.has_secrets,
      has_pii: scan.flags.has_pii,
      private_tags_removed: scan.flags.private_tags_removed,
      secrets_total: scan.secrets.total,
      pii_total: scan.pii.total,
      items: scan.items,
    };
    const existing = this.repo.findPendingPrivacyReview(workspaceId, entityType, entityId);
    if (existing) {
      const updated: PrivacyReviewRow = {
        ...existing,
        flags_json: JSON.stringify(flags),
        redacted_preview: scan.redacted_preview,
      };
      this.repo.updatePrivacyReview(updated);
      return updated;
    }
    const row: PrivacyReviewRow = {
      id: newId('privacy'),
      workspace_id: workspaceId,
      entity_type: entityType,
      entity_id: entityId,
      flags_json: JSON.stringify(flags),
      redacted_preview: scan.redacted_preview,
      status: 'pending',
      decided_by: null,
      decision_reason: null,
      created_at: now,
      decided_at: null,
    };
    this.repo.insertPrivacyReview(row);
    return row;
  }

  private entityPrivacyScan(workspaceId: string, entityType: 'observation' | 'skill', entityId: string) {
    if (entityType === 'observation') {
      const row = this.repo.getObservation(workspaceId, entityId);
      if (!row || row.deleted_at !== null) {
        throw new MemoriumError('not_found', 'Observation not found.', 'Check the observation id.');
      }
      return { entityType, row, scan: scanObservationPrivacy(row) };
    }
    if (entityType === 'skill') {
      const row = this.repo.getSkill(workspaceId, entityId);
      if (!row || row.deleted_at !== null) {
        throw new MemoriumError('not_found', 'Skill not found.', 'Check the skill id.');
      }
      return { entityType, row, scan: scanSkillPrivacyFull(row) };
    }
    throw new MemoriumError(
      'invalid_argument',
      'Unsupported privacy entity type.',
      'Use observation or skill.',
      { entity_type: entityType },
    );
  }

  listPrivacyReviews(input: {
    status?: PrivacyReviewRow['status'];
    entityType?: string;
    entityId?: string;
    limit?: number;
    workspaceRef?: string;
  } = {}): { reviews: PrivacyView[]; count: number } {
    this.requireRoles(['owner', 'approver'], 'list privacy reviews');
    const target = this.resolveTargetWorkspace(input.workspaceRef);
    const rows = this.repo.listPrivacyReviews(target.id, {
      ...(input.status !== undefined ? { status: input.status } : {}),
      ...(input.entityType !== undefined ? { entityType: input.entityType } : {}),
      ...(input.entityId !== undefined ? { entityId: input.entityId } : {}),
      limit: Math.min(Math.max(input.limit ?? 100, 1), 500),
    });
    const reviews = rows.map((row) => privacyReviewView(row));
    return { reviews, count: reviews.length };
  }

  scanPrivacy(input: {
    entityType: string;
    entityId: string;
    workspaceRef?: string;
  }): { review: PrivacyView; flags: Record<string, unknown>; redacted_preview: string } {
    this.requireRoles(['owner', 'approver'], 'scan privacy');
    const target = this.resolveTargetWorkspace(input.workspaceRef);
    if (input.entityType !== 'observation' && input.entityType !== 'skill') {
      throw new MemoriumError('invalid_argument', 'Unsupported entity type.', 'Use observation or skill.');
    }
    const scanned = this.entityPrivacyScan(target.id, input.entityType, input.entityId);
    const row = this.repo.transaction(() => {
      const review = this.ensurePrivacyReview(target.id, input.entityType as 'observation' | 'skill', input.entityId, scanned.scan);
      this.audit(target.id, this.actorRow?.id ?? null, 'privacy.scan', input.entityType, input.entityId, {
        review_id: review.id,
        flags: {
          secret_kinds: scanned.scan.flags.secret_kinds,
          pii_kinds: scanned.scan.flags.pii_kinds,
          has_secrets: scanned.scan.flags.has_secrets,
          has_pii: scanned.scan.flags.has_pii,
        },
      });
      return review;
    });
    const view = privacyReviewView(row);
    return { review: view, flags: view.flags, redacted_preview: row.redacted_preview };
  }

  decidePrivacy(input: {
    reviewId: string;
    decision: 'redact' | 'keep' | 'suppress';
    reason?: string;
    workspaceRef?: string;
  }): {
    review: PrivacyView;
    decision: 'redact' | 'keep' | 'suppress';
    entity_updated: boolean;
  } {
    if (!this.systemAutomation) this.requireRoles(['owner', 'approver'], 'decide privacy reviews');
    const target = this.resolveTargetWorkspace(input.workspaceRef);
    if (!['redact', 'keep', 'suppress'].includes(input.decision)) {
      throw new MemoriumError('invalid_argument', 'Invalid privacy decision.', 'Use redact, keep or suppress.');
    }
    const review = this.repo.getPrivacyReview(target.id, input.reviewId);
    if (!review) {
      throw new MemoriumError('not_found', 'Privacy review not found.', 'List privacy reviews first.');
    }
    if (review.status !== 'pending') {
      throw new MemoriumError(
        'invalid_argument',
        `Privacy review is already ${review.status}.`,
        'Only pending reviews can be decided.',
        { status: review.status },
      );
    }
    const reasonClean = sanitizeReason(input.reason);
    if (input.decision === 'keep' && !reasonClean) {
      throw new MemoriumError('invalid_argument', 'Keeping PII requires a reason.', 'Provide a reason for the audit log.');
    }
    const now = this.nowFn();
    const nowIso = now.toISOString();
    const entityType = review.entity_type;
    if (entityType !== 'observation' && entityType !== 'skill') {
      throw new MemoriumError('invalid_argument', 'Unsupported privacy entity type.', 'Use observation or skill.');
    }
    const scanned = this.entityPrivacyScan(target.id, entityType, review.entity_id);
    if (input.decision === 'keep') {
      if (scanned.scan.blocked) {
        throw privacyBlockedError(
          scanned.scan,
          'Secrets and <private> blocks cannot be kept; choose redact or suppress.',
        );
      }
      const updated: PrivacyReviewRow = {
        ...review,
        flags_json: JSON.stringify({
          ...JSON.parse(review.flags_json || '{}'),
          decision: 'keep',
        }),
        redacted_preview: scanned.scan.redacted_preview,
        status: 'kept',
        decided_by: this.actorRow?.id ?? null,
        decision_reason: reasonClean,
        decided_at: nowIso,
      };
      this.repo.transaction(() => {
        this.repo.updatePrivacyReview(updated);
        this.audit(target.id, this.actorRow?.id ?? null, 'privacy.decide', entityType, review.entity_id, {
          review_id: review.id,
          decision: 'keep',
          reason: reasonClean,
          pii_kinds: scanned.scan.flags.pii_kinds,
          secret_kinds: scanned.scan.flags.secret_kinds,
        });
      });
      return { review: privacyReviewView(updated), decision: 'keep', entity_updated: false };
    }
    if (input.decision === 'redact') {
      const updatedReview: PrivacyReviewRow = {
        ...review,
        status: 'redacted',
        decided_by: this.actorRow?.id ?? null,
        decision_reason: reasonClean,
        decided_at: nowIso,
      };
      this.repo.transaction(() => {
        if (entityType === 'observation') {
          const row = scanned.row as ObservationRow;
          const redacted = redactObservationPrivacy(row);
          this.repo.updateObservation({
            ...redacted,
            updated_at: nowIso,
            revision: row.revision + 1,
          });
        } else {
          const row = scanned.row as SkillRow;
          const redacted = redactSkillPrivacy(row);
          this.repo.updateSkill({ ...redacted, updated_at: nowIso });
        }
        this.repo.updatePrivacyReview(updatedReview);
        this.audit(target.id, this.actorRow?.id ?? null, 'privacy.decide', entityType, review.entity_id, {
          review_id: review.id,
          decision: 'redact',
          reason: reasonClean,
          pii_kinds: scanned.scan.flags.pii_kinds,
          secret_kinds: scanned.scan.flags.secret_kinds,
        });
      });
      return { review: privacyReviewView(updatedReview), decision: 'redact', entity_updated: true };
    }
    // suppress
    const updatedReview: PrivacyReviewRow = {
      ...review,
      status: 'suppressed',
      decided_by: this.actorRow?.id ?? null,
      decision_reason: reasonClean,
      decided_at: nowIso,
    };
    this.repo.transaction(() => {
      if (entityType === 'observation') {
        const row = scanned.row as ObservationRow;
        recordLocalObservationDeletion(this.repo, target.id, row, false, nowIso);
        this.repo.updateObservation({ ...row, deleted_at: nowIso, updated_at: nowIso, revision: row.revision + 1 });
      } else {
        const row = scanned.row as SkillRow;
        this.repo.updateSkill({ ...row, status: 'archived', deleted_at: nowIso, promotion_state: 'suppressed', updated_at: nowIso });
        recordLocalSkillSync(this.repo, target.id, row.id, nowIso);
      }
      const pending = this.repo.listApprovalRequests(target.id, {
        status: 'pending',
        entityType,
        entityId: review.entity_id,
      });
      for (const request of pending) {
        this.repo.updateApprovalRequest({
          ...request,
          status: 'cancelled',
          decided_by: this.actorRow?.id ?? null,
          decided_at: nowIso,
          reason: 'suppressed_by_privacy_review',
          updated_at: nowIso,
        });
      }
      this.repo.updatePrivacyReview(updatedReview);
      this.audit(target.id, this.actorRow?.id ?? null, 'privacy.decide', entityType, review.entity_id, {
        review_id: review.id,
        decision: 'suppress',
        reason: reasonClean,
        pii_kinds: scanned.scan.flags.pii_kinds,
        secret_kinds: scanned.scan.flags.secret_kinds,
      });
    });
    return { review: privacyReviewView(updatedReview), decision: 'suppress', entity_updated: true };
  }

  forgetSubject(input: { subject: string; dryRun?: boolean; workspaceRef?: string }): ForgotSubjectResult {
    this.requireRoles(['owner', 'approver'], 'forget subjects');
    const target = this.resolveTargetWorkspace(input.workspaceRef);
    const subject = input.subject.trim();
    if (subject.length < 2 || subject.length > 200) {
      throw new MemoriumError('invalid_argument', 'Subject must be 2-200 characters.', 'Pass a concrete identifier to purge.');
    }
    const needle = normalizeForMatch(subject);
    if (!needle) {
      throw new MemoriumError('invalid_argument', 'Subject has no searchable characters.', 'Pass a concrete identifier to purge.');
    }
    const subjectHash = sha256Hex(needle);
    const dryRun = input.dryRun ?? false;
    const observations = this.repo
      .queryObservations({ workspaceId: target.id }, { orderBy: 'created_asc' })
      .filter((row) => {
        const haystack = normalizeForMatch(`${row.title}\n${row.content}\n${row.tags}`);
        return haystack.includes(needle);
      });
    const skills = this.repo.listSkills(target.id).filter((row) => {
      const haystack = normalizeForMatch(
        `${row.name}\n${row.summary}\n${row.trigger_text}\n${row.steps_json}\n${row.checks_json}\n${row.why_text}\n${row.anti_patterns_json}\n${row.references_json}\n${row.tags_json}`,
      );
      return haystack.includes(needle);
    });
    const prompts = this.repo
      .listPrompts(target.id)
      .filter((row) => normalizeForMatch(row.content).includes(needle));
    const outcomes = this.repo
      .listAllSkillOutcomes(target.id)
      .filter((row) => row.evidence !== null && normalizeForMatch(row.evidence).includes(needle));
    if (!dryRun) {
      const purgeAt = this.nowIso();
      const db = this.repo.database();
      this.repo.transaction(() => {
        for (const row of observations) {
          recordLocalObservationDeletion(this.repo, target.id, row, true, purgeAt);
          this.repo.hardDeleteObservation(target.id, row.id);
        }
        for (const row of skills) {
          recordLocalSkillDeletion(this.repo, target.id, row, true, purgeAt);
          this.repo.hardDeleteSkill(target.id, row.id);
        }
        for (const row of prompts) this.repo.hardDeletePrompt(target.id, row.id);
        for (const row of outcomes) {
          this.repo.updateSkillOutcome({ ...row, evidence: null });
        }
        // Scrub residual copies from sync logs, queues, conflicts and tombstones.
        const scrubEntity = (entity: string, ids: string[], addPromptTombstone = false): void => {
          for (const id of ids) {
            db.run(
              'DELETE FROM sync_mutations WHERE workspace_id = ? AND entity = ? AND entity_id = ?',
              target.id,
              entity,
              id,
            );
            db.run(
              'DELETE FROM sync_offline_queue WHERE workspace_id = ? AND entity = ? AND entity_id = ?',
              target.id,
              entity,
              id,
            );
            db.run(
              'UPDATE sync_conflicts SET local_payload_json = ?, incoming_payload_json = ?, resolution_json = ? WHERE workspace_id = ? AND entity = ? AND entity_id = ?',
              '{}',
              '{}',
              '{}',
              target.id,
              entity,
              id,
            );
            db.run(
              'UPDATE sync_tombstones SET payload_json = ?, updated_at = ? WHERE workspace_id = ? AND entity = ? AND entity_id = ?',
              JSON.stringify({ id, deleted_at: purgeAt, hard: true }),
              purgeAt,
              target.id,
              entity,
              id,
            );
            if (addPromptTombstone) {
              db.run(
                `INSERT INTO sync_tombstones (workspace_id, entity, entity_id, origin_node, deleted_at, hard_delete, revision, server_seq, mutation_id, payload_json, updated_at)
                 VALUES (?, ?, ?, 'local', ?, 1, 1, 0, ?, ?, ?)
                 ON CONFLICT(workspace_id, entity, entity_id) DO UPDATE SET
                   deleted_at = excluded.deleted_at,
                   hard_delete = 1,
                   payload_json = excluded.payload_json,
                   updated_at = excluded.updated_at`,
                target.id,
                entity,
                id,
                purgeAt,
                `forget_${id}`,
                JSON.stringify({ id, deleted_at: purgeAt, hard: true }),
                purgeAt,
              );
            }
          }
        };
        scrubEntity('observation', observations.map((row) => row.id));
        scrubEntity('skill', skills.map((row) => row.id));
        scrubEntity('prompt', prompts.map((row) => row.id), true);
        const escapedSubject = subject.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const subjectPattern = new RegExp(escapedSubject, 'gi');
        const scrubSubjectText = (value: string | null): string | null => {
          if (!value || !normalizeForMatch(value).includes(needle)) return value;
          return value.replace(subjectPattern, '[forgotten]');
        };
        const leaseRows = db.all(
          'SELECT id, note FROM work_leases WHERE workspace_id = ?',
          target.id,
        ) as Array<{ id: string; note: string | null }>;
        for (const lease of leaseRows) {
          const scrubbed = scrubSubjectText(lease.note);
          if (scrubbed !== lease.note) {
            db.run(
              'UPDATE work_leases SET note = ?, updated_at = ? WHERE workspace_id = ? AND id = ?',
              scrubbed,
              purgeAt,
              target.id,
              lease.id,
            );
          }
        }
        const decisionRows = db.all(
          'SELECT id, reason, evidence_json FROM automation_decisions WHERE workspace_id = ?',
          target.id,
        ) as Array<{ id: string; reason: string | null; evidence_json: string }>;
        for (const decision of decisionRows) {
          const scrubbedReason = scrubSubjectText(decision.reason);
          const scrubbedEvidence = scrubSubjectText(decision.evidence_json) ?? '{}';
          if (scrubbedReason !== decision.reason || scrubbedEvidence !== decision.evidence_json) {
            db.run(
              'UPDATE automation_decisions SET reason = ?, evidence_json = ? WHERE workspace_id = ? AND id = ?',
              scrubbedReason,
              scrubbedEvidence,
              target.id,
              decision.id,
            );
          }
        }
        this.audit(target.id, this.actorRow?.id ?? null, 'privacy.forget_subject', 'subject', subjectHash, {
          subject_hash: subjectHash,
          counts: {
            observations: observations.length,
            skills: skills.length,
            prompts: prompts.length,
            outcome_evidence: outcomes.length,
          },
        });
      });
    }
    return {
      dry_run: dryRun,
      subject_hash: subjectHash,
      counts: {
        observations: observations.length,
        skills: skills.length,
        prompts: prompts.length,
        outcome_evidence: outcomes.length,
      },
    };
  }

  // ── Auditoría, salud y métricas ─────────────────────────────────────────

  auditLog(input: {
    limit?: number;
    afterSeq?: number;
    verify?: boolean;
    workspaceRef?: string;
  } = {}): {
    entries: AuditView[];
    count: number;
    verification: AuditVerification & { checked: boolean };
  } {
    this.requireRoles(['owner', 'approver'], 'read audit log');
    const target = this.resolveTargetWorkspace(input.workspaceRef);
    const limit = Math.min(Math.max(input.limit ?? 50, 1), 500);
    const rows = this.repo.listAuditEntries(target.id, {
      limit,
      ...(input.afterSeq !== undefined ? { afterSeq: input.afterSeq } : {}),
    });
    const entries = rows.map(auditView);
    const verification = input.verify === false
      ? { ok: true, entries: 0, first_seq: null, last_seq: null, last_hash: null, broken_at_seq: null, reason: null, checked: false }
      : { ...verifyAuditLog(this.repo), checked: true };
    return { entries, count: entries.length, verification };
  }

  health(profile?: string): HealthReport {
    const settings = this.settingsFor(this.workspaceRow);
    return checkMemoryHealth({
      repository: this.repo,
      dataDir: this.dataDir,
      workspaceId: this.workspaceRow.id,
      actorId: this.actorRow?.id ?? null,
      profile,
      backupMaxAgeHours: settings.backup_max_age_hours,
      now: this.nowFn,
    });
  }

  teamMetrics(input: { days?: number; workspaceRef?: string } = {}): TeamMetricsResult {
    this.requireRoles(['metrics', 'owner'], 'read team metrics');
    const target = this.resolveTargetWorkspace(input.workspaceRef);
    const settings = this.settingsFor(target);
    const now = this.nowFn();
    const daysRequested = Math.min(Math.max(input.days ?? settings.metrics_window_days, 1), 90);
    const endOfToday = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
    const startMs = endOfToday - daysRequested * 86_400_000;
    const fromIso = new Date(startMs).toISOString();
    const toIso = new Date(endOfToday - 1).toISOString();
    const events = this.repo.listLedgerEventsRange(target.id, fromIso, toIso);
    const byDay = new Map<string, typeof events>();
    for (const event of events) {
      const day = event.ts.slice(0, 10);
      const list = byDay.get(day) ?? [];
      list.push(event);
      byDay.set(day, list);
    }
    const minActive = settings.metrics_min_active_actors;
    const days: TeamMetricsDay[] = [];
    let suppressedDays = 0;
    for (let i = 0; i < daysRequested; i += 1) {
      const date = new Date(startMs + i * 86_400_000).toISOString().slice(0, 10);
      const dayEvents = byDay.get(date) ?? [];
      const activeActors = new Set(
        dayEvents.map((event) => event.actor_id).filter((id): id is string => id !== null && id.length > 0),
      );
      if (activeActors.size < minActive) {
        suppressedDays += 1;
        days.push({
          date,
          suppressed: true,
          active_actors: null,
          events: null,
          searches: null,
          assists: null,
          no_matches: null,
          skill_outcomes: null,
          saves: null,
        });
      } else {
        const count = (type: string): number => dayEvents.filter((event) => event.event_type === type).length;
        days.push({
          date,
          suppressed: false,
          active_actors: activeActors.size,
          events: dayEvents.length,
          searches: count('search'),
          assists: count('assist'),
          no_matches: count('no_match'),
          skill_outcomes: count('skill_outcome'),
          saves: count('save'),
        });
      }
    }
    const totalsSuppressed = suppressedDays > 0;
    const nonSuppressed = days.filter((day) => !day.suppressed);
    const sum = (field: keyof TeamMetricsDay): number =>
      nonSuppressed.reduce((acc, day) => acc + (typeof day[field] === 'number' ? (day[field] as number) : 0), 0);
    const weakCounts = new Map<string, number>();
    if (!totalsSuppressed) {
      for (const day of nonSuppressed) {
        const dayEvents = byDay.get(day.date) ?? [];
        for (const event of dayEvents) {
          if (event.event_type !== 'no_match') continue;
          let reason = 'unknown';
          try {
            const metadata = JSON.parse(event.metadata_json) as Record<string, unknown>;
            if (typeof metadata.reason === 'string' && metadata.reason.length > 0) {
              reason = metadata.reason.slice(0, 40);
            }
          } catch {
            reason = 'unknown';
          }
          weakCounts.set(reason, (weakCounts.get(reason) ?? 0) + 1);
        }
      }
    }
    const weakTopics = [...weakCounts.entries()]
      .map(([reason, count]) => ({ reason, count }))
      .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason))
      .slice(0, 10);
    const observations = this.repo.queryObservations(
      { workspaceId: target.id, statuses: ['approved', 'draft', 'archived'] },
      { orderBy: 'updated_desc' },
    );
    const nowIso = now.toISOString();
    const freshCount = observations.filter(
      (row) => row.status === 'approved' && row.deleted_at === null && (!row.review_after || Date.parse(row.review_after) > now.getTime()),
    ).length;
    const needsReviewCount = observations.filter(
      (row) => row.status === 'approved' && row.deleted_at === null && row.review_after !== null && Date.parse(row.review_after) <= now.getTime(),
    ).length;
    const drafts = observations.filter((row) => row.status === 'draft' && row.deleted_at === null).length;
    const archived = observations.filter((row) => row.status === 'archived' || row.deleted_at !== null).length;
    const approvedSkills = this.repo
      .listSkills(target.id)
      .filter((row) => row.status === 'approved' && row.deleted_at === null).length;
    const windowStart = Date.parse(fromIso);
    const recentlyObservations = observations.filter(
      (row) => row.status === 'approved' && row.deleted_at === null && Date.parse(row.created_at) >= windowStart,
    ).length;
    const recentlySkills = this.repo
      .listSkills(target.id)
      .filter((row) => row.deleted_at === null && Date.parse(row.created_at) >= windowStart).length;
    void nowIso;
    return {
      workspace_id: target.id,
      window: { from: fromIso, to: toIso, days: daysRequested },
      measured: true,
      basis:
        'Counts measured from ledger_events, observations and skills; active actors = distinct non-null actor_id per UTC day; tokens saved not included because no model cost is measured.',
      suppression: {
        min_active_actors: minActive,
        rule: 'Days with fewer than min_active_actors distinct active actors are suppressed (no counts); if any day is suppressed, aggregate totals and weak topics are withheld.',
      },
      days,
      suppressed_days: suppressedDays,
      totals_suppressed: totalsSuppressed,
      totals: totalsSuppressed
        ? {
            active_actors: null,
            events: null,
            searches: null,
            assists: null,
            no_matches: null,
            skill_outcomes: null,
            saves: null,
          }
        : {
            active_actors: nonSuppressed.reduce((acc, day) => acc + (day.active_actors ?? 0), 0),
            events: sum('events'),
            searches: sum('searches'),
            assists: sum('assists'),
            no_matches: sum('no_matches'),
            skill_outcomes: sum('skill_outcomes'),
            saves: sum('saves'),
          },
      weak_topics: weakTopics,
      freshness: {
        observations: {
          fresh: freshCount,
          needs_review: needsReviewCount,
          drafts,
          archived,
        },
        approved_skills: approvedSkills,
      },
      recently_learned: {
        observations_approved: recentlyObservations,
        skills_created: recentlySkills,
      },
      never_content: true,
    };
  }

  me(): {
    workspace: Record<string, unknown>;
    actor: { id: string; actor_key: string; display_name: string; kind: ActorKind };
    role: Role;
    scopes: TokenScopes;
    auth_kind: 'token' | 'session' | 'local';
    token_prefix: string | null;
    workspace_settings: Settings;
  } {
    const actor = this.actorRow;
    return {
      workspace: workspaceSummary(this.workspaceRow),
      actor: actor
        ? { id: actor.id, actor_key: actor.actor_key, display_name: actor.display_name, kind: actor.kind }
        : { id: '', actor_key: '', display_name: '', kind: 'agent' },
      role: this.roleValue,
      scopes: this.auth?.scopes ?? {},
      auth_kind: this.auth?.kind ?? 'local',
      token_prefix: this.auth?.tokenPrefix ?? null,
      workspace_settings: this.settingsFor(this.workspaceRow),
    };
  }

  version(): string {
    return MEMORIUM_VERSION;
  }

  /** Helper for server auth middleware: resolves a raw token and verifies CSRF when needed. */
  resolveRequestAuth(
    credentials: { bearer?: string | undefined; sessionToken?: string | undefined; csrf?: string | undefined },
    options: { mutating: boolean },
  ): AuthContext {
    let auth: AuthContext;
    if (credentials.bearer) {
      auth = this.authenticateToken(credentials.bearer);
    } else if (credentials.sessionToken) {
      auth = this.authenticateSession(credentials.sessionToken);
      if (options.mutating) this.verifyCsrf(auth, credentials.csrf);
    } else {
      throw new MemoriumError(
        'unauthorized',
        'Authentication required.',
        'Provide Authorization: Bearer <token> or sign in to the UI.',
      );
    }
    return auth;
  }
}

export function workspaceRowForAuthExists(workspace: WorkspaceRow): boolean {
  return workspace.id.startsWith('ws_');
}

export { DEFAULT_SETTINGS, ROLES };
