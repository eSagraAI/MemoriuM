import { z } from 'zod';
import {
  MEMORIUM_VERSION,
  MemoriumError,
  type GovernanceService,
  OBSERVATION_STATUSES,
  OBSERVATION_TYPES,
  ORIGINS,
  SCOPES,
  SEARCH_MODES,
  SKILL_BLOCKS,
  SKILL_CANDIDATE_STATUSES,
  SKILL_OUTCOME_SOURCES,
  SKILL_OUTCOMES,
  SKILL_STATUSES,
  APPROVAL_STATUSES,
  PRIVACY_REVIEW_STATUSES,
  ROLES,
  WORKSPACE_KINDS,
  TagSchema,
  type ContextInput,
  type ExportInput,
  type MemoryService,
  type ReviewInput,
  type SaveObservationInput,
  type SearchInput,
  type SkillCandidatesInput,
  type SkillCreateInput,
  type SkillDeprecateInput,
  type SkillExportMdOptions,
  type SkillImportMdInput,
  type SkillOutcomeInput,
  type SkillPromoteInput,
  type SkillRefreshInput,
  type SkillSearchInput,
  type SkillTreeInput,
  type SkillUpdateInput,
  type TimelineInput,
  type UpdateObservationInput,
  AUTOMATION_CATEGORIES,
  WORK_ACTIONS,
  WORK_LEASE_OUTCOMES,
  type AutomationService,
} from '@memorium/core';
import type { ProfileName, ToolName } from './profiles.js';

export interface ToolRuntimeContext {
  service: MemoryService;
  profile: ProfileName;
  version: string;
  cwd?: string | undefined;
  governance?: GovernanceService | undefined;
  work?: AutomationService | undefined;
}

function requireWork(ctx: ToolRuntimeContext): AutomationService {
  if (!ctx.work) {
    throw new MemoriumError(
      'unavailable',
      'Work automation is not configured in this MCP runtime.',
      'Start Memorium through the CLI (memorium mcp/serve) so workspace, tokens and audit are available.',
    );
  }
  return ctx.work;
}

function requireGovernance(ctx: ToolRuntimeContext): GovernanceService {
  if (!ctx.governance) {
    throw new MemoriumError(
      'unavailable',
      'Governance is not configured in this MCP runtime.',
      'Start Memorium through the CLI (memorium mcp/serve) so workspace, tokens and audit are available.',
    );
  }
  return ctx.governance;
}

export interface ToolDefinition {
  name: ToolName;
  description: string;
  inputSchema: z.ZodType;
  handler: (args: unknown, ctx: ToolRuntimeContext) => unknown | Promise<unknown>;
}

function defineTool<T extends z.ZodType>(definition: {
  name: ToolName;
  description: string;
  inputSchema: T;
  handler: (args: z.output<T>, ctx: ToolRuntimeContext) => unknown | Promise<unknown>;
}): ToolDefinition {
  return {
    name: definition.name,
    description: definition.description,
    inputSchema: definition.inputSchema,
    handler: (args, ctx) => definition.handler(args as z.output<T>, ctx),
  };
}

const nonEmpty = (field: string, max = 100_000) =>
  z
    .string()
    .max(max)
    .refine((value) => value.trim().length > 0, `${field} must not be empty.`);

const scopeSchema = z.enum(SCOPES);
const scopesSchema = z.array(scopeSchema).min(1).max(4);
const skillStatusSchema = z.enum(SKILL_STATUSES);
const skillStatusesSchema = z.array(skillStatusSchema).min(1).max(4);
const skillOutcomeSchema = z.enum(SKILL_OUTCOMES);
const skillOutcomeSourceSchema = z.enum(SKILL_OUTCOME_SOURCES);
const skillItemsSchema = (field: string, maxItems: number) =>
  z
    .array(nonEmpty(field, 2_000))
    .min(1)
    .max(maxItems);
const skillOptionalItemsSchema = (field: string, maxItems: number) =>
  z.array(nonEmpty(field, 2_000)).max(maxItems);
const statusesSchema = z.array(z.enum(OBSERVATION_STATUSES)).min(1).max(3);
const typeSchema = z.enum(OBSERVATION_TYPES);
const modeSchema = z.enum(SEARCH_MODES);
const clientRequestIdSchema = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[A-Za-z0-9._:-]+$/, 'Use 1-200 characters: letters, numbers, dots, underscores, colons or hyphens.');

const summaryFields = {
  title: nonEmpty('title', 20_000).optional(),
  summary: nonEmpty('summary', 4_000_000).optional(),
  goal: z.string().max(20_000).optional(),
  instructions: z.array(z.string().max(5_000)).max(100).optional(),
  discoveries: z.array(z.string().max(5_000)).max(200).optional(),
  accomplished: z.array(z.string().max(5_000)).max(100).optional(),
  next_steps: z.array(z.string().max(5_000)).max(100).optional(),
  relevant_files: z.array(z.string().max(1_000)).max(100).optional(),
};

const emptyInput = z.object({}).strict();

const assistInput = z
  .object({
    kind: z.enum(['start', 'stuck', 'workflow']).default('start'),
    intent: z.string().max(1_000).optional(),
    project: z.string().min(1).max(200).optional(),
    cwd: z.string().min(1).optional(),
    scopes: scopesSchema.optional(),
    files: z.array(z.string().min(1).max(500)).max(50).optional(),
    max_bytes: z.number().int().positive().max(1_000_000).optional(),
    compact: z.boolean().default(false),
    force_no_match: z.boolean().default(false),
  })
  .strict();

const searchInput = z
  .object({
    query: nonEmpty('query', 1_000),
    project: z.string().min(1).max(200).optional(),
    all_projects: z.boolean().default(false),
    scopes: scopesSchema.optional(),
    type: typeSchema.optional(),
    statuses: statusesSchema.optional(),
    mode: modeSchema.default('default'),
    pinned: z.boolean().optional(),
    limit: z.number().int().min(1).max(200).optional(),
    cwd: z.string().min(1).optional(),
    force_no_match: z.boolean().default(false),
  })
  .strict();

const getInput = z
  .object({
    id: z.string().min(1).max(100),
    history: z.boolean().default(false),
    history_limit: z.number().int().min(1).max(100).default(50),
    history_cursor: z.string().min(1).optional(),
    include_deleted: z.boolean().default(false),
  })
  .strict();

const contextInput = z
  .object({
    project: z.string().min(1).max(200).optional(),
    all_projects: z.boolean().default(false),
    scopes: scopesSchema.optional(),
    type: typeSchema.optional(),
    budget_bytes: z.number().int().positive().max(1_000_000).optional(),
    compact: z.boolean().default(false),
    older_history: z.boolean().default(false),
    limit: z.number().int().min(1).max(500).optional(),
    cwd: z.string().min(1).optional(),
  })
  .strict();

const saveInput = z
  .object({
    title: nonEmpty('title', 20_000),
    content: nonEmpty('content', 4_000_000),
    type: typeSchema.optional(),
    scope: scopeSchema.optional(),
    origin: z.enum(ORIGINS).optional(),
    topic_key: z.string().min(1).max(120).optional(),
    tags: z.array(TagSchema).max(200).optional(),
    project: z.string().min(1).max(200).optional(),
    language: z.string().min(2).max(20).optional(),
    cwd: z.string().min(1).optional(),
    client_request_id: clientRequestIdSchema.optional(),
  })
  .strict();

const timelineInput = z
  .object({
    project: z.string().min(1).max(200).optional(),
    all_projects: z.boolean().default(false),
    scopes: scopesSchema.optional(),
    type: typeSchema.optional(),
    statuses: statusesSchema.optional(),
    pinned: z.boolean().optional(),
    since: z.string().min(1).optional(),
    until: z.string().min(1).optional(),
    limit: z.number().int().min(1).max(500).default(20),
    offset: z.number().int().min(0).default(0),
    cwd: z.string().min(1).optional(),
  })
  .strict();

const updateInput = z
  .object({
    id: z.string().min(1).max(100),
    title: nonEmpty('title', 20_000).optional(),
    content: nonEmpty('content', 4_000_000).optional(),
    type: typeSchema.optional(),
    scope: scopeSchema.optional(),
    topic_key: z.string().min(1).max(120).nullable().optional(),
    clear_topic_key: z.boolean().optional(),
    tags: z.array(TagSchema).max(200).optional(),
    reason: z.string().max(500).optional(),
    expected_revision: z.number().int().positive().optional(),
    client_request_id: clientRequestIdSchema.optional(),
  })
  .strict();

const reviewInput = z
  .object({
    project: z.string().min(1).max(200).optional(),
    all_projects: z.boolean().default(false),
    scopes: scopesSchema.optional(),
    limit: z.number().int().min(1).max(500).default(50),
    confirm: z.string().min(1).max(100).optional(),
    approve: z.string().min(1).max(100).optional(),
    archive: z.string().min(1).max(100).optional(),
    cwd: z.string().min(1).optional(),
  })
  .strict();

const deleteInput = z
  .object({
    id: z.string().min(1).max(100),
    hard: z.boolean().default(false),
  })
  .strict();

const pinInput = z
  .object({
    id: z
      .string()
      .regex(/^obs_[0-9A-HJKMNP-TV-Z]{26}$/, 'Use a full obs_<ULID> identifier.'),
    cwd: z.string().min(1).optional(),
  })
  .strict();

const listProjectsInput = z
  .object({
    include_archived: z.boolean().default(false),
  })
  .strict();

const projectArchiveInput = z
  .object({
    project: z.string().min(1).max(200),
    archived: z.boolean().default(true),
  })
  .strict();

const projectRenameInput = z
  .object({
    project: z.string().min(1).max(200),
    name: z.string().min(1).max(200),
  })
  .strict();

const projectDeleteInput = z
  .object({
    project: z.string().min(1).max(200),
    confirm: nonEmpty('confirm', 200),
    force: z.boolean().default(false),
  })
  .strict();

const sessionStartInput = z
  .object({
    host: z.string().min(1).max(100).optional(),
    agent: z.string().min(1).max(100).optional(),
    directory: z.string().min(1).max(4_096).optional(),
    project: z.string().min(1).max(200).optional(),
    cwd: z.string().min(1).optional(),
    resume: z.boolean().default(false),
    parent_session_id: z.string().min(1).max(100).optional(),
    lease_minutes: z.number().int().min(1).max(1_440).default(30),
    client_request_id: clientRequestIdSchema.optional(),
  })
  .strict();

const sessionEndInput = z
  .object({
    session_id: z.string().min(1).max(100),
    client_request_id: clientRequestIdSchema.optional(),
  })
  .strict();

const sessionSummaryInput = z
  .object({
    session_id: z.string().min(1).max(100),
    ...summaryFields,
    client_request_id: clientRequestIdSchema.optional(),
  })
  .strict();

const sessionFinalizeInput = z
  .object({
    session_id: z.string().min(1).max(100),
    ...summaryFields,
    goal_outcome: z.enum(['met', 'unmet']).optional(),
    goal_skill_ids: z.array(z.string().min(1).max(120)).max(50).optional(),
    client_request_id: clientRequestIdSchema.optional(),
  })
  .strict();

const currentProjectInput = z
  .object({
    project: z.string().min(1).max(200).optional(),
    cwd: z.string().min(1).optional(),
  })
  .strict();

const savePromptInput = z
  .object({
    content: nonEmpty('content', 4_000_000),
    project: z.string().min(1).max(200).optional(),
    cwd: z.string().min(1).optional(),
    source_inbox_id: z.string().min(1).max(200).optional(),
    opt_in: z.boolean().default(false),
  })
  .strict();

const exportInput = z
  .object({
    project: z.string().min(1).max(200).optional(),
    scope: z.union([scopeSchema, z.literal('all')]).optional(),
    include_prompts: z.boolean().default(false),
    include_drafts: z.boolean().default(false),
    include_archived: z.boolean().default(false),
    cwd: z.string().min(1).optional(),
  })
  .strict();

const importInput = z
  .object({
    payload: z.record(z.string(), z.unknown()),
  })
  .strict();

const statsInput = z
  .object({
    days: z.number().int().min(1).max(365).optional(),
    project: z.string().min(1).max(200).optional(),
    all_projects: z.boolean().default(false),
  })
  .strict();

const ledgerInput = z
  .object({
    limit: z.number().int().min(1).max(200).default(50),
    event_type: z.string().min(1).max(100).optional(),
    entity_type: z.string().min(1).max(100).optional(),
    entity_id: z.string().min(1).max(200).optional(),
    skill_id: z.string().min(1).max(200).optional(),
    query_hash: z.string().min(1).max(128).optional(),
    session_id: z.string().min(1).max(100).optional(),
    actor_id: z.string().min(1).max(100).optional(),
  })
  .strict();

const skillCreateInput = z
  .object({
    name: nonEmpty('name', 200),
    slug: z
      .string()
      .min(1)
      .max(80)
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
      .optional(),
    summary: z.string().max(2_000).optional(),
    trigger: nonEmpty('trigger', 4_000),
    steps: skillItemsSchema('steps', 50),
    checks: skillItemsSchema('checks', 50),
    why: nonEmpty('why', 4_000),
    anti_patterns: skillOptionalItemsSchema('anti_patterns', 50).default([]),
    references: skillOptionalItemsSchema('references', 50).default([]),
    tags: z.array(TagSchema).max(200).optional(),
    scope: scopeSchema.optional(),
    project: z.string().min(1).max(200).optional(),
    cwd: z.string().min(1).optional(),
    language: z.string().min(2).max(20).optional(),
    client_request_id: clientRequestIdSchema.optional(),
  })
  .strict();

const skillUpdateInput = z
  .object({
    id: z.string().min(1).max(120),
    name: nonEmpty('name', 200).optional(),
    summary: z.string().max(2_000).optional(),
    trigger: nonEmpty('trigger', 4_000).optional(),
    steps: skillItemsSchema('steps', 50).optional(),
    checks: skillItemsSchema('checks', 50).optional(),
    why: nonEmpty('why', 4_000).optional(),
    anti_patterns: skillOptionalItemsSchema('anti_patterns', 50).optional(),
    references: skillOptionalItemsSchema('references', 50).optional(),
    tags: z.array(TagSchema).max(200).optional(),
    reason: z.string().max(500).optional(),
    expected_version: z.number().int().positive().optional(),
    client_request_id: clientRequestIdSchema.optional(),
  })
  .strict();

const skillGetInput = z
  .object({
    id: z.string().min(1).max(120),
    history: z.boolean().default(false),
    history_limit: z.number().int().min(1).max(100).default(50),
  })
  .strict();

const skillSearchInput = z
  .object({
    query: z.string().max(1_000).optional(),
    project: z.string().min(1).max(200).optional(),
    all_projects: z.boolean().default(false),
    scopes: scopesSchema.optional(),
    statuses: skillStatusesSchema.optional(),
    include_drafts: z.boolean().default(false),
    mode: modeSchema.default('default'),
    limit: z.number().int().min(1).max(50).optional(),
    cwd: z.string().min(1).optional(),
    force_no_match: z.boolean().default(false),
  })
  .strict();

const skillTestInput = z
  .object({
    id: z.string().min(1).max(120),
    query: z.string().max(1_000).optional(),
    queries: z.array(z.string().min(1).max(1_000)).max(20).optional(),
  })
  .strict();

const skillOutcomeInput = z
  .object({
    id: z.string().min(1).max(120),
    outcome: skillOutcomeSchema,
    source: skillOutcomeSourceSchema,
    evidence: z.string().max(20_000).optional(),
    session_id: z.string().min(1).max(100).optional(),
    host: z.string().min(1).max(100).optional(),
    skill_version: z.number().int().positive().optional(),
    actor_key: z.string().min(1).max(100).optional(),
    actor: z.string().min(1).max(100).optional(),
    client_request_id: clientRequestIdSchema.optional(),
  })
  .strict();

const skillCandidatesInput = z
  .object({
    project: z.string().min(1).max(200).optional(),
    cwd: z.string().min(1).optional(),
    status: z.enum(SKILL_CANDIDATE_STATUSES).optional(),
    limit: z.number().int().min(1).max(100).default(20),
    dedupe_key: z.string().min(1).max(200).optional(),
    evidence: z
      .union([
        z.string().max(20_000),
        z.array(z.string().max(5_000)).max(50),
        z.record(z.string(), z.unknown()),
      ])
      .optional(),
    decision: z.enum(['drafted', 'dismissed']).optional(),
    client_request_id: clientRequestIdSchema.optional(),
  })
  .strict();

const skillPromoteInput = z
  .object({
    id: z.string().min(1).max(120),
    target_scope: scopeSchema.optional(),
    approve: z.boolean().default(false),
    reason: z.string().max(500).optional(),
    client_request_id: clientRequestIdSchema.optional(),
  })
  .strict();

const skillDeprecateInput = z
  .object({
    id: z.string().min(1).max(120),
    reason: z.string().max(500).optional(),
    archive: z.boolean().default(false),
    client_request_id: clientRequestIdSchema.optional(),
  })
  .strict();

const skillBlockSchema = z.enum(SKILL_BLOCKS);

const skillTreeInput = z
  .object({
    project: z.string().min(1).max(200).optional(),
    cwd: z.string().min(1).optional(),
    all_projects: z.boolean().default(false),
    scopes: scopesSchema.optional(),
    statuses: skillStatusesSchema.optional(),
  })
  .strict();

const skillRefreshInput = z
  .object({
    id: z.string().min(1).max(120),
    blocks: z.array(skillBlockSchema).min(1).max(5).optional(),
    trigger: nonEmpty('trigger', 4_000).optional(),
    steps: skillItemsSchema('steps', 50).optional(),
    checks: skillItemsSchema('checks', 50).optional(),
    why: nonEmpty('why', 4_000).optional(),
    anti_patterns: skillOptionalItemsSchema('anti_patterns', 50).optional(),
    references: skillOptionalItemsSchema('references', 50).optional(),
    reason: z.string().max(500).optional(),
    expected_version: z.number().int().positive().optional(),
    client_request_id: clientRequestIdSchema.optional(),
  })
  .strict();

const skillExportMdInput = z
  .object({
    id: z.string().min(1).max(120),
    include_private: z.boolean().default(false),
  })
  .strict();

const skillImportMdInput = z
  .object({
    markdown: z.string().min(1).max(100_000),
    project: z.string().min(1).max(200).optional(),
    cwd: z.string().min(1).optional(),
    scope: scopeSchema.optional(),
    on_conflict: z.enum(['error', 'skip']).default('error'),
    client_request_id: clientRequestIdSchema.optional(),
  })
  .strict();

const stringListSchema = (field: string, maxItems = 100, maxItem = 4_000) =>
  z.array(nonEmpty(field, maxItem)).max(maxItems);

const projectContextGetInput = z
  .object({
    project: z.string().min(1).max(200).optional(),
    cwd: z.string().min(1).optional(),
    scope: scopeSchema.optional(),
    history: z.boolean().default(false),
    history_limit: z.number().int().min(1).max(100).default(50),
  })
  .strict();

const projectContextSaveInput = z
  .object({
    project: z.string().min(1).max(200).optional(),
    cwd: z.string().min(1).optional(),
    name: z.string().min(1).max(200).optional(),
    scope: scopeSchema.optional(),
    goals: stringListSchema('goals').optional(),
    conventions: stringListSchema('conventions').optional(),
    constraints: stringListSchema('constraints').optional(),
    references: z.array(nonEmpty('references', 1_000)).max(100).optional(),
    reason: z.string().max(500).optional(),
    expected_version: z.number().int().positive().optional(),
    client_request_id: clientRequestIdSchema.optional(),
  })
  .strict();

const decisionEvaluateInput = z
  .object({
    situation: nonEmpty('situation', 4_000),
    tags: z.array(nonEmpty('tags', 80)).max(50).default([]),
    project: z.string().min(1).max(200).optional(),
    cwd: z.string().min(1).optional(),
    session_id: z.string().min(1).max(100).optional(),
  })
  .strict();

const decisionForInput = z
  .object({
    situation: nonEmpty('situation', 4_000),
    project: z.string().min(1).max(200).optional(),
    all_projects: z.boolean().default(false),
    cwd: z.string().min(1).optional(),
    budget_bytes: z.number().int().min(256).max(16_384).default(4_096),
    include_superseded: z.boolean().default(false),
    limit: z.number().int().min(1).max(20).default(5),
  })
  .strict();

const workQueueSchema = z.enum(AUTOMATION_CATEGORIES);
const workQueuesSchema = z.array(workQueueSchema).min(1).max(AUTOMATION_CATEGORIES.length);
const workActionSchema = z.enum(WORK_ACTIONS);
const workLeaseOutcomeSchema = z.enum(WORK_LEASE_OUTCOMES);
const confidenceSchema = z.number().min(0).max(1);
const relationKindSchema = z.enum([
  'related',
  'compatible',
  'scoped',
  'conflicts_with',
  'supersedes',
  'not_conflict',
]);

const judgeInput = z
  .object({
    judgment_id: z.string().min(1).max(120).optional(),
    relation_id: z.string().min(1).max(120).optional(),
    source_id: z.string().min(1).max(100).optional(),
    target_id: z.string().min(1).max(100).optional(),
    relation: relationKindSchema,
    confidence: z.number().min(0).max(1),
    reason: z.string().max(1_000).optional(),
    evidence: z.string().max(4_000).optional(),
    client_request_id: clientRequestIdSchema.optional(),
  })
  .strict();

const compareInput = z
  .object({
    source_id: z.string().min(1).max(100),
    target_id: z.string().min(1).max(100),
    relation: relationKindSchema,
    confidence: z.number().min(0).max(1),
    reason: z.string().max(1_000).optional(),
    evidence: z.string().max(4_000).optional(),
    client_request_id: clientRequestIdSchema.optional(),
  })
  .strict();

const consolidateInput = z
  .object({
    source_id: z.string().min(1).max(100),
    target_id: z.string().min(1).max(100),
    title: nonEmpty('title', 20_000).optional(),
    content: nonEmpty('content', 4_000_000).optional(),
    tags: z.array(TagSchema).max(200).optional(),
    reason: z.string().max(500).optional(),
    confirm: z.boolean().default(false),
    fingerprint: z.string().min(8).max(128).optional(),
    client_request_id: clientRequestIdSchema.optional(),
  })
  .strict();

const obsidianExportInput = z
  .object({
    vault_path: z.string().min(1).max(4_096),
    project: z.string().min(1).max(200).optional(),
    cwd: z.string().min(1).optional(),
    graph_config: z.enum(['preserve', 'force', 'skip']).default('preserve'),
    on_human_edit: z.enum(['preserve', 'force']).default('preserve'),
    include_archived: z.boolean().default(false),
  })
  .strict();

const obsidianIndexInput = z
  .object({
    vault_path: z.string().min(1).max(4_096),
    include_globs: z.array(nonEmpty('include_globs', 200)).max(50).optional(),
    exclude_globs: z.array(nonEmpty('exclude_globs', 200)).max(50).optional(),
    max_file_bytes: z.number().int().min(64).max(10_000_000).optional(),
    max_files: z.number().int().min(1).max(100_000).optional(),
    include_private: z.boolean().default(false),
  })
  .strict();

const embeddingsStatusInput = z
  .object({
    project: z.string().min(1).max(200).optional(),
    cwd: z.string().min(1).optional(),
    all_projects: z.boolean().default(false),
  })
  .strict();

const embeddingsReindexInput = z
  .object({
    project: z.string().min(1).max(200).optional(),
    cwd: z.string().min(1).optional(),
    all_projects: z.boolean().default(false),
    force: z.boolean().default(false),
  })
  .strict();

function mapSummaryFields(args: {
  title?: string | undefined;
  summary?: string | undefined;
  goal?: string | undefined;
  instructions?: string[] | undefined;
  discoveries?: string[] | undefined;
  accomplished?: string[] | undefined;
  next_steps?: string[] | undefined;
  relevant_files?: string[] | undefined;
}): {
  title?: string;
  summary?: string;
  goal?: string;
  instructions?: string[];
  discoveries?: string[];
  accomplished?: string[];
  nextSteps?: string[];
  relevantFiles?: string[];
} {
  const result: {
    title?: string;
    summary?: string;
    goal?: string;
    instructions?: string[];
    discoveries?: string[];
    accomplished?: string[];
    nextSteps?: string[];
    relevantFiles?: string[];
  } = {};
  if (args.title !== undefined) result.title = args.title;
  if (args.summary !== undefined) result.summary = args.summary;
  if (args.goal !== undefined) result.goal = args.goal;
  if (args.instructions !== undefined) result.instructions = args.instructions;
  if (args.discoveries !== undefined) result.discoveries = args.discoveries;
  if (args.accomplished !== undefined) result.accomplished = args.accomplished;
  if (args.next_steps !== undefined) result.nextSteps = args.next_steps;
  if (args.relevant_files !== undefined) result.relevantFiles = args.relevant_files;
  return result;
}

export const TOOLS: readonly ToolDefinition[] = [
  defineTool({
    name: 'memory_assist',
    description:
      'Start-of-work context bundle for a project: recent handoffs/session summaries, relevant observations (by intent or recency), budgeted compact text and next actions. Honest no_match when nothing applies.',
    inputSchema: assistInput,
    handler: (args, ctx) =>
      ctx.service.assistAsync({
        kind: args.kind,
        ...(args.intent !== undefined ? { intent: args.intent } : {}),
        ...(args.project !== undefined ? { project: args.project } : {}),
        ...(args.cwd !== undefined ? { cwd: args.cwd } : {}),
        ...(args.scopes !== undefined ? { scopes: args.scopes } : {}),
        files: args.files ?? [],
        ...(args.max_bytes !== undefined ? { budgetBytes: args.max_bytes } : {}),
        compact: args.compact,
        forceNoMatch: args.force_no_match,
      }),
  }),
  defineTool({
    name: 'memory_search',
    description:
      'Search approved observations in the current project with FTS5 (accent-insensitive), complete-first default ranking, filters and honest no_match. Use memory_get for full content.',
    inputSchema: searchInput,
    handler: (args, ctx) => {
      const input: SearchInput = {
        query: args.query,
        allProjects: args.all_projects,
        mode: args.mode,
        forceNoMatch: args.force_no_match,
      };
      if (args.project !== undefined) input.project = args.project;
      if (args.scopes !== undefined) input.scopes = args.scopes;
      if (args.type !== undefined) input.type = args.type;
      if (args.statuses !== undefined) input.statuses = args.statuses;
      if (args.pinned !== undefined) input.pinned = args.pinned;
      if (args.limit !== undefined) input.limit = args.limit;
      if (args.cwd !== undefined) input.cwd = args.cwd;
      return ctx.service.searchAsync(input);
    },
  }),
  defineTool({
    name: 'memory_get',
    description:
      'Get one observation by full obs_<ULID>, optionally with paginated version history. Soft-deleted observations require include_deleted.',
    inputSchema: getInput,
    handler: (args, ctx) =>
      ctx.service.getObservation(args.id, {
        history: args.history,
        historyLimit: args.history_limit,
        ...(args.history_cursor !== undefined ? { historyCursor: args.history_cursor } : {}),
        includeDeleted: args.include_deleted,
      }),
  }),
  defineTool({
    name: 'memory_context',
    description:
      'Build project context text within a byte budget (16 KiB default, 64 KiB max), with UTF-8 safe truncation, compact mode and optional older_history buckets. Use explicitly, not on every turn.',
    inputSchema: contextInput,
    handler: (args, ctx) => {
      const input: ContextInput = {
        allProjects: args.all_projects,
        compact: args.compact,
        olderHistory: args.older_history,
      };
      if (args.project !== undefined) input.project = args.project;
      if (args.scopes !== undefined) input.scopes = args.scopes;
      if (args.type !== undefined) input.type = args.type;
      if (args.budget_bytes !== undefined) input.budgetBytes = args.budget_bytes;
      if (args.limit !== undefined) input.limit = args.limit;
      if (args.cwd !== undefined) input.cwd = args.cwd;
      return ctx.service.context(input);
    },
  }),
  defineTool({
    name: 'memory_save',
    description:
      'Save verified, durable knowledge as an observation. Redacts <private> blocks and high-confidence secrets before UTF-8 truncation; supports topic_key upsert, dedupe and client_request_id idempotency.',
    inputSchema: saveInput,
    handler: (args, ctx) => {
      const input: SaveObservationInput = { title: args.title, content: args.content };
      if (args.type !== undefined) input.type = args.type;
      if (args.scope !== undefined) input.scope = args.scope;
      if (args.origin !== undefined) input.origin = args.origin;
      if (args.topic_key !== undefined) input.topicKey = args.topic_key;
      if (args.tags !== undefined) input.tags = args.tags;
      if (args.project !== undefined) input.project = args.project;
      if (args.language !== undefined) input.language = args.language;
      if (args.cwd !== undefined) input.cwd = args.cwd;
      if (args.client_request_id !== undefined) input.clientRequestId = args.client_request_id;
      return ctx.service.saveAsync(input);
    },
  }),
  defineTool({
    name: 'memory_timeline',
    description:
      'List recent approved observations in chronological (updated_at desc) order with filters and pagination.',
    inputSchema: timelineInput,
    handler: (args, ctx) => {
      const input: TimelineInput = {
        allProjects: args.all_projects,
        limit: args.limit,
        offset: args.offset,
      };
      if (args.project !== undefined) input.project = args.project;
      if (args.scopes !== undefined) input.scopes = args.scopes;
      if (args.type !== undefined) input.type = args.type;
      if (args.statuses !== undefined) input.statuses = args.statuses;
      if (args.pinned !== undefined) input.pinned = args.pinned;
      if (args.since !== undefined) input.since = args.since;
      if (args.until !== undefined) input.until = args.until;
      if (args.cwd !== undefined) input.cwd = args.cwd;
      return ctx.service.timeline(input);
    },
  }),
  defineTool({
    name: 'memory_update',
    description:
      'Update an observation by full ID preserving a previous-content version snapshot. Supports optimistic locking (expected_revision), topic_key changes/clear and client_request_id idempotency.',
    inputSchema: updateInput,
    handler: (args, ctx) => {
      if (args.clear_topic_key === true && args.topic_key !== undefined && args.topic_key !== null) {
        throw new MemoriumError(
          'invalid_argument',
          'clear_topic_key cannot be combined with topic_key.',
          'Provide topic_key to set it, or clear_topic_key=true to remove it.',
        );
      }
      const input: UpdateObservationInput = {};
      if (args.title !== undefined) input.title = args.title;
      if (args.content !== undefined) input.content = args.content;
      if (args.type !== undefined) input.type = args.type;
      if (args.scope !== undefined) input.scope = args.scope;
      if (args.clear_topic_key === true) input.topicKey = null;
      else if (args.topic_key !== undefined) input.topicKey = args.topic_key;
      if (args.tags !== undefined) input.tags = args.tags;
      if (args.reason !== undefined) input.reason = args.reason;
      if (args.expected_revision !== undefined) input.expectedRevision = args.expected_revision;
      if (args.client_request_id !== undefined) input.clientRequestId = args.client_request_id;
      return ctx.service.updateObservation(args.id, input);
    },
  }),
  defineTool({
    name: 'memory_pin',
    description:
      'Pin an observation by full obs_<ULID>. Idempotent: pinning an already-pinned observation is a no-op; otherwise increments revision, sets pinned_at/pinned_by and records a pin ledger event.',
    inputSchema: pinInput,
    handler: (args, ctx) => ctx.service.pinObservation(args.id, { pinned: true }),
  }),
  defineTool({
    name: 'memory_unpin',
    description:
      'Unpin an observation by full obs_<ULID>. Idempotent: unpinning an unpinned observation is a no-op; otherwise increments revision, clears pinned_at/pinned_by and records a pin ledger event.',
    inputSchema: pinInput,
    handler: (args, ctx) => ctx.service.pinObservation(args.id, { pinned: false }),
  }),
  defineTool({
    name: 'memory_review',
    description:
      'List observations due for review and pending drafts, or confirm/approve/archive one observation by full ID. Never deletes.',
    inputSchema: reviewInput,
    handler: (args, ctx) => {
      const input: ReviewInput = { allProjects: args.all_projects, limit: args.limit };
      if (args.project !== undefined) input.project = args.project;
      if (args.scopes !== undefined) input.scopes = args.scopes;
      if (args.confirm !== undefined) input.confirm = args.confirm;
      if (args.approve !== undefined) input.approve = args.approve;
      if (args.archive !== undefined) input.archive = args.archive;
      if (args.cwd !== undefined) input.cwd = args.cwd;
      return ctx.service.review(input);
    },
  }),
  defineTool({
    name: 'memory_delete',
    description:
      'Admin: soft-delete an observation by default, or permanently delete it with hard=true (audited ledger event).',
    inputSchema: deleteInput,
    handler: (args, ctx) => ctx.service.deleteObservation(args.id, { hard: args.hard }),
  }),
  defineTool({
    name: 'memory_session_start',
    description:
      'Start an agent session for the resolved project with a local runtime lease. resume=true continues from a previous session using a new ID without reopening the root session.',
    inputSchema: sessionStartInput,
    handler: (args, ctx) =>
      ctx.service.sessionStart({
        host: args.host ?? ctx.profile,
        ...(args.agent !== undefined ? { agent: args.agent } : {}),
        ...(args.directory !== undefined ? { directory: args.directory } : {}),
        ...(args.cwd !== undefined ? { cwd: args.cwd } : {}),
        ...(args.host !== undefined ? { host: args.host } : {}),
        ...(args.project !== undefined ? { project: args.project } : {}),
        resume: args.resume,
        ...(args.parent_session_id !== undefined ? { parentSessionId: args.parent_session_id } : {}),
        leaseMinutes: args.lease_minutes,
        ...(args.client_request_id !== undefined ? { clientRequestId: args.client_request_id } : {}),
      }),
  }),
  defineTool({
    name: 'memory_session_end',
    description:
      'End an active session without a summary (no finalization journal). Retrying an ended session returns session_already_ended; use memory_session_finalize for durable handoff.',
    inputSchema: sessionEndInput,
    handler: (args, ctx) =>
      ctx.service.sessionEnd({
        sessionId: args.session_id,
        ...(args.client_request_id !== undefined ? { clientRequestId: args.client_request_id } : {}),
      }),
  }),
  defineTool({
    name: 'memory_session_summary',
    description:
      'Create or update the structured session_summary observation linked to an active session (goal, instructions, discoveries, accomplished, next steps, relevant files). Idempotent by content and client_request_id.',
    inputSchema: sessionSummaryInput,
    handler: (args, ctx) =>
      ctx.service.sessionSummary({
        sessionId: args.session_id,
        ...mapSummaryFields(args),
        ...(args.client_request_id !== undefined ? { clientRequestId: args.client_request_id } : {}),
      }),
  }),
  defineTool({
    name: 'memory_session_finalize',
    description:
      'Atomically write/update the session summary observation, close the session and record a local finalization journal entry. Optional goal_outcome="unmet" records a local goal_unmet signal (no content) and applies a negative outcome to skills used/primed in the session. Retrying the same session returns already_finalized=true without duplicates or reopening.',
    inputSchema: sessionFinalizeInput,
    handler: (args, ctx) =>
      ctx.service.sessionFinalize({
        sessionId: args.session_id,
        ...mapSummaryFields(args),
        ...(args.goal_outcome !== undefined ? { goalOutcome: args.goal_outcome } : {}),
        ...(args.goal_skill_ids !== undefined ? { goalSkillIds: args.goal_skill_ids } : {}),
        ...(args.client_request_id !== undefined ? { clientRequestId: args.client_request_id } : {}),
      }),
  }),
  defineTool({
    name: 'memory_current_project',
    description:
      'Resolve the current project from explicit project, MEMORIUM_PROJECT, .memorium/config.json, git/cwd aliases or directory name without exposing absolute paths.',
    inputSchema: currentProjectInput,
    handler: (args, ctx) =>
      ctx.service.currentProject({
        ...(args.project !== undefined ? { project: args.project } : {}),
        ...(args.cwd !== undefined ? { cwd: args.cwd } : {}),
      }),
  }),
  defineTool({
    name: 'memory_list_projects',
    description:
      'List known projects in the workspace with their live observation counts. Archived projects are hidden unless include_archived=true.',
    inputSchema: listProjectsInput,
    handler: (args, ctx) => {
      const listed = ctx.service.listProjects({ includeArchived: args.include_archived });
      return {
        count: listed.projects.length,
        include_archived: args.include_archived,
        projects: listed.projects.map((project) => ({
          id: project.id,
          canonical_name: project.canonical_name,
          observation_count: project.observation_count,
          created_at: project.created_at,
          archived_at: project.archived_at,
        })),
      };
    },
  }),
  defineTool({
    name: 'memory_project_archive',
    description:
      'Archive (default archived=true) or unarchive (archived=false) a project by canonical name, alias or prj_<ULID>. Reversible via archived_at; never deletes data.',
    inputSchema: projectArchiveInput,
    handler: (args, ctx) =>
      ctx.service.archiveProject(args.project, { archived: args.archived }),
  }),
  defineTool({
    name: 'memory_project_rename',
    description:
      'Rename a project (canonical name normalized and validated). Rejects conflicts with an existing canonical name or another project alias; preserves aliases.',
    inputSchema: projectRenameInput,
    handler: (args, ctx) =>
      ctx.service.renameProject(args.project, { name: args.name }),
  }),
  defineTool({
    name: 'memory_project_delete',
    description:
      'Admin: delete a project. Empty projects require confirm equal to the canonical name. Non-empty projects require confirm equal to the canonical name AND force=true for an explicit purge (transactional, audited, with tombstones); active sessions block purging.',
    inputSchema: projectDeleteInput,
    handler: (args, ctx) =>
      ctx.service.deleteProject(args.project, {
        confirm: args.confirm,
        force: args.force,
      }),
  }),
  defineTool({
    name: 'memory_stats',
    description:
      'Operational statistics plus the local value receipt: schema/table counts, ledger totals, estimated token savings versus a reference corpus dump, search/assist hit rates, no_match rate, usage/outcomes per skill and actor, and per-skill capture break-even estimates. Includes sample size and formulas; team aggregates are suppressed with few active actors while your own trace stays visible. Counts only, never content.',
    inputSchema: statsInput,
    handler: (args, ctx) => {
      const receipt = ctx.service.valueReceipt({
        ...(args.days !== undefined ? { days: args.days } : {}),
        ...(args.project !== undefined ? { project: args.project } : {}),
        allProjects: args.all_projects,
      });
      return { ...ctx.service.stats(), value_receipt: receipt };
    },
  }),
  defineTool({
    name: 'memory_doctor',
    description:
      'Read-only health check: migrations/checksums, schema tables, integrity, foreign keys, FTS5, PRAGMAs, workspace and MCP profile/version.',
    inputSchema: emptyInput,
    handler: (_args, ctx) => {
      const report = ctx.service.doctorReport(ctx.profile);
      const checks = [
        ...report.checks,
        {
          id: 'mcp',
          ok: true,
          detail: `profile=${ctx.profile} version=${ctx.version}`,
        },
      ];
      return {
        ...report,
        checks,
        healthy: checks.every((check) => check.ok),
        memory_version: MEMORIUM_VERSION,
        profile: ctx.profile,
      };
    },
  }),
  defineTool({
    name: 'memory_save_prompt',
    description:
      'Opt-in prompt capture (OFF by default). Requires opt_in=true; content is redacted/truncated, stored locally, excluded from export by default, and deduplicated by source_inbox_id.',
    inputSchema: savePromptInput,
    handler: (args, ctx) =>
      ctx.service.savePrompt({
        content: args.content,
        optIn: args.opt_in,
        ...(args.project !== undefined ? { project: args.project } : {}),
        ...(args.cwd !== undefined ? { cwd: args.cwd } : {}),
        ...(args.source_inbox_id !== undefined ? { sourceInboxId: args.source_inbox_id } : {}),
      }),
  }),
  defineTool({
    name: 'memory_export',
    description:
      'Admin: export a versioned JSON payload with checksum. Excludes private scope always, and prompts/drafts/archived unless opted in.',
    inputSchema: exportInput,
    handler: (args, ctx) => {
      const input: ExportInput = {
        includePrompts: args.include_prompts,
        includeDrafts: args.include_drafts,
        includeArchived: args.include_archived,
      };
      if (args.project !== undefined) input.project = args.project;
      if (args.scope !== undefined) input.scope = args.scope;
      if (args.cwd !== undefined) input.cwd = args.cwd;
      return ctx.service.exportData(input);
    },
  }),
  defineTool({
    name: 'memory_import',
    description:
      'Admin: transactionally import a versioned Memorium export payload after validating format, version, checksum, schema and references. Fails atomically on conflicts.',
    inputSchema: importInput,
    handler: (args, ctx) => ctx.service.importData(args.payload),
  }),
  defineTool({
    name: 'memory_ledger',
    description:
      'Read the append-only ledger (newest first) with optional filters (event_type, entity_type, entity_id, skill_id, query_hash, session_id, actor_id). Admin sees all workspace events; in the agent profile it only returns the authenticated actor own trace (skills loaded, outcomes, no_match), excluding administrative/security events and private-scope entities. Contains IDs, hashes and redacted metadata, never content.',
    inputSchema: ledgerInput,
    handler: (args, ctx) =>
      ctx.service.ledger({
        limit: args.limit,
        ...(args.event_type !== undefined ? { eventType: args.event_type } : {}),
        ...(args.entity_type !== undefined ? { entityType: args.entity_type } : {}),
        ...(args.entity_id !== undefined ? { entityId: args.entity_id } : {}),
        ...(args.skill_id !== undefined ? { skillId: args.skill_id } : {}),
        ...(args.query_hash !== undefined ? { queryHash: args.query_hash } : {}),
        ...(args.session_id !== undefined ? { sessionId: args.session_id } : {}),
        ...(args.actor_id !== undefined ? { actorId: args.actor_id } : {}),
      }),
  }),
  defineTool({
    name: 'skill_create',
    description:
      'Create a procedurally reusable skill (trigger, steps, checks, why; optional anti-patterns/references). Always born as draft, only visible to its author, and never shown in assist/search until explicitly approved.',
    inputSchema: skillCreateInput,
    handler: (args, ctx) => {
      const input: SkillCreateInput = {
        name: args.name,
        trigger: args.trigger,
        steps: args.steps,
        checks: args.checks,
        why: args.why,
        antiPatterns: args.anti_patterns,
        references: args.references,
      };
      if (args.slug !== undefined) input.slug = args.slug;
      if (args.summary !== undefined) input.summary = args.summary;
      if (args.tags !== undefined) input.tags = args.tags;
      if (args.scope !== undefined) input.scope = args.scope;
      if (args.project !== undefined) input.project = args.project;
      if (args.cwd !== undefined) input.cwd = args.cwd;
      if (args.language !== undefined) input.language = args.language;
      if (args.client_request_id !== undefined) input.clientRequestId = args.client_request_id;
      return ctx.service.skillCreate(input);
    },
  }),
  defineTool({
    name: 'skill_update',
    description:
      'Update a draft or approved skill. Creates a new version snapshot; updating an approved skill resets it to draft (no in-place edits). Only touched freshness blocks are refreshed.',
    inputSchema: skillUpdateInput,
    handler: (args, ctx) => {
      const input: SkillUpdateInput = {};
      if (args.name !== undefined) input.name = args.name;
      if (args.summary !== undefined) input.summary = args.summary;
      if (args.trigger !== undefined) input.trigger = args.trigger;
      if (args.steps !== undefined) input.steps = args.steps;
      if (args.checks !== undefined) input.checks = args.checks;
      if (args.why !== undefined) input.why = args.why;
      if (args.anti_patterns !== undefined) input.antiPatterns = args.anti_patterns;
      if (args.references !== undefined) input.references = args.references;
      if (args.tags !== undefined) input.tags = args.tags;
      if (args.reason !== undefined) input.reason = args.reason;
      if (args.expected_version !== undefined) input.expectedVersion = args.expected_version;
      if (args.client_request_id !== undefined) input.clientRequestId = args.client_request_id;
      return ctx.service.skillUpdate(args.id, input);
    },
  }),
  defineTool({
    name: 'skill_get',
    description:
      'Get one skill by full skl_<ULID>, unique prefix or exact slug, with freshness per block, outcome strength components and optional version history. Drafts are only visible to their author.',
    inputSchema: skillGetInput,
    handler: (args, ctx) =>
      ctx.service.skillGet(args.id, {
        history: args.history,
        historyLimit: args.history_limit,
      }),
  }),
  defineTool({
    name: 'skill_search',
    description:
      'Search approved skills with FTS5 lexical ranking fused into RRF * scope * strength * freshness. Honest no_match with reason and suggested_queries; drafts only if include_drafts=true and owned by the caller.',
    inputSchema: skillSearchInput,
    handler: (args, ctx) => {
      const input: SkillSearchInput = {
        allProjects: args.all_projects,
        includeDrafts: args.include_drafts,
        mode: args.mode,
        forceNoMatch: args.force_no_match,
      };
      if (args.query !== undefined) input.query = args.query;
      if (args.project !== undefined) input.project = args.project;
      if (args.scopes !== undefined) input.scopes = args.scopes;
      if (args.statuses !== undefined) input.statuses = args.statuses;
      if (args.limit !== undefined) input.limit = args.limit;
      if (args.cwd !== undefined) input.cwd = args.cwd;
      return ctx.service.skillSearch(input);
    },
  }),
  defineTool({
    name: 'skill_test',
    description:
      'Deterministic skill test: structure (trigger, >=1 step, >=1 check, why), concision (byte budget), freshness (needs_refresh) and trigger coverage against optional queries.',
    inputSchema: skillTestInput,
    handler: (args, ctx) =>
      ctx.service.skillTest(args.id, {
        ...(args.query !== undefined ? { query: args.query } : {}),
        ...(args.queries !== undefined ? { queries: args.queries } : {}),
      }),
  }),
  defineTool({
    name: 'skill_report_outcome',
    description:
      'Report a skill outcome (helped | not_helped | stale | passed | failed) with provenance (user_confirmed | agent_reported | inferred | ci) and optional evidence. Evidence is redacted; helped/passed with evidence refreshes steps/checks; stale opens refresh.',
    inputSchema: skillOutcomeInput,
    handler: (args, ctx) => {
      const input: Omit<SkillOutcomeInput, 'id'> = {
        outcome: args.outcome,
        source: args.source,
      };
      if (args.evidence !== undefined) input.evidence = args.evidence;
      if (args.session_id !== undefined) input.sessionId = args.session_id;
      if (args.host !== undefined) input.host = args.host;
      if (args.skill_version !== undefined) input.skillVersion = args.skill_version;
      const actorKey = args.actor_key ?? args.actor;
      if (actorKey !== undefined) input.actorKey = actorKey;
      if (args.client_request_id !== undefined) input.clientRequestId = args.client_request_id;
      return ctx.service.skillReportOutcome(args.id, input);
    },
  }),
  defineTool({
    name: 'skill_candidates',
    description:
      'Offer or list reusable-flow skill candidates. Offers are persisted once per dedupe_key (idempotent); optional decision marks a candidate drafted/dismissed.',
    inputSchema: skillCandidatesInput,
    handler: (args, ctx) => {
      const input: SkillCandidatesInput = { limit: args.limit };
      if (args.project !== undefined) input.project = args.project;
      if (args.cwd !== undefined) input.cwd = args.cwd;
      if (args.status !== undefined) input.status = args.status;
      if (args.dedupe_key !== undefined) input.dedupeKey = args.dedupe_key;
      if (args.evidence !== undefined) input.evidence = args.evidence;
      if (args.decision !== undefined) input.decision = args.decision;
      if (args.client_request_id !== undefined) input.clientRequestId = args.client_request_id;
      return ctx.service.skillCandidates(input);
    },
  }),
  defineTool({
    name: 'skill_promote',
    description:
      'Approve/promote a skill with gates: explicit human approval (approve=true) for project/team/global; private may auto-approve per settings; team/global also require >=3 distinct positive actors, weighted success >= 0.70, skill_test passed, clean privacy scan and no open conflicts.',
    inputSchema: skillPromoteInput,
    handler: (args, ctx) => {
      const input: Omit<SkillPromoteInput, 'id'> = { approve: args.approve };
      if (args.target_scope !== undefined) input.targetScope = args.target_scope;
      if (args.reason !== undefined) input.reason = args.reason;
      if (args.client_request_id !== undefined) input.clientRequestId = args.client_request_id;
      return ctx.service.skillPromote(args.id, input);
    },
  }),
  defineTool({
    name: 'skill_deprecate',
    description:
      'Deprecate an approved skill (hidden from default assist/search; never deleted) or archive a deprecated skill with archive=true.',
    inputSchema: skillDeprecateInput,
    handler: (args, ctx) => {
      const input: Omit<SkillDeprecateInput, 'id'> = { archive: args.archive };
      if (args.reason !== undefined) input.reason = args.reason;
      if (args.client_request_id !== undefined) input.clientRequestId = args.client_request_id;
      return ctx.service.skillDeprecate(args.id, input);
    },
  }),
  defineTool({
    name: 'skill_tree',
    description:
      'Read-only skill tree grouped by project and scope with life health per skill: strength/band, freshness state, expired fields with reasons, outcome usage (distinct actors/sessions), explicit retirement review candidates (never auto-archived/deleted) and recommended next action. Respects scopes, projects and private policy.',
    inputSchema: skillTreeInput,
    handler: (args, ctx) => {
      const input: SkillTreeInput = {
        allProjects: args.all_projects,
      };
      if (args.project !== undefined) input.project = args.project;
      if (args.cwd !== undefined) input.cwd = args.cwd;
      if (args.scopes !== undefined) input.scopes = args.scopes;
      if (args.statuses !== undefined) input.statuses = args.statuses;
      return ctx.service.skillTree(input);
    },
  }),
  defineTool({
    name: 'skill_refresh',
    description:
      'Guided partial refresh of a skill: refreshes only the indicated or expired blocks/fields (why, trigger, steps, checks, details), creates a new version and resets approved skills to draft. Content for other blocks is preserved with its freshness. Never deletes; a fresh skill with no blocks requires explicit blocks.',
    inputSchema: skillRefreshInput,
    handler: (args, ctx) => {
      const input: Omit<SkillRefreshInput, 'id'> = {};
      if (args.blocks !== undefined) input.blocks = args.blocks;
      if (args.trigger !== undefined) input.trigger = args.trigger;
      if (args.steps !== undefined) input.steps = args.steps;
      if (args.checks !== undefined) input.checks = args.checks;
      if (args.why !== undefined) input.why = args.why;
      if (args.anti_patterns !== undefined) input.antiPatterns = args.anti_patterns;
      if (args.references !== undefined) input.references = args.references;
      if (args.reason !== undefined) input.reason = args.reason;
      if (args.expected_version !== undefined) input.expectedVersion = args.expected_version;
      if (args.client_request_id !== undefined) input.clientRequestId = args.client_request_id;
      return ctx.service.skillRefresh(args.id, input);
    },
  }),
  defineTool({
    name: 'skill_export_md',
    description:
      'Export one permitted skill as portable SKILL.md (YAML frontmatter name/description plus slug/tags/language extensions and Markdown sections for trigger, steps, checks, why, anti-patterns and references). Secrets and <private> are redacted first. Private skills require include_private=true explicitly.',
    inputSchema: skillExportMdInput,
    handler: (args, ctx) => {
      const input: SkillExportMdOptions = { includePrivate: args.include_private };
      return ctx.service.skillExportMd(args.id, input);
    },
  }),
  defineTool({
    name: 'skill_import_md',
    description:
      'Import a portable SKILL.md as a draft skill through the standard human gate (never auto-approved/published). Validates frontmatter and sections, redacts secrets, preserves trigger/steps/checks/why/anti-patterns/tags/language. Duplicate slug: same content is idempotent; different content returns revision_conflict unless on_conflict=skip.',
    inputSchema: skillImportMdInput,
    handler: (args, ctx) => {
      const input: SkillImportMdInput = {
        onConflict: args.on_conflict,
      };
      if (args.project !== undefined) input.project = args.project;
      if (args.cwd !== undefined) input.cwd = args.cwd;
      if (args.scope !== undefined) input.scope = args.scope;
      if (args.client_request_id !== undefined) input.clientRequestId = args.client_request_id;
      return ctx.service.skillImportMd(args.markdown, input);
    },
  }),
  defineTool({
    name: 'approval_list',
    description:
      'Admin: list approval requests (observations and skills) for the authenticated workspace. Gate decisions are audited; promotion requires human approver/owner role.',
    inputSchema: z
      .object({
        status: z.enum(APPROVAL_STATUSES).optional(),
        entity_type: z.enum(['observation', 'skill']).optional(),
        entity_id: nonEmpty('entity_id', 100).optional(),
        limit: z.number().int().min(1).max(500).default(100),
      })
      .strict(),
    handler: (args, ctx) => {
      const input: { status?: (typeof APPROVAL_STATUSES)[number]; entityType?: string; entityId?: string; limit?: number } = {
        limit: args.limit,
      };
      if (args.status !== undefined) input.status = args.status;
      if (args.entity_type !== undefined) input.entityType = args.entity_type;
      if (args.entity_id !== undefined) input.entityId = args.entity_id;
      return requireGovernance(ctx).listApprovals(input);
    },
  }),
  defineTool({
    name: 'approval_decide',
    description:
      'Admin: approve or reject a pending approval request with a reason. Approving a skill re-checks promotion gates (skill_test, privacy, conflicts, evidence for team/global) and blocks if they fail. Every decision is appended to the hash-chained audit log.',
    inputSchema: z
      .object({
        id: nonEmpty('id', 100),
        decision: z.enum(['approve', 'reject']),
        reason: z.string().max(1_000).optional(),
      })
      .strict(),
    handler: (args, ctx) => {
      const input: { id: string; decision: 'approve' | 'reject'; reason?: string } = {
        id: args.id,
        decision: args.decision,
      };
      if (args.reason !== undefined) input.reason = args.reason;
      return requireGovernance(ctx).decideApproval(input);
    },
  }),
  defineTool({
    name: 'privacy_review',
    description:
      'Admin: list, scan or decide privacy reviews. Scan stores flags (secret kinds, PII kinds) and an always-redacted preview item by item; decisions redact/keep/suppress are audited. Secrets block hard and can never be kept.',
    inputSchema: z
      .object({
        action: z.enum(['list', 'scan', 'decide']),
        status: z.enum(PRIVACY_REVIEW_STATUSES).optional(),
        entity_type: z.enum(['observation', 'skill']).optional(),
        entity_id: nonEmpty('entity_id', 100).optional(),
        review_id: nonEmpty('review_id', 100).optional(),
        decision: z.enum(['redact', 'keep', 'suppress']).optional(),
        reason: z.string().max(1_000).optional(),
        limit: z.number().int().min(1).max(500).default(100),
      })
      .strict(),
    handler: (args, ctx) => {
      const governance = requireGovernance(ctx);
      if (args.action === 'list') {
        return governance.listPrivacyReviews({
          limit: args.limit,
          ...(args.status !== undefined ? { status: args.status } : {}),
          ...(args.entity_type !== undefined ? { entityType: args.entity_type } : {}),
          ...(args.entity_id !== undefined ? { entityId: args.entity_id } : {}),
        });
      }
      if (args.action === 'scan') {
        if (!args.entity_type || !args.entity_id) {
          throw new MemoriumError(
            'invalid_argument',
            'scan requires entity_type and entity_id.',
            'Pass observation or skill plus its id.',
          );
        }
        return governance.scanPrivacy({ entityType: args.entity_type, entityId: args.entity_id });
      }
      if (!args.review_id || !args.decision) {
        throw new MemoriumError(
          'invalid_argument',
          'decide requires review_id and decision.',
          'Use decision redact, keep or suppress (keep requires a reason).',
        );
      }
      return governance.decidePrivacy({
        reviewId: args.review_id,
        decision: args.decision,
        ...(args.reason !== undefined ? { reason: args.reason } : {}),
      });
    },
  }),
  defineTool({
    name: 'memory_forget_subject',
    description:
      'Admin: purges observations, skills, prompts and outcome evidence matching a subject identifier across the authenticated workspace. Subject text is never written to ledger/audit (only its hash).',
    inputSchema: z
      .object({
        subject: z.string().min(2).max(200),
        dry_run: z.boolean().default(false),
      })
      .strict(),
    handler: (args, ctx) =>
      requireGovernance(ctx).forgetSubject({
        subject: args.subject,
        dryRun: args.dry_run,
      }),
  }),
  defineTool({
    name: 'memory_health',
    description:
      'Real health check: DB access, migrations/schema, SQLite integrity, foreign keys, FTS5, audit hash chain, a persisted ledger write probe and recent verified backup status. Never reports OK if persistence fails.',
    inputSchema: emptyInput,
    handler: (_args, ctx) => requireGovernance(ctx).health(ctx.profile),
  }),
  defineTool({
    name: 'audit_log',
    description:
      'Admin: read the append-only hash-chained audit log for the authenticated workspace and optionally verify the whole chain (prev_hash/hash/payload_hash/seq), detecting tampering.',
    inputSchema: z
      .object({
        limit: z.number().int().min(1).max(500).default(50),
        after_seq: z.number().int().min(0).optional(),
        verify: z.boolean().default(true),
      })
      .strict(),
    handler: (args, ctx) => {
      const input: { limit: number; afterSeq?: number; verify: boolean } = {
        limit: args.limit,
        verify: args.verify,
      };
      if (args.after_seq !== undefined) input.afterSeq = args.after_seq;
      return requireGovernance(ctx).auditLog(input);
    },
  }),
  defineTool({
    name: 'team_metrics',
    description:
      'Admin/metrics: aggregated team signals without content. Suppresses UTC days with fewer than metrics_min_active_actors (default 3) and withholds totals/weak topics whenever any day is suppressed.',
    inputSchema: z
      .object({
        days: z.number().int().min(1).max(90).optional(),
      })
      .strict(),
    handler: (args, ctx) =>
      requireGovernance(ctx).teamMetrics(args.days !== undefined ? { days: args.days } : {}),
  }),
  defineTool({
    name: 'workspace_create',
    description:
      'Admin/local: create a workspace with an owner actor/membership and a one-time bootstrap token (shown once) to exchange for a UI session. Audited.',
    inputSchema: z
      .object({
        slug: z.string().min(2).max(48),
        name: z.string().min(1).max(120),
        kind: z.enum(WORKSPACE_KINDS).default('team'),
        owner_key: z.string().min(2).max(80).optional(),
        owner_name: z.string().min(1).max(120).optional(),
        bootstrap: z.boolean().default(true),
      })
      .strict(),
    handler: (args, ctx) =>
      requireGovernance(ctx).createWorkspace({
        slug: args.slug,
        name: args.name,
        kind: args.kind,
        ...(args.owner_key !== undefined ? { ownerKey: args.owner_key } : {}),
        ...(args.owner_name !== undefined ? { ownerName: args.owner_name } : {}),
        bootstrap: args.bootstrap,
      }),
  }),
  defineTool({
    name: 'workspace_list',
    description: 'Admin: list workspaces visible to the authenticated identity with role and actor count.',
    inputSchema: emptyInput,
    handler: (_args, ctx) => requireGovernance(ctx).listWorkspaces(),
  }),
  defineTool({
    name: 'workspace_update_settings',
    description:
      'Admin(owner): update versioned workspace settings (auto-approval, global_sharing_enabled, transport policies, metrics thresholds, ranking). Audited by changed keys.',
    inputSchema: z
      .object({
        overrides: z.record(z.string(), z.unknown()),
      })
      .strict(),
    handler: (args, ctx) => requireGovernance(ctx).updateWorkspaceSettings(args.overrides),
  }),
  defineTool({
    name: 'workspace_bootstrap_token',
    description:
      'Admin(owner): issue a new one-time bootstrap token (mboot_<prefix>_<secret>) for an owner/approver actor; shown once and audited.',
    inputSchema: z
      .object({
        actor_key: z.string().min(2).max(80).optional(),
        expires_minutes: z.number().int().min(1).max(10_080).optional(),
      })
      .strict(),
    handler: (args, ctx) =>
      requireGovernance(ctx).createBootstrapToken({
        ...(args.actor_key !== undefined ? { actorKey: args.actor_key } : {}),
        ...(args.expires_minutes !== undefined ? { expiresMinutes: args.expires_minutes } : {}),
      }),
  }),
  defineTool({
    name: 'token_create',
    description:
      'Admin(owner): create an API token mrm_<prefix>_<secret> for an actor/role with optional scopes (profile, projects, scopes, tools) and expiration. Only scrypt hash+salt is stored; the secret is shown once; audited.',
    inputSchema: z
      .object({
        actor_key: z.string().min(2).max(80),
        actor_name: z.string().min(1).max(120).optional(),
        role: z.enum(ROLES),
        label: z.string().max(120).optional(),
        expires_in_days: z.number().positive().max(3650).optional(),
        expires_at: z.string().max(64).optional(),
        scopes: z
          .object({
            profile: z.enum(['core', 'agent', 'admin']).optional(),
            projects: z.array(z.string().min(1).max(200)).max(200).optional(),
            scopes: z.array(z.enum(SCOPES)).min(1).max(4).optional(),
            tools: z.array(z.string().min(1).max(100)).max(100).optional(),
          })
          .strict()
          .optional(),
      })
      .strict(),
    handler: (args, ctx) =>
      requireGovernance(ctx).createToken({
        actorKey: args.actor_key,
        role: args.role,
        ...(args.actor_name !== undefined ? { actorName: args.actor_name } : {}),
        ...(args.label !== undefined ? { label: args.label } : {}),
        ...(args.expires_in_days !== undefined ? { expiresInDays: args.expires_in_days } : {}),
        ...(args.expires_at !== undefined ? { expiresAt: args.expires_at } : {}),
        ...(args.scopes !== undefined ? { scopes: args.scopes } : {}),
      }),
  }),
  defineTool({
    name: 'token_list',
    description: 'Admin(owner): list API token metadata (prefix, actor, scopes, expiry, revocation, last_used_at). Never exposes hashes or secrets.',
    inputSchema: emptyInput,
    handler: (_args, ctx) => requireGovernance(ctx).listTokens(),
  }),
  defineTool({
    name: 'token_revoke',
    description: 'Admin(owner): revoke an API token by id/prefix, or by visible prefix. Revoked tokens return 401/403 afterwards; audited.',
    inputSchema: z
      .object({
        token_id: nonEmpty('token_id', 100).optional(),
        prefix: z.string().min(8).max(16).optional(),
      })
      .strict()
      .refine((value) => value.token_id !== undefined || value.prefix !== undefined, {
        message: 'Provide token_id or prefix.',
      }),
    handler: (args, ctx) =>
      requireGovernance(ctx).revokeToken({
        ...(args.token_id !== undefined ? { tokenId: args.token_id } : {}),
        ...(args.prefix !== undefined ? { prefix: args.prefix } : {}),
      }),
  }),
  defineTool({
    name: 'membership_add',
    description: 'Admin(owner): add or update a membership (owner/approver/member/reader/metrics) for an actor key, creating the actor if needed. Audited.',
    inputSchema: z
      .object({
        actor_key: z.string().min(2).max(80),
        actor_name: z.string().min(1).max(120).optional(),
        role: z.enum(ROLES),
        actor_kind: z.enum(['user', 'agent', 'service']).optional(),
      })
      .strict(),
    handler: (args, ctx) =>
      requireGovernance(ctx).addMembership({
        actorKey: args.actor_key,
        role: args.role,
        ...(args.actor_name !== undefined ? { actorName: args.actor_name } : {}),
        ...(args.actor_kind !== undefined ? { actorKind: args.actor_kind } : {}),
      }),
  }),
  defineTool({
    name: 'membership_list',
    description: 'Admin(owner/approver): list workspace memberships with actor key, display name and role.',
    inputSchema: emptyInput,
    handler: (_args, ctx) => requireGovernance(ctx).listMemberships(),
  }),
  defineTool({
    name: 'membership_remove',
    description: 'Admin(owner): remove a membership by actor id/key; the last owner cannot be removed. Audited.',
    inputSchema: z
      .object({
        actor_id: nonEmpty('actor_id', 100).optional(),
        actor_key: z.string().min(2).max(80).optional(),
      })
      .strict()
      .refine((value) => value.actor_id !== undefined || value.actor_key !== undefined, {
        message: 'Provide actor_id or actor_key.',
      }),
    handler: (args, ctx) =>
      requireGovernance(ctx).removeMembership({
        ...(args.actor_id !== undefined ? { actorId: args.actor_id } : {}),
        ...(args.actor_key !== undefined ? { actorKey: args.actor_key } : {}),
      }),
  }),
  defineTool({
    name: 'project_context_get',
    description:
      'Get the approved project context bundle {goals, conventions, constraints, references} for a project, optionally with version history. Loaded by memory_assist within budget.',
    inputSchema: projectContextGetInput,
    handler: (args, ctx) =>
      ctx.service.projectContextGet({
        history: args.history,
        historyLimit: args.history_limit,
        ...(args.project !== undefined ? { project: args.project } : {}),
        ...(args.cwd !== undefined ? { cwd: args.cwd } : {}),
        ...(args.scope !== undefined ? { scope: args.scope } : {}),
      }),
  }),
  defineTool({
    name: 'project_context_save',
    description:
      'Create/update a versioned project context bundle (goals, conventions, constraints, references) within the configured byte budget. Shared scopes become draft until approved; privacy redaction applies.',
    inputSchema: projectContextSaveInput,
    handler: (args, ctx) =>
      ctx.service.projectContextSave({
        ...(args.project !== undefined ? { project: args.project } : {}),
        ...(args.cwd !== undefined ? { cwd: args.cwd } : {}),
        ...(args.name !== undefined ? { name: args.name } : {}),
        ...(args.scope !== undefined ? { scope: args.scope } : {}),
        ...(args.goals !== undefined ? { goals: args.goals } : {}),
        ...(args.conventions !== undefined ? { conventions: args.conventions } : {}),
        ...(args.constraints !== undefined ? { constraints: args.constraints } : {}),
        ...(args.references !== undefined ? { references: args.references } : {}),
        ...(args.reason !== undefined ? { reason: args.reason } : {}),
        ...(args.expected_version !== undefined ? { expectedVersion: args.expected_version } : {}),
        ...(args.client_request_id !== undefined ? { clientRequestId: args.client_request_id } : {}),
      }),
  }),
  defineTool({
    name: 'decision_evaluate',
    description:
      'Evaluate approved IF/THEN decision rules for a situation (first match by priority wins; ties return ask). apply suggests steps/skill, ask stops and asks, refresh requires review. Every evaluation is journaled without sensitive content.',
    inputSchema: decisionEvaluateInput,
    handler: (args, ctx) =>
      ctx.service.decisionEvaluate({
        situation: args.situation,
        tags: args.tags,
        ...(args.project !== undefined ? { project: args.project } : {}),
        ...(args.cwd !== undefined ? { cwd: args.cwd } : {}),
        ...(args.session_id !== undefined ? { sessionId: args.session_id } : {}),
      }),
  }),
  defineTool({
    name: 'memory_decision_for',
    description:
      'Decision router: search approved non-private observations with type=decision that fit a natural-language situation, returning the current decision with source citation (id, title, revision, updated_at), applicability/applies-when, alternatives/discarded when stored, and supersession links. Superseded decisions are excluded as current; pass include_superseded=true to receive them marked current=false. Byte-budgeted and cleanly truncated.',
    inputSchema: decisionForInput,
    handler: (args, ctx) =>
      ctx.service.decisionFor({
        situation: args.situation,
        ...(args.project !== undefined ? { project: args.project } : {}),
        allProjects: args.all_projects,
        ...(args.cwd !== undefined ? { cwd: args.cwd } : {}),
        budgetBytes: args.budget_bytes,
        includeSuperseded: args.include_superseded,
        limit: args.limit,
      }),
  }),
  defineTool({
    name: 'memory_judge',
    description:
      'Judge a pending relation candidate (by judgment_id, relation_id or source_id+target_id): related|compatible|scoped|conflicts_with|supersedes|not_conflict with confidence/reason/evidence. not_conflict suppresses future candidates; confidence < 0.7 returns must_confirm guidance.',
    inputSchema: judgeInput,
    handler: (args, ctx) =>
      ctx.service.judge({
        relation: args.relation,
        confidence: args.confidence,
        ...(args.judgment_id !== undefined ? { judgmentId: args.judgment_id } : {}),
        ...(args.relation_id !== undefined ? { relationId: args.relation_id } : {}),
        ...(args.source_id !== undefined ? { sourceId: args.source_id } : {}),
        ...(args.target_id !== undefined ? { targetId: args.target_id } : {}),
        ...(args.reason !== undefined ? { reason: args.reason } : {}),
        ...(args.evidence !== undefined ? { evidence: args.evidence } : {}),
        ...(args.client_request_id !== undefined ? { clientRequestId: args.client_request_id } : {}),
      }),
  }),
  defineTool({
    name: 'memory_compare',
    description:
      'Explicitly compare two observations and record a judged relation with confidence/reason/evidence (creates the relation if none exists). Confidence < 0.7 requires asking the user.',
    inputSchema: compareInput,
    handler: (args, ctx) =>
      ctx.service.compare({
        sourceId: args.source_id,
        targetId: args.target_id,
        relation: args.relation,
        confidence: args.confidence,
        ...(args.reason !== undefined ? { reason: args.reason } : {}),
        ...(args.evidence !== undefined ? { evidence: args.evidence } : {}),
        ...(args.client_request_id !== undefined ? { clientRequestId: args.client_request_id } : {}),
      }),
  }),
  defineTool({
    name: 'memory_consolidate',
    description:
      'Admin: preview (confirm=false, no observation writes) or confirm (confirm=true + repeated args + fingerprint) a consolidation that supersedes source into target, merging tags and archiving source. Stale fingerprint/owner/revision returns a new preview and writes nothing; uncertain writes are never retried automatically. Audited.',
    inputSchema: consolidateInput,
    handler: (args, ctx) =>
      ctx.service.consolidate({
        sourceId: args.source_id,
        targetId: args.target_id,
        confirm: args.confirm,
        ...(args.title !== undefined ? { title: args.title } : {}),
        ...(args.content !== undefined ? { content: args.content } : {}),
        ...(args.tags !== undefined ? { tags: args.tags } : {}),
        ...(args.reason !== undefined ? { reason: args.reason } : {}),
        ...(args.fingerprint !== undefined ? { fingerprint: args.fingerprint } : {}),
        ...(args.client_request_id !== undefined ? { clientRequestId: args.client_request_id } : {}),
      }),
  }),
  defineTool({
    name: 'obsidian_export',
    description:
      'Admin: idempotent one-way Markdown export into {vault}/memorium/ (frontmatter, wikilinks, project/session/topic/collection hubs, skill freshness). Never touches files outside the namespace, never exports private/prompts/secrets; cleans renamed/deleted managed notes with state; preserves human edits by default.',
    inputSchema: obsidianExportInput,
    handler: (args, ctx) =>
      ctx.service.obsidianExport({
        vaultPath: args.vault_path,
        graphConfig: args.graph_config,
        onHumanEdit: args.on_human_edit,
        includeArchived: args.include_archived,
        ...(args.project !== undefined ? { project: args.project } : {}),
        ...(args.cwd !== undefined ? { cwd: args.cwd } : {}),
      }),
  }),
  defineTool({
    name: 'obsidian_index',
    description:
      'Admin: read-only vault indexer (include/exclude globs, max bytes/files) extracting frontmatter, headings and wikilinks with vault://path.md#anchor citations and hash+mtime incremental updates. Never writes to the vault.',
    inputSchema: obsidianIndexInput,
    handler: (args, ctx) =>
      ctx.service.obsidianIndex({
        vaultPath: args.vault_path,
        includePrivate: args.include_private,
        ...(args.include_globs !== undefined ? { includeGlobs: args.include_globs } : {}),
        ...(args.exclude_globs !== undefined ? { excludeGlobs: args.exclude_globs } : {}),
        ...(args.max_file_bytes !== undefined ? { maxFileBytes: args.max_file_bytes } : {}),
        ...(args.max_files !== undefined ? { maxFiles: args.max_files } : {}),
      }),
  }),
  defineTool({
    name: 'embeddings_status',
    description:
      'Admin: report optional local embedding provider state (disabled by default), stored vectors, eligible observations and missing/stale vectors. Lexical FTS always remains available.',
    inputSchema: embeddingsStatusInput,
    handler: (args, ctx) =>
      ctx.service.embeddingsStatus({
        ...(args.all_projects ? { allProjects: true } : {}),
        ...(args.project !== undefined ? { project: args.project } : {}),
        ...(args.cwd !== undefined ? { cwd: args.cwd } : {}),
      }),
  }),
  defineTool({
    name: 'embeddings_reindex',
    description:
      'Admin: build/refresh local embeddings for approved non-private observations (cashe by content hash+model) and remove orphans. Provider failure returns failed=true and lexical fallback remains active; private/prompts/secrets are never sent.',
    inputSchema: embeddingsReindexInput,
    handler: (args, ctx) =>
      ctx.service.embeddingsReindex({
        allProjects: args.all_projects,
        force: args.force,
        ...(args.project !== undefined ? { project: args.project } : {}),
        ...(args.cwd !== undefined ? { cwd: args.cwd } : {}),
      }),
  }),
  defineTool({
    name: 'work_inbox',
    description:
      'Agent work inbox: unified, role/scope/project-filtered queue across approvals, skill promotions, privacy reviews, relation candidates, sync conflicts, due reviews, orphan drafts, skill candidates and skill freshness. Returns policy summary, counts, lease state and allowed actions; never exposes secrets/raw PII previews. Human-only and disabled categories are excluded for MCP agents.',
    inputSchema: z
      .object({
        queues: workQueuesSchema.optional(),
        project: z.string().min(1).max(200).optional(),
        limit: z.number().int().min(1).max(200).optional(),
      })
      .strict(),
    handler: (args, ctx) =>
      requireWork(ctx).inbox({
        view: 'agent',
        ...(args.queues !== undefined ? { queues: args.queues } : {}),
        ...(args.project !== undefined ? { project: args.project } : {}),
        ...(args.limit !== undefined ? { limit: args.limit } : {}),
      }),
  }),
  defineTool({
    name: 'work_inspect',
    description:
      'Agent work item inspection: returns redacted context/evidence for one open inbox item (entity previews, privacy flags, relation pair, sync payloads, skill gates, review metadata) plus policy mode/min confidence and allowed actions. Never shows raw secrets/PII; privacy reviews expose redacted previews only.',
    inputSchema: z
      .object({
        queue: workQueueSchema,
        id: nonEmpty('id', 128),
      })
      .strict(),
    handler: (args, ctx) =>
      requireWork(ctx).inspect({ queue: args.queue, id: args.id, view: 'agent' }),
  }),
  defineTool({
    name: 'work_claim',
    description:
      'Agent work claim: acquire a temporary exclusive lease on an open inbox item (or renew your own active lease). Returns a lease token, expiry and inspection context. Another actor gets lease_conflict; reader/metrics and human-only categories are forbidden.',
    inputSchema: z
      .object({
        queue: workQueueSchema,
        id: nonEmpty('id', 128),
        lease_seconds: z.number().int().min(15).max(3600).optional(),
      })
      .strict(),
    handler: (args, ctx) =>
      requireWork(ctx).claim(
        {
          queue: args.queue,
          id: args.id,
          ...(args.lease_seconds !== undefined ? { leaseSeconds: args.lease_seconds } : {}),
        },
        'agent',
      ),
  }),
  defineTool({
    name: 'work_release',
    description:
      'Agent work release: release your active lease with an outcome (released, needs_human or failed) and optional note. needs_human blocks further agent claims until a human owner/approver resolves it; impossible to release another actor lease.',
    inputSchema: z
      .object({
        queue: workQueueSchema,
        id: nonEmpty('id', 128),
        lease_token: nonEmpty('lease_token', 200),
        outcome: workLeaseOutcomeSchema.optional(),
        note: z.string().max(500).optional(),
      })
      .strict(),
    handler: (args, ctx) =>
      requireWork(ctx).release({
        queue: args.queue,
        id: args.id,
        leaseToken: args.lease_token,
        ...(args.outcome !== undefined ? { outcome: args.outcome } : {}),
        ...(args.note !== undefined ? { note: args.note } : {}),
      }),
  }),
  defineTool({
    name: 'work_resolve',
    description:
      'Agent work resolve: apply the queue action to an item you hold a lease for, with required reason/evidence and calibrated confidence (must meet the category min_confidence; low confidence returns gate_failed and should be released as needs_human). Delegate gates, RBAC, privacy and global/private boundaries remain enforced; audited with actor, policy version, rule and result; client_request_id makes retries idempotent.',
    inputSchema: z
      .object({
        queue: workQueueSchema,
        id: nonEmpty('id', 128),
        action: workActionSchema,
        lease_token: nonEmpty('lease_token', 200),
        reason: nonEmpty('reason', 1_000),
        evidence: z.string().max(4_000).optional(),
        confidence: confidenceSchema.optional(),
        relation: relationKindSchema.optional(),
        outcome: skillOutcomeSchema.optional(),
        source: skillOutcomeSourceSchema.optional(),
        client_request_id: clientRequestIdSchema.optional(),
      })
      .strict(),
    handler: (args, ctx) =>
      requireWork(ctx).resolve(
        {
          queue: args.queue,
          id: args.id,
          action: args.action,
          leaseToken: args.lease_token,
          reason: args.reason,
          ...(args.evidence !== undefined ? { evidence: args.evidence } : {}),
          ...(args.confidence !== undefined ? { confidence: args.confidence } : {}),
          ...(args.relation !== undefined ? { relation: args.relation } : {}),
          ...(args.outcome !== undefined ? { outcome: args.outcome } : {}),
          ...(args.source !== undefined ? { source: args.source } : {}),
          ...(args.client_request_id !== undefined ? { clientRequestId: args.client_request_id } : {}),
        },
        'agent',
      ),
  }),
  defineTool({
    name: 'work_status',
    description:
      'Agent work status: without queue/id returns automation policy, visible queue counts, active leases, recent runs and governance-visible decisions; with queue+id returns item state (open or closed), leases and decision/result history. Project/scope filtered and never exposes raw content.',
    inputSchema: z
      .object({
        queue: workQueueSchema.optional(),
        id: nonEmpty('id', 128).optional(),
        limit: z.number().int().min(1).max(100).optional(),
      })
      .strict(),
    handler: (args, ctx) => {
      if ((args.queue && !args.id) || (!args.queue && args.id)) {
        throw new MemoriumError(
          'invalid_argument',
          'Provide both queue and id, or neither.',
          'Use work_status with {queue, id} for one item or no arguments for workspace automation status.',
        );
      }
      return requireWork(ctx).status('agent', {
        ...(args.queue !== undefined ? { queue: args.queue } : {}),
        ...(args.id !== undefined ? { id: args.id } : {}),
        ...(args.limit !== undefined ? { limit: args.limit } : {}),
      });
    },
  }),
  defineTool({
    name: 'work_automation_run',
    description:
      'Agent/owner work automation run: execute one deterministic automation pass permitted by the workspace policy (auto-mode categories only; dry_run previews planned actions without writes). Requires owner/approver role or local admin; bounded by max_items; leases prevent racing agents; every decision is audited and deduplicated.',
    inputSchema: z
      .object({
        dry_run: z.boolean().optional(),
        queues: workQueuesSchema.optional(),
        max_items: z.number().int().min(1).max(500).optional(),
      })
      .strict(),
    handler: (args, ctx) =>
      requireWork(ctx).runAutomation({
        trigger: 'mcp',
        ...(args.dry_run !== undefined ? { dryRun: args.dry_run } : {}),
        ...(args.queues !== undefined ? { queues: args.queues } : {}),
        ...(args.max_items !== undefined ? { maxItems: args.max_items } : {}),
      }),
  }),
];

const TOOL_MAP = new Map<string, ToolDefinition>(TOOLS.map((tool) => [tool.name, tool]));

export function getTool(name: string): ToolDefinition | undefined {
  return TOOL_MAP.get(name);
}
