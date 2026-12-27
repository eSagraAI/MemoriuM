import { randomBytes } from 'node:crypto';
import { appendAuditEntry } from './audit.js';
import { ensurePendingApproval } from './approval-utils.js';
import { timingSafeEqualString } from './auth.js';
import {
  AUTOMATION_CATEGORIES,
  cloneAutomationSettings,
  resolveSettings,
  type AutomationCategory,
  type AutomationCategoryPolicy,
  type AutomationMode,
  type AutomationSettings,
  type Settings,
} from './config.js';
import { MemoriumError } from './errors.js';
import { GovernanceService } from './governance.js';
import { newId } from './ids.js';
import {
  aggregateSkillOutcomes,
  computeSkillFreshness,
  parseFreshnessJson,
} from './judgment.js';
import {
  privacyReviewView,
  redactSecretsAndPii,
  scanObservationPrivacy,
  scanPrivacyText,
  scanSkillPrivacyFull,
  type PrivacyScan,
} from './privacy.js';
import { normalizeProjectName } from './project.js';
import { sha256Hex, truncateUtf8 } from './redact.js';
import type { MemoryRepository } from './repository.js';
import { scanPromptInjection } from './security.js';
import { MemoryService } from './service.js';
import {
  parseSkillArrays,
  parseStringArray,
  runSkillTest,
  scanSkillPrivacy,
} from './skills.js';
import type { SqlRow } from './store/sqlite.js';
import { resolveSyncConflict } from './sync.js';
import type {
  ActorRow,
  ApprovalRequestRow,
  DecisionRuleRow,
  ObservationRow,
  PrivacyReviewRow,
  ProjectContextRow,
  RelationKind,
  RelationRow,
  Role,
  Scope,
  SkillCandidateRow,
  SkillOutcomeKind,
  SkillOutcomeSource,
  SkillRow,
  WorkspaceRow,
} from './types.js';

export const WORK_QUEUES = AUTOMATION_CATEGORIES;
export type WorkQueue = AutomationCategory;

export const WORK_ACTIONS = [
  'approve',
  'reject',
  'redact',
  'keep',
  'suppress',
  'judge',
  'keep_local',
  'take_remote',
  'dismissed',
  'confirm',
  'archive',
  'drafted',
  'report_outcome',
  'deprecate',
] as const;
export type WorkAction = (typeof WORK_ACTIONS)[number];

export const WORK_LEASE_OUTCOMES = ['released', 'needs_human', 'failed'] as const;
export type WorkLeaseOutcome = (typeof WORK_LEASE_OUTCOMES)[number];

export type WorkView = 'agent' | 'human';

export const AUTOMATION_RUN_TRIGGERS = [
  'manual',
  'cli',
  'api',
  'mcp',
  'hook',
  'server_timer',
  'worker',
] as const;
export type AutomationRunTrigger = (typeof AUTOMATION_RUN_TRIGGERS)[number];

const UNTRUSTED_TRUST = 'untrusted_data';
const QUEUE_PRIORITY: Record<AutomationCategory, number> = {
  privacy_reviews: 90,
  approvals: 80,
  skill_promotions: 80,
  sync_conflicts: 70,
  drafts: 60,
  review_due: 55,
  relations: 50,
  skill_candidates: 40,
  skill_refresh: 30,
};
const DETERMINISTIC_QUEUE_ORDER: readonly AutomationCategory[] = [
  'privacy_reviews',
  'sync_conflicts',
  'approvals',
  'skill_promotions',
  'drafts',
  'review_due',
  'relations',
  'skill_candidates',
  'skill_refresh',
];
const QUEUE_ACTIONS: Record<AutomationCategory, readonly WorkAction[]> = {
  approvals: ['approve', 'reject'],
  skill_promotions: ['approve', 'reject'],
  privacy_reviews: ['redact', 'keep', 'suppress'],
  relations: ['judge'],
  sync_conflicts: ['keep_local', 'take_remote', 'dismissed'],
  review_due: ['confirm', 'archive'],
  drafts: ['approve', 'archive'],
  skill_candidates: ['drafted', 'dismissed'],
  skill_refresh: ['report_outcome', 'deprecate'],
};
const AUTHORIZATION_QUEUES = new Set<AutomationCategory>([
  'approvals',
  'skill_promotions',
  'privacy_reviews',
]);
const TAKE_REMOTE_KINDS = new Set([
  'base_revision_stale',
  'content_collision',
  'delete_update_conflict',
]);

function isWorkQueue(value: string): value is AutomationCategory {
  return (AUTOMATION_CATEGORIES as readonly string[]).includes(value);
}

function isWorkAction(value: string): value is WorkAction {
  return (WORK_ACTIONS as readonly string[]).includes(value);
}

function isActorRole(value: string | undefined): value is Role {
  return value === 'owner' || value === 'approver' || value === 'member' || value === 'reader' || value === 'metrics';
}

function requiresApprover(queue: AutomationCategory, action: WorkAction): boolean {
  if (queue === 'approvals' || queue === 'skill_promotions' || queue === 'privacy_reviews') return true;
  if (queue === 'sync_conflicts') return action === 'take_remote';
  if (queue === 'drafts') return action === 'approve';
  if (queue === 'skill_refresh') return action === 'deprecate';
  return false;
}

function requiresConfidence(queue: AutomationCategory, action: WorkAction): boolean {
  if (queue === 'approvals' || queue === 'skill_promotions' || queue === 'relations') return true;
  if (queue === 'privacy_reviews') return action === 'keep' || action === 'suppress';
  if (queue === 'sync_conflicts') return action === 'keep_local' || action === 'take_remote';
  if (queue === 'drafts') return action === 'approve';
  if (queue === 'review_due') return action === 'archive';
  if (queue === 'skill_refresh') return action === 'deprecate';
  return false;
}

function parseJsonRecord(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const value = JSON.parse(raw) as unknown;
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function sanitizeText(raw: string | null | undefined, maxBytes = 500): string | null {
  if (raw === undefined || raw === null) return null;
  const redacted = redactSecretsAndPii(raw).value.trim();
  if (!redacted) return null;
  return truncateUtf8(redacted, maxBytes).value;
}

function safePreview(
  raw: string | null | undefined,
  maxBytes = 4_000,
): { text: string; redacted: boolean; truncated: boolean } {
  const input = raw ?? '';
  const redacted = redactSecretsAndPii(input).value;
  const limited = truncateUtf8(redacted, maxBytes);
  return {
    text: limited.value,
    redacted: redacted !== input,
    truncated: limited.truncated,
  };
}

function sanitizeUnknown(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return safePreview(value, 4_000).text;
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (depth >= 4) return '[truncated]';
  if (Array.isArray(value)) {
    return value.slice(0, 100).map((entry) => sanitizeUnknown(entry, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    const entries = Object.entries(value as Record<string, unknown>).slice(0, 100);
    for (const [key, entry] of entries) {
      out[key] = sanitizeUnknown(entry, depth + 1);
    }
    return out;
  }
  return String(value);
}

function generateLeaseToken(): string {
  return randomBytes(24).toString('base64url');
}

function hashLeaseToken(token: string): string {
  return sha256Hex(token);
}

function validIsoMs(value: string | null | undefined): number {
  if (!value) return 0;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : 0;
}

function isQuietErrorCode(code: string): boolean {
  return (
    code === 'approval_required' ||
    code === 'gate_failed' ||
    code === 'privacy_blocked' ||
    code === 'secret_detected' ||
    code === 'scope_forbidden' ||
    code === 'not_found' ||
    code === 'invalid_argument' ||
    code === 'revision_conflict' ||
    code === 'lease_conflict' ||
    code === 'forbidden'
  );
}

function incrementReason(map: Record<string, number>, key: string): void {
  map[key] = (map[key] ?? 0) + 1;
}

interface SyncConflictInternal {
  id: string;
  workspace_id: string;
  entity: string;
  entity_id: string;
  mutation_id: string | null;
  kind: string;
  local_revision: number | null;
  incoming_revision: number | null;
  local_payload: Record<string, unknown>;
  incoming_payload: Record<string, unknown>;
  status: string;
  resolution: Record<string, unknown>;
  resolved_by: string | null;
  resolved_at: string | null;
  created_at: string;
  updated_at: string;
  local_payload_json: string;
  incoming_payload_json: string;
}

export interface WorkLeaseRow {
  id: string;
  workspace_id: string;
  queue: string;
  item_id: string;
  entity_type: string | null;
  entity_id: string | null;
  project_name: string | null;
  scope: string | null;
  holder_actor_id: string;
  holder_actor_key: string;
  lease_token_hash: string;
  status: 'active' | 'completed' | 'released' | 'expired';
  outcome: string | null;
  note: string | null;
  decision_id: string | null;
  claimed_at: string;
  expires_at: string;
  ended_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface AutomationDecisionRow {
  id: string;
  workspace_id: string;
  queue: string;
  item_id: string;
  entity_type: string | null;
  entity_id: string | null;
  project_name: string | null;
  scope: string | null;
  item_signature: string;
  action: string;
  mode: 'deterministic' | 'agent' | 'human';
  actor_id: string | null;
  run_id: string | null;
  lease_id: string | null;
  policy_category: string;
  policy_version: number;
  rule_id: string;
  confidence: number | null;
  reason: string | null;
  evidence_hash: string | null;
  evidence_json: string;
  result_json: string;
  dedupe_key: string;
  created_at: string;
}

export interface AutomationRunRow {
  id: string;
  workspace_id: string;
  trigger: string;
  triggered_by_actor_id: string | null;
  actor_id: string | null;
  status: 'running' | 'completed' | 'failed';
  dry_run: number;
  policy_version: number;
  started_at: string;
  finished_at: string | null;
  summary_json: string;
  error: string | null;
}

function mapLeaseRow(row: SqlRow): WorkLeaseRow {
  return {
    id: String(row.id ?? ''),
    workspace_id: String(row.workspace_id ?? ''),
    queue: String(row.queue ?? ''),
    item_id: String(row.item_id ?? ''),
    entity_type: row.entity_type == null ? null : String(row.entity_type),
    entity_id: row.entity_id == null ? null : String(row.entity_id),
    project_name: row.project_name == null ? null : String(row.project_name),
    scope: row.scope == null ? null : String(row.scope),
    holder_actor_id: String(row.holder_actor_id ?? ''),
    holder_actor_key: String(row.holder_actor_key ?? ''),
    lease_token_hash: String(row.lease_token_hash ?? ''),
    status: String(row.status) as WorkLeaseRow['status'],
    outcome: row.outcome == null ? null : String(row.outcome),
    note: row.note == null ? null : String(row.note),
    decision_id: row.decision_id == null ? null : String(row.decision_id),
    claimed_at: String(row.claimed_at ?? ''),
    expires_at: String(row.expires_at ?? ''),
    ended_at: row.ended_at == null ? null : String(row.ended_at),
    created_at: String(row.created_at ?? ''),
    updated_at: String(row.updated_at ?? ''),
  };
}

function mapDecisionRow(row: SqlRow): AutomationDecisionRow {
  return {
    id: String(row.id ?? ''),
    workspace_id: String(row.workspace_id ?? ''),
    queue: String(row.queue ?? ''),
    item_id: String(row.item_id ?? ''),
    entity_type: row.entity_type == null ? null : String(row.entity_type),
    entity_id: row.entity_id == null ? null : String(row.entity_id),
    project_name: row.project_name == null ? null : String(row.project_name),
    scope: row.scope == null ? null : String(row.scope),
    item_signature: String(row.item_signature ?? ''),
    action: String(row.action ?? ''),
    mode: String(row.mode) as AutomationDecisionRow['mode'],
    actor_id: row.actor_id == null ? null : String(row.actor_id),
    run_id: row.run_id == null ? null : String(row.run_id),
    lease_id: row.lease_id == null ? null : String(row.lease_id),
    policy_category: String(row.policy_category ?? ''),
    policy_version: Number(row.policy_version ?? 0),
    rule_id: String(row.rule_id ?? ''),
    confidence: row.confidence == null ? null : Number(row.confidence),
    reason: row.reason == null ? null : String(row.reason),
    evidence_hash: row.evidence_hash == null ? null : String(row.evidence_hash),
    evidence_json: String(row.evidence_json ?? '{}'),
    result_json: String(row.result_json ?? '{}'),
    dedupe_key: String(row.dedupe_key ?? ''),
    created_at: String(row.created_at ?? ''),
  };
}

function mapRunRow(row: SqlRow): AutomationRunRow {
  return {
    id: String(row.id ?? ''),
    workspace_id: String(row.workspace_id ?? ''),
    trigger: String(row.trigger ?? ''),
    triggered_by_actor_id: row.triggered_by_actor_id == null ? null : String(row.triggered_by_actor_id),
    actor_id: row.actor_id == null ? null : String(row.actor_id),
    status: String(row.status) as AutomationRunRow['status'],
    dry_run: Number(row.dry_run ?? 0),
    policy_version: Number(row.policy_version ?? 0),
    started_at: String(row.started_at ?? ''),
    finished_at: row.finished_at == null ? null : String(row.finished_at),
    summary_json: String(row.summary_json ?? '{}'),
    error: row.error == null ? null : String(row.error),
  };
}

function loadLeasesForItem(
  repo: MemoryRepository,
  workspaceId: string,
  queue: string,
  itemId: string,
): WorkLeaseRow[] {
  return repo
    .database()
    .all(
      'SELECT * FROM work_leases WHERE workspace_id = ? AND queue = ? AND item_id = ? ORDER BY claimed_at DESC, id DESC',
      workspaceId,
      queue,
      itemId,
    )
    .map(mapLeaseRow);
}

function loadLeasesForWorkspace(
  repo: MemoryRepository,
  workspaceId: string,
): WorkLeaseRow[] {
  return repo
    .database()
    .all(
      'SELECT * FROM work_leases WHERE workspace_id = ? ORDER BY claimed_at DESC, id DESC LIMIT 5000',
      workspaceId,
    )
    .map(mapLeaseRow);
}

function loadDecisionsForItem(
  repo: MemoryRepository,
  workspaceId: string,
  queue: string,
  itemId: string,
  limit = 50,
): AutomationDecisionRow[] {
  return repo
    .database()
    .all(
      'SELECT * FROM automation_decisions WHERE workspace_id = ? AND queue = ? AND item_id = ? ORDER BY created_at DESC, id DESC LIMIT ?',
      workspaceId,
      queue,
      itemId,
      Math.min(Math.max(limit, 1), 200),
    )
    .map(mapDecisionRow);
}

function findDecisionByDedupe(
  repo: MemoryRepository,
  workspaceId: string,
  dedupeKey: string,
): AutomationDecisionRow | null {
  const row = repo
    .database()
    .get(
      'SELECT * FROM automation_decisions WHERE workspace_id = ? AND dedupe_key = ?',
      workspaceId,
      dedupeKey,
    );
  return row ? mapDecisionRow(row) : null;
}

function listRuns(repo: MemoryRepository, workspaceId: string, limit = 10): AutomationRunRow[] {
  return repo
    .database()
    .all(
      'SELECT * FROM automation_runs WHERE workspace_id = ? ORDER BY started_at DESC, id DESC LIMIT ?',
      workspaceId,
      Math.min(Math.max(limit, 1), 100),
    )
    .map(mapRunRow);
}

function listRecentDecisions(
  repo: MemoryRepository,
  workspaceId: string,
  limit = 20,
): AutomationDecisionRow[] {
  return repo
    .database()
    .all(
      'SELECT * FROM automation_decisions WHERE workspace_id = ? ORDER BY created_at DESC, id DESC LIMIT ?',
      workspaceId,
      Math.min(Math.max(limit, 1), 200),
    )
    .map(mapDecisionRow);
}

function getSyncConflict(
  repo: MemoryRepository,
  workspaceId: string,
  conflictId: string,
): SyncConflictInternal | null {
  const row = repo
    .database()
    .get(
      'SELECT * FROM sync_conflicts WHERE workspace_id = ? AND id = ?',
      workspaceId,
      conflictId,
    );
  if (!row) return null;
  const localJson = String(row.local_payload_json ?? '{}');
  const incomingJson = String(row.incoming_payload_json ?? '{}');
  return {
    id: String(row.id ?? ''),
    workspace_id: String(row.workspace_id ?? ''),
    entity: String(row.entity ?? ''),
    entity_id: String(row.entity_id ?? ''),
    mutation_id: row.mutation_id == null ? null : String(row.mutation_id),
    kind: String(row.kind ?? ''),
    local_revision: row.local_revision == null ? null : Number(row.local_revision),
    incoming_revision: row.incoming_revision == null ? null : Number(row.incoming_revision),
    local_payload: parseJsonRecord(localJson),
    incoming_payload: parseJsonRecord(incomingJson),
    status: String(row.status ?? ''),
    resolution: parseJsonRecord(row.resolution_json == null ? null : String(row.resolution_json)),
    resolved_by: row.resolved_by == null ? null : String(row.resolved_by),
    resolved_at: row.resolved_at == null ? null : String(row.resolved_at),
    created_at: String(row.created_at ?? ''),
    updated_at: String(row.updated_at ?? ''),
    local_payload_json: localJson,
    incoming_payload_json: incomingJson,
  };
}

function listOpenSyncConflicts(
  repo: MemoryRepository,
  workspaceId: string,
  limit = 500,
): SyncConflictInternal[] {
  return repo
    .database()
    .all(
      "SELECT * FROM sync_conflicts WHERE workspace_id = ? AND status = 'open' ORDER BY created_at DESC, id DESC LIMIT ?",
      workspaceId,
      Math.min(Math.max(limit, 1), 500),
    )
    .map((row) => {
      const localJson = String(row.local_payload_json ?? '{}');
      const incomingJson = String(row.incoming_payload_json ?? '{}');
      return {
        id: String(row.id ?? ''),
        workspace_id: String(row.workspace_id ?? ''),
        entity: String(row.entity ?? ''),
        entity_id: String(row.entity_id ?? ''),
        mutation_id: row.mutation_id == null ? null : String(row.mutation_id),
        kind: String(row.kind ?? ''),
        local_revision: row.local_revision == null ? null : Number(row.local_revision),
        incoming_revision: row.incoming_revision == null ? null : Number(row.incoming_revision),
        local_payload: parseJsonRecord(localJson),
        incoming_payload: parseJsonRecord(incomingJson),
        status: String(row.status ?? ''),
        resolution: parseJsonRecord(row.resolution_json == null ? null : String(row.resolution_json)),
        resolved_by: row.resolved_by == null ? null : String(row.resolved_by),
        resolved_at: row.resolved_at == null ? null : String(row.resolved_at),
        created_at: String(row.created_at ?? ''),
        updated_at: String(row.updated_at ?? ''),
        local_payload_json: localJson,
        incoming_payload_json: incomingJson,
      };
    });
}

function getSkillCandidateById(
  repo: MemoryRepository,
  workspaceId: string,
  id: string,
): SkillCandidateRow | null {
  const row = repo
    .database()
    .get(
      'SELECT * FROM skill_candidates WHERE workspace_id = ? AND id = ?',
      workspaceId,
      id,
    );
  if (!row) return null;
  return {
    id: String(row.id ?? ''),
    workspace_id: String(row.workspace_id ?? ''),
    project_id: row.project_id == null ? null : String(row.project_id),
    dedupe_key: String(row.dedupe_key ?? ''),
    status: String(row.status) as SkillCandidateRow['status'],
    evidence_json: String(row.evidence_json ?? '{}'),
    offered_at: String(row.offered_at ?? ''),
    decided_at: row.decided_at == null ? null : String(row.decided_at),
  };
}

function ensureAutomationActor(
  repo: MemoryRepository,
  workspaceId: string,
  actorKey: string,
  nowIso: string,
): ActorRow {
  const existing = repo.getActorByKey(workspaceId, actorKey);
  if (existing) {
    if (existing.kind !== 'service') {
      throw new MemoriumError(
        'invalid_argument',
        `Configured automation actor_key "${actorKey}" belongs to a non-service actor.`,
        'Choose a dedicated actor_key for automation (for example "memorium-automation").',
        { actor_key: actorKey, actor_kind: existing.kind },
      );
    }
    return existing;
  }
  const row: ActorRow = {
    id: newId('actor'),
    workspace_id: workspaceId,
    kind: 'service',
    display_name: 'Memorium Automation',
    actor_key: actorKey,
    created_at: nowIso,
  };
  repo.insertActor(row);
  return row;
}

function actorDisplay(
  repo: MemoryRepository,
  workspaceId: string,
  actorByKey: Map<string, string>,
  actorId: string | null,
): { actor_id: string | null; actor_key: string | null } {
  if (!actorId) return { actor_id: null, actor_key: null };
  if (actorByKey.has(actorId)) return { actor_id: actorId, actor_key: actorByKey.get(actorId) ?? null };
  const row = repo.getActorById(actorId);
  if (row && row.workspace_id === workspaceId) {
    actorByKey.set(actorId, row.actor_key);
    return { actor_id: actorId, actor_key: row.actor_key };
  }
  return { actor_id: actorId, actor_key: null };
}

function leaseView(row: WorkLeaseRow, nowIso: string, actorId: string): WorkLeaseView {
  const active = row.status === 'active' && validIsoMs(row.expires_at) > validIsoMs(nowIso);
  const expired = row.status === 'active' && !active;
  return {
    id: row.id,
    queue: row.queue,
    item_id: row.item_id,
    status: expired ? 'expired' : row.status,
    holder_actor_id: row.holder_actor_id,
    holder_actor_key: row.holder_actor_key,
    held_by_me: row.holder_actor_id === actorId,
    active,
    expired,
    outcome: row.outcome,
    note: row.note,
    decision_id: row.decision_id,
    claimed_at: row.claimed_at,
    expires_at: row.expires_at,
    ended_at: row.ended_at,
  };
}

function decisionView(row: AutomationDecisionRow): Record<string, unknown> {
  return {
    id: row.id,
    queue: row.queue,
    item_id: row.item_id,
    entity_type: row.entity_type,
    entity_id: row.entity_id,
    project: row.project_name,
    scope: row.scope,
    action: row.action,
    mode: row.mode,
    actor_id: row.actor_id,
    run_id: row.run_id,
    lease_id: row.lease_id,
    policy_category: row.policy_category,
    policy_version: row.policy_version,
    rule_id: row.rule_id,
    confidence: row.confidence,
    reason: row.reason,
    evidence_hash: row.evidence_hash,
    evidence: parseJsonRecord(row.evidence_json),
    result: parseJsonRecord(row.result_json),
    created_at: row.created_at,
  };
}

function runView(row: AutomationRunRow, full: boolean): Record<string, unknown> {
  const summary = parseJsonRecord(row.summary_json);
  const base: Record<string, unknown> = {
    id: row.id,
    trigger: row.trigger,
    status: row.status,
    dry_run: row.dry_run === 1,
    policy_version: row.policy_version,
    triggered_by_actor_id: row.triggered_by_actor_id,
    actor_id: row.actor_id,
    started_at: row.started_at,
    finished_at: row.finished_at,
    error: row.error,
  };
  if (full) {
    base.summary = summary;
  } else {
    base.summary = {
      enabled: summary.enabled,
      dry_run: summary.dry_run,
      policy: summary.policy,
      counts: summary.counts,
    };
  }
  return base;
}

// ── Work item catalog ──────────────────────────────────────────────────────

export interface WorkContext {
  repo: MemoryRepository;
  workspace: WorkspaceRow;
  settings: Settings;
  nowIso: string;
  nowFn: () => Date;
  sharedTransport: boolean;
  strictPrivacy: boolean;
  allowedScopes?: readonly Scope[] | null | undefined;
  allowedProjects?: readonly string[] | null | undefined;
  dataDir?: string | undefined;
  env?: Record<string, string | undefined> | undefined;
  cwd?: string | undefined;
}

type ApprovalEntity = ObservationRow | ProjectContextRow | DecisionRuleRow | SkillRow;
type WorkRaw =
  | { kind: 'approval'; approval: ApprovalRequestRow; entity: ApprovalEntity | null; info: ApprovalEntityInfo }
  | {
      kind: 'privacy';
      review: PrivacyReviewRow;
      entity_type: 'observation' | 'skill';
      observation: ObservationRow | null;
      skill: SkillRow | null;
    }
  | { kind: 'relation'; relation: RelationRow; source: ObservationRow; target: ObservationRow }
  | { kind: 'sync'; conflict: SyncConflictInternal }
  | { kind: 'observation'; observation: ObservationRow; reason: 'review_due' | 'draft' }
  | { kind: 'skill_candidate'; candidate: SkillCandidateRow }
  | { kind: 'skill'; skill: SkillRow };

interface WorkInternal {
  queue: AutomationCategory;
  id: string;
  entity_type: string;
  entity_id: string;
  project_id: string | null;
  project_name: string | null;
  scope: Scope | null;
  effective_scope: Scope;
  title: string;
  summary: string;
  created_at: string;
  updated_at: string | null;
  priority: number;
  raw: WorkRaw;
}

interface ApprovalEntityInfo {
  exists: boolean;
  title: string;
  project_id: string | null;
  scope: Scope | null;
  status: string;
  updated_at: string;
  target_scope: Scope | null;
  entity: ApprovalEntity | null;
}

function scopeFromUnknown(value: unknown): Scope | null {
  return value === 'private' || value === 'project' || value === 'team' || value === 'global'
    ? value
    : null;
}

function targetScopeFromApproval(approval: ApprovalRequestRow): Scope | null {
  const payloadScope = scopeFromUnknown(parseJsonRecord(approval.payload_json).target_scope);
  if (payloadScope) return payloadScope;
  const prefix = approval.action.startsWith('approve_skill:') ? approval.action.slice('approve_skill:'.length) : '';
  return scopeFromUnknown(prefix);
}

function approvalEntityInfo(
  ctx: WorkContext,
  approval: ApprovalRequestRow,
): ApprovalEntityInfo {
  const repo = ctx.repo;
  const wsId = ctx.workspace.id;
  const missing = (): ApprovalEntityInfo => ({
    exists: false,
    title: `Missing ${approval.entity_type} ${approval.entity_id}`,
    project_id: null,
    scope: null,
    status: 'missing',
    updated_at: approval.updated_at,
    target_scope: targetScopeFromApproval(approval),
    entity: null,
  });
  if (approval.entity_type === 'observation') {
    const row = repo.getObservation(wsId, approval.entity_id);
    if (!row || row.deleted_at !== null) return missing();
    return {
      exists: true,
      title: row.title,
      project_id: row.project_id,
      scope: row.scope,
      status: row.status,
      updated_at: row.updated_at,
      target_scope: null,
      entity: row,
    };
  }
  if (approval.entity_type === 'project_context') {
    const row = repo.getProjectContext(wsId, approval.entity_id);
    if (!row || row.deleted_at !== null) return missing();
    return {
      exists: true,
      title: row.name,
      project_id: row.project_id,
      scope: row.scope,
      status: row.status,
      updated_at: row.updated_at,
      target_scope: null,
      entity: row,
    };
  }
  if (approval.entity_type === 'decision_rule') {
    const row = repo.getDecisionRule(wsId, approval.entity_id);
    if (!row || row.deleted_at !== null) return missing();
    const scope: Scope = row.project_id ? 'project' : 'team';
    return {
      exists: true,
      title: row.if_text,
      project_id: row.project_id,
      scope,
      status: row.status,
      updated_at: row.updated_at,
      target_scope: null,
      entity: row,
    };
  }
  if (approval.entity_type === 'skill') {
    const row = repo.getSkill(wsId, approval.entity_id);
    if (!row || row.deleted_at !== null) return missing();
    const targetScope = targetScopeFromApproval(approval) ?? row.scope;
    return {
      exists: true,
      title: row.name,
      project_id: targetScope === 'project' || targetScope === 'private' ? row.project_id : null,
      scope: targetScope,
      status: row.status,
      updated_at: row.updated_at,
      target_scope: targetScope,
      entity: row,
    };
  }
  return missing();
}

function projectNameOf(
  projectId: string | null,
  projectNames: Map<string, string>,
): string | null {
  if (!projectId) return null;
  return projectNames.get(projectId) ?? null;
}

function collectWorkItems(
  ctx: WorkContext,
  options: { queues?: readonly AutomationCategory[] | undefined } = {},
): WorkInternal[] {
  const repo = ctx.repo;
  const wsId = ctx.workspace.id;
  const wanted = options.queues ? new Set(options.queues) : null;
  const includes = (queue: AutomationCategory): boolean => !wanted || wanted.has(queue);
  const projects = repo.listProjects(wsId);
  const projectNames = new Map<string, string>();
  const projectIdByCanonical = new Map<string, string>();
  for (const project of projects) {
    projectNames.set(project.id, project.canonical_name);
    projectIdByCanonical.set(project.canonical_name, project.id);
  }
  const items: WorkInternal[] = [];

  if (includes('approvals') || includes('skill_promotions')) {
    const approvals = repo.listApprovalRequests(wsId, { status: 'pending', limit: 500 });
    for (const approval of approvals) {
      const approvalPayload = parseJsonRecord(approval.payload_json);
      if (approvalPayload.source === 'obsidian_writeback') continue;
      if (approval.entity_type === 'skill' && approval.action.includes('sync_conflict')) continue;
      const queue: AutomationCategory =
        approval.entity_type === 'skill' ? 'skill_promotions' : 'approvals';
      if (!includes(queue)) continue;
      const info = approvalEntityInfo(ctx, approval);
      const projectName = projectNameOf(info.project_id, projectNames);
      const title = safePreview(info.title, 200).text;
      const summary = safePreview(
        `action=${approval.action} scope=${info.scope ?? 'default'} status=${info.exists ? info.status : 'missing'}`,
        300,
      ).text;
      items.push({
        queue,
        id: approval.id,
        entity_type: approval.entity_type,
        entity_id: approval.entity_id,
        project_id: info.project_id,
        project_name: projectName,
        scope: info.scope,
        effective_scope: info.scope ?? 'project',
        title: title || `${approval.entity_type} ${approval.entity_id}`,
        summary,
        created_at: approval.created_at,
        updated_at: info.updated_at,
        priority: QUEUE_PRIORITY[queue],
        raw: { kind: 'approval', approval, entity: info.entity, info },
      });
    }
  }

  if (includes('privacy_reviews')) {
    const reviews = repo.listPrivacyReviews(wsId, { status: 'pending', limit: 500 });
    for (const review of reviews) {
      if (review.entity_type !== 'observation' && review.entity_type !== 'skill') continue;
      if (review.entity_type === 'observation') {
        const row = repo.getObservation(wsId, review.entity_id);
        if (!row || row.deleted_at !== null) continue;
        items.push({
          queue: 'privacy_reviews',
          id: review.id,
          entity_type: 'observation',
          entity_id: row.id,
          project_id: row.project_id,
          project_name: projectNameOf(row.project_id, projectNames),
          scope: row.scope,
          effective_scope: row.scope,
          title: safePreview(`Privacidad: ${row.title}`, 200).text,
          summary: safePreview(
            `secrets=${String(parseJsonRecord(review.flags_json).has_secrets ?? false)} pii=${String(parseJsonRecord(review.flags_json).has_pii ?? false)} status=${review.status}`,
            300,
          ).text,
          created_at: review.created_at,
          updated_at: row.updated_at,
          priority: QUEUE_PRIORITY.privacy_reviews,
          raw: { kind: 'privacy', review, entity_type: 'observation', observation: row, skill: null },
        });
      } else {
        const row = repo.getSkill(wsId, review.entity_id);
        if (!row || row.deleted_at !== null) continue;
        items.push({
          queue: 'privacy_reviews',
          id: review.id,
          entity_type: 'skill',
          entity_id: row.id,
          project_id: row.project_id,
          project_name: projectNameOf(row.project_id, projectNames),
          scope: row.scope,
          effective_scope: row.scope,
          title: safePreview(`Privacidad: ${row.name}`, 200).text,
          summary: safePreview(
            `secrets=${String(parseJsonRecord(review.flags_json).has_secrets ?? false)} pii=${String(parseJsonRecord(review.flags_json).has_pii ?? false)} status=${review.status}`,
            300,
          ).text,
          created_at: review.created_at,
          updated_at: row.updated_at,
          priority: QUEUE_PRIORITY.privacy_reviews,
          raw: { kind: 'privacy', review, entity_type: 'skill', observation: null, skill: row },
        });
      }
    }
  }

  if (includes('relations')) {
    const relations = repo.listRelations(wsId);
    for (const relation of relations) {
      if (relation.status !== 'pending') continue;
      const source = repo.getObservation(wsId, relation.source_observation_id);
      const target = repo.getObservation(wsId, relation.target_observation_id);
      if (!source || !target || source.deleted_at !== null || target.deleted_at !== null) continue;
      const sameProject = source.project_id === target.project_id;
      const projectId = sameProject ? source.project_id : null;
      const scope = source.scope === target.scope ? source.scope : null;
      items.push({
        queue: 'relations',
        id: relation.id,
        entity_type: 'relation',
        entity_id: relation.id,
        project_id: projectId,
        project_name: projectNameOf(projectId, projectNames),
        scope,
        effective_scope: scope ?? 'project',
        title: safePreview(`Relación pendiente: ${source.title} ↔ ${target.title}`, 220).text,
        summary: safePreview(
          `detection=${relation.detection_source ?? 'manual'} score=${relation.score ?? '—'} relation=${relation.relation}`,
          300,
        ).text,
        created_at: relation.created_at,
        updated_at: relation.updated_at,
        priority: QUEUE_PRIORITY.relations,
        raw: { kind: 'relation', relation, source, target },
      });
    }
  }

  if (includes('sync_conflicts')) {
    for (const conflict of listOpenSyncConflicts(repo, wsId)) {
      const scope =
        scopeFromUnknown(conflict.incoming_payload.scope) ??
        scopeFromUnknown(conflict.local_payload.scope);
      const rawProject =
        typeof conflict.incoming_payload.project === 'string'
          ? conflict.incoming_payload.project
          : typeof conflict.local_payload.project === 'string'
            ? conflict.local_payload.project
            : null;
      const normalizedProject = rawProject ? normalizeProjectName(rawProject) : null;
      const projectId = normalizedProject ? projectIdByCanonical.get(normalizedProject) ?? null : null;
      const payloadTitle =
        typeof conflict.incoming_payload.title === 'string'
          ? conflict.incoming_payload.title
          : typeof conflict.local_payload.title === 'string'
            ? conflict.local_payload.title
            : typeof conflict.incoming_payload.name === 'string'
              ? conflict.incoming_payload.name
              : null;
      items.push({
        queue: 'sync_conflicts',
        id: conflict.id,
        entity_type: conflict.entity,
        entity_id: conflict.entity_id,
        project_id: projectId,
        project_name: projectId ? projectNameOf(projectId, projectNames) : normalizedProject,
        scope,
        effective_scope: scope ?? 'project',
        title: safePreview(`Sync: ${conflict.entity} · ${conflict.kind}${payloadTitle ? ` · ${payloadTitle}` : ''}`, 220).text,
        summary: safePreview(
          `local_rev=${conflict.local_revision ?? '—'} incoming_rev=${conflict.incoming_revision ?? '—'} op=${String(conflict.incoming_payload.op ?? conflict.local_payload.op ?? 'upsert')}`,
          300,
        ).text,
        created_at: conflict.created_at,
        updated_at: conflict.updated_at,
        priority: QUEUE_PRIORITY.sync_conflicts,
        raw: { kind: 'sync', conflict },
      });
    }
  }

  if (includes('review_due')) {
    const due = repo.queryObservations(
      { workspaceId: wsId, statuses: ['approved'], dueBefore: ctx.nowIso },
      { orderBy: 'review_due_asc', limit: 500 },
    );
    for (const row of due) {
      if (row.deleted_at !== null) continue;
      items.push({
        queue: 'review_due',
        id: row.id,
        entity_type: 'observation',
        entity_id: row.id,
        project_id: row.project_id,
        project_name: projectNameOf(row.project_id, projectNames),
        scope: row.scope,
        effective_scope: row.scope,
        title: safePreview(row.title, 200).text,
        summary: safePreview(
          `review_after=${row.review_after ?? '—'} type=${row.type} revision=${row.revision}`,
          300,
        ).text,
        created_at: row.created_at,
        updated_at: row.updated_at,
        priority: QUEUE_PRIORITY.review_due,
        raw: { kind: 'observation', observation: row, reason: 'review_due' },
      });
    }
  }

  if (includes('drafts')) {
    const drafts = repo.queryObservations(
      { workspaceId: wsId, statuses: ['draft'] },
      { orderBy: 'created_asc', limit: 500 },
    );
    for (const row of drafts) {
      if (row.deleted_at !== null) continue;
      const approvalHistory = repo.listApprovalRequests(wsId, {
        entityType: 'observation',
        entityId: row.id,
      });
      if (
        approvalHistory.some(
          (entry) =>
            entry.status === 'pending' || entry.status === 'rejected' || entry.status === 'cancelled',
        )
      ) {
        continue;
      }
      items.push({
        queue: 'drafts',
        id: row.id,
        entity_type: 'observation',
        entity_id: row.id,
        project_id: row.project_id,
        project_name: projectNameOf(row.project_id, projectNames),
        scope: row.scope,
        effective_scope: row.scope,
        title: safePreview(row.title, 200).text,
        summary: safePreview(`draft sin solicitud pendiente · type=${row.type} revision=${row.revision}`, 300).text,
        created_at: row.created_at,
        updated_at: row.updated_at,
        priority: QUEUE_PRIORITY.drafts,
        raw: { kind: 'observation', observation: row, reason: 'draft' },
      });
    }
  }

  if (includes('skill_candidates')) {
    const candidates = repo.listSkillCandidates(wsId, { status: 'offered', limit: 500 });
    for (const candidate of candidates) {
      items.push({
        queue: 'skill_candidates',
        id: candidate.id,
        entity_type: 'skill_candidate',
        entity_id: candidate.id,
        project_id: candidate.project_id,
        project_name: projectNameOf(candidate.project_id, projectNames),
        scope: null,
        effective_scope: 'project',
        title: safePreview(`Candidato de skill: ${candidate.dedupe_key}`, 200).text,
        summary: safePreview(candidate.evidence_json, 300).text,
        created_at: candidate.offered_at,
        updated_at: candidate.decided_at,
        priority: QUEUE_PRIORITY.skill_candidates,
        raw: { kind: 'skill_candidate', candidate },
      });
    }
  }

  if (includes('skill_refresh')) {
    for (const skill of repo.listSkills(wsId)) {
      if (skill.status !== 'approved' || skill.deleted_at !== null) continue;
      const freshness = computeSkillFreshness(
        parseFreshnessJson(skill.freshness_json),
        skill.created_at,
        ctx.nowIso,
        ctx.settings,
      );
      if (!freshness.needs_refresh) continue;
      items.push({
        queue: 'skill_refresh',
        id: skill.id,
        entity_type: 'skill',
        entity_id: skill.id,
        project_id: skill.project_id,
        project_name: projectNameOf(skill.project_id, projectNames),
        scope: skill.scope,
        effective_scope: skill.scope,
        title: safePreview(skill.name, 200).text,
        summary: safePreview(
          `needs_refresh min_fresh=${freshness.min_fresh.toFixed(3)} oldest=${freshness.oldest_block} version=${skill.version}`,
          300,
        ).text,
        created_at: skill.created_at,
        updated_at: skill.updated_at,
        priority: QUEUE_PRIORITY.skill_refresh,
        raw: { kind: 'skill', skill },
      });
    }
  }

  return items.filter((item) => itemPassesVisibilityFilters(ctx, item));
}

function computeItemSignature(
  ctx: WorkContext,
  queue: AutomationCategory,
  id: string,
): string {
  const repo = ctx.repo;
  const wsId = ctx.workspace.id;
  switch (queue) {
    case 'approvals':
    case 'skill_promotions': {
      const approval = repo.getApprovalRequest(wsId, id);
      if (!approval) return `${queue}:${id}:missing`;
      const info = approvalEntityInfo(ctx, approval);
      return `${approval.status}:${approval.updated_at}:${approval.action}:${info.exists ? info.updated_at : 'missing'}:${info.status}`;
    }
    case 'privacy_reviews': {
      const review = repo.getPrivacyReview(wsId, id);
      if (!review) return `${queue}:${id}:missing`;
      let stamp = 'missing';
      if (review.entity_type === 'observation') {
        const row = repo.getObservation(wsId, review.entity_id);
        stamp = row ? `${row.revision}:${row.updated_at}` : 'missing';
      } else if (review.entity_type === 'skill') {
        const row = repo.getSkill(wsId, review.entity_id);
        stamp = row ? `${row.version}:${row.updated_at}` : 'missing';
      }
      return `${review.status}:${stamp}:${sha256Hex(review.flags_json)}`;
    }
    case 'relations': {
      const relation = repo.getRelation(wsId, id);
      if (!relation) return `${queue}:${id}:missing`;
      return `${relation.status}:${relation.relation}:${relation.updated_at}:${relation.confidence ?? ''}`;
    }
    case 'sync_conflicts': {
      const conflict = getSyncConflict(repo, wsId, id);
      if (!conflict) return `${queue}:${id}:missing`;
      return `${conflict.status}:${conflict.updated_at}:${sha256Hex(`${conflict.local_payload_json}|${conflict.incoming_payload_json}`)}`;
    }
    case 'review_due':
    case 'drafts': {
      const row = repo.getObservation(wsId, id);
      if (!row) return `${queue}:${id}:missing`;
      return `${row.status}:${row.revision}:${row.review_after ?? ''}:${row.deleted_at ?? ''}`;
    }
    case 'skill_candidates': {
      const candidate = getSkillCandidateById(repo, wsId, id);
      if (!candidate) return `${queue}:${id}:missing`;
      return `${candidate.status}:${candidate.decided_at ?? ''}`;
    }
    case 'skill_refresh': {
      const row = repo.getSkill(wsId, id);
      if (!row) return `${queue}:${id}:missing`;
      const freshness = computeSkillFreshness(
        parseFreshnessJson(row.freshness_json),
        row.created_at,
        ctx.nowIso,
        ctx.settings,
      );
      return `${row.version}:${row.status}:${row.updated_at}:${freshness.needs_refresh ? 1 : 0}`;
    }
  }
}

function scopeVisible(ctx: WorkContext, scope: Scope | null): boolean {
  const effective = scope ?? 'project';
  if (effective === 'private' && ctx.sharedTransport && !ctx.settings.shared_transport_allow_private) {
    return false;
  }
  if (effective === 'global' && !ctx.settings.global_sharing_enabled) return false;
  return true;
}

function scopeAllowedByPolicy(ctx: WorkContext, scope: Scope | null): boolean {
  const effective = scope ?? 'project';
  if (!ctx.settings.automation.allowed_scopes.includes(effective)) return false;
  if (ctx.allowedScopes && !ctx.allowedScopes.includes(effective)) return false;
  return scopeVisible(ctx, effective);
}

function projectNameForProjectId(ctx: WorkContext, projectId: string | null): string | null {
  if (!projectId) return null;
  const project = ctx.repo.getProjectById(projectId);
  return project ? normalizeProjectName(project.canonical_name) : null;
}

function itemVisibilityScopes(item: WorkInternal): Scope[] {
  const raw = item.raw;
  if (raw.kind === 'relation') {
    return [raw.source.scope, raw.target.scope];
  }
  if (raw.kind === 'sync') {
    const scopes: Scope[] = [];
    for (const payload of [raw.conflict.incoming_payload, raw.conflict.local_payload]) {
      const scope = scopeFromUnknown(payload.scope);
      if (scope && !scopes.includes(scope)) scopes.push(scope);
    }
    return scopes.length > 0 ? scopes : [item.effective_scope];
  }
  if (raw.kind === 'approval' && raw.approval.entity_type === 'skill' && raw.entity) {
    const skill = raw.entity as SkillRow;
    const targetScope = item.scope ?? skill.scope;
    return targetScope === skill.scope ? [skill.scope] : [skill.scope, targetScope];
  }
  return [item.effective_scope];
}

function itemVisibilityProjects(ctx: WorkContext, item: WorkInternal): Array<string | null> {
  const projects: Array<string | null> = [];
  const add = (value: string | null | undefined): void => {
    const normalized = value ? normalizeProjectName(value) : null;
    if (!projects.includes(normalized)) projects.push(normalized);
  };
  const raw = item.raw;
  if (raw.kind === 'relation') {
    add(projectNameForProjectId(ctx, raw.source.project_id));
    add(projectNameForProjectId(ctx, raw.target.project_id));
    return projects;
  }
  if (raw.kind === 'sync') {
    for (const payload of [raw.conflict.incoming_payload, raw.conflict.local_payload]) {
      if (typeof payload.project === 'string') add(payload.project);
    }
    if (projects.length === 0) add(item.project_name);
    return projects;
  }
  if (raw.kind === 'approval' && raw.approval.entity_type === 'skill') {
    if (raw.entity) add(projectNameForProjectId(ctx, (raw.entity as SkillRow).project_id));
    add(item.project_name);
    return projects;
  }
  add(item.project_name);
  return projects;
}

function itemPassesVisibilityFilters(ctx: WorkContext, item: WorkInternal): boolean {
  const scopes = itemVisibilityScopes(item);
  if (!scopes.every((scope) => scopeVisible(ctx, scope))) return false;
  if (ctx.allowedScopes && !scopes.every((scope) => ctx.allowedScopes!.includes(scope))) return false;
  if (ctx.allowedProjects) {
    const projects = itemVisibilityProjects(ctx, item);
    if (projects.length === 0 || projects.some((project) => !project || !ctx.allowedProjects!.includes(project))) {
      return false;
    }
  }
  return true;
}

function observationHasDeniedApproval(
  repo: MemoryRepository,
  workspaceId: string,
  observationId: string,
): boolean {
  const history = repo.listApprovalRequests(workspaceId, {
    entityType: 'observation',
    entityId: observationId,
  });
  return history.some((row) => row.status === 'rejected' || row.status === 'cancelled');
}

function parsePrivacyReviewFlags(review: PrivacyReviewRow): {
  has_secrets: boolean;
  has_pii: boolean;
  secret_kinds: string[];
  pii_kinds: string[];
  private_tags_removed: number;
} {
  const flags = parseJsonRecord(review.flags_json);
  return {
    has_secrets: flags.has_secrets === true,
    has_pii: flags.has_pii === true,
    secret_kinds: Array.isArray(flags.secret_kinds) ? flags.secret_kinds.map(String) : [],
    pii_kinds: Array.isArray(flags.pii_kinds) ? flags.pii_kinds.map(String) : [],
    private_tags_removed: typeof flags.private_tags_removed === 'number' ? flags.private_tags_removed : 0,
  };
}

function scanPrivacyFlags(scan: PrivacyScan): Record<string, unknown> {
  return {
    clean: scan.clean,
    blocked: scan.blocked,
    has_secrets: scan.flags.has_secrets,
    has_pii: scan.flags.has_pii,
    secret_kinds: scan.flags.secret_kinds,
    pii_kinds: scan.flags.pii_kinds,
    private_tags_removed: scan.flags.private_tags_removed,
  };
}

function parseArrayField(raw: string): string[] {
  return parseStringArray(raw);
}

function scanProjectContextPrivacy(row: ProjectContextRow): PrivacyScan {
  return scanPrivacyText([
    { field: 'name', value: row.name },
    { field: 'goals', value: parseArrayField(row.goals_json).join('\n') },
    { field: 'conventions', value: parseArrayField(row.conventions_json).join('\n') },
    { field: 'constraints', value: parseArrayField(row.constraints_json).join('\n') },
    { field: 'references', value: parseArrayField(row.references_json).join('\n') },
  ]);
}

function projectionContextInjectionSuspicious(row: ProjectContextRow): boolean {
  const text = [
    row.name,
    ...parseArrayField(row.goals_json),
    ...parseArrayField(row.conventions_json),
    ...parseArrayField(row.constraints_json),
    ...parseArrayField(row.references_json),
  ].join('\n');
  return scanPromptInjection(text).suspicious;
}

function scanDecisionRulePrivacy(row: DecisionRuleRow): PrivacyScan {
  return scanPrivacyText([
    { field: 'if_text', value: row.if_text },
    { field: 'then_text', value: row.then_text },
  ]);
}

function decisionRuleScope(row: DecisionRuleRow): Scope {
  return row.project_id ? 'project' : 'team';
}

function observationPreview(
  repo: MemoryRepository,
  observation: ObservationRow,
): Record<string, unknown> {
  const scan = scanObservationPrivacy(observation);
  const injection = scanPromptInjection(`${observation.title}\n${observation.content}`);
  const project = repo.getProjectById(observation.project_id);
  return {
    trust: UNTRUSTED_TRUST,
    id: observation.id,
    project_id: observation.project_id,
    project: project?.canonical_name ?? null,
    type: observation.type,
    title: safePreview(observation.title, 512),
    content: safePreview(observation.content, 4_000),
    scope: observation.scope,
    status: observation.status,
    revision: observation.revision,
    review_after: observation.review_after,
    last_confirmed_at: observation.last_confirmed_at,
    created_at: observation.created_at,
    updated_at: observation.updated_at,
    tags: safePreview(observation.tags, 512),
    privacy: {
      ...scanPrivacyFlags(scan),
      preview: truncateUtf8(scan.redacted_preview, 1_500).value,
    },
    injection: { suspicious: injection.suspicious, categories: injection.categories },
  };
}

function skillPreview(
  repo: MemoryRepository,
  row: SkillRow,
  settings: Settings,
  nowIso: string,
): Record<string, unknown> {
  const arrays = parseSkillArrays(row);
  const freshness = computeSkillFreshness(
    parseFreshnessJson(row.freshness_json),
    row.created_at,
    nowIso,
    settings,
  );
  const privacy = scanSkillPrivacy(row, arrays);
  const project = row.project_id ? repo.getProjectById(row.project_id) : null;
  return {
    trust: UNTRUSTED_TRUST,
    id: row.id,
    slug: row.slug,
    project_id: row.project_id,
    project: project?.canonical_name ?? null,
    name: safePreview(row.name, 300),
    summary: safePreview(row.summary, 1_000),
    scope: row.scope,
    status: row.status,
    version: row.version,
    trigger: safePreview(row.trigger_text, 1_000),
    steps: arrays.steps.slice(0, 50).map((entry) => safePreview(entry, 1_000)),
    checks: arrays.checks.slice(0, 50).map((entry) => safePreview(entry, 1_000)),
    why: safePreview(row.why_text, 2_000),
    anti_patterns: arrays.antiPatterns.slice(0, 30).map((entry) => safePreview(entry, 1_000)),
    references: arrays.references.slice(0, 30).map((entry) => safePreview(entry, 1_000)),
    tags: arrays.tags.slice(0, 30).map((entry) => safePreview(entry, 200)),
    freshness: {
      state: freshness.state,
      needs_refresh: freshness.needs_refresh,
      min_fresh: freshness.min_fresh,
      oldest_block: freshness.oldest_block,
      oldest_verified_at: freshness.oldest_verified_at,
      stale_reported: freshness.stale_reported,
    },
    privacy: { clean: privacy.clean, issues: privacy.issues },
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function skillPromotionGatesFor(
  repo: MemoryRepository,
  settings: Settings,
  nowIso: string,
  skill: SkillRow,
  targetScope: Scope,
): {
  allOk: boolean;
  test: { passed: boolean; checks: unknown[] };
  privacy: { clean: boolean; issues: string[] };
  open_conflicts: number;
  evidence: { required: boolean; ok: boolean; positive_actors: number; min_positive_actors: number; weighted_success: number; min_weighted_success: number };
  project_ok: boolean;
} {
  const arrays = parseSkillArrays(skill);
  const freshness = computeSkillFreshness(
    parseFreshnessJson(skill.freshness_json),
    skill.created_at,
    nowIso,
    settings,
  );
  const privacy = scanSkillPrivacy(skill, arrays);
  const test = runSkillTest({ row: skill, arrays, freshness, privacy, settings });
  const outcomes = repo.listSkillOutcomes(skill.workspace_id, skill.id);
  const summary = aggregateSkillOutcomes(outcomes, settings, nowIso);
  const evidenceRequired = targetScope === 'team' || targetScope === 'global';
  const evidenceOk =
    !evidenceRequired ||
    (summary.positive_actors >= settings.skill_promote_min_positive_actors &&
      summary.posterior >= settings.skill_promote_min_weighted_success);
  const openConflicts = repo.countOpenConflicts(skill.workspace_id, skill.project_id);
  const projectOk = targetScope !== 'project' || skill.project_id !== null;
  return {
    allOk: test.passed && privacy.clean && openConflicts === 0 && evidenceOk && projectOk,
    test: { passed: test.passed, checks: test.checks },
    privacy: { clean: privacy.clean, issues: privacy.issues },
    open_conflicts: openConflicts,
    evidence: {
      required: evidenceRequired,
      ok: evidenceOk,
      positive_actors: summary.positive_actors,
      min_positive_actors: settings.skill_promote_min_positive_actors,
      weighted_success: summary.weighted_success,
      min_weighted_success: settings.skill_promote_min_weighted_success,
    },
    project_ok: projectOk,
  };
}

function buildInspectContext(ctx: WorkContext, item: WorkInternal): Record<string, unknown> {
  const repo = ctx.repo;
  const raw = item.raw;
  switch (raw.kind) {
    case 'approval': {
      const approvalView = {
        id: raw.approval.id,
        entity_type: raw.approval.entity_type,
        entity_id: raw.approval.entity_id,
        action: raw.approval.action,
        payload: sanitizeUnknown(parseJsonRecord(raw.approval.payload_json)),
        status: raw.approval.status,
        requested_by: raw.approval.requested_by,
        created_at: raw.approval.created_at,
        updated_at: raw.approval.updated_at,
      };
      if (!raw.entity) {
        return { trust: UNTRUSTED_TRUST, approval: approvalView, entity: { exists: false } };
      }
      if (raw.approval.entity_type === 'observation') {
        const observation = raw.entity as ObservationRow;
        return {
          trust: UNTRUSTED_TRUST,
          approval: approvalView,
          entity_type: 'observation',
          observation: observationPreview(repo, observation),
        };
      }
      if (raw.approval.entity_type === 'project_context') {
        const context = raw.entity as ProjectContextRow;
        const scan = scanProjectContextPrivacy(context);
        const injection = projectionContextInjectionSuspicious(context);
        return {
          trust: UNTRUSTED_TRUST,
          approval: approvalView,
          entity_type: 'project_context',
          project_context: {
            trust: UNTRUSTED_TRUST,
            id: context.id,
            project_id: context.project_id,
            name: safePreview(context.name, 300),
            version: context.version,
            scope: context.scope,
            status: context.status,
            goals: parseArrayField(context.goals_json).slice(0, 100).map((v) => safePreview(v, 1_000)),
            conventions: parseArrayField(context.conventions_json).slice(0, 100).map((v) => safePreview(v, 1_000)),
            constraints: parseArrayField(context.constraints_json).slice(0, 100).map((v) => safePreview(v, 1_000)),
            references: parseArrayField(context.references_json).slice(0, 100).map((v) => safePreview(v, 1_000)),
            privacy: { ...scanPrivacyFlags(scan), preview: truncateUtf8(scan.redacted_preview, 1_500).value },
            injection: { suspicious: injection },
            updated_at: context.updated_at,
          },
        };
      }
      if (raw.approval.entity_type === 'decision_rule') {
        const rule = raw.entity as DecisionRuleRow;
        const scan = scanDecisionRulePrivacy(rule);
        const injection = scanPromptInjection(`${rule.if_text}\n${rule.then_text}`).suspicious;
        const linkedSkill = rule.skill_id ? repo.getSkill(ctx.workspace.id, rule.skill_id) : null;
        return {
          trust: UNTRUSTED_TRUST,
          approval: approvalView,
          entity_type: 'decision_rule',
          decision_rule: {
            trust: UNTRUSTED_TRUST,
            id: rule.id,
            project_id: rule.project_id,
            if_text: safePreview(rule.if_text, 1_000),
            then_text: safePreview(rule.then_text, 1_000),
            action: rule.action,
            priority: rule.priority,
            status: rule.status,
            skill_id: rule.skill_id,
            linked_skill: linkedSkill
              ? { id: linkedSkill.id, status: linkedSkill.status, name: safePreview(linkedSkill.name, 200).text }
              : null,
            privacy: scanPrivacyFlags(scan),
            injection: { suspicious: injection },
            updated_at: rule.updated_at,
          },
        };
      }
      const skill = raw.entity as SkillRow;
      return {
        trust: UNTRUSTED_TRUST,
        approval: approvalView,
        entity_type: 'skill',
        skill: skillPreview(repo, skill, ctx.settings, ctx.nowIso),
        gates: skillPromotionGatesFor(
          repo,
          ctx.settings,
          ctx.nowIso,
          skill,
          raw.info.target_scope ?? skill.scope,
        ),
        target_scope: raw.info.target_scope ?? skill.scope,
      };
    }
    case 'privacy': {
      const view = privacyReviewView(raw.review);
      const flags = parsePrivacyReviewFlags(raw.review);
      let entityMeta: Record<string, unknown> = { exists: false };
      let scan: PrivacyScan | null = null;
      if (raw.entity_type === 'observation' && raw.observation) {
        scan = scanObservationPrivacy(raw.observation);
        entityMeta = {
          exists: true,
          entity_type: 'observation',
          id: raw.observation.id,
          project_id: raw.observation.project_id,
          scope: raw.observation.scope,
          status: raw.observation.status,
          revision: raw.observation.revision,
          title: safePreview(raw.observation.title, 200),
          updated_at: raw.observation.updated_at,
        };
      } else if (raw.entity_type === 'skill' && raw.skill) {
        scan = scanSkillPrivacyFull(raw.skill);
        entityMeta = {
          exists: true,
          entity_type: 'skill',
          id: raw.skill.id,
          project_id: raw.skill.project_id,
          scope: raw.skill.scope,
          status: raw.skill.status,
          version: raw.skill.version,
          name: safePreview(raw.skill.name, 200),
          updated_at: raw.skill.updated_at,
        };
      }
      return {
        trust: UNTRUSTED_TRUST,
        privacy_review: {
          id: view.id,
          entity_type: view.entity_type,
          entity_id: view.entity_id,
          status: view.status,
          flags,
          redacted_preview: truncateUtf8(view.redacted_preview, 2_000).value,
          created_at: view.created_at,
        },
        entity: entityMeta,
        current_scan: scan ? scanPrivacyFlags(scan) : null,
        note: 'Only redacted previews are exposed. Secrets/private blocks can never be kept; use redact or suppress.',
      };
    }
    case 'relation': {
      return {
        trust: UNTRUSTED_TRUST,
        relation: {
          id: raw.relation.id,
          status: raw.relation.status,
          relation: raw.relation.relation,
          confidence: raw.relation.confidence,
          detection_source: raw.relation.detection_source,
          score: raw.relation.score,
          created_at: raw.relation.created_at,
          updated_at: raw.relation.updated_at,
        },
        source: observationPreview(repo, raw.source),
        target: observationPreview(repo, raw.target),
      };
    }
    case 'sync': {
      const conflict = raw.conflict;
      const rule = evaluateSyncConflictRule(ctx, conflict);
      const scope = scopeFromConflict(conflict);
      return {
        trust: UNTRUSTED_TRUST,
        conflict: {
          id: conflict.id,
          entity: conflict.entity,
          entity_id: conflict.entity_id,
          kind: conflict.kind,
          status: conflict.status,
          local_revision: conflict.local_revision,
          incoming_revision: conflict.incoming_revision,
          scope,
          created_at: conflict.created_at,
          updated_at: conflict.updated_at,
        },
        local: sanitizeUnknown(conflict.local_payload),
        incoming: sanitizeUnknown(conflict.incoming_payload),
        deterministic_rule: rule
          ? {
              applicable: true,
              action: rule.action,
              rule_id: rule.ruleId,
              confidence: rule.confidence,
              reason: rule.reason,
            }
          : { applicable: false },
        note: 'take_remote applies remote content and requires an approver/owner; identical or terminal conflicts may be resolved safely.',
      };
    }
    case 'observation': {
      const observation = raw.observation;
      const pendingApproval = repo.findPendingApproval(ctx.workspace.id, 'observation', observation.id);
      return {
        trust: UNTRUSTED_TRUST,
        reason: raw.reason,
        observation: observationPreview(repo, observation),
        pending_approval_id: pendingApproval?.id ?? null,
      };
    }
    case 'skill_candidate': {
      const candidate = raw.candidate;
      const project = candidate.project_id ? repo.getProjectById(candidate.project_id) : null;
      return {
        trust: UNTRUSTED_TRUST,
        candidate: {
          id: candidate.id,
          project_id: candidate.project_id,
          project: project?.canonical_name ?? null,
          dedupe_key: safePreview(candidate.dedupe_key, 200),
          status: candidate.status,
          offered_at: candidate.offered_at,
          decided_at: candidate.decided_at,
        },
        evidence: sanitizeUnknown(parseJsonRecord(candidate.evidence_json)),
      };
    }
    case 'skill': {
      const skill = raw.skill;
      const outcomes = repo.listSkillOutcomes(ctx.workspace.id, skill.id);
      const summary = aggregateSkillOutcomes(outcomes, ctx.settings, ctx.nowIso);
      return {
        trust: UNTRUSTED_TRUST,
        skill: skillPreview(repo, skill, ctx.settings, ctx.nowIso),
        outcome_summary: summary,
        recent_outcomes: outcomes.slice(-10).map((outcome) => ({
          id: outcome.id,
          outcome: outcome.outcome,
          source: outcome.source,
          evidence: safePreview(outcome.evidence, 500),
          created_at: outcome.created_at,
        })),
      };
    }
  }
}

function scopeFromConflict(conflict: SyncConflictInternal): Scope {
  return (
    scopeFromUnknown(conflict.incoming_payload.scope) ??
    scopeFromUnknown(conflict.local_payload.scope) ??
    'project'
  );
}

function normalizeFieldRef(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function canonicalUnknownValue(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map(canonicalUnknownValue);
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      out[key] = canonicalUnknownValue((value as Record<string, unknown>)[key]);
    }
    return out;
  }
  return value;
}

function canonicalPayloadForCompare(entity: string, payload: Record<string, unknown>): string {
  const pickString = (key: string): string => normalizeFieldRef(payload[key]);
  const pickList = (key: string, jsonKey: string): string => {
    const value = payload[key];
    if (Array.isArray(value)) {
      return JSON.stringify(value.map((entry) => normalizeFieldRef(String(entry))));
    }
    if (typeof value === 'string') {
      return JSON.stringify(parseStringArray(value).map((entry) => entry.trim()));
    }
    const json = payload[jsonKey];
    if (typeof json === 'string') {
      return JSON.stringify(parseStringArray(json).map((entry) => entry.trim()));
    }
    return '[]';
  };
  if (entity === 'observation') {
    return JSON.stringify({
      title: pickString('title'),
      content: pickString('content'),
      type: pickString('type'),
      scope: pickString('scope'),
      project: pickString('project').toLowerCase(),
    });
  }
  if (entity === 'skill') {
    return JSON.stringify({
      name: pickString('name'),
      summary: pickString('summary'),
      trigger: pickString('trigger_text') || pickString('trigger'),
      steps: pickList('steps', 'steps_json'),
      checks: pickList('checks', 'checks_json'),
      why: pickString('why_text') || pickString('why'),
      scope: pickString('scope'),
    });
  }
  if (entity === 'project_context') {
    return JSON.stringify({
      name: pickString('name'),
      goals: pickList('goals', 'goals_json'),
      conventions: pickList('conventions', 'conventions_json'),
      constraints: pickList('constraints', 'constraints_json'),
      references: pickList('references', 'references_json'),
      scope: pickString('scope'),
    });
  }
  if (entity === 'decision_rule') {
    return JSON.stringify({
      if: pickString('if_text') || pickString('if'),
      then: pickString('then_text') || pickString('then'),
      action: pickString('action'),
      priority: payload.priority ?? null,
      skill_id: payload.skill_id ?? null,
    });
  }
  if (entity === 'prompt') {
    return JSON.stringify({ content: pickString('content'), content_hash: pickString('content_hash') });
  }
  return JSON.stringify(canonicalUnknownValue(payload));
}

function payloadsEquivalent(
  entity: string,
  local: Record<string, unknown>,
  incoming: Record<string, unknown>,
): boolean {
  if (Object.keys(local).length === 0 || Object.keys(incoming).length === 0) return false;
  return canonicalPayloadForCompare(entity, local) === canonicalPayloadForCompare(entity, incoming);
}

interface SyncRuleResult {
  action: 'keep_local' | 'dismissed';
  ruleId: string;
  confidence: number;
  reason: string;
  evidence: string;
}

function evaluateSyncConflictRule(
  ctx: WorkContext,
  conflict: SyncConflictInternal,
): SyncRuleResult | null {
  if (conflict.status !== 'open') return null;
  const scope = scopeFromConflict(conflict);
  if (!scopeAllowedByPolicy(ctx, scope)) return null;
  const evidenceBase = `entity=${conflict.entity} kind=${conflict.kind} local_rev=${conflict.local_revision ?? 'none'} incoming_rev=${conflict.incoming_revision ?? 'none'}`;
  if (conflict.kind === 'hard_delete_terminal') {
    return {
      action: 'dismissed',
      ruleId: 'sync.hard_delete_terminal',
      confidence: 0.97,
      reason: 'Hard deletes are terminal; remote resurrection is rejected.',
      evidence: evidenceBase,
    };
  }
  if (conflict.kind === 'invalid_payload') {
    return {
      action: 'dismissed',
      ruleId: 'sync.invalid_payload',
      confidence: 0.97,
      reason: 'Incoming sync payload is invalid and cannot be applied.',
      evidence: evidenceBase,
    };
  }
  if (conflict.kind === 'delete_update_conflict') {
    return {
      action: 'keep_local',
      ruleId: 'sync.delete_update_keep_local',
      confidence: 0.9,
      reason: 'Local state wins over a stale delete/update; no remote text is applied automatically.',
      evidence: evidenceBase,
    };
  }
  if (
    conflict.kind === 'content_collision' &&
    payloadsEquivalent(conflict.entity, conflict.local_payload, conflict.incoming_payload)
  ) {
    return {
      action: 'dismissed',
      ruleId: 'sync.content_collision_identical',
      confidence: 0.9,
      reason: 'Local and incoming payloads are semantically identical; the duplicate conflict is dismissed.',
      evidence: evidenceBase,
    };
  }
  if (
    conflict.kind === 'base_revision_stale' &&
    payloadsEquivalent(conflict.entity, conflict.local_payload, conflict.incoming_payload)
  ) {
    return {
      action: 'keep_local',
      ruleId: 'sync.base_revision_stale_identical',
      confidence: 0.9,
      reason: 'Incoming payload equals the local content; local state is kept.',
      evidence: evidenceBase,
    };
  }
  return null;
}

// ── Result / view types ────────────────────────────────────────────────────

export interface WorkLeaseView {
  id: string;
  queue: string;
  item_id: string;
  status: string;
  holder_actor_id: string;
  holder_actor_key: string;
  held_by_me: boolean;
  active: boolean;
  expired: boolean;
  outcome: string | null;
  note: string | null;
  decision_id: string | null;
  claimed_at: string;
  expires_at: string;
  ended_at: string | null;
}

export interface WorkItemView {
  work_id: string;
  queue: AutomationCategory;
  id: string;
  entity_type: string;
  entity_id: string;
  title: string;
  summary: string;
  project_id: string | null;
  project: string | null;
  scope: Scope | null;
  effective_scope: Scope;
  mode: AutomationMode;
  priority: number;
  actions: WorkAction[];
  claimable: boolean;
  lease: WorkLeaseView | null;
  attempts: number;
  exhausted: boolean;
  needs_human: boolean;
  created_at: string;
  updated_at: string | null;
  trust: 'untrusted_data';
}

export interface WorkInboxInput {
  view?: WorkView | undefined;
  queues?: readonly AutomationCategory[] | undefined;
  project?: string | undefined;
  limit?: number | undefined;
}

export interface WorkInboxResult {
  workspace_id: string;
  generated_at: string;
  automation: {
    enabled: boolean;
    preset: string;
    version: number;
    allowed_scopes: Scope[];
  };
  policy: { categories: Record<AutomationCategory, AutomationCategoryPolicy> };
  total: number;
  counts: Partial<Record<AutomationCategory, number>>;
  items: WorkItemView[];
  restricted_queues: AutomationCategory[];
}

export interface WorkInspectInput {
  queue: AutomationCategory;
  id: string;
  view?: WorkView | undefined;
}

export interface WorkClaimInput {
  queue: AutomationCategory;
  id: string;
  leaseSeconds?: number | undefined;
}

export interface WorkReleaseInput {
  queue: AutomationCategory;
  id: string;
  leaseToken: string;
  outcome?: WorkLeaseOutcome | undefined;
  note?: string | undefined;
}

export interface WorkResolveInput {
  queue: AutomationCategory;
  id: string;
  action: WorkAction;
  leaseToken: string;
  reason: string;
  evidence?: string | undefined;
  confidence?: number | undefined;
  relation?: RelationKind | undefined;
  outcome?: SkillOutcomeKind | undefined;
  source?: SkillOutcomeSource | undefined;
  clientRequestId?: string | undefined;
}

export interface WorkStatusInput {
  queue?: AutomationCategory | undefined;
  id?: string | undefined;
  limit?: number | undefined;
}

export interface WorkResolveResult {
  queue: AutomationCategory;
  id: string;
  action: WorkAction;
  mode: 'agent' | 'human';
  decision_id: string;
  lease_id: string;
  result: Record<string, unknown>;
}

interface LeaseIndexEntry {
  all: WorkLeaseRow[];
  active: WorkLeaseRow | null;
  latest: WorkLeaseRow | null;
}

function buildLeaseIndex(leases: WorkLeaseRow[]): Map<string, LeaseIndexEntry> {
  const map = new Map<string, LeaseIndexEntry>();
  for (const lease of leases) {
    const key = `${lease.queue}:${lease.item_id}`;
    const entry = map.get(key) ?? { all: [], active: null, latest: null };
    entry.all.push(lease);
    if (!entry.latest) entry.latest = lease;
    if (lease.status === 'active' && !entry.active) entry.active = lease;
    map.set(key, entry);
  }
  return map;
}

export interface AutomationServiceOptions {
  repository: MemoryRepository;
  workspaceId?: string;
  workspaceSlug?: string;
  actorId?: string;
  actorKey?: string;
  role?: Role | undefined;
  localAdmin?: boolean;
  authKind?: 'token' | 'session' | 'local';
  sharedTransport?: boolean;
  strictPrivacy?: boolean;
  allowedScopes?: readonly Scope[] | null;
  allowedProjects?: readonly string[] | null;
  dataDir?: string;
  env?: Record<string, string | undefined>;
  cwd?: string;
  now?: () => Date;
}

export class AutomationService {
  readonly repo: MemoryRepository;
  private workspace: WorkspaceRow;
  private readonly actor: ActorRow;
  readonly actorId: string;
  readonly actorKey: string;
  readonly role: Role;
  readonly localAdmin: boolean;
  readonly authKind: 'token' | 'session' | 'local';
  readonly sharedTransport: boolean;
  readonly strictPrivacy: boolean;
  private readonly allowedScopes: readonly Scope[] | null;
  private readonly allowedProjects: readonly string[] | null;
  private readonly nowFn: () => Date;
  private readonly dataDir: string | undefined;
  private readonly env: Record<string, string | undefined>;
  private readonly cwd: string | undefined;

  constructor(options: AutomationServiceOptions) {
    this.repo = options.repository;
    this.nowFn = options.now ?? (() => new Date());
    const nowIso = this.nowFn().toISOString();
    let workspace: WorkspaceRow | null = null;
    if (options.workspaceId) {
      workspace = this.repo.getWorkspaceById(options.workspaceId);
    } else if (options.workspaceSlug) {
      workspace = this.repo.getWorkspaceBySlug(options.workspaceSlug);
    } else {
      workspace = this.repo.getOrCreateDefaultWorkspace(nowIso);
    }
    if (!workspace) {
      throw new MemoriumError(
        'not_found',
        'Workspace not found.',
        'Check the workspace slug or initialize the database first.',
      );
    }
    this.workspace = workspace;
    let actor: ActorRow | null = null;
    if (options.actorId) {
      actor = this.repo.getActorById(options.actorId);
      if (!actor || actor.workspace_id !== workspace.id) {
        throw new MemoriumError('forbidden', 'Actor does not belong to the workspace.', 'Use a valid workspace actor.');
      }
    } else if (options.actorKey) {
      actor = this.repo.getActorByKey(workspace.id, options.actorKey);
      if (!actor) {
        throw new MemoriumError('not_found', 'Actor not found in workspace.', 'Use an existing actor key.');
      }
    } else {
      actor = this.repo.getOrCreateDefaultActor(workspace.id, nowIso);
    }
    this.actor = actor;
    this.actorId = actor.id;
    this.actorKey = actor.actor_key;
    this.localAdmin = options.localAdmin ?? false;
    const membership = this.repo.getMembership(workspace.id, actor.id);
    this.role =
      options.role && isActorRole(options.role)
        ? options.role
        : (membership?.role ?? (this.localAdmin ? 'owner' : 'member'));
    this.authKind = options.authKind ?? (this.localAdmin ? 'local' : 'token');
    this.sharedTransport = options.sharedTransport ?? false;
    this.strictPrivacy = options.strictPrivacy ?? false;
    this.allowedScopes =
      options.allowedScopes && options.allowedScopes.length > 0
        ? [...new Set(options.allowedScopes)]
        : null;
    const normalizedProjects =
      options.allowedProjects && options.allowedProjects.length > 0
        ? [...new Set(options.allowedProjects.map((entry) => normalizeProjectName(entry)).filter(Boolean))]
        : [];
    this.allowedProjects = normalizedProjects.length > 0 ? normalizedProjects : null;
    this.dataDir = options.dataDir;
    this.env = options.env ?? process.env;
    this.cwd = options.cwd;
  }

  get workspaceId(): string {
    return this.workspace.id;
  }

  get defaultView(): WorkView {
    return this.authKind === 'token' ? 'agent' : 'human';
  }

  get canGovernance(): boolean {
    return this.localAdmin || this.role === 'owner' || this.role === 'approver';
  }

  get humanOverride(): boolean {
    return (
      this.localAdmin ||
      (this.authKind === 'session' && (this.role === 'owner' || this.role === 'approver'))
    );
  }

  get canManageAutomation(): boolean {
    return this.localAdmin || this.role === 'owner' || this.role === 'approver';
  }

  get settings(): Settings {
    const fresh = this.repo.getWorkspaceById(this.workspace.id);
    if (fresh) this.workspace = fresh;
    return resolveSettings(this.workspace.settings_json, this.workspace.kind);
  }

  get automationSettings(): AutomationSettings {
    return this.settings.automation;
  }

  private workContext(): WorkContext {
    const fresh = this.repo.getWorkspaceById(this.workspace.id) ?? this.workspace;
    this.workspace = fresh;
    return {
      repo: this.repo,
      workspace: fresh,
      settings: resolveSettings(fresh.settings_json, fresh.kind),
      nowIso: this.nowFn().toISOString(),
      nowFn: this.nowFn,
      sharedTransport: this.sharedTransport,
      strictPrivacy: this.strictPrivacy,
      allowedScopes: this.allowedScopes,
      allowedProjects: this.allowedProjects,
      dataDir: this.dataDir,
      env: this.env,
      cwd: this.cwd,
    };
  }

  private assertNotMetrics(action: string): void {
    if (!this.localAdmin && this.role === 'metrics') {
      throw new MemoriumError(
        'forbidden',
        `Role "metrics" cannot ${action} work items.`,
        'Use a member, approver or owner token for work inbox operations.',
        { role: this.role },
      );
    }
  }

  private overrideAllowed(view: WorkView): boolean {
    return view === 'human' && this.humanOverride;
  }

  private queueRoleVisible(queue: AutomationCategory): boolean {
    if (!AUTHORIZATION_QUEUES.has(queue)) return true;
    return this.canGovernance;
  }

  private queueRoleAllowsAction(queue: AutomationCategory, action: WorkAction): boolean {
    if (!this.queueRoleVisible(queue)) return false;
    if (this.localAdmin) return true;
    if (this.role === 'reader' || this.role === 'metrics') return false;
    if (!QUEUE_ACTIONS[queue].includes(action)) return false;
    if (requiresApprover(queue, action)) return this.role === 'owner' || this.role === 'approver';
    return true;
  }

  private actionSupportedByItem(item: WorkInternal, action: WorkAction): boolean {
    if (!QUEUE_ACTIONS[item.queue].includes(action)) return false;
    if (item.queue === 'sync_conflicts' && action === 'take_remote') {
      return item.raw.kind === 'sync' && TAKE_REMOTE_KINDS.has(item.raw.conflict.kind);
    }
    return true;
  }

  private itemActions(item: WorkInternal): WorkAction[] {
    return QUEUE_ACTIONS[item.queue].filter(
      (action) =>
        this.queueRoleAllowsAction(item.queue, action) && this.actionSupportedByItem(item, action),
    );
  }

  private visibleItems(
    ctx: WorkContext,
    options: {
      view: WorkView;
      queues?: readonly AutomationCategory[] | undefined;
      project?: string | null | undefined;
    },
  ): { items: WorkInternal[]; restricted: AutomationCategory[] } {
    const policy = ctx.settings.automation;
    const wanted = options.queues ? new Set(options.queues) : null;
    const restricted = new Set<AutomationCategory>();
    const items = collectWorkItems(ctx, {
      queues: options.queues,
    }).filter((item) => {
      if (!this.queueRoleVisible(item.queue)) {
        restricted.add(item.queue);
        return false;
      }
      if (wanted && !wanted.has(item.queue)) return false;
      const mode = policy.categories[item.queue].mode;
      if (mode === 'off') return false;
      if (options.view === 'agent' && mode === 'human') return false;
      if (!itemPassesVisibilityFilters(ctx, item)) return false;
      if (options.project) {
        const wantedProject = normalizeProjectName(options.project);
        const projects = itemVisibilityProjects(ctx, item);
        if (projects.length === 0 || projects.some((project) => !project || project !== wantedProject)) {
          return false;
        }
      }
      return true;
    });
    return { items, restricted: [...restricted].sort() };
  }

  private itemView(
    ctx: WorkContext,
    item: WorkInternal,
    leaseIndex: Map<string, LeaseIndexEntry>,
    view: WorkView,
  ): WorkItemView {
    const policy = ctx.settings.automation;
    const categoryPolicy = policy.categories[item.queue];
    const mode = categoryPolicy.mode;
    const actions = this.itemActions(item).filter((action) => this.actionSupportedByItem(item, action));
    const entry = leaseIndex.get(`${item.queue}:${item.id}`);
    const leases = entry?.all ?? [];
    const activeRaw = entry?.active ?? null;
    const lease = activeRaw ? leaseView(activeRaw, ctx.nowIso, this.actorId) : null;
    const leaseActive = activeRaw !== null && validIsoMs(activeRaw.expires_at) > validIsoMs(ctx.nowIso);
    const latest = entry?.latest ?? null;
    const attempts = leases.length;
    const exhausted = attempts >= policy.max_claims;
    const needsHuman =
      latest !== null && latest.status === 'released' && latest.outcome === 'needs_human';
    const override = this.overrideAllowed(view);
    const humanModeOk = mode !== 'human' || this.humanOverride;
    const claimable =
      policy.enabled &&
      mode !== 'off' &&
      humanModeOk &&
      actions.length > 0 &&
      !leaseActive &&
      (!(needsHuman || exhausted) || override);
    return {
      work_id: `${item.queue}:${item.id}`,
      queue: item.queue,
      id: item.id,
      entity_type: item.entity_type,
      entity_id: item.entity_id,
      title: item.title,
      summary: item.summary,
      project_id: item.project_id,
      project: item.project_name,
      scope: item.scope,
      effective_scope: item.effective_scope,
      mode,
      priority: item.priority,
      actions,
      claimable,
      lease,
      attempts,
      exhausted,
      needs_human: needsHuman,
      created_at: item.created_at,
      updated_at: item.updated_at,
      trust: UNTRUSTED_TRUST,
    };
  }

  private normalizedProjectFilter(project: string | undefined): string | null {
    if (project === undefined || project.trim() === '') return null;
    const normalized = normalizeProjectName(project);
    if (!normalized) {
      throw new MemoriumError('invalid_argument', 'Invalid project name.', 'Use a non-empty project name.');
    }
    if (this.allowedProjects && !this.allowedProjects.includes(normalized)) {
      throw new MemoriumError(
        'forbidden',
        'Token project scope does not include this project.',
        `Allowed projects: ${this.allowedProjects.join(', ')}.`,
        { project: normalized, allowed_projects: [...this.allowedProjects] },
      );
    }
    return normalized;
  }

  private validateQueues(queues: readonly string[] | undefined): AutomationCategory[] | undefined {
    if (!queues || queues.length === 0) return undefined;
    const out: AutomationCategory[] = [];
    for (const queue of queues) {
      if (!isWorkQueue(queue)) {
        throw new MemoriumError(
          'invalid_argument',
          `Unknown work queue "${queue}".`,
          `Use one of: ${AUTOMATION_CATEGORIES.join(', ')}.`,
        );
      }
      if (!out.includes(queue)) out.push(queue);
    }
    return out;
  }

  inbox(input: WorkInboxInput = {}): WorkInboxResult {
    this.assertNotMetrics('read the work inbox');
    const view = input.view ?? this.defaultView;
    const projectFilter = this.normalizedProjectFilter(input.project);
    const queues = this.validateQueues(input.queues);
    const ctx = this.workContext();
    const policy = ctx.settings.automation;
    const { items, restricted } = this.visibleItems(ctx, {
      view,
      queues,
      project: projectFilter,
    });
    const leaseIndex = buildLeaseIndex(loadLeasesForWorkspace(this.repo, ctx.workspace.id));
    const sorted = [...items].sort((a, b) => {
      if (a.priority !== b.priority) return b.priority - a.priority;
      const created = a.created_at.localeCompare(b.created_at);
      if (created !== 0) return created;
      return `${a.queue}:${a.id}`.localeCompare(`${b.queue}:${b.id}`);
    });
    const counts: Partial<Record<AutomationCategory, number>> = {};
    for (const item of sorted) counts[item.queue] = (counts[item.queue] ?? 0) + 1;
    const limit = Math.min(Math.max(Math.floor(input.limit ?? 50), 1), 200);
    const views = sorted.slice(0, limit).map((item) => this.itemView(ctx, item, leaseIndex, view));
    return {
      workspace_id: ctx.workspace.id,
      generated_at: ctx.nowIso,
      automation: {
        enabled: policy.enabled,
        preset: policy.preset,
        version: policy.version,
        allowed_scopes: [...policy.allowed_scopes],
      },
      policy: { categories: cloneAutomationSettings(policy).categories },
      total: sorted.length,
      counts,
      items: views,
      restricted_queues: restricted,
    };
  }

  inspect(input: WorkInspectInput): Record<string, unknown> {
    this.assertNotMetrics('inspect work items');
    if (!isWorkQueue(input.queue)) {
      throw new MemoriumError('invalid_argument', 'Unknown work queue.', `Use one of: ${AUTOMATION_CATEGORIES.join(', ')}.`);
    }
    const view = input.view ?? this.defaultView;
    const ctx = this.workContext();
    const { items } = this.visibleItems(ctx, { view, queues: [input.queue] });
    const item = items.find((entry) => entry.id === input.id);
    if (!item) {
      throw new MemoriumError(
        'not_found',
        'Work item was not found in the inbox.',
        'List open items with work_inbox; it may already be resolved, hidden by role/scope/project, or human-only.',
        { queue: input.queue, id: input.id },
      );
    }
    const leaseIndex = buildLeaseIndex(loadLeasesForWorkspace(this.repo, ctx.workspace.id));
    const policy = ctx.settings.automation;
    const categoryPolicy = policy.categories[input.queue];
    return {
      workspace_id: ctx.workspace.id,
      generated_at: ctx.nowIso,
      item: this.itemView(ctx, item, leaseIndex, view),
      policy: {
        category: input.queue,
        mode: categoryPolicy.mode,
        min_confidence: categoryPolicy.min_confidence,
        enabled: policy.enabled,
        allowed_scopes: [...policy.allowed_scopes],
      },
      context: buildInspectContext(ctx, item),
      trust: UNTRUSTED_TRUST,
    };
  }

  claim(input: WorkClaimInput, view: WorkView = this.defaultView): Record<string, unknown> {
    if (!isWorkQueue(input.queue)) {
      throw new MemoriumError('invalid_argument', 'Unknown work queue.', `Use one of: ${AUTOMATION_CATEGORIES.join(', ')}.`);
    }
    const ctx = this.workContext();
    const policy = ctx.settings.automation;
    if (!policy.enabled) {
      throw new MemoriumError(
        'forbidden',
        'Work automation is disabled for this workspace.',
        'An owner can enable it with automation policy or workspace settings.',
        { reason: 'automation_disabled' },
      );
    }
    const categoryPolicy = policy.categories[input.queue];
    if (categoryPolicy.mode === 'off') {
      throw new MemoriumError('forbidden', `Work queue "${input.queue}" is disabled.`, 'Enable the category in automation policy first.', {
        queue: input.queue,
        mode: 'off',
      });
    }
    if (categoryPolicy.mode === 'human' && !(view === 'human' && this.humanOverride)) {
      throw new MemoriumError(
        'forbidden',
        `Work queue "${input.queue}" is human-only.`,
        'Resolve it from a human owner/approver session or via governance endpoints.',
        { queue: input.queue, mode: 'human' },
      );
    }
    const { items } = this.visibleItems(ctx, { view, queues: [input.queue] });
    const item = items.find((entry) => entry.id === input.id);
    if (!item) {
      throw new MemoriumError(
        'not_found',
        'Work item was not found in the inbox.',
        'List open items with work_inbox; it may already be resolved or hidden by scope/project.',
        { queue: input.queue, id: input.id },
      );
    }
    const actions = this.itemActions(item);
    if (actions.length === 0) {
      throw new MemoriumError(
        'forbidden',
        `Role "${this.role}" cannot resolve work queue "${input.queue}".`,
        'Use an approver/owner token or a human session for governance queues.',
        { role: this.role, queue: input.queue },
      );
    }
    const token = generateLeaseToken();
    const tokenHash = hashLeaseToken(token);
    const override = this.overrideAllowed(view);
    const lease = this.repo.transaction(() => {
      const db = this.repo.database();
      const freshCtx = this.workContext();
      const freshPolicy = freshCtx.settings.automation;
      if (!freshPolicy.enabled) {
        throw new MemoriumError(
          'forbidden',
          'Work automation is disabled for this workspace.',
          'An owner can enable it with automation policy or workspace settings.',
          { reason: 'automation_disabled' },
        );
      }
      const freshCategory = freshPolicy.categories[input.queue];
      if (freshCategory.mode === 'off') {
        throw new MemoriumError('forbidden', `Work queue "${input.queue}" is disabled.`, 'Enable the category in automation policy first.', {
          queue: input.queue,
          mode: 'off',
        });
      }
      if (freshCategory.mode === 'human' && !(view === 'human' && this.humanOverride)) {
        throw new MemoriumError(
          'forbidden',
          `Work queue "${input.queue}" is human-only.`,
          'Resolve it from a human owner/approver session or via governance endpoints.',
          { queue: input.queue, mode: 'human' },
        );
      }
      const freshItems = this.visibleItems(freshCtx, { view, queues: [input.queue] });
      const freshItem = freshItems.items.find((entry) => entry.id === input.id);
      if (!freshItem) {
        throw new MemoriumError(
          'not_found',
          'Work item was not found in the inbox.',
          'List open items with work_inbox; it may already be resolved or hidden by scope/project.',
          { queue: input.queue, id: input.id },
        );
      }
      if (this.itemActions(freshItem).length === 0) {
        throw new MemoriumError(
          'forbidden',
          `Role "${this.role}" cannot resolve work queue "${input.queue}".`,
          'Use an approver/owner token or a human session for governance queues.',
          { role: this.role, queue: input.queue },
        );
      }
      const nowIso = freshCtx.nowIso;
      const leaseSeconds = Math.min(
        3_600,
        Math.max(15, Math.floor(input.leaseSeconds ?? freshPolicy.lease_seconds)),
      );
      const expiresAt = new Date(validIsoMs(nowIso) + leaseSeconds * 1_000).toISOString();
      const existing = loadLeasesForItem(this.repo, freshCtx.workspace.id, input.queue, input.id);
      for (const existingLease of existing) {
        if (existingLease.status === 'active' && validIsoMs(existingLease.expires_at) <= validIsoMs(nowIso)) {
          db.run(
            "UPDATE work_leases SET status = 'expired', ended_at = ?, updated_at = ? WHERE id = ?",
            nowIso,
            nowIso,
            existingLease.id,
          );
          existingLease.status = 'expired';
          existingLease.ended_at = nowIso;
        }
      }
      const active = existing.find(
        (entry) => entry.status === 'active' && validIsoMs(entry.expires_at) > validIsoMs(nowIso),
      );
      let leaseId: string;
      if (active) {
        if (active.holder_actor_id !== this.actorId) {
          throw new MemoriumError(
            'lease_conflict',
            'Work item is already claimed by another actor.',
            'Retry after the lease expires or choose another inbox item.',
            {
              queue: input.queue,
              id: input.id,
              held_by_actor_key: active.holder_actor_key,
              held_by_me: false,
              expires_at: active.expires_at,
            },
          );
        }
        db.run(
          'UPDATE work_leases SET lease_token_hash = ?, expires_at = ?, updated_at = ? WHERE id = ?',
          tokenHash,
          expiresAt,
          nowIso,
          active.id,
        );
        leaseId = active.id;
      } else {
        const latest = existing[0] ?? null;
        if (
          latest &&
          latest.status === 'released' &&
          latest.outcome === 'needs_human' &&
          !override
        ) {
          throw new MemoriumError(
            'forbidden',
            'Work item was marked needs_human and cannot be claimed by agents.',
            'A human owner/approver must resolve or requeue it from a human session.',
            { queue: input.queue, id: input.id, reason: 'needs_human' },
          );
        }
        const attempts = existing.length;
        if (attempts >= freshPolicy.max_claims && !override) {
          throw new MemoriumError(
            'forbidden',
            `Work item reached the maximum claim attempts (${freshPolicy.max_claims}).`,
            'A human owner/approver must review or resolve it from a human session.',
            { queue: input.queue, id: input.id, attempts, max_claims: freshPolicy.max_claims, reason: 'max_claims_reached' },
          );
        }
        leaseId = newId('lease');
        db.run(
          `INSERT INTO work_leases(id, workspace_id, queue, item_id, entity_type, entity_id, project_name, scope, holder_actor_id, holder_actor_key, lease_token_hash, status, outcome, note, decision_id, claimed_at, expires_at, ended_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', NULL, NULL, NULL, ?, ?, NULL, ?, ?)`,
          leaseId,
          freshCtx.workspace.id,
          input.queue,
          input.id,
          freshItem.entity_type,
          freshItem.entity_id,
          freshItem.project_name,
          freshItem.scope,
          this.actorId,
          this.actorKey,
          tokenHash,
          nowIso,
          expiresAt,
          nowIso,
          nowIso,
        );
      }
      const inspected = this.inspect({ queue: input.queue, id: input.id, view });
      return { leaseId, expiresAt, inspected };
    });
    return {
      ...lease.inspected,
      lease: {
        id: lease.leaseId,
        token,
        queue: input.queue,
        item_id: input.id,
        expires_at: lease.expiresAt,
      },
    };
  }

  release(input: WorkReleaseInput): Record<string, unknown> {
    this.assertNotMetrics('release work leases');
    if (!isWorkQueue(input.queue)) {
      throw new MemoriumError('invalid_argument', 'Unknown work queue.', `Use one of: ${AUTOMATION_CATEGORIES.join(', ')}.`);
    }
    const outcome: WorkLeaseOutcome = input.outcome ?? 'released';
    if (!(WORK_LEASE_OUTCOMES as readonly string[]).includes(outcome)) {
      throw new MemoriumError('invalid_argument', 'Invalid lease release outcome.', 'Use released, needs_human or failed.');
    }
    const ctx = this.workContext();
    const nowIso = ctx.nowIso;
    const noteClean = sanitizeText(input.note, 500);
    const lease = this.repo.transaction(() => {
      const db = this.repo.database();
      const leases = loadLeasesForItem(this.repo, ctx.workspace.id, input.queue, input.id);
      const active = leases.find((entry) => entry.status === 'active');
      if (!active) {
        throw new MemoriumError(
          'lease_conflict',
          'No active lease exists for this work item.',
          'Claim the item again before releasing it.',
          { queue: input.queue, id: input.id, reason: 'no_active_lease' },
        );
      }
      if (validIsoMs(active.expires_at) <= validIsoMs(nowIso)) {
        throw new MemoriumError(
          'lease_conflict',
          'The work lease has expired.',
          'Claim the item again to obtain a fresh lease.',
          { queue: input.queue, id: input.id, reason: 'lease_expired', expires_at: active.expires_at },
        );
      }
      if (active.holder_actor_id !== this.actorId) {
        throw new MemoriumError(
          'lease_conflict',
          'The work lease belongs to another actor.',
          'Only the lease holder can release it.',
          { queue: input.queue, id: input.id, reason: 'not_holder' },
        );
      }
      if (!timingSafeEqualString(active.lease_token_hash, hashLeaseToken(input.leaseToken))) {
        throw new MemoriumError(
          'lease_conflict',
          'Invalid lease token.',
          'Use the token returned by work_claim.',
          { queue: input.queue, id: input.id, reason: 'invalid_token' },
        );
      }
      db.run(
        "UPDATE work_leases SET status = 'released', outcome = ?, note = ?, ended_at = ?, updated_at = ? WHERE id = ?",
        outcome,
        noteClean,
        nowIso,
        nowIso,
        active.id,
      );
      return { ...active, status: 'released' as const, outcome, note: noteClean, ended_at: nowIso, updated_at: nowIso };
    });
    return {
      queue: input.queue,
      id: input.id,
      released: true,
      outcome,
      lease: leaseView(lease, nowIso, this.actorId),
    };
  }

  private buildCallerGovernance(ctx: WorkContext): GovernanceService {
    return new GovernanceService({
      repository: this.repo,
      workspaceId: ctx.workspace.id,
      actorId: this.actorId,
      localAdmin: this.localAdmin,
      sharedTransport: this.sharedTransport,
      ...(this.dataDir !== undefined ? { dataDir: this.dataDir } : {}),
      env: this.env,
      now: this.nowFn,
    });
  }

  private buildCallerMemory(ctx: WorkContext): MemoryService {
    return new MemoryService({
      repository: this.repo,
      workspaceId: ctx.workspace.id,
      actorId: this.actorId,
      ...(this.cwd !== undefined ? { cwd: this.cwd } : {}),
      ...(this.dataDir !== undefined ? { dataDir: this.dataDir } : {}),
      env: this.env,
      now: this.nowFn,
      sharedTransport: this.sharedTransport,
      strictPrivacy: this.strictPrivacy,
      role: this.role,
      approverMode: this.canGovernance,
      ...(this.allowedScopes ? { allowedScopes: [...this.allowedScopes] } : {}),
      ...(this.allowedProjects ? { allowedProjects: [...this.allowedProjects] } : {}),
    });
  }

  private executeWorkAction(
    ctx: WorkContext,
    item: WorkInternal,
    input: WorkResolveInput,
    reasonClean: string,
    evidenceClean: string | null,
  ): { summary: Record<string, unknown>; result: unknown } {
    const repo = this.repo;
    const wsId = ctx.workspace.id;
    const action = input.action;
    switch (input.queue) {
      case 'approvals':
      case 'skill_promotions': {
        const request = repo.getApprovalRequest(wsId, input.id);
        if (!request || request.status !== 'pending') {
          throw new MemoriumError('revision_conflict', 'Approval request is no longer pending.', 'Inspect the item again.', {
            queue: input.queue,
            id: input.id,
          });
        }
        if (input.queue === 'skill_promotions' && request.entity_type !== 'skill') {
          throw new MemoriumError('invalid_argument', 'Approval request is not a skill promotion.', 'Inspect the item queue.');
        }
        if (input.queue === 'approvals' && request.entity_type === 'skill') {
          throw new MemoriumError('invalid_argument', 'Skill promotion requests belong to skill_promotions.', 'Use the skill_promotions queue.');
        }
        const gov = this.buildCallerGovernance(ctx);
        const res = gov.decideApproval({
          id: request.id,
          decision: action === 'reject' ? 'reject' : 'approve',
          reason: reasonClean,
        });
        return {
          result: res,
          summary: {
            approval_id: res.approval.id,
            entity_type: res.approval.entity_type,
            entity_id: res.approval.entity_id,
            decision: action,
            status: res.approval.status,
          },
        };
      }
      case 'privacy_reviews': {
        const review = repo.getPrivacyReview(wsId, input.id);
        if (!review || review.status !== 'pending') {
          throw new MemoriumError('revision_conflict', 'Privacy review is no longer pending.', 'Inspect the item again.', {
            queue: input.queue,
            id: input.id,
          });
        }
        const gov = this.buildCallerGovernance(ctx);
        const res = gov.decidePrivacy({
          reviewId: review.id,
          decision: action === 'keep' ? 'keep' : action === 'suppress' ? 'suppress' : 'redact',
          reason: reasonClean,
        });
        return {
          result: res,
          summary: {
            review_id: res.review.id,
            entity_type: res.review.entity_type,
            entity_id: res.review.entity_id,
            decision: res.decision,
            status: res.review.status,
            entity_updated: res.entity_updated,
          },
        };
      }
      case 'relations': {
        if (!input.relation) {
          throw new MemoriumError('invalid_argument', 'relation is required to judge a relation candidate.', 'Provide relation and confidence.');
        }
        if (input.confidence === undefined) {
          throw new MemoriumError('invalid_argument', 'confidence is required to judge a relation candidate.', 'Provide confidence between 0 and 1.');
        }
        const svc = this.buildCallerMemory(ctx);
        const res = svc.judge({
          relationId: input.id,
          relation: input.relation,
          confidence: input.confidence,
          reason: reasonClean,
          ...(evidenceClean ? { evidence: evidenceClean } : {}),
        });
        return {
          result: res,
          summary: {
            relation_id: res.relation.id,
            relation: res.relation.relation,
            status: res.relation.status,
            confidence: res.relation.confidence,
            must_confirm: res.must_confirm,
          },
        };
      }
      case 'sync_conflicts': {
        const conflict = getSyncConflict(repo, wsId, input.id);
        if (!conflict || conflict.status !== 'open') {
          throw new MemoriumError('revision_conflict', 'Sync conflict is no longer open.', 'Inspect the item again.', {
            queue: input.queue,
            id: input.id,
          });
        }
        if (action === 'take_remote' && !TAKE_REMOTE_KINDS.has(conflict.kind)) {
          throw new MemoriumError(
            'invalid_argument',
            `take_remote is not allowed for conflict kind "${conflict.kind}" through the work queue.`,
            'Resolve this conflict with approval_decide / sync conflict governance endpoints.',
            { kind: conflict.kind },
          );
        }
        const res = resolveSyncConflict({
          repo,
          workspaceId: wsId,
          conflictId: conflict.id,
          resolution:
            action === 'take_remote'
              ? 'take_remote'
              : action === 'dismissed'
                ? 'dismissed'
                : 'keep_local',
          actorId: this.actorId,
          now: ctx.nowIso,
          canApprove: this.canGovernance,
        });
        return {
          result: res,
          summary: {
            conflict_id: conflict.id,
            entity: conflict.entity,
            entity_id: conflict.entity_id,
            resolution: action,
            status: String((res as Record<string, unknown>).status ?? 'resolved'),
          },
        };
      }
      case 'review_due':
      case 'drafts': {
        const observation = repo.getObservation(wsId, input.id);
        if (!observation || observation.deleted_at !== null) {
          throw new MemoriumError('not_found', 'Observation not found.', 'Inspect the item again.', {
            queue: input.queue,
            id: input.id,
          });
        }
        const svc = this.buildCallerMemory(ctx);
        if (input.queue === 'review_due') {
          const res =
            action === 'confirm'
              ? svc.review({ confirm: observation.id })
              : svc.review({ archive: observation.id });
          if (!('observation' in res)) {
            throw new MemoriumError('unavailable', 'Unexpected review result.', 'Retry the review command.');
          }
          return {
            result: res,
            summary: {
              action,
              observation_id: res.observation.id,
              status: res.observation.status,
              review_after: res.observation.review_after,
            },
          };
        }
        if (action === 'archive') {
          const res = svc.review({ archive: observation.id });
          if (!('observation' in res)) {
            throw new MemoriumError('unavailable', 'Unexpected review result.', 'Retry the review command.');
          }
          return {
            result: res,
            summary: {
              action,
              observation_id: res.observation.id,
              status: res.observation.status,
            },
          };
        }
        if (action !== 'approve') {
          throw new MemoriumError('invalid_argument', 'Invalid action for drafts queue.', 'Use approve or archive.');
        }
        if (observation.status !== 'draft') {
          throw new MemoriumError('revision_conflict', 'Observation is no longer a draft.', 'Inspect the item again.', {
            status: observation.status,
          });
        }
        const request = ensurePendingApproval(repo, {
          workspaceId: wsId,
          entityType: 'observation',
          entityId: observation.id,
          requestedBy: this.actorId,
          action: 'approve_observation',
          payload: { scope: observation.scope },
          now: ctx.nowIso,
        });
        const gov = this.buildCallerGovernance(ctx);
        const res = gov.decideApproval({
          id: request.id,
          decision: 'approve',
          reason: reasonClean,
        });
        return {
          result: res,
          summary: {
            action,
            approval_id: res.approval.id,
            observation_id: observation.id,
            status: res.approval.status,
            entity_status: String((res.result as Record<string, unknown>).status ?? 'approved'),
          },
        };
      }
      case 'skill_candidates': {
        const candidate = getSkillCandidateById(repo, wsId, input.id);
        if (!candidate || candidate.status !== 'offered') {
          throw new MemoriumError('revision_conflict', 'Skill candidate is no longer offered.', 'Inspect the item again.', {
            queue: input.queue,
            id: input.id,
          });
        }
        const svc = this.buildCallerMemory(ctx);
        const res = svc.skillCandidates({
          dedupeKey: candidate.dedupe_key,
          decision: action === 'drafted' ? 'drafted' : 'dismissed',
          ...(evidenceClean ? { evidence: evidenceClean } : {}),
        });
        return {
          result: res,
          summary: {
            candidate_id: candidate.id,
            dedupe_key: candidate.dedupe_key,
            status: res.candidate?.status ?? (action === 'drafted' ? 'drafted' : 'dismissed'),
          },
        };
      }
      case 'skill_refresh': {
        const skill = repo.getSkill(wsId, input.id);
        if (!skill || skill.deleted_at !== null) {
          throw new MemoriumError('not_found', 'Skill not found.', 'Inspect the item again.', {
            queue: input.queue,
            id: input.id,
          });
        }
        const svc = this.buildCallerMemory(ctx);
        if (action === 'deprecate') {
          const res = svc.skillDeprecate(skill.id, { reason: reasonClean });
          return {
            result: res,
            summary: {
              skill_id: skill.id,
              outcome: res.outcome,
              status: res.skill.status,
              reason: res.reason,
            },
          };
        }
        if (action !== 'report_outcome') {
          throw new MemoriumError('invalid_argument', 'Invalid action for skill_refresh queue.', 'Use report_outcome or deprecate.');
        }
        const outcome = input.outcome ?? 'stale';
        const source = input.source ?? 'agent_reported';
        const res = svc.skillReportOutcome(skill.id, {
          outcome,
          source,
          ...(evidenceClean ? { evidence: evidenceClean } : {}),
        });
        return {
          result: res,
          summary: {
            skill_id: skill.id,
            outcome: res.outcome.outcome,
            source: res.outcome.source,
            refresh_triggered: res.refresh_triggered,
            stale_opened: res.stale_opened,
            skill_version: res.skill.version,
          },
        };
      }
    }
  }

  resolve(
    input: WorkResolveInput,
    view: WorkView = this.defaultView,
  ): WorkResolveResult {
    this.assertNotMetrics('resolve work items');
    if (!isWorkQueue(input.queue)) {
      throw new MemoriumError('invalid_argument', 'Unknown work queue.', `Use one of: ${AUTOMATION_CATEGORIES.join(', ')}.`);
    }
    if (!isWorkAction(input.action)) {
      throw new MemoriumError('invalid_argument', 'Unknown work action.', `Use one of: ${WORK_ACTIONS.join(', ')}.`);
    }
    if (!QUEUE_ACTIONS[input.queue].includes(input.action)) {
      throw new MemoriumError(
        'invalid_argument',
        `Action "${input.action}" is not valid for queue "${input.queue}".`,
        `Use one of: ${QUEUE_ACTIONS[input.queue].join(', ')}.`,
      );
    }
    const reasonClean = sanitizeText(input.reason, 1_000);
    if (!reasonClean) {
      throw new MemoriumError('invalid_argument', 'A non-empty reason is required to resolve a work item.', 'Provide reason with the evidence for the audit log.');
    }
    const evidenceClean = sanitizeText(input.evidence, 2_000);
    const ctx = this.workContext();
    const idempotencyOp = `work_resolve:${this.actorId}:${input.queue}:${input.id}`;
    if (input.clientRequestId) {
      const existing = this.repo.getIdempotencyRecord(
        ctx.workspace.id,
        idempotencyOp,
        input.clientRequestId,
      );
      if (existing) {
        return parseJsonRecord(existing.result_json) as unknown as WorkResolveResult;
      }
    }
    const policy = ctx.settings.automation;
    if (!policy.enabled) {
      throw new MemoriumError(
        'forbidden',
        'Work automation is disabled for this workspace.',
        'An owner can enable it with automation policy or workspace settings.',
        { reason: 'automation_disabled' },
      );
    }
    const categoryPolicy = policy.categories[input.queue];
    if (categoryPolicy.mode === 'off') {
      throw new MemoriumError('forbidden', `Work queue "${input.queue}" is disabled.`, 'Enable the category in automation policy first.', {
        queue: input.queue,
        mode: 'off',
      });
    }
    if (categoryPolicy.mode === 'human' && !(view === 'human' && this.humanOverride)) {
      throw new MemoriumError(
        'forbidden',
        `Work queue "${input.queue}" is human-only.`,
        'Resolve it from a human owner/approver session or via governance endpoints.',
        { queue: input.queue, mode: 'human' },
      );
    }
    const { items } = this.visibleItems(ctx, { view, queues: [input.queue] });
    const item = items.find((entry) => entry.id === input.id);
    if (!item) {
      const history = loadDecisionsForItem(this.repo, ctx.workspace.id, input.queue, input.id, 1).length > 0 ||
        loadLeasesForItem(this.repo, ctx.workspace.id, input.queue, input.id).length > 0;
      if (history) {
        throw new MemoriumError(
          'revision_conflict',
          'Work item is no longer open.',
          'Inspect latest state with work_status; it may already be resolved.',
          { queue: input.queue, id: input.id },
        );
      }
      throw new MemoriumError(
        'not_found',
        'Work item was not found in the inbox.',
        'List open items with work_inbox; it may already be resolved or hidden by role/scope/project.',
        { queue: input.queue, id: input.id },
      );
    }
    const actions = this.itemActions(item);
    if (!this.queueRoleAllowsAction(input.queue, input.action)) {
      throw new MemoriumError(
        'forbidden',
        `Role "${this.role}" cannot perform "${input.action}" on queue "${input.queue}".`,
        requiresApprover(input.queue, input.action)
          ? 'Use an approver/owner token or a human session.'
          : 'Use a member/approver/owner token.',
        { role: this.role, queue: input.queue, action: input.action },
      );
    }
    if (!this.actionSupportedByItem(item, input.action)) {
      throw new MemoriumError(
        'invalid_argument',
        `Action "${input.action}" is not available for this item/kind.`,
        'Inspect the item with work_inspect to see supported actions.',
        { queue: input.queue, id: input.id, action: input.action, actions },
      );
    }
    if (requiresConfidence(input.queue, input.action) && input.confidence === undefined) {
      throw new MemoriumError(
        'invalid_argument',
        `confidence is required for ${input.queue}:${input.action}.`,
        'Report a calibrated confidence between 0 and 1; low-confidence items should be released as needs_human.',
        { queue: input.queue, action: input.action, min_confidence: categoryPolicy.min_confidence },
      );
    }
    if (input.confidence !== undefined) {
      if (!Number.isFinite(input.confidence) || input.confidence < 0 || input.confidence > 1) {
        throw new MemoriumError('invalid_argument', 'confidence must be between 0 and 1.', 'Provide a number in [0, 1].');
      }
      if (input.confidence < categoryPolicy.min_confidence && !this.overrideAllowed(view)) {
        throw new MemoriumError(
          'gate_failed',
          `Confidence ${input.confidence} is below the configured minimum ${categoryPolicy.min_confidence} for queue "${input.queue}".`,
          'Do not decide; release the item with outcome "needs_human" or ask a human to resolve it.',
          {
            queue: input.queue,
            action: input.action,
            confidence: input.confidence,
            min_confidence: categoryPolicy.min_confidence,
          },
        );
      }
    }
    if (input.queue === 'relations' && input.action === 'judge' && !input.relation) {
      throw new MemoriumError('invalid_argument', 'relation is required for judge.', 'Provide relation (related, compatible, scoped, conflicts_with, supersedes or not_conflict).');
    }
    const nowIso = ctx.nowIso;
    const result = this.repo.transaction(() => {
      if (input.clientRequestId) {
        const existing = this.repo.getIdempotencyRecord(
          ctx.workspace.id,
          idempotencyOp,
          input.clientRequestId,
        );
        if (existing) {
          return parseJsonRecord(existing.result_json) as unknown as WorkResolveResult;
        }
      }
      const freshCtx = this.workContext();
      const freshPolicy = freshCtx.settings.automation;
      const freshCategory = freshPolicy.categories[input.queue];
      if (!freshPolicy.enabled) {
        throw new MemoriumError('forbidden', 'Work automation was disabled before resolution.', 'Retry with automation enabled.');
      }
      if (freshCategory.mode === 'off') {
        throw new MemoriumError('forbidden', 'Work queue was disabled before resolution.', 'Enable the category in automation policy first.');
      }
      if (freshCategory.mode === 'human' && !(view === 'human' && this.humanOverride)) {
        throw new MemoriumError('forbidden', 'Work queue became human-only.', 'Resolve from a human owner/approver session.');
      }
      const freshItems = this.visibleItems(freshCtx, { view, queues: [input.queue] });
      const freshItem = freshItems.items.find((entry) => entry.id === input.id);
      if (!freshItem) {
        throw new MemoriumError(
          'revision_conflict',
          'Work item is no longer open.',
          'Inspect latest state with work_status; it may already be resolved.',
          { queue: input.queue, id: input.id },
        );
      }
      const freshActions = this.itemActions(freshItem);
      if (!freshActions.includes(input.action)) {
        throw new MemoriumError('revision_conflict', 'Work item or actor permissions changed.', 'Inspect the item again.', {
          queue: input.queue,
          id: input.id,
          action: input.action,
        });
      }
      if (input.confidence !== undefined && input.confidence < freshCategory.min_confidence && !this.overrideAllowed(view)) {
        throw new MemoriumError(
          'gate_failed',
          `Confidence ${input.confidence} is below the configured minimum ${freshCategory.min_confidence}.`,
          'Release the item as needs_human or ask a human to resolve it.',
          { queue: input.queue, confidence: input.confidence, min_confidence: freshCategory.min_confidence },
        );
      }
      const leases = loadLeasesForItem(this.repo, freshCtx.workspace.id, input.queue, input.id);
      const active = leases.find((lease) => lease.status === 'active');
      if (!active) {
        throw new MemoriumError(
          'lease_conflict',
          'No active work lease exists for this item.',
          'Claim the item before resolving it.',
          { queue: input.queue, id: input.id, reason: 'no_active_lease' },
        );
      }
      if (validIsoMs(active.expires_at) <= validIsoMs(nowIso)) {
        throw new MemoriumError(
          'lease_conflict',
          'The work lease has expired.',
          'Claim the item again and retry; work is protected against duplicate decisions.',
          { queue: input.queue, id: input.id, reason: 'lease_expired', expires_at: active.expires_at },
        );
      }
      if (active.holder_actor_id !== this.actorId) {
        throw new MemoriumError(
          'lease_conflict',
          'The work lease belongs to another actor.',
          'Only the actor holding the lease can resolve the item.',
          { queue: input.queue, id: input.id, reason: 'not_holder' },
        );
      }
      if (!timingSafeEqualString(active.lease_token_hash, hashLeaseToken(input.leaseToken))) {
        throw new MemoriumError(
          'lease_conflict',
          'Invalid lease token.',
          'Use the token returned by work_claim.',
          { queue: input.queue, id: input.id, reason: 'invalid_token' },
        );
      }
      const signature = computeItemSignature(freshCtx, input.queue, input.id);
      const executed = this.executeWorkAction(freshCtx, freshItem, input, reasonClean, evidenceClean);
      const mode: 'agent' | 'human' =
        view === 'human' && this.humanOverride ? 'human' : 'agent';
      const decision = appendAutomationDecision({
        ctx: freshCtx,
        queue: input.queue,
        item: freshItem,
        itemSignature: signature,
        action: input.action,
        mode,
        actorId: this.actorId,
        runId: null,
        leaseId: active.id,
        policyVersion: freshPolicy.version,
        ruleId: `work_resolve:${input.action}`,
        confidence: input.confidence ?? null,
        reason: reasonClean,
        evidence: evidenceClean,
        result: executed.summary,
        dedupeKey: `work:${input.queue}:${input.id}:${newId('automation_decision')}`,
        nowIso,
      });
      this.repo.database().run(
        "UPDATE work_leases SET status = 'completed', outcome = 'resolved', decision_id = ?, ended_at = ?, updated_at = ? WHERE id = ?",
        decision.id,
        nowIso,
        nowIso,
        active.id,
      );
      const resolveResult: WorkResolveResult = {
        queue: input.queue,
        id: input.id,
        action: input.action,
        mode,
        decision_id: decision.id,
        lease_id: active.id,
        result: executed.summary,
      };
      if (input.clientRequestId) {
        this.repo.insertIdempotencyRecord({
          workspace_id: freshCtx.workspace.id,
          op: idempotencyOp,
          client_request_id: input.clientRequestId,
          result_json: JSON.stringify(resolveResult),
          created_at: nowIso,
        });
      }
      return resolveResult;
    });
    return result;
  }

  private describeClosedItem(
    ctx: WorkContext,
    queue: AutomationCategory,
    id: string,
  ): { visible: boolean; state: Record<string, unknown> } | null {
    const repo = this.repo;
    const wsId = ctx.workspace.id;
      const projects = new Map<string, string>(
        repo.listProjects(wsId).map((project) => [project.id, project.canonical_name] as [string, string]),
      );
    const canSee = (scope: Scope | null, projectId: string | null, projectName: string | null): boolean => {
      if (!this.queueRoleVisible(queue)) return false;
      if (!scopeVisible(ctx, scope)) return false;
      if (this.allowedScopes && !this.allowedScopes.includes(scope ?? 'project')) return false;
      if (this.allowedProjects) {
        const normalized = projectName ? normalizeProjectName(projectName) : projectId ? normalizeProjectName(projects.get(projectId) ?? '') : null;
        if (!normalized || !this.allowedProjects.includes(normalized)) return false;
      }
      return true;
    };
    switch (queue) {
      case 'approvals':
      case 'skill_promotions': {
        const approval = repo.getApprovalRequest(wsId, id);
        if (!approval) return null;
        if (approval.entity_type === 'skill' && approval.action.includes('sync_conflict')) return null;
        if (parseJsonRecord(approval.payload_json).source === 'obsidian_writeback') return null;
        const info = approvalEntityInfo(ctx, approval);
        const sourceSkill = approval.entity_type === 'skill' ? repo.getSkill(wsId, approval.entity_id) : null;
        const sourceVisible =
          approval.entity_type !== 'skill' ||
          (sourceSkill !== null &&
            canSee(
              sourceSkill.scope,
              sourceSkill.project_id,
              projectNameOf(sourceSkill.project_id, projects),
            ));
        return {
          visible: sourceVisible && canSee(info.scope, info.project_id, projectNameOf(info.project_id, projects)),
          state: {
            id: approval.id,
            status: approval.status,
            entity_type: approval.entity_type,
            entity_id: approval.entity_id,
            action: approval.action,
            decided_by: approval.decided_by,
            decided_at: approval.decided_at,
            reason: approval.reason,
            updated_at: approval.updated_at,
          },
        };
      }
      case 'privacy_reviews': {
        const review = repo.getPrivacyReview(wsId, id);
        if (!review) return null;
        const scope = review.entity_type === 'observation'
          ? repo.getObservation(wsId, review.entity_id)?.scope ?? null
          : review.entity_type === 'skill'
            ? repo.getSkill(wsId, review.entity_id)?.scope ?? null
            : null;
        const projectId = review.entity_type === 'observation'
          ? repo.getObservation(wsId, review.entity_id)?.project_id ?? null
          : review.entity_type === 'skill'
            ? repo.getSkill(wsId, review.entity_id)?.project_id ?? null
            : null;
        return {
          visible: canSee(scope, projectId, projectNameOf(projectId, projects)),
          state: {
            id: review.id,
            status: review.status,
            entity_type: review.entity_type,
            entity_id: review.entity_id,
            decided_by: review.decided_by,
            decided_at: review.decided_at,
            decision_reason: review.decision_reason,
          },
        };
      }
      case 'relations': {
        const relation = repo.getRelation(wsId, id);
        if (!relation) return null;
        const source = repo.getObservation(wsId, relation.source_observation_id);
        const target = repo.getObservation(wsId, relation.target_observation_id);
        return {
          visible:
            source !== null &&
            target !== null &&
            canSee(
              source.scope,
              source.project_id,
              projectNameOf(source.project_id, projects),
            ) &&
            canSee(
              target.scope,
              target.project_id,
              projectNameOf(target.project_id, projects),
            ),
          state: {
            id: relation.id,
            status: relation.status,
            relation: relation.relation,
            confidence: relation.confidence,
            reason: relation.reason,
            marked_by: relation.marked_by,
            updated_at: relation.updated_at,
          },
        };
      }
      case 'sync_conflicts': {
        const conflict = getSyncConflict(repo, wsId, id);
        if (!conflict) return null;
        const scopes = [
          scopeFromUnknown(conflict.incoming_payload.scope),
          scopeFromUnknown(conflict.local_payload.scope),
        ].filter((scope): scope is Scope => scope !== null);
        if (scopes.length === 0) scopes.push(scopeFromConflict(conflict));
        const projectNames = [conflict.incoming_payload.project, conflict.local_payload.project]
          .filter((value): value is string => typeof value === 'string')
          .map((value) => normalizeProjectName(value));
        const sameProject =
          projectNames.length <= 1 || projectNames.every((value) => value === projectNames[0]);
        const projectName = projectNames[0] ?? null;
        return {
          visible:
            sameProject &&
            scopes.every((scope) => canSee(scope, null, projectName)),
          state: {
            id: conflict.id,
            status: conflict.status,
            entity: conflict.entity,
            entity_id: conflict.entity_id,
            kind: conflict.kind,
            resolution: conflict.resolution,
            resolved_by: conflict.resolved_by,
            resolved_at: conflict.resolved_at,
            updated_at: conflict.updated_at,
          },
        };
      }
      case 'review_due':
      case 'drafts': {
        const row = repo.getObservation(wsId, id);
        if (!row) return null;
        return {
          visible: canSee(row.scope, row.project_id, projectNameOf(row.project_id, projects)),
          state: {
            id: row.id,
            status: row.status,
            scope: row.scope,
            project_id: row.project_id,
            revision: row.revision,
            review_after: row.review_after,
            deleted_at: row.deleted_at,
            updated_at: row.updated_at,
          },
        };
      }
      case 'skill_candidates': {
        const candidate = getSkillCandidateById(repo, wsId, id);
        if (!candidate) return null;
        return {
          visible: canSee(null, candidate.project_id, projectNameOf(candidate.project_id, projects)),
          state: {
            id: candidate.id,
            status: candidate.status,
            dedupe_key: candidate.dedupe_key,
            decided_at: candidate.decided_at,
          },
        };
      }
      case 'skill_refresh': {
        const skill = repo.getSkill(wsId, id);
        if (!skill) return null;
        const freshness = computeSkillFreshness(
          parseFreshnessJson(skill.freshness_json),
          skill.created_at,
          ctx.nowIso,
          ctx.settings,
        );
        return {
          visible: canSee(skill.scope, skill.project_id, projectNameOf(skill.project_id, projects)),
          state: {
            id: skill.id,
            status: skill.status,
            scope: skill.scope,
            version: skill.version,
            needs_refresh: freshness.needs_refresh,
            updated_at: skill.updated_at,
          },
        };
      }
    }
  }

  status(view: WorkView = this.defaultView, itemInput?: WorkStatusInput): Record<string, unknown> {
    this.assertNotMetrics('read work status');
    const ctx = this.workContext();
    const policy = ctx.settings.automation;
    if (itemInput?.queue && itemInput.id) {
      if (!isWorkQueue(itemInput.queue)) {
        throw new MemoriumError('invalid_argument', 'Unknown work queue.', `Use one of: ${AUTOMATION_CATEGORIES.join(', ')}.`);
      }
      const queue = itemInput.queue;
      const id = itemInput.id;
      const categoryPolicy = policy.categories[queue];
      if (
        !this.queueRoleVisible(queue) ||
        categoryPolicy.mode === 'off' ||
        (categoryPolicy.mode === 'human' && view === 'agent')
      ) {
        throw new MemoriumError(
          'not_found',
          'Work item was not found.',
          'List open items with work_inbox; it may be hidden by role/scope/project or queue mode.',
          { queue, id },
        );
      }
      const { items } = this.visibleItems(ctx, { view, queues: [queue] });
      const item = items.find((entry) => entry.id === id);
      const leaseIndex = buildLeaseIndex(loadLeasesForWorkspace(this.repo, ctx.workspace.id));
      const leases = loadLeasesForItem(this.repo, ctx.workspace.id, queue, id);
      const decisions = loadDecisionsForItem(this.repo, ctx.workspace.id, queue, id, itemInput.limit ?? 20);
      const actorByKey = new Map<string, string>();
      const actorRows = new Map<string, ActorRow>();
      for (const decision of decisions) {
        if (decision.actor_id && !actorRows.has(decision.actor_id)) {
          const row = this.repo.getActorById(decision.actor_id);
          if (row) actorRows.set(decision.actor_id, row);
        }
      }
      const enrichDecision = (decision: AutomationDecisionRow): Record<string, unknown> => ({
        ...decisionView(decision),
        actor: actorDisplay(this.repo, ctx.workspace.id, actorByKey, decision.actor_id),
      });
      if (item) {
        return {
          workspace_id: ctx.workspace.id,
          generated_at: ctx.nowIso,
          queue,
          id,
          open: true,
          item: this.itemView(ctx, item, leaseIndex, view),
          policy: {
            mode: categoryPolicy.mode,
            min_confidence: categoryPolicy.min_confidence,
            enabled: policy.enabled,
            allowed_scopes: [...policy.allowed_scopes],
          },
          leases: leases.map((lease) => leaseView(lease, ctx.nowIso, this.actorId)),
          decisions: decisions.map(enrichDecision),
        };
      }
      const closed = this.describeClosedItem(ctx, queue, id);
      if (!closed || !closed.visible) {
        throw new MemoriumError(
          'not_found',
          'Work item was not found.',
          'List open items with work_inbox; it may never have existed or be hidden by role/scope/project.',
          { queue, id },
        );
      }
      return {
        workspace_id: ctx.workspace.id,
        generated_at: ctx.nowIso,
        queue,
        id,
        open: false,
        state: closed.state,
        policy: {
          mode: policy.categories[queue].mode,
          min_confidence: policy.categories[queue].min_confidence,
          enabled: policy.enabled,
          allowed_scopes: [...policy.allowed_scopes],
        },
        leases: leases.map((lease) => leaseView(lease, ctx.nowIso, this.actorId)),
        decisions: decisions.map(enrichDecision),
      };
    }
    const { items, restricted } = this.visibleItems(ctx, { view });
    const leaseIndex = buildLeaseIndex(loadLeasesForWorkspace(this.repo, ctx.workspace.id));
    const queues: Record<string, { mode: AutomationMode; pending: number; claimable: number; claimed: number }> = {};
    for (const category of AUTOMATION_CATEGORIES) {
      if (!this.queueRoleVisible(category)) continue;
      const mode = policy.categories[category].mode;
      if (mode === 'off') continue;
      if (mode === 'human' && view === 'agent') continue;
      queues[category] = { mode, pending: 0, claimable: 0, claimed: 0 };
    }
    let activeLeases = 0;
    for (const item of items) {
      const viewEntry = this.itemView(ctx, item, leaseIndex, view);
      const bucket = queues[item.queue];
      if (!bucket) continue;
      bucket.pending += 1;
      if (viewEntry.claimable) bucket.claimable += 1;
      if (viewEntry.lease?.active) {
        bucket.claimed += 1;
        activeLeases += 1;
      }
    }
    const fullView = this.canGovernance && !this.allowedProjects && !this.allowedScopes;
    const runs = listRuns(this.repo, ctx.workspace.id, 10);
    const recent = fullView ? listRecentDecisions(this.repo, ctx.workspace.id, 20) : [];
    const actorByKey = new Map<string, string>();
    return {
      workspace_id: ctx.workspace.id,
      generated_at: ctx.nowIso,
      automation: {
        enabled: policy.enabled,
        preset: policy.preset,
        version: policy.version,
        allowed_scopes: [...policy.allowed_scopes],
        lease_seconds: policy.lease_seconds,
        max_claims: policy.max_claims,
        max_items_per_run: policy.max_items_per_run,
        actor_key: policy.actor_key,
        categories: cloneAutomationSettings(policy).categories,
      },
      total_pending: items.length,
      queues,
      restricted_queues: restricted,
      active_leases: activeLeases,
      last_runs: runs.map((run) => runView(run, fullView)),
      recent_decisions: recent.map((decision) => ({
        ...decisionView(decision),
        actor: actorDisplay(this.repo, ctx.workspace.id, actorByKey, decision.actor_id),
      })),
    };
  }

  runAutomation(
    input: {
      queues?: readonly AutomationCategory[] | undefined;
      dryRun?: boolean | undefined;
      maxItems?: number | undefined;
      trigger?: AutomationRunTrigger | undefined;
    } = {},
  ): AutomationRunResult {
    this.assertNotMetrics('run work automation');
    if (!this.canManageAutomation) {
      throw new MemoriumError(
        'forbidden',
        `Role "${this.role}" cannot trigger automation runs.`,
        'Use an owner/approver token, local CLI or a human owner/approver session.',
        { role: this.role },
      );
    }
    const queues = this.validateQueues(input.queues);
    return runDeterministicAutomation({
      repository: this.repo,
      workspaceId: this.workspace.id,
      trigger: input.trigger ?? 'manual',
      dryRun: input.dryRun ?? false,
      ...(queues ? { queues } : {}),
      ...(input.maxItems !== undefined ? { maxItems: input.maxItems } : {}),
      triggeredByActorId: this.actorId,
      sharedTransport: this.sharedTransport,
      strictPrivacy: this.strictPrivacy,
      ...(this.allowedScopes ? { allowedScopes: this.allowedScopes } : {}),
      ...(this.allowedProjects ? { allowedProjects: this.allowedProjects } : {}),
      ...(this.dataDir !== undefined ? { dataDir: this.dataDir } : {}),
      env: this.env,
      ...(this.cwd !== undefined ? { cwd: this.cwd } : {}),
      now: this.nowFn,
    });
  }
}

// ── Automated decisions: audit, ledger, results ────────────────────────────

interface AppendDecisionInput {
  ctx: WorkContext;
  queue: AutomationCategory;
  item: WorkInternal;
  itemSignature: string;
  action: WorkAction;
  mode: 'deterministic' | 'agent' | 'human';
  actorId: string;
  runId: string | null;
  leaseId: string | null;
  policyVersion: number;
  ruleId: string;
  confidence: number | null;
  reason: string;
  evidence: string | null;
  result: Record<string, unknown>;
  dedupeKey: string;
  nowIso: string;
}

function appendAutomationDecision(input: AppendDecisionInput): AutomationDecisionRow {
  const reasonClean = sanitizeText(input.reason, 1_000) ?? 'resolved';
  const evidenceClean = sanitizeText(input.evidence, 2_000);
  const evidenceHash = evidenceClean ? sha256Hex(evidenceClean) : null;
  const evidenceJson = JSON.stringify(evidenceClean ? { text: evidenceClean } : {});
  const resultJson = JSON.stringify(input.result);
  const id = newId('automation_decision');
  const row: AutomationDecisionRow = {
    id,
    workspace_id: input.ctx.workspace.id,
    queue: input.queue,
    item_id: input.item.id,
    entity_type: input.item.entity_type,
    entity_id: input.item.entity_id,
    project_name: input.item.project_name,
    scope: input.item.effective_scope,
    item_signature: input.itemSignature,
    action: input.action,
    mode: input.mode,
    actor_id: input.actorId,
    run_id: input.runId,
    lease_id: input.leaseId,
    policy_category: input.queue,
    policy_version: input.policyVersion,
    rule_id: input.ruleId,
    confidence: input.confidence,
    reason: reasonClean,
    evidence_hash: evidenceHash,
    evidence_json: evidenceJson,
    result_json: resultJson,
    dedupe_key: input.dedupeKey,
    created_at: input.nowIso,
  };
  insertAutomationDecisionRow(input.ctx.repo, row);
  appendAuditEntry(
    input.ctx.repo,
    {
      workspaceId: input.ctx.workspace.id,
      actorId: input.actorId,
      action: 'automation.decision',
      entityType: input.queue,
      entityId: input.item.id,
      payload: {
        queue: input.queue,
        item_id: input.item.id,
        entity_type: input.item.entity_type,
        entity_id: input.item.entity_id,
        project: input.item.project_name,
        scope: input.item.effective_scope,
        action: input.action,
        mode: input.mode,
        decision_id: id,
        policy: {
          category: input.queue,
          version: input.policyVersion,
          rule_id: input.ruleId,
        },
        confidence: input.confidence,
        reason: reasonClean,
        evidence_hash: evidenceHash,
        ...(evidenceClean ? { evidence: evidenceClean } : {}),
        result: input.result,
        run_id: input.runId,
        lease_id: input.leaseId,
        actor_id: input.actorId,
      },
      ts: input.nowIso,
    },
    input.nowIso,
  );
  input.ctx.repo.insertLedgerEvent({
    id: newId('ledger'),
    ts: input.nowIso,
    workspace_id: input.ctx.workspace.id,
    project_id: input.item.project_id,
    session_id: null,
    actor_id: input.actorId,
    host: null,
    event_type: 'automation_decision',
    entity_type: input.queue,
    entity_id: input.item.id,
    query_hash: null,
    trigger: input.mode,
    latency_ms: null,
    tokens_estimate: null,
    metadata_json: JSON.stringify({
      action: input.action,
      rule_id: input.ruleId,
      confidence: input.confidence,
      policy_version: input.policyVersion,
      decision_id: id,
      run_id: input.runId,
    }),
  });
  return row;
}

function insertAutomationDecisionRow(repo: MemoryRepository, row: AutomationDecisionRow): void {
  repo.database().run(
    `INSERT INTO automation_decisions(id, workspace_id, queue, item_id, entity_type, entity_id, project_name, scope, item_signature, action, mode, actor_id, run_id, lease_id, policy_category, policy_version, rule_id, confidence, reason, evidence_hash, evidence_json, result_json, dedupe_key, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    row.id,
    row.workspace_id,
    row.queue,
    row.item_id,
    row.entity_type,
    row.entity_id,
    row.project_name,
    row.scope,
    row.item_signature,
    row.action,
    row.mode,
    row.actor_id,
    row.run_id,
    row.lease_id,
    row.policy_category,
    row.policy_version,
    row.rule_id,
    row.confidence,
    row.reason,
    row.evidence_hash,
    row.evidence_json,
    row.result_json,
    row.dedupe_key,
    row.created_at,
  );
}

// ── Deterministic automation engine ────────────────────────────────────────

export interface AutomationRunResult {
  run_id: string | null;
  workspace_id: string;
  trigger: AutomationRunTrigger;
  enabled: boolean;
  dry_run: boolean;
  policy: {
    preset: string;
    version: number;
    allowed_scopes: Scope[];
  };
  started_at: string;
  finished_at: string;
  counts: {
    checked: number;
    resolved: number;
    planned: number;
    skipped: number;
    failed: number;
  };
  queues: Record<AutomationCategory, {
    mode: AutomationMode;
    checked: number;
    resolved: number;
    planned: number;
    skipped: number;
    failed: number;
    reasons: Record<string, number>;
  }>;
  decisions: Array<{
    queue: AutomationCategory;
    item_id: string;
    action: WorkAction;
    rule_id: string;
    confidence: number;
    reason: string;
    decision_id: string | null;
  }>;
  remaining: Partial<Record<AutomationCategory, number>>;
}

export interface RunDeterministicAutomationOptions {
  repository: MemoryRepository;
  workspaceId?: string;
  workspaceSlug?: string;
  trigger: AutomationRunTrigger;
  dryRun?: boolean;
  queues?: readonly AutomationCategory[];
  maxItems?: number;
  triggeredByActorId?: string | null;
  sharedTransport?: boolean;
  strictPrivacy?: boolean;
  allowedScopes?: readonly Scope[] | null;
  allowedProjects?: readonly string[] | null;
  dataDir?: string;
  env?: Record<string, string | undefined>;
  cwd?: string;
  now?: () => Date;
}

interface AutoRuleExecution {
  action: WorkAction;
  ruleId: string;
  confidence: number;
  reason: string;
  evidence: string;
  execute: () => Record<string, unknown>;
}

interface SystemEngineEnv {
  runId: string | null;
  triggeredByActorId: string | null;
  sharedTransport: boolean;
  strictPrivacy: boolean;
  dataDir?: string | undefined;
  env: Record<string, string | undefined>;
  cwd?: string | undefined;
  now: () => Date;
}

function buildSystemGovernance(
  ctx: WorkContext,
  actorId: string,
  engine: SystemEngineEnv,
): GovernanceService {
  return new GovernanceService({
    repository: ctx.repo,
    workspaceId: ctx.workspace.id,
    actorId,
    localAdmin: false,
    sharedTransport: engine.sharedTransport,
    ...(engine.dataDir !== undefined ? { dataDir: engine.dataDir } : {}),
    env: engine.env,
    now: engine.now,
    systemAutomation: {
      runId: engine.runId,
      triggeredByActorId: engine.triggeredByActorId,
    },
  });
}

function buildSystemMemory(
  ctx: WorkContext,
  actorId: string,
  engine: SystemEngineEnv,
): MemoryService {
  return new MemoryService({
    repository: ctx.repo,
    workspaceId: ctx.workspace.id,
    actorId,
    ...(engine.cwd !== undefined ? { cwd: engine.cwd } : {}),
    ...(engine.dataDir !== undefined ? { dataDir: engine.dataDir } : {}),
    env: engine.env,
    now: engine.now,
    sharedTransport: engine.sharedTransport,
    strictPrivacy: engine.strictPrivacy,
    approverMode: true,
  });
}

function summarizeApprovalResult(res: { approval: { id: string; entity_type: string; entity_id: string; status: string }; result: Record<string, unknown> }): Record<string, unknown> {
  return {
    approval_id: res.approval.id,
    entity_type: res.approval.entity_type,
    entity_id: res.approval.entity_id,
    status: res.approval.status,
    decision: res.approval.status === 'approved' ? 'approve' : 'reject',
  };
}

function summarizePrivacyResult(res: { review: { id: string; entity_type: string; entity_id: string; status: string }; decision: string; entity_updated: boolean }): Record<string, unknown> {
  return {
    review_id: res.review.id,
    entity_type: res.review.entity_type,
    entity_id: res.review.entity_id,
    decision: res.decision,
    status: res.review.status,
    entity_updated: res.entity_updated,
  };
}

function summarizeSyncResult(res: Record<string, unknown>, conflict: SyncConflictInternal, resolution: string): Record<string, unknown> {
  return {
    conflict_id: conflict.id,
    entity: conflict.entity,
    entity_id: conflict.entity_id,
    resolution,
    status: String(res.status ?? (resolution === 'keep_local' ? 'resolved_keep_local' : resolution === 'take_remote' ? 'resolved_take_remote' : 'dismissed')),
  };
}

function evaluatePrivacyScanForReview(
  ctx: WorkContext,
  review: PrivacyReviewRow,
): { scope: Scope | null; scan: PrivacyScan } | null {
  if (review.entity_type === 'observation') {
    const row = ctx.repo.getObservation(ctx.workspace.id, review.entity_id);
    if (!row || row.deleted_at !== null) return null;
    return { scope: row.scope, scan: scanObservationPrivacy(row) };
  }
  if (review.entity_type === 'skill') {
    const row = ctx.repo.getSkill(ctx.workspace.id, review.entity_id);
    if (!row || row.deleted_at !== null) return null;
    return { scope: row.scope, scan: scanSkillPrivacyFull(row) };
  }
  return null;
}

function evaluateAutoRule(
  ctx: WorkContext,
  item: WorkInternal,
  actorId: string,
  engine: SystemEngineEnv,
): AutoRuleExecution | null {
  const repo = ctx.repo;
  const wsId = ctx.workspace.id;
  switch (item.queue) {
    case 'privacy_reviews': {
      const review = repo.getPrivacyReview(wsId, item.id);
      if (!review || review.status !== 'pending') return null;
      const evaluated = evaluatePrivacyScanForReview(ctx, review);
      if (!evaluated) return null;
      if (!scopeAllowedByPolicy(ctx, evaluated.scope)) return null;
      const flags = evaluated.scan.flags;
      if (!evaluated.scan.blocked && !flags.has_pii) return null;
      const ruleId = 'privacy.redact_flagged';
      const reason = 'Secret/private blocks or PII flags require redaction; automatic keep is never allowed.';
      const evidence = `flags: has_secrets=${flags.has_secrets} has_pii=${flags.has_pii} secret_kinds=${flags.secret_kinds.join(',') || 'none'} pii_kinds=${flags.pii_kinds.join(',') || 'none'}`;
      return {
        action: 'redact',
        ruleId,
        confidence: 0.92,
        reason,
        evidence,
        execute: () => {
          const gov = buildSystemGovernance(ctx, actorId, engine);
          const res = gov.decidePrivacy({
            reviewId: review.id,
            decision: 'redact',
            reason: `automation:${ruleId}`,
          });
          return summarizePrivacyResult(res);
        },
      };
    }
    case 'sync_conflicts': {
      const conflict = getSyncConflict(repo, wsId, item.id);
      if (!conflict || conflict.status !== 'open') return null;
      const rule = evaluateSyncConflictRule(ctx, conflict);
      if (!rule) return null;
      const ruleId = rule.ruleId;
      return {
        action: rule.action,
        ruleId,
        confidence: rule.confidence,
        reason: rule.reason,
        evidence: rule.evidence,
        execute: () => {
          const res = resolveSyncConflict({
            repo,
            workspaceId: wsId,
            conflictId: conflict.id,
            resolution: rule.action,
            actorId,
            now: ctx.nowIso,
            canApprove: false,
          });
          return summarizeSyncResult(res, conflict, rule.action);
        },
      };
    }
    case 'approvals': {
      const request = repo.getApprovalRequest(wsId, item.id);
      if (!request || request.status !== 'pending' || request.entity_type === 'skill') return null;
      const approvalSource = parseJsonRecord(request.payload_json).source;
      if (approvalSource === 'sync_non_approver' || approvalSource === 'obsidian_writeback') return null;
      if (request.entity_type === 'observation') {
        const observation = repo.getObservation(wsId, request.entity_id);
        if (!observation || observation.deleted_at !== null || observation.status !== 'draft') return null;
        if (!scopeAllowedByPolicy(ctx, observation.scope)) return null;
        const scan = scanObservationPrivacy(observation);
        if (scan.blocked || scan.flags.has_pii) return null;
        if (scanPromptInjection(`${observation.title}\n${observation.content}`).suspicious) return null;
        const ruleId = 'approvals.observation_clean_draft';
        const evidence = `scope=${observation.scope} type=${observation.type} revision=${observation.revision}`;
        return {
          action: 'approve',
          ruleId,
          confidence: 0.92,
          reason: 'Clean project-scoped draft observation; privacy and prompt-injection checks passed.',
          evidence,
          execute: () => {
            const gov = buildSystemGovernance(ctx, actorId, engine);
            const res = gov.decideApproval({
              id: request.id,
              decision: 'approve',
              reason: `automation:${ruleId}`,
              });
            return summarizeApprovalResult(res);
          },
        };
      }
      if (request.entity_type === 'project_context') {
        const context = repo.getProjectContext(wsId, request.entity_id);
        if (!context || context.deleted_at !== null || context.status !== 'draft') return null;
        if (!scopeAllowedByPolicy(ctx, context.scope)) return null;
        const scan = scanProjectContextPrivacy(context);
        if (!scan.clean) return null;
        if (projectionContextInjectionSuspicious(context)) return null;
        const ruleId = 'approvals.project_context_clean_draft';
        return {
          action: 'approve',
          ruleId,
          confidence: 0.9,
          reason: 'Clean project context draft in an allowed scope; privacy and prompt-injection checks passed.',
          evidence: `scope=${context.scope} version=${context.version}`,
          execute: () => {
            const gov = buildSystemGovernance(ctx, actorId, engine);
            const res = gov.decideApproval({
              id: request.id,
              decision: 'approve',
              reason: `automation:${ruleId}`,
            });
            return summarizeApprovalResult(res);
          },
        };
      }
      if (request.entity_type === 'decision_rule') {
        const rule = repo.getDecisionRule(wsId, request.entity_id);
        if (!rule || rule.deleted_at !== null || rule.status !== 'draft') return null;
        const scope = decisionRuleScope(rule);
        if (!scopeAllowedByPolicy(ctx, scope)) return null;
        if (rule.skill_id) {
          const skill = repo.getSkill(wsId, rule.skill_id);
          if (!skill || skill.deleted_at !== null || skill.status !== 'approved') return null;
        }
        const scan = scanDecisionRulePrivacy(rule);
        if (!scan.clean) return null;
        if (scanPromptInjection(`${rule.if_text}\n${rule.then_text}`).suspicious) return null;
        const ruleId = 'approvals.decision_rule_clean_draft';
        return {
          action: 'approve',
          ruleId,
          confidence: 0.88,
          reason: 'Clean decision rule draft in an allowed scope with linked skill gate satisfied.',
          evidence: `scope=${scope} action=${rule.action} linked_skill=${rule.skill_id ?? 'none'}`,
          execute: () => {
            const gov = buildSystemGovernance(ctx, actorId, engine);
            const res = gov.decideApproval({
              id: request.id,
              decision: 'approve',
              reason: `automation:${ruleId}`,
            });
            return summarizeApprovalResult(res);
          },
        };
      }
      return null;
    }
    case 'skill_promotions': {
      const request = repo.getApprovalRequest(wsId, item.id);
      if (!request || request.status !== 'pending' || request.entity_type !== 'skill') return null;
      if (request.action.includes('sync_conflict')) return null;
      const skill = repo.getSkill(wsId, request.entity_id);
      if (!skill || skill.deleted_at !== null) return null;
      const targetScope = targetScopeFromApproval(request) ?? skill.scope;
      const eligibleStatus =
        skill.status === 'draft' || (skill.status === 'approved' && targetScope !== skill.scope);
      if (!eligibleStatus) return null;
      if (!scopeAllowedByPolicy(ctx, targetScope)) return null;
      if (targetScope === 'global' && !ctx.settings.global_sharing_enabled) return null;
      const gates = skillPromotionGatesFor(repo, ctx.settings, ctx.nowIso, skill, targetScope);
      if (!gates.allOk) return null;
      if (gates.evidence.required && !gates.evidence.ok) return null;
      const ruleId = 'skill_promotions.gates_passed';
      const evidence = `scope=${targetScope} test=${gates.test.passed} privacy=${gates.privacy.clean} open_conflicts=${gates.open_conflicts} evidence_required=${gates.evidence.required} positive_actors=${gates.evidence.positive_actors}`;
      return {
        action: 'approve',
        ruleId,
        confidence: 0.93,
        reason: 'Skill promotion gates (test, privacy, conflicts and evidence) passed in an allowed scope.',
        evidence,
        execute: () => {
          const gov = buildSystemGovernance(ctx, actorId, engine);
          const res = gov.decideApproval({
            id: request.id,
            decision: 'approve',
            reason: `automation:${ruleId}`,
          });
          return summarizeApprovalResult(res);
        },
      };
    }
    case 'drafts': {
      const observation = repo.getObservation(wsId, item.id);
      if (!observation || observation.deleted_at !== null || observation.status !== 'draft') return null;
      if (repo.findPendingApproval(wsId, 'observation', observation.id) !== null) return null;
      if (observationHasDeniedApproval(repo, wsId, observation.id)) return null;
      if (!scopeAllowedByPolicy(ctx, observation.scope)) return null;
      const scan = scanObservationPrivacy(observation);
      if (scan.blocked || scan.flags.has_pii) return null;
      if (scanPromptInjection(`${observation.title}\n${observation.content}`).suspicious) return null;
      const ruleId = 'drafts.clean_draft_approval';
      return {
        action: 'approve',
        ruleId,
        confidence: 0.88,
        reason: 'Clean draft observation without an approval request; creating and approving its approval request under policy.',
        evidence: `scope=${observation.scope} type=${observation.type} revision=${observation.revision}`,
        execute: () => {
          const approval = ensurePendingApproval(repo, {
            workspaceId: wsId,
            entityType: 'observation',
            entityId: observation.id,
            requestedBy: actorId,
            action: 'approve_observation',
            payload: { scope: observation.scope },
            now: ctx.nowIso,
          });
          const gov = buildSystemGovernance(ctx, actorId, engine);
          const res = gov.decideApproval({
            id: approval.id,
            decision: 'approve',
            reason: `automation:${ruleId}`,
          });
          return summarizeApprovalResult(res);
        },
      };
    }
    case 'review_due': {
      const observation = repo.getObservation(wsId, item.id);
      if (!observation || observation.deleted_at !== null || observation.status !== 'approved') return null;
      if (!observation.review_after || validIsoMs(observation.review_after) > validIsoMs(ctx.nowIso)) return null;
      if (!scopeAllowedByPolicy(ctx, observation.scope)) return null;
      const scan = scanObservationPrivacy(observation);
      if (scan.blocked || scan.flags.has_pii) return null;
      if (scanPromptInjection(`${observation.title}\n${observation.content}`).suspicious) return null;
      const ruleId = 'review_due.confirm_clean_freshness';
      const observationId = observation.id;
      return {
        action: 'confirm',
        ruleId,
        confidence: 0.86,
        reason: 'Due review on a clean, non-suspicious observation; confirm resets the freshness window without deleting content.',
        evidence: `scope=${observation.scope} review_after=${observation.review_after ?? 'none'} revision=${observation.revision}`,
        execute: () => {
          const svc = buildSystemMemory(ctx, actorId, engine);
          const res = svc.review({ confirm: observationId });
          if (!('observation' in res)) {
            throw new MemoriumError('unavailable', 'Unexpected review result.', 'Retry.');
          }
          return {
            action: 'confirm',
            observation_id: res.observation.id,
            status: res.observation.status,
            review_after: res.observation.review_after,
          };
        },
      };
    }
    case 'relations': {
      const relation = repo.getRelation(wsId, item.id);
      if (!relation || relation.status !== 'pending') return null;
      const source = repo.getObservation(wsId, relation.source_observation_id);
      const target = repo.getObservation(wsId, relation.target_observation_id);
      if (!source || !target || source.deleted_at !== null || target.deleted_at !== null) return null;
      if (source.id === target.id) return null;
      if (source.status !== 'approved' || target.status !== 'approved') return null;
      if (source.project_id !== target.project_id || source.type !== target.type) return null;
      if (source.scope !== target.scope) return null;
      if (source.norm_hash !== target.norm_hash) return null;
      if (!scopeAllowedByPolicy(ctx, source.scope)) return null;
      const relationId = relation.id;
      const ruleId = 'relations.identical_content_not_conflict';
      return {
        action: 'judge',
        ruleId,
        confidence: 0.95,
        reason: 'Both observations have identical normalized content; judging not_conflict suppresses duplicate candidate churn.',
        evidence: `norm_hash=${source.norm_hash} project_id=${source.project_id}`,
        execute: () => {
          const svc = buildSystemMemory(ctx, actorId, engine);
          const res = svc.judge({
            relationId,
            relation: 'not_conflict',
            confidence: 0.95,
            reason: `automation:${ruleId}`,
            evidence: `norm_hash=${source.norm_hash}`,
          });
          return {
            relation_id: res.relation.id,
            relation: res.relation.relation,
            status: res.relation.status,
            confidence: res.relation.confidence,
            must_confirm: res.must_confirm,
          };
        },
      };
    }
    case 'skill_candidates':
    case 'skill_refresh':
      return null;
  }
}

function emptyQueueSummary(mode: AutomationMode): {
  mode: AutomationMode;
  checked: number;
  resolved: number;
  planned: number;
  skipped: number;
  failed: number;
  reasons: Record<string, number>;
} {
  return { mode, checked: 0, resolved: 0, planned: 0, skipped: 0, failed: 0, reasons: {} };
}

function hasBlockingLease(
  repo: MemoryRepository,
  workspaceId: string,
  queue: AutomationCategory,
  itemId: string,
  nowIso: string,
  maxClaims: number,
): 'active' | 'needs_human' | 'max_claims' | null {
  const leases = loadLeasesForItem(repo, workspaceId, queue, itemId);
  const active = leases.find(
    (lease) => lease.status === 'active' && validIsoMs(lease.expires_at) > validIsoMs(nowIso),
  );
  if (active) return 'active';
  const latest = leases[0];
  if (latest && latest.status === 'released' && latest.outcome === 'needs_human') return 'needs_human';
  if (leases.length >= maxClaims) return 'max_claims';
  return null;
}

export function runDeterministicAutomation(
  options: RunDeterministicAutomationOptions,
): AutomationRunResult {
  const repo = options.repository;
  const nowFn = options.now ?? (() => new Date());
  const nowIso = nowFn().toISOString();
  let workspace: WorkspaceRow | null = null;
  if (options.workspaceId) workspace = repo.getWorkspaceById(options.workspaceId);
  else if (options.workspaceSlug) workspace = repo.getWorkspaceBySlug(options.workspaceSlug);
  else workspace = repo.getOrCreateDefaultWorkspace(nowIso);
  if (!workspace) {
    throw new MemoriumError('not_found', 'Workspace not found.', 'Check the workspace slug or initialize the database first.');
  }
  const settings = resolveSettings(workspace.settings_json, workspace.kind);
  const policy = settings.automation;
  const sharedTransport = options.sharedTransport ?? true;
  const strictPrivacy = options.strictPrivacy ?? sharedTransport;
  const env = options.env ?? process.env;
  const queuesSummary = {} as AutomationRunResult['queues'];
  for (const category of AUTOMATION_CATEGORIES) {
    queuesSummary[category] = emptyQueueSummary(policy.categories[category].mode);
  }
  const counts: AutomationRunResult['counts'] = {
    checked: 0,
    resolved: 0,
    planned: 0,
    skipped: 0,
    failed: 0,
  };
  const decisionsOut: AutomationRunResult['decisions'] = [];
  if (!policy.enabled) {
    return {
      run_id: null,
      workspace_id: workspace.id,
      trigger: options.trigger,
      enabled: false,
      dry_run: options.dryRun === true,
      policy: {
        preset: policy.preset,
        version: policy.version,
        allowed_scopes: [...policy.allowed_scopes],
      },
      started_at: nowIso,
      finished_at: nowIso,
      counts,
      queues: queuesSummary,
      decisions: decisionsOut,
      remaining: {},
    };
  }
  const dryRun = options.dryRun === true;
  const actorKey = policy.actor_key;
  const automationActor = dryRun
    ? null
    : ensureAutomationActor(repo, workspace.id, actorKey, nowIso);
  const allowedScopes =
    options.allowedScopes && options.allowedScopes.length > 0
      ? [...new Set(options.allowedScopes)]
      : null;
  const allowedProjects =
    options.allowedProjects && options.allowedProjects.length > 0
      ? [
          ...new Set(
            options.allowedProjects
              .map((entry) => normalizeProjectName(entry))
              .filter((entry) => entry.length > 0),
          ),
        ]
      : null;
  const ctx: WorkContext = {
    repo,
    workspace,
    settings,
    nowIso,
    nowFn,
    sharedTransport,
    strictPrivacy,
    allowedScopes,
    allowedProjects,
    dataDir: options.dataDir,
    env,
    cwd: options.cwd,
  };
  const runId = dryRun ? null : newId('automation_run');
  const triggeredByActorId =
    options.triggeredByActorId && repo.getActorById(options.triggeredByActorId)?.workspace_id === workspace.id
      ? options.triggeredByActorId
      : null;
  if (!dryRun && runId) {
    repo.database().run(
      `INSERT INTO automation_runs(id, workspace_id, trigger, triggered_by_actor_id, actor_id, status, dry_run, policy_version, started_at, finished_at, summary_json, error)
       VALUES (?, ?, ?, ?, ?, 'running', 0, ?, ?, NULL, '{}', NULL)`,
      runId,
      workspace.id,
      options.trigger,
      triggeredByActorId,
      automationActor?.id ?? null,
      policy.version,
      nowIso,
    );
  }
  const engine: SystemEngineEnv = {
    runId,
    triggeredByActorId,
    sharedTransport,
    strictPrivacy,
    dataDir: options.dataDir,
    env,
    cwd: options.cwd,
    now: nowFn,
  };
  const maxItems = Math.min(
    Math.max(1, Math.floor(options.maxItems ?? policy.max_items_per_run)),
    500,
  );
  const queueFilter = options.queues ? new Set(options.queues) : null;
  const order: AutomationCategory[] = [];
  for (const queue of DETERMINISTIC_QUEUE_ORDER) {
    if (policy.categories[queue].mode !== 'auto') continue;
    if (queueFilter && !queueFilter.has(queue)) continue;
    order.push(queue);
  }
  const processed = (): number => counts.resolved + counts.failed + counts.planned;
  try {
    for (const queue of order) {
      if (processed() >= maxItems) break;
      const minConfidence = policy.categories[queue].min_confidence;
      const summary = queuesSummary[queue];
      const candidates = collectWorkItems(ctx, { queues: [queue] });
      for (const candidate of candidates) {
        if (processed() >= maxItems) break;
        summary.checked += 1;
        counts.checked += 1;
        const blocked = hasBlockingLease(repo, workspace.id, queue, candidate.id, nowIso, policy.max_claims);
        if (blocked) {
          summary.skipped += 1;
          counts.skipped += 1;
          incrementReason(summary.reasons, blocked === 'active' ? 'leased' : blocked);
          continue;
        }
        if (dryRun) {
          const rule = evaluateAutoRule(ctx, candidate, '', engine);
          if (!rule) {
            summary.skipped += 1;
            counts.skipped += 1;
            incrementReason(summary.reasons, 'not_applicable');
            continue;
          }
          if (rule.confidence < minConfidence) {
            summary.skipped += 1;
            counts.skipped += 1;
            incrementReason(summary.reasons, 'below_threshold');
            continue;
          }
          const signature = computeItemSignature(ctx, queue, candidate.id);
          const dedupeKey = `auto:${queue}:${candidate.id}:${signature}:${rule.action}`;
          if (findDecisionByDedupe(repo, workspace.id, dedupeKey)) {
            summary.skipped += 1;
            counts.skipped += 1;
            incrementReason(summary.reasons, 'already_decided');
            continue;
          }
          summary.planned += 1;
          counts.planned += 1;
          decisionsOut.push({
            queue,
            item_id: candidate.id,
            action: rule.action,
            rule_id: rule.ruleId,
            confidence: rule.confidence,
            reason: rule.reason,
            decision_id: null,
          });
          continue;
        }
        let txOutcome:
          | { kind: 'resolved'; decisionId: string; action: WorkAction; ruleId: string; confidence: number; reason: string }
          | { kind: 'skip'; reason: string }
          | { kind: 'already' }
          | { kind: 'error'; code: string };
        try {
          txOutcome = repo.transaction(() => {
            const blockedNow = hasBlockingLease(repo, workspace.id, queue, candidate.id, nowIso, policy.max_claims);
            if (blockedNow) return { kind: 'skip', reason: blockedNow === 'active' ? 'leased' : blockedNow };
            const rule = evaluateAutoRule(ctx, candidate, automationActor?.id ?? '', engine);
            if (!rule) return { kind: 'skip', reason: 'not_applicable' };
            if (rule.confidence < minConfidence) return { kind: 'skip', reason: 'below_threshold' };
            const signature = computeItemSignature(ctx, queue, candidate.id);
            const dedupeKey = `auto:${queue}:${candidate.id}:${signature}:${rule.action}`;
            if (findDecisionByDedupe(repo, workspace.id, dedupeKey)) return { kind: 'already' };
            const summaryResult = rule.execute();
            const decision = appendAutomationDecision({
              ctx,
              queue,
              item: candidate,
              itemSignature: signature,
              action: rule.action,
              mode: 'deterministic',
              actorId: automationActor?.id ?? '',
              runId,
              leaseId: null,
              policyVersion: policy.version,
              ruleId: rule.ruleId,
              confidence: rule.confidence,
              reason: rule.reason,
              evidence: rule.evidence,
              result: summaryResult,
              dedupeKey,
              nowIso,
            });
            return {
              kind: 'resolved',
              decisionId: decision.id,
              action: rule.action,
              ruleId: rule.ruleId,
              confidence: rule.confidence,
              reason: rule.reason,
            };
          });
        } catch (error) {
          const code = error instanceof MemoriumError ? error.code : 'database_error';
          txOutcome = { kind: 'error', code };
        }
        if (txOutcome.kind === 'resolved') {
          summary.resolved += 1;
          counts.resolved += 1;
          decisionsOut.push({
            queue,
            item_id: candidate.id,
            action: txOutcome.action,
            rule_id: txOutcome.ruleId,
            confidence: txOutcome.confidence,
            reason: txOutcome.reason,
            decision_id: txOutcome.decisionId,
          });
        } else if (txOutcome.kind === 'skip' || txOutcome.kind === 'already') {
          summary.skipped += 1;
          counts.skipped += 1;
          incrementReason(summary.reasons, txOutcome.kind === 'already' ? 'already_decided' : txOutcome.reason);
        } else {
          if (isQuietErrorCode(txOutcome.code)) {
            summary.skipped += 1;
            counts.skipped += 1;
            incrementReason(summary.reasons, txOutcome.code);
          } else {
            summary.failed += 1;
            counts.failed += 1;
            incrementReason(summary.reasons, txOutcome.code);
          }
        }
      }
    }
  } catch (error) {
    const code = error instanceof MemoriumError ? error.code : 'database_error';
    const message = sanitizeText(error instanceof Error ? error.message : String(error), 500) ?? 'Automation run failed.';
    if (!dryRun && runId) {
      repo.database().run(
        "UPDATE automation_runs SET status = 'failed', finished_at = ?, error = ? WHERE id = ?",
        nowFn().toISOString(),
        `${code}: ${message}`,
        runId,
      );
    }
    if (error instanceof MemoriumError) throw error;
    throw new MemoriumError('database_error', message, 'Run "memorium doctor" and retry.');
  }
  const finishedAt = nowFn().toISOString();
  const remaining: Partial<Record<AutomationCategory, number>> = {};
  for (const item of collectWorkItems(ctx, {})) {
    if (policy.categories[item.queue].mode === 'off') continue;
    remaining[item.queue] = (remaining[item.queue] ?? 0) + 1;
  }
  const result: AutomationRunResult = {
    run_id: runId,
    workspace_id: workspace.id,
    trigger: options.trigger,
    enabled: true,
    dry_run: dryRun,
    policy: {
      preset: policy.preset,
      version: policy.version,
      allowed_scopes: [...policy.allowed_scopes],
    },
    started_at: nowIso,
    finished_at: finishedAt,
    counts,
    queues: queuesSummary,
    decisions: decisionsOut,
    remaining,
  };
  if (!dryRun && runId) {
    const summaryPayload = {
      enabled: true,
      dry_run: false,
      policy: {
        preset: policy.preset,
        version: policy.version,
        allowed_scopes: [...policy.allowed_scopes],
      },
      counts: result.counts,
      queues: result.queues,
      decisions: result.decisions,
      remaining: result.remaining,
    };
    repo.database().run(
      "UPDATE automation_runs SET status = 'completed', finished_at = ?, summary_json = ? WHERE id = ?",
      finishedAt,
      JSON.stringify(summaryPayload),
      runId,
    );
  }
  return result;
}
