import type { SQLInputValue } from 'node:sqlite';
import { newId } from '../ids.js';
import { normalizeForMatch } from '../redact.js';
import type {
  MemoryRepository,
  RepositoryDiagnostics,
} from '../repository.js';
import type {
  ActorRow,
  ApprovalRequestRow,
  AuditLogRow,
  BootstrapTokenRow,
  DecisionJournalRow,
  DecisionRuleRow,
  IdempotencyRecord,
  LedgerEventRow,
  MembershipRow,
  MemoryConsolidationRow,
  ObservationEmbeddingRow,
  PrivacyReviewRow,
  ProjectContextRow,
  ProjectContextVersionRow,
  TokenRow,
  UiSessionRow,
  ObservationFilter,
  ObservationOrder,
  ObservationOrigin,
  ObservationQueryOptions,
  ObservationRow,
  ObservationStatus,
  ObservationTagRow,
  ObservationType,
  ObservationVersionRow,
  ProjectAliasKind,
  ProjectAliasRow,
  ProjectRow,
  PromptRow,
  RankedObservationRow,
  RankedSkillRow,
  RelationRow,
  Scope,
  SessionFinalizationRow,
  SessionRecord,
  SessionRow,
  SkillCandidateRow,
  SkillCandidateStatus,
  SkillOutcomeRow,
  SkillRow,
  SkillVersionRow,
  TagRow,
  VaultIndexEntryRow,
  VaultIndexStateRow,
  VaultWritebackRow,
  WorkspaceRow,
} from '../types.js';
import {
  verifyMigrations,
} from './migrations.js';
import { defaultSettingsForWorkspaceKind } from '../config.js';
import { SqliteDatabase, type SqlRow } from './sqlite.js';

export const DEFAULT_WORKSPACE_SLUG = 'personal';
export const DEFAULT_WORKSPACE_NAME = 'Personal';
export const DEFAULT_ACTOR_KEY = 'local-user';
export const DEFAULT_ACTOR_NAME = 'Local User';

const DIAGNOSTIC_TABLES = [
  'workspaces',
  'actors',
  'projects',
  'project_aliases',
  'sessions',
  'observations',
  'observation_versions',
  'tags',
  'observation_tags',
  'relations',
  'prompts',
  'ledger_events',
  'observation_fts',
  'session_finalizations',
  'idempotency_records',
  'skills',
  'skill_versions',
  'skill_outcomes',
  'skill_candidates',
  'skills_fts',
  'memberships',
  'tokens',
  'bootstrap_tokens',
  'ui_sessions',
  'approval_requests',
  'privacy_reviews',
  'audit_log',
  'project_contexts',
  'project_context_versions',
  'decision_rules',
  'decision_journal',
  'observation_embeddings',
  'memory_consolidations',
  'vault_index_entries',
  'vault_index_state',
  'vault_writebacks',
  'node_identity',
  'sync_mutations',
  'sync_tombstones',
  'sync_conflicts',
  'sync_targets',
  'sync_chunks',
  'sync_chunk_targets',
  'sync_offline_queue',
  'import_batches',
  'import_batch_items',
  'work_leases',
  'automation_runs',
  'automation_decisions',
] as const;

function text(value: unknown): string {
  return value === null || value === undefined ? '' : String(value);
}

function nullableText(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}

function integer(value: unknown): number {
  return Number(value ?? 0);
}

function mapMembership(row: SqlRow): MembershipRow {
  return {
    workspace_id: text(row.workspace_id),
    actor_id: text(row.actor_id),
    role: text(row.role) as MembershipRow['role'],
    created_at: text(row.created_at),
    updated_at: text(row.updated_at),
  };
}

function mapToken(row: SqlRow): TokenRow {
  return {
    id: text(row.id),
    workspace_id: text(row.workspace_id),
    actor_id: text(row.actor_id),
    label: text(row.label),
    prefix: text(row.prefix),
    secret_hash: text(row.secret_hash),
    scopes_json: text(row.scopes_json),
    expires_at: nullableText(row.expires_at),
    revoked_at: nullableText(row.revoked_at),
    last_used_at: nullableText(row.last_used_at),
    created_at: text(row.created_at),
  };
}

function mapBootstrapToken(row: SqlRow): BootstrapTokenRow {
  return {
    id: text(row.id),
    workspace_id: text(row.workspace_id),
    actor_id: text(row.actor_id),
    prefix: text(row.prefix),
    token_hash: text(row.token_hash),
    expires_at: text(row.expires_at),
    used_at: nullableText(row.used_at),
    created_at: text(row.created_at),
  };
}

function mapUiSession(row: SqlRow): UiSessionRow {
  return {
    id: text(row.id),
    workspace_id: text(row.workspace_id),
    actor_id: text(row.actor_id),
    session_hash: text(row.session_hash),
    csrf_hash: text(row.csrf_hash),
    expires_at: text(row.expires_at),
    revoked_at: nullableText(row.revoked_at),
    created_at: text(row.created_at),
    last_seen_at: text(row.last_seen_at),
  };
}

function mapApprovalRequest(row: SqlRow): ApprovalRequestRow {
  return {
    id: text(row.id),
    workspace_id: text(row.workspace_id),
    entity_type: text(row.entity_type) as ApprovalRequestRow['entity_type'],
    entity_id: text(row.entity_id),
    requested_by: nullableText(row.requested_by),
    action: text(row.action),
    payload_json: text(row.payload_json),
    status: text(row.status) as ApprovalRequestRow['status'],
    decided_by: nullableText(row.decided_by),
    decided_at: nullableText(row.decided_at),
    reason: nullableText(row.reason),
    created_at: text(row.created_at),
    updated_at: text(row.updated_at),
  };
}

function mapPrivacyReview(row: SqlRow): PrivacyReviewRow {
  return {
    id: text(row.id),
    workspace_id: text(row.workspace_id),
    entity_type: text(row.entity_type),
    entity_id: text(row.entity_id),
    flags_json: text(row.flags_json),
    redacted_preview: text(row.redacted_preview),
    status: text(row.status) as PrivacyReviewRow['status'],
    decided_by: nullableText(row.decided_by),
    decision_reason: nullableText(row.decision_reason),
    created_at: text(row.created_at),
    decided_at: nullableText(row.decided_at),
  };
}

function mapAuditEntry(row: SqlRow): AuditLogRow {
  return {
    seq: integer(row.seq),
    ts: text(row.ts),
    workspace_id: text(row.workspace_id),
    actor_id: nullableText(row.actor_id),
    action: text(row.action),
    entity_type: nullableText(row.entity_type),
    entity_id: nullableText(row.entity_id),
    payload_json: text(row.payload_json),
    payload_hash: text(row.payload_hash),
    prev_hash: text(row.prev_hash),
    hash: text(row.hash),
  };
}

function mapWorkspace(row: SqlRow): WorkspaceRow {
  return {
    id: text(row.id),
    slug: text(row.slug),
    name: text(row.name),
    kind: text(row.kind) as WorkspaceRow['kind'],
    settings_json: text(row.settings_json),
    created_at: text(row.created_at),
    updated_at: text(row.updated_at),
  };
}

function mapActor(row: SqlRow): ActorRow {
  return {
    id: text(row.id),
    workspace_id: text(row.workspace_id),
    kind: text(row.kind) as ActorRow['kind'],
    display_name: text(row.display_name),
    actor_key: text(row.actor_key),
    created_at: text(row.created_at),
  };
}

function mapProject(row: SqlRow): ProjectRow {
  return {
    id: text(row.id),
    workspace_id: text(row.workspace_id),
    canonical_name: text(row.canonical_name),
    created_at: text(row.created_at),
    archived_at: nullableText(row.archived_at),
  };
}

function mapProjectAlias(row: SqlRow): ProjectAliasRow {
  return {
    workspace_id: text(row.workspace_id),
    project_id: text(row.project_id),
    kind: text(row.kind) as ProjectAliasKind,
    alias: text(row.alias),
    alias_hash: text(row.alias_hash),
    created_at: text(row.created_at),
  };
}

function mapSession(row: SqlRow): SessionRow {
  return {
    id: text(row.id),
    workspace_id: text(row.workspace_id),
    project_id: nullableText(row.project_id),
    host: nullableText(row.host),
    agent: nullableText(row.agent),
    directory: nullableText(row.directory),
    started_at: text(row.started_at),
    ended_at: nullableText(row.ended_at),
    summary_observation_id: nullableText(row.summary_observation_id),
    status: text(row.status) as SessionRow['status'],
    runtime_lease_expires_at: nullableText(row.runtime_lease_expires_at),
  };
}

function mapSessionRecord(row: SqlRow): SessionRecord {
  return {
    ...mapSession(row),
    parent_session_id: nullableText(row.parent_session_id),
    root_session_id: nullableText(row.root_session_id),
  };
}

function mapSessionFinalization(row: SqlRow): SessionFinalizationRow {
  return {
    session_id: text(row.session_id),
    workspace_id: text(row.workspace_id),
    summary_observation_id: text(row.summary_observation_id),
    summary_mutation_id: text(row.summary_mutation_id),
    summary_hash: text(row.summary_hash),
    finalized_at: text(row.finalized_at),
    summary_json: text(row.summary_json) || '{}',
  };
}

function mapIdempotency(row: SqlRow): IdempotencyRecord {
  return {
    workspace_id: text(row.workspace_id),
    op: text(row.op),
    client_request_id: text(row.client_request_id),
    result_json: text(row.result_json),
    created_at: text(row.created_at),
  };
}

function mapObservation(row: SqlRow): ObservationRow {
  return {
    id: text(row.id),
    workspace_id: text(row.workspace_id),
    project_id: text(row.project_id),
    session_id: nullableText(row.session_id),
    type: text(row.type) as ObservationType,
    title: text(row.title),
    content: text(row.content),
    content_hash: text(row.content_hash),
    norm_hash: text(row.norm_hash),
    topic_key: nullableText(row.topic_key),
    scope: text(row.scope) as Scope,
    status: text(row.status) as ObservationStatus,
    author_id: text(row.author_id),
    origin: text(row.origin) as ObservationOrigin,
    language: nullableText(row.language),
    revision: integer(row.revision),
    revision_count: integer(row.revision_count),
    duplicate_count: integer(row.duplicate_count),
    last_seen_at: text(row.last_seen_at),
    pinned_local: integer(row.pinned_local),
    pinned_at: nullableText(row.pinned_at),
    pinned_by: nullableText(row.pinned_by),
    review_after: nullableText(row.review_after),
    last_confirmed_at: text(row.last_confirmed_at),
    created_at: text(row.created_at),
    updated_at: text(row.updated_at),
    deleted_at: nullableText(row.deleted_at),
    tags: text(row.tags),
    truncation_json: text(row.truncation_json) || '{}',
  };
}

function mapVersion(row: SqlRow): ObservationVersionRow {
  return {
    observation_id: text(row.observation_id),
    revision: integer(row.revision),
    title: text(row.title),
    content: text(row.content),
    changed_by: nullableText(row.changed_by),
    change_reason: nullableText(row.change_reason),
    created_at: text(row.created_at),
  };
}

function mapTag(row: SqlRow): TagRow {
  return {
    workspace_id: text(row.workspace_id),
    name: text(row.name),
    created_at: text(row.created_at),
  };
}

function mapObservationTag(row: SqlRow): ObservationTagRow {
  return {
    observation_id: text(row.observation_id),
    workspace_id: text(row.workspace_id),
    tag: text(row.tag),
  };
}

function mapRelation(row: SqlRow): RelationRow {
  return {
    id: text(row.id),
    workspace_id: text(row.workspace_id),
    source_observation_id: text(row.source_observation_id),
    target_observation_id: text(row.target_observation_id),
    relation: text(row.relation) as RelationRow['relation'],
    status: text(row.status) as RelationRow['status'],
    confidence: row.confidence === null || row.confidence === undefined ? null : Number(row.confidence),
    reason: nullableText(row.reason),
    evidence: nullableText(row.evidence),
    marked_by: nullableText(row.marked_by),
    created_at: text(row.created_at),
    updated_at: text(row.updated_at),
    judgment_id: nullableText(row.judgment_id),
    detection_source: nullableText(row.detection_source),
    score: row.score === null || row.score === undefined ? null : Number(row.score),
  };
}

function mapProjectContext(row: SqlRow): ProjectContextRow {
  return {
    id: text(row.id),
    workspace_id: text(row.workspace_id),
    project_id: nullableText(row.project_id),
    name: text(row.name),
    version: integer(row.version),
    goals_json: text(row.goals_json) || '[]',
    conventions_json: text(row.conventions_json) || '[]',
    constraints_json: text(row.constraints_json) || '[]',
    references_json: text(row.references_json) || '[]',
    scope: text(row.scope) as ProjectContextRow['scope'],
    status: text(row.status) as ProjectContextRow['status'],
    author_id: text(row.author_id),
    approved_by: nullableText(row.approved_by),
    approved_at: nullableText(row.approved_at),
    updated_by: nullableText(row.updated_by),
    created_at: text(row.created_at),
    updated_at: text(row.updated_at),
    deleted_at: nullableText(row.deleted_at),
  };
}

function mapProjectContextVersion(row: SqlRow): ProjectContextVersionRow {
  return {
    context_id: text(row.context_id),
    version: integer(row.version),
    snapshot_json: text(row.snapshot_json) || '{}',
    changed_by: nullableText(row.changed_by),
    reason: nullableText(row.reason),
    created_at: text(row.created_at),
  };
}

function mapDecisionRule(row: SqlRow): DecisionRuleRow {
  return {
    id: text(row.id),
    workspace_id: text(row.workspace_id),
    project_id: nullableText(row.project_id),
    if_text: text(row.if_text),
    if_tags_json: text(row.if_tags_json) || '[]',
    then_text: text(row.then_text),
    action: text(row.action) as DecisionRuleRow['action'],
    priority: integer(row.priority),
    skill_id: nullableText(row.skill_id),
    status: text(row.status) as DecisionRuleRow['status'],
    author_id: text(row.author_id),
    approved_by: nullableText(row.approved_by),
    approved_at: nullableText(row.approved_at),
    reason: nullableText(row.reason),
    created_at: text(row.created_at),
    updated_at: text(row.updated_at),
    deleted_at: nullableText(row.deleted_at),
  };
}

function mapDecisionJournal(row: SqlRow): DecisionJournalRow {
  return {
    id: text(row.id),
    workspace_id: text(row.workspace_id),
    project_id: nullableText(row.project_id),
    rule_id: nullableText(row.rule_id),
    situation_hash: text(row.situation_hash),
    branch: text(row.branch),
    outcome: text(row.outcome),
    session_id: nullableText(row.session_id),
    actor_id: text(row.actor_id),
    metadata_json: text(row.metadata_json) || '{}',
    created_at: text(row.created_at),
  };
}

function mapObservationEmbedding(row: SqlRow): ObservationEmbeddingRow {
  const raw = row.vector;
  const vector =
    raw instanceof Uint8Array
      ? raw
      : raw instanceof ArrayBuffer
        ? new Uint8Array(raw)
        : new Uint8Array();
  return {
    observation_id: text(row.observation_id),
    workspace_id: text(row.workspace_id),
    model: text(row.model),
    dimensions: integer(row.dimensions),
    vector,
    content_hash: text(row.content_hash),
    created_at: text(row.created_at),
    updated_at: text(row.updated_at),
  };
}

function mapConsolidation(row: SqlRow): MemoryConsolidationRow {
  return {
    id: text(row.id),
    workspace_id: text(row.workspace_id),
    project_id: nullableText(row.project_id),
    source_observation_id: text(row.source_observation_id),
    target_observation_id: text(row.target_observation_id),
    plan_json: text(row.plan_json) || '{}',
    fingerprint: text(row.fingerprint),
    status: text(row.status) as MemoryConsolidationRow['status'],
    owner_source: text(row.owner_source),
    owner_target: text(row.owner_target),
    source_revision: integer(row.source_revision),
    target_revision: integer(row.target_revision),
    actor_id: text(row.actor_id),
    created_at: text(row.created_at),
    confirmed_at: nullableText(row.confirmed_at),
    completed_at: nullableText(row.completed_at),
  };
}

function mapVaultIndexEntry(row: SqlRow): VaultIndexEntryRow {
  return {
    workspace_id: text(row.workspace_id),
    path: text(row.path),
    content_hash: text(row.content_hash),
    mtime_ms: integer(row.mtime_ms),
    size_bytes: integer(row.size_bytes),
    frontmatter_json: text(row.frontmatter_json) || '{}',
    headings_json: text(row.headings_json) || '[]',
    wikilinks_json: text(row.wikilinks_json) || '[]',
    content_text: text(row.content_text),
    indexed_at: text(row.indexed_at),
  };
}

function mapVaultIndexState(row: SqlRow): VaultIndexStateRow {
  return {
    workspace_id: text(row.workspace_id),
    root_hash: text(row.root_hash),
    last_scan_at: text(row.last_scan_at),
    entry_count: integer(row.entry_count),
    excluded_count: integer(row.excluded_count),
    skipped_count: integer(row.skipped_count),
  };
}

function mapVaultWriteback(row: SqlRow): VaultWritebackRow {
  return {
    id: text(row.id),
    workspace_id: text(row.workspace_id),
    note_path: text(row.note_path),
    observation_id: nullableText(row.observation_id),
    status: text(row.status) as VaultWritebackRow['status'],
    payload_json: text(row.payload_json) || '{}',
    created_at: text(row.created_at),
    processed_at: nullableText(row.processed_at),
  };
}

function mapPrompt(row: SqlRow): PromptRow {
  return {
    id: text(row.id),
    workspace_id: text(row.workspace_id),
    project_id: nullableText(row.project_id),
    session_id: nullableText(row.session_id),
    content: text(row.content),
    content_hash: text(row.content_hash),
    inbox_key: nullableText(row.inbox_key),
    created_at: text(row.created_at),
    deleted_at: nullableText(row.deleted_at),
  };
}

function mapSkill(row: SqlRow): SkillRow {
  return {
    id: text(row.id),
    workspace_id: text(row.workspace_id),
    project_id: nullableText(row.project_id),
    slug: text(row.slug),
    name: text(row.name),
    summary: text(row.summary),
    scope: text(row.scope) as SkillRow['scope'],
    status: text(row.status) as SkillRow['status'],
    version: integer(row.version),
    trigger_text: text(row.trigger_text),
    steps_json: text(row.steps_json) || '[]',
    checks_json: text(row.checks_json) || '[]',
    why_text: text(row.why_text),
    anti_patterns_json: text(row.anti_patterns_json) || '[]',
    references_json: text(row.references_json) || '[]',
    tags_json: text(row.tags_json) || '[]',
    language: nullableText(row.language),
    author_id: text(row.author_id),
    approved_by: nullableText(row.approved_by),
    approved_at: nullableText(row.approved_at),
    promotion_state: text(row.promotion_state),
    freshness_json: text(row.freshness_json) || '{}',
    created_at: text(row.created_at),
    updated_at: text(row.updated_at),
    deleted_at: nullableText(row.deleted_at),
  };
}

function mapSkillVersion(row: SqlRow): SkillVersionRow {
  return {
    skill_id: text(row.skill_id),
    version: integer(row.version),
    snapshot_json: text(row.snapshot_json) || '{}',
    changed_by: nullableText(row.changed_by),
    reason: nullableText(row.reason),
    created_at: text(row.created_at),
  };
}

function mapSkillOutcome(row: SqlRow): SkillOutcomeRow {
  return {
    id: text(row.id),
    workspace_id: text(row.workspace_id),
    skill_id: text(row.skill_id),
    skill_version: integer(row.skill_version),
    session_id: nullableText(row.session_id),
    actor_id: text(row.actor_id),
    host: nullableText(row.host),
    outcome: text(row.outcome) as SkillOutcomeRow['outcome'],
    source: text(row.source) as SkillOutcomeRow['source'],
    evidence: nullableText(row.evidence),
    weight: Number(row.weight ?? 0),
    created_at: text(row.created_at),
  };
}

function mapSkillCandidate(row: SqlRow): SkillCandidateRow {
  return {
    id: text(row.id),
    workspace_id: text(row.workspace_id),
    project_id: nullableText(row.project_id),
    dedupe_key: text(row.dedupe_key),
    status: text(row.status) as SkillCandidateRow['status'],
    evidence_json: text(row.evidence_json) || '{}',
    offered_at: text(row.offered_at),
    decided_at: nullableText(row.decided_at),
  };
}

function mapLedger(row: SqlRow): LedgerEventRow {
  return {
    id: text(row.id),
    ts: text(row.ts),
    workspace_id: text(row.workspace_id),
    project_id: nullableText(row.project_id),
    session_id: nullableText(row.session_id),
    actor_id: nullableText(row.actor_id),
    host: nullableText(row.host),
    event_type: text(row.event_type),
    entity_type: nullableText(row.entity_type),
    entity_id: nullableText(row.entity_id),
    query_hash: nullableText(row.query_hash),
    trigger: nullableText(row.trigger),
    latency_ms: row.latency_ms === null || row.latency_ms === undefined ? null : integer(row.latency_ms),
    tokens_estimate:
      row.tokens_estimate === null || row.tokens_estimate === undefined
        ? null
        : integer(row.tokens_estimate),
    metadata_json: text(row.metadata_json) || '{}',
  };
}

const ORDER_SQL: Record<ObservationOrder, string> = {
  updated_desc: 'o.updated_at DESC, o.id DESC',
  pinned_updated_desc: 'o.pinned_local DESC, o.updated_at DESC, o.id DESC',
  review_due_asc: 'o.review_after ASC, o.id ASC',
  created_asc: 'o.created_at ASC, o.id ASC',
  created_desc: 'o.created_at DESC, o.id DESC',
  title_asc: 'o.title COLLATE NOCASE ASC, o.id ASC',
};

function buildFilter(
  filter: ObservationFilter,
  options?: { since?: string | undefined; until?: string | undefined },
): { clauses: string[]; params: SQLInputValue[] } {
  const clauses: string[] = ['o.workspace_id = ?'];
  const params: SQLInputValue[] = [filter.workspaceId];

  if (filter.projectId !== undefined) {
    clauses.push('o.project_id = ?');
    params.push(filter.projectId);
  }
  if (filter.projectIds !== undefined) {
    if (filter.projectIds.length === 0) clauses.push('1 = 0');
    else {
      clauses.push(`o.project_id IN (${filter.projectIds.map(() => '?').join(', ')})`);
      params.push(...filter.projectIds);
    }
  }
  if (filter.scopes) {
    if (filter.scopes.length === 0) clauses.push('1 = 0');
    else {
      clauses.push(`o.scope IN (${filter.scopes.map(() => '?').join(', ')})`);
      params.push(...filter.scopes);
    }
  }
  if (filter.type !== undefined) {
    clauses.push('o.type = ?');
    params.push(filter.type);
  }
  if (filter.statuses) {
    if (filter.statuses.length === 0) clauses.push('1 = 0');
    else {
      clauses.push(`o.status IN (${filter.statuses.map(() => '?').join(', ')})`);
      params.push(...filter.statuses);
    }
  }
  if (filter.dueBefore !== undefined) {
    clauses.push('o.review_after IS NOT NULL AND o.review_after <= ?');
    params.push(filter.dueBefore);
  }
  if (filter.freshAfter !== undefined) {
    clauses.push('(o.review_after IS NULL OR o.review_after > ?)');
    params.push(filter.freshAfter);
  }
  if (filter.tag !== undefined) {
    clauses.push(
      'EXISTS (SELECT 1 FROM observation_tags ot WHERE ot.observation_id = o.id AND ot.tag = ?)',
    );
    params.push(filter.tag);
  }
  if (filter.sessionId !== undefined) {
    clauses.push('o.session_id = ?');
    params.push(filter.sessionId);
  }
  if (filter.pinned !== undefined) {
    clauses.push('o.pinned_local = ?');
    params.push(filter.pinned ? 1 : 0);
  }
  clauses.push('o.deleted_at IS NULL');
  if (options?.since !== undefined) {
    clauses.push('o.updated_at >= ?');
    params.push(options.since);
  }
  if (options?.until !== undefined) {
    clauses.push('o.updated_at <= ?');
    params.push(options.until);
  }
  return { clauses, params };
}

function escapeLike(term: string): string {
  return term.replace(/[\\%_]/g, (char) => `\\${char}`);
}

export class SqliteRepository implements MemoryRepository {
  constructor(private readonly db: SqliteDatabase) {}

  close(): void {
    this.db.close();
  }

  transaction<T>(fn: () => T): T {
    return this.db.transaction(fn);
  }

  database(): SqliteDatabase {
    return this.db;
  }

  getDiagnostics(): RepositoryDiagnostics {
    const journal = this.db.get('PRAGMA journal_mode');
    const foreignKeys = this.db.get('PRAGMA foreign_keys');
    const busyTimeout = this.db.get('PRAGMA busy_timeout');
    const synchronous = this.db.get('PRAGMA synchronous');
    // Run full integrity/FTS checks on a short-lived connection when possible: SQLite/SQLite-WAL
    // can report stale FTS5 integrity errors on a long-lived connection after another connection
    // checkpointed the WAL, while a fresh connection sees the committed state.
    let integrity: string[] = [];
    let ftsOk: boolean | null = null;
    let integrityViaFresh = false;
    const dbPath = this.db.path;
    if (dbPath && dbPath !== ':memory:' && !dbPath.startsWith('file:')) {
      try {
        const fresh = new SqliteDatabase(dbPath, { applyMigrations: false });
        try {
          integrity = fresh
            .all('PRAGMA integrity_check')
            .map((row) => text(Object.values(row)[0]));
          const freshTables = new Set(
            fresh
              .all("SELECT name FROM sqlite_master WHERE type IN ('table','view')")
              .map((row) => text(row.name)),
          );
          if (freshTables.has('observation_fts') && freshTables.has('observations')) {
            try {
              fresh.run("INSERT INTO observation_fts(observation_fts) VALUES('integrity-check')");
              ftsOk = true;
            } catch {
              ftsOk = false;
            }
          }
          integrityViaFresh = true;
        } finally {
          fresh.close();
        }
      } catch {
        integrityViaFresh = false;
      }
    }
    if (!integrityViaFresh) {
      integrity = this.db
        .allUncached('PRAGMA integrity_check')
        .map((row) => text(Object.values(row)[0]));
    }
    let foreignKeyViolations = 0;
    try {
      foreignKeyViolations = this.db.all('PRAGMA foreign_key_check').length;
    } catch {
      foreignKeyViolations = -1;
    }

    const schemaTables = this.db
      .all("SELECT name FROM sqlite_master WHERE type IN ('table','view') ORDER BY name")
      .map((row) => text(row.name));
    const tableSet = new Set(schemaTables);

    if (!integrityViaFresh && tableSet.has('observation_fts') && tableSet.has('observations')) {
      try {
        this.db.runUncached("INSERT INTO observation_fts(observation_fts) VALUES('integrity-check')");
        ftsOk = true;
      } catch {
        ftsOk = false;
      }
    }

    const counts: Record<string, number> = {};
    for (const table of DIAGNOSTIC_TABLES) {
      if (!tableSet.has(table)) continue;
      const row = this.db.get(`SELECT COUNT(*) AS count FROM ${table}`);
      counts[table] = integer(row?.count);
    }

    return {
      journal_mode: text(journal?.journal_mode).toLowerCase(),
      foreign_keys: integer(foreignKeys?.foreign_keys),
      busy_timeout: integer(busyTimeout?.timeout ?? busyTimeout?.busy_timeout),
      synchronous: integer(synchronous?.synchronous),
      integrity,
      foreign_key_violations: foreignKeyViolations,
      fts_ok: ftsOk,
      migrations: verifyMigrations(this.db),
      schema_tables: schemaTables,
      counts,
    };
  }

  getOrCreateDefaultWorkspace(now: string): WorkspaceRow {
    const existing = this.getWorkspaceBySlug(DEFAULT_WORKSPACE_SLUG);
    if (existing) return existing;
    const id = newId('workspace');
    const settingsJson = JSON.stringify(defaultSettingsForWorkspaceKind('personal'));
    try {
      this.db.run(
        'INSERT INTO workspaces(id, slug, name, kind, settings_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        id,
        DEFAULT_WORKSPACE_SLUG,
        DEFAULT_WORKSPACE_NAME,
        'personal',
        settingsJson,
        now,
        now,
      );
    } catch (error) {
      const raced = this.getWorkspaceBySlug(DEFAULT_WORKSPACE_SLUG);
      if (raced) return raced;
      throw error;
    }
    return {
      id,
      slug: DEFAULT_WORKSPACE_SLUG,
      name: DEFAULT_WORKSPACE_NAME,
      kind: 'personal',
      settings_json: settingsJson,
      created_at: now,
      updated_at: now,
    };
  }

  getWorkspaceBySlug(slug: string): WorkspaceRow | null {
    const row = this.db.get('SELECT * FROM workspaces WHERE slug = ?', slug);
    return row ? mapWorkspace(row) : null;
  }

  getWorkspaceById(id: string): WorkspaceRow | null {
    const row = this.db.get('SELECT * FROM workspaces WHERE id = ?', id);
    return row ? mapWorkspace(row) : null;
  }

  listWorkspaces(): WorkspaceRow[] {
    return this.db
      .all('SELECT * FROM workspaces ORDER BY created_at ASC, id ASC')
      .map(mapWorkspace);
  }

  insertWorkspace(row: WorkspaceRow): void {
    this.db.run(
      `INSERT INTO workspaces(id, slug, name, kind, settings_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      row.id,
      row.slug,
      row.name,
      row.kind,
      row.settings_json,
      row.created_at,
      row.updated_at,
    );
  }

  updateWorkspaceSettings(workspaceId: string, settingsJson: string, now: string): void {
    this.db.run(
      'UPDATE workspaces SET settings_json = ?, updated_at = ? WHERE id = ?',
      settingsJson,
      now,
      workspaceId,
    );
  }

  getOrCreateDefaultActor(workspaceId: string, now: string): ActorRow {
    const existingRow = this.db.get(
      'SELECT * FROM actors WHERE workspace_id = ? AND actor_key = ?',
      workspaceId,
      DEFAULT_ACTOR_KEY,
    );
    if (existingRow) return mapActor(existingRow);
    const id = newId('actor');
    try {
      this.db.run(
        'INSERT INTO actors(id, workspace_id, kind, display_name, actor_key, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        id,
        workspaceId,
        'user',
        DEFAULT_ACTOR_NAME,
        DEFAULT_ACTOR_KEY,
        now,
      );
    } catch (error) {
      const raced = this.db.get(
        'SELECT * FROM actors WHERE workspace_id = ? AND actor_key = ?',
        workspaceId,
        DEFAULT_ACTOR_KEY,
      );
      if (raced) return mapActor(raced);
      throw error;
    }
    return {
      id,
      workspace_id: workspaceId,
      kind: 'user',
      display_name: DEFAULT_ACTOR_NAME,
      actor_key: DEFAULT_ACTOR_KEY,
      created_at: now,
    };
  }

  getActorById(id: string): ActorRow | null {
    const row = this.db.get('SELECT * FROM actors WHERE id = ?', id);
    return row ? mapActor(row) : null;
  }

  getActorByKey(workspaceId: string, actorKey: string): ActorRow | null {
    const row = this.db.get(
      'SELECT * FROM actors WHERE workspace_id = ? AND actor_key = ?',
      workspaceId,
      actorKey,
    );
    return row ? mapActor(row) : null;
  }

  listActors(workspaceId: string): ActorRow[] {
    return this.db
      .all('SELECT * FROM actors WHERE workspace_id = ? ORDER BY created_at ASC, id ASC', workspaceId)
      .map(mapActor);
  }

  insertActor(row: ActorRow): void {
    this.db.run(
      'INSERT INTO actors(id, workspace_id, kind, display_name, actor_key, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      row.id,
      row.workspace_id,
      row.kind,
      row.display_name,
      row.actor_key,
      row.created_at,
    );
  }

  getMembership(workspaceId: string, actorId: string): MembershipRow | null {
    const row = this.db.get(
      'SELECT * FROM memberships WHERE workspace_id = ? AND actor_id = ?',
      workspaceId,
      actorId,
    );
    return row ? mapMembership(row) : null;
  }

  insertMembership(row: MembershipRow): void {
    this.db.run(
      `INSERT INTO memberships(workspace_id, actor_id, role, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)`,
      row.workspace_id,
      row.actor_id,
      row.role,
      row.created_at,
      row.updated_at,
    );
  }

  updateMembership(row: MembershipRow): void {
    this.db.run(
      'UPDATE memberships SET role = ?, updated_at = ? WHERE workspace_id = ? AND actor_id = ?',
      row.role,
      row.updated_at,
      row.workspace_id,
      row.actor_id,
    );
  }

  deleteMembership(workspaceId: string, actorId: string): number {
    return this.db.run(
      'DELETE FROM memberships WHERE workspace_id = ? AND actor_id = ?',
      workspaceId,
      actorId,
    ).changes;
  }

  listMemberships(workspaceId: string): MembershipRow[] {
    return this.db
      .all('SELECT * FROM memberships WHERE workspace_id = ? ORDER BY created_at ASC, actor_id ASC', workspaceId)
      .map(mapMembership);
  }

  insertToken(row: TokenRow): void {
    this.db.run(
      `INSERT INTO tokens(id, workspace_id, actor_id, label, prefix, secret_hash, scopes_json, expires_at, revoked_at, last_used_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      row.id,
      row.workspace_id,
      row.actor_id,
      row.label,
      row.prefix,
      row.secret_hash,
      row.scopes_json,
      row.expires_at,
      row.revoked_at,
      row.last_used_at,
      row.created_at,
    );
  }

  getTokenByPrefix(prefix: string): TokenRow | null {
    const row = this.db.get('SELECT * FROM tokens WHERE prefix = ?', prefix);
    return row ? mapToken(row) : null;
  }

  getTokenById(workspaceId: string, id: string): TokenRow | null {
    const row = this.db.get(
      'SELECT * FROM tokens WHERE workspace_id = ? AND id = ?',
      workspaceId,
      id,
    );
    return row ? mapToken(row) : null;
  }

  listTokens(workspaceId: string): TokenRow[] {
    return this.db
      .all('SELECT * FROM tokens WHERE workspace_id = ? ORDER BY created_at DESC, id DESC', workspaceId)
      .map(mapToken);
  }

  updateToken(row: TokenRow): void {
    this.db.run(
      `UPDATE tokens SET label = ?, scopes_json = ?, expires_at = ?, revoked_at = ?, last_used_at = ?
       WHERE workspace_id = ? AND id = ?`,
      row.label,
      row.scopes_json,
      row.expires_at,
      row.revoked_at,
      row.last_used_at,
      row.workspace_id,
      row.id,
    );
  }

  insertBootstrapToken(row: BootstrapTokenRow): void {
    this.db.run(
      `INSERT INTO bootstrap_tokens(id, workspace_id, actor_id, prefix, token_hash, expires_at, used_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      row.id,
      row.workspace_id,
      row.actor_id,
      row.prefix,
      row.token_hash,
      row.expires_at,
      row.used_at,
      row.created_at,
    );
  }

  getBootstrapTokenByPrefix(prefix: string): BootstrapTokenRow | null {
    const row = this.db.get('SELECT * FROM bootstrap_tokens WHERE prefix = ?', prefix);
    return row ? mapBootstrapToken(row) : null;
  }

  updateBootstrapToken(row: BootstrapTokenRow): void {
    this.db.run(
      'UPDATE bootstrap_tokens SET used_at = ? WHERE workspace_id = ? AND id = ?',
      row.used_at,
      row.workspace_id,
      row.id,
    );
  }

  insertUiSession(row: UiSessionRow): void {
    this.db.run(
      `INSERT INTO ui_sessions(id, workspace_id, actor_id, session_hash, csrf_hash, expires_at, revoked_at, created_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      row.id,
      row.workspace_id,
      row.actor_id,
      row.session_hash,
      row.csrf_hash,
      row.expires_at,
      row.revoked_at,
      row.created_at,
      row.last_seen_at,
    );
  }

  getUiSessionByHash(sessionHash: string): UiSessionRow | null {
    const row = this.db.get('SELECT * FROM ui_sessions WHERE session_hash = ?', sessionHash);
    return row ? mapUiSession(row) : null;
  }

  updateUiSession(row: UiSessionRow): void {
    this.db.run(
      'UPDATE ui_sessions SET revoked_at = ?, last_seen_at = ? WHERE workspace_id = ? AND id = ?',
      row.revoked_at,
      row.last_seen_at,
      row.workspace_id,
      row.id,
    );
  }

  listUiSessions(workspaceId: string): UiSessionRow[] {
    return this.db
      .all('SELECT * FROM ui_sessions WHERE workspace_id = ? ORDER BY created_at DESC', workspaceId)
      .map(mapUiSession);
  }

  insertApprovalRequest(row: ApprovalRequestRow): void {
    this.db.run(
      `INSERT INTO approval_requests(id, workspace_id, entity_type, entity_id, requested_by, action, payload_json, status, decided_by, decided_at, reason, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      row.id,
      row.workspace_id,
      row.entity_type,
      row.entity_id,
      row.requested_by,
      row.action,
      row.payload_json,
      row.status,
      row.decided_by,
      row.decided_at,
      row.reason,
      row.created_at,
      row.updated_at,
    );
  }

  getApprovalRequest(workspaceId: string, id: string): ApprovalRequestRow | null {
    const row = this.db.get(
      'SELECT * FROM approval_requests WHERE workspace_id = ? AND id = ?',
      workspaceId,
      id,
    );
    return row ? mapApprovalRequest(row) : null;
  }

  listApprovalRequests(
    workspaceId: string,
    filter: { status?: ApprovalRequestRow['status']; entityType?: string; entityId?: string; limit?: number } = {},
  ): ApprovalRequestRow[] {
    const clauses = ['workspace_id = ?'];
    const params: SQLInputValue[] = [workspaceId];
    if (filter.status !== undefined) {
      clauses.push('status = ?');
      params.push(filter.status);
    }
    if (filter.entityType !== undefined) {
      clauses.push('entity_type = ?');
      params.push(filter.entityType);
    }
    if (filter.entityId !== undefined) {
      clauses.push('entity_id = ?');
      params.push(filter.entityId);
    }
    let sql = `SELECT * FROM approval_requests WHERE ${clauses.join(' AND ')} ORDER BY created_at DESC, id DESC`;
    if (filter.limit !== undefined) {
      sql += ' LIMIT ?';
      params.push(filter.limit);
    }
    return this.db.all(sql, ...params).map(mapApprovalRequest);
  }

  findPendingApproval(
    workspaceId: string,
    entityType: string,
    entityId: string,
    action?: string,
  ): ApprovalRequestRow | null {
    const params: SQLInputValue[] = [workspaceId, entityType, entityId];
    let sql =
      "SELECT * FROM approval_requests WHERE workspace_id = ? AND entity_type = ? AND entity_id = ? AND status = 'pending'";
    if (action !== undefined) {
      sql += ' AND action = ?';
      params.push(action);
    }
    sql += ' ORDER BY created_at ASC, id ASC LIMIT 1';
    const row = this.db.get(sql, ...params);
    return row ? mapApprovalRequest(row) : null;
  }

  updateApprovalRequest(row: ApprovalRequestRow): void {
    this.db.run(
      `UPDATE approval_requests SET status = ?, decided_by = ?, decided_at = ?, reason = ?, updated_at = ?
       WHERE workspace_id = ? AND id = ?`,
      row.status,
      row.decided_by,
      row.decided_at,
      row.reason,
      row.updated_at,
      row.workspace_id,
      row.id,
    );
  }

  insertPrivacyReview(row: PrivacyReviewRow): void {
    this.db.run(
      `INSERT INTO privacy_reviews(id, workspace_id, entity_type, entity_id, flags_json, redacted_preview, status, decided_by, decision_reason, created_at, decided_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      row.id,
      row.workspace_id,
      row.entity_type,
      row.entity_id,
      row.flags_json,
      row.redacted_preview,
      row.status,
      row.decided_by,
      row.decision_reason,
      row.created_at,
      row.decided_at,
    );
  }

  getPrivacyReview(workspaceId: string, id: string): PrivacyReviewRow | null {
    const row = this.db.get(
      'SELECT * FROM privacy_reviews WHERE workspace_id = ? AND id = ?',
      workspaceId,
      id,
    );
    return row ? mapPrivacyReview(row) : null;
  }

  listPrivacyReviews(
    workspaceId: string,
    filter: { status?: PrivacyReviewRow['status']; entityType?: string; entityId?: string; limit?: number } = {},
  ): PrivacyReviewRow[] {
    const clauses = ['workspace_id = ?'];
    const params: SQLInputValue[] = [workspaceId];
    if (filter.status !== undefined) {
      clauses.push('status = ?');
      params.push(filter.status);
    }
    if (filter.entityType !== undefined) {
      clauses.push('entity_type = ?');
      params.push(filter.entityType);
    }
    if (filter.entityId !== undefined) {
      clauses.push('entity_id = ?');
      params.push(filter.entityId);
    }
    let sql = `SELECT * FROM privacy_reviews WHERE ${clauses.join(' AND ')} ORDER BY created_at DESC, id DESC`;
    if (filter.limit !== undefined) {
      sql += ' LIMIT ?';
      params.push(filter.limit);
    }
    return this.db.all(sql, ...params).map(mapPrivacyReview);
  }

  findPendingPrivacyReview(
    workspaceId: string,
    entityType: string,
    entityId: string,
  ): PrivacyReviewRow | null {
    const row = this.db.get(
      "SELECT * FROM privacy_reviews WHERE workspace_id = ? AND entity_type = ? AND entity_id = ? AND status = 'pending' ORDER BY created_at DESC, id DESC LIMIT 1",
      workspaceId,
      entityType,
      entityId,
    );
    return row ? mapPrivacyReview(row) : null;
  }

  updatePrivacyReview(row: PrivacyReviewRow): void {
    this.db.run(
      `UPDATE privacy_reviews SET flags_json = ?, redacted_preview = ?, status = ?, decided_by = ?, decision_reason = ?, decided_at = ?
       WHERE workspace_id = ? AND id = ?`,
      row.flags_json,
      row.redacted_preview,
      row.status,
      row.decided_by,
      row.decision_reason,
      row.decided_at,
      row.workspace_id,
      row.id,
    );
  }

  getLastAuditEntry(): AuditLogRow | null {
    const row = this.db.get('SELECT * FROM audit_log ORDER BY seq DESC LIMIT 1');
    return row ? mapAuditEntry(row) : null;
  }

  insertAuditEntry(row: Omit<AuditLogRow, 'seq'>): AuditLogRow {
    const result = this.db.run(
      `INSERT INTO audit_log(ts, workspace_id, actor_id, action, entity_type, entity_id, payload_json, payload_hash, prev_hash, hash)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      row.ts,
      row.workspace_id,
      row.actor_id,
      row.action,
      row.entity_type,
      row.entity_id,
      row.payload_json,
      row.payload_hash,
      row.prev_hash,
      row.hash,
    );
    return { ...row, seq: Number(result.lastInsertRowid) };
  }

  listAuditEntries(
    workspaceId: string,
    options: { limit?: number; afterSeq?: number } = {},
  ): AuditLogRow[] {
    const clauses = ['workspace_id = ?'];
    const params: SQLInputValue[] = [workspaceId];
    if (options.afterSeq !== undefined) {
      clauses.push('seq > ?');
      params.push(options.afterSeq);
    }
    let sql = `SELECT * FROM audit_log WHERE ${clauses.join(' AND ')} ORDER BY seq DESC`;
    if (options.limit !== undefined) {
      sql += ' LIMIT ?';
      params.push(options.limit);
    }
    return this.db.all(sql, ...params).map(mapAuditEntry);
  }

  listAllAuditEntries(): AuditLogRow[] {
    return this.db.all('SELECT * FROM audit_log ORDER BY seq ASC').map(mapAuditEntry);
  }

  getProjectById(id: string): ProjectRow | null {
    const row = this.db.get('SELECT * FROM projects WHERE id = ?', id);
    return row ? mapProject(row) : null;
  }

  getProjectByCanonicalName(workspaceId: string, canonicalName: string): ProjectRow | null {
    const row = this.db.get(
      'SELECT * FROM projects WHERE workspace_id = ? AND canonical_name = ?',
      workspaceId,
      canonicalName,
    );
    return row ? mapProject(row) : null;
  }

  getProjectByAlias(workspaceId: string, kind: ProjectAliasKind, hash: string): ProjectRow | null {
    const row = this.db.get(
      `SELECT p.* FROM project_aliases a
       JOIN projects p ON p.id = a.project_id
       WHERE a.workspace_id = ? AND a.kind = ? AND a.alias_hash = ?`,
      workspaceId,
      kind,
      hash,
    );
    return row ? mapProject(row) : null;
  }

  insertProject(row: ProjectRow): void {
    this.db.run(
      'INSERT INTO projects(id, workspace_id, canonical_name, created_at, archived_at) VALUES (?, ?, ?, ?, ?)',
      row.id,
      row.workspace_id,
      row.canonical_name,
      row.created_at,
      row.archived_at,
    );
  }

  listProjects(workspaceId: string): Array<ProjectRow & { observation_count: number }> {
    return this.db
      .all(
        `SELECT p.*, (
           SELECT COUNT(*) FROM observations o
           WHERE o.project_id = p.id AND o.workspace_id = p.workspace_id AND o.deleted_at IS NULL
         ) AS observation_count
         FROM projects p
         WHERE p.workspace_id = ?
         ORDER BY p.canonical_name ASC`,
        workspaceId,
      )
      .map((row) => ({ ...mapProject(row), observation_count: integer(row.observation_count) }));
  }

  updateProject(row: ProjectRow): void {
    this.db.run(
      'UPDATE projects SET canonical_name = ?, archived_at = ? WHERE id = ? AND workspace_id = ?',
      row.canonical_name,
      row.archived_at,
      row.id,
      row.workspace_id,
    );
  }

  hardDeleteProject(workspaceId: string, id: string): number {
    return this.db.run(
      'DELETE FROM projects WHERE workspace_id = ? AND id = ?',
      workspaceId,
      id,
    ).changes;
  }

  addProjectAlias(row: ProjectAliasRow): 'added' | 'exists_same' | 'conflict' {
    return this.transaction(() => {
      const existing = this.db.get(
        'SELECT project_id FROM project_aliases WHERE workspace_id = ? AND kind = ? AND alias_hash = ?',
        row.workspace_id,
        row.kind,
        row.alias_hash,
      );
      if (existing) {
        return text(existing.project_id) === row.project_id ? 'exists_same' : 'conflict';
      }
      this.db.run(
        'INSERT INTO project_aliases(workspace_id, project_id, kind, alias, alias_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        row.workspace_id,
        row.project_id,
        row.kind,
        row.alias,
        row.alias_hash,
        row.created_at,
      );
      return 'added';
    });
  }

  removeProjectAlias(projectId: string, kind: ProjectAliasKind, aliasHashValue: string): number {
    return this.db.run(
      'DELETE FROM project_aliases WHERE project_id = ? AND kind = ? AND alias_hash = ?',
      projectId,
      kind,
      aliasHashValue,
    ).changes;
  }

  listProjectAliases(projectId: string): ProjectAliasRow[] {
    return this.db
      .all('SELECT * FROM project_aliases WHERE project_id = ? ORDER BY kind ASC, alias ASC', projectId)
      .map(mapProjectAlias);
  }

  listProjectObservations(workspaceId: string, projectId: string): ObservationRow[] {
    return this.db
      .all(
        'SELECT * FROM observations WHERE workspace_id = ? AND project_id = ? ORDER BY created_at ASC, id ASC',
        workspaceId,
        projectId,
      )
      .map(mapObservation);
  }

  listProjectSkills(workspaceId: string, projectId: string): SkillRow[] {
    return this.db
      .all(
        'SELECT * FROM skills WHERE workspace_id = ? AND project_id = ? ORDER BY created_at ASC, id ASC',
        workspaceId,
        projectId,
      )
      .map(mapSkill);
  }

  listProjectContextsAll(workspaceId: string, projectId: string): ProjectContextRow[] {
    return this.db
      .all(
        'SELECT * FROM project_contexts WHERE workspace_id = ? AND project_id = ? ORDER BY created_at ASC, id ASC',
        workspaceId,
        projectId,
      )
      .map(mapProjectContext);
  }

  listProjectDecisionRulesAll(workspaceId: string, projectId: string): DecisionRuleRow[] {
    return this.db
      .all(
        'SELECT * FROM decision_rules WHERE workspace_id = ? AND project_id = ? ORDER BY created_at ASC, id ASC',
        workspaceId,
        projectId,
      )
      .map(mapDecisionRule);
  }

  listProjectPromptsAll(workspaceId: string, projectId: string): PromptRow[] {
    return this.db
      .all(
        'SELECT * FROM prompts WHERE workspace_id = ? AND project_id = ? ORDER BY created_at ASC, id ASC',
        workspaceId,
        projectId,
      )
      .map(mapPrompt);
  }

  insertObservation(row: ObservationRow): void {
    this.db.run(
      `INSERT INTO observations(
        id, workspace_id, project_id, session_id, type, title, content, content_hash, norm_hash,
        topic_key, scope, status, author_id, origin, language, revision, revision_count,
        duplicate_count, last_seen_at, pinned_local, pinned_at, pinned_by, review_after,
        last_confirmed_at, created_at, updated_at, deleted_at, tags, truncation_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      row.id,
      row.workspace_id,
      row.project_id,
      row.session_id,
      row.type,
      row.title,
      row.content,
      row.content_hash,
      row.norm_hash,
      row.topic_key,
      row.scope,
      row.status,
      row.author_id,
      row.origin,
      row.language,
      row.revision,
      row.revision_count,
      row.duplicate_count,
      row.last_seen_at,
      row.pinned_local,
      row.pinned_at,
      row.pinned_by,
      row.review_after,
      row.last_confirmed_at,
      row.created_at,
      row.updated_at,
      row.deleted_at,
      row.tags,
      row.truncation_json,
    );
  }

  updateObservation(row: ObservationRow): void {
    this.db.run(
      `UPDATE observations SET
        session_id = ?, type = ?, title = ?, content = ?, content_hash = ?, norm_hash = ?,
        topic_key = ?, scope = ?, status = ?, author_id = ?, origin = ?, language = ?,
        revision = ?, revision_count = ?, duplicate_count = ?, last_seen_at = ?,
        pinned_local = ?, pinned_at = ?, pinned_by = ?, review_after = ?, last_confirmed_at = ?, updated_at = ?,
        deleted_at = ?, truncation_json = ?
      WHERE id = ? AND workspace_id = ?`,
      row.session_id,
      row.type,
      row.title,
      row.content,
      row.content_hash,
      row.norm_hash,
      row.topic_key,
      row.scope,
      row.status,
      row.author_id,
      row.origin,
      row.language,
      row.revision,
      row.revision_count,
      row.duplicate_count,
      row.last_seen_at,
      row.pinned_local,
      row.pinned_at,
      row.pinned_by,
      row.review_after,
      row.last_confirmed_at,
      row.updated_at,
      row.deleted_at,
      row.truncation_json,
      row.id,
      row.workspace_id,
    );
  }

  getObservation(workspaceId: string, id: string): ObservationRow | null {
    const row = this.db.get(
      'SELECT * FROM observations WHERE workspace_id = ? AND id = ?',
      workspaceId,
      id,
    );
    return row ? mapObservation(row) : null;
  }

  findLivingByTopicKey(
    workspaceId: string,
    projectId: string,
    scope: Scope,
    topicKey: string,
  ): ObservationRow | null {
    const row = this.db.get(
      `SELECT * FROM observations
       WHERE workspace_id = ? AND project_id = ? AND scope = ? AND topic_key = ? AND deleted_at IS NULL
       ORDER BY updated_at DESC, id DESC LIMIT 1`,
      workspaceId,
      projectId,
      scope,
      topicKey,
    );
    return row ? mapObservation(row) : null;
  }

  findDedupeCandidate(
    workspaceId: string,
    projectId: string,
    scope: Scope,
    type: ObservationType,
    title: string,
    normHashValue: string,
    sinceIso: string,
  ): ObservationRow | null {
    const row = this.db.get(
      `SELECT * FROM observations
       WHERE workspace_id = ? AND project_id = ? AND scope = ? AND type = ? AND title = ?
         AND norm_hash = ? AND last_seen_at >= ? AND deleted_at IS NULL
       ORDER BY last_seen_at DESC, id DESC LIMIT 1`,
      workspaceId,
      projectId,
      scope,
      type,
      title,
      normHashValue,
      sinceIso,
    );
    return row ? mapObservation(row) : null;
  }

  findObservationIdsByPrefix(workspaceId: string, rawPrefix: string): string[] {
    const cleaned = rawPrefix.trim().replace(/^obs_/, '');
    if (!cleaned) return [];
    const escaped = escapeLike(cleaned);
    return this.db
      .all(
        `SELECT id FROM observations
         WHERE workspace_id = ? AND id LIKE ? ESCAPE '\\'
         ORDER BY id ASC LIMIT 100`,
        workspaceId,
        `obs_${escaped}%`,
      )
      .map((row) => text(row.id));
  }

  hardDeleteObservation(workspaceId: string, id: string): number {
    const result = this.db.run(
      'DELETE FROM observations WHERE workspace_id = ? AND id = ?',
      workspaceId,
      id,
    );
    return result.changes;
  }

  queryObservations(
    filter: ObservationFilter,
    options: ObservationQueryOptions = {},
  ): ObservationRow[] {
    const built = buildFilter(filter, options);
    const order = ORDER_SQL[options.orderBy ?? 'updated_desc'];
    let sql = `SELECT o.* FROM observations o WHERE ${built.clauses.join(' AND ')} ORDER BY ${order}`;
    const params: SQLInputValue[] = [...built.params];
    if (options.limit !== undefined) {
      sql += ' LIMIT ?';
      params.push(options.limit);
      if (options.offset !== undefined && options.offset > 0) {
        sql += ' OFFSET ?';
        params.push(options.offset);
      }
    } else if (options.offset !== undefined && options.offset > 0) {
      sql += ' LIMIT -1 OFFSET ?';
      params.push(options.offset);
    }
    return this.db.all(sql, ...params).map(mapObservation);
  }

  countObservations(filter: ObservationFilter): number {
    const built = buildFilter(filter);
    const row = this.db.get(
      `SELECT COUNT(*) AS count FROM observations o WHERE ${built.clauses.join(' AND ')}`,
      ...built.params,
    );
    return integer(row?.count);
  }

  sumObservationTextBytes(filter: ObservationFilter): number {
    const built = buildFilter(filter);
    const row = this.db.get(
      `SELECT COALESCE(SUM(COALESCE(LENGTH(CAST(o.title AS BLOB)), 0) + 1 + COALESCE(LENGTH(CAST(o.content AS BLOB)), 0)), 0) AS bytes
       FROM observations o WHERE ${built.clauses.join(' AND ')}`,
      ...built.params,
    );
    return integer(row?.bytes);
  }

  searchFts(
    filter: ObservationFilter,
    ftsMatch: string,
    limit: number,
  ): RankedObservationRow[] {
    const built = buildFilter(filter);
    const rowSql = `SELECT o.*, bm25(observation_fts) AS rank_score
      FROM observation_fts
      JOIN observations o ON o.rowid = observation_fts.rowid
      WHERE observation_fts MATCH ? AND ${built.clauses.join(' AND ')}
      ORDER BY rank_score ASC
      LIMIT ?`;
    return this.db
      .all(rowSql, ftsMatch, ...built.params, limit)
      .map((row) => ({ ...mapObservation(row), rank_score: Number(row.rank_score ?? 0) }));
  }

  searchFtsUnranked(
    filter: ObservationFilter,
    ftsMatch: string,
    limit: number,
  ): ObservationRow[] {
    const built = buildFilter(filter);
    const sql = `SELECT o.*
      FROM observation_fts
      JOIN observations o ON o.rowid = observation_fts.rowid
      WHERE observation_fts MATCH ? AND ${built.clauses.join(' AND ')}
      LIMIT ?`;
    return this.db.all(sql, ftsMatch, ...built.params, limit).map(mapObservation);
  }

  listForLike(
    filter: ObservationFilter,
    terms: readonly string[],
    limit: number,
  ): ObservationRow[] {
    if (terms.length === 0) return [];
    const built = buildFilter(filter);
    const termClauses: string[] = [];
    const params: SQLInputValue[] = [...built.params];
    for (const term of terms) {
      const normalizedTerm = normalizeForMatch(term);
      if (!normalizedTerm) continue;
      const pattern = `%${escapeLike(normalizedTerm)}%`;
      termClauses.push(
        "(memorium_norm(o.title) LIKE ? ESCAPE '\\' OR memorium_norm(o.content) LIKE ? ESCAPE '\\' OR memorium_norm(o.type) LIKE ? ESCAPE '\\' OR memorium_norm(COALESCE(o.topic_key, '')) LIKE ? ESCAPE '\\' OR memorium_norm(o.tags) LIKE ? ESCAPE '\\')",
      );
      params.push(pattern, pattern, pattern, pattern, pattern);
    }
    if (termClauses.length === 0) return [];
    const sql = `SELECT o.* FROM observations o
      WHERE ${built.clauses.join(' AND ')} AND (${termClauses.join(' OR ')})
      ORDER BY o.updated_at DESC, o.id DESC
      LIMIT ?`;
    params.push(limit);
    return this.db.all(sql, ...params).map(mapObservation);
  }

  insertObservationVersion(row: ObservationVersionRow): void {
    this.db.run(
      `INSERT INTO observation_versions(observation_id, revision, title, content, changed_by, change_reason, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      row.observation_id,
      row.revision,
      row.title,
      row.content,
      row.changed_by,
      row.change_reason,
      row.created_at,
    );
  }

  listObservationVersions(
    observationId: string,
    options: { limit?: number; maxRevisionExclusive?: number } = {},
  ): ObservationVersionRow[] {
    const clauses = ['observation_id = ?'];
    const params: SQLInputValue[] = [observationId];
    if (options.maxRevisionExclusive !== undefined) {
      clauses.push('revision < ?');
      params.push(options.maxRevisionExclusive);
    }
    let sql = `SELECT * FROM observation_versions WHERE ${clauses.join(' AND ')} ORDER BY revision DESC`;
    if (options.limit !== undefined) {
      sql += ' LIMIT ?';
      params.push(options.limit);
    }
    return this.db.all(sql, ...params).map(mapVersion);
  }

  listAllObservationVersions(observationId: string): ObservationVersionRow[] {
    return this.db
      .all(
        'SELECT * FROM observation_versions WHERE observation_id = ? ORDER BY revision ASC',
        observationId,
      )
      .map(mapVersion);
  }

  countObservationVersions(observationId: string): number {
    const row = this.db.get(
      'SELECT COUNT(*) AS count FROM observation_versions WHERE observation_id = ?',
      observationId,
    );
    return integer(row?.count);
  }

  setObservationTags(
    workspaceId: string,
    observationId: string,
    tags: readonly string[],
    now: string,
  ): void {
    const uniqueSorted = [...new Set(tags)].sort();
    this.transaction(() => {
      for (const tag of uniqueSorted) {
        this.db.run(
          'INSERT INTO tags(workspace_id, name, created_at) VALUES (?, ?, ?) ON CONFLICT(workspace_id, name) DO NOTHING',
          workspaceId,
          tag,
          now,
        );
      }
      this.db.run('DELETE FROM observation_tags WHERE observation_id = ?', observationId);
      for (const tag of uniqueSorted) {
        this.db.run(
          'INSERT INTO observation_tags(observation_id, workspace_id, tag) VALUES (?, ?, ?)',
          observationId,
          workspaceId,
          tag,
        );
      }
      this.db.run(
        'UPDATE observations SET tags = ? WHERE id = ? AND workspace_id = ?',
        uniqueSorted.join(' '),
        observationId,
        workspaceId,
      );
    });
  }

  insertTagIgnore(row: TagRow): void {
    this.db.run(
      'INSERT INTO tags(workspace_id, name, created_at) VALUES (?, ?, ?) ON CONFLICT(workspace_id, name) DO NOTHING',
      row.workspace_id,
      row.name,
      row.created_at,
    );
  }

  listTags(workspaceId: string): TagRow[] {
    return this.db
      .all('SELECT * FROM tags WHERE workspace_id = ? ORDER BY name ASC', workspaceId)
      .map(mapTag);
  }

  listAllObservationTags(workspaceId: string): ObservationTagRow[] {
    return this.db
      .all(
        'SELECT observation_id, workspace_id, tag FROM observation_tags WHERE workspace_id = ? ORDER BY observation_id ASC, tag ASC',
        workspaceId,
      )
      .map(mapObservationTag);
  }

  insertSession(
    row: SessionRow & { parent_session_id?: string | null; root_session_id?: string | null },
  ): void {
    this.db.run(
      `INSERT INTO sessions(id, workspace_id, project_id, host, agent, directory, started_at, ended_at, summary_observation_id, status, runtime_lease_expires_at, parent_session_id, root_session_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      row.id,
      row.workspace_id,
      row.project_id,
      row.host,
      row.agent,
      row.directory,
      row.started_at,
      row.ended_at,
      row.summary_observation_id,
      row.status,
      row.runtime_lease_expires_at,
      row.parent_session_id ?? null,
      row.root_session_id ?? null,
    );
  }

  listSessions(workspaceId: string): SessionRow[] {
    return this.db
      .all('SELECT * FROM sessions WHERE workspace_id = ? ORDER BY started_at ASC, id ASC', workspaceId)
      .map(mapSession);
  }

  listSessionRecords(workspaceId: string, projectId?: string | null): SessionRecord[] {
    if (projectId !== undefined) {
      return this.db
        .all(
          'SELECT * FROM sessions WHERE workspace_id = ? AND project_id IS ? ORDER BY started_at DESC, id DESC',
          workspaceId,
          projectId,
        )
        .map(mapSessionRecord);
    }
    return this.db
      .all(
        'SELECT * FROM sessions WHERE workspace_id = ? ORDER BY started_at DESC, id DESC',
        workspaceId,
      )
      .map(mapSessionRecord);
  }

  getSession(workspaceId: string, id: string): SessionRecord | null {
    const row = this.db.get(
      'SELECT * FROM sessions WHERE workspace_id = ? AND id = ?',
      workspaceId,
      id,
    );
    return row ? mapSessionRecord(row) : null;
  }

  updateSession(row: SessionRecord): void {
    this.db.run(
      `UPDATE sessions
       SET project_id = ?, host = ?, agent = ?, directory = ?, ended_at = ?, summary_observation_id = ?, status = ?, runtime_lease_expires_at = ?, parent_session_id = ?, root_session_id = ?
       WHERE workspace_id = ? AND id = ?`,
      row.project_id,
      row.host,
      row.agent,
      row.directory,
      row.ended_at,
      row.summary_observation_id,
      row.status,
      row.runtime_lease_expires_at,
      row.parent_session_id,
      row.root_session_id,
      row.workspace_id,
      row.id,
    );
  }

  findLatestSession(workspaceId: string, projectId?: string | null): SessionRecord | null {
    const row =
      projectId === undefined
        ? this.db.get(
            'SELECT * FROM sessions WHERE workspace_id = ? ORDER BY started_at DESC, id DESC LIMIT 1',
            workspaceId,
          )
        : this.db.get(
            'SELECT * FROM sessions WHERE workspace_id = ? AND project_id IS ? ORDER BY started_at DESC, id DESC LIMIT 1',
            workspaceId,
            projectId,
          );
    return row ? mapSessionRecord(row) : null;
  }

  insertSessionFinalization(row: SessionFinalizationRow): void {
    this.db.run(
      `INSERT INTO session_finalizations(session_id, workspace_id, summary_observation_id, summary_mutation_id, summary_hash, finalized_at, summary_json)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      row.session_id,
      row.workspace_id,
      row.summary_observation_id,
      row.summary_mutation_id,
      row.summary_hash,
      row.finalized_at,
      row.summary_json,
    );
  }

  getSessionFinalization(workspaceId: string, sessionId: string): SessionFinalizationRow | null {
    const row = this.db.get(
      'SELECT * FROM session_finalizations WHERE workspace_id = ? AND session_id = ?',
      workspaceId,
      sessionId,
    );
    return row ? mapSessionFinalization(row) : null;
  }

  getIdempotencyRecord(
    workspaceId: string,
    op: string,
    clientRequestId: string,
  ): IdempotencyRecord | null {
    const row = this.db.get(
      'SELECT * FROM idempotency_records WHERE workspace_id = ? AND op = ? AND client_request_id = ?',
      workspaceId,
      op,
      clientRequestId,
    );
    return row ? mapIdempotency(row) : null;
  }

  insertIdempotencyRecord(row: IdempotencyRecord): void {
    this.db.run(
      'INSERT INTO idempotency_records(workspace_id, op, client_request_id, result_json, created_at) VALUES (?, ?, ?, ?, ?)',
      row.workspace_id,
      row.op,
      row.client_request_id,
      row.result_json,
      row.created_at,
    );
  }

  countLedgerEventsByType(workspaceId: string): Array<{ eventType: string; count: number }> {
    return this.db
      .all(
        'SELECT event_type, COUNT(*) AS count FROM ledger_events WHERE workspace_id = ? GROUP BY event_type ORDER BY event_type ASC',
        workspaceId,
      )
      .map((row) => ({ eventType: text(row.event_type), count: integer(row.count) }));
  }

  insertRelation(row: RelationRow): void {
    this.db.run(
      `INSERT INTO relations(id, workspace_id, source_observation_id, target_observation_id, relation, status, confidence, reason, evidence, marked_by, created_at, updated_at, judgment_id, detection_source, score)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      row.id,
      row.workspace_id,
      row.source_observation_id,
      row.target_observation_id,
      row.relation,
      row.status,
      row.confidence,
      row.reason,
      row.evidence,
      row.marked_by,
      row.created_at,
      row.updated_at,
      row.judgment_id,
      row.detection_source,
      row.score,
    );
  }

  updateRelation(row: RelationRow): void {
    this.db.run(
      `UPDATE relations SET source_observation_id = ?, target_observation_id = ?, relation = ?, status = ?, confidence = ?, reason = ?, evidence = ?, marked_by = ?, updated_at = ?, judgment_id = ?, detection_source = ?, score = ?
       WHERE workspace_id = ? AND id = ?`,
      row.source_observation_id,
      row.target_observation_id,
      row.relation,
      row.status,
      row.confidence,
      row.reason,
      row.evidence,
      row.marked_by,
      row.updated_at,
      row.judgment_id,
      row.detection_source,
      row.score,
      row.workspace_id,
      row.id,
    );
  }

  getRelation(workspaceId: string, id: string): RelationRow | null {
    const row = this.db.get(
      'SELECT * FROM relations WHERE workspace_id = ? AND id = ?',
      workspaceId,
      id,
    );
    return row ? mapRelation(row) : null;
  }

  findRelationByJudgmentId(workspaceId: string, judgmentId: string): RelationRow | null {
    const row = this.db.get(
      'SELECT * FROM relations WHERE workspace_id = ? AND judgment_id = ? ORDER BY created_at ASC LIMIT 1',
      workspaceId,
      judgmentId,
    );
    return row ? mapRelation(row) : null;
  }

  findRelationBetween(
    workspaceId: string,
    sourceObservationId: string,
    targetObservationId: string,
  ): RelationRow | null {
    const row = this.db.get(
      `SELECT * FROM relations
       WHERE workspace_id = ?
         AND ((source_observation_id = ? AND target_observation_id = ?) OR (source_observation_id = ? AND target_observation_id = ?))
       ORDER BY CASE WHEN status = 'judged' THEN 0 ELSE 1 END, updated_at DESC, created_at DESC
       LIMIT 1`,
      workspaceId,
      sourceObservationId,
      targetObservationId,
      targetObservationId,
      sourceObservationId,
    );
    return row ? mapRelation(row) : null;
  }

  listRelations(workspaceId: string): RelationRow[] {
    return this.db
      .all('SELECT * FROM relations WHERE workspace_id = ? ORDER BY created_at ASC, id ASC', workspaceId)
      .map(mapRelation);
  }

  listSessionObservations(workspaceId: string, sessionId: string): ObservationRow[] {
    return this.db
      .all(
        `SELECT * FROM observations
         WHERE workspace_id = ? AND session_id = ? AND deleted_at IS NULL
         ORDER BY created_at ASC, id ASC`,
        workspaceId,
        sessionId,
      )
      .map(mapObservation);
  }

  listRelationsForObservation(workspaceId: string, observationId: string): RelationRow[] {
    return this.db
      .all(
        `SELECT * FROM relations
         WHERE workspace_id = ? AND (source_observation_id = ? OR target_observation_id = ?)
         ORDER BY created_at ASC, id ASC`,
        workspaceId,
        observationId,
        observationId,
      )
      .map(mapRelation);
  }

  listProjectContexts(
    workspaceId: string,
    filter: { projectId?: string | null; status?: ProjectContextRow['status']; scope?: ProjectContextRow['scope'] } = {},
  ): ProjectContextRow[] {
    const clauses = ['workspace_id = ?', 'deleted_at IS NULL'];
    const params: SQLInputValue[] = [workspaceId];
    if (filter.projectId !== undefined) {
      if (filter.projectId === null) clauses.push('project_id IS NULL');
      else {
        clauses.push('project_id = ?');
        params.push(filter.projectId);
      }
    }
    if (filter.status !== undefined) {
      clauses.push('status = ?');
      params.push(filter.status);
    }
    if (filter.scope !== undefined) {
      clauses.push('scope = ?');
      params.push(filter.scope);
    }
    return this.db
      .all(
        `SELECT * FROM project_contexts WHERE ${clauses.join(' AND ')} ORDER BY updated_at DESC, id ASC`,
        ...params,
      )
      .map(mapProjectContext);
  }

  getProjectContext(workspaceId: string, id: string): ProjectContextRow | null {
    const row = this.db.get(
      'SELECT * FROM project_contexts WHERE workspace_id = ? AND id = ? AND deleted_at IS NULL',
      workspaceId,
      id,
    );
    return row ? mapProjectContext(row) : null;
  }

  findLiveProjectContext(
    workspaceId: string,
    projectId: string | null,
    scope: ProjectContextRow['scope'],
  ): ProjectContextRow | null {
    const row = this.db.get(
      `SELECT * FROM project_contexts
       WHERE workspace_id = ? AND deleted_at IS NULL AND scope = ?
         AND ((project_id IS NULL AND ? IS NULL) OR project_id = ?)
       ORDER BY updated_at DESC LIMIT 1`,
      workspaceId,
      scope,
      projectId,
      projectId,
    );
    return row ? mapProjectContext(row) : null;
  }

  insertProjectContext(row: ProjectContextRow): void {
    this.db.run(
      `INSERT INTO project_contexts(id, workspace_id, project_id, name, version, goals_json, conventions_json, constraints_json, references_json, scope, status, author_id, approved_by, approved_at, updated_by, created_at, updated_at, deleted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      row.id,
      row.workspace_id,
      row.project_id,
      row.name,
      row.version,
      row.goals_json,
      row.conventions_json,
      row.constraints_json,
      row.references_json,
      row.scope,
      row.status,
      row.author_id,
      row.approved_by,
      row.approved_at,
      row.updated_by,
      row.created_at,
      row.updated_at,
      row.deleted_at,
    );
  }

  updateProjectContext(row: ProjectContextRow): void {
    this.db.run(
      `UPDATE project_contexts SET name = ?, version = ?, goals_json = ?, conventions_json = ?, constraints_json = ?, references_json = ?, scope = ?, status = ?, approved_by = ?, approved_at = ?, updated_by = ?, updated_at = ?, deleted_at = ?
       WHERE workspace_id = ? AND id = ?`,
      row.name,
      row.version,
      row.goals_json,
      row.conventions_json,
      row.constraints_json,
      row.references_json,
      row.scope,
      row.status,
      row.approved_by,
      row.approved_at,
      row.updated_by,
      row.updated_at,
      row.deleted_at,
      row.workspace_id,
      row.id,
    );
  }

  insertProjectContextVersion(row: ProjectContextVersionRow): void {
    this.db.run(
      `INSERT INTO project_context_versions(context_id, version, snapshot_json, changed_by, reason, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      row.context_id,
      row.version,
      row.snapshot_json,
      row.changed_by,
      row.reason,
      row.created_at,
    );
  }

  listProjectContextVersions(contextId: string, limit = 50): ProjectContextVersionRow[] {
    return this.db
      .all(
        'SELECT * FROM project_context_versions WHERE context_id = ? ORDER BY version DESC LIMIT ?',
        contextId,
        limit,
      )
      .map(mapProjectContextVersion);
  }

  insertDecisionRule(row: DecisionRuleRow): void {
    this.db.run(
      `INSERT INTO decision_rules(id, workspace_id, project_id, if_text, if_tags_json, then_text, action, priority, skill_id, status, author_id, approved_by, approved_at, reason, created_at, updated_at, deleted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      row.id,
      row.workspace_id,
      row.project_id,
      row.if_text,
      row.if_tags_json,
      row.then_text,
      row.action,
      row.priority,
      row.skill_id,
      row.status,
      row.author_id,
      row.approved_by,
      row.approved_at,
      row.reason,
      row.created_at,
      row.updated_at,
      row.deleted_at,
    );
  }

  updateDecisionRule(row: DecisionRuleRow): void {
    this.db.run(
      `UPDATE decision_rules SET if_text = ?, if_tags_json = ?, then_text = ?, action = ?, priority = ?, skill_id = ?, status = ?, approved_by = ?, approved_at = ?, reason = ?, updated_at = ?, deleted_at = ?
       WHERE workspace_id = ? AND id = ?`,
      row.if_text,
      row.if_tags_json,
      row.then_text,
      row.action,
      row.priority,
      row.skill_id,
      row.status,
      row.approved_by,
      row.approved_at,
      row.reason,
      row.updated_at,
      row.deleted_at,
      row.workspace_id,
      row.id,
    );
  }

  getDecisionRule(workspaceId: string, id: string): DecisionRuleRow | null {
    const row = this.db.get(
      'SELECT * FROM decision_rules WHERE workspace_id = ? AND id = ? AND deleted_at IS NULL',
      workspaceId,
      id,
    );
    return row ? mapDecisionRule(row) : null;
  }

  listDecisionRules(
    workspaceId: string,
    filter: {
      projectId?: string | null;
      includeWorkspaceWide?: boolean;
      status?: DecisionRuleRow['status'];
      limit?: number;
    } = {},
  ): DecisionRuleRow[] {
    const clauses = ['workspace_id = ?', 'deleted_at IS NULL'];
    const params: SQLInputValue[] = [workspaceId];
    if (filter.status !== undefined) {
      clauses.push('status = ?');
      params.push(filter.status);
    }
    if (filter.projectId !== undefined) {
      if (filter.projectId === null) {
        clauses.push('project_id IS NULL');
      } else if (filter.includeWorkspaceWide === true) {
        clauses.push('(project_id = ? OR project_id IS NULL)');
        params.push(filter.projectId);
      } else {
        clauses.push('project_id = ?');
        params.push(filter.projectId);
      }
    }
    return this.db
      .all(
        `SELECT * FROM decision_rules WHERE ${clauses.join(' AND ')}
         ORDER BY priority DESC, created_at ASC, id ASC LIMIT ?`,
        ...params,
        Math.min(Math.max(filter.limit ?? 500, 1), 2000),
      )
      .map(mapDecisionRule);
  }

  insertDecisionJournal(row: DecisionJournalRow): void {
    this.db.run(
      `INSERT INTO decision_journal(id, workspace_id, project_id, rule_id, situation_hash, branch, outcome, session_id, actor_id, metadata_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      row.id,
      row.workspace_id,
      row.project_id,
      row.rule_id,
      row.situation_hash,
      row.branch,
      row.outcome,
      row.session_id,
      row.actor_id,
      row.metadata_json,
      row.created_at,
    );
  }

  listDecisionJournal(
    workspaceId: string,
    filter: { ruleId?: string; limit?: number } = {},
  ): DecisionJournalRow[] {
    const clauses = ['workspace_id = ?'];
    const params: SQLInputValue[] = [workspaceId];
    if (filter.ruleId !== undefined) {
      clauses.push('rule_id = ?');
      params.push(filter.ruleId);
    }
    return this.db
      .all(
        `SELECT * FROM decision_journal WHERE ${clauses.join(' AND ')} ORDER BY created_at DESC, id DESC LIMIT ?`,
        ...params,
        Math.min(Math.max(filter.limit ?? 100, 1), 1000),
      )
      .map(mapDecisionJournal);
  }

  upsertObservationEmbedding(row: ObservationEmbeddingRow): void {
    this.db.run(
      `INSERT INTO observation_embeddings(observation_id, workspace_id, model, dimensions, vector, content_hash, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(observation_id, model) DO UPDATE SET
         dimensions = excluded.dimensions,
         vector = excluded.vector,
         content_hash = excluded.content_hash,
         updated_at = excluded.updated_at`,
      row.observation_id,
      row.workspace_id,
      row.model,
      row.dimensions,
      row.vector,
      row.content_hash,
      row.created_at,
      row.updated_at,
    );
  }

  getObservationEmbedding(
    workspaceId: string,
    observationId: string,
    model: string,
  ): ObservationEmbeddingRow | null {
    const row = this.db.get(
      'SELECT * FROM observation_embeddings WHERE workspace_id = ? AND observation_id = ? AND model = ?',
      workspaceId,
      observationId,
      model,
    );
    return row ? mapObservationEmbedding(row) : null;
  }

  listObservationEmbeddings(workspaceId: string, model: string): ObservationEmbeddingRow[] {
    return this.db
      .all(
        'SELECT * FROM observation_embeddings WHERE workspace_id = ? AND model = ? ORDER BY observation_id ASC',
        workspaceId,
        model,
      )
      .map(mapObservationEmbedding);
  }

  deleteObservationEmbeddingsExcept(
    workspaceId: string,
    model: string,
    observationIds: readonly string[],
  ): number {
    if (observationIds.length === 0) {
      return this.db.run(
        'DELETE FROM observation_embeddings WHERE workspace_id = ? AND model = ?',
        workspaceId,
        model,
      ).changes;
    }
    const placeholders = observationIds.map(() => '?').join(', ');
    return this.db.run(
      `DELETE FROM observation_embeddings WHERE workspace_id = ? AND model = ? AND observation_id NOT IN (${placeholders})`,
      workspaceId,
      model,
      ...observationIds,
    ).changes;
  }

  insertConsolidation(row: MemoryConsolidationRow): void {
    this.db.run(
      `INSERT INTO memory_consolidations(id, workspace_id, project_id, source_observation_id, target_observation_id, plan_json, fingerprint, status, owner_source, owner_target, source_revision, target_revision, actor_id, created_at, confirmed_at, completed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      row.id,
      row.workspace_id,
      row.project_id,
      row.source_observation_id,
      row.target_observation_id,
      row.plan_json,
      row.fingerprint,
      row.status,
      row.owner_source,
      row.owner_target,
      row.source_revision,
      row.target_revision,
      row.actor_id,
      row.created_at,
      row.confirmed_at,
      row.completed_at,
    );
  }

  updateConsolidation(row: MemoryConsolidationRow): void {
    this.db.run(
      `UPDATE memory_consolidations SET status = ?, plan_json = ?, confirmed_at = ?, completed_at = ?
       WHERE workspace_id = ? AND id = ?`,
      row.status,
      row.plan_json,
      row.confirmed_at,
      row.completed_at,
      row.workspace_id,
      row.id,
    );
  }

  getConsolidation(workspaceId: string, id: string): MemoryConsolidationRow | null {
    const row = this.db.get(
      'SELECT * FROM memory_consolidations WHERE workspace_id = ? AND id = ?',
      workspaceId,
      id,
    );
    return row ? mapConsolidation(row) : null;
  }

  findConsolidationByFingerprint(
    workspaceId: string,
    fingerprint: string,
  ): MemoryConsolidationRow | null {
    const row = this.db.get(
      'SELECT * FROM memory_consolidations WHERE workspace_id = ? AND fingerprint = ? ORDER BY created_at DESC LIMIT 1',
      workspaceId,
      fingerprint,
    );
    return row ? mapConsolidation(row) : null;
  }

  upsertVaultIndexEntry(row: VaultIndexEntryRow): void {
    this.db.run(
      `INSERT INTO vault_index_entries(workspace_id, path, content_hash, mtime_ms, size_bytes, frontmatter_json, headings_json, wikilinks_json, content_text, indexed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(workspace_id, path) DO UPDATE SET
         content_hash = excluded.content_hash,
         mtime_ms = excluded.mtime_ms,
         size_bytes = excluded.size_bytes,
         frontmatter_json = excluded.frontmatter_json,
         headings_json = excluded.headings_json,
         wikilinks_json = excluded.wikilinks_json,
         content_text = excluded.content_text,
         indexed_at = excluded.indexed_at`,
      row.workspace_id,
      row.path,
      row.content_hash,
      row.mtime_ms,
      row.size_bytes,
      row.frontmatter_json,
      row.headings_json,
      row.wikilinks_json,
      row.content_text,
      row.indexed_at,
    );
  }

  getVaultIndexEntry(workspaceId: string, path: string): VaultIndexEntryRow | null {
    const row = this.db.get(
      'SELECT * FROM vault_index_entries WHERE workspace_id = ? AND path = ?',
      workspaceId,
      path,
    );
    return row ? mapVaultIndexEntry(row) : null;
  }

  listVaultIndexEntries(workspaceId: string): VaultIndexEntryRow[] {
    return this.db
      .all('SELECT * FROM vault_index_entries WHERE workspace_id = ? ORDER BY path ASC', workspaceId)
      .map(mapVaultIndexEntry);
  }

  deleteVaultIndexEntry(workspaceId: string, path: string): void {
    this.db.run(
      'DELETE FROM vault_index_entries WHERE workspace_id = ? AND path = ?',
      workspaceId,
      path,
    );
  }

  replaceVaultIndexState(row: VaultIndexStateRow): void {
    this.db.run(
      `INSERT INTO vault_index_state(workspace_id, root_hash, last_scan_at, entry_count, excluded_count, skipped_count)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(workspace_id) DO UPDATE SET
         root_hash = excluded.root_hash,
         last_scan_at = excluded.last_scan_at,
         entry_count = excluded.entry_count,
         excluded_count = excluded.excluded_count,
         skipped_count = excluded.skipped_count`,
      row.workspace_id,
      row.root_hash,
      row.last_scan_at,
      row.entry_count,
      row.excluded_count,
      row.skipped_count,
    );
  }

  getVaultIndexState(workspaceId: string): VaultIndexStateRow | null {
    const row = this.db.get(
      'SELECT * FROM vault_index_state WHERE workspace_id = ?',
      workspaceId,
    );
    return row ? mapVaultIndexState(row) : null;
  }

  insertVaultWriteback(row: VaultWritebackRow): void {
    this.db.run(
      `INSERT INTO vault_writebacks(id, workspace_id, note_path, observation_id, status, payload_json, created_at, processed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      row.id,
      row.workspace_id,
      row.note_path,
      row.observation_id,
      row.status,
      row.payload_json,
      row.created_at,
      row.processed_at,
    );
  }

  updateVaultWriteback(row: VaultWritebackRow): void {
    this.db.run(
      'UPDATE vault_writebacks SET observation_id = ?, status = ?, payload_json = ?, processed_at = ? WHERE workspace_id = ? AND id = ?',
      row.observation_id,
      row.status,
      row.payload_json,
      row.processed_at,
      row.workspace_id,
      row.id,
    );
  }

  listVaultWritebacks(
    workspaceId: string,
    filter: { status?: VaultWritebackRow['status']; limit?: number } = {},
  ): VaultWritebackRow[] {
    const clauses = ['workspace_id = ?'];
    const params: SQLInputValue[] = [workspaceId];
    if (filter.status !== undefined) {
      clauses.push('status = ?');
      params.push(filter.status);
    }
    return this.db
      .all(
        `SELECT * FROM vault_writebacks WHERE ${clauses.join(' AND ')} ORDER BY created_at DESC, id DESC LIMIT ?`,
        ...params,
        Math.min(Math.max(filter.limit ?? 100, 1), 1000),
      )
      .map(mapVaultWriteback);
  }

  insertPrompt(row: PromptRow): void {
    this.db.run(
      `INSERT INTO prompts(id, workspace_id, project_id, session_id, content, content_hash, inbox_key, created_at, deleted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      row.id,
      row.workspace_id,
      row.project_id,
      row.session_id,
      row.content,
      row.content_hash,
      row.inbox_key,
      row.created_at,
      row.deleted_at,
    );
  }

  getPromptByInboxKey(workspaceId: string, inboxKey: string): PromptRow | null {
    const row = this.db.get(
      'SELECT * FROM prompts WHERE workspace_id = ? AND inbox_key = ? AND deleted_at IS NULL',
      workspaceId,
      inboxKey,
    );
    return row ? mapPrompt(row) : null;
  }

  listPrompts(workspaceId: string, projectId?: string): PromptRow[] {
    if (projectId !== undefined) {
      return this.db
        .all(
          'SELECT * FROM prompts WHERE workspace_id = ? AND project_id = ? AND deleted_at IS NULL ORDER BY created_at ASC, id ASC',
          workspaceId,
          projectId,
        )
        .map(mapPrompt);
    }
    return this.db
      .all(
        'SELECT * FROM prompts WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY created_at ASC, id ASC',
        workspaceId,
      )
      .map(mapPrompt);
  }

  insertLedgerEvent(row: LedgerEventRow): void {
    this.db.run(
      `INSERT INTO ledger_events(id, ts, workspace_id, project_id, session_id, actor_id, host, event_type, entity_type, entity_id, query_hash, trigger, latency_ms, tokens_estimate, metadata_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      row.id,
      row.ts,
      row.workspace_id,
      row.project_id,
      row.session_id,
      row.actor_id,
      row.host,
      row.event_type,
      row.entity_type,
      row.entity_id,
      row.query_hash,
      row.trigger,
      row.latency_ms,
      row.tokens_estimate,
      row.metadata_json,
    );
  }

  listLedgerEvents(workspaceId: string, limit: number): LedgerEventRow[] {
    return this.db
      .all(
        'SELECT * FROM ledger_events WHERE workspace_id = ? ORDER BY ts DESC, id DESC LIMIT ?',
        workspaceId,
        limit,
      )
      .map(mapLedger);
  }

  listLedgerEventsBySession(workspaceId: string, sessionId: string, limit: number): LedgerEventRow[] {
    return this.db
      .all(
        'SELECT * FROM ledger_events WHERE workspace_id = ? AND session_id = ? ORDER BY ts DESC, id DESC LIMIT ?',
        workspaceId,
        sessionId,
        limit,
      )
      .map(mapLedger);
  }

  listLedgerEventsRange(workspaceId: string, sinceIso: string, untilIso?: string): LedgerEventRow[] {
    if (untilIso !== undefined) {
      return this.db
        .all(
          'SELECT * FROM ledger_events WHERE workspace_id = ? AND ts >= ? AND ts <= ? ORDER BY ts ASC, id ASC',
          workspaceId,
          sinceIso,
          untilIso,
        )
        .map(mapLedger);
    }
    return this.db
      .all(
        'SELECT * FROM ledger_events WHERE workspace_id = ? AND ts >= ? ORDER BY ts ASC, id ASC',
        workspaceId,
        sinceIso,
      )
      .map(mapLedger);
  }

  insertSkill(row: SkillRow): void {
    this.db.run(
      `INSERT INTO skills(
        id, workspace_id, project_id, slug, name, summary, scope, status, version,
        trigger_text, steps_json, checks_json, why_text, anti_patterns_json, references_json,
        tags_json, language, author_id, approved_by, approved_at, promotion_state,
        freshness_json, created_at, updated_at, deleted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      row.id,
      row.workspace_id,
      row.project_id,
      row.slug,
      row.name,
      row.summary,
      row.scope,
      row.status,
      row.version,
      row.trigger_text,
      row.steps_json,
      row.checks_json,
      row.why_text,
      row.anti_patterns_json,
      row.references_json,
      row.tags_json,
      row.language,
      row.author_id,
      row.approved_by,
      row.approved_at,
      row.promotion_state,
      row.freshness_json,
      row.created_at,
      row.updated_at,
      row.deleted_at,
    );
  }

  updateSkill(row: SkillRow): void {
    this.db.run(
      `UPDATE skills SET
        project_id = ?, slug = ?, name = ?, summary = ?, scope = ?, status = ?, version = ?,
        trigger_text = ?, steps_json = ?, checks_json = ?, why_text = ?, anti_patterns_json = ?,
        references_json = ?, tags_json = ?, language = ?, approved_by = ?, approved_at = ?,
        promotion_state = ?, freshness_json = ?, updated_at = ?, deleted_at = ?
       WHERE workspace_id = ? AND id = ?`,
      row.project_id,
      row.slug,
      row.name,
      row.summary,
      row.scope,
      row.status,
      row.version,
      row.trigger_text,
      row.steps_json,
      row.checks_json,
      row.why_text,
      row.anti_patterns_json,
      row.references_json,
      row.tags_json,
      row.language,
      row.approved_by,
      row.approved_at,
      row.promotion_state,
      row.freshness_json,
      row.updated_at,
      row.deleted_at,
      row.workspace_id,
      row.id,
    );
  }

  getSkill(workspaceId: string, id: string): SkillRow | null {
    const row = this.db.get(
      'SELECT * FROM skills WHERE workspace_id = ? AND id = ? AND deleted_at IS NULL',
      workspaceId,
      id,
    );
    return row ? mapSkill(row) : null;
  }

  getSkillBySlug(
    workspaceId: string,
    projectId: string | null,
    slug: string,
  ): SkillRow | null {
    const row = this.db.get(
      `SELECT * FROM skills
       WHERE workspace_id = ? AND COALESCE(project_id, '') = ? AND slug = ? AND deleted_at IS NULL
       ORDER BY updated_at DESC, id DESC LIMIT 1`,
      workspaceId,
      projectId ?? '',
      slug,
    );
    return row ? mapSkill(row) : null;
  }

  listSkills(workspaceId: string): SkillRow[] {
    return this.db
      .all(
        'SELECT * FROM skills WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC, id DESC',
        workspaceId,
      )
      .map(mapSkill);
  }

  findSkillIdsByPrefix(workspaceId: string, rawPrefix: string): string[] {
    const cleaned = rawPrefix.trim().replace(/^skl_/i, '').toUpperCase();
    if (!cleaned) return [];
    const escaped = escapeLike(cleaned);
    return this.db
      .all(
        `SELECT id FROM skills
         WHERE workspace_id = ? AND deleted_at IS NULL AND id LIKE ? ESCAPE '\\'
         ORDER BY id ASC LIMIT 100`,
        workspaceId,
        `skl_${escaped}%`,
      )
      .map((row) => text(row.id));
  }

  searchSkillsFts(
    workspaceId: string,
    ftsMatch: string,
    limit: number,
  ): RankedSkillRow[] {
    return this.db
      .all(
        `SELECT s.*, bm25(skills_fts) AS rank_score
         FROM skills_fts
         JOIN skills s ON s.rowid = skills_fts.rowid
         WHERE skills_fts MATCH ? AND s.workspace_id = ? AND s.deleted_at IS NULL
         ORDER BY rank_score ASC
         LIMIT ?`,
        ftsMatch,
        workspaceId,
        limit,
      )
      .map((row) => ({ ...mapSkill(row), rank_score: Number(row.rank_score ?? 0) }));
  }

  listSkillsForLike(
    workspaceId: string,
    terms: readonly string[],
    limit: number,
  ): SkillRow[] {
    if (terms.length === 0) return [];
    const clauses: string[] = [];
    const params: SQLInputValue[] = [workspaceId];
    for (const term of terms) {
      const normalized = normalizeForMatch(term);
      if (!normalized) continue;
      const pattern = `%${escapeLike(normalized)}%`;
      clauses.push(
        `(memorium_norm(s.name) LIKE ? ESCAPE '\\' OR memorium_norm(s.summary) LIKE ? ESCAPE '\\' OR memorium_norm(s.trigger_text) LIKE ? ESCAPE '\\' OR memorium_norm(s.steps_json) LIKE ? ESCAPE '\\' OR memorium_norm(s.checks_json) LIKE ? ESCAPE '\\' OR memorium_norm(s.why_text) LIKE ? ESCAPE '\\' OR memorium_norm(s.anti_patterns_json) LIKE ? ESCAPE '\\' OR memorium_norm(s.references_json) LIKE ? ESCAPE '\\' OR memorium_norm(s.tags_json) LIKE ? ESCAPE '\\')`,
      );
      params.push(pattern, pattern, pattern, pattern, pattern, pattern, pattern, pattern, pattern);
    }
    if (clauses.length === 0) return [];
    params.push(limit);
    return this.db
      .all(
        `SELECT s.* FROM skills s
         WHERE s.workspace_id = ? AND s.deleted_at IS NULL AND (${clauses.join(' OR ')})
         ORDER BY s.updated_at DESC, s.id DESC
         LIMIT ?`,
        ...params,
      )
      .map(mapSkill);
  }

  insertSkillVersion(row: SkillVersionRow): void {
    this.db.run(
      `INSERT INTO skill_versions(skill_id, version, snapshot_json, changed_by, reason, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      row.skill_id,
      row.version,
      row.snapshot_json,
      row.changed_by,
      row.reason,
      row.created_at,
    );
  }

  listSkillVersions(skillId: string, limit?: number): SkillVersionRow[] {
    if (limit !== undefined) {
      return this.db
        .all(
          'SELECT * FROM skill_versions WHERE skill_id = ? ORDER BY version DESC LIMIT ?',
          skillId,
          limit,
        )
        .map(mapSkillVersion);
    }
    return this.db
      .all('SELECT * FROM skill_versions WHERE skill_id = ? ORDER BY version DESC', skillId)
      .map(mapSkillVersion);
  }

  insertSkillOutcome(row: SkillOutcomeRow): void {
    this.db.run(
      `INSERT INTO skill_outcomes(
        id, workspace_id, skill_id, skill_version, session_id, actor_id, host,
        outcome, source, evidence, weight, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      row.id,
      row.workspace_id,
      row.skill_id,
      row.skill_version,
      row.session_id,
      row.actor_id,
      row.host,
      row.outcome,
      row.source,
      row.evidence,
      row.weight,
      row.created_at,
    );
  }

  updateSkillOutcome(row: SkillOutcomeRow): void {
    this.db.run(
      'UPDATE skill_outcomes SET evidence = ?, weight = ? WHERE workspace_id = ? AND id = ?',
      row.evidence,
      row.weight,
      row.workspace_id,
      row.id,
    );
  }

  listAllSkillOutcomes(workspaceId: string): SkillOutcomeRow[] {
    return this.db
      .all(
        'SELECT * FROM skill_outcomes WHERE workspace_id = ? ORDER BY created_at ASC, id ASC',
        workspaceId,
      )
      .map(mapSkillOutcome);
  }

  hardDeleteSkill(workspaceId: string, id: string): number {
    return this.db.run(
      'DELETE FROM skills WHERE workspace_id = ? AND id = ?',
      workspaceId,
      id,
    ).changes;
  }

  hardDeletePrompt(workspaceId: string, id: string): number {
    return this.db.run(
      'DELETE FROM prompts WHERE workspace_id = ? AND id = ?',
      workspaceId,
      id,
    ).changes;
  }

  listSkillOutcomes(workspaceId: string, skillId: string): SkillOutcomeRow[] {
    return this.db
      .all(
        'SELECT * FROM skill_outcomes WHERE workspace_id = ? AND skill_id = ? ORDER BY created_at ASC, id ASC',
        workspaceId,
        skillId,
      )
      .map(mapSkillOutcome);
  }

  insertSkillCandidate(row: SkillCandidateRow): void {
    this.db.run(
      `INSERT INTO skill_candidates(
        id, workspace_id, project_id, dedupe_key, status, evidence_json, offered_at, decided_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      row.id,
      row.workspace_id,
      row.project_id,
      row.dedupe_key,
      row.status,
      row.evidence_json,
      row.offered_at,
      row.decided_at,
    );
  }

  updateSkillCandidate(row: SkillCandidateRow): void {
    this.db.run(
      `UPDATE skill_candidates SET status = ?, evidence_json = ?, decided_at = ?
       WHERE workspace_id = ? AND id = ?`,
      row.status,
      row.evidence_json,
      row.decided_at,
      row.workspace_id,
      row.id,
    );
  }

  getSkillCandidateByDedupeKey(workspaceId: string, dedupeKey: string): SkillCandidateRow | null {
    const row = this.db.get(
      'SELECT * FROM skill_candidates WHERE workspace_id = ? AND dedupe_key = ?',
      workspaceId,
      dedupeKey,
    );
    return row ? mapSkillCandidate(row) : null;
  }

  listSkillCandidates(
    workspaceId: string,
    filter: { projectId?: string | null; status?: SkillCandidateStatus; limit?: number } = {},
  ): SkillCandidateRow[] {
    const clauses = ['workspace_id = ?'];
    const params: SQLInputValue[] = [workspaceId];
    if (filter.projectId !== undefined) {
      clauses.push('project_id IS ?');
      params.push(filter.projectId);
    }
    if (filter.status !== undefined) {
      clauses.push('status = ?');
      params.push(filter.status);
    }
    params.push(filter.limit ?? 50);
    return this.db
      .all(
        `SELECT * FROM skill_candidates WHERE ${clauses.join(' AND ')} ORDER BY offered_at DESC, id DESC LIMIT ?`,
        ...params,
      )
      .map(mapSkillCandidate);
  }

  countOpenConflicts(workspaceId: string, projectId: string | null): number {
    const params: SQLInputValue[] = [workspaceId];
    let extra = '';
    if (projectId !== null) {
      extra =
        ' AND (source_observation_id IN (SELECT id FROM observations WHERE workspace_id = ? AND project_id = ?) OR target_observation_id IN (SELECT id FROM observations WHERE workspace_id = ? AND project_id = ?))';
      params.push(workspaceId, projectId, workspaceId, projectId);
    }
    const row = this.db.get(
      `SELECT COUNT(*) AS count FROM relations
       WHERE workspace_id = ? AND status = 'pending' AND relation = 'conflicts_with'${extra}`,
      ...params,
    );
    return integer(row?.count);
  }
}

export type { MemoryRepository };
