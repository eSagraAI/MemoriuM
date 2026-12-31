export const OBSERVATION_TYPES = [
  'decision',
  'architecture',
  'bugfix',
  'discovery',
  'pattern',
  'config',
  'preference',
  'learning',
  'policy',
  'session_summary',
  'handoff',
] as const;
export type ObservationType = (typeof OBSERVATION_TYPES)[number];

export const SCOPES = ['private', 'project', 'team', 'global'] as const;
export type Scope = (typeof SCOPES)[number];

export const OBSERVATION_STATUSES = ['draft', 'approved', 'archived'] as const;
export type ObservationStatus = (typeof OBSERVATION_STATUSES)[number];

export const ORIGINS = ['user', 'agent', 'tool', 'web', 'import'] as const;
export type ObservationOrigin = (typeof ORIGINS)[number];

export const RELATION_KINDS = [
  'related',
  'compatible',
  'scoped',
  'conflicts_with',
  'supersedes',
  'not_conflict',
] as const;
export type RelationKind = (typeof RELATION_KINDS)[number];

export const RELATION_STATUSES = ['pending', 'judged'] as const;
export type RelationStatus = (typeof RELATION_STATUSES)[number];

export const PROJECT_ALIAS_KINDS = ['key', 'cwd', 'git_remote'] as const;
export type ProjectAliasKind = (typeof PROJECT_ALIAS_KINDS)[number];

export const WORKSPACE_KINDS = ['personal', 'team', 'org'] as const;
export type WorkspaceKind = (typeof WORKSPACE_KINDS)[number];

export const ACTOR_KINDS = ['user', 'agent', 'service'] as const;
export type ActorKind = (typeof ACTOR_KINDS)[number];

export const ROLES = ['owner', 'approver', 'member', 'reader', 'metrics'] as const;
export type Role = (typeof ROLES)[number];

export const APPROVAL_STATUSES = ['pending', 'approved', 'rejected', 'cancelled'] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

export const PRIVACY_REVIEW_STATUSES = ['pending', 'redacted', 'kept', 'suppressed'] as const;
export type PrivacyReviewStatus = (typeof PRIVACY_REVIEW_STATUSES)[number];

export const SEARCH_MODES = ['default', 'any', 'all'] as const;
export type SearchMode = (typeof SEARCH_MODES)[number];

export const SKILL_STATUSES = ['draft', 'approved', 'deprecated', 'archived'] as const;
export type SkillStatus = (typeof SKILL_STATUSES)[number];

export const SKILL_OUTCOMES = ['helped', 'not_helped', 'stale', 'passed', 'failed'] as const;
export type SkillOutcomeKind = (typeof SKILL_OUTCOMES)[number];

export const SKILL_OUTCOME_SOURCES = ['user_confirmed', 'agent_reported', 'inferred', 'ci'] as const;
export type SkillOutcomeSource = (typeof SKILL_OUTCOME_SOURCES)[number];

export const GOAL_OUTCOMES = ['met', 'unmet'] as const;
export type GoalOutcome = (typeof GOAL_OUTCOMES)[number];

export const SKILL_BLOCKS = ['why', 'trigger', 'steps', 'checks', 'details'] as const;
export type SkillBlockName = (typeof SKILL_BLOCKS)[number];

export const SKILL_CANDIDATE_STATUSES = ['offered', 'drafted', 'dismissed'] as const;
export type SkillCandidateStatus = (typeof SKILL_CANDIDATE_STATUSES)[number];

export interface WorkspaceRow {
  id: string;
  slug: string;
  name: string;
  kind: WorkspaceKind;
  settings_json: string;
  created_at: string;
  updated_at: string;
}

export interface ActorRow {
  id: string;
  workspace_id: string;
  kind: ActorKind;
  display_name: string;
  actor_key: string;
  created_at: string;
}

export interface ProjectRow {
  id: string;
  workspace_id: string;
  canonical_name: string;
  created_at: string;
  archived_at: string | null;
}

export interface ProjectAliasRow {
  workspace_id: string;
  project_id: string;
  kind: ProjectAliasKind;
  alias: string;
  alias_hash: string;
  created_at: string;
}

export interface SessionRow {
  id: string;
  workspace_id: string;
  project_id: string | null;
  host: string | null;
  agent: string | null;
  directory: string | null;
  started_at: string;
  ended_at: string | null;
  summary_observation_id: string | null;
  status: 'active' | 'ended';
  runtime_lease_expires_at: string | null;
}

export interface SessionRecord extends SessionRow {
  parent_session_id: string | null;
  root_session_id: string | null;
}

export interface SessionFinalizationRow {
  session_id: string;
  workspace_id: string;
  summary_observation_id: string;
  summary_mutation_id: string;
  summary_hash: string;
  finalized_at: string;
  summary_json: string;
}

export interface IdempotencyRecord {
  workspace_id: string;
  op: string;
  client_request_id: string;
  result_json: string;
  created_at: string;
}

export interface ObservationRow {
  id: string;
  workspace_id: string;
  project_id: string;
  session_id: string | null;
  type: ObservationType;
  title: string;
  content: string;
  content_hash: string;
  norm_hash: string;
  topic_key: string | null;
  scope: Scope;
  status: ObservationStatus;
  author_id: string;
  origin: ObservationOrigin;
  language: string | null;
  revision: number;
  revision_count: number;
  duplicate_count: number;
  last_seen_at: string;
  pinned_local: number;
  pinned_at: string | null;
  pinned_by: string | null;
  review_after: string | null;
  last_confirmed_at: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  /** Desnormalizado para FTS5 external content; mantenido por triggers de observation_tags. */
  tags: string;
  truncation_json: string;
}

export interface ObservationVersionRow {
  observation_id: string;
  revision: number;
  title: string;
  content: string;
  changed_by: string | null;
  change_reason: string | null;
  created_at: string;
}

export interface TagRow {
  workspace_id: string;
  name: string;
  created_at: string;
}

export interface ObservationTagRow {
  observation_id: string;
  workspace_id: string;
  tag: string;
}

export interface RelationRow {
  id: string;
  workspace_id: string;
  source_observation_id: string;
  target_observation_id: string;
  relation: RelationKind;
  status: RelationStatus;
  confidence: number | null;
  reason: string | null;
  evidence: string | null;
  marked_by: string | null;
  created_at: string;
  updated_at: string;
  judgment_id: string | null;
  detection_source: string | null;
  score: number | null;
}

export interface PromptRow {
  id: string;
  workspace_id: string;
  project_id: string | null;
  session_id: string | null;
  content: string;
  content_hash: string;
  inbox_key: string | null;
  created_at: string;
  deleted_at: string | null;
}

export interface LedgerEventRow {
  id: string;
  ts: string;
  workspace_id: string;
  project_id: string | null;
  session_id: string | null;
  actor_id: string | null;
  host: string | null;
  event_type: string;
  entity_type: string | null;
  entity_id: string | null;
  query_hash: string | null;
  trigger: string | null;
  latency_ms: number | null;
  tokens_estimate: number | null;
  metadata_json: string;
}

export interface ObservationFilter {
  workspaceId: string;
  projectId?: string | undefined;
  /** Allowlist multi-proyecto (tokens con scopes.projects). */
  projectIds?: readonly string[] | undefined;
  scopes?: readonly Scope[] | undefined;
  type?: ObservationType | undefined;
  statuses?: readonly ObservationStatus[] | undefined;
  dueBefore?: string | undefined;
  /** Observaciones con `review_after` nulo o posterior al instante indicado. */
  freshAfter?: string | undefined;
  /** Filtra por tag normalizado exacto (tabla observation_tags). */
  tag?: string | undefined;
  /** Filtra por sesión vinculada. */
  sessionId?: string | undefined;
  /** Filtra por estado de fijado (pinned_local 1/0). */
  pinned?: boolean | undefined;
}

export type ObservationOrder =
  | 'updated_desc'
  | 'pinned_updated_desc'
  | 'review_due_asc'
  | 'created_asc'
  | 'created_desc'
  | 'title_asc';

export interface ObservationQueryOptions {
  limit?: number | undefined;
  offset?: number | undefined;
  orderBy?: ObservationOrder | undefined;
  since?: string | undefined;
  until?: string | undefined;
}

export interface RankedObservationRow extends ObservationRow {
  rank_score: number;
}

export interface SkillRow {
  id: string;
  workspace_id: string;
  project_id: string | null;
  slug: string;
  name: string;
  summary: string;
  scope: Scope;
  status: SkillStatus;
  version: number;
  trigger_text: string;
  steps_json: string;
  checks_json: string;
  why_text: string;
  anti_patterns_json: string;
  references_json: string;
  tags_json: string;
  language: string | null;
  author_id: string;
  approved_by: string | null;
  approved_at: string | null;
  promotion_state: string;
  freshness_json: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface RankedSkillRow extends SkillRow {
  rank_score: number;
}

export interface SkillVersionRow {
  skill_id: string;
  version: number;
  snapshot_json: string;
  changed_by: string | null;
  reason: string | null;
  created_at: string;
}

export interface SkillOutcomeRow {
  id: string;
  workspace_id: string;
  skill_id: string;
  skill_version: number;
  session_id: string | null;
  actor_id: string;
  host: string | null;
  outcome: SkillOutcomeKind;
  source: SkillOutcomeSource;
  evidence: string | null;
  weight: number;
  created_at: string;
}

export interface SkillCandidateRow {
  id: string;
  workspace_id: string;
  project_id: string | null;
  dedupe_key: string;
  status: SkillCandidateStatus;
  evidence_json: string;
  offered_at: string;
  decided_at: string | null;
}

export interface MembershipRow {
  workspace_id: string;
  actor_id: string;
  role: Role;
  created_at: string;
  updated_at: string;
}

export interface TokenRow {
  id: string;
  workspace_id: string;
  actor_id: string;
  label: string;
  prefix: string;
  secret_hash: string;
  scopes_json: string;
  expires_at: string | null;
  revoked_at: string | null;
  last_used_at: string | null;
  created_at: string;
}

export interface BootstrapTokenRow {
  id: string;
  workspace_id: string;
  actor_id: string;
  prefix: string;
  token_hash: string;
  expires_at: string;
  used_at: string | null;
  created_at: string;
}

export interface UiSessionRow {
  id: string;
  workspace_id: string;
  actor_id: string;
  session_hash: string;
  csrf_hash: string;
  expires_at: string;
  revoked_at: string | null;
  created_at: string;
  last_seen_at: string;
}

export type ApprovalEntityType = 'observation' | 'skill' | 'project_context' | 'decision_rule';

export interface ApprovalRequestRow {
  id: string;
  workspace_id: string;
  entity_type: ApprovalEntityType;
  entity_id: string;
  requested_by: string | null;
  action: string;
  payload_json: string;
  status: ApprovalStatus;
  decided_by: string | null;
  decided_at: string | null;
  reason: string | null;
  created_at: string;
  updated_at: string;
}

export interface PrivacyReviewRow {
  id: string;
  workspace_id: string;
  entity_type: string;
  entity_id: string;
  flags_json: string;
  redacted_preview: string;
  status: PrivacyReviewStatus;
  decided_by: string | null;
  decision_reason: string | null;
  created_at: string;
  decided_at: string | null;
}

export interface AuditLogRow {
  seq: number;
  ts: string;
  workspace_id: string;
  actor_id: string | null;
  action: string;
  entity_type: string | null;
  entity_id: string | null;
  payload_json: string;
  payload_hash: string;
  prev_hash: string;
  hash: string;
}

export const DECISION_RULE_ACTIONS = ['apply', 'ask', 'refresh'] as const;
export type DecisionRuleAction = (typeof DECISION_RULE_ACTIONS)[number];

export const DECISION_RULE_STATUSES = ['draft', 'approved', 'deprecated'] as const;
export type DecisionRuleStatus = (typeof DECISION_RULE_STATUSES)[number];

export const PROJECT_CONTEXT_STATUSES = ['draft', 'approved', 'archived'] as const;
export type ProjectContextStatus = (typeof PROJECT_CONTEXT_STATUSES)[number];

export interface ProjectContextRow {
  id: string;
  workspace_id: string;
  project_id: string | null;
  name: string;
  version: number;
  goals_json: string;
  conventions_json: string;
  constraints_json: string;
  references_json: string;
  scope: Scope;
  status: ProjectContextStatus;
  author_id: string;
  approved_by: string | null;
  approved_at: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface ProjectContextVersionRow {
  context_id: string;
  version: number;
  snapshot_json: string;
  changed_by: string | null;
  reason: string | null;
  created_at: string;
}

export interface DecisionRuleRow {
  id: string;
  workspace_id: string;
  project_id: string | null;
  if_text: string;
  if_tags_json: string;
  then_text: string;
  action: DecisionRuleAction;
  priority: number;
  skill_id: string | null;
  status: DecisionRuleStatus;
  author_id: string;
  approved_by: string | null;
  approved_at: string | null;
  reason: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface DecisionJournalRow {
  id: string;
  workspace_id: string;
  project_id: string | null;
  rule_id: string | null;
  situation_hash: string;
  branch: string;
  outcome: string;
  session_id: string | null;
  actor_id: string;
  metadata_json: string;
  created_at: string;
}

export interface ObservationEmbeddingRow {
  observation_id: string;
  workspace_id: string;
  model: string;
  dimensions: number;
  vector: Uint8Array;
  content_hash: string;
  created_at: string;
  updated_at: string;
}

export interface MemoryConsolidationRow {
  id: string;
  workspace_id: string;
  project_id: string | null;
  source_observation_id: string;
  target_observation_id: string;
  plan_json: string;
  fingerprint: string;
  status: 'planned' | 'completed' | 'failed_uncertain' | 'cancelled';
  owner_source: string;
  owner_target: string;
  source_revision: number;
  target_revision: number;
  actor_id: string;
  created_at: string;
  confirmed_at: string | null;
  completed_at: string | null;
}

export interface VaultIndexEntryRow {
  workspace_id: string;
  path: string;
  content_hash: string;
  mtime_ms: number;
  size_bytes: number;
  frontmatter_json: string;
  headings_json: string;
  wikilinks_json: string;
  content_text: string;
  indexed_at: string;
}

export interface VaultIndexStateRow {
  workspace_id: string;
  root_hash: string;
  last_scan_at: string;
  entry_count: number;
  excluded_count: number;
  skipped_count: number;
}

export interface VaultWritebackRow {
  id: string;
  workspace_id: string;
  note_path: string;
  observation_id: string | null;
  status: 'pending_review' | 'unchanged' | 'applied';
  payload_json: string;
  created_at: string;
  processed_at: string | null;
}
