import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import type { z } from 'zod';
import {
  buildAssist,
  toAssistCard,
  type AssistCard,
  type AssistProjectContextInput,
} from './assist.js';
import {
  consolidationFingerprint,
  extractDecisionSections,
  mergeTagLists,
  observationPairScore,
  parseStringArrayJson,
  ruleMatches,
  situationHash,
  tokenizeForMatch,
} from './decisions.js';
import {
  DEFAULT_SKILL_BREAK_EVEN_ASSUMPTIONS,
  SKILL_BREAK_EVEN_FORMULA,
  computeSkillBreakEven,
  estimateTokensFromBytes,
  summarizeValueEvents,
  type SkillBreakEvenResult,
  type ValueLedgerEventLike,
  type ValueReceiptSlice,
} from './value.js';
import {
  cosineSimilarity,
  decodeVector,
  embedText,
  encodeVector,
  fuseRrf,
  resolveEmbeddingConfig,
  type EmbeddingConfig,
  type EmbeddingStatus,
} from './embeddings.js';
import {
  exportObsidianVault,
  resolveManagedNote,
  scanVaultIndex,
  slugifyPath,
  vaultCitation,
  OBSIDIAN_NAMESPACE,
  type ObsidianExportResult,
  type ObsidianIndexScanResult,
  type ObsidianNoteInput,
} from './obsidian.js';
import {
  mergeSettingsJson,
  resolveSettings,
  reviewWindowDays,
  summarizeAutomationSettings,
  type Settings,
} from './config.js';
import {
  buildContext,
  type OlderHistoryBucket,
} from './context.js';
import { appendAuditEntry, verifyAuditLog } from './audit.js';
import { buildDashboardOverview, type DashboardOverviewResult } from './dashboard.js';
import {
  recordLocalEntityTombstone,
  recordLocalObservationDeletion,
  recordLocalObservationSync,
  recordLocalSkillDeletion,
  recordLocalSkillSync,
  syncHealthChecks,
} from './sync.js';
import { evaluateBackupHealth, readBackupState } from './backup.js';
import { ensurePendingApproval, resolvePendingApprovals } from './approval-utils.js';
import { doctorReportFromDiagnostics, type DoctorReport } from './doctor.js';
import { MemoriumError } from './errors.js';
import {
  scanPromptInjection,
  UNTRUSTED_CONTENT_TRUST,
  type ContentTrust,
  type PromptInjectionScan,
} from './security.js';
import { parseContextTemplate, parseSkillPack } from './skill-pack.js';
import { parseSkillMarkdown, serializeSkillMarkdown } from './skill-markdown.js';
import { buildSkillTree, buildSkillTreeItem, type SkillTreeResult } from './skill-tree.js';
import {
  computeExportChecksum,
  EXPORT_FORMAT,
  EXPORT_SCHEMA_VERSION,
  GENERATOR_NAME,
  MEMORIUM_VERSION,
  toExportObservation,
  verifyExportPayloadDetailed,
  type ExportObservation,
  type ExportPayloadV2,
  type ExportPayloadWithoutChecksum,
} from './export-import.js';
import { isFullId, newId } from './ids.js';
import {
  aliasHash,
  detectProjectSignals,
  isValidProjectName,
  normalizeCwdAlias,
  normalizeProjectName,
  parseGitRemote,
  type GitSignals,
  type ParsedRemote,
  type ProjectConfigData,
} from './project.js';
import {
  privacyBlockedError,
  scanObservationPrivacy,
  scanPrivacyText,
  scanSkillPrivacyFull,
  type PrivacyScan,
} from './privacy.js';
import {
  applyCaptureLimits,
  contentHash,
  normHash,
  normalizeForHash,
  normalizeForMatch,
  redactAndTruncate,
  redactText,
  sha256Hex,
  truncateUtf8,
  type RedactionReport,
  type TruncationInfo,
} from './redact.js';
import type { MemoryRepository } from './repository.js';
import {
  AddProjectAliasInputSchema,
  ArchiveProjectInputSchema,
  AssistInputSchema,
  BrowseObservationsInputSchema,
  DeleteProjectInputSchema,
  ListProjectsInputSchema,
  RemoveProjectAliasInputSchema,
  RenameProjectInputSchema,
  DashboardOverviewInputSchema,
  DashboardPromptsInputSchema,
  DashboardSessionDetailInputSchema,
  DashboardSessionsInputSchema,
  ContextInputSchema,
  CurrentProjectInputSchema,
  DeleteObservationInputSchema,
  ExportInputSchema,
  GetObservationOptionsSchema,
  LedgerInputSchema,
  parseWithSchema,
  PinObservationInputSchema,
  ResolveProjectInputSchema,
  ReviewInputSchema,
  SaveObservationInputSchema,
  SavePromptInputSchema,
  SearchInputSchema,
  SessionEndInputSchema,
  GoalReportInputSchema,
  SessionFinalizeInputSchema,
  SessionStartInputSchema,
  SessionSummaryInputSchema,
  SkillCandidatesInputSchema,
  SkillCreateInputSchema,
  SkillDeprecateInputSchema,
  SkillExportMdOptionsSchema,
  SkillGetOptionsSchema,
  SkillImportMdInputSchema,
  SkillOutcomeInputSchema,
  SkillPrimeInputSchema,
  SkillPromoteInputSchema,
  SkillRefreshInputSchema,
  SkillSearchInputSchema,
  SkillTestInputSchema,
  SkillTreeInputSchema,
  SkillUpdateInputSchema,
  TimelineInputSchema,
  UpdateObservationInputSchema,
  CompareInputSchema,
  ConflictsListInputSchema,
  ConsolidateInputSchema,
  DecisionEvaluateInputSchema,
  DecisionForInputSchema,
  DecisionJournalInputSchema,
  DecisionRuleCreateInputSchema,
  DecisionRuleDecideInputSchema,
  DecisionRuleListInputSchema,
  DecisionRuleUpdateInputSchema,
  EmbeddingsReindexInputSchema,
  JudgeInputSchema,
  ObsidianExportInputSchema,
  ObsidianIndexInputSchema,
  ObsidianSearchInputSchema,
  ObsidianStatusInputSchema,
  ObsidianWritebackInputSchema,
  ProjectContextDeleteInputSchema,
  ProjectContextGetInputSchema,
  ProjectContextListInputSchema,
  ProjectContextSaveInputSchema,
  ValueReceiptInputSchema,
  type AddProjectAliasInput,
  type ArchiveProjectInput,
  type AssistInput,
  type BrowseObservationsInput,
  type DeleteProjectInput,
  type ListProjectsInput,
  type RemoveProjectAliasInput,
  type RenameProjectInput,
  type DashboardOverviewInput,
  type DashboardPromptsInput,
  type DashboardSessionDetailInput,
  type DashboardSessionsInput,
  type CompareInput,
  type ConflictsListInput,
  type ConsolidateInput,
  type ContextInput,
  type CurrentProjectInput,
  type DecisionEvaluateInput,
  type DecisionForInput,
  type DecisionJournalInput,
  type DecisionRuleCreateInput,
  type DecisionRuleDecideInput,
  type DecisionRuleListInput,
  type DecisionRuleUpdateInput,
  type DeleteObservationInput,
  type EmbeddingsReindexInput,
  type ExportInput,
  type GetObservationOptions,
  type GoalReportInput,
  type JudgeInput,
  type LedgerInput,
  type ObsidianExportInput,
  type ObsidianIndexInput,
  type ObsidianSearchInput,
  type ObsidianStatusInput,
  type ObsidianWritebackInput,
  type PinObservationInput,
  type ProjectContextDeleteInput,
  type ProjectContextGetInput,
  type ProjectContextListInput,
  type ProjectContextSaveInput,
  type ResolveProjectInput,
  type ReviewInput,
  type SaveObservationInput,
  type SavePromptInput,
  type SearchInput,
  type SessionEndInput,
  type SessionFinalizeInput,
  type SessionStartInput,
  type SessionSummaryInput,
  type SkillCandidatesInput,
  type SkillCreateInput,
  type SkillDeprecateInput,
  type SkillExportMdOptions,
  type SkillGetOptions,
  type SkillImportMdInput,
  type SkillOutcomeInput,
  type SkillPrimeInput,
  type SkillPromoteInput,
  type SkillRefreshInput,
  type SkillSearchInput,
  type SkillTestInput,
  type SkillTreeInput,
  type SkillUpdateInput,
  type TimelineInput,
  type UpdateObservationInput,
  type ValueReceiptInput,
} from './schemas.js';
import {
  aggregateSkillOutcomes,
  computeSkillFreshness,
  freshnessFactor,
  freshnessJsonForBlocks,
  observationBoost,
  observationFreshnessScore,
  outcomeContribution,
  parseFreshnessJson,
  rrfScore,
  skillFinalScore,
  skillScopeFactor,
  type SkillFreshnessView,
  type SkillOutcomeSummary,
} from './judgment.js';
import {
  buildFtsMatch,
  coverageCount,
  freshnessHalfLifeDays,
  makeSnippet,
  matchesAllTerms,
  prepareQuery,
  sanitizeFtsTerm,
} from './search.js';
import {
  buildSkillPrimeCard,
  concatRedactionReports,
  parseSkillArrays,
  redactSkillBlocks,
  runSkillTest,
  scanSkillPrivacy,
  skillCoverageCount,
  skillSnapshotJson,
  slugifySkillName,
  type SkillArrays,
  type SkillPrivacyScan,
  type SkillTestResult,
} from './skills.js';
import { goalSignalKey } from './stuck.js';
import { MS_PER_DAY, parseIsoTimestamp } from './time.js';
import { SKILL_BLOCKS, SKILL_STATUSES } from './types.js';
import type {
  ActorRow,
  DecisionJournalRow,
  DecisionRuleRow,
  GoalOutcome,
  LedgerEventRow,
  MemoryConsolidationRow,
  ObservationFilter,
  ObservationOrder,
  ObservationOrigin,
  ObservationRow,
  ObservationStatus,
  ObservationType,
  ObservationVersionRow,
  PrivacyReviewRow,
  ProjectAliasKind,
  ProjectContextRow,
  ProjectRow,
  PromptRow,
  RelationRow,
  Role,
  Scope,
  SearchMode,
  SessionRecord,
  SkillCandidateRow,
  SkillOutcomeKind,
  SkillOutcomeRow,
  SkillOutcomeSource,
  SkillRow,
  SkillStatus,
  SkillBlockName,
  VaultIndexEntryRow,
  WorkspaceRow,
} from './types.js';

export type ProjectSource =
  | 'explicit'
  | 'env'
  | 'config'
  | 'alias'
  | 'git_remote'
  | 'git_cwd'
  | 'git_root'
  | 'directory';

export interface ResolvedProject {
  project: ProjectRow | null;
  name: string;
  source: ProjectSource;
  existed: boolean;
  cwd: string;
  git: GitSignals | null;
  config: ProjectConfigData | null;
  remote: ParsedRemote | null;
}

export interface ObservationView {
  id: string;
  project_id: string;
  project: string;
  session_id: string | null;
  type: ObservationType;
  title: string;
  content: string;
  topic_key: string | null;
  scope: Scope;
  status: ObservationStatus;
  author_id: string;
  origin: ObservationOrigin;
  trust: ContentTrust;
  injection: PromptInjectionScan;
  language: string | null;
  revision: number;
  revision_count: number;
  duplicate_count: number;
  pinned: boolean;
  pinned_at: string | null;
  pinned_by: string | null;
  freshness_state: 'fresh' | 'needs_review';
  review_after: string | null;
  last_confirmed_at: string;
  last_seen_at: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  deleted: boolean;
  content_hash: string;
  norm_hash: string;
  tags: string[];
  truncation: Record<string, unknown>;
}

export interface ObservationSummary {
  id: string;
  project_id: string;
  project: string;
  type: ObservationType;
  title: string;
  snippet: string;
  topic_key: string | null;
  scope: Scope;
  status: ObservationStatus;
  origin: ObservationOrigin;
  trust: ContentTrust;
  injection: PromptInjectionScan;
  revision: number;
  revision_count: number;
  duplicate_count: number;
  pinned: boolean;
  pinned_at: string | null;
  pinned_by: string | null;
  freshness_state: 'fresh' | 'needs_review';
  review_after: string | null;
  last_confirmed_at: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  tags: string[];
}

export interface SearchWarning {
  code: string;
  message: string;
}

export interface SearchRelationAnnotations {
  supersedes: string[];
  superseded_by: string[];
  conflicts: string[];
  conflict: string | null;
  related: string[];
}

export interface SearchResultItem extends ObservationSummary {
  match: 'complete' | 'partial';
  score: number;
  annotations: SearchRelationAnnotations;
}

export interface SearchResult {
  results: SearchResultItem[];
  count: number;
  limit: number;
  mode: SearchMode;
  project: string | null;
  no_match: boolean;
  reason: string | null;
  suggested_queries: string[];
  warnings: SearchWarning[];
  embedding_mode: 'lexical' | 'hybrid';
  hybrid_used: boolean;
}

export interface HistoryVersion {
  revision: number;
  title: string;
  content: string;
  changed_by: string | null;
  change_reason: string | null;
  created_at: string;
}

export interface HistoryPage {
  versions: HistoryVersion[];
  limit: number;
  count: number;
  total: number;
  next_cursor: string | null;
  has_more: boolean;
}

export interface GetObservationResult {
  observation: ObservationView;
  history: HistoryPage | null;
  relations: RelationView[];
}

export interface TimelineResult {
  observations: ObservationSummary[];
  count: number;
  limit: number;
  offset: number;
  project: string | null;
  pinned: boolean | null;
}

export interface ContextResult {
  text: string;
  bytes: number;
  budget_bytes: number;
  truncated: boolean;
  original_bytes: number;
  limit_bytes: number;
  observations: ObservationSummary[];
  older_history: OlderHistoryBucket[];
  older_history_cap_bytes: number;
  older_history_bytes: number;
  compact: boolean;
  project: string;
}

export interface CaptureMetadata {
  redaction: RedactionReport;
  truncation: {
    title: TruncationInfo;
    content: TruncationInfo;
  };
}

export interface SaveObservationResult {
  outcome: 'created' | 'updated' | 'deduplicated';
  observation: ObservationView;
  previous_revision: number | null;
  duplicate_of: string | null;
  capture: CaptureMetadata;
  warnings: string[];
  candidate_detection_status: 'complete' | 'incomplete';
  candidates: RelationCandidateView[];
  security: {
    trust: ContentTrust;
    injection: PromptInjectionScan;
  };
}

export interface UpdateObservationResult {
  observation: ObservationView;
  previous_revision: number | null;
  security: {
    trust: ContentTrust;
    injection: PromptInjectionScan;
  };
}

export interface DeleteObservationResult {
  id: string;
  deleted: true;
  hard: boolean;
  deleted_at: string | null;
}

export interface ReviewListResult {
  action: 'list';
  due: ObservationSummary[];
  drafts: ObservationSummary[];
  counts: { due: number; drafts: number };
  project: string | null;
}

export interface ReviewActionResult {
  action: 'confirm' | 'approve' | 'archive';
  observation: ObservationView;
}

export type ReviewResult = ReviewListResult | ReviewActionResult;

export interface ImportResult {
  workspace: string;
  counts: ExportPayloadV2['counts'];
  checksum_verified: true;
  source_schema_version: 1 | 2;
  import_batch_id?: string | null;
}

export interface PromptView {
  id: string;
  project_id: string | null;
  session_id: string | null;
  content: string;
  content_hash: string;
  inbox_key: string | null;
  created_at: string;
  deleted_at: string | null;
}

export interface SavePromptResult {
  outcome: 'created' | 'deduplicated';
  prompt: PromptView;
  redaction: RedactionReport;
  truncation: TruncationInfo;
}

export interface InitResult {
  workspace_id: string;
  workspace_slug: string;
  workspace_name: string;
  workspace_kind: string;
  actor_id: string;
  schema_version: number;
  settings: Settings;
}

export interface ProjectListItem extends ProjectRow {
  observation_count: number;
}

export interface AddProjectAliasResult {
  project: ProjectRow;
  alias: string;
  added: boolean;
}

export interface ProjectAliasView {
  kind: ProjectAliasKind;
  alias: string;
  alias_hash: string;
  created_at: string;
}

export interface ListProjectAliasesResult {
  project: ProjectRow;
  aliases: ProjectAliasView[];
}

export interface RemoveProjectAliasResult {
  project_id: string;
  alias: string;
  removed: boolean;
}

export interface ArchiveProjectResult {
  project: ProjectRow;
  archived: boolean;
  changed: boolean;
}

export interface RenameProjectResult {
  project: ProjectRow;
  previous_name: string;
  renamed: boolean;
}

export interface ProjectUsageCounts {
  observations: number;
  observations_live: number;
  skills: number;
  project_contexts: number;
  decision_rules: number;
  active_sessions: number;
  sessions: number;
  prompts: number;
  skill_candidates: number;
}

export interface DeleteProjectResult {
  deleted: boolean;
  project_id: string;
  canonical_name: string;
  mode: 'empty' | 'purged';
  counts: ProjectUsageCounts;
  deleted_counts: {
    observations: number;
    skills: number;
    project_contexts: number;
    decision_rules: number;
    prompts: number;
    skill_candidates: number;
  };
}

export interface AssistResult {
  kind: 'start' | 'stuck' | 'workflow';
  project: string;
  project_id: string | null;
  project_source: ProjectSource;
  handoffs: AssistCard[];
  observations: AssistCard[];
  text: string;
  bytes: number;
  budget_bytes: number;
  truncated: boolean;
  original_bytes: number;
  limit_bytes: number;
  compact: boolean;
  no_match: boolean;
  no_match_reason: string | null;
  suggested_queries: string[];
  next_actions: string[];
  skills: AssistSkill[];
  project_context: AssistProjectContextInput | null;
  embedding_mode: 'lexical' | 'hybrid';
}

export interface CurrentProjectResult {
  project: string;
  project_id: string | null;
  source: ProjectSource;
  existed: boolean;
}

export interface SessionView {
  id: string;
  project_id: string | null;
  project: string | null;
  host: string | null;
  agent: string | null;
  started_at: string;
  ended_at: string | null;
  summary_observation_id: string | null;
  status: 'active' | 'ended';
  runtime_lease_expires_at: string | null;
  lease_expired: boolean;
  parent_session_id: string | null;
  root_session_id: string | null;
  resumed: boolean;
}

export interface SessionStartResult {
  session: SessionView;
  resumed_from_session_id: string | null;
  root_session_id: string | null;
}

export interface SessionEndResult {
  session: SessionView;
}

export interface SessionSummaryResult {
  session: SessionView;
  observation: ObservationView;
  outcome: 'created' | 'updated' | 'unchanged';
}

export interface SessionFinalizeResult {
  outcome: 'finalized' | 'already_finalized';
  already_finalized: boolean;
  session: SessionView;
  summary_observation_id: string;
  summary_mutation_id: string;
  finalized_at: string;
  summary: ObservationView | null;
  goal_report: GoalReportResult | null;
}

export interface LedgerEventView {
  id: string;
  ts: string;
  event_type: string;
  entity_type: string | null;
  entity_id: string | null;
  project_id: string | null;
  session_id: string | null;
  actor_id: string | null;
  host: string | null;
  query_hash: string | null;
  trigger: string | null;
  latency_ms: number | null;
  tokens_estimate: number | null;
  metadata: Record<string, unknown>;
}

export interface LedgerResult {
  events: LedgerEventView[];
  count: number;
  limit: number;
  event_type: string | null;
  filters: {
    entity_type: string | null;
    entity_id: string | null;
    query_hash: string | null;
    session_id: string | null;
    actor_id: string | null;
  };
}

export interface ValueReceiptSkillItem {
  skill_id: string;
  name: string | null;
  slug: string | null;
  scope: Scope | null;
  status: SkillStatus | null;
  version: number | null;
  loads: number;
  outcomes: number;
  by_outcome: Record<string, number>;
  positive_outcomes: number;
  break_even: SkillBreakEvenResult | null;
}

export interface ValueReceiptComputedSlice extends Omit<ValueReceiptSlice, 'skills'> {
  skills: {
    loads: number;
    outcomes: number;
    by_outcome: Record<string, number>;
    positive_outcomes: number;
    items: ValueReceiptSkillItem[];
  };
}

export interface ValueReceiptResult {
  workspace_slug: string;
  generated_at: string;
  window: { days: number; from: string; to: string; timezone: 'UTC' };
  project: { filter: string | null; label: string | null; missing: boolean };
  measured: true;
  basis: {
    counts: string;
    tokens: string;
    baseline_dump: string;
    assist_savings: string;
    search_hit_rate: string;
    no_match_rate: string;
    break_even: string;
  };
  sample: {
    window_days: number;
    own: { actor_id: string; events: number; active_actors: number };
    team: { suppressed: boolean; events: number | null; active_actors: number | null };
  };
  own: ValueReceiptComputedSlice & { actor_id: string };
  team: ValueReceiptComputedSlice | null;
  suppression: {
    min_active_actors: number;
    rule: string;
    team_suppressed: boolean;
    reason: string | null;
  };
  corpus: {
    observations_approved: number;
    text_bytes: number;
    baseline_dump_tokens_per_assist: number;
  };
  skill_break_even: {
    measured: false;
    estimated: true;
    basis: string;
    formula: string;
    note: string;
    assumptions: typeof DEFAULT_SKILL_BREAK_EVEN_ASSUMPTIONS;
    skills: ValueReceiptSkillItem[];
  };
  never_content: true;
}

export interface DecisionCitation {
  id: string;
  title: string;
  revision: number;
  updated_at: string;
  status: ObservationStatus;
}

export interface DecisionForItem {
  id: string;
  title: string;
  content: string;
  revision: number;
  updated_at: string;
  scope: Scope;
  project: string | null;
  topic_key: string | null;
  tags: string[];
  applicability: string | null;
  alternatives: string[];
  discarded: string[];
  context: string | null;
  decision: string | null;
  consequences: string | null;
  applies_when: { title: string; tags: string[]; topic_key: string | null };
  supersedes: DecisionCitation[];
  superseded_by: DecisionCitation[];
  current: boolean;
  score: number;
  match: 'complete' | 'partial';
  truncated: boolean;
}

export interface DecisionForResult {
  situation: string;
  project: { filter: string | null; label: string | null; missing: boolean; all_projects: boolean };
  decisions: DecisionForItem[];
  superseded: DecisionForItem[];
  count: number;
  superseded_count: number;
  no_match: boolean;
  reason: string | null;
  suggested_queries: string[];
  budget_bytes: number;
  bytes: number;
  truncated: boolean;
  scope_policy: 'approved_non_private';
  basis: string;
}

export interface SkillOutcomeView {
  id: string;
  skill_id: string;
  skill_version: number;
  outcome: SkillOutcomeKind;
  source: SkillOutcomeSource;
  weight: number;
  actor_id: string;
  session_id: string | null;
  host: string | null;
  evidence: string | null;
  created_at: string;
}

export interface SkillView {
  id: string;
  workspace_id: string;
  project_id: string | null;
  project: string | null;
  slug: string;
  name: string;
  summary: string;
  scope: Scope;
  status: SkillStatus;
  version: number;
  trigger: string;
  steps: string[];
  checks: string[];
  why: string;
  anti_patterns: string[];
  references: string[];
  tags: string[];
  language: string | null;
  author_id: string;
  is_author: boolean;
  approved_by: string | null;
  approved_at: string | null;
  promotion_state: string;
  freshness: SkillFreshnessView;
  outcome_summary: SkillOutcomeSummary;
  strength: number;
  needs_refresh: boolean;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface SkillHistoryVersion {
  version: number;
  snapshot: Record<string, unknown>;
  changed_by: string | null;
  reason: string | null;
  created_at: string;
}

export interface SkillCreateResult {
  skill: SkillView;
  redaction: RedactionReport;
  next_actions: string[];
}

export interface SkillImportPackResult {
  count: number;
  skills: SkillView[];
  next_actions: string[];
}

export interface SkillUpdateResult {
  skill: SkillView;
  previous_version: number | null;
  version_created: number;
  status_reset_to_draft: boolean;
  redaction: RedactionReport;
  /** Bloques/campos cuya marca de verificación se ha refrescado en esta versión. */
  refreshed_blocks: SkillBlockName[];
}

export interface SkillRefreshResult extends SkillUpdateResult {
  refreshed_fields: SkillBlockName[];
}

export interface SkillExportMdResult {
  skill_id: string;
  slug: string;
  filename: string;
  format: 'skill-md-v1';
  content: string;
  redaction: RedactionReport;
  scope: Scope;
  status: SkillStatus;
  version: number;
  generated_at: string;
}

export interface SkillImportMdResult {
  outcome: 'created' | 'skipped';
  skill: SkillView;
  conflict: { slug: string; existing_id: string } | null;
  redaction: RedactionReport;
  next_actions: string[];
}

export interface SkillGetResult {
  skill: SkillView;
  outcomes: SkillOutcomeView[];
  history: {
    versions: SkillHistoryVersion[];
    count: number;
    total: number;
  } | null;
}

export interface SkillSearchItem extends SkillView {
  match: 'complete' | 'partial';
  score: number;
  rank: number;
  rrf: number;
  scope_factor: number;
  strength: number;
  freshness_factor: number;
  boosts: number;
  needs_refresh: boolean;
  must_confirm: boolean;
  reason: string;
}

export interface SkillSearchResult {
  results: SkillSearchItem[];
  count: number;
  limit: number;
  mode: SearchMode;
  project: string | null;
  no_match: boolean;
  reason: string | null;
  suggested_queries: string[];
  warnings: SearchWarning[];
}

export interface SkillPrimeItem {
  id: string;
  name: string;
  trigger: string;
  checks: string[];
  why: string;
  strength: number;
  score: number;
}

export interface SkillPrimeResult {
  enabled: boolean;
  matched: boolean;
  skill_ids: string[];
  skills: SkillPrimeItem[];
  context: string | null;
  bytes: number;
  tokens_estimate: number;
  max_skills: number;
  max_bytes: number;
  prompt_hash: string;
}

export interface GoalReportSkill {
  id: string;
  name: string;
  strength_before: number;
  strength_after: number;
  outcome_applied: 'not_helped';
}

export interface GoalReportResult {
  outcome: GoalOutcome;
  reported: boolean;
  session_id: string | null;
  skill_ids: string[];
  affected_skills: GoalReportSkill[];
  ledger_event_id: string | null;
  signal_key: string | null;
}

export interface SkillTestServiceResult extends SkillTestResult {
  skill: SkillView;
}

export interface SkillOutcomeResult {
  outcome: SkillOutcomeView;
  skill: SkillView;
  refresh_triggered: boolean;
  stale_opened: boolean;
}

export interface SkillCandidateView {
  id: string;
  project_id: string | null;
  project: string | null;
  dedupe_key: string;
  status: 'offered' | 'drafted' | 'dismissed';
  evidence: Record<string, unknown>;
  offered_at: string;
  decided_at: string | null;
}

export interface SkillCandidatesResult {
  candidate: SkillCandidateView | null;
  already_offered: boolean;
  candidates: SkillCandidateView[];
  count: number;
}

export interface SkillPromotionGates {
  skill_test: { ok: boolean; checks: SkillTestResult['checks'] };
  privacy: { ok: boolean; issues: string[] };
  conflicts: { ok: boolean; open: number };
  evidence: {
    required: boolean;
    ok: boolean;
    distinct_positive_actors: number;
    min_positive_actors: number;
    weighted_success: number;
    min_weighted_success: number;
  };
  approval: { required: boolean; ok: boolean; auto_approved: boolean };
}

export interface SkillPromoteResult {
  skill: SkillView;
  eligibility: SkillPromotionGates;
  outcome: 'approved' | 'unchanged';
}

export interface SkillDeprecateResult {
  skill: SkillView;
  outcome: 'deprecated' | 'archived' | 'unchanged';
  reason: string | null;
}

export interface ProjectContextView {
  id: string;
  workspace_id: string;
  project_id: string | null;
  project: string | null;
  name: string;
  version: number;
  goals: string[];
  conventions: string[];
  constraints: string[];
  references: string[];
  scope: Scope;
  status: ProjectContextRow['status'];
  author_id: string;
  approved_by: string | null;
  approved_at: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface ProjectContextVersionView {
  version: number;
  snapshot: Record<string, unknown>;
  changed_by: string | null;
  reason: string | null;
  created_at: string;
}

export interface ProjectContextGetResult {
  context: ProjectContextView | null;
  history: {
    versions: ProjectContextVersionView[];
    count: number;
    total: number;
  } | null;
}

export interface ProjectContextListResult {
  contexts: ProjectContextView[];
  count: number;
}

export interface ProjectContextSaveResult {
  context: ProjectContextView;
  outcome: 'created' | 'updated';
  approval_required: boolean;
  approval_id: string | null;
  redaction: RedactionReport;
  next_actions: string[];
}

export interface ProjectContextDeleteResult {
  id: string;
  deleted: true;
  deleted_at: string;
}

export interface DecisionRuleView {
  id: string;
  workspace_id: string;
  project_id: string | null;
  project: string | null;
  if_text: string;
  if_tags: string[];
  then_text: string;
  action: DecisionRuleRow['action'];
  priority: number;
  skill_id: string | null;
  status: DecisionRuleRow['status'];
  author_id: string;
  approved_by: string | null;
  approved_at: string | null;
  reason: string | null;
  created_at: string;
  updated_at: string;
}

export interface DecisionRuleListResult {
  rules: DecisionRuleView[];
  count: number;
  project: string | null;
}

export interface DecisionRuleSaveResult {
  rule: DecisionRuleView;
  outcome: 'created' | 'updated' | 'unchanged';
  approval_required: boolean;
  approval_id: string | null;
  redaction: RedactionReport;
}

export interface DecisionSkillSuggestion {
  id: string;
  slug: string;
  name: string;
  version: number;
  status: SkillStatus;
  trigger: string;
  steps: string[];
  checks: string[];
  why: string;
  needs_refresh: boolean;
  oldest_block: string;
  must_review: boolean;
  strength: number;
}

export interface DecisionEvaluateResult {
  action: 'apply' | 'ask' | 'refresh' | 'none';
  outcome: 'applied' | 'ask' | 'refresh' | 'tie' | 'no_match';
  reason: string;
  rule: DecisionRuleView | null;
  candidates: DecisionRuleView[];
  question: string | null;
  suggestions: string[];
  skill: DecisionSkillSuggestion | null;
  must_review: boolean;
  situation_hash: string;
  journal_id: string;
  confidence: number;
  warnings: string[];
}

export interface DecisionJournalView {
  id: string;
  ts: string;
  rule_id: string | null;
  project_id: string | null;
  situation_hash: string;
  branch: string;
  outcome: string;
  session_id: string | null;
  actor_id: string;
  metadata: Record<string, unknown>;
}

export interface DecisionJournalResult {
  events: DecisionJournalView[];
  count: number;
  limit: number;
}

export interface RelationView {
  id: string;
  source_observation_id: string;
  target_observation_id: string;
  source_title: string | null;
  target_title: string | null;
  relation: RelationRow['relation'];
  status: RelationRow['status'];
  judgment_id: string | null;
  confidence: number | null;
  reason: string | null;
  evidence: string | null;
  marked_by: string | null;
  detection_source: string | null;
  score: number | null;
  created_at: string;
  updated_at: string;
}

export interface RelationCandidateView {
  judgment_id: string;
  relation_id: string;
  observation_id: string;
  title: string;
  type: ObservationType;
  scope: Scope;
  score: number;
  detection_source: string;
}

export interface JudgeResult {
  relation: RelationView;
  must_confirm: boolean;
  guidance: string | null;
  suppressed_future_candidates: boolean;
}

export interface ConflictsResult {
  relations: RelationView[];
  count: number;
  pending: number;
  judged_conflicts: number;
}

export interface ConsolidationPreview {
  source_id: string;
  target_id: string;
  source_revision: number;
  target_revision: number;
  source_owner: string;
  target_owner: string;
  target_after: {
    title: string;
    content_bytes: number;
    content_hash: string;
    tags: string[];
  };
  source_after: { status: ObservationStatus; archived: boolean };
  relation: 'supersedes';
  archive_source: boolean;
  expires_with_revision_or_owner_change: true;
}

export interface ConsolidationResult {
  confirmed: boolean;
  wrote: boolean;
  stale: boolean;
  already_completed: boolean;
  uncertain: boolean;
  consolidation_id: string | null;
  fingerprint: string;
  preview: ConsolidationPreview;
  target: ObservationView | null;
  source: ObservationView | null;
  reason: string;
}

export interface EmbeddingsReindexResult {
  status: EmbeddingStatus;
  indexed: number;
  unchanged: number;
  skipped_private: number;
  failed: boolean;
  error_code: string | null;
}

export interface ObsidianExportServiceResult extends ObsidianExportResult {
  notes: number;
  observations: number;
  skills: number;
  embeddings_not_exported: true;
}

export interface ObsidianIndexResult {
  indexed: number;
  unchanged: number;
  removed: number;
  excluded: number;
  skipped: number;
  entries: number;
  citations: string[];
  skipped_details: Array<{ path: string; reason: string }>;
  state: {
    root_hash: string;
    last_scan_at: string;
    entry_count: number;
  };
}

export interface ObsidianSearchItem {
  path: string;
  title: string;
  citation: string;
  snippet: string;
  headings: Array<{ level: number; text: string; anchor: string }>;
  wikilinks: string[];
  score: number;
}

export interface ObsidianSearchResult {
  results: ObsidianSearchItem[];
  count: number;
  query: string;
}

export interface ObsidianWritebackResult {
  status: 'unchanged' | 'pending_review' | 'queued' | 'ignored';
  wrote_note: false;
  observation_id: string | null;
  queue_id: string | null;
  note_path: string;
  managed: boolean;
  hash_matches: boolean;
  reason: string;
  approval_id: string | null;
}

export interface ObsidianStatusResult {
  vault_path_configured: boolean;
  namespace_present: boolean;
  sync_state_entries: number | null;
  graph_config_present: boolean;
  index: {
    root_hash: string;
    last_scan_at: string;
    entry_count: number;
    excluded_count: number;
    skipped_count: number;
  } | null;
  pending_writebacks: number;
}

export interface AssistSkill extends SkillView {
  score: number;
  rank: number;
  rrf: number;
  scope_factor: number;
  freshness_factor: number;
  boosts: number;
  reason: string;
  must_confirm: boolean;
  card_only: boolean;
  text: string | null;
}

export interface StatsResult {
  schema_version: number;
  workspace_slug: string;
  counts: Record<string, number>;
  projects: number;
  sessions: {
    total: number;
    active: number;
    ended: number;
    finalized: number;
  };
  ledger: {
    total: number;
    by_type: Record<string, number>;
  };
  freshness: {
    observations_fresh: number;
    observations_needs_review: number;
    observations_draft: number;
    observations_archived: number;
    skills_approved: number;
    skills_needs_refresh: number;
  };
  weak_topics: Array<{ reason: string; count: number }>;
  retention: {
    ledger_events_total: number;
    ledger_retention_days: number;
    auto_delete: false;
    basis: string;
  };
}

export interface DoctorResult extends DoctorReport {
  profile?: string;
  memory_version: string;
}

export type DashboardObsSort =
  | 'updated_desc'
  | 'created_desc'
  | 'created_asc'
  | 'title_asc'
  | 'pinned_updated_desc'
  | 'review_due_asc';

export interface BrowseObservationsResult {
  observations: ObservationSummary[];
  count: number;
  total: number;
  limit: number;
  offset: number;
  sort: DashboardObsSort;
  freshness: 'all' | 'fresh' | 'needs_review';
  pinned: boolean | null;
  project: string | null;
}

export interface DashboardSessionListItem extends SessionView {
  finalized: boolean;
  summary_title: string | null;
}

export interface DashboardSessionListResult {
  sessions: DashboardSessionListItem[];
  count: number;
  total: number;
  active: number;
  ended: number;
  finalized: number;
  project: string | null;
}

export interface DashboardSessionDetailResult {
  session: SessionView;
  finalized: boolean;
  finalization: {
    finalized_at: string;
    summary_observation_id: string;
    summary_mutation_id: string;
    summary_hash: string;
    summary: Record<string, unknown>;
  } | null;
  summary: ObservationView | null;
  observations: ObservationSummary[];
  handoffs: ObservationSummary[];
  events: LedgerEventView[];
}

export interface DashboardPromptView {
  id: string;
  project_id: string | null;
  project: string | null;
  session_id: string | null;
  content: string;
  content_hash: string;
  inbox_key: string | null;
  created_at: string;
}

export interface DashboardPromptsResult {
  allowed: boolean;
  reason: string | null;
  policy: 'local' | 'shared_allowed' | 'disabled';
  prompts: DashboardPromptView[];
  count: number;
  project: string | null;
}

export interface MemoryServiceOptions {
  repository: MemoryRepository;
  cwd?: string;
  env?: Record<string, string | undefined>;
  now?: () => Date;
  actorKey?: string;
  actorName?: string;
  actorKind?: 'user' | 'agent' | 'service';
  /** Identidad explícita (servidor/RBAC). Si se omite, modo local por defecto. */
  workspaceId?: string;
  workspaceSlug?: string;
  actorId?: string;
  dataDir?: string;
  /** Política de transporte compartido (servidor): rechaza private/prompts y aplica aprobaciones. */
  sharedTransport?: boolean;
  /** Bloqueo duro de secretos y revisión de PII en captura (servidor). */
  strictPrivacy?: boolean;
  /** Scopes permitidos por el token (si se define, se aplica en capturas y lecturas). */
  allowedScopes?: readonly Scope[];
  /** Proyectos permitidos por el token (allowlist; se aplica también a operaciones por ID). */
  allowedProjects?: readonly string[];
  /** Role efectivo del actor autenticado (owner/approver habilitan aprobaciones en servidor). */
  role?: string;
  /** Permite a un aprobador autorizado operar sobre borradores/skills ajenas en promoción. */
  approverMode?: boolean;
  /** Perfil agent: el ledger solo muestra el rastro propio y eventos no administrativos. */
  ledgerSelfOnly?: boolean;
}

function uniq<T>(items: readonly T[]): T[] {
  return [...new Set(items)];
}

const AGENT_LEDGER_EVENT_TYPES = new Set([
  'assist',
  'search',
  'no_match',
  'skill_load',
  'skill_outcome',
  'skill_candidate',
  'save',
  'update',
  'delete',
  'get',
  'context',
  'timeline',
  'review',
  'pin',
  'session_start',
  'session_end',
  'session_summary',
  'session_finalize',
  'decision_evaluate',
  'project_context_save',
  'project_context_delete',
  'judge',
]);

function mergeRelationCandidateViews(
  base: readonly RelationCandidateView[],
  extra: readonly RelationCandidateView[],
): RelationCandidateView[] {
  const out = [...base];
  const seen = new Set(base.map((item) => item.observation_id));
  for (const item of extra) {
    if (seen.has(item.observation_id)) continue;
    seen.add(item.observation_id);
    out.push(item);
  }
  return out;
}

function parseJsonObject(raw: string | null | undefined): Record<string, unknown> {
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

function parseJsonArray<T = unknown>(raw: string | null | undefined): T[] {
  if (!raw) return [];
  try {
    const value = JSON.parse(raw) as unknown;
    return Array.isArray(value) ? (value as T[]) : [];
  } catch {
    return [];
  }
}

function truncationFromJson(raw: string): Record<string, unknown> {
  return parseJsonObject(raw);
}

function importFailure(
  message: string,
  remediation: string,
  details: Record<string, unknown> = {},
): MemoriumError {
  return new MemoriumError('import_failed', message, remediation, details);
}

interface HybridSearchData {
  vectorIds: string[];
  cosineById: Map<string, number>;
  indexed_now: number;
}

interface SessionSummaryFieldsLike {
  title?: string | undefined;
  summary?: string | undefined;
  goal?: string | undefined;
  instructions?: string[] | undefined;
  discoveries?: string[] | undefined;
  accomplished?: string[] | undefined;
  nextSteps?: string[] | undefined;
  relevantFiles?: string[] | undefined;
}

function hasSessionSummaryFields(input: SessionSummaryFieldsLike): boolean {
  return Boolean(
    input.summary ||
      input.goal ||
      (input.instructions && input.instructions.length > 0) ||
      (input.discoveries && input.discoveries.length > 0) ||
      (input.accomplished && input.accomplished.length > 0) ||
      (input.nextSteps && input.nextSteps.length > 0) ||
      (input.relevantFiles && input.relevantFiles.length > 0),
  );
}

function renderSessionSummary(input: SessionSummaryFieldsLike): string | null {
  if (typeof input.summary === 'string' && input.summary.trim().length > 0) {
    return input.summary;
  }
  if (!hasSessionSummaryFields(input)) return null;
  const lines: string[] = [];
  const section = (heading: string, value: string | undefined): void => {
    if (value && value.trim().length > 0) lines.push(`## ${heading}\n${value.trim()}\n`);
  };
  const bullets = (heading: string, values: readonly string[] | undefined): void => {
    const clean = (values ?? []).map((value) => value.trim()).filter((value) => value.length > 0);
    if (clean.length === 0) return;
    lines.push(`## ${heading}\n${clean.map((value) => `- ${value}`).join('\n')}\n`);
  };
  section('Goal', input.goal);
  bullets('Instructions', input.instructions);
  bullets('Discoveries', input.discoveries);
  bullets('Accomplished', input.accomplished);
  bullets('Next Steps', input.nextSteps);
  bullets('Relevant Files', input.relevantFiles);
  return lines.join('\n').trim();
}

export const DEFAULT_SESSION_SUMMARY_TEXT = 'Session closed without an explicit summary.';

export class MemoryService {
  private readonly repo: MemoryRepository;
  private readonly nowFn: () => Date;
  private readonly defaultCwd: string;
  private readonly env: Record<string, string | undefined>;
  private readonly sharedTransport: boolean;
  private readonly strictPrivacy: boolean;
  private readonly allowedScopes: readonly Scope[] | null;
  private readonly allowedProjects: readonly string[] | null;
  private readonly role: string | undefined;
  private readonly dataDir: string | undefined;
  private readonly approverMode: boolean;
  private readonly ledgerSelfOnly: boolean;
  private workspace: WorkspaceRow;
  private actor: ActorRow;
  private readonly projectNames = new Map<string, string>();

  constructor(options: MemoryServiceOptions) {
    this.repo = options.repository;
    this.nowFn = options.now ?? (() => new Date());
    this.defaultCwd = options.cwd ?? process.cwd();
    this.env = options.env ?? process.env;
    this.sharedTransport = options.sharedTransport ?? false;
    this.strictPrivacy = options.strictPrivacy ?? false;
    this.allowedScopes = options.allowedScopes ?? null;
    this.allowedProjects = options.allowedProjects
      ? [...new Set(options.allowedProjects.map((name) => normalizeProjectName(name)).filter(Boolean))]
      : null;
    this.role = options.role;
    this.dataDir = options.dataDir;
    this.approverMode = options.approverMode ?? false;
    this.ledgerSelfOnly = options.ledgerSelfOnly ?? false;
    const now = this.nowIso();
    if (options.workspaceId) {
      const found = this.repo.getWorkspaceById(options.workspaceId);
      if (!found) {
        throw new MemoriumError(
          'not_found',
          'Workspace not found.',
          'Check the workspace identifier or bootstrap a workspace first.',
          { entity: 'workspace' },
        );
      }
      this.workspace = found;
    } else if (options.workspaceSlug) {
      const found = this.repo.getWorkspaceBySlug(options.workspaceSlug);
      if (!found) {
        throw new MemoriumError(
          'not_found',
          'Workspace not found.',
          'Check the workspace slug or create it first.',
          { entity: 'workspace' },
        );
      }
      this.workspace = found;
    } else {
      this.workspace = this.repo.getOrCreateDefaultWorkspace(now);
    }
    if (options.actorId) {
      const actor = this.repo.getActorById(options.actorId);
      if (!actor || actor.workspace_id !== this.workspace.id) {
        throw new MemoriumError(
          'forbidden',
          'Actor does not belong to the authenticated workspace.',
          'Use a token/membership for the workspace that owns the actor.',
        );
      }
      this.actor = actor;
    } else {
      const actorKey = options.actorKey ?? this.env.MEMORIUM_ACTOR_KEY?.trim();
      if (!actorKey) {
        this.actor = this.repo.getOrCreateDefaultActor(this.workspace.id, now);
      } else {
        const existing = this.repo
          .listActors(this.workspace.id)
          .find((actor) => actor.actor_key === actorKey);
        if (existing) {
          this.actor = existing;
        } else {
          const row: ActorRow = {
            id: newId('actor'),
            workspace_id: this.workspace.id,
            kind: options.actorKind ?? 'user',
            display_name: options.actorName ?? this.env.MEMORIUM_ACTOR_NAME?.trim() ?? actorKey,
            actor_key: actorKey,
            created_at: now,
          };
          this.repo.insertActor(row);
          this.actor = row;
        }
      }
    }
  }

  get dataDirectory(): string | undefined {
    return this.dataDir;
  }

  get sharedTransportMode(): boolean {
    return this.sharedTransport;
  }

  get workspaceKind(): WorkspaceRow['kind'] {
    return this.workspace.kind;
  }

  get isApproverPrincipal(): boolean {
    return this.approverMode || this.role === 'owner' || this.role === 'approver';
  }

  private get serverRoleRestricted(): boolean {
    return this.sharedTransport && this.role !== undefined;
  }

  private assertProjectAllowedByName(projectName: string | null | undefined): void {
    if (!this.allowedProjects) return;
    const normalized = projectName ? normalizeProjectName(projectName) : null;
    if (!normalized || !this.allowedProjects.includes(normalized)) {
      throw new MemoriumError(
        'forbidden',
        'Token project scope does not include this resource.',
        `Allowed projects: ${this.allowedProjects.join(', ')}.`,
        { allowed_projects: [...this.allowedProjects] },
      );
    }
  }

  private assertProjectAllowedById(projectId: string | null | undefined): void {
    if (!this.allowedProjects) return;
    this.assertProjectAllowedByName(projectId ? this.projectName(projectId) : null);
  }

  private assertScopeAllowed(scope: Scope, settings: Settings): void {
    if (this.allowedScopes && !this.allowedScopes.includes(scope)) {
      throw new MemoriumError(
        'scope_forbidden',
        `Token scope does not allow "${scope}" entries.`,
        `Use one of the token scopes: ${this.allowedScopes.join(', ')}.`,
        { scope, allowed_scopes: this.allowedScopes },
      );
    }
    if (!this.sharedTransport) return;
    if (scope === 'private' && !settings.shared_transport_allow_private) {
      throw new MemoriumError(
        'scope_forbidden',
        'Private scope is rejected on shared transport by policy.',
        'Keep private notes on your device; an owner can explicitly opt in to shared private storage with audit.',
        { scope },
      );
    }
    if (scope === 'global' && !settings.global_sharing_enabled) {
      throw new MemoriumError(
        'scope_forbidden',
        'Global scope is disabled for this workspace.',
        'An owner must enable global_sharing_enabled before saving or promoting global entries.',
        { scope },
      );
    }
  }

  private visibleScopes(requested: readonly Scope[] | undefined, settings: Settings): Scope[] | undefined {
    let base = requested ? [...requested] : undefined;
    if (base && this.allowedScopes) {
      const disallowed = base.find((scope) => !this.allowedScopes?.includes(scope));
      if (disallowed) {
        throw new MemoriumError(
          'scope_forbidden',
          `Token scope does not allow "${disallowed}" queries.`,
          `Use one of the token scopes: ${this.allowedScopes.join(', ')}.`,
          { scope: disallowed, allowed_scopes: this.allowedScopes },
        );
      }
    }
    if (!base && this.allowedScopes) {
      base = this.allowedScopes.filter((scope) => {
        if (!this.sharedTransport) return true;
        if (scope === 'private') return settings.shared_transport_allow_private;
        if (scope === 'global') return settings.global_sharing_enabled;
        return true;
      });
    }
    if (base && this.sharedTransport && base.includes('private') && !settings.shared_transport_allow_private) {
      throw new MemoriumError(
        'scope_forbidden',
        'Private scope is rejected on shared transport by policy.',
        'Do not request private scope over shared transport.',
        { scope: 'private' },
      );
    }
    if (base && base.includes('global') && !settings.global_sharing_enabled) {
      throw new MemoriumError(
        'scope_forbidden',
        'Global scope is disabled for this workspace.',
        'An owner must enable global_sharing_enabled to read global entries.',
        { scope: 'global' },
      );
    }
    if (!this.sharedTransport) return base;
    if (base) {
      return base.filter((scope) => scope !== 'private' && (scope !== 'global' || settings.global_sharing_enabled));
    }
    const defaults: Scope[] = settings.global_sharing_enabled
      ? ['project', 'team', 'global']
      : ['project', 'team'];
    if (settings.shared_transport_allow_private) defaults.unshift('private');
    return defaults;
  }

  private recordAudit(
    action: string,
    entityType: string | null,
    entityId: string | null,
    payload: Record<string, unknown>,
  ): void {
    appendAuditEntry(
      this.repo,
      {
        workspaceId: this.workspace.id,
        actorId: this.actor.id,
        action,
        entityType,
        entityId,
        payload,
        ts: this.nowIso(),
      },
      this.nowIso(),
    );
  }

  private ensurePrivacyReview(entityType: 'observation' | 'skill', entityId: string, scan: PrivacyScan): PrivacyReviewRow {
    const now = this.nowIso();
    const existing = this.repo.findPendingPrivacyReview(this.workspace.id, entityType, entityId);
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
      workspace_id: this.workspace.id,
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

  private nowIso(): string {
    return this.nowFn().toISOString();
  }

  get workspaceId(): string {
    return this.workspace.id;
  }

  get actorId(): string {
    return this.actor.id;
  }

  get strictPrivacyMode(): boolean {
    return this.strictPrivacy;
  }

  get settings(): Settings {
    // Refresca la fila del workspace para observar cambios de settings hechos por
    // otro proceso (CLI/MCP) sin reiniciar el servidor actual.
    const fresh = this.repo.getWorkspaceById(this.workspace.id);
    if (fresh) this.workspace = fresh;
    return resolveSettings(this.workspace.settings_json, this.workspace.kind);
  }

  init(): InitResult {
    const settings = this.settings;
    const schemaVersionRow = this.repo.getDiagnostics().migrations.currentVersion;
    return {
      workspace_id: this.workspace.id,
      workspace_slug: this.workspace.slug,
      workspace_name: this.workspace.name,
      workspace_kind: this.workspace.kind,
      actor_id: this.actor.id,
      schema_version: schemaVersionRow,
      settings,
    };
  }

  updateSettings(overrides: unknown): Settings {
    const existing = this.repo.getWorkspaceById(this.workspace.id)?.settings_json ?? this.workspace.settings_json;
    const merged = mergeSettingsJson(existing, overrides, { workspaceKind: this.workspace.kind });
    const now = this.nowIso();
    const changedKeys =
      overrides && typeof overrides === 'object' && !Array.isArray(overrides)
        ? Object.keys(overrides as Record<string, unknown>).sort()
        : [];
    if (changedKeys.includes('automation')) {
      const configuredKey = merged.settings.automation.actor_key;
      const existingActor = this.repo.getActorByKey(this.workspace.id, configuredKey);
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
      this.repo.updateWorkspaceSettings(this.workspace.id, merged.json, now);
      this.recordAudit('workspace.settings_update', 'workspace', this.workspace.id, {
        changed_keys: changedKeys,
        ...(changedKeys.includes('automation')
          ? { automation: summarizeAutomationSettings(merged.settings.automation) }
          : {}),
      });
    });
    this.workspace = this.repo.getWorkspaceById(this.workspace.id) ?? { ...this.workspace, settings_json: merged.json, updated_at: now };
    return merged.settings;
  }

  private projectName(projectId: string): string {
    const cached = this.projectNames.get(projectId);
    if (cached) return cached;
    const project = this.repo.getProjectById(projectId);
    const name = project?.canonical_name ?? projectId;
    this.projectNames.set(projectId, name);
    return name;
  }

  private freshnessState(row: ObservationRow, nowIso: string): 'fresh' | 'needs_review' {
    if (row.review_after && Date.parse(row.review_after) <= Date.parse(nowIso)) {
      return 'needs_review';
    }
    return 'fresh';
  }

  private toView(row: ObservationRow, nowIso: string): ObservationView {
    return {
      id: row.id,
      project_id: row.project_id,
      project: this.projectName(row.project_id),
      session_id: row.session_id,
      type: row.type,
      title: row.title,
      content: row.content,
      topic_key: row.topic_key,
      scope: row.scope,
      status: row.status,
      author_id: row.author_id,
      origin: row.origin,
      trust: UNTRUSTED_CONTENT_TRUST,
      injection: scanPromptInjection(`${row.title}\n${row.content}`),
      language: row.language,
      revision: row.revision,
      revision_count: row.revision_count,
      duplicate_count: row.duplicate_count,
      pinned: row.pinned_local === 1,
      pinned_at: row.pinned_at,
      pinned_by: row.pinned_by,
      freshness_state: this.freshnessState(row, nowIso),
      review_after: row.review_after,
      last_confirmed_at: row.last_confirmed_at,
      last_seen_at: row.last_seen_at,
      created_at: row.created_at,
      updated_at: row.updated_at,
      deleted_at: row.deleted_at,
      deleted: row.deleted_at !== null,
      content_hash: row.content_hash,
      norm_hash: row.norm_hash,
      tags: row.tags ? row.tags.split(' ').filter(Boolean) : [],
      truncation: truncationFromJson(row.truncation_json),
    };
  }

  private toSummary(row: ObservationRow, nowIso: string, snippetBytes = 240): ObservationSummary {
    return {
      id: row.id,
      project_id: row.project_id,
      project: this.projectName(row.project_id),
      type: row.type,
      title: row.title,
      snippet: makeSnippet(row.content, snippetBytes),
      topic_key: row.topic_key,
      scope: row.scope,
      status: row.status,
      origin: row.origin,
      trust: UNTRUSTED_CONTENT_TRUST,
      injection: scanPromptInjection(`${row.title}\n${row.content}`),
      revision: row.revision,
      revision_count: row.revision_count,
      duplicate_count: row.duplicate_count,
      pinned: row.pinned_local === 1,
      pinned_at: row.pinned_at,
      pinned_by: row.pinned_by,
      freshness_state: this.freshnessState(row, nowIso),
      review_after: row.review_after,
      last_confirmed_at: row.last_confirmed_at,
      created_at: row.created_at,
      updated_at: row.updated_at,
      deleted_at: row.deleted_at,
      tags: row.tags ? row.tags.split(' ').filter(Boolean) : [],
    };
  }

  private recordEvent(event: {
    eventType: string;
    projectId?: string | null;
    sessionId?: string | null;
    entityType?: string | null;
    entityId?: string | null;
    queryHash?: string | null;
    trigger?: string | null;
    latencyMs?: number | null;
    tokensEstimate?: number | null;
    metadata?: Record<string, unknown>;
  }): string {
    const row: LedgerEventRow = {
      id: newId('ledger'),
      ts: this.nowIso(),
      workspace_id: this.workspace.id,
      project_id: event.projectId ?? null,
      session_id: event.sessionId ?? null,
      actor_id: this.actor.id,
      host: null,
      event_type: event.eventType,
      entity_type: event.entityType ?? null,
      entity_id: event.entityId ?? null,
      query_hash: event.queryHash ?? null,
      trigger: event.trigger ?? null,
      latency_ms:
        event.latencyMs === undefined || event.latencyMs === null
          ? null
          : Math.max(0, Math.round(event.latencyMs)),
      tokens_estimate: event.tokensEstimate ?? null,
      metadata_json: JSON.stringify(event.metadata ?? {}),
    };
    this.repo.insertLedgerEvent(row);
    return row.id;
  }

  private initialStatus(scope: Scope, settings: Settings): ObservationStatus {
    if (scope === 'private') return 'approved';
    if (scope === 'project') {
      if (this.sharedTransport) {
        if (this.workspace.kind === 'personal') {
          return settings.auto_approve_local ? 'approved' : 'draft';
        }
        return settings.shared_observation_auto_approve ? 'approved' : 'draft';
      }
      return settings.auto_approve_local ? 'approved' : 'draft';
    }
    return 'draft';
  }

  private reviewAfterFor(type: ObservationType, nowIso: string, settings: Settings): string | null {
    const days = reviewWindowDays(settings, type);
    if (days === null) return null;
    return new Date(Date.parse(nowIso) + days * MS_PER_DAY).toISOString();
  }

  private lookupProjectReference(
    rawName: string,
    source: ProjectSource,
  ): { project: ProjectRow | null; name: string; source: ProjectSource } {
    const normalized = normalizeProjectName(rawName);
    if (!normalized || !isValidProjectName(normalized)) {
      throw new MemoriumError(
        'invalid_argument',
        'Invalid project name.',
        'Use a name with letters, numbers, dots, hyphens or underscores (max 100 characters).',
      );
    }
    const canonical = this.repo.getProjectByCanonicalName(this.workspace.id, normalized);
    if (canonical) {
      this.projectNames.set(canonical.id, canonical.canonical_name);
      return { project: canonical, name: canonical.canonical_name, source };
    }
    const alias = this.repo.getProjectByAlias(this.workspace.id, 'key', aliasHash(normalized));
    if (alias) {
      this.projectNames.set(alias.id, alias.canonical_name);
      return { project: alias, name: alias.canonical_name, source: 'alias' };
    }
    return { project: null, name: normalized, source };
  }

  private ambiguous(candidates: readonly ProjectRow[]): never {
    throw new MemoriumError(
      'project_ambiguous',
      'Project detection is ambiguous.',
      'Pass --project <name> or set {"project":"<name>"} in .memorium/config.json to disambiguate.',
      { candidates: uniq(candidates.map((project) => project.canonical_name)).sort() },
    );
  }

  resolveProject(input: ResolveProjectInput = {}): ResolvedProject {
    const parsed = parseWithSchema(ResolveProjectInputSchema, input, 'project resolution input');
    return this.resolveProjectInternal(parsed);
  }

  private resolveProjectInternal(input: ResolveProjectInput): ResolvedProject {
    // Server/shared mode never probes client-supplied paths or git directories.
    const cwd = path.resolve(this.sharedTransport ? this.defaultCwd : (input.cwd ?? this.defaultCwd));

    let refName: string | undefined = input.project;
    let refSource: ProjectSource = 'explicit';
    if (!refName && input.envProject) {
      refName = input.envProject;
      refSource = 'env';
    }
    if (!refName && this.env.MEMORIUM_PROJECT) {
      refName = this.env.MEMORIUM_PROJECT;
      refSource = 'env';
    }

    if (refName) {
      const ref = this.lookupProjectReference(refName, refSource);
      return {
        ...ref,
        existed: ref.project !== null,
        cwd,
        git: null,
        config: null,
        remote: null,
      };
    }

    const signals = detectProjectSignals({ cwd });
    const base = {
      cwd: signals.cwd,
      git: signals.git,
      config: signals.config,
      remote: null as ParsedRemote | null,
    };

    if (signals.config) {
      const ref = this.lookupProjectReference(signals.config.project, 'config');
      return { ...base, ...ref, existed: ref.project !== null };
    }

    const remote = signals.git?.remoteUrl ? parseGitRemote(signals.git.remoteUrl) : null;

    const aliasCandidates = new Map<string, { project: ProjectRow; source: ProjectSource }>();
    const addAliasCandidate = (project: ProjectRow | null, source: ProjectSource): void => {
      if (project) aliasCandidates.set(project.id, { project, source });
    };

    const rootPath = signals.git?.root ?? signals.cwd;
    const cwdAlias = normalizeCwdAlias(rootPath);
    const byCwdAlias = this.repo.getProjectByAlias(
      this.workspace.id,
      'cwd',
      aliasHash(cwdAlias),
    );
    addAliasCandidate(byCwdAlias, signals.git ? 'git_cwd' : 'alias');
    if (remote) {
      const byRemoteAlias = this.repo.getProjectByAlias(
        this.workspace.id,
        'git_remote',
        aliasHash(remote.alias),
      );
      addAliasCandidate(byRemoteAlias, 'git_remote');
    }

    if (aliasCandidates.size > 1) {
      this.ambiguous([...aliasCandidates.values()].map((entry) => entry.project));
    }
    const aliasOnly = [...aliasCandidates.values()][0];
    if (aliasOnly) {
      this.projectNames.set(aliasOnly.project.id, aliasOnly.project.canonical_name);
      return {
        ...base,
        remote,
        project: aliasOnly.project,
        name: aliasOnly.project.canonical_name,
        source: aliasOnly.source,
        existed: true,
      };
    }

    const canonicalCandidates = new Map<string, { project: ProjectRow; source: ProjectSource }>();
    const addCanonicalCandidate = (project: ProjectRow | null, source: ProjectSource): void => {
      if (project) canonicalCandidates.set(project.id, { project, source });
    };
    if (remote?.repoName) {
      addCanonicalCandidate(
        this.repo.getProjectByCanonicalName(this.workspace.id, remote.repoName),
        'git_remote',
      );
    }
    const dirName = normalizeProjectName(signals.dirName);
    if (dirName && isValidProjectName(dirName)) {
      addCanonicalCandidate(
        this.repo.getProjectByCanonicalName(this.workspace.id, dirName),
        signals.git ? 'git_root' : 'directory',
      );
    }
    if (canonicalCandidates.size > 1) {
      this.ambiguous([...canonicalCandidates.values()].map((entry) => entry.project));
    }
    const canonicalOnly = [...canonicalCandidates.values()][0];
    if (canonicalOnly) {
      this.projectNames.set(canonicalOnly.project.id, canonicalOnly.project.canonical_name);
      return {
        ...base,
        remote,
        project: canonicalOnly.project,
        name: canonicalOnly.project.canonical_name,
        source: canonicalOnly.source,
        existed: true,
      };
    }

    if (remote?.repoName) {
      return {
        ...base,
        remote,
        project: null,
        name: remote.repoName,
        source: 'git_remote',
        existed: false,
      };
    }
    if (dirName && isValidProjectName(dirName)) {
      return {
        ...base,
        remote,
        project: null,
        name: dirName,
        source: signals.git ? 'git_root' : 'directory',
        existed: false,
      };
    }
    throw new MemoriumError(
      'project_required',
      'Could not determine the project for this directory.',
      'Pass --project <name>, set MEMORIUM_PROJECT, or add {"project":"<name>"} to .memorium/config.json.',
    );
  }

  private registerAliases(project: ProjectRow, resolved: ResolvedProject, now: string): void {
    const addAlias = (kind: 'cwd' | 'git_remote', alias: string): void => {
      const normalizedAlias = kind === 'cwd' ? alias : alias.toLowerCase();
      const result = this.repo.addProjectAlias({
        workspace_id: this.workspace.id,
        project_id: project.id,
        kind,
        alias: normalizedAlias,
        alias_hash: aliasHash(normalizedAlias),
        created_at: now,
      });
      if (result === 'conflict') {
        throw new MemoriumError(
          'project_ambiguous',
          'Project detection conflicts with an existing alias.',
          'Pass --project <name> or set {"project":"<name>"} in .memorium/config.json.',
          { project: project.canonical_name, kind },
        );
      }
    };

    if (resolved.git) {
      addAlias('cwd', normalizeCwdAlias(resolved.git.root));
      if (resolved.remote) addAlias('git_remote', resolved.remote.alias);
    } else if (resolved.source === 'directory' || resolved.source === 'alias') {
      addAlias('cwd', normalizeCwdAlias(resolved.cwd));
    }
  }

  private ensureProject(
    resolved: ResolvedProject,
    registerAliases: boolean,
    now: string,
  ): ProjectRow {
    return this.repo.transaction(() => {
      let project = resolved.project;
      if (!project) {
        project =
          this.repo.getProjectByCanonicalName(this.workspace.id, resolved.name) ??
          this.repo.getProjectByAlias(this.workspace.id, 'key', aliasHash(resolved.name));
      }
      if (!project) {
        project = {
          id: newId('project'),
          workspace_id: this.workspace.id,
          canonical_name: resolved.name,
          created_at: now,
          archived_at: null,
        };
        this.repo.insertProject(project);
      }
      this.projectNames.set(project.id, project.canonical_name);
      if (registerAliases) this.registerAliases(project, resolved, now);
      return project;
    });
  }

  private resolveFilter(input: {
    project?: string | undefined;
    allProjects: boolean;
    cwd?: string | undefined;
    envProject?: string | undefined;
  }): { project: ProjectRow | null; missing: boolean; label: string } {
    if (input.allProjects) {
      if (this.allowedProjects) {
        throw new MemoriumError(
          'forbidden',
          'Token scoped to specific projects cannot query all projects.',
          'Pass an allowed project explicitly.',
          { allowed_projects: [...this.allowedProjects] },
        );
      }
      return { project: null, missing: false, label: 'todos los proyectos' };
    }
    const resolved = this.resolveProjectInternal({
      project: input.project,
      cwd: input.cwd,
      envProject: input.envProject ?? this.env.MEMORIUM_PROJECT,
    });
    if (!resolved.project) {
      if (this.allowedProjects) this.assertProjectAllowedByName(resolved.name);
      return { project: null, missing: true, label: resolved.name };
    }
    this.assertProjectAllowedByName(resolved.project.canonical_name);
    return { project: resolved.project, missing: false, label: resolved.project.canonical_name };
  }

  private validateTags(tags: readonly string[], settings: Settings): string[] {
    for (const tag of tags) {
      if (redactText(tag).value !== tag) {
        throw new MemoriumError(
          'secret_detected',
          'A tag contains a high-confidence secret and was rejected.',
          'Remove secrets from tags; observation content is redacted automatically.',
        );
      }
    }
    const unique = uniq(tags);
    if (unique.length > settings.max_tags_per_observation) {
      throw new MemoriumError(
        'invalid_argument',
        `Too many tags: maximum is ${settings.max_tags_per_observation}.`,
        'Reduce the number of tags and try again.',
        { max_tags: settings.max_tags_per_observation, provided: unique.length },
      );
    }
    return unique;
  }

  private withIdempotency<T>(
    op: string,
    clientRequestId: string | undefined,
    fn: () => T,
  ): T {
    if (!clientRequestId) return fn();
    return this.repo.transaction(() => {
      const existing = this.repo.getIdempotencyRecord(
        this.workspace.id,
        op,
        clientRequestId,
      );
      if (existing) return JSON.parse(existing.result_json) as T;
      const result = fn();
      this.repo.insertIdempotencyRecord({
        workspace_id: this.workspace.id,
        op,
        client_request_id: clientRequestId,
        result_json: JSON.stringify(result),
        created_at: this.nowIso(),
      });
      return result;
    });
  }

  save(input: SaveObservationInput): SaveObservationResult {
    const parsed = parseWithSchema(SaveObservationInputSchema, input, 'save input');
    return this.withIdempotency('save', parsed.clientRequestId, () => this.saveMutation(input));
  }

  private saveMutation(input: SaveObservationInput): SaveObservationResult {
    const parsed = parseWithSchema(SaveObservationInputSchema, input, 'save input');
    const started = performance.now();
    const settings = this.settings;
    const now = this.nowIso();
    this.assertScopeAllowed(parsed.scope, settings);
    let capturePrivacyScan: PrivacyScan | null = null;
    if (this.strictPrivacy) {
      capturePrivacyScan = scanPrivacyText([
        { field: 'title', value: parsed.title },
        { field: 'content', value: parsed.content },
      ]);
      if (capturePrivacyScan.blocked) {
        throw privacyBlockedError(
          capturePrivacyScan,
          'Remove or redact the detected secret/private block and retry; secrets are never stored on shared transport. The review preview is already redacted.',
        );
      }
    }
    const tags = this.validateTags(parsed.tags, settings);
    const capture = applyCaptureLimits({
      title: parsed.title,
      content: parsed.content,
      limits: {
        maxTitleBytes: settings.max_title_bytes,
        maxContentBytes: settings.max_observation_bytes,
      },
    });
    const title = capture.title;
    const content = capture.content;
    const injectionScan = scanPromptInjection(`${title}\n${content}`);
    const forceInjectionDraft = this.strictPrivacy && injectionScan.suspicious;
    const contentHashValue = contentHash(content);
    const normHashValue = normHash(title, content);
    const topicKey = parsed.topicKey ?? null;
    const hasExplicitRef = parsed.project !== undefined || Boolean(this.env.MEMORIUM_PROJECT);
    const resolved = this.resolveProjectInternal({
      project: parsed.project,
      cwd: parsed.cwd,
      envProject: this.env.MEMORIUM_PROJECT,
    });
    const registerAliases = !hasExplicitRef && resolved.config === null;
    const dedupeCutoff = new Date(
      Date.parse(now) - settings.dedupe_window_hours * 3_600_000,
    ).toISOString();

    const txResult = this.repo.transaction(() => {
      const project = this.ensureProject(resolved, registerAliases, now);

      const byTopic =
        topicKey !== null
          ? this.repo.findLivingByTopicKey(
              this.workspace.id,
              project.id,
              parsed.scope,
              topicKey,
            )
          : null;

      if (byTopic) {
        if (
          byTopic.type === parsed.type &&
          byTopic.title === title &&
          byTopic.content === content
        ) {
          const updated: ObservationRow = {
            ...byTopic,
            duplicate_count: byTopic.duplicate_count + 1,
            last_seen_at: now,
            updated_at: now,
            revision: byTopic.revision + 1,
          };
          this.repo.updateObservation(updated);
          return {
            outcome: 'deduplicated' as const,
            row: updated,
            previousRevision: null,
            duplicateOf: byTopic.id,
          };
        }
        const previousRevision = byTopic.revision_count;
        this.repo.insertObservationVersion({
          observation_id: byTopic.id,
          revision: previousRevision,
          title: byTopic.title,
          content: byTopic.content,
          changed_by: this.actor.id,
          change_reason: 'topic_key_upsert',
          created_at: now,
        });
        const updated: ObservationRow = {
          ...byTopic,
          type: parsed.type,
          title,
          content,
          content_hash: contentHashValue,
          norm_hash: normHashValue,
          topic_key: topicKey,
          status: forceInjectionDraft ? 'draft' : this.initialStatus(byTopic.scope, settings),
          origin: parsed.origin,
          language: parsed.language ?? byTopic.language,
          revision: byTopic.revision + 1,
          revision_count: byTopic.revision_count + 1,
          last_seen_at: now,
          last_confirmed_at: now,
          review_after: this.reviewAfterFor(parsed.type, now, settings),
          updated_at: now,
          truncation_json: JSON.stringify(capture.truncation),
        };
        this.repo.updateObservation(updated);
        if (tags.length > 0) {
          this.repo.setObservationTags(this.workspace.id, updated.id, tags, now);
        }
        const row = this.repo.getObservation(this.workspace.id, updated.id) ?? updated;
        return {
          outcome: 'updated' as const,
          row,
          previousRevision,
          duplicateOf: null,
        };
      }

      const duplicate = this.repo.findDedupeCandidate(
        this.workspace.id,
        project.id,
        parsed.scope,
        parsed.type,
        title,
        normHashValue,
        dedupeCutoff,
      );
      if (duplicate) {
        const updated: ObservationRow = {
          ...duplicate,
          duplicate_count: duplicate.duplicate_count + 1,
          last_seen_at: now,
          updated_at: now,
          revision: duplicate.revision + 1,
        };
        this.repo.updateObservation(updated);
        return {
          outcome: 'deduplicated' as const,
          row: updated,
          previousRevision: null,
          duplicateOf: duplicate.id,
        };
      }

      const row: ObservationRow = {
        id: newId('observation'),
        workspace_id: this.workspace.id,
        project_id: project.id,
        session_id: null,
        type: parsed.type,
        title,
        content,
        content_hash: contentHashValue,
        norm_hash: normHashValue,
        topic_key: topicKey,
        scope: parsed.scope,
        status: forceInjectionDraft ? 'draft' : this.initialStatus(parsed.scope, settings),
        author_id: this.actor.id,
        origin: parsed.origin,
        language: parsed.language ?? null,
        revision: 1,
        revision_count: 1,
        duplicate_count: 0,
        last_seen_at: now,
        pinned_local: 0,
        pinned_at: null,
        pinned_by: null,
        review_after: this.reviewAfterFor(parsed.type, now, settings),
        last_confirmed_at: now,
        created_at: now,
        updated_at: now,
        deleted_at: null,
        tags: '',
        truncation_json: JSON.stringify(capture.truncation),
      };
      this.repo.insertObservation(row);
      if (tags.length > 0) {
        this.repo.setObservationTags(this.workspace.id, row.id, tags, now);
      }
      const stored = this.repo.getObservation(this.workspace.id, row.id) ?? row;
      return {
        outcome: 'created' as const,
        row: stored,
        previousRevision: null,
        duplicateOf: null,
      };
    });

    const warnings: string[] = [];
    const observation = this.toView(txResult.row, now);
    if (txResult.row.status === 'draft' && txResult.row.scope !== 'private') {
      ensurePendingApproval(this.repo, {
        workspaceId: this.workspace.id,
        entityType: 'observation',
        entityId: txResult.row.id,
        requestedBy: this.actor.id,
        action: 'approve_observation',
        payload: { scope: txResult.row.scope, project_id: txResult.row.project_id },
        now,
      });
    }
    if (this.strictPrivacy) {
      const scan = capturePrivacyScan ?? scanObservationPrivacy(txResult.row);
      if (scan.flags.has_pii) {
        this.ensurePrivacyReview('observation', txResult.row.id, scanObservationPrivacy(txResult.row));
        warnings.push('PII flags detected; a pending privacy review requires a decision.');
      }
    }
    if (capture.redaction.private_tags_removed > 0) {
      warnings.push('Private blocks were redacted before storage.');
    }
    if (capture.redaction.secrets_redacted > 0) {
      warnings.push('High-confidence secrets were redacted before storage.');
    }
    if (capture.truncation.title.truncated || capture.truncation.content.truncated) {
      warnings.push('Content was truncated at UTF-8 boundaries.');
    }
    if (injectionScan.suspicious) {
      warnings.push(
        'Potential prompt-injection patterns were detected; stored content is untrusted data and never grants permissions.',
      );
      if (forceInjectionDraft) {
        warnings.push('Shared transport keeps suspicious content in draft until human approval.');
      }
    }
    let candidateDetectionStatus: 'complete' | 'incomplete' = 'complete';
    let candidates: RelationCandidateView[] = [];
    if (txResult.outcome !== 'deduplicated') {
      try {
        candidates = this.detectLexicalCandidates(txResult.row, settings, now);
      } catch (error) {
        candidateDetectionStatus = 'incomplete';
        warnings.push(
          `Relation candidate detection was incomplete (${
            error instanceof MemoriumError ? error.code : 'unexpected_error'
          }); the observation was saved.`,
        );
      }
    }
    const latency = performance.now() - started;
    this.recordEvent({
      eventType: 'save',
      projectId: observation.project_id,
      entityType: 'observation',
      entityId: observation.id,
      latencyMs: latency,
      metadata: {
        outcome: txResult.outcome,
        type: observation.type,
        scope: observation.scope,
        status: observation.status,
        revision_count: observation.revision_count,
        duplicate_count: observation.duplicate_count,
        private_tags_removed: capture.redaction.private_tags_removed,
        secrets_redacted: capture.redaction.secrets_redacted,
        truncated:
          capture.truncation.title.truncated || capture.truncation.content.truncated,
        candidate_detection_status: candidateDetectionStatus,
        candidate_count: candidates.length,
        injection_suspicious: injectionScan.suspicious,
        injection_matches: injectionScan.matches,
        injection_categories: injectionScan.categories,
      },
    });
    recordLocalObservationSync(this.repo, this.workspace.id, txResult.row.id, this.nowIso());
    return {
      outcome: txResult.outcome,
      observation,
      previous_revision: txResult.previousRevision,
      duplicate_of: txResult.duplicateOf,
      capture: {
        redaction: capture.redaction,
        truncation: capture.truncation,
      },
      warnings,
      candidate_detection_status: candidateDetectionStatus,
      candidates,
      security: {
        trust: UNTRUSTED_CONTENT_TRUST,
        injection: injectionScan,
      },
    };
  }

  async saveAsync(input: SaveObservationInput): Promise<SaveObservationResult> {
    const result = this.save(input);
    const config = this.embeddingConfig();
    if (!config.enabled || result.outcome === 'deduplicated') return result;
    const row = this.repo.getObservation(this.workspace.id, result.observation.id);
    if (!row || row.deleted_at !== null || row.scope === 'private') return result;
    const settings = this.settings;
    const now = this.nowIso();
    let status: 'complete' | 'incomplete' = result.candidate_detection_status;
    let candidates = result.candidates;
    const warnings = [...result.warnings];
    try {
      const embedded = await this.ensureEmbeddingForRow(config, row, now, false);
      if (embedded) {
        const vectorCandidates = this.findVectorCandidates(config, row, settings, now);
        candidates = mergeRelationCandidateViews(candidates, vectorCandidates);
      }
    } catch (error) {
      status = 'incomplete';
      warnings.push(
        `Embedding candidate detection was incomplete (${
          error instanceof MemoriumError ? error.code : 'unexpected_error'
        }); the observation was saved.`,
      );
    }
    return {
      ...result,
      warnings,
      candidate_detection_status: status,
      candidates,
    };
  }

  private embeddingConfig(): EmbeddingConfig {
    return resolveEmbeddingConfig(this.settings, this.env);
  }

  private buildEmbeddingText(row: Pick<ObservationRow, 'title' | 'content'>): string {
    const redacted = redactText(`${row.title}\n${row.content}`).value;
    return truncateUtf8(redacted, 8_192).value;
  }

  private async ensureEmbeddingForRow(
    config: EmbeddingConfig,
    row: ObservationRow,
    now: string,
    force: boolean,
  ): Promise<boolean> {
    if (!config.enabled) return false;
    if (row.deleted_at !== null || row.scope === 'private' || row.status !== 'approved') return false;
    const existing = this.repo.getObservationEmbedding(this.workspace.id, row.id, config.model);
    if (!force && existing && existing.content_hash === row.content_hash) return false;
    const vector = await embedText(config, this.buildEmbeddingText(row), { env: this.env });
    this.repo.upsertObservationEmbedding({
      observation_id: row.id,
      workspace_id: this.workspace.id,
      model: config.model,
      dimensions: vector.length,
      vector: encodeVector(vector),
      content_hash: row.content_hash,
      created_at: existing?.created_at ?? now,
      updated_at: now,
    });
    return true;
  }

  private rowPassesFilter(filter: ObservationFilter, row: ObservationRow): boolean {
    if (row.workspace_id !== filter.workspaceId) return false;
    if (row.deleted_at !== null) return false;
    if (filter.projectId !== undefined && row.project_id !== filter.projectId) return false;
    if (filter.projectIds !== undefined && !filter.projectIds.includes(row.project_id)) return false;
    if (filter.scopes && !filter.scopes.includes(row.scope)) return false;
    if (filter.type !== undefined && row.type !== filter.type) return false;
    if (filter.statuses && !filter.statuses.includes(row.status)) return false;
    if (filter.sessionId !== undefined && row.session_id !== filter.sessionId) return false;
    if (filter.tag !== undefined && !row.tags.split(' ').includes(filter.tag)) return false;
    if (filter.dueBefore !== undefined && (row.review_after === null || row.review_after > filter.dueBefore)) {
      return false;
    }
    if (filter.freshAfter !== undefined && row.review_after !== null && row.review_after <= filter.freshAfter) {
      return false;
    }
    if (filter.pinned !== undefined && (row.pinned_local === 1) !== filter.pinned) {
      return false;
    }
    return true;
  }

  private createPendingRelations(
    row: ObservationRow,
    scored: Array<{ observation: ObservationRow; score: number }>,
    detectionSource: string,
    settings: Settings,
    now: string,
  ): RelationCandidateView[] {
    const created: RelationCandidateView[] = [];
    const limit = settings.conflict_candidate_limit;
    for (const candidate of scored.slice(0, limit)) {
      if (candidate.observation.id === row.id) continue;
      const existing = this.repo.findRelationBetween(
        this.workspace.id,
        row.id,
        candidate.observation.id,
      );
      if (existing) continue;
      const relation: RelationRow = {
        id: newId('relation'),
        workspace_id: this.workspace.id,
        source_observation_id: row.id,
        target_observation_id: candidate.observation.id,
        relation: 'related',
        status: 'pending',
        confidence: null,
        reason: null,
        evidence: null,
        marked_by: null,
        created_at: now,
        updated_at: now,
        judgment_id: newId('judgment'),
        detection_source: detectionSource,
        score: candidate.score,
      };
      this.repo.insertRelation(relation);
      created.push({
        judgment_id: relation.judgment_id ?? '',
        relation_id: relation.id,
        observation_id: candidate.observation.id,
        title: candidate.observation.title,
        type: candidate.observation.type,
        scope: candidate.observation.scope,
        score: candidate.score,
        detection_source: detectionSource,
      });
    }
    return created;
  }

  private detectLexicalCandidates(
    row: ObservationRow,
    settings: Settings,
    now: string,
  ): RelationCandidateView[] {
    const filter: ObservationFilter = {
      workspaceId: this.workspace.id,
      projectId: row.project_id,
      scopes: this.visibleScopes(undefined, settings),
      statuses: ['approved'],
    };
    const terms = tokenizeForMatch(`${row.title} ${row.content.slice(0, 2_000)}`).slice(0, 12);
    if (terms.length === 0) return [];
    const longTerms = terms.filter((term) => [...term].length >= 3);
    let rows: ObservationRow[] = [];
    if (longTerms.length > 0) {
      const match = buildFtsMatch(longTerms.slice(0, 8), 'OR');
      // Candidate detection only needs a bounded sample; unranked FTS stops early and keeps
      // saves cheap even when common terms match thousands of observations.
      rows = this.repo.searchFtsUnranked(filter, match, 50);
    } else {
      rows = this.repo.listForLike(filter, terms.slice(0, 6), 50);
    }
    const scored: Array<{ observation: ObservationRow; score: number }> = [];
    for (const candidate of rows) {
      if (candidate.id === row.id) continue;
      if (!this.rowPassesFilter(filter, candidate)) continue;
      const score = observationPairScore(row, candidate);
      if (score >= settings.conflict_lexical_threshold) {
        scored.push({ observation: candidate, score });
      }
    }
    scored.sort(
      (a, b) =>
        b.score - a.score || a.observation.id.localeCompare(b.observation.id),
    );
    return this.createPendingRelations(row, scored, 'lexical', settings, now);
  }

  private findVectorCandidates(
    config: EmbeddingConfig,
    row: ObservationRow,
    settings: Settings,
    now: string,
  ): RelationCandidateView[] {
    if (!config.enabled) return [];
    const embeddings = this.repo.listObservationEmbeddings(this.workspace.id, config.model);
    const rowEmbedding = this.repo.getObservationEmbedding(this.workspace.id, row.id, config.model);
    if (!rowEmbedding) return [];
    const rowVector = decodeVector(rowEmbedding.vector, rowEmbedding.dimensions);
    const scored: Array<{ observation: ObservationRow; score: number }> = [];
    for (const embedding of embeddings) {
      if (embedding.observation_id === row.id) continue;
      const candidate = this.repo.getObservation(this.workspace.id, embedding.observation_id);
      if (!candidate || candidate.deleted_at !== null || candidate.status !== 'approved') continue;
      if (candidate.scope === 'private' || candidate.project_id !== row.project_id) continue;
      if (embedding.content_hash !== candidate.content_hash) continue;
      const cosine = cosineSimilarity(
        decodeVector(embedding.vector, embedding.dimensions),
        rowVector,
      );
      if (cosine >= settings.conflict_similarity_threshold) {
        scored.push({ observation: candidate, score: Number(cosine.toFixed(6)) });
      }
    }
    scored.sort(
      (a, b) =>
        b.score - a.score || a.observation.id.localeCompare(b.observation.id),
    );
    return this.createPendingRelations(row, scored, 'vector', settings, now);
  }

  private suggestQueries(rawTerms: readonly string[], extras: readonly string[] = []): string[] {
    const out: string[] = [];
    const seen = new Set<string>();
    const add = (value: string): void => {
      // Suggestions are persisted in no-match ledger metadata: never echo raw secrets/PII.
      const cleaned = redactText(value.trim()).value;
      if (cleaned.length < 2 || seen.has(cleaned.toLowerCase())) return;
      seen.add(cleaned.toLowerCase());
      out.push(cleaned);
    };
    for (const extra of extras) add(extra);
    for (const term of rawTerms) {
      if ([...term].length >= 3) add(term);
    }
    if (rawTerms.length > 1) add(rawTerms.slice(0, 2).join(' '));
    for (const extra of ['intenta con menos términos', 'revisa la ortografía o amplía el proyecto']) {
      if (out.length >= 5) break;
      add(extra);
    }
    return out.slice(0, 5);
  }

  private skillOutcomeToView(row: SkillOutcomeRow): SkillOutcomeView {
    return {
      id: row.id,
      skill_id: row.skill_id,
      skill_version: row.skill_version,
      outcome: row.outcome,
      source: row.source,
      weight: row.weight,
      actor_id: row.actor_id,
      session_id: row.session_id,
      host: row.host,
      evidence: row.evidence,
      created_at: row.created_at,
    };
  }

  private skillToView(row: SkillRow, now: string, settings: Settings): SkillView {
    const arrays = parseSkillArrays(row);
    const outcomes = this.repo.listSkillOutcomes(this.workspace.id, row.id);
    const freshness = computeSkillFreshness(
      parseFreshnessJson(row.freshness_json),
      row.created_at,
      now,
      settings,
    );
    const outcomeSummary = aggregateSkillOutcomes(outcomes, settings, now);
    return {
      id: row.id,
      workspace_id: row.workspace_id,
      project_id: row.project_id,
      project: row.project_id ? this.projectName(row.project_id) : null,
      slug: row.slug,
      name: row.name,
      summary: row.summary,
      scope: row.scope,
      status: row.status,
      version: row.version,
      trigger: row.trigger_text,
      steps: arrays.steps,
      checks: arrays.checks,
      why: row.why_text,
      anti_patterns: arrays.antiPatterns,
      references: arrays.references,
      tags: arrays.tags,
      language: row.language,
      author_id: row.author_id,
      is_author: row.author_id === this.actor.id,
      approved_by: row.approved_by,
      approved_at: row.approved_at,
      promotion_state: row.promotion_state,
      freshness,
      outcome_summary: outcomeSummary,
      strength: outcomeSummary.strength,
      needs_refresh: freshness.needs_refresh,
      created_at: row.created_at,
      updated_at: row.updated_at,
      deleted_at: row.deleted_at,
    };
  }

  private canSeeSkillDraft(row: SkillRow): boolean {
    return row.status !== 'draft' || row.author_id === this.actor.id;
  }

  private resolveSkillId(raw: string): string {
    const trimmed = raw.trim();
    if (isFullId(trimmed, 'skill')) return trimmed;
    const suffix = trimmed.replace(/^skl_/i, '').toUpperCase();
    if (!suffix || !/^[0-9A-HJKMNP-TV-Z]{1,26}$/.test(suffix)) {
      throw new MemoriumError(
        'not_found',
        'Skill not found.',
        'Pass a full skl_<ULID> identifier, a unique prefix or an exact slug.',
      );
    }
    const matches = this.repo.findSkillIdsByPrefix(this.workspace.id, `skl_${suffix}`);
    if (matches.length === 0) {
      throw new MemoriumError('not_found', 'Skill not found.', 'Check the skill id or prefix.');
    }
    if (matches.length > 1) {
      throw new MemoriumError(
        'ambiguous_id',
        'Skill id prefix matches more than one skill.',
        'Use the full skl_<ULID> identifier.',
        { matches: matches.slice(0, 10) },
      );
    }
    return matches[0] as string;
  }

  private findSkillForRead(raw: string, allowForeignDraft = false): SkillRow {
    const trimmed = raw.trim();
    let row: SkillRow | null = null;
    if (isFullId(trimmed, 'skill') || trimmed.startsWith('skl_')) {
      const id = this.resolveSkillId(trimmed);
      row = this.repo.getSkill(this.workspace.id, id);
    } else {
      const all = this.repo.listSkills(this.workspace.id);
      const bySlug = all.filter((candidate) => candidate.slug === trimmed.toLowerCase());
      if (bySlug.length > 1) {
        throw new MemoriumError(
          'ambiguous_id',
          'Skill slug exists in more than one project.',
          'Use the full skl_<ULID> identifier.',
          { candidates: bySlug.slice(0, 10).map((candidate) => candidate.id) },
        );
      }
      row = bySlug[0] ?? null;
    }
    if (!row) {
      throw new MemoriumError(
        'not_found',
        'Skill not found.',
        'Check the skill id or slug, or search approved skills with skill_search.',
      );
    }
    if (!allowForeignDraft && !this.canSeeSkillDraft(row)) {
      throw new MemoriumError(
        'not_found',
        'Skill not found.',
        'Drafts are only visible to their author until approved.',
      );
    }
    this.assertProjectAllowedById(row.project_id);
    return row;
  }

  private skillArraysAndPrivacy(row: SkillRow): {
    arrays: SkillArrays;
    privacy: SkillPrivacyScan;
  } {
    const arrays = parseSkillArrays(row);
    return { arrays, privacy: scanSkillPrivacy(row, arrays) };
  }

  private buildSkillReason(input: {
    query: string | null;
    complete: boolean;
    coverageRatio: number;
    outcome: SkillOutcomeSummary;
    freshness: SkillFreshnessView;
    scopeFactorValue: number;
    skillScope: Scope;
  }): string {
    const parts: string[] = [];
    if (input.query) {
      parts.push(
        input.complete
          ? `trigger coincide (cobertura ${(input.coverageRatio * 100).toFixed(0)}%)`
          : `coincidencia parcial (cobertura ${(input.coverageRatio * 100).toFixed(0)}%)`,
      );
    } else {
      parts.push('listado de skills aprobadas sin consulta');
    }
    parts.push(`${input.outcome.positive_actors} actores distintos con outcome positivo`);
    parts.push(`consenso ${input.outcome.consensus.toFixed(2)} (${input.outcome.positive_sessions} sesiones)`);
    parts.push(`éxito bayesiano ${input.outcome.posterior.toFixed(2)}`);
    parts.push(`recencia ${input.outcome.recency.toFixed(2)}`);
    parts.push(`frescura min ${input.freshness.min_fresh.toFixed(2)} (bloque ${input.freshness.oldest_block})`);
    if (input.scopeFactorValue < 1) parts.push(`ámbito compartido factor ${input.scopeFactorValue.toFixed(2)}`);
    if (input.freshness.needs_refresh) {
      parts.push(
        input.freshness.stale_reported
          ? 'necesita refresco (stale reportado)'
          : `necesita refresco (min_fresh < umbral, bloque ${input.freshness.oldest_block})`,
      );
    }
    return parts.join('; ');
  }

  private rankSkillRows(input: {
    rows: readonly SkillRow[];
    query: string | undefined;
    mode: SearchMode;
    projectId: string | null;
    allProjects: boolean;
    requestedScope?: Scope | undefined;
    statuses: readonly SkillStatus[];
    includeDrafts: boolean;
    limit: number;
    forceNoMatch: boolean;
    now: string;
    settings: Settings;
    queryHash?: string | null;
  }): {
    items: SkillSearchItem[];
    reason: string | null;
    suggestions: string[];
    warnings: SearchWarning[];
  } {
    const { settings, now } = input;
    const warnings: SearchWarning[] = [];
    const query = input.query?.trim() ?? '';
    const rawTerms = query.split(/\s+/).filter((term) => term.length > 0);
    const suggestions = this.suggestQueries(rawTerms);
    if (input.forceNoMatch) {
      return { items: [], reason: 'forced', suggestions, warnings };
    }
    if (query.length === 0) {
      const visible = input.rows
        .filter((row) => this.skillRowPassesFilters(row, input))
        .slice(0, Math.max(input.limit * 4, 50));
      const items: SkillSearchItem[] = [];
      visible.forEach((row, index) => {
        const populated = this.skillSearchItemForRow({
          row,
          now,
          settings,
          projectId: input.projectId,
          requestedScope: input.requestedScope,
          rank: index + 1,
          rrf: rrfScore([index + 1], settings.rrf_k),
          complete: true,
          coverageRatio: 1,
          query: null,
        });
        items.push(populated);
      });
      const filtered = items
        .filter((item) => item.score >= settings.skill_search_min_final_score)
        .sort((a, b) => b.score - a.score || Date.parse(b.updated_at) - Date.parse(a.updated_at) || a.id.localeCompare(b.id))
        .slice(0, input.limit)
        .map((item, index) => ({ ...item, rank: index + 1 }));
      return {
        items: filtered,
        reason: filtered.length === 0 ? (visible.length === 0 ? 'no_candidates' : 'below_score_threshold') : null,
        suggestions,
        warnings,
      };
    }
    const prepared = prepareQuery(query);
    if (prepared.terms.length === 0) {
      warnings.push({
        code: 'no_searchable_terms',
        message: 'The query does not contain any searchable letters or numbers.',
      });
      return { items: [], reason: 'no_searchable_terms', suggestions, warnings };
    }
    const pool = Math.max(input.limit * 10, 200);
    const lexical: Array<{ row: SkillRow; lexRank: number }> = [];
    const seen = new Set<string>();
    if (prepared.longTerms.length > 0) {
      const ftsRows = this.repo.searchSkillsFts(
        this.workspace.id,
        buildFtsMatch(prepared.longTerms, input.mode === 'all' ? 'AND' : 'OR'),
        pool,
      );
      ftsRows.forEach((row, index) => {
        if (seen.has(row.id)) return;
        seen.add(row.id);
        lexical.push({ row, lexRank: index + 1 });
      });
    } else {
      const likeRows = this.repo.listSkillsForLike(this.workspace.id, prepared.terms, pool);
      likeRows.forEach((row, index) => {
        if (seen.has(row.id)) return;
        seen.add(row.id);
        lexical.push({ row, lexRank: index + 1 });
      });
    }

    const visibleCandidates: Array<{
      row: SkillRow;
      lexRank: number;
      coverage: number;
      ratio: number;
      complete: boolean;
      arrays: SkillArrays;
    }> = [];
    let hadCandidate = false;
    for (const entry of lexical) {
      if (!this.skillRowPassesFilters(entry.row, input)) continue;
      const arrays = parseSkillArrays(entry.row);
      const coverage = skillCoverageCount(entry.row, arrays, prepared.normalizedTerms);
      if (coverage <= 0) continue;
      hadCandidate = true;
      const ratio = coverage / prepared.normalizedTerms.length;
      const complete = coverage === prepared.normalizedTerms.length;
      if (input.mode === 'all') {
        if (!complete) continue;
      } else if (ratio < settings.search_min_term_coverage) {
        continue;
      }
      visibleCandidates.push({
        row: entry.row,
        lexRank: entry.lexRank,
        coverage,
        ratio,
        complete,
        arrays,
      });
    }

    const items: SkillSearchItem[] = visibleCandidates.map((candidate) => {
      const rrf = rrfScore([candidate.lexRank], settings.rrf_k);
      return this.skillSearchItemForRow({
        row: candidate.row,
        now,
        settings,
        projectId: input.projectId,
        requestedScope: input.requestedScope,
        rank: candidate.lexRank,
        rrf,
        complete: candidate.complete,
        coverageRatio: candidate.ratio,
        query,
      });
    });
    const filtered = items
      .filter((item) => item.score >= settings.skill_search_min_final_score)
      .sort((a, b) => b.score - a.score || Date.parse(b.updated_at) - Date.parse(a.updated_at) || a.id.localeCompare(b.id))
      .slice(0, input.limit);
    const finalItems = filtered.map((item, index) => ({ ...item, rank: index + 1 }));
    if (finalItems.some((item) => item.match === 'partial')) {
      warnings.push({
        code: 'partial_matches',
        message: 'Some results match only part of the query; use mode "all" to require every term.',
      });
    }
    let reason: string | null = null;
    if (finalItems.length === 0) {
      if (!hadCandidate) {
        reason = input.mode === 'all' ? 'no_complete_matches' : 'no_candidates';
      } else if (visibleCandidates.length === 0) {
        reason = input.mode === 'all' ? 'no_complete_matches' : 'below_coverage_threshold';
      } else reason = 'below_score_threshold';
    }
    return { items: finalItems, reason, suggestions, warnings };
  }

  private skillRowPassesFilters(
    row: SkillRow,
    input: {
      projectId: string | null;
      allProjects: boolean;
      requestedScope?: Scope | undefined;
      statuses: readonly SkillStatus[];
      includeDrafts: boolean;
    },
  ): boolean {
    if (!input.statuses.includes(row.status)) {
      if (!(input.includeDrafts && row.status === 'draft')) return false;
    }
    if (row.status === 'draft' && row.author_id !== this.actor.id) return false;
    if (!input.allProjects) {
      if (input.projectId === null) {
        if (row.project_id !== null) return false;
      } else if (row.project_id !== null && row.project_id !== input.projectId) {
        return false;
      }
    }
    if (input.requestedScope && row.scope !== input.requestedScope) return false;
    return true;
  }

  private skillSearchItemForRow(input: {
    row: SkillRow;
    now: string;
    settings: Settings;
    projectId: string | null;
    requestedScope?: Scope | undefined;
    rank: number;
    rrf: number;
    complete: boolean;
    coverageRatio: number;
    query: string | null;
  }): SkillSearchItem {
    const view = this.skillToView(input.row, input.now, input.settings);
    const scopeFactorValue = skillScopeFactor({
      skillScope: input.row.scope,
      skillProjectId: input.row.project_id,
      requestedScope: input.requestedScope,
      contextProjectId: input.projectId,
      settings: input.settings,
    });
    const freshFactor = freshnessFactor(view.freshness.min_fresh, input.settings);
    const boosts = 1;
    const score = Number(
      skillFinalScore({
        rrf: input.rrf,
        scopeFactor: scopeFactorValue,
        strength: view.strength,
        freshnessFactor: freshFactor,
        boosts,
      }).toFixed(9),
    );
    const reason = this.buildSkillReason({
      query: input.query,
      complete: input.complete,
      coverageRatio: input.coverageRatio,
      outcome: view.outcome_summary,
      freshness: view.freshness,
      scopeFactorValue,
      skillScope: input.row.scope,
    });
    return {
      ...view,
      match: input.complete ? 'complete' : 'partial',
      score,
      rank: input.rank,
      rrf: input.rrf,
      scope_factor: scopeFactorValue,
      freshness_factor: freshFactor,
      boosts,
      must_confirm: view.freshness.needs_refresh,
      reason,
    };
  }

  skillCreate(input: SkillCreateInput): SkillCreateResult {
    const parsed = parseWithSchema(SkillCreateInputSchema, input, 'skill create input');
    return this.withIdempotency('skill_create', parsed.clientRequestId, () => {
      const settings = this.settings;
      const now = this.nowIso();
      this.assertScopeAllowed(parsed.scope, settings);
      if (this.strictPrivacy) {
        const scan = scanPrivacyText([
          { field: 'name', value: parsed.name },
          { field: 'summary', value: parsed.summary ?? parsed.name },
          { field: 'trigger', value: parsed.trigger },
          { field: 'steps', value: parsed.steps.join('\n') },
          { field: 'checks', value: parsed.checks.join('\n') },
          { field: 'why', value: parsed.why },
          { field: 'anti_patterns', value: (parsed.antiPatterns ?? []).join('\n') },
          { field: 'references', value: (parsed.references ?? []).join('\n') },
        ]);
        if (scan.blocked) {
          throw privacyBlockedError(
            scan,
            'Remove or redact detected secrets/private blocks before creating the skill.',
          );
        }
      }
      const tags = this.validateTags(parsed.tags, settings);
      const clean = redactSkillBlocks({
        name: parsed.name,
        summary: parsed.summary ?? parsed.name,
        trigger: parsed.trigger,
        steps: parsed.steps,
        checks: parsed.checks,
        why: parsed.why,
        antiPatterns: parsed.antiPatterns,
        references: parsed.references,
      });
      let projectId: string | null = null;
      if (parsed.scope === 'project') {
        const resolved = this.resolveProjectInternal({
          project: parsed.project,
          cwd: parsed.cwd,
          envProject: this.env.MEMORIUM_PROJECT,
        });
        if (!resolved.project && resolved.existed === false && !parsed.project && resolved.source === 'explicit') {
          throw new MemoriumError('project_required', 'A project is required for project-scoped skills.', 'Pass project or cwd.');
        }
        const project = this.ensureProject(resolved, true, now);
        projectId = project.id;
      } else if (parsed.project || parsed.cwd || parsed.scope !== 'private') {
        try {
          const resolved = this.resolveProjectInternal({
            project: parsed.project,
            cwd: parsed.cwd,
            envProject: this.env.MEMORIUM_PROJECT,
          });
          projectId = resolved.project?.id ?? null;
        } catch (error) {
          if (parsed.project) throw error;
          projectId = null;
        }
      }

      let slug = parsed.slug ?? slugifySkillName(clean.name);
      if (parsed.slug) {
        const existing = this.repo.getSkillBySlug(this.workspace.id, projectId, slug);
        if (existing) {
          throw new MemoriumError(
            'invalid_argument',
            `Skill slug "${slug}" already exists in this workspace/project.`,
            'Choose another slug or update the existing skill.',
            { slug, project_id: projectId, existing_id: existing.id },
          );
        }
      } else {
        let counter = 1;
        while (this.repo.getSkillBySlug(this.workspace.id, projectId, slug)) {
          counter += 1;
          slug = `${slugifySkillName(clean.name)}-${counter}`.slice(0, 80);
        }
      }

      const row: SkillRow = {
        id: newId('skill'),
        workspace_id: this.workspace.id,
        project_id: projectId,
        slug,
        name: clean.name,
        summary: clean.summary,
        scope: parsed.scope,
        status: 'draft',
        version: 1,
        trigger_text: clean.trigger,
        steps_json: JSON.stringify(clean.steps),
        checks_json: JSON.stringify(clean.checks),
        why_text: clean.why,
        anti_patterns_json: JSON.stringify(clean.antiPatterns),
        references_json: JSON.stringify(clean.references),
        tags_json: JSON.stringify(tags),
        language: parsed.language ?? null,
        author_id: this.actor.id,
        approved_by: null,
        approved_at: null,
        promotion_state: 'pending_approval',
        freshness_json: freshnessJsonForBlocks(now),
        created_at: now,
        updated_at: now,
        deleted_at: null,
      };
      const arrays = parseSkillArrays(row);
      this.repo.transaction(() => {
        this.repo.insertSkill(row);
        this.repo.insertSkillVersion({
          skill_id: row.id,
          version: row.version,
          snapshot_json: skillSnapshotJson(row, arrays),
          changed_by: this.actor.id,
          reason: 'created',
          created_at: now,
        });
      });
      recordLocalSkillSync(this.repo, this.workspace.id, row.id, now);
      ensurePendingApproval(this.repo, {
        workspaceId: this.workspace.id,
        entityType: 'skill',
        entityId: row.id,
        requestedBy: this.actor.id,
        action: `approve_skill:${row.scope}`,
        payload: { target_scope: row.scope, project_id: row.project_id },
        now,
      });
      if (this.strictPrivacy) {
        const scan = scanSkillPrivacyFull(row);
        if (scan.flags.has_pii) this.ensurePrivacyReview('skill', row.id, scan);
      }
      this.recordEvent({
        eventType: 'save',
        projectId,
        entityType: 'skill',
        entityId: row.id,
        metadata: { action: 'skill_create', scope: row.scope, status: row.status, version: row.version },
      });
      const skill = this.skillToView(row, now, settings);
      return {
        skill,
        redaction: clean.redaction,
        next_actions: [
          'La skill nace en borrador (draft) y no aparece en assist/búsqueda de otros agentes hasta su aprobación explícita.',
          'Valídala con skill_test y apruébala o promociónala con skill_promote (approve=true).',
        ],
      };
    });
  }

  /**
   * Imports a curated `memorium.skills.pack` v1 as draft skills. Idempotent per slug:
   * re-importing the same pack returns the existing drafts without duplicating.
   */
  skillImportPack(
    raw: unknown,
    options: { project?: string; scope?: Scope; cwd?: string } = {},
  ): SkillImportPackResult {
    const pack = parseSkillPack(raw);
    const skills: SkillView[] = [];
    for (const entry of pack.skills) {
      const slug = entry.slug ?? entry.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
      const result = this.skillCreate({
        name: entry.name,
        ...(entry.slug !== undefined ? { slug: entry.slug } : {}),
        ...(entry.summary !== undefined ? { summary: entry.summary } : {}),
        trigger: entry.trigger,
        steps: entry.steps,
        checks: entry.checks,
        why: entry.why,
        ...(entry.anti_patterns !== undefined ? { antiPatterns: entry.anti_patterns } : {}),
        ...(entry.references !== undefined ? { references: entry.references } : {}),
        ...(entry.tags !== undefined ? { tags: entry.tags } : {}),
        ...(entry.language !== undefined ? { language: entry.language } : {}),
        ...(options.project !== undefined ? { project: options.project } : {}),
        ...(options.cwd !== undefined ? { cwd: options.cwd } : {}),
        scope: options.scope ?? 'project',
        clientRequestId: `skill-pack:${slug}`,
      });
      skills.push(result.skill);
    }
    return {
      count: skills.length,
      skills,
      next_actions: [
        'Todas las skills del paquete se han importado como borradores (draft).',
        'Revisa cada una con skill_test y apruébala con skill_promote (approve=true) tras revisar trigger, pasos, checks y privacidad.',
      ],
    };
  }

  skillUpdate(id: string, input: SkillUpdateInput): SkillUpdateResult {
    const parsed = parseWithSchema(SkillUpdateInputSchema, input, 'skill update input');
    return this.withIdempotency('skill_update', parsed.clientRequestId, () =>
      this.applySkillMutation(id, parsed, 'skill_update'),
    );
  }

  /**
   * Refresco guiado de campos/bloques concretos: crea una nueva versión, refresca
   * solo las marcas de los bloques indicados o caducados y preserva la frescura
   * del resto. Nunca oculta ni borra la skill.
   */
  skillRefresh(id: string, input: Omit<SkillRefreshInput, 'id'> = {}): SkillRefreshResult {
    const parsed = parseWithSchema(SkillRefreshInputSchema, { ...input, id }, 'skill refresh input');
    return this.withIdempotency('skill_refresh', parsed.clientRequestId, () => {
      const result = this.applySkillMutation(parsed.id, parsed, 'skill_refresh');
      return { ...result, refreshed_fields: [...result.refreshed_blocks] };
    });
  }

  private applySkillMutation(
    id: string,
    parsed: {
      name?: string;
      summary?: string;
      trigger?: string;
      steps?: string[];
      checks?: string[];
      why?: string;
      antiPatterns?: string[];
      references?: string[];
      tags?: string[];
      blocks?: SkillBlockName[];
      reason?: string;
      expectedVersion?: number;
    },
    mode: 'skill_update' | 'skill_refresh',
  ): SkillUpdateResult {
    const settings = this.settings;
    const now = this.nowIso();
    if (this.strictPrivacy) {
      const scan = scanPrivacyText([
        ...(parsed.name !== undefined ? [{ field: 'name', value: parsed.name }] : []),
        ...(parsed.summary !== undefined ? [{ field: 'summary', value: parsed.summary }] : []),
        ...(parsed.trigger !== undefined ? [{ field: 'trigger', value: parsed.trigger }] : []),
        ...(parsed.steps !== undefined ? [{ field: 'steps', value: parsed.steps.join('\n') }] : []),
        ...(parsed.checks !== undefined ? [{ field: 'checks', value: parsed.checks.join('\n') }] : []),
        ...(parsed.why !== undefined ? [{ field: 'why', value: parsed.why }] : []),
        ...(parsed.antiPatterns !== undefined ? [{ field: 'anti_patterns', value: parsed.antiPatterns.join('\n') }] : []),
        ...(parsed.references !== undefined ? [{ field: 'references', value: parsed.references.join('\n') }] : []),
      ]);
      if (scan.blocked) {
        throw privacyBlockedError(
          scan,
          'Remove or redact detected secrets/private blocks before updating the skill.',
        );
      }
    }
    const row = this.findSkillForRead(id);
    if (row.status === 'deprecated' || row.status === 'archived') {
      throw new MemoriumError(
        'invalid_argument',
        'Deprecated or archived skills cannot be edited.',
        'Create a new skill draft instead; history is preserved.',
        { status: row.status },
      );
    }
    if (row.status === 'approved' && row.author_id !== this.actor.id) {
      throw new MemoriumError(
        'forbidden',
        'Only the author can edit an approved skill in local mode.',
        'Create a new skill draft or use an admin actor.',
      );
    }
    if (parsed.expectedVersion !== undefined && parsed.expectedVersion !== row.version) {
      throw new MemoriumError(
        'revision_conflict',
        'Skill version does not match expectedVersion.',
        'Read the skill again with skill_get and retry with the current version.',
        { expected: parsed.expectedVersion, current: row.version },
      );
    }
    const oldArrays = parseSkillArrays(row);
    const explicitBlocks = parsed.blocks ?? [];
    const contentBlocks: SkillBlockName[] = [];
    if (parsed.trigger !== undefined) contentBlocks.push('trigger');
    if (parsed.steps !== undefined) contentBlocks.push('steps');
    if (parsed.checks !== undefined) contentBlocks.push('checks');
    if (parsed.why !== undefined) contentBlocks.push('why');
    if (parsed.antiPatterns !== undefined || parsed.references !== undefined) contentBlocks.push('details');
    const metadataFields =
      parsed.name !== undefined ||
      parsed.summary !== undefined ||
      parsed.tags !== undefined;
    const anyField = metadataFields || contentBlocks.length > 0;
    if (mode === 'skill_update' && !anyField && explicitBlocks.length === 0) {
      throw new MemoriumError(
        'invalid_argument',
        'No skill fields to update.',
        'Provide at least one of name, summary, trigger, steps, checks, why, anti_patterns, references or tags.',
      );
    }
    const currentFreshness = computeSkillFreshness(
      parseFreshnessJson(row.freshness_json),
      row.created_at,
      now,
      settings,
    );
    let baseRefreshBlocks: SkillBlockName[] = [];
    if (mode === 'skill_refresh') {
      if (explicitBlocks.length > 0) {
        baseRefreshBlocks = [...explicitBlocks];
      } else if (contentBlocks.length > 0) {
        baseRefreshBlocks = [...contentBlocks];
      } else if (currentFreshness.expired_fields.length > 0) {
        baseRefreshBlocks = [...currentFreshness.expired_fields];
      } else if (currentFreshness.stale_reported) {
        baseRefreshBlocks = [...SKILL_BLOCKS];
      } else {
        throw new MemoriumError(
          'invalid_argument',
          'Skill has no expired fields to refresh.',
          'Pass blocks explicitly (why, trigger, steps, checks, details) or update a block with new content.',
          {
            expired_fields: currentFreshness.expired_fields,
            oldest_block: currentFreshness.oldest_block,
            min_fresh: currentFreshness.min_fresh,
          },
        );
      }
    }
    const tags = parsed.tags !== undefined ? this.validateTags(parsed.tags, settings) : oldArrays.tags;
    const clean = redactSkillBlocks({
      name: parsed.name ?? row.name,
      summary: parsed.summary ?? row.summary,
      trigger: parsed.trigger ?? row.trigger_text,
      steps: parsed.steps ?? oldArrays.steps,
      checks: parsed.checks ?? oldArrays.checks,
      why: parsed.why ?? row.why_text,
      antiPatterns: parsed.antiPatterns ?? oldArrays.antiPatterns,
      references: parsed.references ?? oldArrays.references,
    });
    const triggerChanged = clean.trigger !== row.trigger_text;
    const stepsChanged = JSON.stringify(clean.steps) !== JSON.stringify(oldArrays.steps);
    const checksChanged = JSON.stringify(clean.checks) !== JSON.stringify(oldArrays.checks);
    const whyChanged = clean.why !== row.why_text;
    const detailsChanged =
      JSON.stringify(clean.antiPatterns) !== JSON.stringify(oldArrays.antiPatterns) ||
      JSON.stringify(clean.references) !== JSON.stringify(oldArrays.references);
    const changed =
      clean.name !== row.name ||
      clean.summary !== row.summary ||
      triggerChanged ||
      stepsChanged ||
      checksChanged ||
      whyChanged ||
      detailsChanged ||
      JSON.stringify(tags) !== JSON.stringify(oldArrays.tags);
    const changedBlocks: SkillBlockName[] = [];
    if (triggerChanged) changedBlocks.push('trigger');
    if (stepsChanged) changedBlocks.push('steps');
    if (checksChanged) changedBlocks.push('checks');
    if (whyChanged) changedBlocks.push('why');
    if (detailsChanged) changedBlocks.push('details');
    const targetBlocks = new Set<SkillBlockName>([...baseRefreshBlocks, ...changedBlocks]);
    if (mode === 'skill_update') {
      for (const block of explicitBlocks) targetBlocks.add(block);
    }
    if (!changed && targetBlocks.size === 0) {
      const view = this.skillToView(row, now, settings);
      return {
        skill: view,
        previous_version: null,
        version_created: row.version,
        status_reset_to_draft: false,
        redaction: clean.redaction,
        refreshed_blocks: [],
      };
    }
    const freshness = parseFreshnessJson(row.freshness_json);
    for (const block of targetBlocks) freshness[block] = now;
    delete freshness.stale_at;
    const wasApproved = row.status === 'approved';
    const nextVersion = row.version + 1;
    const updated: SkillRow = {
      ...row,
      name: clean.name,
      summary: clean.summary,
      trigger_text: clean.trigger,
      steps_json: JSON.stringify(clean.steps),
      checks_json: JSON.stringify(clean.checks),
      why_text: clean.why,
      anti_patterns_json: JSON.stringify(clean.antiPatterns),
      references_json: JSON.stringify(clean.references),
      tags_json: JSON.stringify(tags),
      version: nextVersion,
      status: wasApproved ? 'draft' : row.status,
      approved_by: wasApproved ? null : row.approved_by,
      approved_at: wasApproved ? null : row.approved_at,
      promotion_state: wasApproved ? 'pending_approval' : row.promotion_state,
      freshness_json: freshnessJsonForBlocks(now, freshness),
      updated_at: now,
    };
    const refreshedBlocks = SKILL_BLOCKS.filter((block) => targetBlocks.has(block));
    const arrays = parseSkillArrays(updated);
    this.repo.transaction(() => {
      this.repo.updateSkill(updated);
      this.repo.insertSkillVersion({
        skill_id: updated.id,
        version: updated.version,
        snapshot_json: skillSnapshotJson(updated, arrays),
        changed_by: this.actor.id,
        reason:
          parsed.reason ??
          (mode === 'skill_refresh'
            ? `refreshed:${refreshedBlocks.join(',')}`
            : 'updated'),
        created_at: now,
      });
    });
    recordLocalSkillSync(this.repo, this.workspace.id, updated.id, now);
    if (updated.status === 'draft') {
      ensurePendingApproval(this.repo, {
        workspaceId: this.workspace.id,
        entityType: 'skill',
        entityId: updated.id,
        requestedBy: this.actor.id,
        action: `approve_skill:${updated.scope}`,
        payload: { target_scope: updated.scope, project_id: updated.project_id },
        now,
      });
    }
    this.recordEvent({
      eventType: 'update',
      projectId: updated.project_id,
      entityType: 'skill',
      entityId: updated.id,
      metadata: {
        action: mode,
        version: updated.version,
        status: updated.status,
        status_reset_to_draft: wasApproved,
        refreshed_blocks: refreshedBlocks,
      },
    });
    return {
      skill: this.skillToView(updated, now, settings),
      previous_version: row.version,
      version_created: updated.version,
      status_reset_to_draft: wasApproved,
      redaction: clean.redaction,
      refreshed_blocks: refreshedBlocks,
    };
  }

  skillGet(idOrSlug: string, options: SkillGetOptions = {}): SkillGetResult {
    const parsed = parseWithSchema(SkillGetOptionsSchema, options, 'skill get options');
    const settings = this.settings;
    const now = this.nowIso();
    const row = this.findSkillForRead(idOrSlug);
    if (this.sharedTransport) {
      if (row.scope === 'private' && !settings.shared_transport_allow_private) {
        throw new MemoriumError(
          'scope_forbidden',
          'Private skills are rejected on shared transport by policy.',
          'Private data stays on the device that created it.',
          { scope: 'private' },
        );
      }
      if (row.scope === 'global' && !settings.global_sharing_enabled) {
        throw new MemoriumError(
          'scope_forbidden',
          'Global skills are disabled for this workspace.',
          'An owner must enable global_sharing_enabled.',
          { scope: 'global' },
        );
      }
    }
    const outcomes = this.repo
      .listSkillOutcomes(this.workspace.id, row.id)
      .map((outcome) => this.skillOutcomeToView(outcome));
    let history: SkillGetResult['history'] = null;
    if (parsed.history) {
      const allVersions = this.repo.listSkillVersions(row.id, parsed.historyLimit);
      history = {
        versions: allVersions.map((versionRow) => ({
          version: versionRow.version,
          snapshot: parseJsonObject(versionRow.snapshot_json),
          changed_by: versionRow.changed_by,
          reason: versionRow.reason,
          created_at: versionRow.created_at,
        })),
        count: allVersions.length,
        total: this.repo.listSkillVersions(row.id).length,
      };
    }
    this.recordEvent({
      eventType: 'get',
      projectId: row.project_id,
      entityType: 'skill',
      entityId: row.id,
      metadata: { action: 'skill_get', history: parsed.history, version: row.version },
    });
    return { skill: this.skillToView(row, now, settings), outcomes, history };
  }

  /**
   * Árbol de solo lectura por proyecto y ámbito con salud de vida por skill,
   * uso/outcomes, candidatos a retirada (solo señalados) y próxima acción recomendada.
   * Respeta scopes, RBAC/proyectos permitidos, borradores propios y privacidad en
   * transporte compartido. Nunca archiva, degrada ni borra nada.
   */
  skillTree(input: SkillTreeInput = {}): SkillTreeResult {
    const parsed = parseWithSchema(SkillTreeInputSchema, input, 'skill tree input');
    const settings = this.settings;
    const now = this.nowIso();
    let projectId: string | null = null;
    let projectLabel: string | null = null;
    if (!parsed.allProjects) {
      try {
        const resolved = this.resolveProjectInternal({
          project: parsed.project,
          cwd: parsed.cwd,
          envProject: this.env.MEMORIUM_PROJECT,
        });
        projectId = resolved.project?.id ?? null;
        projectLabel = resolved.project?.canonical_name ?? resolved.name;
      } catch (error) {
        if (parsed.project) throw error;
        projectId = null;
      }
    }
    const visibleScopesParsed = this.visibleScopes(parsed.scopes, settings);
    const statuses = parsed.statuses ?? [...SKILL_STATUSES];
    const rows = this.repo.listSkills(this.workspace.id).filter((row) => {
      if (row.deleted_at !== null) return false;
      if (!this.canSeeSkillDraft(row)) return false;
      if (!statuses.includes(row.status)) return false;
      if (!parsed.allProjects) {
        if (projectId === null) {
          if (row.project_id !== null) return false;
        } else if (row.project_id !== null && row.project_id !== projectId) {
          return false;
        }
      }
      if (visibleScopesParsed && !visibleScopesParsed.includes(row.scope)) return false;
      if (this.sharedTransport) {
        if (row.scope === 'private' && !settings.shared_transport_allow_private) return false;
        if (row.scope === 'global' && !settings.global_sharing_enabled) return false;
      }
      if (this.allowedProjects && row.project_id !== null) {
        const name = this.projectName(row.project_id);
        if (!name || !this.allowedProjects.includes(normalizeProjectName(name))) return false;
      }
      return true;
    });
    const items = rows.map((row) => {
      const view = this.skillToView(row, now, settings);
      return buildSkillTreeItem(
        {
          id: view.id,
          slug: view.slug,
          name: view.name,
          summary: view.summary,
          scope: view.scope,
          status: view.status,
          version: view.version,
          project_id: view.project_id,
          project: view.project,
          freshness: view.freshness,
          outcome_summary: view.outcome_summary,
          created_at: view.created_at,
          updated_at: view.updated_at,
        },
        now,
      );
    });
    return buildSkillTree({
      items,
      nowIso: now,
      settings,
      filters: {
        project: parsed.allProjects ? null : projectLabel,
        all_projects: parsed.allProjects,
        scopes: visibleScopesParsed ?? null,
        statuses,
      },
    });
  }

  /**
   * Exporta una skill permitida a SKILL.md portable (frontmatter YAML + Markdown)
   * con redacción previa de secretos/<private>. Las privadas requieren
   * include_private=true explícito y autoría o rol aprobador.
   */
  skillExportMd(idOrSlug: string, options: SkillExportMdOptions = {}): SkillExportMdResult {
    const parsed = parseWithSchema(SkillExportMdOptionsSchema, options, 'skill export md options');
    const settings = this.settings;
    const now = this.nowIso();
    const row = this.findSkillForRead(idOrSlug);
    if (row.scope === 'private') {
      if (this.sharedTransport && !settings.shared_transport_allow_private) {
        throw new MemoriumError(
          'scope_forbidden',
          'Private skills are rejected on shared transport by policy.',
          'Private data stays on the device that created it.',
          { scope: 'private' },
        );
      }
      if (!parsed.includePrivate) {
        throw new MemoriumError(
          'scope_forbidden',
          'Private skills are not exported by default.',
          'Pass include_private=true explicitly to export a private skill you are authorised to read.',
          { scope: 'private' },
        );
      }
      if (row.author_id !== this.actor.id && !this.isApproverPrincipal) {
        throw new MemoriumError(
          'forbidden',
          'Only the author or an approver can export a private skill.',
          'Use the author actor or an approver token.',
          { scope: 'private' },
        );
      }
    }
    if (this.sharedTransport && row.scope === 'global' && !settings.global_sharing_enabled) {
      throw new MemoriumError(
        'scope_forbidden',
        'Global skills are disabled for this workspace.',
        'An owner must enable global_sharing_enabled.',
        { scope: 'global' },
      );
    }
    if (this.allowedScopes && !this.allowedScopes.includes(row.scope)) {
      throw new MemoriumError(
        'scope_forbidden',
        `Token scope does not allow "${row.scope}" entries.`,
        `Use one of the token scopes: ${this.allowedScopes.join(', ')}.`,
        { scope: row.scope, allowed_scopes: this.allowedScopes },
      );
    }
    const arrays = parseSkillArrays(row);
    const clean = redactSkillBlocks({
      name: row.name,
      summary: row.summary,
      trigger: row.trigger_text,
      steps: arrays.steps,
      checks: arrays.checks,
      why: row.why_text,
      antiPatterns: arrays.antiPatterns,
      references: arrays.references,
    });
    const tagReports: RedactionReport[] = [];
    const tags = arrays.tags.map((tag) => {
      const redacted = redactText(tag);
      tagReports.push(redacted.report);
      return redacted.value;
    });
    const content = serializeSkillMarkdown({
      name: clean.name,
      description: clean.summary || clean.name,
      ...(row.slug ? { slug: row.slug } : {}),
      tags,
      ...(row.language ? { language: row.language } : {}),
      trigger: clean.trigger,
      steps: clean.steps,
      checks: clean.checks,
      why: clean.why,
      antiPatterns: clean.antiPatterns,
      references: clean.references,
    });
    const redaction = concatRedactionReports([clean.redaction, ...tagReports]);
    this.recordEvent({
      eventType: 'get',
      projectId: row.project_id,
      entityType: 'skill',
      entityId: row.id,
      metadata: {
        action: 'skill_export_md',
        include_private: parsed.includePrivate,
        scope: row.scope,
        secrets_redacted: redaction.secrets_redacted,
        private_tags_removed: redaction.private_tags_removed,
      },
    });
    return {
      skill_id: row.id,
      slug: row.slug,
      filename: `${row.slug}.md`,
      format: 'skill-md-v1',
      content,
      redaction,
      scope: row.scope,
      status: row.status,
      version: row.version,
      generated_at: now,
    };
  }

  /**
   * Importa un SKILL.md portable como borrador (draft) mediante la misma compuerta
   * humana que skill_create. Nunca aprueba ni publica. Duplicados: mismo contenido
   * es idempotente; distinto contenido con el mismo slug da `revision_conflict`
   * (o se omite con onConflict='skip').
   */
  skillImportMd(raw: string, options: SkillImportMdInput = {}): SkillImportMdResult {
    const parsed = parseWithSchema(SkillImportMdInputSchema, options, 'skill import md input');
    const markdown = parseSkillMarkdown(raw);
    const slug = markdown.slug ?? slugifySkillName(markdown.name);
    const contentHash = sha256Hex(normalizeForHash(raw)).slice(0, 16);
    try {
      const result = this.skillCreate({
        name: markdown.name,
        slug,
        summary: markdown.description,
        trigger: markdown.trigger,
        steps: markdown.steps,
        checks: markdown.checks,
        why: markdown.why,
        antiPatterns: markdown.antiPatterns,
        references: markdown.references,
        tags: markdown.tags,
        scope: parsed.scope,
        ...(parsed.project !== undefined ? { project: parsed.project } : {}),
        ...(parsed.cwd !== undefined ? { cwd: parsed.cwd } : {}),
        ...(markdown.language !== undefined ? { language: markdown.language } : {}),
        clientRequestId: parsed.clientRequestId ?? `skill-md:${slug}:${contentHash}`,
      });
      this.recordEvent({
        eventType: 'save',
        projectId: result.skill.project_id,
        entityType: 'skill',
        entityId: result.skill.id,
        metadata: { action: 'skill_import_md', gate: 'draft', status: result.skill.status },
      });
      return {
        outcome: 'created',
        skill: result.skill,
        conflict: null,
        redaction: result.redaction,
        next_actions: result.next_actions,
      };
    } catch (error) {
      if (!(error instanceof MemoriumError) || error.code !== 'invalid_argument') throw error;
      const details = (error.details ?? {}) as Record<string, unknown>;
      const existingId = typeof details.existing_id === 'string' ? details.existing_id : null;
      if (!existingId) throw error;
      const conflict = {
        slug: typeof details.slug === 'string' ? details.slug : slug,
        existing_id: existingId,
      };
      if (parsed.onConflict === 'skip') {
        const existing = this.repo.getSkill(this.workspace.id, existingId);
        if (!existing) throw error;
        return {
          outcome: 'skipped',
          skill: this.skillToView(existing, this.nowIso(), this.settings),
          conflict,
          redaction: { private_tags_removed: 0, secrets_redacted: 0, kinds: {} },
          next_actions: [
            'Ya existía una skill con ese slug; no se ha modificado (on_conflict=skip).',
          ],
        };
      }
      throw new MemoriumError(
        'revision_conflict',
        `Skill slug "${conflict.slug}" already exists in this workspace/project.`,
        'Choose another slug, update the existing skill, or pass on_conflict=skip.',
        { ...conflict, operation: 'skill_import_md' },
      );
    }
  }

  skillSearch(input: SkillSearchInput): SkillSearchResult {
    const parsed = parseWithSchema(SkillSearchInputSchema, input, 'skill search input');
    const started = performance.now();
    const settings = this.settings;
    const now = this.nowIso();
    const limit = parsed.limit ?? 10;
    const query = parsed.query?.trim() ?? '';
    const queryHash = query ? sha256Hex(normalizeForHash(query)) : null;
    const warnings: SearchWarning[] = [];
    let projectId: string | null = null;
    let projectLabel: string | null = null;
    if (!parsed.allProjects) {
      try {
        const resolved = this.resolveProjectInternal({
          project: parsed.project,
          cwd: parsed.cwd,
          envProject: this.env.MEMORIUM_PROJECT,
        });
        projectId = resolved.project?.id ?? null;
        projectLabel = resolved.project?.canonical_name ?? resolved.name;
      } catch (error) {
        if (parsed.project) throw error;
        projectId = null;
      }
    }
    const visibleScopesParsed = this.visibleScopes(parsed.scopes, settings);
    const requestedScope = visibleScopesParsed && visibleScopesParsed.length === 1 ? visibleScopesParsed[0] : undefined;
    const statuses = parsed.statuses ?? (parsed.includeDrafts ? ['approved', 'draft'] : ['approved']);
    const rows = this.repo.listSkills(this.workspace.id).filter((row) => {
      if (!this.sharedTransport) return true;
      if (row.scope === 'private' && !settings.shared_transport_allow_private) return false;
      if (row.scope === 'global' && !settings.global_sharing_enabled) return false;
      return true;
    });
    const ranked = this.rankSkillRows({
      rows,
      query: query.length > 0 ? query : undefined,
      mode: parsed.mode,
      projectId: parsed.allProjects ? null : projectId,
      allProjects: parsed.allProjects,
      requestedScope,
      statuses,
      includeDrafts: parsed.includeDrafts,
      limit,
      forceNoMatch: parsed.forceNoMatch,
      now,
      settings,
    });
    const scopedItems =
      visibleScopesParsed && visibleScopesParsed.length > 1
        ? ranked.items.filter((item) => visibleScopesParsed.includes(item.scope))
        : ranked.items;
    const items = scopedItems.slice(0, limit);
    const noMatchReason = items.length === 0 ? ranked.reason : null;
    const latency = performance.now() - started;
    const suggestions = items.length === 0 ? ranked.suggestions : [];
    const project = parsed.allProjects ? null : projectLabel;
    this.recordEvent({
      eventType: items.length === 0 ? 'no_match' : 'search',
      projectId: parsed.allProjects ? null : projectId,
      queryHash,
      trigger: 'skill_search',
      latencyMs: latency,
      tokensEstimate: items.reduce((sum, item) => sum + Math.ceil(item.name.length / 4), 0),
      metadata: {
        result_count: items.length,
        skill_ids: items.map((item) => item.id),
        limit,
        mode: parsed.mode,
        include_drafts: parsed.includeDrafts,
        no_match: items.length === 0,
        reason: noMatchReason,
        suggested_queries: suggestions,
        min_term_coverage: settings.search_min_term_coverage,
        min_score: settings.skill_search_min_final_score,
        partial_count: items.filter((item) => item.match === 'partial').length,
      },
    });
    items.forEach((item, index) => {
      this.recordEvent({
        eventType: 'skill_load',
        projectId: item.project_id,
        entityType: 'skill',
        entityId: item.id,
        queryHash,
        trigger: 'skill_search',
        metadata: {
          position: index + 1,
          rank: item.rank,
          rrf: item.rrf,
          score: item.score,
          scope_factor: item.scope_factor,
          strength: item.strength,
          freshness_factor: item.freshness_factor,
          min_fresh: item.freshness.min_fresh,
          oldest_block: item.freshness.oldest_block,
          needs_refresh: item.needs_refresh,
          must_confirm: item.must_confirm,
          reason: item.reason,
          outcome_summary: {
            h: item.outcome_summary.h,
            m: item.outcome_summary.m,
            posterior: item.outcome_summary.posterior,
            positive_actors: item.outcome_summary.positive_actors,
            positive_sessions: item.outcome_summary.positive_sessions,
            positive_actor_days: item.outcome_summary.positive_actor_days,
            diversity: item.outcome_summary.diversity,
            consensus: item.outcome_summary.consensus,
            recency: item.outcome_summary.recency,
            strength: item.outcome_summary.strength,
          },
        },
      });
    });
    return {
      results: items,
      count: items.length,
      limit,
      mode: parsed.mode,
      project,
      no_match: items.length === 0,
      reason: noMatchReason,
      suggested_queries: suggestions,
      warnings: [...ranked.warnings, ...warnings],
    };
  }

  /**
   * Priming proactivo local para hooks (user-prompt): empareja el prompt solo en memoria
   * contra skills aprobadas no privadas del proyecto y devuelve una tarjeta acotada.
   * Nunca persiste el prompt: solo `prompt_hash` y metadatos en el ledger (`skill_prime`).
   */
  skillPrime(input: SkillPrimeInput): SkillPrimeResult {
    const parsed = parseWithSchema(SkillPrimeInputSchema, input, 'skill prime input');
    const settings = this.settings;
    const now = this.nowIso();
    const query = parsed.query.trim();
    const promptHash = sha256Hex(normalizeForHash(query));
    const maxSkills = settings.hook_priming_max_skills;
    const maxBytes = settings.hook_priming_max_bytes;
    const empty = (enabled: boolean): SkillPrimeResult => ({
      enabled,
      matched: false,
      skill_ids: [],
      skills: [],
      context: null,
      bytes: 0,
      tokens_estimate: 0,
      max_skills: maxSkills,
      max_bytes: maxBytes,
      prompt_hash: promptHash,
    });
    if (!settings.hook_priming_enabled) return empty(false);
    let projectId: string | null = null;
    try {
      const resolved = this.resolveProjectInternal({
        project: parsed.project,
        cwd: parsed.cwd,
        envProject: this.env.MEMORIUM_PROJECT,
      });
      projectId = resolved.project?.id ?? null;
    } catch (error) {
      if (parsed.project) throw error;
      projectId = null;
    }
    const rows = this.repo
      .listSkills(this.workspace.id)
      .filter((row) => {
        if (row.status !== 'approved' || row.scope === 'private' || row.deleted_at !== null) return false;
        if (this.sharedTransport && row.scope === 'global' && !settings.global_sharing_enabled) return false;
        return true;
      });
    const ranked = this.rankSkillRows({
      rows,
      query,
      mode: 'default',
      projectId,
      allProjects: false,
      requestedScope: undefined,
      statuses: ['approved'],
      includeDrafts: false,
      limit: maxSkills,
      forceNoMatch: false,
      now,
      settings,
    });
    const candidates = ranked.items
      .filter((item) => item.status === 'approved' && item.scope !== 'private')
      .slice(0, maxSkills);
    if (candidates.length === 0) return empty(true);
    const card = buildSkillPrimeCard(
      candidates.map((item) => ({
        id: item.id,
        name: item.name,
        trigger: item.trigger,
        checks: item.checks,
        why: item.why,
      })),
      maxBytes,
    );
    if (!card.text || card.included_ids.length === 0) return empty(true);
    const included = candidates.filter((item) => card.included_ids.includes(item.id));
    const skillIds = included.map((item) => item.id);
    const tokensEstimate = Math.ceil(card.bytes / 4);
    this.recordEvent({
      eventType: 'skill_prime',
      projectId,
      sessionId: parsed.sessionId ?? null,
      queryHash: promptHash,
      trigger: 'hook_user_prompt',
      tokensEstimate,
      metadata: {
        skill_ids: skillIds,
        tokens_estimate: tokensEstimate,
        session_id: parsed.sessionId ?? null,
        prompt_hash: promptHash,
        actor_id: this.actor.id,
        host: parsed.host ?? null,
        matched_count: skillIds.length,
        bytes: card.bytes,
        max_skills: maxSkills,
        max_bytes: maxBytes,
      },
    });
    return {
      enabled: true,
      matched: true,
      skill_ids: skillIds,
      skills: included.map((item) => ({
        id: item.id,
        name: item.name,
        trigger: item.trigger,
        checks: [...item.checks],
        why: item.why,
        strength: item.strength,
        score: item.score,
      })),
      context: card.text,
      bytes: card.bytes,
      tokens_estimate: tokensEstimate,
      max_skills: maxSkills,
      max_bytes: maxBytes,
      prompt_hash: promptHash,
    };
  }

  skillTest(id: string, input: Omit<SkillTestInput, 'id'> = {}): SkillTestServiceResult {
    const parsed = parseWithSchema(
      SkillTestInputSchema,
      { id, ...input },
      'skill test input',
    );
    const settings = this.settings;
    const now = this.nowIso();
    const row = this.findSkillForRead(parsed.id);
    const arrays = parseSkillArrays(row);
    const freshness = computeSkillFreshness(
      parseFreshnessJson(row.freshness_json),
      row.created_at,
      now,
      settings,
    );
    const privacy = scanSkillPrivacy(row, arrays);
    const test = runSkillTest({
      row,
      arrays,
      freshness,
      privacy,
      settings,
      query: parsed.query,
      queries: parsed.queries,
    });
    return { ...test, skill: this.skillToView(row, now, settings) };
  }

  search(input: SearchInput): SearchResult {
    const parsed = parseWithSchema(SearchInputSchema, input, 'search input');
    return this.runSearch(parsed);
  }

  async searchAsync(input: SearchInput): Promise<SearchResult> {
    const parsed = parseWithSchema(SearchInputSchema, input, 'search input');
    const config = this.embeddingConfig();
    if (!config.enabled) return this.runSearch(parsed);
    try {
      const hybrid = await this.computeHybridSearch(parsed, config);
      return this.runSearch(parsed, hybrid ? { hybrid } : {});
    } catch (error) {
      const code = error instanceof MemoriumError ? error.code : 'unavailable';
      return this.runSearch(parsed, {
        errorCode: code,
        warning: {
          code: 'embeddings_unavailable',
          message:
            'Local embedding provider failed; results come from lexical FTS fallback without data loss.',
        },
      });
    }
  }

  private async ensureEmbeddingsIndexed(
    config: EmbeddingConfig,
    filter: ObservationFilter,
    now: string,
  ): Promise<number> {
    const settings = this.settings;
    const eligibleFilter: ObservationFilter = {
      ...filter,
      scopes: filter.scopes ? filter.scopes.filter((scope) => scope !== 'private') : undefined,
      statuses: filter.statuses ?? ['approved'],
    };
    const rows = this.repo.queryObservations(eligibleFilter, {
      limit: 500,
      orderBy: 'updated_desc',
    });
    let indexed = 0;
    let processed = 0;
    for (const row of rows) {
      if (processed >= settings.embedding_batch_size) break;
      if (row.scope === 'private') continue;
      const existing = this.repo.getObservationEmbedding(this.workspace.id, row.id, config.model);
      if (existing && existing.content_hash === row.content_hash) continue;
      processed += 1;
      const changed = await this.ensureEmbeddingForRow(config, row, now, false);
      if (changed) indexed += 1;
    }
    return indexed;
  }

  private async computeHybridSearch(
    parsed: z.output<typeof SearchInputSchema>,
    config: EmbeddingConfig,
  ): Promise<HybridSearchData | null> {
    const settings = this.settings;
    const now = this.nowIso();
    const visible = this.visibleScopes(parsed.scopes, settings);
    const projectFilter = this.resolveFilter({
      project: parsed.project,
      allProjects: parsed.allProjects,
      cwd: parsed.cwd,
      envProject: this.env.MEMORIUM_PROJECT,
    });
    if (projectFilter.missing) return null;
    const filter: ObservationFilter = {
      workspaceId: this.workspace.id,
      projectId: projectFilter.project?.id,
      scopes: visible,
      type: parsed.type,
      statuses: parsed.statuses ?? ['approved'],
      pinned: parsed.pinned,
    };
    await this.ensureEmbeddingsIndexed(config, filter, now);
    const queryText = truncateUtf8(redactText(parsed.query).value, 2_000).value;
    const queryVector = await embedText(config, queryText, { env: this.env });
    const embeddings = this.repo.listObservationEmbeddings(this.workspace.id, config.model);
    const cosineById = new Map<string, number>();
    for (const embedding of embeddings) {
      if (embedding.dimensions !== queryVector.length) continue;
      const row = this.repo.getObservation(this.workspace.id, embedding.observation_id);
      if (!row || !this.rowPassesFilter(filter, row)) continue;
      if (row.scope === 'private' || row.status !== 'approved') continue;
      if (embedding.content_hash !== row.content_hash) continue;
      const cosine = cosineSimilarity(queryVector, decodeVector(embedding.vector, embedding.dimensions));
      if (cosine >= settings.hybrid_min_cosine) {
        cosineById.set(row.id, Number(cosine.toFixed(6)));
      }
    }
    const vectorIds = [...cosineById.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, settings.hybrid_candidate_limit)
      .map(([id]) => id);
    for (const id of cosineById.keys()) {
      if (!vectorIds.includes(id)) cosineById.delete(id);
    }
    return {
      vectorIds,
      cosineById,
      indexed_now: 0,
    };
  }

  private annotationsForObservation(observationId: string): SearchRelationAnnotations {
    const annotations: SearchRelationAnnotations = {
      supersedes: [],
      superseded_by: [],
      conflicts: [],
      conflict: null,
      related: [],
    };
    const relations = this.repo.listRelationsForObservation(this.workspace.id, observationId);
    for (const relation of relations) {
      if (relation.status !== 'judged' || relation.relation === 'not_conflict') continue;
      const otherId =
        relation.source_observation_id === observationId
          ? relation.target_observation_id
          : relation.source_observation_id;
      const other = this.repo.getObservation(this.workspace.id, otherId);
      const label = other ? `${otherId} (${other.title})` : otherId;
      if (relation.relation === 'supersedes') {
        if (relation.source_observation_id === observationId) annotations.supersedes.push(otherId);
        else annotations.superseded_by.push(otherId);
      } else if (relation.relation === 'conflicts_with') {
        annotations.conflicts.push(otherId);
        const conflictLabel = `contested by ${label}`;
        annotations.conflict = annotations.conflict
          ? `${annotations.conflict}; ${conflictLabel}`
          : conflictLabel;
      } else {
        annotations.related.push(otherId);
      }
    }
    return annotations;
  }

  private runSearch(
    parsed: z.output<typeof SearchInputSchema>,
    options: {
      hybrid?: HybridSearchData | null | undefined;
      warning?: SearchWarning | undefined;
      errorCode?: string | undefined;
      trigger?: string | undefined;
    } = {},
  ): SearchResult {
    const started = performance.now();
    const settings = this.settings;
    const now = this.nowIso();
    const hybrid = options.hybrid ?? null;
    const hybridUsed = hybrid !== null;
    const visibleSearchScopes = this.visibleScopes(parsed.scopes, settings);
    const projectFilter = this.resolveFilter({
      project: parsed.project,
      allProjects: parsed.allProjects,
      cwd: parsed.cwd,
      envProject: this.env.MEMORIUM_PROJECT,
    });
    const limit = parsed.limit ?? settings.search_default_limit;
    const statuses = parsed.statuses ?? ['approved'];
    const mode = parsed.mode;
    const warnings: SearchWarning[] = [];
    if (options.warning) warnings.push(options.warning);
    const queryHash = sha256Hex(normalizeForHash(parsed.query));
    const queryTerms = parsed.query.split(/\s+/).filter((term) => term.length > 0);
    const suggestions = this.suggestQueries(queryTerms, parsed.type ? [`type:${parsed.type}`] : []);

    if (projectFilter.missing) {
      const latency = performance.now() - started;
      const reason = 'project_not_found';
      this.recordEvent({
        eventType: 'no_match',
        projectId: null,
        queryHash,
        trigger: options.trigger ?? null,
        latencyMs: latency,
        tokensEstimate: 0,
        metadata: {
          project_missing: projectFilter.label,
          result_count: 0,
          limit,
          mode,
          no_match: true,
          reason,
          suggested_queries: suggestions,
          embedding_mode: 'lexical',
          hybrid_used: false,
          hybrid_error: options.errorCode ?? null,
        },
      });
      return {
        results: [],
        count: 0,
        limit,
        mode,
        project: projectFilter.label,
        no_match: true,
        reason,
        suggested_queries: suggestions,
        warnings,
        embedding_mode: 'lexical',
        hybrid_used: false,
      };
    }

    const prepared = prepareQuery(parsed.query);
    const normalizedTerms = prepared.normalizedTerms;
    const filter: ObservationFilter = {
      workspaceId: this.workspace.id,
      projectId: projectFilter.project?.id,
      scopes: visibleSearchScopes,
      type: parsed.type,
      statuses,
      pinned: parsed.pinned,
    };

    interface Candidate {
      row: ObservationRow;
      rankScore: number;
      complete: boolean;
      coverage: number;
      source: 'fts' | 'like' | 'vector';
      vectorCosine?: number;
    }

    let candidates: Candidate[] = [];
    let hadCandidate = false;
    if (prepared.terms.length > 0 && !parsed.forceNoMatch) {
      const pool = Math.max(limit * 10, settings.search_candidate_pool);
      if (prepared.shortTerms.length > 0) {
        const rows = this.repo.listForLike(filter, prepared.terms, pool);
        candidates = rows
          .map((row) => {
            const coverage = coverageCount(row, normalizedTerms);
            return {
              row,
              rankScore: 0,
              complete: matchesAllTerms(row, normalizedTerms),
              coverage,
              source: 'like' as const,
            };
          })
          .filter((candidate) => candidate.coverage > 0);
      } else if (mode === 'all') {
        const rows = this.repo.searchFts(
          filter,
          buildFtsMatch(prepared.longTerms, 'AND'),
          Math.max(limit, 1),
        );
        candidates = rows
          .filter((row) => matchesAllTerms(row, normalizedTerms))
          .map((row) => ({
            row,
            rankScore: row.rank_score,
            complete: true,
            coverage: 1,
            source: 'fts' as const,
          }));
      } else if (mode === 'any') {
        const rows = this.repo.searchFts(
          filter,
          buildFtsMatch(prepared.longTerms, 'OR'),
          pool,
        );
        candidates = rows
          .map((row) => {
            const coverage = coverageCount(row, normalizedTerms);
            return {
              row,
              rankScore: row.rank_score,
              complete: matchesAllTerms(row, normalizedTerms),
              coverage,
              source: 'fts' as const,
            };
          })
          .filter((candidate) => candidate.coverage > 0);
      } else {
        const completeRows = this.repo.searchFts(
          filter,
          buildFtsMatch(prepared.longTerms, 'AND'),
          pool,
        );
        const completeCandidates: Candidate[] = [];
        for (const row of completeRows) {
          if (matchesAllTerms(row, normalizedTerms)) {
            completeCandidates.push({
              row,
              rankScore: row.rank_score,
              complete: true,
              coverage: normalizedTerms.length,
              source: 'fts',
            });
          }
        }
        if (completeCandidates.length >= limit) {
          candidates = completeCandidates;
        } else {
          const completeIds = new Set(completeCandidates.map((candidate) => candidate.row.id));
          // Partial expansion samples each term with an unranked, bounded FTS query instead of
          // running bm25 over every match of a common term (keeps default-mode search fast on
          // large corpora while still including rare-term matches).
          const partialById = new Map<string, ObservationRow>();
          const perTermLimit = Math.max(limit * 5, 50);
          for (const term of prepared.longTerms.slice(0, 6)) {
            const rows = this.repo.searchFtsUnranked(filter, sanitizeFtsTerm(term), perTermLimit);
            for (const row of rows) {
              if (completeIds.has(row.id) || partialById.has(row.id)) continue;
              partialById.set(row.id, row);
            }
          }
          const partial: Candidate[] = [];
          for (const row of partialById.values()) {
            const coverage = coverageCount(row, normalizedTerms);
            if (coverage > 0) {
              partial.push({
                row,
                // Unranked sample: encode coverage as a small positive lexical base so partial
                // matches survive observation_search_min_score and order by coverage.
                rankScore: -Math.max(0.001, coverage / Math.max(1, normalizedTerms.length)),
                complete: false,
                coverage,
                source: 'fts',
              });
            }
          }
          candidates = [...completeCandidates, ...partial];
        }
      }
      hadCandidate = candidates.length > 0;
      candidates = candidates.filter((candidate) => {
        const ratio = normalizedTerms.length > 0 ? candidate.coverage / normalizedTerms.length : 0;
        if (mode === 'all') return candidate.complete;
        return ratio >= settings.search_min_term_coverage;
      });
      if (hybrid) {
        const existingIds = new Set(candidates.map((candidate) => candidate.row.id));
        for (const candidate of candidates) {
          const cosine = hybrid.cosineById.get(candidate.row.id);
          if (cosine !== undefined) candidate.vectorCosine = cosine;
        }
        for (const vectorId of hybrid.vectorIds) {
          if (existingIds.has(vectorId)) continue;
          const row = this.repo.getObservation(this.workspace.id, vectorId);
          if (!row || !this.rowPassesFilter(filter, row)) continue;
          if (row.scope === 'private' || row.status !== 'approved') continue;
          const cosine = hybrid.cosineById.get(vectorId) ?? 0;
          candidates.push({
            row,
            rankScore: 0,
            complete: true,
            coverage: 1,
            source: 'vector',
            vectorCosine: cosine,
          });
          existingIds.add(vectorId);
        }
        hadCandidate = candidates.length > 0;
      }
    } else if (prepared.terms.length === 0) {
      warnings.push({
        code: 'no_searchable_terms',
        message: 'The query does not contain any searchable letters or numbers.',
      });
    }

    const lexicalScore = (candidate: Candidate): number => {
      const { row } = candidate;
      const base =
        candidate.source === 'fts'
          ? Math.max(0, -candidate.rankScore) * 1_000_000
          : 1;
      const boosts = observationBoost(
        row.pinned_local === 1,
        row.duplicate_count,
        settings,
      );
      const freshness = observationFreshnessScore(
        row.last_confirmed_at,
        now,
        freshnessHalfLifeDays(row.type, settings.review_windows_days),
        settings,
      );
      const score = base * boosts * freshness;
      return Number.isFinite(score) ? Number(score.toFixed(6)) : 0;
    };

    let fused: Map<string, { rrf: number; ranks: number[] }> | null = null;
    if (hybrid) {
      const lexicalOrdered = candidates
        .filter((candidate) => candidate.source !== 'vector')
        .sort((a, b) => {
          const diff = lexicalScore(b) - lexicalScore(a);
          if (diff !== 0) return diff;
          const updatedDiff = Date.parse(b.row.updated_at) - Date.parse(a.row.updated_at);
          if (updatedDiff !== 0) return updatedDiff;
          return a.row.id.localeCompare(b.row.id);
        })
        .map((candidate) => candidate.row.id);
      const candidateIds = new Set(candidates.map((candidate) => candidate.row.id));
      const vectorOrdered = hybrid.vectorIds.filter((id) => candidateIds.has(id));
      fused = fuseRrf(lexicalOrdered, vectorOrdered, settings.rrf_k, hybrid.cosineById);
    }

    const scoreCandidate = (candidate: Candidate): number => {
      if (hybrid && fused) {
        const item = fused.get(candidate.row.id);
        const rrf = item?.rrf ?? 0;
        const boosts = observationBoost(
          candidate.row.pinned_local === 1,
          candidate.row.duplicate_count,
          settings,
        );
        const freshness = observationFreshnessScore(
          candidate.row.last_confirmed_at,
          now,
          freshnessHalfLifeDays(candidate.row.type, settings.review_windows_days),
          settings,
        );
        const score = rrf * boosts * freshness;
        return Number.isFinite(score) ? Number(score.toFixed(6)) : 0;
      }
      return lexicalScore(candidate);
    };

    const sortByScore = (a: Candidate, b: Candidate): number => {
      const diff = scoreCandidate(b) - scoreCandidate(a);
      if (diff !== 0) return diff;
      const updatedDiff = Date.parse(b.row.updated_at) - Date.parse(a.row.updated_at);
      if (updatedDiff !== 0) return updatedDiff;
      return a.row.id.localeCompare(b.row.id);
    };

    let selected: Candidate[];
    if (hybrid) {
      selected = [...candidates]
        .filter((candidate) => (mode === 'all' ? candidate.complete : true))
        .sort(sortByScore)
        .slice(0, limit);
      if (selected.some((candidate) => !candidate.complete)) {
        warnings.push({
          code: 'partial_matches',
          message: 'Some results match only part of the query; use mode "all" to require every term.',
        });
      }
    } else if (mode === 'all') {
      selected = [...candidates].filter((candidate) => candidate.complete).sort(sortByScore).slice(0, limit);
    } else if (mode === 'any') {
      selected = [...candidates].sort(sortByScore).slice(0, limit);
    } else {
      const complete = candidates.filter((candidate) => candidate.complete).sort(sortByScore);
      const partial = candidates.filter((candidate) => !candidate.complete).sort(sortByScore);
      selected = [...complete, ...partial].slice(0, limit);
      if (selected.some((candidate) => !candidate.complete)) {
        warnings.push({
          code: 'partial_matches',
          message: 'Some results match only part of the query; use mode "all" to require every term.',
        });
      }
    }
    if (!hybrid) {
      selected = selected.filter((candidate) => scoreCandidate(candidate) >= settings.observation_search_min_score);
    }

    let noMatchReason: string | null = null;
    if (selected.length === 0) {
      if (parsed.forceNoMatch) noMatchReason = 'forced';
      else if (prepared.terms.length === 0) noMatchReason = 'no_searchable_terms';
      else if (!hadCandidate) noMatchReason = mode === 'all' ? 'no_complete_matches' : 'no_candidates';
      else if (candidates.length === 0) {
        noMatchReason = mode === 'all' ? 'no_complete_matches' : 'below_coverage_threshold';
      } else noMatchReason = 'below_score_threshold';
    }

    const results: SearchResultItem[] = selected.map((candidate) => ({
      ...this.toSummary(candidate.row, now),
      match: candidate.complete ? 'complete' : 'partial',
      score: scoreCandidate(candidate),
      annotations: this.annotationsForObservation(candidate.row.id),
    }));

    const latency = performance.now() - started;
    const estimatedTokens = results.reduce(
      (sum, result) => sum + Math.ceil(Buffer.byteLength(result.title + result.snippet, 'utf8') / 4),
      0,
    );
    this.recordEvent({
      eventType: results.length === 0 ? 'no_match' : 'search',
      projectId: projectFilter.project?.id ?? null,
      queryHash,
      trigger: options.trigger ?? null,
      latencyMs: latency,
      tokensEstimate: estimatedTokens,
      metadata: {
        result_count: results.length,
        complete_count: results.filter((result) => result.match === 'complete').length,
        partial_count: results.filter((result) => result.match === 'partial').length,
        limit,
        mode,
        scopes: visibleSearchScopes ?? null,
        type: parsed.type ?? null,
        statuses,
        no_match: results.length === 0,
        reason: noMatchReason,
        suggested_queries: results.length === 0 ? suggestions : [],
        min_term_coverage: settings.search_min_term_coverage,
        min_score: settings.observation_search_min_score,
        embedding_mode: hybridUsed ? 'hybrid' : 'lexical',
        hybrid_used: hybridUsed,
        hybrid_error: options.errorCode ?? null,
        vector_candidate_count: hybrid?.vectorIds.length ?? 0,
        rrf_k: settings.rrf_k,
      },
    });

    return {
      results,
      count: results.length,
      limit,
      mode,
      project: projectFilter.project?.canonical_name ?? (parsed.allProjects ? null : projectFilter.label),
      no_match: results.length === 0,
      reason: noMatchReason,
      suggested_queries: results.length === 0 ? suggestions : [],
      warnings,
      embedding_mode: hybridUsed ? 'hybrid' : 'lexical',
      hybrid_used: hybridUsed,
    };
  }

  resolveObservationId(rawId: string): string {
    const trimmed = rawId.trim();
    if (isFullId(trimmed, 'observation')) return trimmed;
    const suffix = trimmed.replace(/^obs_/i, '').toUpperCase();
    if (!suffix || !/^[0-9A-HJKMNP-TV-Z]{1,26}$/.test(suffix)) {
      throw new MemoriumError(
        'not_found',
        'Observation not found.',
        'Check the ID or prefix and retry with a longer prefix.',
      );
    }
    const matches = this.repo.findObservationIdsByPrefix(this.workspace.id, `obs_${suffix}`);
    if (matches.length === 0) {
      throw new MemoriumError(
        'not_found',
        'Observation not found.',
        'Check the ID or prefix and retry with a longer prefix.',
      );
    }
    if (matches.length > 1) {
      throw new MemoriumError(
        'ambiguous_id',
        `Observation ID prefix is ambiguous (${matches.length} matches).`,
        'Provide a longer ID prefix.',
        { candidates: matches.slice(0, 10) },
      );
    }
    return matches[0] ?? '';
  }

  getObservation(id: string, options: GetObservationOptions = {}): GetObservationResult {
    const parsed = parseWithSchema(GetObservationOptionsSchema, options, 'get options');
    const started = performance.now();
    if (!isFullId(id, 'observation')) {
      throw new MemoriumError(
        'invalid_argument',
        'Invalid observation id.',
        'Use a full obs_<ULID> identifier (or a unique prefix from the CLI).',
      );
    }
    const row = this.repo.getObservation(this.workspace.id, id);
    if (row) {
      this.assertProjectAllowedById(row.project_id);
      this.assertScopeAllowed(row.scope, this.settings);
    }
    if (!row || (row.deleted_at !== null && !parsed.includeDeleted)) {
      throw new MemoriumError(
        'not_found',
        'Observation not found.',
        'Check the ID, or use --include-deleted to inspect a soft-deleted observation.',
        { entity: 'observation' },
      );
    }
    const now = this.nowIso();
    let history: HistoryPage | null = null;
    if (parsed.history) {
      let maxRevisionExclusive: number | undefined;
      if (parsed.historyCursor !== undefined) {
        if (!/^\d+$/.test(parsed.historyCursor) || Number(parsed.historyCursor) < 1) {
          throw new MemoriumError(
            'invalid_argument',
            'Invalid history cursor.',
            'Use the next_cursor value returned by the previous page.',
          );
        }
        maxRevisionExclusive = Number(parsed.historyCursor);
      }
      const rows = this.repo.listObservationVersions(id, {
        limit: parsed.historyLimit + 1,
        maxRevisionExclusive,
      });
      const hasMore = rows.length > parsed.historyLimit;
      const page = rows.slice(0, parsed.historyLimit);
      const last = page[page.length - 1];
      history = {
        versions: page.map((version) => ({
          revision: version.revision,
          title: version.title,
          content: version.content,
          changed_by: version.changed_by,
          change_reason: version.change_reason,
          created_at: version.created_at,
        })),
        limit: parsed.historyLimit,
        count: page.length,
        total: this.repo.countObservationVersions(id),
        next_cursor: hasMore && last ? String(last.revision) : null,
        has_more: hasMore,
      };
    }
    const observation = this.toView(row, now);
    const latency = performance.now() - started;
    this.recordEvent({
      eventType: 'get',
      projectId: row.project_id,
      entityType: 'observation',
      entityId: row.id,
      latencyMs: latency,
      tokensEstimate: Math.ceil(Buffer.byteLength(row.title + row.content, 'utf8') / 4),
      metadata: {
        include_history: parsed.history,
        include_deleted: parsed.includeDeleted,
        history_count: history?.count ?? 0,
        deleted: row.deleted_at !== null,
        relation_count: this.repo.listRelationsForObservation(this.workspace.id, row.id).length,
      },
    });
    const relations = this.repo
      .listRelationsForObservation(this.workspace.id, row.id)
      .map((relation) => this.relationToView(relation));
    return { observation, history, relations };
  }

  timeline(input: TimelineInput): TimelineResult {
    const parsed = parseWithSchema(TimelineInputSchema, input, 'timeline input');
    const started = performance.now();
    const now = this.nowIso();
    const settings = this.settings;
    const visibleTimelineScopes = this.visibleScopes(parsed.scopes, settings);
    const projectFilter = this.resolveFilter({
      project: parsed.project,
      allProjects: parsed.allProjects,
      cwd: parsed.cwd,
      envProject: this.env.MEMORIUM_PROJECT,
    });
    const statuses = parsed.statuses ?? ['approved'];
    if (projectFilter.missing) {
      this.recordEvent({
        eventType: 'timeline',
        projectId: null,
        latencyMs: performance.now() - started,
        metadata: { result_count: 0, limit: parsed.limit, offset: parsed.offset },
      });
      return {
        observations: [],
        count: 0,
        limit: parsed.limit,
        offset: parsed.offset,
        project: projectFilter.label,
        pinned: parsed.pinned ?? null,
      };
    }
    const since = parsed.since ? parseIsoTimestamp(parsed.since) : undefined;
    const until = parsed.until ? parseIsoTimestamp(parsed.until) : undefined;
    if (since && until && Date.parse(since) > Date.parse(until)) {
      throw new MemoriumError(
        'invalid_argument',
        'The "since" timestamp must not be after "until".',
        'Swap the bounds or remove one of them.',
      );
    }
    const filter: ObservationFilter = {
      workspaceId: this.workspace.id,
      projectId: projectFilter.project?.id,
      scopes: visibleTimelineScopes,
      type: parsed.type,
      statuses,
      pinned: parsed.pinned,
    };
    const rows = this.repo.queryObservations(filter, {
      limit: parsed.limit,
      offset: parsed.offset,
      orderBy: 'updated_desc',
      since,
      until,
    });
    const observations = rows.map((row) => this.toSummary(row, now));
    this.recordEvent({
      eventType: 'timeline',
      projectId: projectFilter.project?.id ?? null,
      latencyMs: performance.now() - started,
      metadata: {
        result_count: observations.length,
        limit: parsed.limit,
        offset: parsed.offset,
        scopes: visibleTimelineScopes ?? null,
        type: parsed.type ?? null,
        statuses,
        pinned: parsed.pinned ?? null,
      },
    });
    return {
      observations,
      count: observations.length,
      limit: parsed.limit,
      offset: parsed.offset,
      project: parsed.allProjects ? null : projectFilter.label,
      pinned: parsed.pinned ?? null,
    };
  }

  context(input: ContextInput): ContextResult {
    const parsed = parseWithSchema(ContextInputSchema, input, 'context input');
    const started = performance.now();
    const settings = this.settings;
    const budget =
      parsed.budgetBytes ?? settings.context_default_budget_bytes;
    if (budget > settings.context_max_budget_bytes) {
      throw new MemoriumError(
        'budget_exceeded',
        `Requested context budget (${budget} bytes) exceeds the maximum (${settings.context_max_budget_bytes} bytes).`,
        `Use a budget of at most ${settings.context_max_budget_bytes} bytes.`,
        {
          requested_bytes: budget,
          max_bytes: settings.context_max_budget_bytes,
        },
      );
    }
    const now = this.nowIso();
    const projectFilter = this.resolveFilter({
      project: parsed.project,
      allProjects: parsed.allProjects,
      cwd: parsed.cwd,
      envProject: this.env.MEMORIUM_PROJECT,
    });
    const filter: ObservationFilter = {
      workspaceId: this.workspace.id,
      projectId: projectFilter.project?.id,
      scopes: this.visibleScopes(parsed.scopes, settings),
      type: parsed.type,
      statuses: ['approved'],
    };
    const recentLimit = parsed.limit ?? settings.context_recent_limit;
    const recent = projectFilter.missing
      ? []
      : this.repo.queryObservations(filter, {
          limit: recentLimit,
          orderBy: 'pinned_updated_desc',
        });
    const historyRows =
      parsed.olderHistory && !projectFilter.missing
        ? this.repo.queryObservations(filter, { orderBy: 'updated_desc' })
        : [];
    const built = buildContext({
      projectLabel: projectFilter.label,
      now,
      recent,
      historyRows,
      olderHistory: parsed.olderHistory,
      compact: parsed.compact,
      budgetBytes: budget,
      olderHistoryCapBytes: settings.older_history_cap_bytes,
      olderHistoryFraction: settings.older_history_budget_fraction,
    });
    const observations = built.included.map((row) => this.toSummary(row, now));
    this.recordEvent({
      eventType: 'context',
      projectId: projectFilter.project?.id ?? null,
      latencyMs: performance.now() - started,
      metadata: {
        budget_bytes: built.budget_bytes,
        bytes: built.bytes,
        truncated: built.truncated,
        included_count: built.included.length,
        older_history: parsed.olderHistory,
        compact: parsed.compact,
      },
    });
    return {
      text: built.text,
      bytes: built.bytes,
      budget_bytes: built.budget_bytes,
      truncated: built.truncated,
      original_bytes: built.original_bytes,
      limit_bytes: built.limit_bytes,
      observations,
      older_history: built.older_history,
      older_history_cap_bytes: built.older_history_cap_bytes,
      older_history_bytes: built.older_history_bytes,
      compact: parsed.compact,
      project: projectFilter.label,
    };
  }

  updateObservation(id: string, input: UpdateObservationInput): UpdateObservationResult {
    const parsed = parseWithSchema(UpdateObservationInputSchema, input, 'update input');
    return this.withIdempotency('update', parsed.clientRequestId, () =>
      this.updateObservationMutation(id, input),
    );
  }

  private updateObservationMutation(
    id: string,
    input: UpdateObservationInput,
  ): UpdateObservationResult {
    const parsed = parseWithSchema(UpdateObservationInputSchema, input, 'update input');
    const started = performance.now();
    if (!isFullId(id, 'observation')) {
      throw new MemoriumError(
        'invalid_argument',
        'Invalid observation id.',
        'Use a full obs_<ULID> identifier (or a unique prefix from the CLI).',
      );
    }
    const hasChanges =
      parsed.title !== undefined ||
      parsed.content !== undefined ||
      parsed.type !== undefined ||
      parsed.scope !== undefined ||
      parsed.topicKey !== undefined ||
      parsed.tags !== undefined;
    if (!hasChanges) {
      throw new MemoriumError(
        'invalid_argument',
        'No changes were provided.',
        'Provide at least one of --title, --content, --type, --scope, --topic-key or --tags.',
      );
    }
    const existing = this.repo.getObservation(this.workspace.id, id);
    if (!existing || existing.deleted_at !== null) {
      throw new MemoriumError(
        'not_found',
        'Observation not found.',
        'Check the ID; soft-deleted observations cannot be updated.',
        { entity: 'observation' },
      );
    }
    this.assertProjectAllowedById(existing.project_id);
    this.assertScopeAllowed(existing.scope, this.settings);
    if (
      parsed.expectedRevision !== undefined &&
      parsed.expectedRevision !== existing.revision
    ) {
      throw new MemoriumError(
        'revision_conflict',
        `Observation revision conflict: expected ${parsed.expectedRevision}, current ${existing.revision}.`,
        'Re-read the observation and retry with the current revision.',
        {
          expected_revision: parsed.expectedRevision,
          current_revision: existing.revision,
        },
      );
    }
    const settings = this.settings;
    const now = this.nowIso();
    this.assertScopeAllowed(parsed.scope ?? existing.scope, settings);
    if (this.strictPrivacy && (parsed.title !== undefined || parsed.content !== undefined)) {
      const scan = scanPrivacyText([
        { field: 'title', value: parsed.title ?? existing.title },
        { field: 'content', value: parsed.content ?? existing.content },
      ]);
      if (scan.blocked) {
        throw privacyBlockedError(
          scan,
          'Remove or redact the detected secret/private block and retry; secrets are never stored on shared transport.',
        );
      }
    }
    const tags = parsed.tags !== undefined ? this.validateTags(parsed.tags, settings) : undefined;
    const limits = {
      maxTitleBytes: settings.max_title_bytes,
      maxContentBytes: settings.max_observation_bytes,
    };
    const oldTruncation = truncationFromJson(existing.truncation_json);
    let newTitle = existing.title;
    let newContent = existing.content;
    let titleTruncation =
      (oldTruncation.title as Record<string, unknown> | undefined) ?? null;
    let contentTruncation =
      (oldTruncation.content as Record<string, unknown> | undefined) ?? null;
    if (parsed.title !== undefined) {
      const result = redactAndTruncate(parsed.title, limits.maxTitleBytes);
      newTitle = result.value;
      titleTruncation = { ...result.truncation };
    }
    if (parsed.content !== undefined) {
      const result = redactAndTruncate(parsed.content, limits.maxContentBytes);
      newContent = result.value;
      contentTruncation = { ...result.truncation };
    }
    const newType = parsed.type ?? existing.type;
    const newScope = parsed.scope ?? existing.scope;
    const newTopicKey =
      parsed.topicKey !== undefined ? parsed.topicKey : existing.topic_key;
    const contentChanged = newTitle !== existing.title || newContent !== existing.content;
    const typeChanged = newType !== existing.type;
    const scopeChanged = newScope !== existing.scope;
    const topicChanged = newTopicKey !== existing.topic_key;
    const tagsChanged =
      tags !== undefined &&
      [...tags].sort().join(' ') !== existing.tags;

    const sanitizedReason =
      parsed.reason !== undefined
        ? truncateUtf8(redactText(parsed.reason).value, 500).value
        : 'update';

    const updateInjectionScan = scanPromptInjection(`${newTitle}\n${newContent}`);
    const forceInjectionDraft = this.strictPrivacy && updateInjectionScan.suspicious;
    const updated = this.repo.transaction(() => {
      if (newTopicKey !== null && (topicChanged || scopeChanged)) {
        const conflict = this.repo.findLivingByTopicKey(
          this.workspace.id,
          existing.project_id,
          newScope,
          newTopicKey,
        );
        if (conflict && conflict.id !== existing.id) {
          throw new MemoriumError(
            'invalid_argument',
            'topic_key is already used by another observation in the target scope.',
            'Choose a different topic_key or scope.',
          );
        }
      }
      if (contentChanged) {
        this.repo.insertObservationVersion({
          observation_id: existing.id,
          revision: existing.revision_count,
          title: existing.title,
          content: existing.content,
          changed_by: this.actor.id,
          change_reason: sanitizedReason,
          created_at: now,
        });
      }
      const status = forceInjectionDraft
        ? 'draft'
        : scopeChanged || contentChanged || typeChanged
          ? this.initialStatus(newScope, settings)
          : existing.status;
      const refreshFreshness = contentChanged || typeChanged;
      const next: ObservationRow = {
        ...existing,
        type: newType,
        title: newTitle,
        content: newContent,
        content_hash: contentHash(newContent),
        norm_hash: normHash(newTitle, newContent),
        topic_key: newTopicKey,
        scope: newScope,
        status,
        revision: existing.revision + 1,
        revision_count: contentChanged
          ? existing.revision_count + 1
          : existing.revision_count,
        last_seen_at: now,
        last_confirmed_at: refreshFreshness ? now : existing.last_confirmed_at,
        review_after: refreshFreshness
          ? this.reviewAfterFor(newType, now, settings)
          : existing.review_after,
        updated_at: now,
        truncation_json: JSON.stringify({
          title: titleTruncation,
          content: contentTruncation,
        }),
      };
      this.repo.updateObservation(next);
      if (tags !== undefined) {
        this.repo.setObservationTags(this.workspace.id, next.id, tags, now);
      }
      return this.repo.getObservation(this.workspace.id, next.id) ?? next;
    });

    if (updated.status === 'draft' && updated.scope !== 'private') {
      ensurePendingApproval(this.repo, {
        workspaceId: this.workspace.id,
        entityType: 'observation',
        entityId: updated.id,
        requestedBy: this.actor.id,
        action: 'approve_observation',
        payload: { scope: updated.scope, project_id: updated.project_id },
        now,
      });
    }
    if (this.strictPrivacy) {
      const scan = scanObservationPrivacy(updated);
      if (scan.flags.has_pii) {
        this.ensurePrivacyReview('observation', updated.id, scan);
      }
    }
    const changedFields: string[] = [];
    if (parsed.title !== undefined) changedFields.push('title');
    if (parsed.content !== undefined) changedFields.push('content');
    if (typeChanged) changedFields.push('type');
    if (scopeChanged) changedFields.push('scope');
    if (topicChanged) changedFields.push('topic_key');
    if (tagsChanged) changedFields.push('tags');
    if (changedFields.length === 0) changedFields.push('revision');
    this.recordEvent({
      eventType: 'update',
      projectId: existing.project_id,
      entityType: 'observation',
      entityId: existing.id,
      latencyMs: performance.now() - started,
      metadata: {
        changed_fields: changedFields,
        content_changed: contentChanged,
        revision_count: updated.revision_count,
        injection_suspicious: updateInjectionScan.suspicious,
        injection_categories: updateInjectionScan.categories,
      },
    });
    recordLocalObservationSync(this.repo, this.workspace.id, updated.id, this.nowIso());
    return {
      observation: this.toView(updated, now),
      previous_revision: contentChanged ? existing.revision_count : null,
      security: {
        trust: UNTRUSTED_CONTENT_TRUST,
        injection: updateInjectionScan,
      },
    };
  }

  deleteObservation(id: string, input: DeleteObservationInput = {}): DeleteObservationResult {
    const parsed = parseWithSchema(DeleteObservationInputSchema, input, 'delete input');
    const started = performance.now();
    if (!isFullId(id, 'observation')) {
      throw new MemoriumError(
        'invalid_argument',
        'Invalid observation id.',
        'Use a full obs_<ULID> identifier (or a unique prefix from the CLI).',
      );
    }
    const existing = this.repo.getObservation(this.workspace.id, id);
    if (!existing) {
      throw new MemoriumError(
        'not_found',
        'Observation not found.',
        'Check the ID and retry.',
        { entity: 'observation' },
      );
    }
    this.assertProjectAllowedById(existing.project_id);
    this.assertScopeAllowed(existing.scope, this.settings);
    const now = this.nowIso();
    if (parsed.hard) {
      recordLocalObservationDeletion(this.repo, this.workspace.id, existing, true, now);
      const changes = this.repo.hardDeleteObservation(this.workspace.id, id);
      if (changes === 0) {
        throw new MemoriumError(
          'not_found',
          'Observation not found.',
          'Check the ID and retry.',
          { entity: 'observation' },
        );
      }
      this.recordEvent({
        eventType: 'delete',
        projectId: existing.project_id,
        entityType: 'observation',
        entityId: id,
        latencyMs: performance.now() - started,
        metadata: { hard: true },
      });
      return { id, deleted: true, hard: true, deleted_at: null };
    }
    if (existing.deleted_at !== null) {
      throw new MemoriumError(
        'not_found',
        'Observation not found.',
        'It is already soft-deleted; use --hard to remove it permanently.',
        { entity: 'observation' },
      );
    }
    const updated: ObservationRow = {
      ...existing,
      deleted_at: now,
      updated_at: now,
      revision: existing.revision + 1,
    };
    this.repo.updateObservation(updated);
    recordLocalObservationDeletion(this.repo, this.workspace.id, existing, false, now);
    this.recordEvent({
      eventType: 'delete',
      projectId: existing.project_id,
      entityType: 'observation',
      entityId: id,
      latencyMs: performance.now() - started,
      metadata: { hard: false },
    });
    return { id, deleted: true, hard: false, deleted_at: now };
  }

  pinObservation(id: string, input: PinObservationInput): { observation: ObservationView } {
    const parsed = parseWithSchema(PinObservationInputSchema, input, 'pin input');
    const started = performance.now();
    if (!isFullId(id, 'observation')) {
      throw new MemoriumError(
        'invalid_argument',
        'Invalid observation id.',
        'Use a full obs_<ULID> identifier (or a unique prefix from the CLI).',
      );
    }
    const existing = this.repo.getObservation(this.workspace.id, id);
    if (!existing || existing.deleted_at !== null) {
      throw new MemoriumError(
        'not_found',
        'Observation not found.',
        'Check the ID; soft-deleted observations cannot be pinned.',
        { entity: 'observation' },
      );
    }
    this.assertProjectAllowedById(existing.project_id);
    this.assertScopeAllowed(existing.scope, this.settings);
    const now = this.nowIso();
    const alreadyPinned = existing.pinned_local === 1;
    if (alreadyPinned === parsed.pinned) {
      return { observation: this.toView(existing, now) };
    }
    const pinActor = this.sharedTransport ? this.actor.id : null;
    const updated: ObservationRow = {
      ...existing,
      pinned_local: parsed.pinned ? 1 : 0,
      pinned_at: parsed.pinned ? now : null,
      pinned_by: parsed.pinned ? pinActor : null,
      updated_at: now,
      revision: existing.revision + 1,
    };
    this.repo.updateObservation(updated);
    recordLocalObservationSync(this.repo, this.workspace.id, updated.id, now);
    this.recordEvent({
      eventType: 'pin',
      projectId: existing.project_id,
      entityType: 'observation',
      entityId: id,
      latencyMs: performance.now() - started,
      metadata: { pinned: parsed.pinned, pinned_at: updated.pinned_at, pinned_by: updated.pinned_by },
    });
    return { observation: this.toView(updated, now) };
  }

  review(input: ReviewInput = {}): ReviewResult {
    const parsed = parseWithSchema(ReviewInputSchema, input, 'review input');
    const started = performance.now();
    const actions = [
      parsed.confirm !== undefined ? 'confirm' : null,
      parsed.approve !== undefined ? 'approve' : null,
      parsed.archive !== undefined ? 'archive' : null,
    ].filter((value): value is 'confirm' | 'approve' | 'archive' => value !== null);
    if (actions.length > 1) {
      throw new MemoriumError(
        'invalid_argument',
        'Specify at most one review action.',
        'Use one of --confirm, --approve or --archive at a time.',
      );
    }
    const now = this.nowIso();
    const settings = this.settings;

    if (actions.length === 1) {
      const action = actions[0];
      if (!action) {
        throw new MemoriumError(
          'invalid_argument',
          'Specify at most one review action.',
          'Use one of --confirm, --approve or --archive at a time.',
        );
      }
      const id =
        action === 'confirm' ? parsed.confirm : action === 'approve' ? parsed.approve : parsed.archive;
      if (!id || !isFullId(id, 'observation')) {
        throw new MemoriumError(
          'invalid_argument',
          'Invalid observation id.',
          'Use a full obs_<ULID> identifier (or a unique prefix from the CLI).',
        );
      }
      const existing = this.repo.getObservation(this.workspace.id, id);
      if (!existing || existing.deleted_at !== null) {
        throw new MemoriumError(
          'not_found',
          'Observation not found.',
          'Check the ID and retry.',
          { entity: 'observation' },
        );
      }
      this.assertProjectAllowedById(existing.project_id);
      let updated: ObservationRow;
      if (action === 'confirm') {
        updated = {
          ...existing,
          review_after: this.reviewAfterFor(existing.type, now, settings),
          last_confirmed_at: now,
          updated_at: now,
          revision: existing.revision + 1,
        };
        this.repo.updateObservation(updated);
      } else if (action === 'approve') {
        if (this.serverRoleRestricted && !this.isApproverPrincipal) {
          throw new MemoriumError(
            'forbidden',
            'Only owner or approver roles can approve observations.',
            'Use approval_decide with an approver/owner token.',
            { role: this.role ?? null },
          );
        }
        if (existing.status !== 'draft') {
          throw new MemoriumError(
            'invalid_argument',
            'Only draft observations can be approved.',
            'Inspect its status with "memorium get <id>".',
            { status: existing.status },
          );
        }
        if (this.sharedTransport) {
          const privacyScan = scanObservationPrivacy(existing);
          if (privacyScan.blocked) {
            this.ensurePrivacyReview('observation', existing.id, privacyScan);
            throw privacyBlockedError(
              privacyScan,
              'Redact secrets or private blocks and request a privacy decision before approving.',
            );
          }
          if (privacyScan.flags.has_pii) {
            const resolved = this.repo
              .listPrivacyReviews(this.workspace.id, { entityType: 'observation', entityId: existing.id })
              .some((review) => review.status === 'redacted' || review.status === 'kept');
            if (!resolved) {
              const review = this.ensurePrivacyReview('observation', existing.id, privacyScan);
              throw new MemoriumError(
                'privacy_blocked',
                'Observation has PII flags pending a privacy decision.',
                `Decide privacy review ${review.id} (redact/keep/suppress) before approving.`,
                { privacy_review_id: review.id, flags: privacyScan.flags },
              );
            }
          }
        }
        updated = {
          ...existing,
          status: 'approved',
          updated_at: now,
          revision: existing.revision + 1,
        };
        this.repo.updateObservation(updated);
      } else {
        if (existing.status === 'archived') {
          updated = existing;
        } else {
          updated = {
            ...existing,
            status: 'archived',
            updated_at: now,
            revision: existing.revision + 1,
          };
          this.repo.updateObservation(updated);
        }
      }
      this.recordEvent({
        eventType: 'review',
        projectId: existing.project_id,
        entityType: 'observation',
        entityId: id,
        latencyMs: performance.now() - started,
        metadata: { action },
      });
      return { action, observation: this.toView(updated, now) };
    }

    const projectFilter = this.resolveFilter({
      project: parsed.project,
      allProjects: parsed.allProjects,
      cwd: parsed.cwd,
      envProject: this.env.MEMORIUM_PROJECT,
    });
    if (projectFilter.missing) {
      this.recordEvent({
        eventType: 'review',
        projectId: null,
        latencyMs: performance.now() - started,
        metadata: { action: 'list', due: 0, drafts: 0 },
      });
      return {
        action: 'list',
        due: [],
        drafts: [],
        counts: { due: 0, drafts: 0 },
        project: projectFilter.label,
      };
    }
    const reviewScopes = this.visibleScopes(parsed.scopes, settings);
    const baseFilter: ObservationFilter = {
      workspaceId: this.workspace.id,
      projectId: projectFilter.project?.id,
      scopes: reviewScopes,
      statuses: ['approved'],
    };
    const dueFilter: ObservationFilter = { ...baseFilter, dueBefore: now };
    const draftFilter: ObservationFilter = {
      workspaceId: this.workspace.id,
      projectId: projectFilter.project?.id,
      scopes: reviewScopes,
      statuses: ['draft'],
    };
    const dueRows = this.repo.queryObservations(dueFilter, {
      limit: parsed.limit,
      orderBy: 'review_due_asc',
    });
    const draftRows = this.repo.queryObservations(draftFilter, {
      limit: parsed.limit,
      orderBy: 'updated_desc',
    });
    const dueTotal = this.repo.countObservations(dueFilter);
    const draftTotal = this.repo.countObservations(draftFilter);
    this.recordEvent({
      eventType: 'review',
      projectId: projectFilter.project?.id ?? null,
      latencyMs: performance.now() - started,
      metadata: { action: 'list', due: dueTotal, drafts: draftTotal },
    });
    return {
      action: 'list',
      due: dueRows.map((row) => this.toSummary(row, now)),
      drafts: draftRows.map((row) => this.toSummary(row, now)),
      counts: { due: dueTotal, drafts: draftTotal },
      project: projectFilter.label,
    };
  }

  savePrompt(input: SavePromptInput): SavePromptResult {
    const parsed = parseWithSchema(SavePromptInputSchema, input, 'prompt input');
    if (!parsed.optIn) {
      throw new MemoriumError(
        'privacy_blocked',
        'Prompt capture is disabled by default and requires explicit opt-in.',
        'Set optIn=true / --opt-in explicitly; prompts stay local and are excluded from export by default.',
      );
    }
    const started = performance.now();
    const settings = this.settings;
    if (this.sharedTransport && !settings.shared_transport_allow_prompts) {
      throw new MemoriumError(
        'privacy_blocked',
        'Prompts are rejected on shared transport by default.',
        'Prompts are local-only unless a workspace owner explicitly enables shared_transport_allow_prompts; enabling it is audited.',
        { policy: 'shared_transport_allow_prompts=false' },
      );
    }
    if (this.strictPrivacy) {
      const scan = scanPrivacyText([{ field: 'content', value: parsed.content }]);
      if (scan.blocked) {
        throw privacyBlockedError(
          scan,
          'Remove or redact the detected secret/private block before saving the prompt.',
        );
      }
    }
    const now = this.nowIso();
    if (
      parsed.inboxKey !== undefined &&
      parsed.sourceInboxId !== undefined &&
      parsed.inboxKey !== parsed.sourceInboxId
    ) {
      throw new MemoriumError(
        'invalid_argument',
        'inboxKey and sourceInboxId must match when both are provided.',
        'Provide only sourceInboxId (preferred) or the same value in inboxKey.',
      );
    }
    const inboxKey = parsed.sourceInboxId ?? parsed.inboxKey;
    const content = redactAndTruncate(parsed.content, settings.max_prompt_bytes);
    const contentHashValue = contentHash(content.value);

    const projectId = (() => {
      if (!parsed.project && !parsed.cwd) return null;
      const resolved = this.resolveProjectInternal({
        project: parsed.project,
        cwd: parsed.cwd,
        envProject: this.env.MEMORIUM_PROJECT,
      });
      if (resolved.project) return resolved.project.id;
      if (parsed.project) {
        const project = this.ensureProject(resolved, false, now);
        return project.id;
      }
      return null;
    })();

    const tx = this.repo.transaction(() => {
      if (inboxKey) {
        const existing = this.repo.getPromptByInboxKey(this.workspace.id, inboxKey);
        if (existing) {
          return { outcome: 'deduplicated' as const, row: existing };
        }
      }
      const row: PromptRow = {
        id: newId('prompt'),
        workspace_id: this.workspace.id,
        project_id: projectId,
        session_id: null,
        content: content.value,
        content_hash: contentHashValue,
        inbox_key: inboxKey ?? null,
        created_at: now,
        deleted_at: null,
      };
      this.repo.insertPrompt(row);
      return { outcome: 'created' as const, row };
    });

    if (this.sharedTransport && settings.shared_transport_allow_prompts) {
      this.recordAudit('prompt.save_shared', 'prompt', tx.row.id, {
        outcome: tx.outcome,
        policy: 'shared_transport_allow_prompts=true',
      });
    }
    this.recordEvent({
      eventType: 'save_prompt',
      projectId: tx.row.project_id,
      entityType: 'prompt',
      entityId: tx.row.id,
      latencyMs: performance.now() - started,
      metadata: {
        outcome: tx.outcome,
        truncated: content.truncation.truncated,
        private_tags_removed: content.redaction.private_tags_removed,
        secrets_redacted: content.redaction.secrets_redacted,
      },
    });
    return {
      outcome: tx.outcome,
      prompt: {
        id: tx.row.id,
        project_id: tx.row.project_id,
        session_id: tx.row.session_id,
        content: tx.row.content,
        content_hash: tx.row.content_hash,
        inbox_key: tx.row.inbox_key,
        created_at: tx.row.created_at,
        deleted_at: tx.row.deleted_at,
      },
      redaction: content.redaction,
      truncation: content.truncation,
    };
  }

  private sanitizeCandidateEvidence(value: unknown, settings: Settings): {
    evidence: Record<string, unknown>;
    redaction: RedactionReport;
  } {
    const reports: RedactionReport[] = [];
    const clean = (input: unknown, depth = 0): unknown => {
      if (typeof input === 'string') {
        const redacted = redactText(input);
        reports.push(redacted.report);
        return truncateUtf8(redacted.value, Math.max(512, settings.skill_candidate_max_bytes)).value;
      }
      if (typeof input === 'number' || typeof input === 'boolean' || input === null) return input;
      if (depth >= 5) return '[truncated]';
      if (Array.isArray(input)) return input.slice(0, 50).map((item) => clean(item, depth + 1));
      if (typeof input === 'object') {
        const out: Record<string, unknown> = {};
        for (const [key, item] of Object.entries(input as Record<string, unknown>).slice(0, 50)) {
          out[key] = clean(item, depth + 1);
        }
        return out;
      }
      return null;
    };
    const sanitized = clean(value);
    const asObject: Record<string, unknown> =
      typeof sanitized === 'string'
        ? { text: sanitized }
        : Array.isArray(sanitized)
          ? { items: sanitized }
          : sanitized !== null && typeof sanitized === 'object'
            ? (sanitized as Record<string, unknown>)
            : { value: sanitized ?? null };
    const json = JSON.stringify(asObject);
    const bytes = Buffer.byteLength(json, 'utf8');
    const redaction = concatRedactionReports(reports);
    if (bytes <= settings.skill_candidate_max_bytes) {
      return { evidence: asObject, redaction };
    }
    return {
      evidence: {
        truncated: true,
        original_bytes: bytes,
        limit_bytes: settings.skill_candidate_max_bytes,
        preview: truncateUtf8(json, settings.skill_candidate_max_bytes).value,
      },
      redaction,
    };
  }

  private candidateToView(row: SkillCandidateRow): SkillCandidateView {
    return {
      id: row.id,
      project_id: row.project_id,
      project: row.project_id ? this.projectName(row.project_id) : null,
      dedupe_key: row.dedupe_key,
      status: row.status,
      evidence: parseJsonObject(row.evidence_json),
      offered_at: row.offered_at,
      decided_at: row.decided_at,
    };
  }

  skillReportOutcome(id: string, input: Omit<SkillOutcomeInput, 'id'>): SkillOutcomeResult {
    const parsed = parseWithSchema(
      SkillOutcomeInputSchema,
      { id, ...input },
      'skill outcome input',
    );
    return this.withIdempotency('skill_outcome', parsed.clientRequestId, () => {
      const settings = this.settings;
      const now = this.nowIso();
      const row = this.findSkillForRead(parsed.id);
      if (row.status === 'archived') {
        throw new MemoriumError(
          'invalid_argument',
          'Archived skills do not accept outcomes.',
          'Create a new skill or use an approved skill.',
          { status: row.status },
        );
      }
      if (parsed.sessionId) {
        const session = this.repo.getSession(this.workspace.id, parsed.sessionId);
        if (!session) {
          throw new MemoriumError('not_found', 'Session not found.', 'Check session_id.');
        }
      }
      const evidenceRedaction: RedactionReport[] = [];
      let evidence: string | null = null;
      if (parsed.evidence !== undefined) {
        const redacted = redactText(parsed.evidence);
        evidenceRedaction.push(redacted.report);
        const truncated = truncateUtf8(redacted.value, settings.outcome_evidence_max_bytes);
        evidence = truncated.value.trim().length > 0 ? truncated.value : null;
      }
      const contribution = outcomeContribution(parsed.outcome, parsed.source, settings);
      let outcomeActorId = this.actor.id;
      if (parsed.actorKey) {
        const key = parsed.actorKey.trim();
        const existingActor = this.repo
          .listActors(this.workspace.id)
          .find((actor) => actor.actor_key === key);
        if (existingActor) {
          outcomeActorId = existingActor.id;
        } else {
          const newActor: ActorRow = {
            id: newId('actor'),
            workspace_id: this.workspace.id,
            kind: 'user',
            display_name: key,
            actor_key: key,
            created_at: now,
          };
          this.repo.insertActor(newActor);
          outcomeActorId = newActor.id;
        }
      }
      const skillVersion = parsed.skillVersion ?? row.version;
      if (skillVersion < 1 || skillVersion > row.version) {
        throw new MemoriumError(
          'invalid_argument',
          'skill_version is outside the skill history.',
          `Use a version between 1 and ${row.version}.`,
          { provided: skillVersion, current: row.version },
        );
      }
      const outcomeRow: SkillOutcomeRow = {
        id: newId('skill_outcome'),
        workspace_id: this.workspace.id,
        skill_id: row.id,
        skill_version: skillVersion,
        session_id: parsed.sessionId ?? null,
        actor_id: outcomeActorId,
        host: parsed.host ?? null,
        outcome: parsed.outcome,
        source: parsed.source,
        evidence,
        weight: contribution.weight,
        created_at: now,
      };
      let updatedRow: SkillRow = row;
      let refreshTriggered = false;
      let staleOpened = false;
      const freshness = parseFreshnessJson(row.freshness_json);
      if (parsed.outcome === 'stale') {
        staleOpened = true;
        freshness.stale_at = now;
        updatedRow = {
          ...row,
          freshness_json: JSON.stringify({ ...freshness, stale_at: now }),
          updated_at: now,
        };
      } else if (
        contribution.sign === 'positive' &&
        (parsed.outcome === 'helped' || parsed.outcome === 'passed') &&
        evidence !== null
      ) {
        refreshTriggered = true;
        freshness.steps = now;
        freshness.checks = now;
        delete freshness.stale_at;
        updatedRow = {
          ...row,
          freshness_json: freshnessJsonForBlocks(now, freshness),
          updated_at: now,
        };
      }
      this.repo.transaction(() => {
        this.repo.insertSkillOutcome(outcomeRow);
        if (updatedRow !== row) this.repo.updateSkill(updatedRow);
      });
      this.recordEvent({
        eventType: 'skill_outcome',
        projectId: updatedRow.project_id,
        sessionId: parsed.sessionId ?? null,
        entityType: 'skill',
        entityId: updatedRow.id,
        trigger: parsed.outcome,
        metadata: {
          outcome: parsed.outcome,
          source: parsed.source,
          sign: contribution.sign,
          weight: contribution.weight,
          skill_version: skillVersion,
          actor_id: outcomeActorId,
          host: parsed.host ?? null,
          refresh_triggered: refreshTriggered,
          stale_opened: staleOpened,
          evidence_hash: evidence ? sha256Hex(normalizeForHash(evidence)) : null,
          evidence_redacted: concatRedactionReports(evidenceRedaction).secrets_redacted,
        },
      });
      return {
        outcome: this.skillOutcomeToView(outcomeRow),
        skill: this.skillToView(updatedRow, now, settings),
        refresh_triggered: refreshTriggered,
        stale_opened: staleOpened,
      };
    });
  }

  skillCandidates(input: SkillCandidatesInput = {}): SkillCandidatesResult {
    const parsed = parseWithSchema(SkillCandidatesInputSchema, input, 'skill candidates input');
    const settings = this.settings;
    const now = this.nowIso();
    let projectId: string | null = null;
    if (!parsed.project && !parsed.cwd) {
      try {
        const resolved = this.resolveProjectInternal({
          project: parsed.project,
          cwd: parsed.cwd,
          envProject: this.env.MEMORIUM_PROJECT,
        });
        projectId = resolved.project?.id ?? null;
      } catch {
        projectId = null;
      }
    } else {
      const resolved = this.resolveProjectInternal({
        project: parsed.project,
        cwd: parsed.cwd,
        envProject: this.env.MEMORIUM_PROJECT,
      });
      projectId = resolved.project?.id ?? this.ensureProject(resolved, true, now).id;
    }

    let candidate: SkillCandidateView | null = null;
    let alreadyOffered = false;
    if (parsed.dedupeKey) {
      const existing = this.repo.getSkillCandidateByDedupeKey(this.workspace.id, parsed.dedupeKey);
      if (existing) {
        alreadyOffered = true;
        if (parsed.decision) {
          const updated: SkillCandidateRow = {
            ...existing,
            status: parsed.decision,
            decided_at: now,
          };
          this.repo.updateSkillCandidate(updated);
          candidate = this.candidateToView(updated);
          this.recordEvent({
            eventType: 'skill_candidate',
            projectId: updated.project_id,
            entityType: 'skill_candidate',
            entityId: updated.id,
            trigger: parsed.decision,
            metadata: { dedupe_key: updated.dedupe_key, status: updated.status },
          });
        } else {
          candidate = this.candidateToView(existing);
        }
      } else {
        if (parsed.decision) {
          throw new MemoriumError(
            'not_found',
            'Skill candidate not found for decision.',
            'Offer the candidate first with dedupe_key and evidence.',
            { dedupe_key: parsed.dedupeKey },
          );
        }
        if (parsed.evidence === undefined) {
          throw new MemoriumError(
            'invalid_argument',
            'evidence is required to offer a skill candidate.',
            'Pass evidence describing the reusable flow (string, list or object).',
          );
        }
        const sanitized = this.sanitizeCandidateEvidence(parsed.evidence, settings);
        const row: SkillCandidateRow = {
          id: newId('skill_candidate'),
          workspace_id: this.workspace.id,
          project_id: projectId,
          dedupe_key: parsed.dedupeKey,
          status: 'offered',
          evidence_json: JSON.stringify(sanitized.evidence),
          offered_at: now,
          decided_at: null,
        };
        this.repo.insertSkillCandidate(row);
        candidate = this.candidateToView(row);
        this.recordEvent({
          eventType: 'skill_candidate',
          projectId: row.project_id,
          entityType: 'skill_candidate',
          entityId: row.id,
          trigger: 'offered',
          metadata: {
            dedupe_key: row.dedupe_key,
            status: row.status,
            evidence_redacted: sanitized.redaction.secrets_redacted,
          },
        });
      }
    }

    const rows = this.repo.listSkillCandidates(this.workspace.id, {
      ...(parsed.project || parsed.cwd ? { projectId } : {}),
      ...(parsed.status !== undefined ? { status: parsed.status } : {}),
      limit: parsed.limit,
    });
    const candidates = rows.map((row) => this.candidateToView(row));
    return {
      candidate,
      already_offered: alreadyOffered,
      candidates,
      count: candidates.length,
    };
  }

  skillPromote(id: string, input: Omit<SkillPromoteInput, 'id'> = {}): SkillPromoteResult {
    const parsed = parseWithSchema(
      SkillPromoteInputSchema,
      { id, ...input },
      'skill promote input',
    );
    return this.withIdempotency('skill_promote', parsed.clientRequestId, () => {
      const settings = this.settings;
      const now = this.nowIso();
      const row = this.findSkillForRead(parsed.id, this.isApproverPrincipal);
      if (row.status === 'deprecated' || row.status === 'archived') {
        throw new MemoriumError(
          'invalid_argument',
          'Deprecated or archived skills cannot be promoted.',
          'Create a new skill draft instead.',
          { status: row.status },
        );
      }
      if (this.serverRoleRestricted && parsed.approve && !this.isApproverPrincipal) {
        throw new MemoriumError(
          'forbidden',
          'Only owner or approver roles can approve skill promotion.',
          'Request approval through approval_decide with an approver token.',
          { role: this.role ?? null },
        );
      }
      if (!this.isApproverPrincipal && row.status === 'approved' && row.author_id !== this.actor.id) {
        throw new MemoriumError(
          'forbidden',
          'Only the author or an approver can promote an approved skill in local mode.',
          'Use the author actor or an admin actor with approval permissions.',
        );
      }
      const targetScope: Scope = parsed.targetScope ?? row.scope;
      this.assertScopeAllowed(targetScope, settings);
      if (targetScope === 'project' && row.project_id === null) {
        throw new MemoriumError(
          'project_required',
          'Project-scoped skills require a project.',
          'Create the skill with project/cwd or choose another scope.',
        );
      }
      const arrays = parseSkillArrays(row);
      const freshness = computeSkillFreshness(
        parseFreshnessJson(row.freshness_json),
        row.created_at,
        now,
        settings,
      );
      const privacy = scanSkillPrivacy(row, arrays);
      const test = runSkillTest({
        row,
        arrays,
        freshness,
        privacy,
        settings,
      });
      const outcomes = this.repo.listSkillOutcomes(this.workspace.id, row.id);
      const summary = aggregateSkillOutcomes(outcomes, settings, now);
      const evidenceRequired = targetScope === 'team' || targetScope === 'global';
      const evidenceOk =
        !evidenceRequired ||
        (summary.positive_actors >= settings.skill_promote_min_positive_actors &&
          summary.posterior >= settings.skill_promote_min_weighted_success);
      const openConflicts = this.repo.countOpenConflicts(this.workspace.id, row.project_id);
      const autoApproved = targetScope === 'private' && settings.skill_auto_approve_private;
      const approvalRequired = !autoApproved;
      const approvalOk = autoApproved || parsed.approve;
      const gates: SkillPromotionGates = {
        skill_test: { ok: test.passed, checks: test.checks },
        privacy: { ok: privacy.clean, issues: privacy.issues },
        conflicts: { ok: openConflicts === 0, open: openConflicts },
        evidence: {
          required: evidenceRequired,
          ok: evidenceOk,
          distinct_positive_actors: summary.positive_actors,
          min_positive_actors: settings.skill_promote_min_positive_actors,
          weighted_success: summary.weighted_success,
          min_weighted_success: settings.skill_promote_min_weighted_success,
        },
        approval: { required: approvalRequired, ok: approvalOk, auto_approved: autoApproved },
      };
      if (row.status === 'approved' && targetScope === row.scope) {
        return { skill: this.skillToView(row, now, settings), eligibility: gates, outcome: 'unchanged' };
      }
      if (!approvalOk) {
        ensurePendingApproval(this.repo, {
          workspaceId: this.workspace.id,
          entityType: 'skill',
          entityId: row.id,
          requestedBy: this.actor.id,
          action: `approve_skill:${targetScope}`,
          payload: { target_scope: targetScope, project_id: row.project_id },
          now,
        });
        throw new MemoriumError(
          'approval_required',
          'Skill promotion requires explicit human approval (approve=true).',
          'Call skill_promote with approve=true or approve the pending request with approval_decide; team/global additionally need >=3 distinct positive actors and weighted success >= 0.70.',
          { gates },
        );
      }
      if (!privacy.clean) {
        throw new MemoriumError(
          'privacy_blocked',
          'Skill privacy scan is not clean.',
          'Remove private markers or secrets and recreate/update the skill.',
          { gates },
        );
      }
      if (!test.passed || !evidenceOk || openConflicts > 0) {
        throw new MemoriumError(
          'gate_failed',
          'Skill promotion gates are not satisfied.',
          'Fix skill_test, gather enough positive outcomes from distinct actors, or resolve open conflicts.',
          { gates },
        );
      }
      const nextScope = targetScope;
      const updated: SkillRow = {
        ...row,
        scope: nextScope,
        project_id: nextScope === 'team' || nextScope === 'global' ? null : row.project_id,
        status: 'approved',
        approved_by: this.actor.id,
        approved_at: now,
        promotion_state: `approved_${nextScope}`,
        updated_at: now,
      };
      this.repo.updateSkill(updated);
      recordLocalSkillSync(this.repo, this.workspace.id, updated.id, now);
      resolvePendingApprovals(this.repo, {
        workspaceId: this.workspace.id,
        entityType: 'skill',
        entityId: updated.id,
        decidedBy: this.actor.id,
        status: 'approved',
        reason: parsed.reason ?? null,
        now,
      });
      this.recordAudit('skill.promote', 'skill', updated.id, {
        from_scope: row.scope,
        target_scope: nextScope,
        approved_by: this.actor.id,
        auto_approved: autoApproved,
        reason: parsed.reason ? truncateUtf8(redactText(parsed.reason).value, 500).value : null,
        gates: {
          skill_test_ok: test.passed,
          privacy_ok: privacy.clean,
          conflicts_open: openConflicts,
          evidence_required: evidenceRequired,
          evidence_ok: evidenceOk,
          distinct_positive_actors: summary.positive_actors,
          weighted_success: summary.weighted_success,
        },
      });
      this.recordEvent({
        eventType: 'approval',
        projectId: updated.project_id,
        entityType: 'skill',
        entityId: updated.id,
        trigger: 'promote',
        metadata: {
          action: 'promote',
          from_scope: row.scope,
          target_scope: nextScope,
          approved_by: this.actor.id,
          auto_approved: autoApproved,
          reason: parsed.reason ?? null,
          gates: {
            skill_test_ok: test.passed,
            privacy_ok: privacy.clean,
            conflicts_open: openConflicts,
            evidence_required: evidenceRequired,
            evidence_ok: evidenceOk,
            distinct_positive_actors: summary.positive_actors,
            weighted_success: summary.weighted_success,
          },
        },
      });
      return {
        skill: this.skillToView(updated, now, settings),
        eligibility: gates,
        outcome: 'approved',
      };
    });
  }

  skillDeprecate(id: string, input: Omit<SkillDeprecateInput, 'id'> = {}): SkillDeprecateResult {
    const parsed = parseWithSchema(
      SkillDeprecateInputSchema,
      { id, ...input },
      'skill deprecate input',
    );
    return this.withIdempotency('skill_deprecate', parsed.clientRequestId, () => {
      const settings = this.settings;
      const now = this.nowIso();
      const row = this.findSkillForRead(parsed.id);
      if (this.serverRoleRestricted && !this.isApproverPrincipal) {
        throw new MemoriumError(
          'forbidden',
          'Only owner or approver roles can deprecate or archive skills.',
          'Request curation from an approver/owner token or the review UI.',
          { role: this.role ?? null },
        );
      }
      if (parsed.archive) {
        if (row.status === 'archived') {
          return { skill: this.skillToView(row, now, settings), outcome: 'unchanged', reason: parsed.reason ?? null };
        }
        if (row.status !== 'deprecated') {
          throw new MemoriumError(
            'invalid_argument',
            'Only deprecated skills can be archived.',
            'Call skill_deprecate first, then archive with archive=true.',
            { status: row.status },
          );
        }
        const updated: SkillRow = {
          ...row,
          status: 'archived',
          promotion_state: 'archived',
          updated_at: now,
        };
        this.repo.updateSkill(updated);
        this.recordAudit('skill.archive', 'skill', updated.id, {
          reason: parsed.reason ? truncateUtf8(redactText(parsed.reason).value, 500).value : null,
          approved_by: this.actor.id,
        });
        this.recordEvent({
          eventType: 'approval',
          projectId: updated.project_id,
          entityType: 'skill',
          entityId: updated.id,
          trigger: 'archive',
          metadata: { action: 'archive', reason: parsed.reason ?? null, approved_by: this.actor.id },
        });
        return { skill: this.skillToView(updated, now, settings), outcome: 'archived', reason: parsed.reason ?? null };
      }
      if (row.status === 'deprecated') {
        return { skill: this.skillToView(row, now, settings), outcome: 'unchanged', reason: parsed.reason ?? null };
      }
      if (row.status !== 'approved') {
        throw new MemoriumError(
          'invalid_argument',
          'Only approved skills can be deprecated.',
          'Approve the skill first or archive a deprecated skill with archive=true.',
          { status: row.status },
        );
      }
      const updated: SkillRow = {
        ...row,
        status: 'deprecated',
        promotion_state: 'deprecated',
        updated_at: now,
      };
      this.repo.updateSkill(updated);
      this.recordEvent({
        eventType: 'approval',
        projectId: updated.project_id,
        entityType: 'skill',
        entityId: updated.id,
        trigger: 'deprecate',
        metadata: { action: 'deprecate', reason: parsed.reason ?? null, approved_by: this.actor.id },
      });
      return { skill: this.skillToView(updated, now, settings), outcome: 'deprecated', reason: parsed.reason ?? null };
    });
  }

  assist(input: AssistInput): AssistResult {
    const parsed = parseWithSchema(AssistInputSchema, input, 'assist input');
    return this.assistInternal(parsed, null);
  }

  async assistAsync(input: AssistInput): Promise<AssistResult> {
    const parsed = parseWithSchema(AssistInputSchema, input, 'assist input');
    const config = this.embeddingConfig();
    if (!config.enabled) return this.assistInternal(parsed, null);
    const hasIntent = typeof parsed.intent === 'string' && parsed.intent.trim().length > 0;
    let precomputed: SearchResult | null = null;
    if (hasIntent && parsed.intent) {
      const assistScopes = this.visibleScopes(parsed.scopes, this.settings);
      precomputed = await this.searchAsync({
        query: parsed.intent,
        project: parsed.project,
        cwd: parsed.cwd,
        ...(assistScopes !== undefined ? { scopes: assistScopes } : {}),
        limit: 8,
      });
    }
    return this.assistInternal(parsed, precomputed);
  }

  private assistProjectContext(
    projectId: string,
    settings: Settings,
    _now: string,
  ): AssistProjectContextInput | null {
    const approved = this.repo
      .listProjectContexts(this.workspace.id, { projectId, status: 'approved' })
      .filter((row) => {
        if (row.scope === 'private' && this.sharedTransport && !settings.shared_transport_allow_private) return false;
        if (row.scope === 'global' && !settings.global_sharing_enabled) return false;
        return true;
      });
    const row =
      approved.find((candidate) => candidate.scope === 'project') ??
      approved.find((candidate) => candidate.scope === 'team') ??
      approved.find((candidate) => candidate.scope === 'private') ??
      approved[0];
    if (!row) return null;
    const clip = (items: string[]) => items.slice(0, 5).map((item) => truncateUtf8(item, 240).value);
    const context: AssistProjectContextInput = {
      id: row.id,
      name: row.name,
      version: row.version,
      goals: clip(parseStringArrayJson(row.goals_json)),
      conventions: clip(parseStringArrayJson(row.conventions_json)),
      constraints: clip(parseStringArrayJson(row.constraints_json)),
      references: clip(parseStringArrayJson(row.references_json)),
    };
    const serialized = JSON.stringify(context);
    if (Buffer.byteLength(serialized, 'utf8') <= settings.project_context_max_bytes) return context;
    return {
      ...context,
      goals: context.goals.slice(0, 2).map((item) => truncateUtf8(item, 120).value),
      conventions: context.conventions.slice(0, 2).map((item) => truncateUtf8(item, 120).value),
      constraints: context.constraints.slice(0, 2).map((item) => truncateUtf8(item, 120).value),
      references: context.references.slice(0, 2).map((item) => truncateUtf8(item, 120).value),
    };
  }

  private assistInternal(
    parsed: z.output<typeof AssistInputSchema>,
    precomputedIntent: SearchResult | null,
  ): AssistResult {
    const started = performance.now();
    const settings = this.settings;
    const budget = parsed.budgetBytes ?? settings.assist_default_budget_bytes;
    if (budget > settings.assist_max_budget_bytes) {
      throw new MemoriumError(
        'budget_exceeded',
        `Requested assist budget (${budget} bytes) exceeds the maximum (${settings.assist_max_budget_bytes} bytes).`,
        `Use a budget of at most ${settings.assist_max_budget_bytes} bytes.`,
        {
          requested_bytes: budget,
          max_bytes: settings.assist_max_budget_bytes,
        },
      );
    }
    const now = this.nowIso();
    const assistScopes = this.visibleScopes(parsed.scopes, settings);
    const resolved = this.resolveProjectInternal({
      project: parsed.project,
      cwd: parsed.cwd,
      envProject: this.env.MEMORIUM_PROJECT,
    });
    const projectId = resolved.project?.id ?? null;
    const projectContext =
      projectId !== null ? this.assistProjectContext(projectId, settings, now) : null;
    let handoffCards: AssistCard[] = [];
    let observationCards: AssistCard[] = [];
    if (projectId !== null) {
      const baseFilter: ObservationFilter = {
        workspaceId: this.workspace.id,
        projectId,
        scopes: assistScopes,
        statuses: ['approved'],
      };
      const handoffRows = this.repo.queryObservations(
        { ...baseFilter, type: 'handoff' },
        { limit: 5, orderBy: 'pinned_updated_desc' },
      );
      const summaryRows = this.repo.queryObservations(
        { ...baseFilter, type: 'session_summary' },
        { limit: 5, orderBy: 'pinned_updated_desc' },
      );
      handoffCards = [...handoffRows, ...summaryRows]
        .sort(
          (a, b) =>
            Date.parse(b.updated_at) - Date.parse(a.updated_at) || b.id.localeCompare(a.id),
        )
        .slice(0, 5)
        .map((row) => toAssistCard(this.toSummary(row, now, 240)));
    }
    const hasIntent = typeof parsed.intent === 'string' && parsed.intent.trim().length > 0;
    if (hasIntent && parsed.intent) {
      const searched =
        precomputedIntent ??
        this.search({
          query: parsed.intent,
          project: parsed.project,
          cwd: parsed.cwd,
          ...(assistScopes !== undefined ? { scopes: assistScopes } : {}),
          limit: 8,
        });
      observationCards = searched.results
        .filter((item) => item.type !== 'handoff' && item.type !== 'session_summary')
        .slice(0, 5)
        .map((item) => toAssistCard(item));
    } else if (projectId !== null) {
      const rows = this.repo.queryObservations(
        {
          workspaceId: this.workspace.id,
          projectId,
          scopes: assistScopes,
          statuses: ['approved'],
        },
        { limit: parsed.compact ? 12 : 20, orderBy: 'pinned_updated_desc' },
      );
      observationCards = rows
        .filter((row) => row.type !== 'handoff' && row.type !== 'session_summary')
        .slice(0, parsed.compact ? 6 : 8)
        .map((row) =>
          toAssistCard(this.toSummary(row, now, parsed.compact ? 80 : 200)),
        );
    }
    const queryHash = hasIntent && parsed.intent ? sha256Hex(normalizeForHash(parsed.intent)) : null;
    const requestedScope = assistScopes && assistScopes.length === 1 ? assistScopes[0] : undefined;
    const rankedSkills = this.rankSkillRows({
      rows: this.repo.listSkills(this.workspace.id).filter((row) => {
        if (!this.sharedTransport) return true;
        if (row.scope === 'private' && !settings.shared_transport_allow_private) return false;
        if (row.scope === 'global' && !settings.global_sharing_enabled) return false;
        return true;
      }),
      query: hasIntent ? parsed.intent : undefined,
      mode: 'default',
      projectId,
      allProjects: false,
      requestedScope,
      statuses: ['approved'],
      includeDrafts: false,
      limit: 5,
      forceNoMatch: parsed.forceNoMatch,
      now,
      settings,
    });
    const skillItems =
      assistScopes && assistScopes.length > 1
        ? rankedSkills.items.filter((item) => assistScopes.includes(item.scope)).slice(0, 5)
        : rankedSkills.items.slice(0, 5);
    const skillInputs = skillItems.map((item) => ({
      id: item.id,
      slug: item.slug,
      name: item.name,
      summary: item.summary,
      version: item.version,
      scope: item.scope,
      trigger: item.trigger,
      steps: item.steps,
      checks: item.checks,
      why: item.why,
      anti_patterns: item.anti_patterns,
      references: item.references,
      tags: item.tags,
      strength: item.strength,
      score: item.score,
      reason: item.reason,
      freshness: {
        state: item.freshness.state,
        min_block: item.freshness.min_block,
        min_fresh: item.freshness.min_fresh,
        oldest_block: item.freshness.oldest_block,
        needs_refresh: item.freshness.needs_refresh,
        stale_reported: item.freshness.stale_reported,
      },
      must_confirm: item.must_confirm,
      updated_at: item.updated_at,
    }));
    const built = buildAssist({
      projectLabel: resolved.name,
      kind: parsed.kind,
      intent: parsed.intent,
      files: parsed.files,
      now,
      handoffs: handoffCards,
      observations: observationCards,
      skills: skillInputs,
      projectContext,
      compact: parsed.compact,
      budgetBytes: budget,
    });
    const itemById = new Map(skillItems.map((item) => [item.id, item]));
    const includedSkills: AssistSkill[] = [];
    for (const included of built.included_skills) {
      const base = itemById.get(included.id);
      if (!base) continue;
      includedSkills.push({
        ...base,
        score: base.score,
        reason: base.reason,
        must_confirm: included.must_confirm,
        card_only: included.card_only,
        text: included.text,
      });
    }
    const noMatchReason = built.no_match
      ? parsed.forceNoMatch
        ? 'forced'
        : hasIntent
          ? rankedSkills.reason ?? 'no_candidates'
          : 'no_candidates'
      : null;
    const suggestedQueries = built.no_match
      ? this.suggestQueries(hasIntent && parsed.intent ? parsed.intent.split(/\s+/) : [])
      : [];
    this.recordEvent({
      eventType: 'assist',
      projectId,
      queryHash,
      trigger: parsed.kind,
      latencyMs: performance.now() - started,
      tokensEstimate: Math.ceil(built.bytes / 4),
      metadata: {
        kind: parsed.kind,
        no_match: built.no_match,
        no_match_reason: noMatchReason,
        suggested_queries: suggestedQueries,
        skill_count: includedSkills.length,
        skills: includedSkills.slice(0, 5).map((skill) => ({
          id: skill.id,
          score: skill.score,
          rrf: skill.rrf,
          scope_factor: skill.scope_factor,
          strength: skill.strength,
          freshness_factor: skill.freshness_factor,
          min_fresh: skill.freshness.min_fresh,
          oldest_block: skill.freshness.oldest_block,
          needs_refresh: skill.needs_refresh,
          must_confirm: skill.must_confirm,
          card_only: skill.card_only,
          reason: skill.reason,
        })),
        handoff_count: built.included_handoffs.length,
        observation_count: built.included_observations.length,
        bytes: built.bytes,
        budget_bytes: budget,
        truncated: built.truncated,
        compact: parsed.compact,
        files_count: parsed.files.length,
        project_context_included: built.included_project_context !== null,
        project_context_id: built.included_project_context?.id ?? null,
        embedding_mode: precomputedIntent?.hybrid_used ? 'hybrid' : 'lexical',
      },
    });
    includedSkills.forEach((skill, index) => {
      this.recordEvent({
        eventType: 'skill_load',
        projectId: skill.project_id,
        entityType: 'skill',
        entityId: skill.id,
        queryHash,
        trigger: 'assist',
        metadata: {
          assist_kind: parsed.kind,
          position: index + 1,
          rank: skill.rank,
          rrf: skill.rrf,
          score: skill.score,
          scope_factor: skill.scope_factor,
          strength: skill.strength,
          freshness_factor: skill.freshness_factor,
          min_fresh: skill.freshness.min_fresh,
          oldest_block: skill.freshness.oldest_block,
          needs_refresh: skill.needs_refresh,
          must_confirm: skill.must_confirm,
          card_only: skill.card_only,
          reason: skill.reason,
          outcome_summary: {
            h: skill.outcome_summary.h,
            m: skill.outcome_summary.m,
            posterior: skill.outcome_summary.posterior,
            positive_actors: skill.outcome_summary.positive_actors,
            positive_sessions: skill.outcome_summary.positive_sessions,
            positive_actor_days: skill.outcome_summary.positive_actor_days,
            diversity: skill.outcome_summary.diversity,
            consensus: skill.outcome_summary.consensus,
            recency: skill.outcome_summary.recency,
            strength: skill.outcome_summary.strength,
          },
        },
      });
    });
    return {
      kind: parsed.kind,
      project: resolved.name,
      project_id: projectId,
      project_source: resolved.source,
      handoffs: built.included_handoffs,
      observations: built.included_observations,
      text: built.text,
      bytes: built.bytes,
      budget_bytes: built.budget_bytes,
      truncated: built.truncated,
      original_bytes: built.original_bytes,
      limit_bytes: built.limit_bytes,
      compact: parsed.compact,
      no_match: built.no_match,
      no_match_reason: noMatchReason,
      suggested_queries: suggestedQueries,
      next_actions: built.next_actions,
      skills: includedSkills,
      project_context: built.included_project_context,
      embedding_mode: precomputedIntent?.embedding_mode ?? 'lexical',
    };
  }

  currentProject(input: CurrentProjectInput = {}): CurrentProjectResult {
    const parsed = parseWithSchema(CurrentProjectInputSchema, input, 'project input');
    const resolved = this.resolveProjectInternal({
      project: parsed.project,
      cwd: parsed.cwd,
      envProject: this.env.MEMORIUM_PROJECT,
    });
    return {
      project: resolved.name,
      project_id: resolved.project?.id ?? null,
      source: resolved.source,
      existed: resolved.existed,
    };
  }

  lookupSession(
    input: {
      sessionId?: string | undefined;
      project?: string | undefined;
      cwd?: string | undefined;
      host?: string | undefined;
      activeOnly?: boolean | undefined;
    } = {},
  ): SessionView | null {
    const now = this.nowIso();
    if (input.sessionId !== undefined) {
      if (!isFullId(input.sessionId, 'session')) return null;
      const session = this.repo.getSession(this.workspace.id, input.sessionId);
      if (!session) return null;
      if (input.activeOnly === true && session.status !== 'active') return null;
      return this.toSessionView(session, now);
    }
    let projectId: string | null | undefined;
    if (input.project !== undefined || input.cwd !== undefined) {
      try {
        const resolved = this.resolveProjectInternal({
          project: input.project,
          cwd: input.cwd,
          envProject: this.env.MEMORIUM_PROJECT,
        });
        projectId = resolved.project?.id ?? null;
      } catch (error) {
        if (error instanceof MemoriumError && error.code === 'project_required') return null;
        throw error;
      }
      if (projectId === null) {
        const candidates = this.repo
          .listSessionRecords(this.workspace.id, null)
          .filter(
            (session) =>
              (input.activeOnly !== true || session.status === 'active') &&
              (input.host === undefined || session.host === input.host),
          );
        const found = candidates[0];
        return found ? this.toSessionView(found, now) : null;
      }
    }
    const candidates = this.repo
      .listSessionRecords(this.workspace.id, projectId)
      .filter(
        (session) =>
          (input.activeOnly !== true || session.status === 'active') &&
          (input.host === undefined || session.host === input.host),
      );
    const found = candidates[0];
    return found ? this.toSessionView(found, now) : null;
  }

  private toSessionView(session: SessionRecord, nowIso: string): SessionView {
    const lease = session.runtime_lease_expires_at;
    return {
      id: session.id,
      project_id: session.project_id,
      project: session.project_id ? this.projectName(session.project_id) : null,
      host: session.host,
      agent: session.agent,
      started_at: session.started_at,
      ended_at: session.ended_at,
      summary_observation_id: session.summary_observation_id,
      status: session.status,
      runtime_lease_expires_at: session.runtime_lease_expires_at,
      lease_expired: lease !== null && Date.parse(lease) <= Date.parse(nowIso),
      parent_session_id: session.parent_session_id,
      root_session_id: session.root_session_id,
      resumed: session.parent_session_id !== null,
    };
  }

  private requireSession(rawId: string): SessionRecord {
    if (!isFullId(rawId, 'session')) {
      throw new MemoriumError(
        'invalid_argument',
        'Invalid session id.',
        'Use a full ses_<ULID> identifier returned by memory_session_start.',
      );
    }
    const session = this.repo.getSession(this.workspace.id, rawId);
    if (!session) {
      throw new MemoriumError(
        'not_found',
        'Session not found.',
        'Start a session with memory_session_start or use an existing ses_<ULID>.',
        { entity: 'session' },
      );
    }
    return session;
  }

  private cleanSessionLabel(raw: string | undefined): string | null {
    if (raw === undefined) return null;
    const value = truncateUtf8(redactText(raw).value, 100).value.trim();
    return value.length > 0 ? value : null;
  }

  sessionStart(input: SessionStartInput): SessionStartResult {
    const parsed = parseWithSchema(SessionStartInputSchema, input, 'session start input');
    return this.withIdempotency('session_start', parsed.clientRequestId, () =>
      this.sessionStartMutation(input),
    );
  }

  private sessionStartMutation(input: SessionStartInput): SessionStartResult {
    const parsed = parseWithSchema(SessionStartInputSchema, input, 'session start input');
    const now = this.nowIso();
    const explicitProject = parsed.project !== undefined || Boolean(this.env.MEMORIUM_PROJECT);
    const resolved = this.resolveProjectInternal({
      project: parsed.project,
      cwd: parsed.cwd ?? parsed.directory,
      envProject: this.env.MEMORIUM_PROJECT,
    });
    if (parsed.parentSessionId !== undefined && !parsed.resume) {
      throw new MemoriumError(
        'invalid_argument',
        'parentSessionId requires resume=true.',
        'Set resume=true to continue an existing session with a new ID.',
      );
    }
    if (parsed.resume && parsed.parentSessionId !== undefined && !isFullId(parsed.parentSessionId, 'session')) {
      throw new MemoriumError(
        'invalid_argument',
        'Invalid parent session id.',
        'Use a full ses_<ULID> identifier.',
      );
    }
    const result = this.repo.transaction(() => {
      const project = this.ensureProject(
        resolved,
        !explicitProject && resolved.config === null,
        now,
      );
      let parent: SessionRecord | null = null;
      if (parsed.resume) {
        if (parsed.parentSessionId !== undefined) {
          parent = this.repo.getSession(this.workspace.id, parsed.parentSessionId);
          if (!parent) {
            throw new MemoriumError(
              'not_found',
              'Parent session not found.',
              'Pass an existing ses_<ULID> or omit parentSessionId to resume the latest project session.',
              { entity: 'session' },
            );
          }
          if (parent.project_id !== project.id) {
            throw new MemoriumError(
              'invalid_argument',
              'Parent session belongs to another project.',
              'Resume a session from the same project.',
            );
          }
        } else {
          parent = this.repo.findLatestSession(this.workspace.id, project.id);
        }
      }
      const rootSessionId = parent ? (parent.root_session_id ?? parent.id) : null;
      const row: SessionRecord = {
        id: newId('session'),
        workspace_id: this.workspace.id,
        project_id: project.id,
        host: this.cleanSessionLabel(parsed.host),
        agent: this.cleanSessionLabel(parsed.agent),
        directory: path.resolve(parsed.directory ?? resolved.cwd),
        started_at: now,
        ended_at: null,
        summary_observation_id: null,
        status: 'active',
        runtime_lease_expires_at: new Date(
          Date.parse(now) + parsed.leaseMinutes * 60_000,
        ).toISOString(),
        parent_session_id: parent?.id ?? null,
        root_session_id: rootSessionId,
      };
      this.repo.insertSession(row);
      this.recordEvent({
        eventType: 'session_start',
        projectId: project.id,
        sessionId: row.id,
        entityType: 'session',
        entityId: row.id,
        metadata: {
          resumed: parent !== null,
          resumed_from: parent?.id ?? null,
          root_session_id: rootSessionId,
          lease_minutes: parsed.leaseMinutes,
        },
      });
      return { row, resumedFrom: parent?.id ?? null };
    });
    return {
      session: this.toSessionView(result.row, now),
      resumed_from_session_id: result.resumedFrom,
      root_session_id: result.row.root_session_id,
    };
  }

  sessionEnd(input: SessionEndInput): SessionEndResult {
    const parsed = parseWithSchema(SessionEndInputSchema, input, 'session end input');
    return this.withIdempotency('session_end', parsed.clientRequestId, () =>
      this.sessionEndMutation(input),
    );
  }

  private sessionEndMutation(input: SessionEndInput): SessionEndResult {
    const parsed = parseWithSchema(SessionEndInputSchema, input, 'session end input');
    const now = this.nowIso();
    return this.repo.transaction(() => {
      const session = this.requireSession(parsed.sessionId);
      if (session.status === 'ended') {
        throw new MemoriumError(
          'session_already_ended',
          'Session is already ended.',
          'Start a new session with resume=true instead of reopening an ended session.',
          { session_id: session.id },
        );
      }
      const updated: SessionRecord = {
        ...session,
        status: 'ended',
        ended_at: now,
        runtime_lease_expires_at: null,
      };
      this.repo.updateSession(updated);
      this.recordEvent({
        eventType: 'session_end',
        projectId: updated.project_id,
        sessionId: updated.id,
        entityType: 'session',
        entityId: updated.id,
        metadata: { finalized: false },
      });
      return { session: this.toSessionView(updated, now) };
    });
  }

  private writeSessionSummary(
    session: SessionRecord,
    fields: SessionSummaryFieldsLike,
    fallback: string | null,
    now: string,
  ): { observation: ObservationRow; outcome: 'created' | 'updated' | 'unchanged'; session: SessionRecord } {
    if (session.project_id === null) {
      throw new MemoriumError(
        'project_required',
        'The session has no project and cannot store a summary observation.',
        'Start a session from a project directory or pass project explicitly.',
      );
    }
    const projectId = session.project_id;
    const settings = this.settings;
    const rawContent =
      renderSessionSummary(fields) ?? fallback ?? DEFAULT_SESSION_SUMMARY_TEXT;
    const capture = applyCaptureLimits({
      title: fields.title ?? `Session summary ${session.id}`,
      content: rawContent,
      limits: {
        maxTitleBytes: settings.max_title_bytes,
        maxContentBytes: settings.max_observation_bytes,
      },
    });
    const title = capture.title;
    const content = capture.content;
    const topicKey = `session/${session.id.slice(4).toLowerCase()}`;
    let existing: ObservationRow | null = session.summary_observation_id
      ? this.repo.getObservation(this.workspace.id, session.summary_observation_id)
      : null;
    if (existing && existing.deleted_at !== null) existing = null;
    if (!existing) {
      existing = this.repo.findLivingByTopicKey(
        this.workspace.id,
        projectId,
        'project',
        topicKey,
      );
    }
    if (existing) {
      if (existing.title === title && existing.content === content) {
        const sessionNext: SessionRecord = {
          ...session,
          summary_observation_id: existing.id,
        };
        if (session.summary_observation_id !== existing.id) {
          this.repo.updateSession(sessionNext);
        }
        return { observation: existing, outcome: 'unchanged', session: sessionNext };
      }
      this.repo.insertObservationVersion({
        observation_id: existing.id,
        revision: existing.revision_count,
        title: existing.title,
        content: existing.content,
        changed_by: this.actor.id,
        change_reason: 'session_summary_update',
        created_at: now,
      });
      const next: ObservationRow = {
        ...existing,
        title,
        content,
        content_hash: contentHash(content),
        norm_hash: normHash(title, content),
        topic_key: existing.topic_key ?? topicKey,
        scope: 'project',
        status: this.initialStatus('project', settings),
        origin: 'agent',
        revision: existing.revision + 1,
        revision_count: existing.revision_count + 1,
        last_seen_at: now,
        last_confirmed_at: now,
        review_after: this.reviewAfterFor('session_summary', now, settings),
        updated_at: now,
        truncation_json: JSON.stringify(capture.truncation),
      };
      this.repo.updateObservation(next);
      const sessionNext: SessionRecord = { ...session, summary_observation_id: existing.id };
      if (session.summary_observation_id !== existing.id) {
        this.repo.updateSession(sessionNext);
      }
      const stored = this.repo.getObservation(this.workspace.id, next.id) ?? next;
      return { observation: stored, outcome: 'updated', session: sessionNext };
    }
    const row: ObservationRow = {
      id: newId('observation'),
      workspace_id: this.workspace.id,
      project_id: projectId,
      session_id: session.id,
      type: 'session_summary',
      title,
      content,
      content_hash: contentHash(content),
      norm_hash: normHash(title, content),
      topic_key: topicKey,
      scope: 'project',
      status: this.initialStatus('project', settings),
      author_id: this.actor.id,
      origin: 'agent',
      language: null,
      revision: 1,
      revision_count: 1,
      duplicate_count: 0,
      last_seen_at: now,
      pinned_local: 0,
      pinned_at: null,
      pinned_by: null,
      review_after: this.reviewAfterFor('session_summary', now, settings),
      last_confirmed_at: now,
      created_at: now,
      updated_at: now,
      deleted_at: null,
      tags: '',
      truncation_json: JSON.stringify(capture.truncation),
    };
    this.repo.insertObservation(row);
    const sessionNext: SessionRecord = { ...session, summary_observation_id: row.id };
    this.repo.updateSession(sessionNext);
    const stored = this.repo.getObservation(this.workspace.id, row.id) ?? row;
    return { observation: stored, outcome: 'created', session: sessionNext };
  }

  sessionSummary(input: SessionSummaryInput): SessionSummaryResult {
    const parsed = parseWithSchema(SessionSummaryInputSchema, input, 'session summary input');
    return this.withIdempotency('session_summary', parsed.clientRequestId, () =>
      this.sessionSummaryMutation(input),
    );
  }

  private sessionSummaryMutation(input: SessionSummaryInput): SessionSummaryResult {
    const parsed = parseWithSchema(SessionSummaryInputSchema, input, 'session summary input');
    const now = this.nowIso();
    return this.repo.transaction(() => {
      const session = this.requireSession(parsed.sessionId);
      if (session.status === 'ended') {
        throw new MemoriumError(
          'session_already_ended',
          'Session is already ended.',
          'Summaries for ended sessions are not modified; start a new session with resume=true.',
          { session_id: session.id },
        );
      }
      const written = this.writeSessionSummary(session, parsed, null, now);
      this.recordEvent({
        eventType: 'session_summary',
        projectId: session.project_id,
        sessionId: session.id,
        entityType: 'observation',
        entityId: written.observation.id,
        metadata: {
          outcome: written.outcome,
          revision_count: written.observation.revision_count,
        },
      });
      return {
        session: this.toSessionView(written.session, now),
        observation: this.toView(written.observation, now),
        outcome: written.outcome,
      };
    });
  }

  private reportGoalInternal(input: {
    outcome: GoalOutcome;
    session?: SessionRecord | null | undefined;
    skillIds?: readonly string[] | undefined;
    host?: string | null | undefined;
    trigger: string;
    now: string;
    settings: Settings;
  }): GoalReportResult {
    const sessionId = input.session?.id ?? null;
    if (input.outcome === 'met') {
      return {
        outcome: 'met',
        reported: false,
        session_id: sessionId,
        skill_ids: [],
        affected_skills: [],
        ledger_event_id: null,
        signal_key: null,
      };
    }
    const explicitSkills = input.skillIds !== undefined;
    let rawSkillIds: string[] = input.skillIds ? [...input.skillIds] : [];
    if (!explicitSkills && rawSkillIds.length === 0 && input.session) {
      const fromOutcomes = this.repo
        .listAllSkillOutcomes(this.workspace.id)
        .filter((outcome) => outcome.session_id === input.session?.id)
        .map((outcome) => outcome.skill_id);
      const fromLedger: string[] = [];
      for (const event of this.repo.listLedgerEventsBySession(
        this.workspace.id,
        input.session.id,
        1_000,
      )) {
        if (event.event_type === 'skill_prime') {
          try {
            const metadata = JSON.parse(event.metadata_json) as unknown;
            if (metadata && typeof metadata === 'object' && !Array.isArray(metadata)) {
              const ids = (metadata as Record<string, unknown>).skill_ids;
              if (Array.isArray(ids)) {
                for (const id of ids) {
                  if (typeof id === 'string' && id.length > 0) fromLedger.push(id);
                }
              }
            }
          } catch {
            // Malformed metadata is ignored; it never carries content by design.
          }
        }
        if (
          event.entity_type === 'skill' &&
          typeof event.entity_id === 'string' &&
          event.entity_id.length > 0 &&
          (event.event_type === 'skill_load' || event.event_type === 'skill_outcome')
        ) {
          fromLedger.push(event.entity_id);
        }
      }
      rawSkillIds = [...fromOutcomes, ...fromLedger];
    }
    const rows: SkillRow[] = [];
    const seen = new Set<string>();
    for (const raw of rawSkillIds) {
      const row = explicitSkills
        ? this.findSkillForRead(raw)
        : this.repo.getSkill(this.workspace.id, raw);
      if (!row || row.deleted_at !== null || seen.has(row.id)) continue;
      seen.add(row.id);
      rows.push(row);
    }
    rows.sort((a, b) => a.id.localeCompare(b.id));
    const skillIds = rows.map((row) => row.id);
    const beforeById = new Map<string, number>();
    for (const row of rows) {
      beforeById.set(
        row.id,
        aggregateSkillOutcomes(
          this.repo.listSkillOutcomes(this.workspace.id, row.id),
          input.settings,
          input.now,
        ).strength,
      );
    }
    const contribution = outcomeContribution('not_helped', 'agent_reported', input.settings);
    const outcomeRows: SkillOutcomeRow[] = rows.map((row) => ({
      id: newId('skill_outcome'),
      workspace_id: this.workspace.id,
      skill_id: row.id,
      skill_version: row.version,
      session_id: sessionId,
      actor_id: this.actor.id,
      host: input.host ?? null,
      outcome: 'not_helped',
      source: 'agent_reported',
      evidence: null,
      weight: contribution.weight,
      created_at: input.now,
    }));
    for (const outcomeRow of outcomeRows) this.repo.insertSkillOutcome(outcomeRow);
    const affected: GoalReportSkill[] = rows.map((row) => ({
      id: row.id,
      name: row.name,
      strength_before: beforeById.get(row.id) ?? 0,
      strength_after: aggregateSkillOutcomes(
        this.repo.listSkillOutcomes(this.workspace.id, row.id),
        input.settings,
        input.now,
      ).strength,
      outcome_applied: 'not_helped',
    }));
    const signalKey = goalSignalKey({
      sessionId,
      skillIds,
      outcome: 'unmet',
      day: input.now.slice(0, 10),
    });
    const ledgerEventId = this.recordEvent({
      eventType: 'goal_unmet',
      projectId: input.session?.project_id ?? null,
      sessionId,
      trigger: input.trigger,
      metadata: {
        outcome: 'unmet',
        skill_ids: skillIds,
        session_id: sessionId,
        actor_id: this.actor.id,
        source: 'agent_reported',
        outcome_applied: 'not_helped',
        skill_outcome_ids: outcomeRows.map((outcome) => outcome.id),
        signal_key: signalKey,
        host: input.host ?? null,
      },
    });
    return {
      outcome: 'unmet',
      reported: true,
      session_id: sessionId,
      skill_ids: skillIds,
      affected_skills: affected,
      ledger_event_id: ledgerEventId,
      signal_key: signalKey,
    };
  }

  goalReport(input: GoalReportInput): GoalReportResult {
    const parsed = parseWithSchema(GoalReportInputSchema, input, 'goal report input');
    return this.withIdempotency('goal_report', parsed.clientRequestId, () => {
      const settings = this.settings;
      const now = this.nowIso();
      let session: SessionRecord | null = null;
      if (parsed.sessionId !== undefined) {
        session = this.repo.getSession(this.workspace.id, parsed.sessionId);
        if (!session) {
          throw new MemoriumError('not_found', 'Session not found.', 'Check session_id.');
        }
      }
      return this.repo.transaction(() =>
        this.reportGoalInternal({
          outcome: parsed.outcome,
          session,
          ...(parsed.skillIds !== undefined ? { skillIds: parsed.skillIds } : {}),
          ...(parsed.host !== undefined ? { host: parsed.host } : {}),
          trigger: 'goal_report',
          now,
          settings,
        }),
      );
    });
  }

  sessionFinalize(input: SessionFinalizeInput): SessionFinalizeResult {
    const parsed = parseWithSchema(SessionFinalizeInputSchema, input, 'session finalize input');
    const now = this.nowIso();
    return this.repo.transaction(() => {
      const session = this.requireSession(parsed.sessionId);
      const journal = this.repo.getSessionFinalization(this.workspace.id, session.id);
      if (journal) {
        const existing = this.repo.getObservation(
          this.workspace.id,
          journal.summary_observation_id,
        );
        return {
          outcome: 'already_finalized' as const,
          already_finalized: true,
          session: this.toSessionView(session, now),
          summary_observation_id: journal.summary_observation_id,
          summary_mutation_id: journal.summary_mutation_id,
          finalized_at: journal.finalized_at,
          summary:
            existing && existing.deleted_at === null ? this.toView(existing, now) : null,
          goal_report: null,
        };
      }
      if (session.status === 'ended') {
        throw new MemoriumError(
          'session_already_ended',
          'Session is already ended without a finalization journal.',
          'Closed sessions without a journal are not filled; start a new session with resume=true.',
          { session_id: session.id },
        );
      }
      const written = this.writeSessionSummary(
        session,
        parsed,
        DEFAULT_SESSION_SUMMARY_TEXT,
        now,
      );
      const ended: SessionRecord = {
        ...written.session,
        status: 'ended',
        ended_at: now,
        runtime_lease_expires_at: null,
        summary_observation_id: written.observation.id,
      };
      this.repo.updateSession(ended);
      const mutationId = newId('mutation');
      this.repo.insertSessionFinalization({
        session_id: ended.id,
        workspace_id: this.workspace.id,
        summary_observation_id: written.observation.id,
        summary_mutation_id: mutationId,
        summary_hash: contentHash(written.observation.content),
        finalized_at: now,
        summary_json: JSON.stringify({
          title: written.observation.title,
          revision_count: written.observation.revision_count,
          content_hash: written.observation.content_hash,
        }),
      });
      this.recordEvent({
        eventType: 'session_finalize',
        projectId: ended.project_id,
        sessionId: ended.id,
        entityType: 'session',
        entityId: ended.id,
        metadata: {
          summary_observation_id: written.observation.id,
          summary_outcome: written.outcome,
          summary_mutation_id: mutationId,
        },
      });
      const goalReport =
        parsed.goalOutcome === 'unmet'
          ? this.reportGoalInternal({
              outcome: 'unmet',
              session: ended,
              ...(parsed.goalSkillIds !== undefined ? { skillIds: parsed.goalSkillIds } : {}),
              trigger: 'session_finalize',
              now,
              settings: this.settings,
            })
          : null;
      return {
        outcome: 'finalized' as const,
        already_finalized: false,
        session: this.toSessionView(ended, now),
        summary_observation_id: written.observation.id,
        summary_mutation_id: mutationId,
        finalized_at: now,
        summary: this.toView(written.observation, now),
        goal_report: goalReport,
      };
    });
  }

  stats(): StatsResult {
    const diag = this.repo.getDiagnostics();
    const sessions = this.repo.listSessionRecords(this.workspace.id);
    const ledgerByType = this.repo.countLedgerEventsByType(this.workspace.id);
    const byType: Record<string, number> = {};
    let total = 0;
    for (const entry of ledgerByType) {
      byType[entry.eventType] = entry.count;
      total += entry.count;
    }
    const settings = this.settings;
    const now = this.nowIso();
    const approvedTotal = this.repo.countObservations({
      workspaceId: this.workspace.id,
      statuses: ['approved'],
    });
    const due = this.repo.countObservations({
      workspaceId: this.workspace.id,
      statuses: ['approved'],
      dueBefore: now,
    });
    const drafts = this.repo.countObservations({
      workspaceId: this.workspace.id,
      statuses: ['draft'],
    });
    const archived = this.repo.countObservations({
      workspaceId: this.workspace.id,
      statuses: ['archived'],
    });
    const approvedSkills = this.repo
      .listSkills(this.workspace.id)
      .filter((row) => row.deleted_at === null && row.status === 'approved');
    const skillsNeedingRefresh = approvedSkills.filter(
      (row) =>
        computeSkillFreshness(parseFreshnessJson(row.freshness_json), row.updated_at, now, settings)
          .needs_refresh,
    ).length;
    const recentNoMatches = this.repo
      .listLedgerEvents(this.workspace.id, 500)
      .filter((row) => row.event_type === 'no_match');
    const weakMap = new Map<string, number>();
    for (const row of recentNoMatches) {
      const metadata = parseJsonObject(row.metadata_json);
      const reason = typeof metadata.reason === 'string' ? metadata.reason : 'unknown';
      weakMap.set(reason, (weakMap.get(reason) ?? 0) + 1);
    }
    const weakTopics = [...weakMap.entries()]
      .map(([reason, count]) => ({ reason, count }))
      .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason))
      .slice(0, 10);
    return {
      schema_version: diag.migrations.currentVersion,
      workspace_slug: this.workspace.slug,
      counts: diag.counts,
      projects: diag.counts.projects ?? 0,
      sessions: {
        total: sessions.length,
        active: sessions.filter((session) => session.status === 'active').length,
        ended: sessions.filter((session) => session.status === 'ended').length,
        finalized: diag.counts.session_finalizations ?? 0,
      },
      ledger: { total, by_type: byType },
      freshness: {
        observations_fresh: Math.max(0, approvedTotal - due),
        observations_needs_review: due,
        observations_draft: drafts,
        observations_archived: archived,
        skills_approved: approvedSkills.length,
        skills_needs_refresh: skillsNeedingRefresh,
      },
      weak_topics: weakTopics,
      retention: {
        ledger_events_total: diag.counts.ledger_events ?? 0,
        ledger_retention_days: 90,
        auto_delete: false,
        basis: 'Default retention policy is advisory; ledger pruning is explicit and never automatic.',
      },
    };
  }

  valueReceipt(input: ValueReceiptInput = {}): ValueReceiptResult {
    const parsed = parseWithSchema(ValueReceiptInputSchema, input, 'value receipt input');
    const settings = this.settings;
    const now = this.nowFn();
    const generatedAt = now.toISOString();
    const days = parsed.days;
    const endOfToday = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
    const startMs = endOfToday - days * 86_400_000;
    const fromIso = new Date(startMs).toISOString();
    const toIso = new Date(endOfToday - 1).toISOString();
    const scopes = this.visibleScopes(undefined, settings);
    const allowedNames = this.allowedProjects ? new Set(this.allowedProjects) : null;
    const allowedProjectIds = allowedNames
      ? new Set(
          this.repo
            .listProjects(this.workspace.id)
            .filter((project) => allowedNames.has(normalizeProjectName(project.canonical_name)))
            .map((project) => project.id),
        )
      : null;

    let projectId: string | null = null;
    let projectLabel: string | null = null;
    let projectMissing = false;
    if (parsed.project !== undefined) {
      const resolved = this.resolveFilter({
        project: parsed.project,
        allProjects: false,
        ...(parsed.cwd !== undefined ? { cwd: parsed.cwd } : {}),
      });
      if (resolved.missing) {
        projectMissing = true;
        projectLabel = resolved.label;
      } else {
        projectId = resolved.project?.id ?? null;
        projectLabel = resolved.label;
      }
    }

    const observationFilter: ObservationFilter = {
      workspaceId: this.workspace.id,
      statuses: ['approved'],
      ...(scopes ? { scopes } : {}),
    };
    if (projectId && !projectMissing) observationFilter.projectId = projectId;
    else if (!projectId && allowedProjectIds) observationFilter.projectIds = [...allowedProjectIds];
    const corpusObservationCount = projectMissing ? 0 : this.repo.countObservations(observationFilter);
    const corpusTextBytes = projectMissing ? 0 : this.repo.sumObservationTextBytes(observationFilter);
    const baselinePerAssist = estimateTokensFromBytes(corpusTextBytes);

    const rawEvents = projectMissing
      ? []
      : this.repo.listLedgerEventsRange(this.workspace.id, fromIso, toIso).filter((row) => {
          if (projectId) return row.project_id === projectId;
          if (allowedProjectIds) {
            return row.project_id !== null && allowedProjectIds.has(row.project_id);
          }
          return true;
        });

    const entityCache = new Map<string, 'private_own' | 'private_other' | 'non_private' | 'unknown'>();
    const classifyEntity = (row: LedgerEventRow): 'private_own' | 'private_other' | 'non_private' | 'unknown' => {
      if (!row.entity_type || !row.entity_id) return 'unknown';
      if (row.entity_type !== 'observation' && row.entity_type !== 'skill' && row.entity_type !== 'project_context') {
        return 'unknown';
      }
      const key = `${row.entity_type}:${row.entity_id}`;
      const cached = entityCache.get(key);
      if (cached !== undefined) return cached;
      let result: 'private_own' | 'private_other' | 'non_private' | 'unknown' = 'unknown';
      if (row.entity_type === 'observation') {
        const entity = this.repo.getObservation(this.workspace.id, row.entity_id);
        if (entity) {
          result =
            entity.scope === 'private'
              ? entity.author_id === this.actor.id
                ? 'private_own'
                : 'private_other'
              : 'non_private';
        }
      } else if (row.entity_type === 'skill') {
        const entity = this.repo.getSkill(this.workspace.id, row.entity_id);
        if (entity) {
          result =
            entity.scope === 'private'
              ? entity.author_id === this.actor.id
                ? 'private_own'
                : 'private_other'
              : 'non_private';
        }
      } else {
        const entity = this.repo.getProjectContext(this.workspace.id, row.entity_id);
        if (entity) {
          result =
            entity.scope === 'private'
              ? entity.author_id === this.actor.id
                ? 'private_own'
                : 'private_other'
              : 'non_private';
        }
      }
      entityCache.set(key, result);
      return result;
    };
    const privateAllowed = !scopes || scopes.includes('private');
    const eventScope = new Map<string, ReturnType<typeof classifyEntity>>();
    for (const row of rawEvents) {
      let kind = classifyEntity(row);
      if (kind === 'unknown') {
        const metadata = parseJsonObject(row.metadata_json);
        if (metadata.scope === 'private') kind = row.actor_id === this.actor.id ? 'private_own' : 'private_other';
      }
      eventScope.set(row.id, kind);
    }
    const teamRows = rawEvents.filter((row) => {
      const kind = eventScope.get(row.id) ?? 'unknown';
      return kind !== 'private_own' && kind !== 'private_other';
    });
    const selfRows = rawEvents.filter((row) => {
      if (row.actor_id !== this.actor.id) return false;
      const kind = eventScope.get(row.id) ?? 'unknown';
      if (kind === 'private_other') return false;
      if (kind === 'private_own' && !privateAllowed) return false;
      return true;
    });
    const toLike = (row: LedgerEventRow): ValueLedgerEventLike => ({
      event_type: row.event_type,
      actor_id: row.actor_id,
      entity_type: row.entity_type,
      entity_id: row.entity_id,
      trigger: row.trigger,
      tokens_estimate: row.tokens_estimate,
      metadata: parseJsonObject(row.metadata_json),
    });

    const teamSummary = summarizeValueEvents(teamRows.map(toLike), {
      baselineDumpTokensPerAssist: baselinePerAssist,
    });
    const selfSummary = summarizeValueEvents(selfRows.map(toLike), {
      baselineDumpTokensPerAssist: baselinePerAssist,
    });

    const skillRows = this.repo.listSkills(this.workspace.id);
    const skillById = new Map(skillRows.map((row) => [row.id, row]));
    const skillVisible = (row: SkillRow, slice: 'self' | 'team'): boolean => {
      if (row.deleted_at !== null) return false;
      if (scopes && !scopes.includes(row.scope)) return false;
      if (projectId && row.project_id !== null && row.project_id !== projectId) return false;
      if (!projectId && allowedProjectIds && row.project_id !== null && !allowedProjectIds.has(row.project_id)) {
        return false;
      }
      if (row.scope === 'private') {
        if (slice === 'team') return false;
        if (row.author_id !== this.actor.id) return false;
      }
      return true;
    };
    const enrichSlice = (slice: ValueReceiptSlice, kind: 'self' | 'team'): ValueReceiptComputedSlice => {
      const items: ValueReceiptSkillItem[] = [];
      for (const item of slice.skills.items) {
        const row = skillById.get(item.skill_id);
        if (row) {
          if (!skillVisible(row, kind)) continue;
          const breakEven = computeSkillBreakEven({
            skill: row,
            observed: {
              loads: item.loads,
              positive_outcomes: item.positive_outcomes,
              negative_outcomes: (item.by_outcome.not_helped ?? 0) + (item.by_outcome.failed ?? 0),
              stale_outcomes: item.by_outcome.stale ?? 0,
            },
          });
          items.push({
            skill_id: item.skill_id,
            name: row.name,
            slug: row.slug,
            scope: row.scope,
            status: row.status,
            version: row.version,
            loads: item.loads,
            outcomes: item.outcomes,
            by_outcome: item.by_outcome,
            positive_outcomes: item.positive_outcomes,
            break_even: breakEven,
          });
        } else {
          items.push({
            skill_id: item.skill_id,
            name: null,
            slug: null,
            scope: null,
            status: null,
            version: null,
            loads: item.loads,
            outcomes: item.outcomes,
            by_outcome: item.by_outcome,
            positive_outcomes: item.positive_outcomes,
            break_even: null,
          });
        }
      }
      items.sort(
        (a, b) => b.loads + b.outcomes - (a.loads + a.outcomes) || a.skill_id.localeCompare(b.skill_id),
      );
      const byOutcome: Record<string, number> = {};
      let loads = 0;
      let outcomes = 0;
      let positive = 0;
      for (const item of items) {
        loads += item.loads;
        outcomes += item.outcomes;
        positive += item.positive_outcomes;
        for (const [outcome, count] of Object.entries(item.by_outcome)) {
          byOutcome[outcome] = (byOutcome[outcome] ?? 0) + count;
        }
      }
      return {
        ...slice,
        skills: {
          loads,
          outcomes,
          by_outcome: byOutcome,
          positive_outcomes: positive,
          items,
        },
      };
    };
    const own = { ...enrichSlice(selfSummary, 'self'), actor_id: this.actor.id };
    const minActive = settings.metrics_min_active_actors;
    const activeActors = new Set(
      teamRows.map((row) => row.actor_id).filter((id): id is string => id !== null && id.length > 0),
    ).size;
    const teamSuppressed = activeActors < minActive;
    const team = teamSuppressed ? null : enrichSlice(teamSummary, 'team');
    const partial = parsed.project !== undefined;

    return {
      workspace_slug: this.workspace.slug,
      generated_at: generatedAt,
      window: { days, from: fromIso, to: toIso, timezone: 'UTC' },
      project: { filter: partial ? parsed.project ?? null : null, label: projectLabel, missing: projectMissing },
      measured: true,
      basis: {
        counts: 'Counts measured from ledger_events inside the UTC window; only aggregate counters and IDs are returned, never observation or prompt content.',
        tokens: 'tokens_estimate values are approximations: ceil(utf8_bytes / 4) of the injected payload (assist) or returned snippet (search).',
        baseline_dump:
          "baseline_dump_tokens_per_assist = ceil(sum(utf8_bytes(title + '\\n' + content)) over approved, non-deleted observations visible to the actor/scopes/project) / 4).",
        assist_savings:
          'baseline_dump_tokens = baseline_dump_tokens_per_assist * assist.calls; saved_tokens = max(0, baseline_dump_tokens - sum(assist.tokens_estimate)); saved_percent = saved_tokens / baseline_dump_tokens * 100 when baseline_dump_tokens > 0.',
        search_hit_rate:
          'hit_rate = hits / (hits + no_match events) for memory search (trigger != skill_search), skill search (trigger == skill_search) and combined; assist.hit_rate uses assist events with metadata.no_match != true.',
        no_match_rate: 'no_match.rate = no_match events / (search hits + no_match events).',
        break_even: SKILL_BREAK_EVEN_FORMULA,
      },
      sample: {
        window_days: days,
        own: { actor_id: this.actor.id, events: selfSummary.events, active_actors: selfSummary.events > 0 ? 1 : 0 },
        team: teamSuppressed
          ? { suppressed: true, events: null, active_actors: null }
          : { suppressed: false, events: teamSummary.events, active_actors: activeActors },
      },
      own,
      team,
      suppression: {
        min_active_actors: minActive,
        rule: 'Team aggregates are withheld when the window has fewer distinct active actors than metrics_min_active_actors; the actor own trace is always shown.',
        team_suppressed: teamSuppressed,
        reason: teamSuppressed ? 'insufficient_active_actors' : null,
      },
      corpus: {
        observations_approved: corpusObservationCount,
        text_bytes: corpusTextBytes,
        baseline_dump_tokens_per_assist: baselinePerAssist,
      },
      skill_break_even: {
        measured: false,
        estimated: true,
        basis: 'estimate',
        formula: SKILL_BREAK_EVEN_FORMULA,
        note:
          'Break-even is an explicit estimate (content tokens plus review assumptions compared with observed loads); it is not measured model cost.',
        assumptions: DEFAULT_SKILL_BREAK_EVEN_ASSUMPTIONS,
        skills: own.skills.items,
      },
      never_content: true,
    };
  }

  dashboardOverview(input: DashboardOverviewInput = {}): DashboardOverviewResult {
    const parsed = parseWithSchema(DashboardOverviewInputSchema, input, 'dashboard overview input');
    const settings = this.settings;
    const nowIso = this.nowIso();
    const allProjects = parsed.project !== undefined ? false : parsed.allProjects;
    const projectFilter =
      parsed.project === undefined && this.allowedProjects
        ? { project: null, missing: false, label: 'todos los proyectos' }
        : this.resolveFilter({ project: parsed.project, allProjects });
    const scopes = this.visibleScopes(undefined, settings);
    const allProjectsList = this.repo.listProjects(this.workspace.id);
    let allowedProjectIds: string[] | null = null;
    if (this.allowedProjects) {
      const allowedSet = new Set(this.allowedProjects);
      allowedProjectIds = allProjectsList
        .filter((project) => allowedSet.has(project.canonical_name))
        .map((project) => project.id);
    }
    const canGovernance =
      this.role === 'owner' ||
      this.role === 'approver' ||
      this.approverMode ||
      (!this.sharedTransport && this.role === undefined);
    const backup = this.dataDir
      ? evaluateBackupHealth({
          dataDir: this.dataDir,
          maxAgeHours: settings.backup_max_age_hours,
          now: this.nowFn(),
        })
      : null;
    return buildDashboardOverview({
      repo: this.repo,
      workspace: {
        id: this.workspace.id,
        slug: this.workspace.slug,
        name: this.workspace.name,
        kind: this.workspace.kind,
      },
      settings,
      nowIso,
      days: parsed.days,
      projectId: projectFilter.project?.id ?? null,
      projectLabel: parsed.project ? projectFilter.label : null,
      projectMissing: projectFilter.missing,
      scopes: scopes ?? null,
      allowedProjectIds,
      actorId: this.actor.id,
      localDevice: !this.sharedTransport,
      canGovernance,
      role: (this.role ?? null) as Role | null,
      backup,
    });
  }

  browseObservations(input: BrowseObservationsInput = {}): BrowseObservationsResult {
    const parsed = parseWithSchema(BrowseObservationsInputSchema, input, 'browse observations input');
    const settings = this.settings;
    const nowIso = this.nowIso();
    const allProjects = parsed.project !== undefined ? false : parsed.allProjects;
    const projectFilter =
      parsed.project === undefined && this.allowedProjects
        ? { project: null, missing: false, label: 'todos los proyectos' }
        : this.resolveFilter({ project: parsed.project, allProjects });
    const sort = parsed.sort as DashboardObsSort;
    if (projectFilter.missing) {
      return {
        observations: [],
        count: 0,
        total: 0,
        limit: parsed.limit,
        offset: parsed.offset,
        sort,
        freshness: parsed.freshness,
        pinned: parsed.pinned ?? null,
        project: parsed.project ? projectFilter.label : null,
      };
    }
    const scopes = this.visibleScopes(parsed.scopes, settings);
    const filter: ObservationFilter = {
      workspaceId: this.workspace.id,
      ...(projectFilter.project ? { projectId: projectFilter.project.id } : {}),
      ...(scopes ? { scopes } : {}),
      ...(parsed.type !== undefined ? { type: parsed.type } : {}),
      ...(parsed.statuses !== undefined ? { statuses: parsed.statuses } : {}),
      ...(parsed.tag !== undefined ? { tag: parsed.tag } : {}),
      ...(parsed.pinned !== undefined ? { pinned: parsed.pinned } : {}),
    };
    if (!projectFilter.project && this.allowedProjects) {
      const allowedSet = new Set(this.allowedProjects);
      filter.projectIds = this.repo
        .listProjects(this.workspace.id)
        .filter((project) => allowedSet.has(project.canonical_name))
        .map((project) => project.id);
    }
    if (parsed.freshness === 'needs_review') filter.dueBefore = nowIso;
    if (parsed.freshness === 'fresh') filter.freshAfter = nowIso;
    const total = this.repo.countObservations(filter);
    const orderBy: ObservationOrder =
      sort === 'created_desc' || sort === 'created_asc' || sort === 'title_asc' || sort === 'pinned_updated_desc' || sort === 'review_due_asc'
        ? sort
        : 'updated_desc';
    const rows = this.repo.queryObservations(filter, {
      limit: parsed.limit,
      offset: parsed.offset,
      orderBy,
    });
    return {
      observations: rows.map((row) => this.toSummary(row, nowIso)),
      count: rows.length,
      total,
      limit: parsed.limit,
      offset: parsed.offset,
      sort,
      freshness: parsed.freshness,
      pinned: parsed.pinned ?? null,
      project: parsed.project ? projectFilter.label : null,
    };
  }

  dashboardSessions(input: DashboardSessionsInput = {}): DashboardSessionListResult {
    const parsed = parseWithSchema(DashboardSessionsInputSchema, input, 'dashboard sessions input');
    const settings = this.settings;
    const nowIso = this.nowIso();
    const scopes = this.visibleScopes(undefined, settings);
    const scopeVisible = (row: ObservationRow): boolean => !scopes || scopes.includes(row.scope);
    const allProjects = parsed.project !== undefined ? false : parsed.allProjects;
    const projectFilter =
      parsed.project === undefined && this.allowedProjects
        ? { project: null, missing: false, label: 'todos los proyectos' }
        : this.resolveFilter({ project: parsed.project, allProjects });
    if (projectFilter.missing) {
      return { sessions: [], count: 0, total: 0, active: 0, ended: 0, finalized: 0, project: projectFilter.label };
    }
    const records = this.repo.listSessionRecords(this.workspace.id, projectFilter.project?.id);
    const allowedSet = this.allowedProjects ? new Set(this.allowedProjects) : null;
    const visible = records.filter((record) => {
      if (!allowedSet) return true;
      if (record.project_id === null) return false;
      const project = this.repo.getProjectById(record.project_id);
      return project !== null && allowedSet.has(project.canonical_name);
    });
    const active = visible.filter((record) => record.status === 'active').length;
    const ended = visible.filter((record) => record.status === 'ended').length;
    const viewRows = visible.map((record) => {
      const finalization = this.repo.getSessionFinalization(this.workspace.id, record.id);
      const summaryRow = record.summary_observation_id
        ? this.repo.getObservation(this.workspace.id, record.summary_observation_id)
        : null;
      return {
        record,
        finalized: finalization !== null,
        summaryTitle:
          summaryRow && summaryRow.deleted_at === null && scopeVisible(summaryRow)
            ? summaryRow.title
            : null,
      };
    });
    const finalized = viewRows.filter((item) => item.finalized).length;
    const filtered = parsed.status
      ? viewRows.filter((item) => item.record.status === parsed.status)
      : viewRows;
    const page = filtered.slice(parsed.offset, parsed.offset + parsed.limit);
    return {
      sessions: page.map((item) => ({
        ...this.toSessionView(item.record, nowIso),
        finalized: item.finalized,
        summary_title: item.summaryTitle,
      })),
      count: page.length,
      total: filtered.length,
      active,
      ended,
      finalized,
      project: parsed.project ? projectFilter.label : null,
    };
  }

  dashboardSession(id: string, input: DashboardSessionDetailInput = {}): DashboardSessionDetailResult {
    const parsed = parseWithSchema(DashboardSessionDetailInputSchema, input, 'dashboard session detail input');
    const settings = this.settings;
    const nowIso = this.nowIso();
    const session = this.requireSession(id);
    if (session.project_id !== null) {
      this.assertProjectAllowedById(session.project_id);
    } else if (this.allowedProjects) {
      throw new MemoriumError(
        'forbidden',
        'Token project scope does not include this session.',
        'Use a token scoped to the session project.',
      );
    }
    const scopes = this.visibleScopes(undefined, settings);
    const scopeVisible = (row: ObservationRow): boolean => !scopes || scopes.includes(row.scope);
    const summaryRow = session.summary_observation_id
      ? this.repo.getObservation(this.workspace.id, session.summary_observation_id)
      : null;
    const summary =
      summaryRow && summaryRow.deleted_at === null && scopeVisible(summaryRow)
        ? this.toView(summaryRow, nowIso)
        : null;
    const observations = this.repo
      .listSessionObservations(this.workspace.id, session.id)
      .filter(scopeVisible)
      .slice(0, parsed.limit)
      .map((row) => this.toSummary(row, nowIso));
    const handoffs =
      session.project_id !== null
        ? this.repo
            .queryObservations(
              {
                workspaceId: this.workspace.id,
                projectId: session.project_id,
                scopes: scopes ?? undefined,
                type: 'handoff',
              },
              { limit: 5, orderBy: 'updated_desc' },
            )
            .map((row) => this.toSummary(row, nowIso))
        : [];
    const events: LedgerEventView[] = this.repo
      .listLedgerEventsBySession(this.workspace.id, session.id, parsed.limit)
      .map((row) => ({
        id: row.id,
        ts: row.ts,
        event_type: row.event_type,
        entity_type: row.entity_type,
        entity_id: row.entity_id,
        project_id: row.project_id,
        session_id: row.session_id,
        actor_id: row.actor_id,
        host: row.host,
        query_hash: row.query_hash,
        trigger: row.trigger,
        latency_ms: row.latency_ms,
        tokens_estimate: row.tokens_estimate,
        metadata: parseJsonObject(row.metadata_json),
      }));
    const finalizationRow = this.repo.getSessionFinalization(this.workspace.id, session.id);
    const finalization = finalizationRow
      ? {
          finalized_at: finalizationRow.finalized_at,
          summary_observation_id: finalizationRow.summary_observation_id,
          summary_mutation_id: finalizationRow.summary_mutation_id,
          summary_hash: finalizationRow.summary_hash,
          summary: summary !== null ? parseJsonObject(finalizationRow.summary_json) : {},
        }
      : null;
    return {
      session: this.toSessionView(session, nowIso),
      finalized: finalization !== null,
      finalization,
      summary,
      observations,
      handoffs,
      events,
    };
  }

  dashboardPrompts(input: DashboardPromptsInput = {}): DashboardPromptsResult {
    const parsed = parseWithSchema(DashboardPromptsInputSchema, input, 'dashboard prompts input');
    const settings = this.settings;
    const policy: DashboardPromptsResult['policy'] = !this.sharedTransport
      ? 'local'
      : settings.shared_transport_allow_prompts
        ? 'shared_allowed'
        : 'disabled';
    if (policy === 'disabled') {
      return {
        allowed: false,
        reason: 'shared_transport_allow_prompts=false',
        policy,
        prompts: [],
        count: 0,
        project: null,
      };
    }
    const allProjects = parsed.project !== undefined ? false : parsed.allProjects;
    const projectFilter =
      parsed.project === undefined && this.allowedProjects
        ? { project: null, missing: false, label: 'todos los proyectos' }
        : this.resolveFilter({ project: parsed.project, allProjects });
    if (projectFilter.missing) {
      return { allowed: true, reason: null, policy, prompts: [], count: 0, project: projectFilter.label };
    }
    const allowedSet = this.allowedProjects ? new Set(this.allowedProjects) : null;
    let rows = this.repo.listPrompts(this.workspace.id, projectFilter.project?.id);
    if (allowedSet) {
      rows = rows.filter((row) => {
        if (row.project_id === null) return false;
        const project = this.repo.getProjectById(row.project_id);
        return project !== null && allowedSet.has(project.canonical_name);
      });
    }
    const prompts = rows
      .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id))
      .slice(0, parsed.limit)
      .map((row) => ({
        id: row.id,
        project_id: row.project_id,
        project: row.project_id ? this.projectName(row.project_id) : null,
        session_id: row.session_id,
        content: row.content,
        content_hash: row.content_hash,
        inbox_key: row.inbox_key,
        created_at: row.created_at,
      }));
    return {
      allowed: true,
      reason: null,
      policy,
      prompts,
      count: prompts.length,
      project: parsed.project ? projectFilter.label : null,
    };
  }

  deletePrompt(id: string): { deleted: boolean; id: string } {
    const settings = this.settings;
    if (this.sharedTransport && !settings.shared_transport_allow_prompts) {
      throw new MemoriumError(
        'privacy_blocked',
        'Prompts are rejected on shared transport by default.',
        'Enable shared_transport_allow_prompts and use an owner session to manage prompts.',
        { policy: 'shared_transport_allow_prompts=false' },
      );
    }
    if (!isFullId(id, 'prompt')) {
      throw new MemoriumError(
        'invalid_argument',
        'Invalid prompt id.',
        'Use a full prm_<ULID> identifier returned by the prompts list.',
      );
    }
    const existing = this.repo
      .listPrompts(this.workspace.id)
      .find((row) => row.id === id && row.deleted_at === null);
    if (!existing) {
      throw new MemoriumError(
        'not_found',
        'Prompt not found.',
        'Reload the prompts list; the prompt may already have been deleted.',
        { entity: 'prompt' },
      );
    }
    this.assertProjectAllowedById(existing.project_id);
    const deleted = this.repo.hardDeletePrompt(this.workspace.id, id);
    if (deleted > 0) {
      this.recordAudit('prompt.delete', 'prompt', id, {
        content_hash: existing.content_hash,
        project_id: existing.project_id,
      });
    }
    return { deleted: deleted > 0, id };
  }

  doctorReport(profile?: string): DoctorResult {
    const base = doctorReportFromDiagnostics(this.repo.getDiagnostics());
    const audit = verifyAuditLog(this.repo);
    const backupState = this.dataDir ? readBackupState(this.dataDir) : null;
    const backup = this.dataDir
      ? evaluateBackupHealth({
          dataDir: this.dataDir,
          maxAgeHours: this.settings.backup_max_age_hours,
          now: this.nowFn(),
        })
      : null;
    const checks = [
      ...base.checks,
      {
        id: 'audit_chain',
        ok: audit.ok,
        detail: audit.ok
          ? `verified ${audit.entries} entries`
          : `broken at seq ${audit.broken_at_seq ?? 'unknown'} (${audit.reason ?? 'unknown'})`,
      },
    ];
    if (this.dataDir) {
      checks.push({
        id: 'backup',
        ok: backupState?.latest ? backup?.ok === true : true,
        detail: backupState?.latest
          ? backup?.detail ?? 'backup status unavailable'
          : 'no backup registered yet (run "memorium backup")',
      });
    }
    checks.push(...syncHealthChecks(this.repo, { now: this.nowIso(), workspaceId: this.workspace.id }));
    return {
      ...base,
      checks,
      healthy: checks.every((check) => check.ok),
      ...(profile ? { profile } : {}),
      memory_version: MEMORIUM_VERSION,
    };
  }

  private ledgerRowEntityIsPrivate(row: LedgerEventRow): boolean {
    if (!row.entity_type || !row.entity_id) return false;
    if (row.entity_type === 'observation') {
      return this.repo.getObservation(this.workspace.id, row.entity_id)?.scope === 'private';
    }
    if (row.entity_type === 'skill') {
      return this.repo.getSkill(this.workspace.id, row.entity_id)?.scope === 'private';
    }
    if (row.entity_type === 'project_context') {
      return this.repo.getProjectContext(this.workspace.id, row.entity_id)?.scope === 'private';
    }
    return false;
  }

  private agentLedgerMetadata(metadata: Record<string, unknown>): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    const blocked = new Set([
      'content',
      'body',
      'text',
      'prompt',
      'raw',
      'raw_text',
      'private',
      'secret',
      'password',
      'authorization',
      'evidence',
    ]);
    const walk = (value: unknown, depth: number): unknown => {
      if (value === null || value === undefined) return value;
      if (typeof value === 'string') return truncateUtf8(redactText(value).value, 512).value;
      if (typeof value === 'number' || typeof value === 'boolean') return value;
      if (Array.isArray(value)) {
        if (depth > 3) return [];
        return value.slice(0, 50).map((item) => walk(item, depth + 1));
      }
      if (typeof value === 'object') {
        if (depth > 3) return {};
        const result: Record<string, unknown> = {};
        for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
          if (blocked.has(key.toLowerCase())) continue;
          result[key] = walk(inner, depth + 1);
        }
        return result;
      }
      return null;
    };
    for (const [key, value] of Object.entries(metadata)) {
      if (blocked.has(key.toLowerCase())) continue;
      out[key] = walk(value, 0);
    }
    return out;
  }

  ledger(input: LedgerInput = {}): LedgerResult {
    const parsed = parseWithSchema(LedgerInputSchema, input, 'ledger input');
    const selfOnly =
      this.ledgerSelfOnly ||
      (this.sharedTransport && (this.role === 'member' || this.role === 'reader'));
    if (selfOnly && parsed.actorId !== undefined && parsed.actorId !== this.actor.id) {
      throw new MemoriumError(
        'forbidden',
        'Agent-profile ledger only exposes the current actor trace.',
        'Omit actor_id or use the authenticated actor.',
        { actor_id: this.actor.id },
      );
    }
    if (selfOnly && parsed.eventType !== undefined && !AGENT_LEDGER_EVENT_TYPES.has(parsed.eventType)) {
      throw new MemoriumError(
        'forbidden',
        'Agent-profile ledger cannot read administrative or security events.',
        'Use an admin profile for administrative ledger events.',
        { event_type: parsed.eventType },
      );
    }
    const hasFilter =
      parsed.eventType !== undefined ||
      parsed.entityType !== undefined ||
      parsed.entityId !== undefined ||
      parsed.skillId !== undefined ||
      parsed.queryHash !== undefined ||
      parsed.sessionId !== undefined ||
      parsed.actorId !== undefined;
    const fetchLimit = hasFilter ? 2000 : parsed.limit;
    const rows = parsed.sessionId
      ? this.repo.listLedgerEventsBySession(this.workspace.id, parsed.sessionId, fetchLimit)
      : this.repo.listLedgerEvents(this.workspace.id, fetchLimit);
    const entityId = parsed.entityId ?? parsed.skillId;
    const allowedProjectNames = this.allowedProjects ? new Set(this.allowedProjects) : null;
    const allowedProjectIds = allowedProjectNames
      ? new Set(
          this.repo
            .listProjects(this.workspace.id)
            .filter((project) => allowedProjectNames.has(normalizeProjectName(project.canonical_name)))
            .map((project) => project.id),
        )
      : null;
    const privateCache = new Map<string, boolean>();
    const isPrivate = (row: LedgerEventRow): boolean => {
      const key = `${row.entity_type ?? ''}:${row.entity_id ?? ''}`;
      let cached = privateCache.get(key);
      if (cached === undefined) {
        cached = this.ledgerRowEntityIsPrivate(row);
        privateCache.set(key, cached);
      }
      return cached;
    };
    const filtered = rows.filter((row) => {
      if (selfOnly && row.actor_id !== this.actor.id) return false;
      if (selfOnly && !AGENT_LEDGER_EVENT_TYPES.has(row.event_type)) return false;
      if (parsed.actorId && row.actor_id !== parsed.actorId) return false;
      if (parsed.sessionId && row.session_id !== parsed.sessionId) return false;
      if (parsed.eventType && row.event_type !== parsed.eventType) return false;
      if (parsed.entityType && row.entity_type !== parsed.entityType) return false;
      if (parsed.skillId && row.entity_type !== 'skill') return false;
      if (entityId && row.entity_id !== entityId) return false;
      if (parsed.queryHash && row.query_hash !== parsed.queryHash) return false;
      if (allowedProjectIds && row.project_id !== null && !allowedProjectIds.has(row.project_id)) return false;
      if (selfOnly) {
        const metadata = parseJsonObject(row.metadata_json);
        if (metadata.scope === 'private') return false;
        if (isPrivate(row)) return false;
      }
      return true;
    }).slice(0, parsed.limit);
    const events: LedgerEventView[] = filtered.map((row) => {
      const metadata = parseJsonObject(row.metadata_json);
      return {
        id: row.id,
        ts: row.ts,
        event_type: row.event_type,
        entity_type: row.entity_type,
        entity_id: row.entity_id,
        project_id: row.project_id,
        session_id: row.session_id,
        actor_id: row.actor_id,
        host: row.host,
        query_hash: row.query_hash,
        trigger: row.trigger,
        latency_ms: row.latency_ms,
        tokens_estimate: row.tokens_estimate,
        metadata: selfOnly ? this.agentLedgerMetadata(metadata) : metadata,
      };
    });
    return {
      events,
      count: events.length,
      limit: parsed.limit,
      event_type: parsed.eventType ?? null,
      filters: {
        entity_type: parsed.entityType ?? (parsed.skillId ? 'skill' : null),
        entity_id: entityId ?? null,
        query_hash: parsed.queryHash ?? null,
        session_id: parsed.sessionId ?? null,
        actor_id: parsed.actorId ?? null,
      },
    };
  }

  private resolveProjectRecord(ref: string): ProjectRow {
    const raw = ref.trim();
    if (raw.length === 0) {
      throw new MemoriumError(
        'invalid_argument',
        'Project reference is required.',
        'Pass a project canonical name, alias or full prj_<ULID> identifier.',
      );
    }
    if (raw.startsWith('prj_')) {
      const byId = isFullId(raw, 'project') ? this.repo.getProjectById(raw) : null;
      if (byId && byId.workspace_id === this.workspace.id) return byId;
      throw new MemoriumError(
        'not_found',
        'Project not found.',
        'List projects with "memorium project list" or pass a known prj_<ULID> identifier.',
        { entity: 'project' },
      );
    }
    const normalized = normalizeProjectName(raw);
    if (!normalized || !isValidProjectName(normalized)) {
      throw new MemoriumError(
        'invalid_argument',
        'Invalid project name.',
        'Use a name with letters, numbers, dots, hyphens or underscores (max 100 characters).',
      );
    }
    const canonical = this.repo.getProjectByCanonicalName(this.workspace.id, normalized);
    if (canonical) return canonical;
    const alias = this.repo.getProjectByAlias(this.workspace.id, 'key', aliasHash(normalized));
    if (alias) return alias;
    throw new MemoriumError(
      'not_found',
      'Project not found.',
      'List projects with "memorium project list" or save an observation first.',
      { entity: 'project' },
    );
  }

  private projectUsageCounts(projectId: string): ProjectUsageCounts {
    const row = this.repo.database().get(
      `SELECT
        (SELECT COUNT(*) FROM observations WHERE workspace_id = ? AND project_id = ?) AS observations,
        (SELECT COUNT(*) FROM observations WHERE workspace_id = ? AND project_id = ? AND deleted_at IS NULL) AS observations_live,
        (SELECT COUNT(*) FROM skills WHERE workspace_id = ? AND project_id = ?) AS skills,
        (SELECT COUNT(*) FROM project_contexts WHERE workspace_id = ? AND project_id = ?) AS project_contexts,
        (SELECT COUNT(*) FROM decision_rules WHERE workspace_id = ? AND project_id = ?) AS decision_rules,
        (SELECT COUNT(*) FROM sessions WHERE workspace_id = ? AND project_id = ? AND status = 'active') AS active_sessions,
        (SELECT COUNT(*) FROM sessions WHERE workspace_id = ? AND project_id = ?) AS sessions,
        (SELECT COUNT(*) FROM prompts WHERE workspace_id = ? AND project_id = ?) AS prompts,
        (SELECT COUNT(*) FROM skill_candidates WHERE workspace_id = ? AND project_id = ?) AS skill_candidates`,
      this.workspace.id,
      projectId,
      this.workspace.id,
      projectId,
      this.workspace.id,
      projectId,
      this.workspace.id,
      projectId,
      this.workspace.id,
      projectId,
      this.workspace.id,
      projectId,
      this.workspace.id,
      projectId,
      this.workspace.id,
      projectId,
      this.workspace.id,
      projectId,
    );
    const count = (value: unknown): number => Number(value ?? 0);
    return {
      observations: count(row?.observations),
      observations_live: count(row?.observations_live),
      skills: count(row?.skills),
      project_contexts: count(row?.project_contexts),
      decision_rules: count(row?.decision_rules),
      active_sessions: count(row?.active_sessions),
      sessions: count(row?.sessions),
      prompts: count(row?.prompts),
      skill_candidates: count(row?.skill_candidates),
    };
  }

  listProjects(input: ListProjectsInput = {}): { projects: ProjectListItem[] } {
    const parsed = parseWithSchema(ListProjectsInputSchema, input, 'list projects input');
    const projects = this.repo.listProjects(this.workspace.id).filter((project) => {
      if (
        this.allowedProjects &&
        !this.allowedProjects.includes(normalizeProjectName(project.canonical_name))
      ) {
        return false;
      }
      if (!parsed.includeArchived && project.archived_at !== null) return false;
      return true;
    });
    for (const project of projects) this.projectNames.set(project.id, project.canonical_name);
    return { projects };
  }

  listProjectAliases(projectRef: string): ListProjectAliasesResult {
    const project = this.resolveProjectRecord(projectRef);
    this.assertProjectAllowedByName(project.canonical_name);
    return {
      project,
      aliases: this.repo.listProjectAliases(project.id).map((alias) => ({
        kind: alias.kind,
        alias: alias.alias,
        alias_hash: alias.alias_hash,
        created_at: alias.created_at,
      })),
    };
  }

  addProjectAlias(input: AddProjectAliasInput): AddProjectAliasResult {
    const parsed = parseWithSchema(AddProjectAliasInputSchema, input, 'alias input');
    const normalizedAlias = normalizeProjectName(parsed.alias);
    if (!normalizedAlias || !isValidProjectName(normalizedAlias)) {
      throw new MemoriumError(
        'invalid_argument',
        'Invalid project alias.',
        'Use a short alias with letters, numbers, dots, hyphens or underscores.',
      );
    }
    const projectRef = this.lookupProjectReference(parsed.project, 'explicit');
    if (!projectRef.project) {
      throw new MemoriumError(
        'not_found',
        'Project not found.',
        'List projects with "memorium project list" or save an observation first.',
        { entity: 'project' },
      );
    }
    const shadowed = this.repo.getProjectByCanonicalName(this.workspace.id, normalizedAlias);
    if (shadowed && shadowed.id !== projectRef.project.id) {
      throw new MemoriumError(
        'invalid_argument',
        'Alias conflicts with an existing project name.',
        'Use a different alias.',
        { alias: normalizedAlias },
      );
    }
    const now = this.nowIso();
    const result = this.repo.addProjectAlias({
      workspace_id: this.workspace.id,
      project_id: projectRef.project.id,
      kind: 'key',
      alias: normalizedAlias,
      alias_hash: aliasHash(normalizedAlias),
      created_at: now,
    });
    if (result === 'conflict') {
      throw new MemoriumError(
        'invalid_argument',
        'Alias already points to another project.',
        'Use a different alias.',
        { alias: normalizedAlias },
      );
    }
    if (result === 'added') {
      this.recordEvent({
        eventType: 'alias_add',
        projectId: projectRef.project.id,
        entityType: 'project',
        entityId: projectRef.project.id,
        metadata: { alias: normalizedAlias },
      });
    }
    return {
      project: projectRef.project,
      alias: normalizedAlias,
      added: result === 'added',
    };
  }

  removeProjectAlias(projectRef: string, input: RemoveProjectAliasInput): RemoveProjectAliasResult {
    const parsed = parseWithSchema(RemoveProjectAliasInputSchema, input, 'remove alias input');
    const project = this.resolveProjectRecord(projectRef);
    this.assertProjectAllowedByName(project.canonical_name);
    const normalizedAlias = normalizeProjectName(parsed.alias);
    if (!normalizedAlias || !isValidProjectName(normalizedAlias)) {
      throw new MemoriumError(
        'invalid_argument',
        'Invalid project alias.',
        'Use a short alias with letters, numbers, dots, hyphens or underscores.',
      );
    }
    const hash = aliasHash(normalizedAlias);
    const existing = this.repo
      .listProjectAliases(project.id)
      .find((alias) => alias.kind === 'key' && alias.alias_hash === hash);
    if (!existing) {
      throw new MemoriumError(
        'not_found',
        'Project alias not found.',
        'List aliases with "memorium project aliases <project>".',
        { entity: 'project_alias', alias: normalizedAlias },
      );
    }
    const removed = this.repo.removeProjectAlias(project.id, 'key', hash);
    this.recordEvent({
      eventType: 'alias_remove',
      projectId: project.id,
      entityType: 'project',
      entityId: project.id,
      metadata: { alias: normalizedAlias, removed: removed > 0 },
    });
    return { project_id: project.id, alias: normalizedAlias, removed: removed > 0 };
  }

  archiveProject(projectRef: string, input: ArchiveProjectInput = {}): ArchiveProjectResult {
    const parsed = parseWithSchema(ArchiveProjectInputSchema, input, 'archive project input');
    const project = this.resolveProjectRecord(projectRef);
    this.assertProjectAllowedByName(project.canonical_name);
    const now = this.nowIso();
    if (parsed.archived) {
      if (project.archived_at !== null) {
        return { project, archived: true, changed: false };
      }
      const updated: ProjectRow = { ...project, archived_at: now };
      this.repo.updateProject(updated);
      this.recordAudit('project.archive', 'project', project.id, {
        canonical_name: project.canonical_name,
        archived_at: now,
      });
      this.recordEvent({
        eventType: 'project_archive',
        projectId: project.id,
        entityType: 'project',
        entityId: project.id,
        metadata: { canonical_name: project.canonical_name, archived: true },
      });
      return { project: updated, archived: true, changed: true };
    }
    if (project.archived_at === null) {
      return { project, archived: false, changed: false };
    }
    const updated: ProjectRow = { ...project, archived_at: null };
    this.repo.updateProject(updated);
    this.recordAudit('project.unarchive', 'project', project.id, {
      canonical_name: project.canonical_name,
    });
    this.recordEvent({
      eventType: 'project_archive',
      projectId: project.id,
      entityType: 'project',
      entityId: project.id,
      metadata: { canonical_name: project.canonical_name, archived: false },
    });
    return { project: updated, archived: false, changed: true };
  }

  renameProject(projectRef: string, input: RenameProjectInput): RenameProjectResult {
    const parsed = parseWithSchema(RenameProjectInputSchema, input, 'rename project input');
    const project = this.resolveProjectRecord(projectRef);
    this.assertProjectAllowedByName(project.canonical_name);
    const nextName = normalizeProjectName(parsed.name);
    if (!nextName || !isValidProjectName(nextName)) {
      throw new MemoriumError(
        'invalid_argument',
        'Invalid project name.',
        'Use a name with letters, numbers, dots, hyphens or underscores (max 100 characters).',
      );
    }
    if (nextName === project.canonical_name) {
      return { project, previous_name: project.canonical_name, renamed: false };
    }
    const canonicalConflict = this.repo.getProjectByCanonicalName(this.workspace.id, nextName);
    if (canonicalConflict) {
      throw new MemoriumError(
        'invalid_argument',
        'A project with that name already exists.',
        'Pick a different name.',
        { name: nextName, conflict_project_id: canonicalConflict.id },
      );
    }
    const hash = aliasHash(nextName);
    const aliasConflict = this.repo.getProjectByAlias(this.workspace.id, 'key', hash);
    if (aliasConflict && aliasConflict.id !== project.id) {
      throw new MemoriumError(
        'invalid_argument',
        'That name is already an alias of another project.',
        'Pick a different name.',
        { name: nextName, conflict_project_id: aliasConflict.id },
      );
    }
    const updated: ProjectRow = { ...project, canonical_name: nextName };
    const previousName = project.canonical_name;
    this.repo.transaction(() => {
      this.repo.updateProject(updated);
      if (aliasConflict && aliasConflict.id === project.id) {
        this.repo.removeProjectAlias(project.id, 'key', hash);
      }
    });
    this.projectNames.set(project.id, nextName);
    this.recordAudit('project.rename', 'project', project.id, {
      previous_name: previousName,
      canonical_name: nextName,
    });
    this.recordEvent({
      eventType: 'project_rename',
      projectId: project.id,
      entityType: 'project',
      entityId: project.id,
      metadata: { previous_name: previousName, canonical_name: nextName },
    });
    return { project: updated, previous_name: previousName, renamed: true };
  }

  deleteProject(projectRef: string, input: DeleteProjectInput): DeleteProjectResult {
    const parsed = parseWithSchema(DeleteProjectInputSchema, input, 'delete project input');
    const project = this.resolveProjectRecord(projectRef);
    this.assertProjectAllowedByName(project.canonical_name);
    if (
      this.sharedTransport &&
      this.role !== undefined &&
      this.role !== 'owner' &&
      this.role !== 'approver'
    ) {
      throw new MemoriumError(
        'forbidden',
        'Only owner or approver roles can delete projects.',
        'Use an owner or approver token for project deletion.',
        { role: this.role },
      );
    }
    if (parsed.confirm !== project.canonical_name) {
      throw new MemoriumError(
        'invalid_argument',
        'Project deletion confirmation does not match the canonical project name.',
        `Pass confirm exactly equal to "${project.canonical_name}".`,
        { project: project.canonical_name, provided: parsed.confirm },
      );
    }
    const force = parsed.force || parsed.purge;
    const now = this.nowIso();
    return this.repo.transaction(() => {
      const counts = this.projectUsageCounts(project.id);
      const nonEmpty =
        counts.observations > 0 ||
        counts.skills > 0 ||
        counts.project_contexts > 0 ||
        counts.decision_rules > 0 ||
        counts.active_sessions > 0;
      if (nonEmpty && !force) {
        throw new MemoriumError(
          'project_not_empty',
          'Project is not empty and cannot be deleted normally.',
          `Archive it (reversible), export it, or purge it explicitly with force=true and confirm="${project.canonical_name}".`,
          { project_id: project.id, canonical_name: project.canonical_name, counts, suggestion: 'archive_or_export' },
        );
      }
      if (nonEmpty && force && counts.active_sessions > 0) {
        throw new MemoriumError(
          'project_not_empty',
          'Project has active sessions and cannot be purged yet.',
          'End active sessions before purging the project.',
          {
            project_id: project.id,
            canonical_name: project.canonical_name,
            counts,
            reason: 'active_sessions',
            suggestion: 'end_sessions',
          },
        );
      }
      if (!nonEmpty) {
        recordLocalEntityTombstone({
          repo: this.repo,
          workspaceId: this.workspace.id,
          entity: 'project',
          entityId: project.id,
          payload: {
            id: project.id,
            canonical_name: project.canonical_name,
            deleted_at: now,
            updated_at: now,
            hard: true,
            mode: 'empty',
          },
          now,
        });
        this.recordAudit('project.delete', 'project', project.id, {
          canonical_name: project.canonical_name,
          mode: 'empty',
          counts,
        });
        this.recordEvent({
          eventType: 'project_delete',
          projectId: project.id,
          entityType: 'project',
          entityId: project.id,
          metadata: { canonical_name: project.canonical_name, mode: 'empty', counts },
        });
        const changes = this.repo.hardDeleteProject(this.workspace.id, project.id);
        if (changes === 0) {
          throw new MemoriumError(
            'not_found',
            'Project not found.',
            'It may have been deleted already.',
            { entity: 'project' },
          );
        }
        this.projectNames.delete(project.id);
        return {
          deleted: true,
          project_id: project.id,
          canonical_name: project.canonical_name,
          mode: 'empty' as const,
          counts,
          deleted_counts: {
            observations: 0,
            skills: 0,
            project_contexts: 0,
            decision_rules: 0,
            prompts: 0,
            skill_candidates: 0,
          },
        };
      }

      const observations = this.repo.listProjectObservations(this.workspace.id, project.id);
      const skills = this.repo.listProjectSkills(this.workspace.id, project.id);
      const contexts = this.repo.listProjectContextsAll(this.workspace.id, project.id);
      const rules = this.repo.listProjectDecisionRulesAll(this.workspace.id, project.id);
      const prompts = this.repo.listProjectPromptsAll(this.workspace.id, project.id);
      const db = this.repo.database();
      const deleteQueueEntries = (entity: string, entityId: string): void => {
        db.run(
          'DELETE FROM sync_offline_queue WHERE workspace_id = ? AND entity = ? AND entity_id = ?',
          this.workspace.id,
          entity,
          entityId,
        );
      };
      for (const row of observations) {
        recordLocalObservationDeletion(this.repo, this.workspace.id, row, true, now);
        this.repo.hardDeleteObservation(this.workspace.id, row.id);
        deleteQueueEntries('observation', row.id);
      }
      for (const row of skills) {
        recordLocalSkillDeletion(this.repo, this.workspace.id, row, true, now);
        this.repo.hardDeleteSkill(this.workspace.id, row.id);
        deleteQueueEntries('skill', row.id);
      }
      for (const row of contexts) {
        if (row.scope !== 'private') {
          recordLocalEntityTombstone({
            repo: this.repo,
            workspaceId: this.workspace.id,
            entity: 'project_context',
            entityId: row.id,
            payload: {
              id: row.id,
              project: project.canonical_name,
              scope: row.scope,
              status: row.status,
              deleted_at: now,
              updated_at: now,
              hard: true,
            },
            revision: row.version,
            now,
          });
        }
        db.run(
          'DELETE FROM project_contexts WHERE workspace_id = ? AND id = ?',
          this.workspace.id,
          row.id,
        );
        deleteQueueEntries('project_context', row.id);
      }
      for (const row of rules) {
        recordLocalEntityTombstone({
          repo: this.repo,
          workspaceId: this.workspace.id,
          entity: 'decision_rule',
          entityId: row.id,
          payload: {
            id: row.id,
            project: project.canonical_name,
            status: row.status,
            deleted_at: now,
            updated_at: now,
            hard: true,
          },
          now,
        });
        db.run(
          'DELETE FROM decision_rules WHERE workspace_id = ? AND id = ?',
          this.workspace.id,
          row.id,
        );
        deleteQueueEntries('decision_rule', row.id);
      }
      for (const row of prompts) {
        recordLocalEntityTombstone({
          repo: this.repo,
          workspaceId: this.workspace.id,
          entity: 'prompt',
          entityId: row.id,
          payload: { id: row.id, deleted_at: now, updated_at: now, hard: true },
          now,
        });
        this.repo.hardDeletePrompt(this.workspace.id, row.id);
        deleteQueueEntries('prompt', row.id);
      }
      const candidatesDeleted = db.run(
        'DELETE FROM skill_candidates WHERE workspace_id = ? AND project_id = ?',
        this.workspace.id,
        project.id,
      ).changes;
      const deletedCounts = {
        observations: observations.length,
        skills: skills.length,
        project_contexts: contexts.length,
        decision_rules: rules.length,
        prompts: prompts.length,
        skill_candidates: candidatesDeleted,
      };
      recordLocalEntityTombstone({
        repo: this.repo,
        workspaceId: this.workspace.id,
        entity: 'project',
        entityId: project.id,
        payload: {
          id: project.id,
          canonical_name: project.canonical_name,
          deleted_at: now,
          updated_at: now,
          hard: true,
          mode: 'purged',
          counts: deletedCounts,
        },
        now,
      });
      this.recordAudit('project.delete', 'project', project.id, {
        canonical_name: project.canonical_name,
        mode: 'purge',
        counts,
        deleted_counts: deletedCounts,
      });
      this.recordEvent({
        eventType: 'project_delete',
        projectId: project.id,
        entityType: 'project',
        entityId: project.id,
        metadata: { canonical_name: project.canonical_name, mode: 'purge', counts: deletedCounts },
      });
      const changes = this.repo.hardDeleteProject(this.workspace.id, project.id);
      if (changes === 0) {
        throw new MemoriumError(
          'not_found',
          'Project not found.',
          'It may have been deleted already.',
          { entity: 'project' },
        );
      }
      this.projectNames.delete(project.id);
      return {
        deleted: true,
        project_id: project.id,
        canonical_name: project.canonical_name,
        mode: 'purged' as const,
        counts,
        deleted_counts: deletedCounts,
      };
    });
  }

  private contextToView(row: ProjectContextRow): ProjectContextView {
    return {
      id: row.id,
      workspace_id: row.workspace_id,
      project_id: row.project_id,
      project: row.project_id ? this.projectName(row.project_id) : null,
      name: row.name,
      version: row.version,
      goals: parseStringArrayJson(row.goals_json),
      conventions: parseStringArrayJson(row.conventions_json),
      constraints: parseStringArrayJson(row.constraints_json),
      references: parseStringArrayJson(row.references_json),
      scope: row.scope,
      status: row.status,
      author_id: row.author_id,
      approved_by: row.approved_by,
      approved_at: row.approved_at,
      updated_by: row.updated_by,
      created_at: row.created_at,
      updated_at: row.updated_at,
    };
  }

  private contextSnapshot(row: ProjectContextRow): Record<string, unknown> {
    return {
      id: row.id,
      name: row.name,
      version: row.version,
      goals: parseStringArrayJson(row.goals_json),
      conventions: parseStringArrayJson(row.conventions_json),
      constraints: parseStringArrayJson(row.constraints_json),
      references: parseStringArrayJson(row.references_json),
      scope: row.scope,
      status: row.status,
      updated_at: row.updated_at,
    };
  }

  private contextInitialStatus(scope: Scope, settings: Settings): ProjectContextRow['status'] {
    if (scope === 'private') return 'approved';
    if (scope === 'project') {
      if (this.sharedTransport) return 'draft';
      return settings.auto_approve_local ? 'approved' : 'draft';
    }
    return 'draft';
  }

  projectContextList(input: ProjectContextListInput = {}): ProjectContextListResult {
    const parsed = parseWithSchema(ProjectContextListInputSchema, input, 'project context list input');
    const settings = this.settings;
    let contexts: ProjectContextRow[];
    if (parsed.allProjects) {
      contexts = this.repo.listProjectContexts(this.workspace.id);
    } else {
      const resolved = this.resolveProjectInternal({
        project: parsed.project,
        cwd: parsed.cwd,
        envProject: this.env.MEMORIUM_PROJECT,
      });
      if (!resolved.project) {
        contexts = this.repo.listProjectContexts(this.workspace.id, { projectId: null });
      } else {
        contexts = this.repo.listProjectContexts(this.workspace.id, {
          projectId: resolved.project.id,
        });
      }
    }
    const visible = contexts.filter((row) => {
      if (row.scope === 'private' && this.sharedTransport && !settings.shared_transport_allow_private) return false;
      if (row.scope === 'global' && !settings.global_sharing_enabled) return false;
      return row.status !== 'archived';
    });
    return { contexts: visible.map((row) => this.contextToView(row)), count: visible.length };
  }

  projectContextGet(input: ProjectContextGetInput = {}): ProjectContextGetResult {
    const parsed = parseWithSchema(ProjectContextGetInputSchema, input, 'project context get input');
    const settings = this.settings;
    const resolved = this.resolveProjectInternal({
      project: parsed.project,
      cwd: parsed.cwd,
      envProject: this.env.MEMORIUM_PROJECT,
    });
    if (!resolved.project) return { context: null, history: null };
    const scope = parsed.scope ?? 'project';
    let row = this.repo.findLiveProjectContext(this.workspace.id, resolved.project.id, scope);
    if (!row) {
      const approved = this.repo.listProjectContexts(this.workspace.id, {
        projectId: resolved.project.id,
      });
      row = approved.find((candidate) => candidate.status === 'approved' && candidate.scope !== 'private') ?? null;
    }
    if (!row) return { context: null, history: null };
    this.assertProjectAllowedById(row.project_id);
    if (row.scope === 'private' && this.sharedTransport && !settings.shared_transport_allow_private) {
      throw new MemoriumError(
        'scope_forbidden',
        'Private project context is rejected on shared transport by policy.',
        'Private contexts stay on the device.',
        { scope: 'private' },
      );
    }
    let history: ProjectContextGetResult['history'] = null;
    if (parsed.history) {
      const versions = this.repo.listProjectContextVersions(row.id, parsed.historyLimit);
      history = {
        versions: versions.map((version) => ({
          version: version.version,
          snapshot: parseJsonObject(version.snapshot_json),
          changed_by: version.changed_by,
          reason: version.reason,
          created_at: version.created_at,
        })),
        count: versions.length,
        total: versions.length,
      };
    }
    return { context: this.contextToView(row), history };
  }

  projectContextSave(input: ProjectContextSaveInput): ProjectContextSaveResult {
    const parsed = parseWithSchema(ProjectContextSaveInputSchema, input, 'project context save input');
    return this.withIdempotency('project_context_save', parsed.clientRequestId, () => {
      const settings = this.settings;
      const now = this.nowIso();
      const resolved = this.resolveProjectInternal({
        project: parsed.project,
        cwd: parsed.cwd,
        envProject: this.env.MEMORIUM_PROJECT,
      });
      if (!resolved.project && parsed.project === undefined) {
        throw new MemoriumError(
          'project_required',
          'A project is required to save a project context.',
          'Pass project (or run inside a project directory / git repository).',
        );
      }
      const project = this.ensureProject(resolved, parsed.project !== undefined, now);
      this.assertProjectAllowedById(project.id);
      const scope = parsed.scope ?? 'project';
      this.assertScopeAllowed(scope, settings);
      const existing = this.repo.findLiveProjectContext(this.workspace.id, project.id, scope);
      if (
        existing &&
        parsed.expectedVersion !== undefined &&
        parsed.expectedVersion !== existing.version
      ) {
        throw new MemoriumError(
          'revision_conflict',
          `Project context revision conflict: expected ${parsed.expectedVersion}, current ${existing.version}.`,
          'Re-read the context and retry with the current version.',
          { expected_version: parsed.expectedVersion, current_version: existing.version },
        );
      }
      const rawItems = {
        goals: parsed.goals ?? (existing ? parseStringArrayJson(existing.goals_json) : []),
        conventions: parsed.conventions ?? (existing ? parseStringArrayJson(existing.conventions_json) : []),
        constraints: parsed.constraints ?? (existing ? parseStringArrayJson(existing.constraints_json) : []),
        references: parsed.references ?? (existing ? parseStringArrayJson(existing.references_json) : []),
      };
      if (this.strictPrivacy) {
        const scan = scanPrivacyText([
          ...rawItems.goals.map((value, index) => ({ field: `goals[${index}]`, value })),
          ...rawItems.conventions.map((value, index) => ({ field: `conventions[${index}]`, value })),
          ...rawItems.constraints.map((value, index) => ({ field: `constraints[${index}]`, value })),
          ...rawItems.references.map((value, index) => ({ field: `references[${index}]`, value })),
          ...(parsed.name ? [{ field: 'name', value: parsed.name }] : []),
        ]);
        if (scan.blocked) {
          throw privacyBlockedError(
            scan,
            'Remove or redact the detected secret/private block before saving the project context.',
          );
        }
      }
      let redaction: RedactionReport = {
        private_tags_removed: 0,
        secrets_redacted: 0,
        kinds: {},
      };
      const clean = (values: string[], maxBytes: number): string[] =>
        values.map((value) => {
          const limited = redactAndTruncate(value, maxBytes);
          redaction = concatRedactionReports([redaction, limited.redaction]);
          return limited.value;
        });
      const goals = clean(rawItems.goals, 2_048);
      const conventions = clean(rawItems.conventions, 2_048);
      const constraints = clean(rawItems.constraints, 2_048);
      const references = clean(rawItems.references, 1_024);
      const name = truncateUtf8(redactText(parsed.name ?? existing?.name ?? project.canonical_name).value, 200).value;
      const bundleBytes = Buffer.byteLength(
        JSON.stringify({ goals, conventions, constraints, references }),
        'utf8',
      );
      if (bundleBytes > settings.project_context_max_bytes) {
        throw new MemoriumError(
          'budget_exceeded',
          `Project context bundle (${bundleBytes} bytes) exceeds the configured budget (${settings.project_context_max_bytes} bytes).`,
          'Reduce or condense goals/conventions/constraints/references, or raise project_context_max_bytes in settings.',
          { bytes: bundleBytes, limit_bytes: settings.project_context_max_bytes },
        );
      }
      const reason =
        parsed.reason !== undefined
          ? truncateUtf8(redactText(parsed.reason).value, 500).value
          : 'project_context_save';
      const initialStatus = this.contextInitialStatus(scope, settings);
      const status = this.approverMode ? 'approved' : initialStatus;
      let saved: ProjectContextRow;
      let outcome: 'created' | 'updated';
      if (existing) {
        saved = {
          ...existing,
          name,
          version: existing.version + 1,
          goals_json: JSON.stringify(goals),
          conventions_json: JSON.stringify(conventions),
          constraints_json: JSON.stringify(constraints),
          references_json: JSON.stringify(references),
          status,
          approved_by: status === 'approved' ? this.actor.id : null,
          approved_at: status === 'approved' ? now : null,
          updated_by: this.actor.id,
          updated_at: now,
          deleted_at: null,
        };
        this.repo.updateProjectContext(saved);
        outcome = 'updated';
      } else {
        saved = {
          id: newId('context'),
          workspace_id: this.workspace.id,
          project_id: project.id,
          name,
          version: 1,
          goals_json: JSON.stringify(goals),
          conventions_json: JSON.stringify(conventions),
          constraints_json: JSON.stringify(constraints),
          references_json: JSON.stringify(references),
          scope,
          status,
          author_id: this.actor.id,
          approved_by: status === 'approved' ? this.actor.id : null,
          approved_at: status === 'approved' ? now : null,
          updated_by: this.actor.id,
          created_at: now,
          updated_at: now,
          deleted_at: null,
        };
        this.repo.insertProjectContext(saved);
        outcome = 'created';
      }
      this.repo.insertProjectContextVersion({
        context_id: saved.id,
        version: saved.version,
        snapshot_json: JSON.stringify(this.contextSnapshot(saved)),
        changed_by: this.actor.id,
        reason,
        created_at: now,
      });
      let approvalId: string | null = null;
      if (saved.status === 'draft') {
        const approval = ensurePendingApproval(this.repo, {
          workspaceId: this.workspace.id,
          entityType: 'project_context',
          entityId: saved.id,
          requestedBy: this.actor.id,
          action: 'approve_project_context',
          payload: { scope: saved.scope, project_id: saved.project_id, version: saved.version },
          now,
        });
        approvalId = approval.id;
      }
      this.recordEvent({
        eventType: 'project_context_save',
        projectId: saved.project_id,
        entityType: 'project_context',
        entityId: saved.id,
        metadata: {
          outcome,
          version: saved.version,
          scope: saved.scope,
          status: saved.status,
          bytes: bundleBytes,
          approval_required: approvalId !== null,
        },
      });
      return {
        context: this.contextToView(saved),
        outcome,
        approval_required: approvalId !== null,
        approval_id: approvalId,
        redaction,
        next_actions:
          approvalId !== null
            ? ['El contexto está en borrador: un aprobador debe aprobarlo antes de que memory_assist lo cargue.']
            : ['El contexto aprobado se cargará en memory_assist dentro del presupuesto configurado.'],
      };
    });
  }

  /** Imports a `memorium.context.template` v1 into the project context (draft if shared). */
  projectContextImportTemplate(
    raw: unknown,
    options: { project: string; name?: string; scope?: Scope; cwd?: string; reason?: string } ,
  ): ProjectContextSaveResult {
    const template = parseContextTemplate(raw);
    return this.projectContextSave({
      project: options.project,
      name: options.name ?? template.name,
      ...(template.goals !== undefined ? { goals: template.goals } : {}),
      ...(template.conventions !== undefined ? { conventions: template.conventions } : {}),
      ...(template.constraints !== undefined ? { constraints: template.constraints } : {}),
      ...(template.references !== undefined ? { references: template.references } : {}),
      ...(options.scope !== undefined ? { scope: options.scope } : {}),
      ...(options.cwd !== undefined ? { cwd: options.cwd } : {}),
      ...(options.reason !== undefined ? { reason: options.reason } : {}),
      clientRequestId: `context-template:${template.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
    });
  }

  projectContextDelete(id: string, input: ProjectContextDeleteInput = {}): ProjectContextDeleteResult {
    const parsed = parseWithSchema(ProjectContextDeleteInputSchema, input, 'project context delete input');
    if (!isFullId(id, 'context')) {
      throw new MemoriumError(
        'invalid_argument',
        'Invalid project context id.',
        'Use a full ctx_<ULID> identifier.',
      );
    }
    const existing = this.repo.getProjectContext(this.workspace.id, id);
    if (!existing) {
      throw new MemoriumError('not_found', 'Project context not found.', 'Check the context id.');
    }
    this.assertProjectAllowedById(existing.project_id);
    const now = this.nowIso();
    const updated: ProjectContextRow = {
      ...existing,
      deleted_at: now,
      updated_at: now,
      updated_by: this.actor.id,
    };
    this.repo.updateProjectContext(updated);
    this.recordEvent({
      eventType: 'project_context_delete',
      projectId: existing.project_id,
      entityType: 'project_context',
      entityId: id,
      metadata: { reason: parsed.reason ? truncateUtf8(redactText(parsed.reason).value, 200).value : null },
    });
    return { id, deleted: true, deleted_at: now };
  }

  private ruleToView(row: DecisionRuleRow): DecisionRuleView {
    return {
      id: row.id,
      workspace_id: row.workspace_id,
      project_id: row.project_id,
      project: row.project_id ? this.projectName(row.project_id) : null,
      if_text: row.if_text,
      if_tags: parseStringArrayJson(row.if_tags_json),
      then_text: row.then_text,
      action: row.action,
      priority: row.priority,
      skill_id: row.skill_id,
      status: row.status,
      author_id: row.author_id,
      approved_by: row.approved_by,
      approved_at: row.approved_at,
      reason: row.reason,
      created_at: row.created_at,
      updated_at: row.updated_at,
    };
  }

  private ruleInitialStatus(settings: Settings): DecisionRuleRow['status'] {
    if (this.approverMode) return 'approved';
    if (!this.sharedTransport && settings.auto_approve_local) return 'approved';
    return 'draft';
  }

  private validateRuleSkill(rawSkillId: string | undefined | null): string | null {
    if (rawSkillId === undefined || rawSkillId === null) return null;
    const skillId = this.resolveSkillId(rawSkillId);
    const skill = this.repo.getSkill(this.workspace.id, skillId);
    if (!skill || skill.deleted_at !== null) {
      throw new MemoriumError('not_found', 'Skill for decision rule not found.', 'Check skill_id.');
    }
    return skillId;
  }

  decisionRuleCreate(input: DecisionRuleCreateInput): DecisionRuleSaveResult {
    const parsed = parseWithSchema(DecisionRuleCreateInputSchema, input, 'decision rule create input');
    return this.withIdempotency('decision_rule_create', parsed.clientRequestId, () => {
      const settings = this.settings;
      const now = this.nowIso();
      const resolved = this.resolveProjectInternal({
        project: parsed.project,
        cwd: parsed.cwd,
        envProject: this.env.MEMORIUM_PROJECT,
      });
      let projectId: string | null = null;
      if (parsed.project !== undefined) {
        projectId = this.ensureProject(resolved, true, now).id;
      } else if (resolved.project) {
        projectId = resolved.project.id;
      }
      if (this.strictPrivacy) {
        const scan = scanPrivacyText([
          { field: 'if_text', value: parsed.ifText },
          { field: 'then_text', value: parsed.thenText },
          ...(parsed.reason ? [{ field: 'reason', value: parsed.reason }] : []),
        ]);
        if (scan.blocked) {
          throw privacyBlockedError(scan, 'Remove secrets from the decision rule before saving.');
        }
      }
      let redaction: RedactionReport = {
        private_tags_removed: 0,
        secrets_redacted: 0,
        kinds: {},
      };
      const clean = (value: string, maxBytes: number): string => {
        const limited = redactAndTruncate(value, maxBytes);
        redaction = concatRedactionReports([redaction, limited.redaction]);
        return limited.value;
      };
      const ifText = clean(parsed.ifText, 4_000);
      const thenText = clean(parsed.thenText, 4_000);
      const ifTags = parsed.ifTags.map((tag) => clean(tag, 80));
      const skillId = this.validateRuleSkill(parsed.skillId);
      const status = this.ruleInitialStatus(settings);
      const row: DecisionRuleRow = {
        id: newId('rule'),
        workspace_id: this.workspace.id,
        project_id: projectId,
        if_text: ifText,
        if_tags_json: JSON.stringify(ifTags),
        then_text: thenText,
        action: parsed.action,
        priority: parsed.priority,
        skill_id: skillId,
        status,
        author_id: this.actor.id,
        approved_by: status === 'approved' ? this.actor.id : null,
        approved_at: status === 'approved' ? now : null,
        reason: parsed.reason !== undefined ? clean(parsed.reason, 500) : null,
        created_at: now,
        updated_at: now,
        deleted_at: null,
      };
      this.repo.insertDecisionRule(row);
      let approvalId: string | null = null;
      if (row.status === 'draft') {
        const approval = ensurePendingApproval(this.repo, {
          workspaceId: this.workspace.id,
          entityType: 'decision_rule',
          entityId: row.id,
          requestedBy: this.actor.id,
          action: 'approve_decision_rule',
          payload: { project_id: row.project_id, action: row.action, priority: row.priority },
          now,
        });
        approvalId = approval.id;
      }
      this.recordEvent({
        eventType: 'decision_rule_save',
        projectId: row.project_id,
        entityType: 'decision_rule',
        entityId: row.id,
        metadata: { outcome: 'created', action: row.action, priority: row.priority, status: row.status },
      });
      return {
        rule: this.ruleToView(row),
        outcome: 'created',
        approval_required: approvalId !== null,
        approval_id: approvalId,
        redaction,
      };
    });
  }

  decisionRuleUpdate(id: string, input: DecisionRuleUpdateInput): DecisionRuleSaveResult {
    const parsed = parseWithSchema(DecisionRuleUpdateInputSchema, input, 'decision rule update input');
    if (!isFullId(id, 'rule')) {
      throw new MemoriumError('invalid_argument', 'Invalid decision rule id.', 'Use a full rul_<ULID> identifier.');
    }
    const existing = this.repo.getDecisionRule(this.workspace.id, id);
    if (!existing) {
      throw new MemoriumError('not_found', 'Decision rule not found.', 'List rules with decisionRuleList.');
    }
    this.assertProjectAllowedById(existing.project_id);
    if (parsed.expectedUpdatedAt !== undefined && parsed.expectedUpdatedAt !== existing.updated_at) {
      throw new MemoriumError(
        'revision_conflict',
        'Decision rule revision conflict.',
        'Re-read the rule and retry with the current updated_at.',
        { expected_updated_at: parsed.expectedUpdatedAt, current_updated_at: existing.updated_at },
      );
    }
    const settings = this.settings;
    const now = this.nowIso();
    const ifText = parsed.ifText !== undefined ? truncateUtf8(redactText(parsed.ifText).value, 4_000).value : existing.if_text;
    const thenText = parsed.thenText !== undefined ? truncateUtf8(redactText(parsed.thenText).value, 4_000).value : existing.then_text;
    const ifTags = parsed.ifTags !== undefined ? parsed.ifTags.map((tag) => truncateUtf8(redactText(tag).value, 80).value) : parseStringArrayJson(existing.if_tags_json);
    const action = parsed.action ?? existing.action;
    const priority = parsed.priority ?? existing.priority;
    const skillId = parsed.skillId !== undefined ? this.validateRuleSkill(parsed.skillId) : existing.skill_id;
    const contentChanged =
      ifText !== existing.if_text ||
      thenText !== existing.then_text ||
      JSON.stringify(ifTags) !== existing.if_tags_json ||
      action !== existing.action ||
      skillId !== existing.skill_id;
    const status = contentChanged ? this.ruleInitialStatus(settings) : existing.status;
    const updated: DecisionRuleRow = {
      ...existing,
      if_text: ifText,
      if_tags_json: JSON.stringify(ifTags),
      then_text: thenText,
      action,
      priority,
      skill_id: skillId,
      status,
      approved_by: contentChanged ? (status === 'approved' ? this.actor.id : null) : existing.approved_by,
      approved_at: contentChanged ? (status === 'approved' ? now : null) : existing.approved_at,
      reason: parsed.reason !== undefined ? truncateUtf8(redactText(parsed.reason).value, 500).value : existing.reason,
      updated_at: now,
    };
    this.repo.updateDecisionRule(updated);
    let approvalId: string | null = null;
    if (updated.status === 'draft') {
      const approval = ensurePendingApproval(this.repo, {
        workspaceId: this.workspace.id,
        entityType: 'decision_rule',
        entityId: updated.id,
        requestedBy: this.actor.id,
        action: 'approve_decision_rule',
        payload: { project_id: updated.project_id, action: updated.action, priority: updated.priority },
        now,
      });
      approvalId = approval.id;
    }
    this.recordEvent({
      eventType: 'decision_rule_save',
      projectId: updated.project_id,
      entityType: 'decision_rule',
      entityId: updated.id,
      metadata: { outcome: 'updated', action: updated.action, priority: updated.priority, status: updated.status },
    });
    return {
      rule: this.ruleToView(updated),
      outcome: 'updated',
      approval_required: approvalId !== null,
      approval_id: approvalId,
      redaction: {
        private_tags_removed: 0,
        secrets_redacted: 0,
        kinds: {},
      },
    };
  }

  decisionRuleDecide(id: string, input: DecisionRuleDecideInput): DecisionRuleView {
    const parsed = parseWithSchema(DecisionRuleDecideInputSchema, input, 'decision rule decide input');
    if (!isFullId(id, 'rule')) {
      throw new MemoriumError('invalid_argument', 'Invalid decision rule id.', 'Use a full rul_<ULID> identifier.');
    }
    const existing = this.repo.getDecisionRule(this.workspace.id, id);
    if (!existing) {
      throw new MemoriumError('not_found', 'Decision rule not found.', 'List rules with decisionRuleList.');
    }
    this.assertProjectAllowedById(existing.project_id);
    if (this.sharedTransport && !this.approverMode) {
      throw new MemoriumError(
        'approval_required',
        'Shared decision rules must be approved through the approval queue.',
        'Use approval_decide with an owner/approver token.',
      );
    }
    const now = this.nowIso();
    if (parsed.decision === 'approve') {
      if (existing.status === 'deprecated') {
        throw new MemoriumError('invalid_argument', 'Deprecated rules cannot be approved.', 'Create a new rule instead.');
      }
      if (existing.skill_id) {
        const skill = this.repo.getSkill(this.workspace.id, existing.skill_id);
        if (!skill || skill.deleted_at !== null || skill.status !== 'approved') {
          throw new MemoriumError(
            'gate_failed',
            'The linked skill is not approved; the rule cannot be approved.',
            'Approve the linked skill first or update the rule.',
            { skill_id: existing.skill_id },
          );
        }
      }
    }
    const updated: DecisionRuleRow = {
      ...existing,
      status: parsed.decision === 'approve' ? 'approved' : 'deprecated',
      approved_by: parsed.decision === 'approve' ? this.actor.id : existing.approved_by,
      approved_at: parsed.decision === 'approve' ? now : existing.approved_at,
      reason: parsed.reason !== undefined ? truncateUtf8(redactText(parsed.reason).value, 500).value : existing.reason,
      updated_at: now,
    };
    this.repo.transaction(() => {
      this.repo.updateDecisionRule(updated);
      resolvePendingApprovals(this.repo, {
        workspaceId: this.workspace.id,
        entityType: 'decision_rule',
        entityId: id,
        decidedBy: this.actor.id,
        status: parsed.decision === 'approve' ? 'approved' : 'rejected',
        reason: parsed.reason ?? null,
        now,
      });
    });
    this.recordAudit(`decision_rule.${parsed.decision}`, 'decision_rule', id, {
      previous_status: existing.status,
      status: updated.status,
    });
    this.recordEvent({
      eventType: 'decision_rule_decide',
      projectId: updated.project_id,
      entityType: 'decision_rule',
      entityId: id,
      metadata: { decision: parsed.decision, status: updated.status },
    });
    return this.ruleToView(updated);
  }

  decisionRuleList(input: DecisionRuleListInput = {}): DecisionRuleListResult {
    const parsed = parseWithSchema(DecisionRuleListInputSchema, input, 'decision rule list input');
    let projectId: string | null | undefined;
    let label: string | null = null;
    if (parsed.allProjects) {
      projectId = undefined;
    } else {
      const resolved = this.resolveProjectInternal({
        project: parsed.project,
        cwd: parsed.cwd,
        envProject: this.env.MEMORIUM_PROJECT,
      });
      if (resolved.project) {
        projectId = resolved.project.id;
        label = resolved.project.canonical_name;
      } else {
        projectId = null;
        label = resolved.name;
      }
    }
    const rows = this.repo.listDecisionRules(this.workspace.id, {
      ...(projectId !== undefined ? { projectId } : {}),
      includeWorkspaceWide: parsed.includeWorkspaceWide,
      ...(parsed.status !== undefined ? { status: parsed.status } : {}),
      limit: parsed.limit,
    });
    const rules = rows.map((row) => this.ruleToView(row));
    return { rules, count: rules.length, project: parsed.allProjects ? null : label };
  }

  decisionEvaluate(input: DecisionEvaluateInput): DecisionEvaluateResult {
    const parsed = parseWithSchema(DecisionEvaluateInputSchema, input, 'decision evaluate input');
    const started = performance.now();
    const settings = this.settings;
    const now = this.nowIso();
    const resolved = this.resolveProjectInternal({
      project: parsed.project,
      cwd: parsed.cwd,
      envProject: this.env.MEMORIUM_PROJECT,
    });
    const projectId = resolved.project?.id ?? null;
    this.assertProjectAllowedById(projectId);
    const rules = this.repo.listDecisionRules(this.workspace.id, {
      projectId,
      includeWorkspaceWide: projectId !== null,
      status: 'approved',
      limit: 500,
    });
    const matched = rules
      .map((rule) => ({ rule, match: ruleMatches({ rule, situation: parsed.situation, tags: parsed.tags }) }))
      .filter((item) => item.match.matched)
      .sort(
        (a, b) =>
          b.rule.priority - a.rule.priority ||
          b.match.score - a.match.score ||
          a.rule.id.localeCompare(b.rule.id),
      );
    const situationHashValue = situationHash(parsed.situation);
    const warnings: string[] = [];
    let winner: DecisionRuleRow | null = null;
    let action: DecisionEvaluateResult['action'] = 'none';
    let outcome: DecisionEvaluateResult['outcome'] = 'no_match';
    let reason = 'no_matching_rule';
    let question: string | null = null;
    let suggestions: string[] = [];
    let skillSuggestion: DecisionSkillSuggestion | null = null;
    let mustReview = false;
    let confidence = 0;
    let candidates: DecisionRuleView[] = [];
    let matchedTopGroup: Array<{ rule: DecisionRuleRow; match: ReturnType<typeof ruleMatches> }> = [];

    if (matched.length > 0) {
      const topPriority = matched[0]?.rule.priority ?? 0;
      matchedTopGroup = matched.filter((item) => item.rule.priority === topPriority);
      if (matchedTopGroup.length > 1) {
        action = 'ask';
        outcome = 'tie';
        reason = 'priority_tie';
        candidates = matchedTopGroup.map((item) => this.ruleToView(item.rule));
        question = 'Varias reglas aprobadas coinciden con la misma prioridad; pregunta al usuario cuál aplicar antes de continuar.';
        confidence = 0;
      } else {
        const top = matchedTopGroup[0];
        if (top) {
          winner = top.rule;
          confidence = top.match.score;
          candidates = [this.ruleToView(top.rule)];
          if (top.rule.action === 'apply') {
            action = 'apply';
            outcome = 'applied';
            reason = `rule_matched:${top.match.reason}`;
            if (top.rule.skill_id) {
              const skill = this.repo.getSkill(this.workspace.id, top.rule.skill_id);
              if (skill && skill.deleted_at === null && skill.status === 'approved') {
                const view = this.skillToView(skill, now, settings);
                skillSuggestion = {
                  id: view.id,
                  slug: view.slug,
                  name: view.name,
                  version: view.version,
                  status: view.status,
                  trigger: view.trigger,
                  steps: view.steps,
                  checks: view.checks,
                  why: view.why,
                  needs_refresh: view.freshness.needs_refresh,
                  oldest_block: view.freshness.oldest_block,
                  must_review: view.freshness.needs_refresh,
                  strength: view.strength,
                };
                suggestions = [...view.steps];
                if (view.freshness.needs_refresh) {
                  mustReview = true;
                  warnings.push(
                    `La skill vinculada necesita refresco (bloque más viejo: ${view.freshness.oldest_block}); revísala antes de confiar en sus detalles.`,
                  );
                }
              } else {
                warnings.push('La skill vinculada a la regla no está aprobada; no se sugieren pasos.');
                suggestions = [top.rule.then_text];
              }
            } else {
              suggestions = [top.rule.then_text];
            }
          } else if (top.rule.action === 'ask') {
            action = 'ask';
            outcome = 'ask';
            reason = `rule_matched:${top.match.reason}`;
            question = top.rule.then_text;
          } else {
            action = 'refresh';
            outcome = 'refresh';
            reason = `rule_matched:${top.match.reason}`;
            mustReview = true;
            question = top.rule.then_text;
            suggestions = [top.rule.then_text];
          }
        }
      }
    }

    const sessionId =
      parsed.sessionId && this.repo.getSession(this.workspace.id, parsed.sessionId)
        ? parsed.sessionId
        : null;
    const journal: DecisionJournalRow = {
      id: newId('journal'),
      workspace_id: this.workspace.id,
      project_id: projectId,
      rule_id: winner?.id ?? null,
      situation_hash: situationHashValue,
      branch: action,
      outcome,
      session_id: sessionId,
      actor_id: this.actor.id,
      metadata_json: JSON.stringify({
        reason,
        rule_action: winner?.action ?? null,
        priority: winner?.priority ?? null,
        matched_rule_ids: matched.map((item) => item.rule.id).slice(0, 10),
        skill_id: winner?.skill_id ?? null,
        confidence,
        warnings: warnings.length,
      }),
      created_at: now,
    };
    this.repo.insertDecisionJournal(journal);
    this.recordEvent({
      eventType: 'decision_evaluate',
      projectId,
      sessionId,
      entityType: 'decision_rule',
      entityId: winner?.id ?? null,
      queryHash: situationHashValue,
      trigger: action,
      latencyMs: performance.now() - started,
      metadata: {
        outcome,
        reason,
        matched_count: matched.length,
        candidate_count: candidates.length,
        journal_id: journal.id,
        confidence,
      },
    });
    return {
      action,
      outcome,
      reason,
      rule: winner ? this.ruleToView(winner) : null,
      candidates,
      question,
      suggestions,
      skill: skillSuggestion,
      must_review: mustReview,
      situation_hash: situationHashValue,
      journal_id: journal.id,
      confidence,
      warnings,
    };
  }

  decisionFor(input: DecisionForInput): DecisionForResult {
    const parsed = parseWithSchema(DecisionForInputSchema, input, 'decision for input');
    const settings = this.settings;
    const visible = this.visibleScopes(undefined, settings);
    const scopeCandidates: Scope[] = ['project', 'team'];
    if (settings.global_sharing_enabled) scopeCandidates.push('global');
    const scopes: Scope[] = scopeCandidates.filter((scope) => !visible || visible.includes(scope));
    const allowedProjectNames = this.allowedProjects ? new Set(this.allowedProjects) : null;
    const allowedProjectIds = allowedProjectNames
      ? new Set(
          this.repo
            .listProjects(this.workspace.id)
            .filter((project) => allowedProjectNames.has(normalizeProjectName(project.canonical_name)))
            .map((project) => project.id),
        )
      : null;

    let projectId: string | null = null;
    let projectLabel: string | null = null;
    let projectMissing = false;
    if (parsed.project !== undefined) {
      const resolved = this.resolveFilter({
        project: parsed.project,
        allProjects: false,
        ...(parsed.cwd !== undefined ? { cwd: parsed.cwd } : {}),
      });
      projectId = resolved.project?.id ?? null;
      projectLabel = resolved.label;
      projectMissing = resolved.missing;
    }

    const emptyResult = (
      reason: string,
      suggested: string[],
      missing: boolean,
    ): DecisionForResult => {
      const payload = { decisions: [] as DecisionForItem[], superseded: [] as DecisionForItem[] };
      return {
        situation: parsed.situation,
        project: {
          filter: parsed.project ?? null,
          label: projectLabel,
          missing,
          all_projects: parsed.project === undefined && parsed.allProjects,
        },
        decisions: [],
        superseded: [],
        count: 0,
        superseded_count: 0,
        no_match: true,
        reason,
        suggested_queries: suggested,
        budget_bytes: parsed.budgetBytes,
        bytes: Buffer.byteLength(JSON.stringify(payload), 'utf8'),
        truncated: false,
        scope_policy: 'approved_non_private',
        basis:
          'Approved, non-private observations with type=decision and status=approved; superseded decisions are excluded unless include_superseded=true.',
      };
    };

    if (projectMissing || scopes.length === 0) {
      const reason = projectMissing ? 'project_not_found' : 'no_visible_scopes';
      this.recordEvent({
        eventType: 'no_match',
        projectId: projectMissing ? null : projectId,
        trigger: 'decision_for',
        queryHash: situationHash(parsed.situation),
        tokensEstimate: 0,
        metadata: {
          no_match: true,
          reason,
          result_count: 0,
          trigger: 'decision_for',
          scope_policy: 'approved_non_private',
        },
      });
      return emptyResult(reason, [], projectMissing);
    }

    const searchLimit = Math.min(200, Math.max(parsed.limit * 4 + 10, 20));
    const searchParsed = parseWithSchema(
      SearchInputSchema,
      {
        query: parsed.situation,
        ...(parsed.project !== undefined ? { project: parsed.project } : {}),
        allProjects: parsed.project === undefined ? parsed.allProjects : false,
        scopes,
        type: 'decision',
        statuses: ['approved'],
        mode: 'default',
        limit: searchLimit,
        ...(parsed.cwd !== undefined ? { cwd: parsed.cwd } : {}),
        forceNoMatch: false,
      },
      'decision for search input',
    );
    const search = this.runSearch(searchParsed, { trigger: 'decision_for' });
    const searchProjectId =
      parsed.project !== undefined
        ? projectId
        : search.project
          ? this.repo.getProjectByCanonicalName(this.workspace.id, search.project)?.id ?? null
          : null;
    const scopesSet = new Set(scopes);
    const rowVisible = (row: ObservationRow): boolean => {
      if (row.deleted_at !== null) return false;
      if (row.scope === 'private' || !scopesSet.has(row.scope)) return false;
      if (parsed.project !== undefined && searchProjectId !== null && row.project_id !== searchProjectId) return false;
      if (allowedProjectIds && row.project_id !== null && !allowedProjectIds.has(row.project_id)) return false;
      return true;
    };
    const citationFor = (id: string, superseding: boolean): DecisionCitation | null => {
      const row = this.repo.getObservation(this.workspace.id, id);
      if (!row || !rowVisible(row)) return null;
      if (superseding && row.status === 'draft') return null;
      return {
        id: row.id,
        title: row.title,
        revision: row.revision,
        updated_at: row.updated_at,
        status: row.status,
      };
    };
    const tagList = (raw: string): string[] => raw.split(/\s+/u).filter((tag) => tag.length > 0);

    const currentItems: DecisionForItem[] = [];
    const supersededItems: DecisionForItem[] = [];
    let supersededAvailable = 0;
    for (const result of search.results) {
      if (currentItems.length >= parsed.limit && supersededItems.length >= parsed.limit) break;
      const row = this.repo.getObservation(this.workspace.id, result.id);
      if (!row || row.status !== 'approved' || !rowVisible(row)) continue;
      const supersedes = result.annotations.supersedes
        .map((id) => citationFor(id, false))
        .filter((item): item is DecisionCitation => item !== null);
      const supersededBy = result.annotations.superseded_by
        .map((id) => citationFor(id, true))
        .filter((item): item is DecisionCitation => item !== null);
      const current = supersededBy.length === 0;
      if (!current) {
        supersededAvailable += 1;
        if (!parsed.includeSuperseded || supersededItems.length >= parsed.limit) continue;
      } else if (currentItems.length >= parsed.limit) {
        continue;
      }
      const sections = extractDecisionSections(row.content);
      const tags = tagList(row.tags);
      const item: DecisionForItem = {
        id: row.id,
        title: row.title,
        content: row.content,
        revision: row.revision,
        updated_at: row.updated_at,
        scope: row.scope,
        project: this.projectName(row.project_id),
        topic_key: row.topic_key,
        tags,
        applicability: sections.applicability,
        alternatives: sections.alternatives,
        discarded: sections.discarded,
        context: sections.context,
        decision: sections.decision,
        consequences: sections.consequences,
        applies_when: { title: row.title, tags, topic_key: row.topic_key },
        supersedes,
        superseded_by: supersededBy,
        current,
        score: result.score,
        match: result.match,
        truncated: false,
      };
      if (current) currentItems.push(item);
      else supersededItems.push(item);
    }

    const payloadBytes = (decisions: DecisionForItem[], superseded: DecisionForItem[]): number =>
      Buffer.byteLength(JSON.stringify({ decisions, superseded }), 'utf8');
    const outDecisions: DecisionForItem[] = [];
    const outSuperseded: DecisionForItem[] = [];
    let truncated = false;
    const takeItems = (items: readonly DecisionForItem[], target: DecisionForItem[]): void => {
      for (const item of items) {
        const full: DecisionForItem = { ...item, truncated: false };
        target.push(full);
        if (payloadBytes(outDecisions, outSuperseded) <= parsed.budgetBytes) continue;
        target.pop();
        const empty: DecisionForItem = { ...item, content: '', truncated: true };
        target.push(empty);
        if (payloadBytes(outDecisions, outSuperseded) > parsed.budgetBytes) {
          target.pop();
          truncated = true;
          return;
        }
        const originalBytes = Buffer.byteLength(item.content, 'utf8');
        let lo = 0;
        let hi = originalBytes;
        while (lo < hi) {
          const mid = Math.ceil((lo + hi) / 2);
          target[target.length - 1] = {
            ...item,
            content: truncateUtf8(item.content, mid).value,
            truncated: true,
          };
          if (payloadBytes(outDecisions, outSuperseded) <= parsed.budgetBytes) lo = mid;
          else hi = mid - 1;
        }
        target[target.length - 1] = {
          ...item,
          content: truncateUtf8(item.content, lo).value,
          truncated: true,
        };
        truncated = true;
        return;
      }
    };
    takeItems(currentItems, outDecisions);
    if (!truncated) takeItems(supersededItems, outSuperseded);
    const bytes = payloadBytes(outDecisions, outSuperseded);
    const noMatch = outDecisions.length === 0;
    let reason: string | null = null;
    if (noMatch) {
      if (currentItems.length > 0) reason = 'budget_exceeded';
      else if (supersededAvailable > 0) reason = 'only_superseded';
      else reason = search.reason ?? (search.no_match ? 'no_candidates' : 'no_current_decisions');
    }
    return {
      situation: parsed.situation,
      project: {
        filter: parsed.project ?? null,
        label: projectLabel,
        missing: false,
        all_projects: parsed.project === undefined && parsed.allProjects,
      },
      decisions: outDecisions,
      superseded: outSuperseded,
      count: outDecisions.length,
      superseded_count: outSuperseded.length,
      no_match: noMatch,
      reason,
      suggested_queries: noMatch ? search.suggested_queries : [],
      budget_bytes: parsed.budgetBytes,
      bytes,
      truncated,
      scope_policy: 'approved_non_private',
      basis:
        'Search reuses deterministic FTS5 ranking; only approved non-private observations of type=decision are returned; superseded decisions are excluded unless include_superseded=true.',
    };
  }

  decisionJournal(input: DecisionJournalInput = {}): DecisionJournalResult {
    const parsed = parseWithSchema(DecisionJournalInputSchema, input, 'decision journal input');
    const rows = this.repo.listDecisionJournal(this.workspace.id, {
      ...(parsed.ruleId !== undefined ? { ruleId: parsed.ruleId } : {}),
      limit: parsed.limit,
    });
    const events: DecisionJournalView[] = rows.map((row) => ({
      id: row.id,
      ts: row.created_at,
      rule_id: row.rule_id,
      project_id: row.project_id,
      situation_hash: row.situation_hash,
      branch: row.branch,
      outcome: row.outcome,
      session_id: row.session_id,
      actor_id: row.actor_id,
      metadata: parseJsonObject(row.metadata_json),
    }));
    return { events, count: events.length, limit: parsed.limit };
  }

  private relationToView(row: RelationRow): RelationView {
    const source = this.repo.getObservation(this.workspace.id, row.source_observation_id);
    const target = this.repo.getObservation(this.workspace.id, row.target_observation_id);
    return {
      id: row.id,
      source_observation_id: row.source_observation_id,
      target_observation_id: row.target_observation_id,
      source_title: source?.title ?? null,
      target_title: target?.title ?? null,
      relation: row.relation,
      status: row.status,
      judgment_id: row.judgment_id,
      confidence: row.confidence,
      reason: row.reason,
      evidence: row.evidence,
      marked_by: row.marked_by,
      detection_source: row.detection_source,
      score: row.score,
      created_at: row.created_at,
      updated_at: row.updated_at,
    };
  }

  private applyJudgment(
    row: RelationRow,
    relation: RelationRow['relation'],
    confidence: number,
    reasonRaw: string | undefined,
    evidenceRaw: string | undefined,
    now: string,
  ): RelationRow {
    const reason =
      reasonRaw !== undefined ? truncateUtf8(redactText(reasonRaw).value, 1_000).value : row.reason;
    const evidence =
      evidenceRaw !== undefined ? truncateUtf8(redactText(evidenceRaw).value, 4_000).value : row.evidence;
    const updated: RelationRow = {
      ...row,
      relation,
      status: 'judged',
      confidence,
      reason,
      evidence,
      marked_by: this.actor.id,
      updated_at: now,
      judgment_id: row.judgment_id ?? newId('judgment'),
    };
    this.repo.updateRelation(updated);
    this.repo.insertDecisionJournal({
      id: newId('journal'),
      workspace_id: this.workspace.id,
      project_id: null,
      rule_id: null,
      situation_hash: sha256Hex(`${updated.source_observation_id}|${updated.target_observation_id}`),
      branch: 'judge',
      outcome: updated.relation,
      session_id: null,
      actor_id: this.actor.id,
      metadata_json: JSON.stringify({
        relation_id: updated.id,
        judgment_id: updated.judgment_id,
        relation: updated.relation,
        confidence,
        low_confidence: confidence < 0.7,
        suppressed_future_candidates: updated.relation === 'not_conflict',
      }),
      created_at: now,
    });
    this.recordEvent({
      eventType: 'judge',
      entityType: 'relation',
      entityId: updated.id,
      metadata: {
        relation: updated.relation,
        confidence,
        judgment_id: updated.judgment_id,
        low_confidence: confidence < 0.7,
        suppressed_future_candidates: updated.relation === 'not_conflict',
      },
    });
    return updated;
  }

  private judgeResult(row: RelationRow): JudgeResult {
    const mustConfirm = (row.confidence ?? 0) < 0.7;
    return {
      relation: this.relationToView(row),
      must_confirm: mustConfirm,
      guidance: mustConfirm
        ? 'Confianza menor que 0.7: pregunta al usuario antes de actuar sobre esta relación.'
        : null,
      suppressed_future_candidates: row.relation === 'not_conflict',
    };
  }

  judge(input: JudgeInput): JudgeResult {
    const parsed = parseWithSchema(JudgeInputSchema, input, 'judge input');
    return this.withIdempotency('judge', parsed.clientRequestId, () => {
      const now = this.nowIso();
      let relationRow: RelationRow | null = null;
      if (parsed.judgmentId !== undefined) {
        relationRow = this.repo.findRelationByJudgmentId(this.workspace.id, parsed.judgmentId);
        if (!relationRow) {
          throw new MemoriumError(
            'not_found',
            'Judgment not found.',
            'Use a judgment_id returned by memory_save, or pass relation_id / source_id+target_id.',
            { judgment_id: parsed.judgmentId },
          );
        }
      } else if (parsed.relationId !== undefined) {
        relationRow = this.repo.getRelation(this.workspace.id, parsed.relationId);
        if (!relationRow) {
          throw new MemoriumError('not_found', 'Relation not found.', 'Check the relation id.');
        }
      } else {
        if (!parsed.sourceId || !parsed.targetId) {
          throw new MemoriumError(
            'invalid_argument',
            'source_id and target_id are required when judgment_id/relation_id are omitted.',
            'Provide judgment_id or source_id + target_id.',
          );
        }
        const sourceId = this.resolveObservationId(parsed.sourceId);
        const targetId = this.resolveObservationId(parsed.targetId);
        if (sourceId === targetId) {
          throw new MemoriumError('invalid_argument', 'Cannot judge an observation against itself.', 'Use two different observations.');
        }
        const source = this.repo.getObservation(this.workspace.id, sourceId);
        const target = this.repo.getObservation(this.workspace.id, targetId);
        if (!source || !target || source.deleted_at !== null || target.deleted_at !== null) {
          throw new MemoriumError('not_found', 'Observation not found.', 'Both observations must exist and be live.');
        }
        relationRow =
          this.repo.findRelationBetween(this.workspace.id, sourceId, targetId) ?? {
            id: newId('relation'),
            workspace_id: this.workspace.id,
            source_observation_id: sourceId,
            target_observation_id: targetId,
            relation: parsed.relation,
            status: 'pending',
            confidence: null,
            reason: null,
            evidence: null,
            marked_by: null,
            created_at: now,
            updated_at: now,
            judgment_id: newId('judgment'),
            detection_source: 'manual',
            score: null,
          };
        if (!this.repo.getRelation(this.workspace.id, relationRow.id)) {
          this.repo.insertRelation(relationRow);
        }
      }
      const updated = this.applyJudgment(
        relationRow,
        parsed.relation,
        parsed.confidence,
        parsed.reason,
        parsed.evidence,
        now,
      );
      return this.judgeResult(updated);
    });
  }

  compare(input: CompareInput): JudgeResult {
    const parsed = parseWithSchema(CompareInputSchema, input, 'compare input');
    return this.withIdempotency('compare', parsed.clientRequestId, () => {
      const sourceId = this.resolveObservationId(parsed.sourceId);
      const targetId = this.resolveObservationId(parsed.targetId);
      if (sourceId === targetId) {
        throw new MemoriumError('invalid_argument', 'Cannot compare an observation with itself.', 'Use two different observations.');
      }
      const source = this.repo.getObservation(this.workspace.id, sourceId);
      const target = this.repo.getObservation(this.workspace.id, targetId);
      if (!source || !target || source.deleted_at !== null || target.deleted_at !== null) {
        throw new MemoriumError('not_found', 'Observation not found.', 'Both observations must exist and be live.');
      }
      this.assertProjectAllowedById(source.project_id);
      this.assertProjectAllowedById(target.project_id);
      const now = this.nowIso();
      let row = this.repo.findRelationBetween(this.workspace.id, sourceId, targetId);
      if (!row) {
        row = {
          id: newId('relation'),
          workspace_id: this.workspace.id,
          source_observation_id: sourceId,
          target_observation_id: targetId,
          relation: parsed.relation,
          status: 'pending',
          confidence: null,
          reason: null,
          evidence: null,
          marked_by: null,
          created_at: now,
          updated_at: now,
          judgment_id: newId('judgment'),
          detection_source: 'manual',
          score: null,
        };
        this.repo.insertRelation(row);
      }
      const updated = this.applyJudgment(
        row,
        parsed.relation,
        parsed.confidence,
        parsed.reason,
        parsed.evidence,
        now,
      );
      return this.judgeResult(updated);
    });
  }

  listConflicts(input: ConflictsListInput = {}): ConflictsResult {
    const parsed = parseWithSchema(ConflictsListInputSchema, input, 'conflicts list input');
    let projectId: string | null | undefined;
    if (parsed.allProjects) projectId = undefined;
    else {
      const resolved = this.resolveProjectInternal({
        project: parsed.project,
        cwd: parsed.cwd,
        envProject: this.env.MEMORIUM_PROJECT,
      });
      projectId = resolved.project?.id ?? null;
    }
    const all = this.repo.listRelations(this.workspace.id);
    const filtered = all.filter((row) => {
      if (!parsed.includeNotConflict) {
        if (row.relation === 'not_conflict') return false;
        const relevant =
          row.status === 'pending' ||
          row.relation === 'conflicts_with' ||
          row.relation === 'supersedes';
        if (!relevant) return false;
      }
      if (projectId !== undefined && projectId !== null) {
        const source = this.repo.getObservation(this.workspace.id, row.source_observation_id);
        const target = this.repo.getObservation(this.workspace.id, row.target_observation_id);
        if (source?.project_id !== projectId && target?.project_id !== projectId) return false;
      }
      return true;
    });
    const sorted = filtered
      .sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at) || a.id.localeCompare(b.id))
      .slice(0, parsed.limit);
    const relations = sorted.map((row) => this.relationToView(row));
    const pending = relations.filter((row) => row.status === 'pending').length;
    const judgedConflicts = relations.filter(
      (row) => row.status === 'judged' && row.relation === 'conflicts_with',
    ).length;
    return { relations, count: relations.length, pending, judged_conflicts: judgedConflicts };
  }

  private buildConsolidationPlan(input: {
    source: ObservationRow;
    target: ObservationRow;
    title: string;
    content: string;
    tags: string[];
    reason: string | null;
  }): { preview: ConsolidationPreview; fingerprint: string } {
    const preview: ConsolidationPreview = {
      source_id: input.source.id,
      target_id: input.target.id,
      source_revision: input.source.revision,
      target_revision: input.target.revision,
      source_owner: input.source.author_id,
      target_owner: input.target.author_id,
      target_after: {
        title: input.title,
        content_bytes: Buffer.byteLength(input.content, 'utf8'),
        content_hash: contentHash(input.content),
        tags: input.tags,
      },
      source_after: { status: 'archived', archived: true },
      relation: 'supersedes',
      archive_source: true,
      expires_with_revision_or_owner_change: true,
    };
    const fingerprint = consolidationFingerprint({
      sourceId: input.source.id,
      targetId: input.target.id,
      sourceRevision: input.source.revision,
      targetRevision: input.target.revision,
      sourceOwner: input.source.author_id,
      targetOwner: input.target.author_id,
      title: input.title,
      content: input.content,
      tags: input.tags,
      action: 'consolidate_supersede',
    });
    return { preview, fingerprint };
  }

  private persistConsolidationPreview(
    input: {
      source: ObservationRow;
      target: ObservationRow;
      title: string;
      content: string;
      tags: string[];
      reason: string | null;
      fingerprint: string;
      preview: ConsolidationPreview;
    },
    now: string,
  ): MemoryConsolidationRow {
    const row: MemoryConsolidationRow = {
      id: newId('consolidation'),
      workspace_id: this.workspace.id,
      project_id: input.target.project_id,
      source_observation_id: input.source.id,
      target_observation_id: input.target.id,
      plan_json: JSON.stringify({
        preview: input.preview,
        title: input.title,
        content: input.content,
        tags: input.tags,
        reason: input.reason,
        action: 'consolidate_supersede',
      }),
      fingerprint: input.fingerprint,
      status: 'planned',
      owner_source: input.source.author_id,
      owner_target: input.target.author_id,
      source_revision: input.source.revision,
      target_revision: input.target.revision,
      actor_id: this.actor.id,
      created_at: now,
      confirmed_at: null,
      completed_at: null,
    };
    this.repo.insertConsolidation(row);
    return row;
  }

  consolidate(input: ConsolidateInput): ConsolidationResult {
    const parsed = parseWithSchema(ConsolidateInputSchema, input, 'consolidate input');
    return this.withIdempotency('consolidate', parsed.clientRequestId, () => {
      const settings = this.settings;
      const now = this.nowIso();
      const sourceId = this.resolveObservationId(parsed.sourceId);
      const targetId = this.resolveObservationId(parsed.targetId);
      if (sourceId === targetId) {
        throw new MemoriumError('invalid_argument', 'Cannot consolidate an observation with itself.', 'Choose two different observations.');
      }
      const source = this.repo.getObservation(this.workspace.id, sourceId);
      const target = this.repo.getObservation(this.workspace.id, targetId);
      if (!source || !target || source.deleted_at !== null || target.deleted_at !== null) {
        throw new MemoriumError('not_found', 'Observation not found.', 'Both observations must exist and be live.');
      }
      this.assertProjectAllowedById(source.project_id);
      this.assertProjectAllowedById(target.project_id);
      if (this.strictPrivacy) {
        const scan = scanPrivacyText([
          ...(parsed.title !== undefined ? [{ field: 'title', value: parsed.title }] : []),
          ...(parsed.content !== undefined ? [{ field: 'content', value: parsed.content }] : []),
        ]);
        if (scan.blocked) {
          throw privacyBlockedError(scan, 'Remove secrets from the consolidation payload.');
        }
      }
      const limits = {
        maxTitleBytes: settings.max_title_bytes,
        maxContentBytes: settings.max_observation_bytes,
      };
      const title = parsed.title !== undefined
        ? applyCaptureLimits({ title: parsed.title, content: parsed.content ?? target.content, limits }).title
        : target.title;
      const content = parsed.content !== undefined
        ? applyCaptureLimits({ title: parsed.title ?? target.title, content: parsed.content, limits }).content
        : target.content;
      const existingTags = target.tags ? target.tags.split(' ').filter(Boolean) : [];
      const sourceTags = source.tags ? source.tags.split(' ').filter(Boolean) : [];
      const tags = mergeTagLists(
        existingTags,
        [...sourceTags, ...(parsed.tags ?? [])],
        settings.max_tags_per_observation,
      );
      const reason =
        parsed.reason !== undefined ? truncateUtf8(redactText(parsed.reason).value, 500).value : 'memory_consolidate';
      const { preview, fingerprint } = this.buildConsolidationPlan({
        source,
        target,
        title,
        content,
        tags,
        reason,
      });

      if (!parsed.confirm) {
        const planned = this.persistConsolidationPreview(
          { source, target, title, content, tags, reason, fingerprint, preview },
          now,
        );
        this.recordEvent({
          eventType: 'consolidate_preview',
          projectId: target.project_id,
          entityType: 'observation',
          entityId: target.id,
          metadata: { consolidation_id: planned.id, source_id: source.id, target_id: target.id, fingerprint },
        });
        return {
          confirmed: false,
          wrote: false,
          stale: false,
          already_completed: false,
          uncertain: false,
          consolidation_id: planned.id,
          fingerprint,
          preview,
          target: null,
          source: null,
          reason: 'preview_only',
        };
      }

      if (parsed.fingerprint === undefined) {
        throw new MemoriumError(
          'invalid_argument',
          'confirm=true requires the fingerprint from a previous preview.',
          'Call preview first and repeat the plan arguments plus fingerprint.',
        );
      }
      if (
        parsed.title === undefined &&
        parsed.content === undefined &&
        parsed.tags === undefined &&
        parsed.reason === undefined
      ) {
        // Confirmation must repeat the same plan arguments; fingerprint covers them, so mismatch yields new preview.
      }
      const recorded = this.repo.findConsolidationByFingerprint(this.workspace.id, parsed.fingerprint);
      const staleResult = (staleReason: string): ConsolidationResult => {
        const fresh = this.persistConsolidationPreview(
          { source, target, title, content, tags, reason, fingerprint, preview },
          now,
        );
        return {
          confirmed: false,
          wrote: false,
          stale: true,
          already_completed: false,
          uncertain: false,
          consolidation_id: fresh.id,
          fingerprint,
          preview,
          target: null,
          source: null,
          reason: staleReason,
        };
      };
      if (!recorded) return staleResult('fingerprint_not_found');
      if (recorded.status === 'completed') {
        return {
          confirmed: true,
          wrote: false,
          stale: false,
          already_completed: true,
          uncertain: false,
          consolidation_id: recorded.id,
          fingerprint: recorded.fingerprint,
          preview,
          target: this.toView(target, now),
          source: this.toView(source, now),
          reason: 'already_completed',
        };
      }
      if (recorded.status === 'failed_uncertain') {
        throw new MemoriumError(
          'unavailable',
          'A previous consolidation write ended in an uncertain state and will not be retried automatically.',
          'Inspect the database and create a fresh preview before confirming again.',
          { consolidation_id: recorded.id, uncertain: true },
        );
      }
      if (
        recorded.source_observation_id !== source.id ||
        recorded.target_observation_id !== target.id ||
        recorded.fingerprint !== parsed.fingerprint ||
        recorded.owner_source !== source.author_id ||
        recorded.owner_target !== target.author_id ||
        recorded.source_revision !== source.revision ||
        recorded.target_revision !== target.revision ||
        recorded.fingerprint !== fingerprint
      ) {
        return staleResult('fingerprint_or_owner_or_revision_changed');
      }
      const storedPlan = parseJsonObject(recorded.plan_json);
      if (
        storedPlan.title !== title ||
        storedPlan.content !== content ||
        JSON.stringify(storedPlan.tags) !== JSON.stringify(tags)
      ) {
        return staleResult('arguments_changed');
      }
      let updatedConsolidation = recorded;
      try {
        const tx = this.repo.transaction(() => {
          const currentTarget = this.repo.getObservation(this.workspace.id, target.id);
          if (!currentTarget || currentTarget.deleted_at !== null || currentTarget.revision !== target.revision) {
            throw new MemoriumError(
              'revision_conflict',
              'Target observation changed during consolidation.',
              'Create a new preview.',
            );
          }
          const targetContentChanged = title !== currentTarget.title || content !== currentTarget.content;
          if (targetContentChanged) {
            this.repo.insertObservationVersion({
              observation_id: currentTarget.id,
              revision: currentTarget.revision_count,
              title: currentTarget.title,
              content: currentTarget.content,
              changed_by: this.actor.id,
              change_reason: reason,
              created_at: now,
            });
          }
          const nextTarget: ObservationRow = {
            ...currentTarget,
            title,
            content,
            content_hash: contentHash(content),
            norm_hash: normHash(title, content),
            revision: currentTarget.revision + 1,
            revision_count: targetContentChanged
              ? currentTarget.revision_count + 1
              : currentTarget.revision_count,
            last_seen_at: now,
            last_confirmed_at: now,
            review_after: targetContentChanged
              ? this.reviewAfterFor(currentTarget.type, now, settings)
              : currentTarget.review_after,
            updated_at: now,
          };
          this.repo.updateObservation(nextTarget);
          this.repo.setObservationTags(this.workspace.id, nextTarget.id, tags, now);
          const nextSource: ObservationRow = {
            ...source,
            status: 'archived',
            revision: source.revision + 1,
            updated_at: now,
          };
          this.repo.updateObservation(nextSource);
          let relation = this.repo.findRelationBetween(this.workspace.id, target.id, source.id);
          if (relation) {
            relation = {
              ...relation,
              source_observation_id: target.id,
              target_observation_id: source.id,
              relation: 'supersedes',
              status: 'judged',
              confidence: 1,
              reason,
              evidence: `memory_consolidate:${recorded.id}`,
              marked_by: this.actor.id,
              updated_at: now,
              judgment_id: relation.judgment_id ?? newId('judgment'),
            };
            this.repo.updateRelation(relation);
          } else {
            this.repo.insertRelation({
              id: newId('relation'),
              workspace_id: this.workspace.id,
              source_observation_id: target.id,
              target_observation_id: source.id,
              relation: 'supersedes',
              status: 'judged',
              confidence: 1,
              reason,
              evidence: `memory_consolidate:${recorded.id}`,
              marked_by: this.actor.id,
              created_at: now,
              updated_at: now,
              judgment_id: newId('judgment'),
              detection_source: 'consolidation',
              score: 1,
            });
          }
          updatedConsolidation = {
            ...recorded,
            status: 'completed',
            confirmed_at: now,
            completed_at: now,
          };
          this.repo.updateConsolidation(updatedConsolidation);
          return {
            target: this.repo.getObservation(this.workspace.id, target.id) ?? nextTarget,
            source: this.repo.getObservation(this.workspace.id, source.id) ?? nextSource,
          };
        });
        this.recordAudit('consolidation.confirm', 'observation', target.id, {
          consolidation_id: recorded.id,
          source_id: source.id,
          target_id: target.id,
          fingerprint,
        });
        this.recordEvent({
          eventType: 'consolidate',
          projectId: target.project_id,
          entityType: 'observation',
          entityId: target.id,
          metadata: {
            consolidation_id: recorded.id,
            source_id: source.id,
            target_id: target.id,
            fingerprint,
          },
        });
        return {
          confirmed: true,
          wrote: true,
          stale: false,
          already_completed: false,
          uncertain: false,
          consolidation_id: recorded.id,
          fingerprint,
          preview,
          target: this.toView(tx.target, now),
          source: this.toView(tx.source, now),
          reason: 'consolidated',
        };
      } catch (error) {
        try {
          const uncertain: MemoryConsolidationRow = {
            ...recorded,
            status: 'failed_uncertain',
          };
          this.repo.updateConsolidation(uncertain);
        } catch {
          // The write outcome remains uncertain and will not be retried automatically.
        }
        throw new MemoriumError(
          'unavailable',
          'Consolidation write ended in an uncertain state; it will not be retried automatically.',
          'Inspect the database and create a fresh preview before confirming again.',
          {
            consolidation_id: recorded.id,
            uncertain: true,
            cause: error instanceof MemoriumError ? error.code : 'database_error',
          },
        );
      }
    });
  }

  embeddingsStatus(input: { project?: string; cwd?: string; allProjects?: boolean } = {}): EmbeddingStatus {
    const settings = this.settings;
    const config = this.embeddingConfig();
    let projectId: string | undefined;
    if (input.allProjects) projectId = undefined;
    else if (input.project !== undefined || input.cwd !== undefined) {
      const resolved = this.resolveProjectInternal({
        project: input.project,
        cwd: input.cwd,
        envProject: this.env.MEMORIUM_PROJECT,
      });
      projectId = resolved.project?.id;
    }
    const eligible = this.repo
      .queryObservations(
        {
          workspaceId: this.workspace.id,
          projectId,
          scopes: ['project', 'team', 'global'],
          statuses: ['approved'],
        },
        {},
      )
      .filter((row) => row.scope !== 'private');
    const stored = config.model
      ? this.repo.listObservationEmbeddings(this.workspace.id, config.model)
      : [];
    const eligibleById = new Map(eligible.map((row) => [row.id, row]));
    const storedById = new Map(stored.map((row) => [row.observation_id, row]));
    let missing = 0;
    let stale = 0;
    for (const row of eligible) {
      const embedding = storedById.get(row.id);
      if (!embedding) {
        missing += 1;
      } else if (embedding.content_hash !== row.content_hash) {
        stale += 1;
        missing += 1;
      }
    }
    let orphaned = 0;
    for (const embedding of stored) {
      const row = eligibleById.get(embedding.observation_id);
      if (!row || embedding.content_hash !== row.content_hash) orphaned += 1;
    }
    return {
      enabled: config.enabled,
      provider: config.provider,
      model: config.model,
      base_url_configured: config.baseUrl.length > 0,
      reason: config.reason,
      stored_vectors: stored.length,
      eligible_observations: eligible.length,
      missing_vectors: missing,
      stale_vectors: stale + orphaned,
      storage: 'in_process_cosine',
      min_cosine: settings.hybrid_min_cosine,
    };
  }

  async embeddingsReindex(input: EmbeddingsReindexInput = {}): Promise<EmbeddingsReindexResult> {
    const parsed = parseWithSchema(EmbeddingsReindexInputSchema, input, 'embeddings reindex input');
    const config = this.embeddingConfig();
    const now = this.nowIso();
    let projectId: string | undefined;
    if (!parsed.allProjects && (parsed.project !== undefined || parsed.cwd !== undefined)) {
      const resolved = this.resolveProjectInternal({
        project: parsed.project,
        cwd: parsed.cwd,
        envProject: this.env.MEMORIUM_PROJECT,
      });
      projectId = resolved.project?.id;
    }
    const rows = this.repo.queryObservations(
      {
        workspaceId: this.workspace.id,
        projectId,
        scopes: ['project', 'team', 'global'],
        statuses: ['approved'],
      },
      {},
    );
    const privateCount = this.repo.countObservations({
      workspaceId: this.workspace.id,
      projectId,
      scopes: ['private'],
      statuses: ['approved'],
    });
    let indexed = 0;
    let unchanged = 0;
    let failed = false;
    let errorCode: string | null = null;
    if (config.enabled) {
      for (const row of rows) {
        if (row.scope === 'private') continue;
        const existing = this.repo.getObservationEmbedding(this.workspace.id, row.id, config.model);
        if (!parsed.force && existing && existing.content_hash === row.content_hash) {
          unchanged += 1;
          continue;
        }
        try {
          const changed = await this.ensureEmbeddingForRow(config, row, now, parsed.force);
          if (changed) indexed += 1;
          else unchanged += 1;
        } catch (error) {
          failed = true;
          errorCode = error instanceof MemoriumError ? error.code : 'unavailable';
          break;
        }
      }
      if (projectId === undefined && !failed && config.model) {
        this.repo.deleteObservationEmbeddingsExcept(
          this.workspace.id,
          config.model,
          rows.map((row) => row.id),
        );
      }
    }
    this.recordEvent({
      eventType: 'embeddings_reindex',
      projectId: projectId ?? null,
      metadata: {
        enabled: config.enabled,
        provider: config.provider,
        model: config.model,
        indexed,
        unchanged,
        skipped_private: privateCount,
        failed,
        error_code: errorCode,
      },
    });
    return {
      status: this.embeddingsStatus({
        ...(projectId !== undefined ? { project: undefined } : {}),
        allProjects: projectId === undefined,
      }),
      indexed,
      unchanged,
      skipped_private: privateCount,
      failed,
      error_code: errorCode,
    };
  }

  private vaultError(error: unknown, action: string): MemoriumError {
    if (error instanceof MemoriumError) return error;
    const message = error instanceof Error ? error.message : 'unknown error';
    if (/outside|escapes|traversal|Symlink|symlink/i.test(message)) {
      return new MemoriumError(
        'scope_forbidden',
        `Obsidian ${action} rejected a path outside the managed namespace.`,
        'Only paths inside {vault}/memorium/ are managed; paths outside are never touched.',
        { boundary: 'memorium_namespace' },
      );
    }
    return new MemoriumError(
      'invalid_argument',
      `Obsidian ${action} failed: ${message}`,
      'Check that the vault directory exists and is a local directory; Memorium never modifies files outside its namespace.',
    );
  }

  obsidianExport(input: ObsidianExportInput): ObsidianExportServiceResult {
    const parsed = parseWithSchema(ObsidianExportInputSchema, input, 'obsidian export input');
    return this.withIdempotency('obsidian_export', undefined, () => {
      const settings = this.settings;
      const now = this.nowIso();
      let projectId: string | null = null;
      if (parsed.project !== undefined || parsed.cwd !== undefined) {
        const resolved = this.resolveProjectInternal({
          project: parsed.project,
          cwd: parsed.cwd,
          envProject: this.env.MEMORIUM_PROJECT,
        });
        if (!resolved.project) {
          throw new MemoriumError(
            'not_found',
            'Project not found for Obsidian export.',
            'List projects or omit --project to export all workspace projects.',
          );
        }
        projectId = resolved.project.id;
      }
      const actors = new Map(this.repo.listActors(this.workspace.id).map((actor) => [actor.id, actor.display_name]));
      const statuses: ObservationStatus[] = parsed.includeArchived
        ? ['approved', 'archived']
        : ['approved'];
      const obsRows = this.repo
        .queryObservations(
          {
            workspaceId: this.workspace.id,
            projectId: projectId ?? undefined,
            scopes: ['project', 'team', 'global'],
            statuses,
          },
          { orderBy: 'created_asc' },
        )
        .filter((row) => !(row.scope === 'global' && !settings.global_sharing_enabled));
      const skillRows = this.repo
        .listSkills(this.workspace.id)
        .filter((row) => {
          if (row.deleted_at !== null || row.status !== 'approved') return false;
          if (row.scope === 'private') return false;
          if (row.scope === 'global' && !settings.global_sharing_enabled) return false;
          if (projectId !== null && row.project_id !== null && row.project_id !== projectId) return false;
          return true;
        });
      const notes: ObsidianNoteInput[] = [];
      for (const row of obsRows) {
        const project = this.projectName(row.project_id);
        notes.push({
          id: row.id,
          kind: 'observation',
          title: truncateUtf8(redactText(row.title).value, 200).value,
          body: redactText(row.content).value,
          project,
          projectSlug: slugifyPath(project),
          scope: row.scope,
          type: row.type,
          topicKey: row.topic_key,
          sessionId: row.session_id,
          tags: row.tags ? row.tags.split(' ').filter(Boolean) : [],
          author: actors.get(row.author_id) ?? row.author_id,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
          version: row.revision,
        });
      }
      for (const row of skillRows) {
        const project = row.project_id ? this.projectName(row.project_id) : null;
        const freshness = computeSkillFreshness(
          parseFreshnessJson(row.freshness_json),
          row.updated_at,
          now,
          settings,
        );
        const arrays = parseSkillArrays(row);
        notes.push({
          id: row.id,
          kind: 'skill',
          title: truncateUtf8(redactText(row.name).value, 200).value,
          body: redactText(row.summary || row.name).value,
          project,
          projectSlug: project ? slugifyPath(project) : 'global',
          scope: row.scope,
          type: 'skill',
          topicKey: null,
          sessionId: null,
          tags: arrays.tags,
          author: actors.get(row.author_id) ?? row.author_id,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
          version: row.version,
          slug: row.slug,
          skill: {
            trigger: row.trigger_text,
            steps: arrays.steps,
            checks: arrays.checks,
            why: row.why_text,
            needs_refresh: freshness.needs_refresh,
            oldest_block: freshness.oldest_block,
          },
        });
      }
      let exported: ObsidianExportResult;
      try {
        exported = exportObsidianVault({
          vaultPath: parsed.vaultPath,
          workspaceSlug: this.workspace.slug,
          notes,
          graphConfig: parsed.graphConfig,
          onHumanEdit: parsed.onHumanEdit,
          now,
        });
      } catch (error) {
        throw this.vaultError(error, 'export');
      }
      this.recordEvent({
        eventType: 'obsidian_export',
        projectId,
        metadata: {
          notes: notes.length,
          observations: obsRows.length,
          skills: skillRows.length,
          files_written: exported.files_written,
          files_updated: exported.files_updated,
          files_unchanged: exported.files_unchanged,
          files_deleted: exported.files_deleted,
          skipped_human_edited: exported.skipped_human_edited.length,
          skipped_foreign: exported.skipped_foreign.length,
          graph_config: exported.graph_config,
        },
      });
      if (this.sharedTransport) {
        this.recordAudit('obsidian.export', 'workspace', this.workspace.id, {
          notes: notes.length,
          files_written: exported.files_written,
          files_updated: exported.files_updated,
          files_deleted: exported.files_deleted,
        });
      }
      return {
        ...exported,
        notes: notes.length,
        observations: obsRows.length,
        skills: skillRows.length,
        embeddings_not_exported: true,
      };
    });
  }

  obsidianIndex(input: ObsidianIndexInput): ObsidianIndexResult {
    const parsed = parseWithSchema(ObsidianIndexInputSchema, input, 'obsidian index input');
    const now = this.nowIso();
    let scan: ObsidianIndexScanResult;
    try {
      scan = scanVaultIndex({
        vaultPath: parsed.vaultPath,
        includeGlobs: parsed.includeGlobs,
        excludeGlobs: parsed.excludeGlobs,
        maxFileBytes: parsed.maxFileBytes,
        maxFiles: parsed.maxFiles,
        includePrivate: parsed.includePrivate,
      });
    } catch (error) {
      throw this.vaultError(error, 'index');
    }
    const existing = new Map(
      this.repo.listVaultIndexEntries(this.workspace.id).map((entry) => [entry.path, entry]),
    );
    const seen = new Set<string>();
    let indexed = 0;
    let unchanged = 0;
    for (const file of scan.files) {
      seen.add(file.path);
      const previous = existing.get(file.path);
      if (
        previous &&
        previous.content_hash === file.content_hash &&
        previous.mtime_ms === file.mtime_ms &&
        previous.size_bytes === file.size_bytes
      ) {
        unchanged += 1;
        continue;
      }
      this.repo.upsertVaultIndexEntry({
        workspace_id: this.workspace.id,
        path: file.path,
        content_hash: file.content_hash,
        mtime_ms: file.mtime_ms,
        size_bytes: file.size_bytes,
        frontmatter_json: JSON.stringify(file.frontmatter),
        headings_json: JSON.stringify(file.headings),
        wikilinks_json: JSON.stringify(file.wikilinks),
        content_text: file.content,
        indexed_at: now,
      });
      indexed += 1;
    }
    let removed = 0;
    for (const pathKey of existing.keys()) {
      if (seen.has(pathKey)) continue;
      this.repo.deleteVaultIndexEntry(this.workspace.id, pathKey);
      removed += 1;
    }
    const rootHash = sha256Hex(path.resolve(parsed.vaultPath)).slice(0, 32);
    this.repo.replaceVaultIndexState({
      workspace_id: this.workspace.id,
      root_hash: rootHash,
      last_scan_at: now,
      entry_count: scan.files.length,
      excluded_count: scan.excluded.length,
      skipped_count: scan.skipped.length,
    });
    const citations = scan.files.flatMap((file) => file.citations.slice(0, 3)).slice(0, 200);
    this.recordEvent({
      eventType: 'vault_index',
      metadata: {
        indexed,
        unchanged,
        removed,
        excluded: scan.excluded.length,
        skipped: scan.skipped.length,
        entries: scan.files.length,
        root_hash: rootHash,
      },
    });
    return {
      indexed,
      unchanged,
      removed,
      excluded: scan.excluded.length,
      skipped: scan.skipped.length,
      entries: scan.files.length,
      citations,
      skipped_details: scan.skipped,
      state: { root_hash: rootHash, last_scan_at: now, entry_count: scan.files.length },
    };
  }

  obsidianSearch(input: ObsidianSearchInput): ObsidianSearchResult {
    const parsed = parseWithSchema(ObsidianSearchInputSchema, input, 'obsidian search input');
    const started = performance.now();
    const entries: VaultIndexEntryRow[] = this.repo.listVaultIndexEntries(this.workspace.id);
    const prepared = prepareQuery(parsed.query);
    const terms = prepared.normalizedTerms.filter((term) => term.length > 0);
    const queryHash = sha256Hex(normalizeForHash(parsed.query));
    const results: ObsidianSearchItem[] = [];
    if (terms.length > 0) {
      for (const entry of entries) {
        const frontmatter = parseJsonObject(entry.frontmatter_json);
        if (
          this.sharedTransport &&
          !this.isApproverPrincipal &&
          (frontmatter.private === true || frontmatter.scope === 'private' || frontmatter.visibility === 'private')
        ) {
          continue;
        }
        const headings = parseJsonArray<{ level: number; text: string; anchor: string }>(
          entry.headings_json,
        );
        const wikilinks = parseJsonArray<string>(entry.wikilinks_json);
        const title =
          typeof frontmatter.title === 'string'
            ? frontmatter.title
            : headings[0]?.text ?? entry.path;
        const haystack = normalizeForMatch(
          `${entry.path} ${entry.content_text} ${headings.map((heading) => heading.text).join(' ')}`,
        );
        let coverage = 0;
        let occurrences = 0;
        for (const term of terms) {
          const count = haystack.split(term).length - 1;
          if (count > 0) {
            coverage += 1;
            occurrences += count;
          }
        }
        if (coverage === 0) continue;
        let anchor = 'note';
        const matchingHeading = headings.find((heading) =>
          terms.some((term) => normalizeForMatch(heading.text).includes(term)),
        );
        if (matchingHeading) anchor = matchingHeading.anchor;
        else if (headings[0]) anchor = headings[0].anchor;
        const position = haystack.indexOf(terms[0] ?? '');
        const snippetSource =
          position >= 0
            ? entry.content_text.slice(Math.max(0, position - 60), position + 180)
            : entry.content_text.slice(0, 240);
        results.push({
          path: entry.path,
          title,
          citation: vaultCitation(entry.path, anchor),
          snippet: redactText(makeSnippet(snippetSource, 220)).value,
          headings,
          wikilinks,
          score: Number((coverage * 10 + Math.log(1 + occurrences)).toFixed(4)),
        });
      }
    }
    results.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
    const limited = results.slice(0, parsed.limit);
    this.recordEvent({
      eventType: 'vault_search',
      queryHash,
      latencyMs: performance.now() - started,
      metadata: {
        result_count: limited.length,
        terms: terms.length,
        no_match: limited.length === 0,
      },
    });
    return { results: limited, count: limited.length, query: parsed.query };
  }

  obsidianWriteback(input: ObsidianWritebackInput): ObsidianWritebackResult {
    const parsed = parseWithSchema(ObsidianWritebackInputSchema, input, 'obsidian writeback input');
    const now = this.nowIso();
    const settings = this.settings;
    let note;
    try {
      note = resolveManagedNote(parsed.vaultPath, parsed.notePath);
    } catch (error) {
      throw this.vaultError(error, 'writeback');
    }
    if (!note.managed) {
      return {
        status: 'ignored',
        wrote_note: false,
        observation_id: null,
        queue_id: null,
        note_path: note.relPath,
        managed: false,
        hash_matches: false,
        reason: 'not_managed',
        approval_id: null,
      };
    }
    if (note.hashMatches) {
      return {
        status: 'unchanged',
        wrote_note: false,
        observation_id:
          typeof note.frontmatter.id === 'string' && isFullId(note.frontmatter.id, 'observation')
            ? note.frontmatter.id
            : null,
        queue_id: null,
        note_path: note.relPath,
        managed: true,
        hash_matches: true,
        reason: 'managed_hash_matches',
        approval_id: null,
      };
    }
    const headingMatch = /^#\s+(.+)$/m.exec(note.body);
    const titleFromNote = headingMatch?.[1]?.trim() ?? 'Nota gestionada editada en Obsidian';
    if (this.strictPrivacy) {
      const scan = scanPrivacyText([
        { field: 'title', value: titleFromNote },
        { field: 'content', value: note.body },
      ]);
      if (scan.blocked) {
        throw privacyBlockedError(
          scan,
          'The edited note contains secrets/private blocks; redact it before syncing it into Memorium.',
        );
      }
    }
    const limited = applyCaptureLimits({
      title: titleFromNote,
      content: note.body,
      limits: {
        maxTitleBytes: settings.max_title_bytes,
        maxContentBytes: settings.max_observation_bytes,
      },
    });
    const rawId = typeof note.frontmatter.id === 'string' ? note.frontmatter.id : null;
    const existing =
      rawId !== null && isFullId(rawId, 'observation')
        ? this.repo.getObservation(this.workspace.id, rawId)
        : null;
    let observationId: string | null = null;
    let approvalId: string | null = null;
    if (existing && existing.deleted_at === null) {
      if (existing.scope === 'private' && this.sharedTransport && !settings.shared_transport_allow_private) {
        throw new MemoriumError(
          'scope_forbidden',
          'Private observations cannot receive writeback on shared transport.',
          'Keep private notes local.',
          { scope: 'private' },
        );
      }
      const status: ObservationStatus = existing.scope === 'private' ? 'approved' : 'draft';
      const next: ObservationRow = {
        ...existing,
        title: limited.title,
        content: limited.content,
        content_hash: contentHash(limited.content),
        norm_hash: normHash(limited.title, limited.content),
        status,
        revision: existing.revision + 1,
        revision_count: existing.revision_count + 1,
        last_seen_at: now,
        updated_at: now,
        truncation_json: JSON.stringify(limited.truncation),
      };
      this.repo.transaction(() => {
        this.repo.insertObservationVersion({
          observation_id: existing.id,
          revision: existing.revision_count,
          title: existing.title,
          content: existing.content,
          changed_by: this.actor.id,
          change_reason: `obsidian_writeback:${parsed.reason ?? 'human_edit'}`,
          created_at: now,
        });
        this.repo.updateObservation(next);
        if (status === 'draft') {
          const approval = ensurePendingApproval(this.repo, {
            workspaceId: this.workspace.id,
            entityType: 'observation',
            entityId: existing.id,
            requestedBy: this.actor.id,
            action: 'approve_observation',
            payload: { scope: existing.scope, project_id: existing.project_id, source: 'obsidian_writeback' },
            now,
          });
          approvalId = approval.id;
        }
      });
      observationId = existing.id;
    }
    const queueId = newId('writeback');
    this.repo.insertVaultWriteback({
      id: queueId,
      workspace_id: this.workspace.id,
      note_path: note.relPath,
      observation_id: observationId,
      status: 'pending_review',
      payload_json: JSON.stringify({
        title: limited.title,
        content_hash: contentHash(limited.content),
        note_hash: note.actualHash,
        declared_hash: note.declaredHash,
        reason: parsed.reason ?? 'human_edit',
      }),
      created_at: now,
      processed_at: null,
    });
    this.recordEvent({
      eventType: 'vault_writeback',
      entityType: 'vault_writeback',
      entityId: queueId,
      metadata: {
        status: observationId ? 'pending_review' : 'queued',
        observation_id: observationId,
        note_path_hash: sha256Hex(note.relPath).slice(0, 16),
        human_edited: true,
        approval_required: approvalId !== null,
      },
    });
    return {
      status: observationId ? 'pending_review' : 'queued',
      wrote_note: false,
      observation_id: observationId,
      queue_id: queueId,
      note_path: note.relPath,
      managed: true,
      hash_matches: false,
      reason: 'human_edited_note_queued_as_draft_revision',
      approval_id: approvalId,
    };
  }

  obsidianStatus(input: ObsidianStatusInput = {}): ObsidianStatusResult {
    const parsed = parseWithSchema(ObsidianStatusInputSchema, input, 'obsidian status input');
    let namespacePresent = false;
    let syncStateEntries: number | null = null;
    let graphConfigPresent = false;
    if (parsed.vaultPath) {
      try {
        const resolvedVault = path.resolve(parsed.vaultPath);
        const namespace = path.join(resolvedVault, OBSIDIAN_NAMESPACE);
        namespacePresent = fs.existsSync(namespace) && fs.statSync(namespace).isDirectory();
        if (namespacePresent) {
          graphConfigPresent = fs.existsSync(path.join(namespace, 'graph-config.json'));
          const statePath = path.join(namespace, '.sync-state.json');
          if (fs.existsSync(statePath)) {
            const raw = JSON.parse(fs.readFileSync(statePath, 'utf8')) as unknown;
            const record = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
            if (record.entries && typeof record.entries === 'object' && !Array.isArray(record.entries)) {
              syncStateEntries = Object.keys(record.entries as Record<string, unknown>).length;
            }
          }
        }
      } catch {
        namespacePresent = false;
      }
    }
    const state = this.repo.getVaultIndexState(this.workspace.id);
    const pending = this.repo.listVaultWritebacks(this.workspace.id, { status: 'pending_review', limit: 1000 });
    return {
      vault_path_configured: Boolean(parsed.vaultPath),
      namespace_present: namespacePresent,
      sync_state_entries: syncStateEntries,
      graph_config_present: graphConfigPresent,
      index: state
        ? {
            root_hash: state.root_hash,
            last_scan_at: state.last_scan_at,
            entry_count: state.entry_count,
            excluded_count: state.excluded_count,
            skipped_count: state.skipped_count,
          }
        : null,
      pending_writebacks: pending.length,
    };
  }

  exportData(input: ExportInput = {}): ExportPayloadV2 {
    const parsed = parseWithSchema(ExportInputSchema, input, 'export input');
    const started = performance.now();
    const now = this.nowIso();
    const settings = this.settings;

    if (parsed.scope === 'private') {
      throw new MemoriumError(
        'scope_forbidden',
        'Private-scope observations are never exported.',
        'Private data stays on this device; omit --scope or export project/team/global scopes.',
        { scope: 'private' },
      );
    }
    if (this.sharedTransport && parsed.includePrompts && !settings.shared_transport_allow_prompts) {
      throw new MemoriumError(
        'privacy_blocked',
        'Prompts cannot be exported on shared transport by policy.',
        'Prompts are local-only unless an owner explicitly enables shared_transport_allow_prompts; prompts are never included by default.',
      );
    }
    if (this.sharedTransport && parsed.scope === 'global' && !settings.global_sharing_enabled) {
      throw new MemoriumError(
        'scope_forbidden',
        'Global scope is disabled for this workspace.',
        'An owner must enable global_sharing_enabled.',
        { scope: 'global' },
      );
    }

    let projectFilter: ProjectRow | null = null;
    if (parsed.project !== undefined) {
      const ref = this.lookupProjectReference(parsed.project, 'explicit');
      if (!ref.project) {
        throw new MemoriumError(
          'not_found',
          'Project not found.',
          'List projects with "memorium project list" or omit --project to export the workspace.',
          { entity: 'project' },
        );
      }
      projectFilter = ref.project;
    }

    let scopes: Scope[] =
      parsed.scope === undefined || parsed.scope === 'all'
        ? ['project', 'team', 'global']
        : [parsed.scope];
    if (this.sharedTransport && !settings.global_sharing_enabled) {
      scopes = scopes.filter((scope) => scope !== 'global');
    }
    const statuses: ObservationStatus[] = ['approved'];
    if (parsed.includeDrafts) statuses.push('draft');
    if (parsed.includeArchived) statuses.push('archived');

    const filter: ObservationFilter = {
      workspaceId: this.workspace.id,
      projectId: projectFilter?.id,
      scopes,
      statuses,
    };
    const observationRows = this.repo.queryObservations(filter, {
      orderBy: 'created_asc',
    });
    const exportedObservations: ExportObservation[] = observationRows.map(toExportObservation);
    const observationIds = new Set(observationRows.map((row) => row.id));

    const projectIds = new Set(observationRows.map((row) => row.project_id));
    if (projectFilter) projectIds.add(projectFilter.id);
    const allProjects = this.repo.listProjects(this.workspace.id);
    const projects = allProjects
      .filter((project) => projectIds.has(project.id))
      .map((project) => ({
        id: project.id,
        workspace_id: project.workspace_id,
        canonical_name: project.canonical_name,
        created_at: project.created_at,
        archived_at: project.archived_at,
      }));

    const versionsByObs = new Map<string, ObservationVersionRow[]>();
    const referencedActorIds = new Set<string>();
    for (const row of observationRows) {
      referencedActorIds.add(row.author_id);
      const versions = this.repo.listAllObservationVersions(row.id);
      versionsByObs.set(row.id, versions);
      for (const version of versions) {
        if (version.changed_by) referencedActorIds.add(version.changed_by);
      }
    }
    const observationVersions = [...versionsByObs.values()].flat();
    const actors = this.repo
      .listActors(this.workspace.id)
      .filter((actor) => referencedActorIds.has(actor.id));

    const referencedSessionIds = new Set(
      observationRows
        .map((row) => row.session_id)
        .filter((id): id is string => id !== null),
    );
    const sessions = this.repo
      .listSessions(this.workspace.id)
      .filter(
        (session) =>
          referencedSessionIds.has(session.id) ||
          (session.project_id !== null && projectIds.has(session.project_id)),
      );

    const allObservationTags = this.repo
      .listAllObservationTags(this.workspace.id)
      .filter((row) => observationIds.has(row.observation_id));
    const usedTagNames = new Set(allObservationTags.map((row) => row.tag));
    const tags = this.repo
      .listTags(this.workspace.id)
      .filter((tag) => usedTagNames.has(tag.name));

    const relations = this.repo
      .listRelations(this.workspace.id)
      .filter(
        (relation) =>
          observationIds.has(relation.source_observation_id) &&
          observationIds.has(relation.target_observation_id),
      )
      .map((relation) => ({
        ...relation,
        reason: relation.reason === null ? null : redactText(relation.reason).value,
        evidence: relation.evidence === null ? null : redactText(relation.evidence).value,
      }));

    let prompts: ExportPayloadV2['prompts'] = [];
    if (parsed.includePrompts) {
      const promptRows = this.repo.listPrompts(this.workspace.id, projectFilter?.id);
      prompts = promptRows.map((prompt) => {
        const limited = redactAndTruncate(prompt.content, settings.max_prompt_bytes);
        return {
          ...prompt,
          content: limited.value,
          content_hash: contentHash(limited.value),
        };
      });
    }

    const exportedWorkspace = {
      id: this.workspace.id,
      slug: this.workspace.slug,
      name: this.workspace.name,
      kind: this.workspace.kind,
      settings: resolveSettings(this.workspace.settings_json, this.workspace.kind) as unknown as Record<string, unknown>,
      created_at: this.workspace.created_at,
      updated_at: this.workspace.updated_at,
    };

    const db = this.repo.database();
    const projectAliases = projects.flatMap((project) =>
      this.repo.listProjectAliases(project.id),
    );
    const sessionIds = new Set(sessions.map((session) => session.id));
    const fullSessions = sessions.map((session) => {
      const raw = db.get(
        'SELECT parent_session_id, root_session_id FROM sessions WHERE id = ? AND workspace_id = ?',
        session.id,
        this.workspace.id,
      );
      return {
        ...session,
        parent_session_id: raw?.parent_session_id == null ? null : String(raw.parent_session_id),
        root_session_id: raw?.root_session_id == null ? null : String(raw.root_session_id),
      };
    });
    const sessionFinalizations = db
      .all(
        'SELECT * FROM session_finalizations WHERE workspace_id = ? ORDER BY finalized_at ASC',
        this.workspace.id,
      )
      .filter((row) => sessionIds.has(String(row.session_id)))
      .map((row) => ({
        session_id: String(row.session_id),
        workspace_id: String(row.workspace_id),
        summary_observation_id: String(row.summary_observation_id),
        summary_mutation_id: String(row.summary_mutation_id),
        summary_hash: String(row.summary_hash),
        finalized_at: String(row.finalized_at),
        summary_json: String(row.summary_json),
      }));

    const skillAllowedScopes = new Set<string>(
      parsed.scope === undefined || parsed.scope === 'all'
        ? scopes
        : [parsed.scope],
    );
    const skillAllowedStatuses = new Set<string>(['approved']);
    if (parsed.includeDrafts) skillAllowedStatuses.add('draft');
    if (parsed.includeArchived) {
      skillAllowedStatuses.add('archived');
      skillAllowedStatuses.add('deprecated');
    }
    const skills = this.repo
      .listSkills(this.workspace.id)
      .filter((skill) => {
        if (skill.deleted_at !== null) return false;
        if (skill.scope === 'private') return false;
        if (!skillAllowedScopes.has(skill.scope)) return false;
        if (!skillAllowedStatuses.has(skill.status)) return false;
        if (projectFilter && skill.project_id !== projectFilter.id) return false;
        if (skill.scope === 'global' && !settings.global_sharing_enabled) return false;
        return true;
      });
    const skillIds = new Set(skills.map((skill) => skill.id));
    const skillVersions = skills.flatMap((skill) => this.repo.listSkillVersions(skill.id));
    const skillOutcomes = this.repo
      .listAllSkillOutcomes(this.workspace.id)
      .filter((outcome) => skillIds.has(outcome.skill_id));
    const skillCandidates = this.repo
      .listSkillCandidates(this.workspace.id, {
        ...(projectFilter ? { projectId: projectFilter.id } : {}),
        limit: 1000,
      });

    const contextAllowedStatuses = new Set<string>(['approved']);
    if (parsed.includeDrafts) contextAllowedStatuses.add('draft');
    if (parsed.includeArchived) contextAllowedStatuses.add('archived');
    const projectContexts = this.repo
      .listProjectContexts(this.workspace.id)
      .filter((context) => {
        if (context.deleted_at !== null) return false;
        if (context.scope === 'private') return false;
        if (!skillAllowedScopes.has(context.scope)) return false;
        if (!contextAllowedStatuses.has(context.status)) return false;
        if (projectFilter && context.project_id !== projectFilter.id) return false;
        if (context.scope === 'global' && !settings.global_sharing_enabled) return false;
        return true;
      })
      .map((context) => {
        this.assertScopeAllowed(context.scope, settings);
        return context;
      });
    const contextIds = new Set(projectContexts.map((context) => context.id));
    const projectContextVersions = projectContexts.flatMap((context) =>
      this.repo.listProjectContextVersions(context.id),
    );

    const ruleAllowedStatuses = new Set<string>(['approved']);
    if (parsed.includeDrafts) ruleAllowedStatuses.add('draft');
    if (parsed.includeArchived) ruleAllowedStatuses.add('deprecated');
    const decisionRules = this.repo
      .listDecisionRules(this.workspace.id, {
        includeWorkspaceWide: projectFilter === null,
        limit: 1000,
      })
      .filter((rule) => {
        if (rule.deleted_at !== null) return false;
        if (!ruleAllowedStatuses.has(rule.status)) return false;
        if (projectFilter && rule.project_id !== projectFilter.id) return false;
        return true;
      });
    const ruleIds = new Set(decisionRules.map((rule) => rule.id));
    const decisionJournal = db
      .all(
        'SELECT * FROM decision_journal WHERE workspace_id = ? ORDER BY created_at ASC',
        this.workspace.id,
      )
      .filter((row) => {
        const ruleId = row.rule_id == null ? null : String(row.rule_id);
        if (ruleId !== null) return ruleIds.has(ruleId);
        return !projectFilter || (row.project_id != null && String(row.project_id) === projectFilter.id);
      })
      .map((row) => ({
        id: String(row.id),
        workspace_id: String(row.workspace_id),
        project_id: row.project_id == null ? null : String(row.project_id),
        rule_id: row.rule_id == null ? null : String(row.rule_id),
        situation_hash: String(row.situation_hash),
        branch: String(row.branch),
        outcome: String(row.outcome),
        session_id: row.session_id == null ? null : String(row.session_id),
        actor_id: String(row.actor_id),
        metadata_json: String(row.metadata_json),
        created_at: String(row.created_at),
      }));

    const consolidations = db
      .all(
        'SELECT * FROM memory_consolidations WHERE workspace_id = ? ORDER BY created_at ASC',
        this.workspace.id,
      )
      .filter(
        (row) =>
          observationIds.has(String(row.source_observation_id)) &&
          observationIds.has(String(row.target_observation_id)),
      )
      .map((row) => ({
        id: String(row.id),
        workspace_id: String(row.workspace_id),
        project_id: row.project_id == null ? null : String(row.project_id),
        source_observation_id: String(row.source_observation_id),
        target_observation_id: String(row.target_observation_id),
        plan_json: String(row.plan_json),
        fingerprint: String(row.fingerprint),
        status: String(row.status) as 'planned' | 'completed' | 'failed_uncertain' | 'cancelled',
        owner_source: String(row.owner_source),
        owner_target: String(row.owner_target),
        source_revision: Number(row.source_revision),
        target_revision: Number(row.target_revision),
        actor_id: String(row.actor_id),
        created_at: String(row.created_at),
        confirmed_at: row.confirmed_at == null ? null : String(row.confirmed_at),
        completed_at: row.completed_at == null ? null : String(row.completed_at),
      }));
    void contextIds;
    void sessions;

    const payloadWithoutChecksum: ExportPayloadWithoutChecksum = {
      format: EXPORT_FORMAT,
      schema_version: EXPORT_SCHEMA_VERSION,
      exported_at: now,
      generator: { name: GENERATOR_NAME, version: MEMORIUM_VERSION },
      workspace: exportedWorkspace,
      actors,
      projects,
      project_aliases: projectAliases,
      sessions: fullSessions,
      session_finalizations: sessionFinalizations,
      observations: exportedObservations,
      observation_versions: observationVersions,
      tags,
      observation_tags: allObservationTags,
      relations,
      prompts,
      skills,
      skill_versions: skillVersions,
      skill_outcomes: skillOutcomes,
      skill_candidates: skillCandidates,
      project_contexts: projectContexts,
      project_context_versions: projectContextVersions,
      decision_rules: decisionRules,
      decision_journal: decisionJournal,
      memory_consolidations: consolidations,
      counts: {
        actors: actors.length,
        projects: projects.length,
        project_aliases: projectAliases.length,
        sessions: fullSessions.length,
        session_finalizations: sessionFinalizations.length,
        observations: exportedObservations.length,
        observation_versions: observationVersions.length,
        tags: tags.length,
        observation_tags: allObservationTags.length,
        relations: relations.length,
        prompts: prompts.length,
        skills: skills.length,
        skill_versions: skillVersions.length,
        skill_outcomes: skillOutcomes.length,
        skill_candidates: skillCandidates.length,
        project_contexts: projectContexts.length,
        project_context_versions: projectContextVersions.length,
        decision_rules: decisionRules.length,
        decision_journal: decisionJournal.length,
        memory_consolidations: consolidations.length,
      },
    };
    const checksum = computeExportChecksum(payloadWithoutChecksum);
    const payload: ExportPayloadV2 = { ...payloadWithoutChecksum, checksum };

    if (parsed.includePrompts) {
      this.recordAudit('export.prompts', 'workspace', this.workspace.id, {
        counts: payload.counts,
        shared_transport: this.sharedTransport,
        project: projectFilter?.canonical_name ?? null,
      });
    }
    this.recordEvent({
      eventType: 'export',
      projectId: projectFilter?.id ?? null,
      latencyMs: performance.now() - started,
      metadata: {
        counts: payload.counts,
        project: projectFilter?.canonical_name ?? null,
        scopes,
        statuses,
        include_prompts: parsed.includePrompts,
      },
    });
    return payload;
  }

  importData(raw: unknown): ImportResult {
    const started = performance.now();
    if (this.sharedTransport && this.role !== undefined && this.role !== 'owner') {
      throw new MemoriumError(
        'forbidden',
        'Only owner roles can import exports on shared transport.',
        'Use an owner token; approver/member tokens cannot import workspace data.',
        { role: this.role },
      );
    }
    const verified = verifyExportPayloadDetailed(raw);
    const payload = verified.payload;
    const sourceSchemaVersion = verified.source_schema_version;
    const now = this.nowIso();
    let settings: Settings;
    try {
      settings = resolveSettings(payload.workspace.settings, this.workspace.kind);
    } catch {
      throw importFailure(
        'Export workspace settings are invalid.',
        'Re-export from the source database using the same Memorium version.',
      );
    }
    if (this.sharedTransport) {
      if (payload.workspace.id !== this.workspace.id) {
        throw importFailure(
          'Export belongs to a different workspace and cannot be imported into the authenticated workspace.',
          'Export the source workspace and import it with an owner token of the same workspace.',
        );
      }
      // Never replace server security settings with values carried by the imported file.
      settings = this.settings;
    }

    const workspaceId = payload.workspace.id;
    for (const [index, actor] of payload.actors.entries()) {
      if (actor.workspace_id !== workspaceId) {
        throw importFailure(
          'Export mixes workspaces.',
          'Re-export a single workspace.',
          { path: `actors[${index}].workspace_id` },
        );
      }
    }
    for (const [index, project] of payload.projects.entries()) {
      if (project.workspace_id !== workspaceId) {
        throw importFailure(
          'Export mixes workspaces.',
          'Re-export a single workspace.',
          { path: `projects[${index}].workspace_id` },
        );
      }
    }
    for (const [index, session] of payload.sessions.entries()) {
      if (session.workspace_id !== workspaceId) {
        throw importFailure(
          'Export mixes workspaces.',
          'Re-export a single workspace.',
          { path: `sessions[${index}].workspace_id` },
        );
      }
    }
    for (const [index, observation] of payload.observations.entries()) {
      if (observation.workspace_id !== workspaceId) {
        throw importFailure(
          'Export mixes workspaces.',
          'Re-export a single workspace.',
          { path: `observations[${index}].workspace_id` },
        );
      }
      if (observation.deleted_at !== null) {
        throw importFailure(
          'Exported observations must be live.',
          'Re-export without soft-deleted observations.',
          { path: `observations[${index}].deleted_at` },
        );
      }
    }

    const actorIds = new Set(payload.actors.map((actor) => actor.id));
    const projectIds = new Set(payload.projects.map((project) => project.id));
    const sessionIds = new Set(payload.sessions.map((session) => session.id));
    const observationIds = new Set(payload.observations.map((obs) => obs.id));
    const tagKeys = new Set(payload.tags.map((tag) => tag.name));

    const requireRef = (condition: boolean, pathLabel: string, what: string): void => {
      if (!condition) {
        throw importFailure(
          `Export contains a dangling reference (${what}).`,
          'Re-export from the source database; the file may have been edited.',
          { path: pathLabel },
        );
      }
    };

    payload.observations.forEach((obs, index) => {
      requireRef(projectIds.has(obs.project_id), `observations[${index}].project_id`, 'project');
      requireRef(actorIds.has(obs.author_id), `observations[${index}].author_id`, 'actor');
      requireRef(
        obs.session_id === null || sessionIds.has(obs.session_id),
        `observations[${index}].session_id`,
        'session',
      );
    });
    payload.sessions.forEach((session, index) => {
      requireRef(
        session.project_id === null || projectIds.has(session.project_id),
        `sessions[${index}].project_id`,
        'project',
      );
      requireRef(
        session.summary_observation_id === null ||
          observationIds.has(session.summary_observation_id),
        `sessions[${index}].summary_observation_id`,
        'observation',
      );
    });
    payload.observation_versions.forEach((version, index) => {
      requireRef(
        observationIds.has(version.observation_id),
        `observation_versions[${index}].observation_id`,
        'observation',
      );
      requireRef(
        version.changed_by === null || actorIds.has(version.changed_by),
        `observation_versions[${index}].changed_by`,
        'actor',
      );
    });
    payload.tags.forEach((tag, index) => {
      requireRef(tag.workspace_id === workspaceId, `tags[${index}].workspace_id`, 'workspace');
    });
    payload.observation_tags.forEach((row, index) => {
      requireRef(
        observationIds.has(row.observation_id),
        `observation_tags[${index}].observation_id`,
        'observation',
      );
      requireRef(row.workspace_id === workspaceId, `observation_tags[${index}].workspace_id`, 'workspace');
      requireRef(tagKeys.has(row.tag), `observation_tags[${index}].tag`, 'tag');
    });
    payload.relations.forEach((relation, index) => {
      requireRef(
        relation.workspace_id === workspaceId,
        `relations[${index}].workspace_id`,
        'workspace',
      );
      requireRef(
        observationIds.has(relation.source_observation_id),
        `relations[${index}].source_observation_id`,
        'observation',
      );
      requireRef(
        observationIds.has(relation.target_observation_id),
        `relations[${index}].target_observation_id`,
        'observation',
      );
      requireRef(
        relation.marked_by === null || actorIds.has(relation.marked_by),
        `relations[${index}].marked_by`,
        'actor',
      );
    });
    payload.prompts.forEach((prompt, index) => {
      requireRef(prompt.workspace_id === workspaceId, `prompts[${index}].workspace_id`, 'workspace');
      requireRef(
        prompt.project_id === null || projectIds.has(prompt.project_id),
        `prompts[${index}].project_id`,
        'project',
      );
      requireRef(
        prompt.session_id === null || sessionIds.has(prompt.session_id),
        `prompts[${index}].session_id`,
        'session',
      );
      requireRef(prompt.deleted_at === null, `prompts[${index}].deleted_at`, 'prompt');
    });

    payload.project_aliases.forEach((alias, index) => {
      requireRef(alias.workspace_id === workspaceId, `project_aliases[${index}].workspace_id`, 'workspace');
      requireRef(projectIds.has(alias.project_id), `project_aliases[${index}].project_id`, 'project');
    });
    payload.session_finalizations.forEach((row, index) => {
      requireRef(row.workspace_id === workspaceId, `session_finalizations[${index}].workspace_id`, 'workspace');
      requireRef(sessionIds.has(row.session_id), `session_finalizations[${index}].session_id`, 'session');
      requireRef(
        observationIds.has(row.summary_observation_id),
        `session_finalizations[${index}].summary_observation_id`,
        'observation',
      );
    });
    payload.skills.forEach((skill, index) => {
      requireRef(skill.workspace_id === workspaceId, `skills[${index}].workspace_id`, 'workspace');
      requireRef(skill.project_id === null || projectIds.has(skill.project_id), `skills[${index}].project_id`, 'project');
      requireRef(actorIds.has(skill.author_id), `skills[${index}].author_id`, 'actor');
      requireRef(skill.approved_by === null || actorIds.has(skill.approved_by), `skills[${index}].approved_by`, 'actor');
      requireRef(skill.scope !== 'private', `skills[${index}].scope`, 'non-private scope');
    });
    const skillIds = new Set(payload.skills.map((skill) => skill.id));
    const contextIds = new Set(payload.project_contexts.map((context) => context.id));
    const ruleIds = new Set(payload.decision_rules.map((rule) => rule.id));
    payload.skill_versions.forEach((version, index) => {
      requireRef(skillIds.has(version.skill_id), `skill_versions[${index}].skill_id`, 'skill');
      requireRef(version.changed_by === null || actorIds.has(version.changed_by), `skill_versions[${index}].changed_by`, 'actor');
    });
    payload.skill_outcomes.forEach((outcome, index) => {
      requireRef(outcome.workspace_id === workspaceId, `skill_outcomes[${index}].workspace_id`, 'workspace');
      requireRef(skillIds.has(outcome.skill_id), `skill_outcomes[${index}].skill_id`, 'skill');
      requireRef(actorIds.has(outcome.actor_id), `skill_outcomes[${index}].actor_id`, 'actor');
      requireRef(outcome.session_id === null || sessionIds.has(outcome.session_id), `skill_outcomes[${index}].session_id`, 'session');
    });
    payload.skill_candidates.forEach((candidate, index) => {
      requireRef(candidate.workspace_id === workspaceId, `skill_candidates[${index}].workspace_id`, 'workspace');
      requireRef(candidate.project_id === null || projectIds.has(candidate.project_id), `skill_candidates[${index}].project_id`, 'project');
    });
    payload.project_contexts.forEach((context, index) => {
      requireRef(context.workspace_id === workspaceId, `project_contexts[${index}].workspace_id`, 'workspace');
      requireRef(context.project_id === null || projectIds.has(context.project_id), `project_contexts[${index}].project_id`, 'project');
      requireRef(actorIds.has(context.author_id), `project_contexts[${index}].author_id`, 'actor');
      requireRef(context.approved_by === null || actorIds.has(context.approved_by), `project_contexts[${index}].approved_by`, 'actor');
      requireRef(context.updated_by === null || actorIds.has(context.updated_by), `project_contexts[${index}].updated_by`, 'actor');
      requireRef(context.scope !== 'private', `project_contexts[${index}].scope`, 'non-private scope');
      requireRef(context.deleted_at === null, `project_contexts[${index}].deleted_at`, 'live project context');
    });
    payload.project_context_versions.forEach((version, index) => {
      requireRef(contextIds.has(version.context_id), `project_context_versions[${index}].context_id`, 'project_context');
      requireRef(version.changed_by === null || actorIds.has(version.changed_by), `project_context_versions[${index}].changed_by`, 'actor');
    });
    payload.decision_rules.forEach((rule, index) => {
      requireRef(rule.workspace_id === workspaceId, `decision_rules[${index}].workspace_id`, 'workspace');
      requireRef(rule.project_id === null || projectIds.has(rule.project_id), `decision_rules[${index}].project_id`, 'project');
      requireRef(actorIds.has(rule.author_id), `decision_rules[${index}].author_id`, 'actor');
      requireRef(rule.approved_by === null || actorIds.has(rule.approved_by), `decision_rules[${index}].approved_by`, 'actor');
      requireRef(rule.skill_id === null || skillIds.has(rule.skill_id), `decision_rules[${index}].skill_id`, 'skill');
      requireRef(rule.deleted_at === null, `decision_rules[${index}].deleted_at`, 'live decision rule');
    });
    payload.decision_journal.forEach((entry, index) => {
      requireRef(entry.workspace_id === workspaceId, `decision_journal[${index}].workspace_id`, 'workspace');
      requireRef(entry.project_id === null || projectIds.has(entry.project_id), `decision_journal[${index}].project_id`, 'project');
      requireRef(entry.rule_id === null || ruleIds.has(entry.rule_id), `decision_journal[${index}].rule_id`, 'decision_rule');
      requireRef(entry.session_id === null || sessionIds.has(entry.session_id), `decision_journal[${index}].session_id`, 'session');
      requireRef(actorIds.has(entry.actor_id), `decision_journal[${index}].actor_id`, 'actor');
    });
    payload.memory_consolidations.forEach((row, index) => {
      requireRef(row.workspace_id === workspaceId, `memory_consolidations[${index}].workspace_id`, 'workspace');
      requireRef(row.project_id === null || projectIds.has(row.project_id), `memory_consolidations[${index}].project_id`, 'project');
      requireRef(observationIds.has(row.source_observation_id), `memory_consolidations[${index}].source_observation_id`, 'observation');
      requireRef(observationIds.has(row.target_observation_id), `memory_consolidations[${index}].target_observation_id`, 'observation');
      requireRef(actorIds.has(row.actor_id), `memory_consolidations[${index}].actor_id`, 'actor');
    });
    payload.observations.forEach((obs, index) => {
      requireRef(obs.scope !== 'private', `observations[${index}].scope`, 'non-private scope');
    });

    const versionsByObs = new Map<string, typeof payload.observation_versions>();
    for (const version of payload.observation_versions) {
      const list = versionsByObs.get(version.observation_id) ?? [];
      list.push(version);
      versionsByObs.set(version.observation_id, list);
    }
    const tagsByObs = new Map<string, string[]>();
    for (const row of payload.observation_tags) {
      const list = tagsByObs.get(row.observation_id) ?? [];
      list.push(row.tag);
      tagsByObs.set(row.observation_id, list);
    }

    // The target is always the authenticated/current workspace; payload.workspace.slug is never trusted.
    const targetWorkspaceId = this.workspace.id;

    try {
      const result = this.repo.transaction(() => {
        if (!this.sharedTransport) {
          this.repo.updateWorkspaceSettings(targetWorkspaceId, JSON.stringify(settings), now);
        }
        const localActor = this.repo.getOrCreateDefaultActor(targetWorkspaceId, now);

        const actorIdMap = new Map<string, string>();
        const actorsByKey = new Map(
          this.repo.listActors(targetWorkspaceId).map((actor) => [actor.actor_key, actor]),
        );
        for (const actor of payload.actors) {
          const existing = actorsByKey.get(actor.actor_key);
          if (existing) {
            actorIdMap.set(actor.id, existing.id);
          } else {
            if (this.repo.getActorById(actor.id)) {
              throw importFailure(
                'Actor id collision in target database.',
                'Import into a clean database.',
                { actor_id: actor.id },
              );
            }
            this.repo.insertActor({
              id: actor.id,
              workspace_id: targetWorkspaceId,
              kind: actor.kind,
              display_name: actor.display_name,
              actor_key: actor.actor_key,
              created_at: actor.created_at,
            });
            actorIdMap.set(actor.id, actor.id);
            actorsByKey.set(actor.actor_key, { ...actor, workspace_id: targetWorkspaceId });
          }
        }

        const projectIdMap = new Map<string, string>();
        const existingProjects = this.repo.listProjects(targetWorkspaceId);
        for (const project of payload.projects) {
          const existing = existingProjects.find(
            (candidate) => candidate.canonical_name === project.canonical_name,
          );
          if (existing) {
            projectIdMap.set(project.id, existing.id);
          } else {
            if (this.repo.getProjectById(project.id)) {
              throw importFailure(
                'Project id collision in target database.',
                'Import into a clean database.',
                { project_id: project.id },
              );
            }
            const row: ProjectRow = {
              id: project.id,
              workspace_id: targetWorkspaceId,
              canonical_name: project.canonical_name,
              created_at: project.created_at,
              archived_at: project.archived_at,
            };
            this.repo.insertProject(row);
            projectIdMap.set(project.id, row.id);
            this.projectNames.set(row.id, row.canonical_name);
          }
        }

        const existingSessionIds = new Set(
          this.repo.listSessions(targetWorkspaceId).map((session) => session.id),
        );
        const sessionIdMap = new Map<string, string>();
        for (const session of payload.sessions) {
          if (existingSessionIds.has(session.id)) {
            sessionIdMap.set(session.id, session.id);
            continue;
          }
          const mappedProjectId =
            session.project_id !== null
              ? projectIdMap.get(session.project_id) ?? null
              : null;
          this.repo.insertSession({
            id: session.id,
            workspace_id: targetWorkspaceId,
            project_id: mappedProjectId,
            host: session.host,
            agent: session.agent,
            directory: session.directory,
            started_at: session.started_at,
            ended_at: session.ended_at,
            summary_observation_id: session.summary_observation_id,
            status: session.status,
            runtime_lease_expires_at: session.runtime_lease_expires_at,
          });
          sessionIdMap.set(session.id, session.id);
        }

        for (const tag of payload.tags) {
          this.repo.insertTagIgnore({
            workspace_id: targetWorkspaceId,
            name: tag.name,
            created_at: tag.created_at,
          });
        }

        const limits = {
          maxTitleBytes: settings.max_title_bytes,
          maxContentBytes: settings.max_observation_bytes,
        };
        for (const observation of payload.observations) {
          const mappedProjectId = projectIdMap.get(observation.project_id);
          const mappedAuthorId = actorIdMap.get(observation.author_id);
          if (!mappedProjectId || !mappedAuthorId) {
            throw importFailure(
              'Export contains a dangling observation reference.',
              'Re-export from the source database.',
            );
          }
          const mappedSessionId =
            observation.session_id !== null
              ? sessionIdMap.get(observation.session_id) ?? null
              : null;
          const importedPinned =
            observation.pinned ?? (observation.pinned_local === 1);
          const importedPinnedAt = importedPinned ? observation.pinned_at ?? null : null;
          const importedPinnedBy = importedPinned ? observation.pinned_by ?? null : null;
          const capture = applyCaptureLimits({
            title: observation.title,
            content: observation.content,
            limits,
          });
          const contentUnchanged = capture.content === observation.content;
          const titleUnchanged = capture.title === observation.title;
          const truncationJson =
            contentUnchanged && titleUnchanged
              ? JSON.stringify(truncationFromJson(observation.truncation_json))
              : JSON.stringify(capture.truncation);
          this.repo.insertObservation({
            id: observation.id,
            workspace_id: targetWorkspaceId,
            project_id: mappedProjectId,
            session_id: mappedSessionId,
            type: observation.type,
            title: capture.title,
            content: capture.content,
            content_hash: contentHash(capture.content),
            norm_hash: normHash(capture.title, capture.content),
            topic_key: observation.topic_key,
            scope: observation.scope,
            status: observation.status,
            author_id: mappedAuthorId,
            origin: observation.origin,
            language: observation.language,
            revision: observation.revision,
            revision_count: observation.revision_count,
            duplicate_count: observation.duplicate_count,
            last_seen_at: observation.last_seen_at,
            pinned_local: importedPinned ? 1 : 0,
            pinned_at: importedPinnedAt,
            pinned_by: importedPinnedBy,
            review_after: observation.review_after,
            last_confirmed_at: observation.last_confirmed_at,
            created_at: observation.created_at,
            updated_at: observation.updated_at,
            deleted_at: null,
            tags: '',
            truncation_json: truncationJson,
          });
          const obsVersions = versionsByObs.get(observation.id) ?? [];
          for (const version of obsVersions) {
            const versionCapture = applyCaptureLimits({
              title: version.title,
              content: version.content,
              limits,
            });
            this.repo.insertObservationVersion({
              observation_id: observation.id,
              revision: version.revision,
              title: versionCapture.title,
              content: versionCapture.content,
              changed_by:
                version.changed_by !== null
                  ? actorIdMap.get(version.changed_by) ?? null
                  : null,
              change_reason:
                version.change_reason === null
                  ? null
                  : truncateUtf8(redactText(version.change_reason).value, 500).value,
              created_at: version.created_at,
            });
          }
          const obsTags = tagsByObs.get(observation.id) ?? [];
          if (obsTags.length > 0) {
            this.repo.setObservationTags(targetWorkspaceId, observation.id, obsTags, now);
          }
        }

        for (const relation of payload.relations) {
          this.repo.insertRelation({
            id: relation.id,
            workspace_id: targetWorkspaceId,
            source_observation_id: relation.source_observation_id,
            target_observation_id: relation.target_observation_id,
            relation: relation.relation,
            status: relation.status,
            confidence: relation.confidence,
            reason:
              relation.reason === null
                ? null
                : truncateUtf8(redactText(relation.reason).value, 4_096).value,
            evidence:
              relation.evidence === null
                ? null
                : truncateUtf8(redactText(relation.evidence).value, 4_096).value,
            marked_by:
              relation.marked_by !== null
                ? actorIdMap.get(relation.marked_by) ?? null
                : null,
            created_at: relation.created_at,
            updated_at: relation.updated_at,
            judgment_id: relation.judgment_id,
            detection_source: relation.detection_source ?? 'import',
            score: relation.score,
          });
        }

        for (const prompt of payload.prompts) {
          const mappedProjectId =
            prompt.project_id !== null
              ? projectIdMap.get(prompt.project_id) ?? null
              : null;
          const mappedSessionId =
            prompt.session_id !== null
              ? sessionIdMap.get(prompt.session_id) ?? null
              : null;
          const limited = redactAndTruncate(prompt.content, settings.max_prompt_bytes);
          this.repo.insertPrompt({
            id: prompt.id,
            workspace_id: targetWorkspaceId,
            project_id: mappedProjectId,
            session_id: mappedSessionId,
            content: limited.value,
            content_hash: contentHash(limited.value),
            inbox_key: prompt.inbox_key,
            created_at: prompt.created_at,
            deleted_at: null,
          });
        }

        for (const alias of payload.project_aliases) {
          const mappedProjectId = projectIdMap.get(alias.project_id);
          if (!mappedProjectId) continue;
          this.repo.addProjectAlias({
            workspace_id: targetWorkspaceId,
            project_id: mappedProjectId,
            kind: alias.kind,
            alias: alias.alias,
            alias_hash: alias.alias_hash,
            created_at: alias.created_at,
          });
        }
        for (const finalization of payload.session_finalizations) {
          const mappedSessionId = sessionIdMap.get(finalization.session_id);
          if (!mappedSessionId) continue;
          this.repo.database().run(
            `INSERT OR IGNORE INTO session_finalizations
              (session_id, workspace_id, summary_observation_id, summary_mutation_id, summary_hash, finalized_at, summary_json)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            mappedSessionId,
            targetWorkspaceId,
            finalization.summary_observation_id,
            finalization.summary_mutation_id,
            finalization.summary_hash,
            finalization.finalized_at,
            finalization.summary_json,
          );
        }
        for (const skill of payload.skills) {
          this.repo.insertSkill({
            id: skill.id,
            workspace_id: targetWorkspaceId,
            project_id: skill.project_id === null ? null : projectIdMap.get(skill.project_id) ?? null,
            slug: skill.slug,
            name: skill.name,
            summary: skill.summary,
            scope: skill.scope,
            status: skill.status,
            version: skill.version,
            trigger_text: skill.trigger_text,
            steps_json: skill.steps_json,
            checks_json: skill.checks_json,
            why_text: skill.why_text,
            anti_patterns_json: skill.anti_patterns_json,
            references_json: skill.references_json,
            tags_json: skill.tags_json,
            language: skill.language,
            author_id: actorIdMap.get(skill.author_id) ?? skill.author_id,
            approved_by:
              skill.approved_by === null ? null : actorIdMap.get(skill.approved_by) ?? null,
            approved_at: skill.approved_at,
            promotion_state: skill.promotion_state,
            freshness_json: skill.freshness_json,
            created_at: skill.created_at,
            updated_at: skill.updated_at,
            deleted_at: skill.deleted_at,
          });
        }
        for (const version of payload.skill_versions) {
          this.repo.insertSkillVersion({
            skill_id: version.skill_id,
            version: version.version,
            snapshot_json: version.snapshot_json,
            changed_by:
              version.changed_by === null ? null : actorIdMap.get(version.changed_by) ?? null,
            reason: version.reason,
            created_at: version.created_at,
          });
        }
        for (const outcome of payload.skill_outcomes) {
          this.repo.insertSkillOutcome({
            id: outcome.id,
            workspace_id: targetWorkspaceId,
            skill_id: outcome.skill_id,
            skill_version: outcome.skill_version,
            session_id:
              outcome.session_id === null ? null : sessionIdMap.get(outcome.session_id) ?? null,
            actor_id: actorIdMap.get(outcome.actor_id) ?? outcome.actor_id,
            host: outcome.host,
            outcome: outcome.outcome,
            source: outcome.source,
            evidence:
              outcome.evidence === null
                ? null
                : truncateUtf8(redactText(outcome.evidence).value, 2_048).value,
            weight: outcome.weight,
            created_at: outcome.created_at,
          });
        }
        for (const candidate of payload.skill_candidates) {
          this.repo.insertSkillCandidate({
            id: candidate.id,
            workspace_id: targetWorkspaceId,
            project_id:
              candidate.project_id === null
                ? null
                : projectIdMap.get(candidate.project_id) ?? null,
            dedupe_key: candidate.dedupe_key,
            status: candidate.status,
            evidence_json: candidate.evidence_json,
            offered_at: candidate.offered_at,
            decided_at: candidate.decided_at,
          });
        }
        for (const context of payload.project_contexts) {
          this.repo.insertProjectContext({
            id: context.id,
            workspace_id: targetWorkspaceId,
            project_id:
              context.project_id === null ? null : projectIdMap.get(context.project_id) ?? null,
            name: context.name,
            version: context.version,
            goals_json: context.goals_json,
            conventions_json: context.conventions_json,
            constraints_json: context.constraints_json,
            references_json: context.references_json,
            scope: context.scope,
            status: context.status,
            author_id: actorIdMap.get(context.author_id) ?? context.author_id,
            approved_by:
              context.approved_by === null ? null : actorIdMap.get(context.approved_by) ?? null,
            approved_at: context.approved_at,
            updated_by:
              context.updated_by === null ? null : actorIdMap.get(context.updated_by) ?? null,
            created_at: context.created_at,
            updated_at: context.updated_at,
            deleted_at: null,
          });
        }
        for (const version of payload.project_context_versions) {
          this.repo.insertProjectContextVersion({
            context_id: version.context_id,
            version: version.version,
            snapshot_json: version.snapshot_json,
            changed_by:
              version.changed_by === null ? null : actorIdMap.get(version.changed_by) ?? null,
            reason: version.reason,
            created_at: version.created_at,
          });
        }
        for (const rule of payload.decision_rules) {
          this.repo.insertDecisionRule({
            id: rule.id,
            workspace_id: targetWorkspaceId,
            project_id: rule.project_id === null ? null : projectIdMap.get(rule.project_id) ?? null,
            if_text: rule.if_text,
            if_tags_json: rule.if_tags_json,
            then_text: rule.then_text,
            action: rule.action,
            priority: rule.priority,
            skill_id: rule.skill_id,
            status: rule.status,
            author_id: actorIdMap.get(rule.author_id) ?? rule.author_id,
            approved_by:
              rule.approved_by === null ? null : actorIdMap.get(rule.approved_by) ?? null,
            approved_at: rule.approved_at,
            reason: rule.reason,
            created_at: rule.created_at,
            updated_at: rule.updated_at,
            deleted_at: null,
          });
        }
        for (const entry of payload.decision_journal) {
          this.repo.insertDecisionJournal({
            id: entry.id,
            workspace_id: targetWorkspaceId,
            project_id: entry.project_id === null ? null : projectIdMap.get(entry.project_id) ?? null,
            rule_id: entry.rule_id,
            situation_hash: entry.situation_hash,
            branch: entry.branch,
            outcome: entry.outcome,
            session_id: entry.session_id === null ? null : sessionIdMap.get(entry.session_id) ?? null,
            actor_id: actorIdMap.get(entry.actor_id) ?? entry.actor_id,
            metadata_json: entry.metadata_json,
            created_at: entry.created_at,
          });
        }
        for (const row of payload.memory_consolidations) {
          this.repo.insertConsolidation({
            id: row.id,
            workspace_id: targetWorkspaceId,
            project_id: row.project_id === null ? null : projectIdMap.get(row.project_id) ?? null,
            source_observation_id: row.source_observation_id,
            target_observation_id: row.target_observation_id,
            plan_json: row.plan_json,
            fingerprint: row.fingerprint,
            status: row.status,
            owner_source: row.owner_source,
            owner_target: row.owner_target,
            source_revision: row.source_revision,
            target_revision: row.target_revision,
            actor_id: actorIdMap.get(row.actor_id) ?? row.actor_id,
            created_at: row.created_at,
            confirmed_at: row.confirmed_at,
            completed_at: row.completed_at,
          });
        }

        const counts = {
          actors: payload.actors.length,
          projects: payload.projects.length,
          project_aliases: payload.project_aliases.length,
          sessions: payload.sessions.length,
          session_finalizations: payload.session_finalizations.length,
          observations: payload.observations.length,
          observation_versions: payload.observation_versions.length,
          tags: payload.tags.length,
          observation_tags: payload.observation_tags.length,
          relations: payload.relations.length,
          prompts: payload.prompts.length,
          skills: payload.skills.length,
          skill_versions: payload.skill_versions.length,
          skill_outcomes: payload.skill_outcomes.length,
          skill_candidates: payload.skill_candidates.length,
          project_contexts: payload.project_contexts.length,
          project_context_versions: payload.project_context_versions.length,
          decision_rules: payload.decision_rules.length,
          decision_journal: payload.decision_journal.length,
          memory_consolidations: payload.memory_consolidations.length,
        };
        const batchId = newId('batch');
        this.repo.database().run(
          `INSERT INTO import_batches
            (id, workspace_id, kind, legacy_source, source_version, checksum, shadow, status, counts_json, report_json, created_at, completed_at, rolled_back_at)
           VALUES (?, ?, ?, ?, ?, ?, 0, 'completed', ?, ?, ?, ?, NULL)`,
          batchId,
          targetWorkspaceId,
          sourceSchemaVersion === 1 ? 'memorium_export_v1' : 'memorium_export',
          'memorium',
          String(sourceSchemaVersion),
          payload.checksum,
          JSON.stringify(counts),
          JSON.stringify({ source_schema_version: sourceSchemaVersion }),
          this.nowIso(),
          this.nowIso(),
        );
        this.repo.insertLedgerEvent({
          id: newId('ledger'),
          ts: this.nowIso(),
          workspace_id: targetWorkspaceId,
          project_id: null,
          session_id: null,
          actor_id: localActor.id,
          host: null,
          event_type: 'import',
          entity_type: null,
          entity_id: null,
          query_hash: null,
          trigger: null,
          latency_ms: Math.max(0, Math.round(performance.now() - started)),
          tokens_estimate: null,
          metadata_json: JSON.stringify({
            checksum_verified: true,
            counts,
            source_workspace: payload.workspace.slug,
          }),
        });
        return { counts, batchId };
      });

      this.workspace =
        this.repo.getWorkspaceById(targetWorkspaceId) ?? this.workspace;
      this.actor = this.repo.getOrCreateDefaultActor(this.workspace.id, this.nowIso());
      return {
        workspace: this.workspace.slug,
        counts: result.counts,
        checksum_verified: true,
        source_schema_version: sourceSchemaVersion,
        import_batch_id: result.batchId,
      };
    } catch (error) {
      if (error instanceof MemoriumError && error.code === 'import_failed') throw error;
      throw importFailure(
        'Import failed while writing data; no changes were committed.',
        'Ensure the target database is clean and the export is valid, then retry.',
        { reason: error instanceof MemoriumError ? error.code : 'database_error' },
      );
    }
  }
}

export type { ExportPayloadV2 };
