import { z } from 'zod';
import { MemoriumError } from './errors.js';
import {
  GOAL_OUTCOMES,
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
} from './types.js';

const nonEmptyString = (field: string, max = 100_000) =>
  z
    .string()
    .max(max)
    .refine((value) => value.trim().length > 0, `${field} must not be empty.`);

export const ScopeSchema = z.enum(SCOPES);
export const ObservationTypeSchema = z.enum(OBSERVATION_TYPES);
export const ObservationStatusSchema = z.enum(OBSERVATION_STATUSES);
export const OriginSchema = z.enum(ORIGINS);
export const SearchModeSchema = z.enum(SEARCH_MODES);

export const ClientRequestIdSchema = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[A-Za-z0-9._:-]+$/, 'Use 1-200 characters: letters, numbers, dots, underscores, colons or hyphens.');

export const TOPIC_KEY_REGEX =
  /^[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)?$/;

export function normalizeTopicKey(raw: string): string {
  return raw.trim().toLowerCase();
}

export const TopicKeySchema = z
  .string()
  .max(120)
  .transform((value) => normalizeTopicKey(value))
  .pipe(
    z
      .string()
      .min(1)
      .max(100)
      .regex(TOPIC_KEY_REGEX, 'Use kebab-case with at most two levels: family/topic.'),
  );

export function normalizeTag(raw: string): string {
  return raw
    .normalize('NFC')
    .trim()
    .replace(/^#+/, '')
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-');
}

const TAG_REGEX = /^[\p{L}\p{N}][\p{L}\p{N}._:/-]*$/u;

export const TagSchema = z
  .string()
  .max(80)
  .transform((value) => normalizeTag(value))
  .pipe(
    z
      .string()
      .min(1)
      .max(64)
      .regex(TAG_REGEX, 'Invalid tag: use letters, numbers, dots, underscores, colons, slashes or hyphens.'),
  );

const TagsSchema = z.array(TagSchema).max(200).default([]);

function asInvalidArgument(error: z.ZodError, context: string): MemoriumError {
  return new MemoriumError(
    'invalid_argument',
    `Invalid ${context}.`,
    'Review the command options or input payload and try again.',
    {
      issues: error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      })),
    },
  );
}

export function parseWithSchema<T>(
  schema: z.ZodType<T>,
  value: unknown,
  context: string,
): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw asInvalidArgument(parsed.error, context);
  return parsed.data;
}

export const SaveObservationInputSchema = z
  .object({
    title: nonEmptyString('Title', 20_000),
    content: nonEmptyString('Content', 4_000_000),
    type: ObservationTypeSchema.default('discovery'),
    scope: ScopeSchema.default('project'),
    origin: OriginSchema.default('agent'),
    topicKey: TopicKeySchema.optional(),
    tags: TagsSchema,
    project: z.string().min(1).max(200).optional(),
    language: z.string().min(2).max(20).optional(),
    cwd: z.string().min(1).optional(),
    clientRequestId: ClientRequestIdSchema.optional(),
  })
  .strict();
export type SaveObservationInput = z.input<typeof SaveObservationInputSchema>;

export const UpdateObservationInputSchema = z
  .object({
    title: nonEmptyString('Title', 20_000).optional(),
    content: nonEmptyString('Content', 4_000_000).optional(),
    type: ObservationTypeSchema.optional(),
    scope: ScopeSchema.optional(),
    topicKey: TopicKeySchema.nullable().optional(),
    tags: z.array(TagSchema).max(200).optional(),
    reason: z.string().max(500).optional(),
    expectedRevision: z.number().int().positive().optional(),
    clientRequestId: ClientRequestIdSchema.optional(),
  })
  .strict();
export type UpdateObservationInput = z.input<typeof UpdateObservationInputSchema>;

export const SearchInputSchema = z
  .object({
    query: nonEmptyString('Query', 1_000),
    project: z.string().min(1).max(200).optional(),
    allProjects: z.boolean().default(false),
    scopes: z.array(ScopeSchema).min(1).max(4).optional(),
    type: ObservationTypeSchema.optional(),
    statuses: z.array(ObservationStatusSchema).min(1).max(3).optional(),
    mode: SearchModeSchema.default('default'),
    pinned: z.boolean().optional(),
    limit: z.number().int().min(1).max(200).optional(),
    cwd: z.string().min(1).optional(),
    forceNoMatch: z.boolean().default(false),
  })
  .strict();
export type SearchInput = z.input<typeof SearchInputSchema>;

export const TimelineInputSchema = z
  .object({
    project: z.string().min(1).max(200).optional(),
    allProjects: z.boolean().default(false),
    scopes: z.array(ScopeSchema).min(1).max(4).optional(),
    type: ObservationTypeSchema.optional(),
    statuses: z.array(ObservationStatusSchema).min(1).max(3).optional(),
    pinned: z.boolean().optional(),
    since: z.string().min(1).optional(),
    until: z.string().min(1).optional(),
    limit: z.number().int().min(1).max(500).default(20),
    offset: z.number().int().min(0).default(0),
    cwd: z.string().min(1).optional(),
  })
  .strict();
export type TimelineInput = z.input<typeof TimelineInputSchema>;

export const GetObservationOptionsSchema = z
  .object({
    history: z.boolean().default(false),
    historyLimit: z.number().int().min(1).max(100).default(50),
    historyCursor: z.string().min(1).optional(),
    includeDeleted: z.boolean().default(false),
    cwd: z.string().min(1).optional(),
  })
  .strict();
export type GetObservationOptions = z.input<typeof GetObservationOptionsSchema>;

export const ContextInputSchema = z
  .object({
    project: z.string().min(1).max(200).optional(),
    allProjects: z.boolean().default(false),
    scopes: z.array(ScopeSchema).min(1).max(4).optional(),
    type: ObservationTypeSchema.optional(),
    budgetBytes: z.number().int().positive().optional(),
    compact: z.boolean().default(false),
    olderHistory: z.boolean().default(false),
    limit: z.number().int().min(1).max(500).optional(),
    cwd: z.string().min(1).optional(),
  })
  .strict();
export type ContextInput = z.input<typeof ContextInputSchema>;

export const ReviewInputSchema = z
  .object({
    project: z.string().min(1).max(200).optional(),
    allProjects: z.boolean().default(false),
    scopes: z.array(ScopeSchema).min(1).max(4).optional(),
    limit: z.number().int().min(1).max(500).default(50),
    confirm: z.string().min(1).max(128).optional(),
    approve: z.string().min(1).max(128).optional(),
    archive: z.string().min(1).max(128).optional(),
    cwd: z.string().min(1).optional(),
  })
  .strict();
export type ReviewInput = z.input<typeof ReviewInputSchema>;

export const DeleteObservationInputSchema = z
  .object({
    hard: z.boolean().default(false),
  })
  .strict();
export type DeleteObservationInput = z.input<typeof DeleteObservationInputSchema>;

export const PinObservationInputSchema = z
  .object({
    pinned: z.boolean(),
  })
  .strict();
export type PinObservationInput = z.input<typeof PinObservationInputSchema>;

export const SavePromptInputSchema = z
  .object({
    content: nonEmptyString('Content', 4_000_000),
    project: z.string().min(1).max(200).optional(),
    cwd: z.string().min(1).optional(),
    inboxKey: z.string().min(1).max(200).optional(),
    sourceInboxId: z.string().min(1).max(200).optional(),
    optIn: z.boolean().default(false),
  })
  .strict();
export type SavePromptInput = z.input<typeof SavePromptInputSchema>;

export const AssistInputSchema = z
  .object({
    kind: z.enum(['start', 'stuck', 'workflow']).default('start'),
    intent: z.string().max(1_000).optional(),
    project: z.string().min(1).max(200).optional(),
    cwd: z.string().min(1).optional(),
    scopes: z.array(ScopeSchema).min(1).max(4).optional(),
    files: z.array(z.string().min(1).max(500)).max(50).default([]),
    budgetBytes: z.number().int().positive().optional(),
    compact: z.boolean().default(false),
    forceNoMatch: z.boolean().default(false),
  })
  .strict();
export type AssistInput = z.input<typeof AssistInputSchema>;

export const CurrentProjectInputSchema = z
  .object({
    project: z.string().min(1).max(200).optional(),
    cwd: z.string().min(1).optional(),
  })
  .strict();
export type CurrentProjectInput = z.input<typeof CurrentProjectInputSchema>;

export const LedgerInputSchema = z
  .object({
    limit: z.number().int().min(1).max(200).default(50),
    eventType: z.string().min(1).max(100).optional(),
    entityType: z.string().min(1).max(100).optional(),
    entityId: z.string().min(1).max(200).optional(),
    skillId: z.string().min(1).max(200).optional(),
    queryHash: z.string().min(1).max(128).optional(),
    sessionId: z.string().min(1).max(100).optional(),
    actorId: z.string().min(1).max(100).optional(),
  })
  .strict();
export type LedgerInput = z.input<typeof LedgerInputSchema>;

export const ValueReceiptInputSchema = z
  .object({
    days: z.number().int().min(1).max(365).default(30),
    project: z.string().min(1).max(200).optional(),
    allProjects: z.boolean().default(false),
    cwd: z.string().min(1).optional(),
  })
  .strict();
export type ValueReceiptInput = z.input<typeof ValueReceiptInputSchema>;

export const SkillStatusSchema = z.enum(SKILL_STATUSES);
export const SkillOutcomeSchema = z.enum(SKILL_OUTCOMES);
export const SkillOutcomeSourceSchema = z.enum(SKILL_OUTCOME_SOURCES);
export const GoalOutcomeSchema = z.enum(GOAL_OUTCOMES);
export const SkillBlockSchema = z.enum(SKILL_BLOCKS);

const skillSlugSchema = z
  .string()
  .min(1)
  .max(80)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use lowercase kebab-case (a-z, 0-9, hyphens).');

const skillItemsSchema = (field: string, maxItems: number, maxItem = 2_000) =>
  z
    .array(nonEmptyString(field, maxItem))
    .min(1)
    .max(maxItems)
    .refine(
      (items) => items.some((item) => item.trim().length > 0),
      `${field} must contain at least one non-empty item.`,
    );

const skillOptionalItemsSchema = (field: string, maxItems: number, maxItem = 2_000) =>
  z.array(z.string().max(maxItem).refine((value) => value.trim().length > 0, `${field} items must not be empty.`))
    .max(maxItems);

export const SkillCreateInputSchema = z
  .object({
    name: nonEmptyString('Name', 200),
    slug: skillSlugSchema.optional(),
    summary: z.string().max(2_000).optional(),
    trigger: nonEmptyString('Trigger', 4_000),
    steps: skillItemsSchema('Steps', 50),
    checks: skillItemsSchema('Checks', 50),
    why: nonEmptyString('Why', 4_000),
    antiPatterns: skillOptionalItemsSchema('Anti-patterns', 50).default([]),
    references: skillOptionalItemsSchema('References', 50, 1_000).default([]),
    tags: TagsSchema,
    scope: ScopeSchema.default('project'),
    project: z.string().min(1).max(200).optional(),
    cwd: z.string().min(1).optional(),
    language: z.string().min(2).max(20).optional(),
    clientRequestId: ClientRequestIdSchema.optional(),
  })
  .strict();
export type SkillCreateInput = z.input<typeof SkillCreateInputSchema>;

export const SkillUpdateInputSchema = z
  .object({
    name: nonEmptyString('Name', 200).optional(),
    summary: z.string().max(2_000).optional(),
    trigger: nonEmptyString('Trigger', 4_000).optional(),
    steps: skillItemsSchema('Steps', 50).optional(),
    checks: skillItemsSchema('Checks', 50).optional(),
    why: nonEmptyString('Why', 4_000).optional(),
    antiPatterns: skillOptionalItemsSchema('Anti-patterns', 50).optional(),
    references: skillOptionalItemsSchema('References', 50, 1_000).optional(),
    tags: z.array(TagSchema).max(200).optional(),
    blocks: z.array(SkillBlockSchema).min(1).max(5).optional(),
    reason: z.string().max(500).optional(),
    expectedVersion: z.number().int().positive().optional(),
    clientRequestId: ClientRequestIdSchema.optional(),
  })
  .strict();
export type SkillUpdateInput = z.input<typeof SkillUpdateInputSchema>;

export const SkillRefreshInputSchema = z
  .object({
    id: z.string().min(1).max(120),
    blocks: z.array(SkillBlockSchema).min(1).max(5).optional(),
    trigger: nonEmptyString('Trigger', 4_000).optional(),
    steps: skillItemsSchema('Steps', 50).optional(),
    checks: skillItemsSchema('Checks', 50).optional(),
    why: nonEmptyString('Why', 4_000).optional(),
    antiPatterns: skillOptionalItemsSchema('Anti-patterns', 50).optional(),
    references: skillOptionalItemsSchema('References', 50, 1_000).optional(),
    reason: z.string().max(500).optional(),
    expectedVersion: z.number().int().positive().optional(),
    clientRequestId: ClientRequestIdSchema.optional(),
  })
  .strict();
export type SkillRefreshInput = z.input<typeof SkillRefreshInputSchema>;

export const SkillTreeInputSchema = z
  .object({
    project: z.string().min(1).max(200).optional(),
    cwd: z.string().min(1).optional(),
    allProjects: z.boolean().default(false),
    scopes: z.array(ScopeSchema).min(1).max(4).optional(),
    statuses: z.array(SkillStatusSchema).min(1).max(4).optional(),
  })
  .strict();
export type SkillTreeInput = z.input<typeof SkillTreeInputSchema>;

export const SkillExportMdOptionsSchema = z
  .object({
    includePrivate: z.boolean().default(false),
  })
  .strict();
export type SkillExportMdOptions = z.input<typeof SkillExportMdOptionsSchema>;

export const SkillImportMdInputSchema = z
  .object({
    project: z.string().min(1).max(200).optional(),
    cwd: z.string().min(1).optional(),
    scope: ScopeSchema.default('project'),
    onConflict: z.enum(['error', 'skip']).default('error'),
    clientRequestId: ClientRequestIdSchema.optional(),
  })
  .strict();
export type SkillImportMdInput = z.input<typeof SkillImportMdInputSchema>;

export const SkillGetOptionsSchema = z
  .object({
    history: z.boolean().default(false),
    historyLimit: z.number().int().min(1).max(100).default(50),
  })
  .strict();
export type SkillGetOptions = z.input<typeof SkillGetOptionsSchema>;

export const SkillSearchInputSchema = z
  .object({
    query: z.string().max(1_000).optional(),
    project: z.string().min(1).max(200).optional(),
    allProjects: z.boolean().default(false),
    scopes: z.array(ScopeSchema).min(1).max(4).optional(),
    statuses: z.array(SkillStatusSchema).min(1).max(4).optional(),
    includeDrafts: z.boolean().default(false),
    mode: SearchModeSchema.default('default'),
    limit: z.number().int().min(1).max(50).optional(),
    cwd: z.string().min(1).optional(),
    forceNoMatch: z.boolean().default(false),
  })
  .strict();
export type SkillSearchInput = z.input<typeof SkillSearchInputSchema>;

export const SkillTestInputSchema = z
  .object({
    id: z.string().min(1).max(120),
    query: z.string().max(1_000).optional(),
    queries: z.array(z.string().min(1).max(1_000)).max(20).optional(),
  })
  .strict();
export type SkillTestInput = z.input<typeof SkillTestInputSchema>;

export const SkillOutcomeInputSchema = z
  .object({
    id: z.string().min(1).max(120),
    outcome: SkillOutcomeSchema,
    source: SkillOutcomeSourceSchema,
    evidence: z.string().max(20_000).optional(),
    sessionId: z.string().min(1).max(100).optional(),
    host: z.string().min(1).max(100).optional(),
    skillVersion: z.number().int().positive().optional(),
    actorKey: z.string().min(1).max(100).optional(),
    clientRequestId: ClientRequestIdSchema.optional(),
  })
  .strict();
export type SkillOutcomeInput = z.input<typeof SkillOutcomeInputSchema>;

const candidateEvidenceSchema = z.union([
  z.string().max(20_000),
  z.array(z.string().max(5_000)).max(50),
  z.record(z.string(), z.unknown()),
]);

export const SkillCandidatesInputSchema = z
  .object({
    project: z.string().min(1).max(200).optional(),
    cwd: z.string().min(1).optional(),
    status: z.enum(SKILL_CANDIDATE_STATUSES).optional(),
    limit: z.number().int().min(1).max(100).default(20),
    dedupeKey: z.string().min(1).max(200).optional(),
    evidence: candidateEvidenceSchema.optional(),
    decision: z.enum(['drafted', 'dismissed']).optional(),
    clientRequestId: ClientRequestIdSchema.optional(),
  })
  .strict();
export type SkillCandidatesInput = z.input<typeof SkillCandidatesInputSchema>;

export const SkillPromoteInputSchema = z
  .object({
    id: z.string().min(1).max(120),
    targetScope: ScopeSchema.optional(),
    approve: z.boolean().default(false),
    reason: z.string().max(500).optional(),
    clientRequestId: ClientRequestIdSchema.optional(),
  })
  .strict();
export type SkillPromoteInput = z.input<typeof SkillPromoteInputSchema>;

export const SkillDeprecateInputSchema = z
  .object({
    id: z.string().min(1).max(120),
    reason: z.string().max(500).optional(),
    archive: z.boolean().default(false),
    clientRequestId: ClientRequestIdSchema.optional(),
  })
  .strict();
export type SkillDeprecateInput = z.input<typeof SkillDeprecateInputSchema>;

const sessionIdSchema = z.string().min(1).max(100);

export const SessionStartInputSchema = z
  .object({
    host: z.string().min(1).max(100).optional(),
    agent: z.string().min(1).max(100).optional(),
    directory: z.string().min(1).max(4_096).optional(),
    project: z.string().min(1).max(200).optional(),
    cwd: z.string().min(1).optional(),
    resume: z.boolean().default(false),
    parentSessionId: sessionIdSchema.optional(),
    leaseMinutes: z.number().int().min(1).max(1_440).default(30),
    clientRequestId: ClientRequestIdSchema.optional(),
  })
  .strict();
export type SessionStartInput = z.input<typeof SessionStartInputSchema>;

export const SessionEndInputSchema = z
  .object({
    sessionId: sessionIdSchema,
    clientRequestId: ClientRequestIdSchema.optional(),
  })
  .strict();
export type SessionEndInput = z.input<typeof SessionEndInputSchema>;

const SessionSummaryFields = {
  title: nonEmptyString('Title', 20_000).optional(),
  summary: nonEmptyString('Summary', 4_000_000).optional(),
  goal: z.string().max(20_000).optional(),
  instructions: z.array(z.string().max(5_000)).max(100).optional(),
  discoveries: z.array(z.string().max(5_000)).max(200).optional(),
  accomplished: z.array(z.string().max(5_000)).max(100).optional(),
  nextSteps: z.array(z.string().max(5_000)).max(100).optional(),
  relevantFiles: z.array(z.string().max(1_000)).max(100).optional(),
};

function hasSummaryPayload(value: {
  summary?: string | undefined;
  goal?: string | undefined;
  instructions?: string[] | undefined;
  discoveries?: string[] | undefined;
  accomplished?: string[] | undefined;
  nextSteps?: string[] | undefined;
  relevantFiles?: string[] | undefined;
}): boolean {
  return Boolean(
    value.summary ||
      value.goal ||
      (value.instructions && value.instructions.length > 0) ||
      (value.discoveries && value.discoveries.length > 0) ||
      (value.accomplished && value.accomplished.length > 0) ||
      (value.nextSteps && value.nextSteps.length > 0) ||
      (value.relevantFiles && value.relevantFiles.length > 0),
  );
}

export const SessionSummaryInputSchema = z
  .object({
    sessionId: sessionIdSchema,
    ...SessionSummaryFields,
    clientRequestId: ClientRequestIdSchema.optional(),
  })
  .strict()
  .refine(hasSummaryPayload, {
    message: 'Provide summary or at least one structured section.',
  });
export type SessionSummaryInput = z.input<typeof SessionSummaryInputSchema>;

export const SessionFinalizeInputSchema = z
  .object({
    sessionId: sessionIdSchema,
    ...SessionSummaryFields,
    goalOutcome: GoalOutcomeSchema.optional(),
    goalSkillIds: z.array(z.string().min(1).max(120)).max(50).optional(),
    clientRequestId: ClientRequestIdSchema.optional(),
  })
  .strict();
export type SessionFinalizeInput = z.input<typeof SessionFinalizeInputSchema>;

export const SkillPrimeInputSchema = z
  .object({
    query: nonEmptyString('query', 4_000),
    project: z.string().min(1).max(200).optional(),
    cwd: z.string().min(1).optional(),
    sessionId: sessionIdSchema.optional(),
    host: z.string().min(1).max(100).optional(),
  })
  .strict();
export type SkillPrimeInput = z.input<typeof SkillPrimeInputSchema>;

export const GoalReportInputSchema = z
  .object({
    outcome: GoalOutcomeSchema,
    sessionId: sessionIdSchema.optional(),
    skillIds: z.array(z.string().min(1).max(120)).max(50).optional(),
    host: z.string().min(1).max(100).optional(),
    clientRequestId: ClientRequestIdSchema.optional(),
  })
  .strict();
export type GoalReportInput = z.input<typeof GoalReportInputSchema>;

export const ExportInputSchema = z
  .object({
    project: z.string().min(1).max(200).optional(),
    scope: z.union([ScopeSchema, z.literal('all')]).optional(),
    includePrompts: z.boolean().default(false),
    includeDrafts: z.boolean().default(false),
    includeArchived: z.boolean().default(false),
    cwd: z.string().min(1).optional(),
  })
  .strict();
export type ExportInput = z.input<typeof ExportInputSchema>;

export const AddProjectAliasInputSchema = z
  .object({
    project: z.string().min(1).max(200),
    alias: z.string().min(1).max(200),
  })
  .strict();
export type AddProjectAliasInput = z.input<typeof AddProjectAliasInputSchema>;

export const ListProjectsInputSchema = z
  .object({
    includeArchived: z.boolean().default(false),
  })
  .strict();
export type ListProjectsInput = z.input<typeof ListProjectsInputSchema>;

export const ArchiveProjectInputSchema = z
  .object({
    archived: z.boolean().default(true),
  })
  .strict();
export type ArchiveProjectInput = z.input<typeof ArchiveProjectInputSchema>;

export const RenameProjectInputSchema = z
  .object({
    name: z.string().min(1).max(200),
  })
  .strict();
export type RenameProjectInput = z.input<typeof RenameProjectInputSchema>;

export const DeleteProjectInputSchema = z
  .object({
    confirm: z.string().min(1).max(200),
    force: z.boolean().default(false),
    purge: z.boolean().default(false),
  })
  .strict();
export type DeleteProjectInput = z.input<typeof DeleteProjectInputSchema>;

export const RemoveProjectAliasInputSchema = z
  .object({
    alias: z.string().min(1).max(200),
  })
  .strict();
export type RemoveProjectAliasInput = z.input<typeof RemoveProjectAliasInputSchema>;

export const ResolveProjectInputSchema = z
  .object({
    project: z.string().min(1).max(200).optional(),
    cwd: z.string().min(1).optional(),
    envProject: z.string().min(1).max(200).optional(),
  })
  .strict();
export type ResolveProjectInput = z.input<typeof ResolveProjectInputSchema>;

const StringListSchema = (field: string, maxItems = 200, maxItem = 4_000) =>
  z
    .array(nonEmptyString(field, maxItem))
    .max(maxItems);

export const ProjectContextGetInputSchema = z
  .object({
    project: z.string().min(1).max(200).optional(),
    cwd: z.string().min(1).optional(),
    scope: ScopeSchema.optional(),
    history: z.boolean().default(false),
    historyLimit: z.number().int().min(1).max(100).default(50),
  })
  .strict();
export type ProjectContextGetInput = z.input<typeof ProjectContextGetInputSchema>;

export const ProjectContextListInputSchema = z
  .object({
    project: z.string().min(1).max(200).optional(),
    cwd: z.string().min(1).optional(),
    allProjects: z.boolean().default(false),
  })
  .strict();
export type ProjectContextListInput = z.input<typeof ProjectContextListInputSchema>;

export const ProjectContextSaveInputSchema = z
  .object({
    project: z.string().min(1).max(200).optional(),
    cwd: z.string().min(1).optional(),
    name: z.string().min(1).max(200).optional(),
    scope: ScopeSchema.optional(),
    goals: StringListSchema('goals', 100, 4_000).optional(),
    conventions: StringListSchema('conventions', 100, 4_000).optional(),
    constraints: StringListSchema('constraints', 100, 4_000).optional(),
    references: StringListSchema('references', 100, 1_000).optional(),
    reason: z.string().max(500).optional(),
    expectedVersion: z.number().int().positive().optional(),
    clientRequestId: ClientRequestIdSchema.optional(),
  })
  .strict();
export type ProjectContextSaveInput = z.input<typeof ProjectContextSaveInputSchema>;

export const ProjectContextDeleteInputSchema = z
  .object({
    reason: z.string().max(500).optional(),
  })
  .strict();
export type ProjectContextDeleteInput = z.input<typeof ProjectContextDeleteInputSchema>;

export const DecisionRuleActionSchema = z.enum(['apply', 'ask', 'refresh']);
export const DecisionRuleStatusSchema = z.enum(['draft', 'approved', 'deprecated']);

export const DecisionRuleCreateInputSchema = z
  .object({
    project: z.string().min(1).max(200).optional(),
    cwd: z.string().min(1).optional(),
    ifText: nonEmptyString('ifText', 4_000),
    ifTags: z.array(nonEmptyString('ifTags', 80)).max(50).default([]),
    thenText: nonEmptyString('thenText', 4_000),
    action: DecisionRuleActionSchema,
    priority: z.number().int().min(-1_000_000).max(1_000_000).default(0),
    skillId: z.string().min(1).max(120).optional(),
    reason: z.string().max(500).optional(),
    clientRequestId: ClientRequestIdSchema.optional(),
  })
  .strict();
export type DecisionRuleCreateInput = z.input<typeof DecisionRuleCreateInputSchema>;

export const DecisionRuleUpdateInputSchema = z
  .object({
    ifText: nonEmptyString('ifText', 4_000).optional(),
    ifTags: z.array(nonEmptyString('ifTags', 80)).max(50).optional(),
    thenText: nonEmptyString('thenText', 4_000).optional(),
    action: DecisionRuleActionSchema.optional(),
    priority: z.number().int().min(-1_000_000).max(1_000_000).optional(),
    skillId: z.string().min(1).max(120).nullable().optional(),
    reason: z.string().max(500).optional(),
    expectedUpdatedAt: z.string().min(1).optional(),
  })
  .strict();
export type DecisionRuleUpdateInput = z.input<typeof DecisionRuleUpdateInputSchema>;

export const DecisionRuleListInputSchema = z
  .object({
    project: z.string().min(1).max(200).optional(),
    cwd: z.string().min(1).optional(),
    allProjects: z.boolean().default(false),
    includeWorkspaceWide: z.boolean().default(true),
    status: DecisionRuleStatusSchema.optional(),
    limit: z.number().int().min(1).max(500).default(100),
  })
  .strict();
export type DecisionRuleListInput = z.input<typeof DecisionRuleListInputSchema>;

export const DecisionRuleDecideInputSchema = z
  .object({
    decision: z.enum(['approve', 'deprecate']),
    reason: z.string().max(500).optional(),
  })
  .strict();
export type DecisionRuleDecideInput = z.input<typeof DecisionRuleDecideInputSchema>;

export const DecisionEvaluateInputSchema = z
  .object({
    situation: nonEmptyString('situation', 4_000),
    tags: z.array(nonEmptyString('tags', 80)).max(50).default([]),
    project: z.string().min(1).max(200).optional(),
    cwd: z.string().min(1).optional(),
    sessionId: z.string().min(1).max(100).optional(),
  })
  .strict();
export type DecisionEvaluateInput = z.input<typeof DecisionEvaluateInputSchema>;

export const DecisionForInputSchema = z
  .object({
    situation: nonEmptyString('situation', 4_000),
    project: z.string().min(1).max(200).optional(),
    allProjects: z.boolean().default(false),
    cwd: z.string().min(1).optional(),
    budgetBytes: z.number().int().min(256).max(16_384).default(4_096),
    includeSuperseded: z.boolean().default(false),
    limit: z.number().int().min(1).max(20).default(5),
  })
  .strict();
export type DecisionForInput = z.input<typeof DecisionForInputSchema>;

export const DecisionJournalInputSchema = z
  .object({
    ruleId: z.string().min(1).max(120).optional(),
    limit: z.number().int().min(1).max(500).default(50),
  })
  .strict();
export type DecisionJournalInput = z.input<typeof DecisionJournalInputSchema>;

const relationKindSchema = z.enum([
  'related',
  'compatible',
  'scoped',
  'conflicts_with',
  'supersedes',
  'not_conflict',
]);

export const JudgeInputSchema = z
  .object({
    judgmentId: z.string().min(1).max(120).optional(),
    relationId: z.string().min(1).max(120).optional(),
    sourceId: z.string().min(1).max(100).optional(),
    targetId: z.string().min(1).max(100).optional(),
    relation: relationKindSchema,
    confidence: z.number().min(0).max(1),
    reason: z.string().max(1_000).optional(),
    evidence: z.string().max(4_000).optional(),
    clientRequestId: ClientRequestIdSchema.optional(),
  })
  .strict();
export type JudgeInput = z.input<typeof JudgeInputSchema>;

export const CompareInputSchema = z
  .object({
    sourceId: z.string().min(1).max(100),
    targetId: z.string().min(1).max(100),
    relation: relationKindSchema,
    confidence: z.number().min(0).max(1),
    reason: z.string().max(1_000).optional(),
    evidence: z.string().max(4_000).optional(),
    clientRequestId: ClientRequestIdSchema.optional(),
  })
  .strict();
export type CompareInput = z.input<typeof CompareInputSchema>;

export const ConsolidateInputSchema = z
  .object({
    sourceId: z.string().min(1).max(100),
    targetId: z.string().min(1).max(100),
    title: z.string().min(1).max(20_000).optional(),
    content: z.string().min(1).max(4_000_000).optional(),
    tags: z.array(TagSchema).max(200).optional(),
    reason: z.string().max(500).optional(),
    confirm: z.boolean().default(false),
    fingerprint: z.string().min(8).max(128).optional(),
    clientRequestId: ClientRequestIdSchema.optional(),
  })
  .strict();
export type ConsolidateInput = z.input<typeof ConsolidateInputSchema>;

export const ConflictsListInputSchema = z
  .object({
    project: z.string().min(1).max(200).optional(),
    cwd: z.string().min(1).optional(),
    allProjects: z.boolean().default(false),
    includeNotConflict: z.boolean().default(false),
    limit: z.number().int().min(1).max(500).default(100),
  })
  .strict();
export type ConflictsListInput = z.input<typeof ConflictsListInputSchema>;

export const EmbeddingsReindexInputSchema = z
  .object({
    project: z.string().min(1).max(200).optional(),
    cwd: z.string().min(1).optional(),
    allProjects: z.boolean().default(false),
    force: z.boolean().default(false),
  })
  .strict();
export type EmbeddingsReindexInput = z.input<typeof EmbeddingsReindexInputSchema>;

export const ObsidianExportInputSchema = z
  .object({
    vaultPath: z.string().min(1).max(4_096),
    project: z.string().min(1).max(200).optional(),
    cwd: z.string().min(1).optional(),
    graphConfig: z.enum(['preserve', 'force', 'skip']).default('preserve'),
    onHumanEdit: z.enum(['preserve', 'force']).default('preserve'),
    includeArchived: z.boolean().default(false),
  })
  .strict();
export type ObsidianExportInput = z.input<typeof ObsidianExportInputSchema>;

export const ObsidianIndexInputSchema = z
  .object({
    vaultPath: z.string().min(1).max(4_096),
    includeGlobs: z.array(nonEmptyString('includeGlobs', 200)).max(50).optional(),
    excludeGlobs: z.array(nonEmptyString('excludeGlobs', 200)).max(50).optional(),
    maxFileBytes: z.number().int().min(64).max(10_000_000).optional(),
    maxFiles: z.number().int().min(1).max(100_000).optional(),
    includePrivate: z.boolean().default(false),
  })
  .strict();
export type ObsidianIndexInput = z.input<typeof ObsidianIndexInputSchema>;

export const ObsidianSearchInputSchema = z
  .object({
    query: nonEmptyString('query', 1_000),
    limit: z.number().int().min(1).max(100).default(10),
  })
  .strict();
export type ObsidianSearchInput = z.input<typeof ObsidianSearchInputSchema>;

export const ObsidianWritebackInputSchema = z
  .object({
    vaultPath: z.string().min(1).max(4_096),
    notePath: z.string().min(1).max(4_096),
    reason: z.string().max(500).optional(),
  })
  .strict();
export type ObsidianWritebackInput = z.input<typeof ObsidianWritebackInputSchema>;

export const ObsidianStatusInputSchema = z
  .object({
    vaultPath: z.string().min(1).max(4_096).optional(),
  })
  .strict();
export type ObsidianStatusInput = z.input<typeof ObsidianStatusInputSchema>;

export const DashboardOverviewInputSchema = z
  .object({
    project: z.string().min(1).max(200).optional(),
    allProjects: z.boolean().default(true),
    days: z.number().int().min(1).max(90).default(30),
  })
  .strict();
export type DashboardOverviewInput = z.input<typeof DashboardOverviewInputSchema>;

export const DashboardObservationSortSchema = z.enum([
  'updated_desc',
  'created_desc',
  'created_asc',
  'title_asc',
  'pinned_updated_desc',
  'review_due_asc',
]);
export type DashboardObservationSort = z.infer<typeof DashboardObservationSortSchema>;

export const BrowseObservationsInputSchema = z
  .object({
    project: z.string().min(1).max(200).optional(),
    allProjects: z.boolean().default(true),
    scopes: z.array(ScopeSchema).min(1).max(4).optional(),
    type: ObservationTypeSchema.optional(),
    statuses: z.array(ObservationStatusSchema).min(1).max(3).optional(),
    tag: TagSchema.optional(),
    freshness: z.enum(['all', 'fresh', 'needs_review']).default('all'),
    pinned: z.boolean().optional(),
    sort: DashboardObservationSortSchema.default('updated_desc'),
    limit: z.number().int().min(1).max(200).default(50),
    offset: z.number().int().min(0).default(0),
  })
  .strict();
export type BrowseObservationsInput = z.input<typeof BrowseObservationsInputSchema>;

export const DashboardSessionsInputSchema = z
  .object({
    project: z.string().min(1).max(200).optional(),
    allProjects: z.boolean().default(true),
    status: z.enum(['active', 'ended']).optional(),
    limit: z.number().int().min(1).max(200).default(50),
    offset: z.number().int().min(0).default(0),
  })
  .strict();
export type DashboardSessionsInput = z.input<typeof DashboardSessionsInputSchema>;

export const DashboardSessionDetailInputSchema = z
  .object({
    limit: z.number().int().min(1).max(500).default(100),
  })
  .strict();
export type DashboardSessionDetailInput = z.input<typeof DashboardSessionDetailInputSchema>;

export const DashboardPromptsInputSchema = z
  .object({
    project: z.string().min(1).max(200).optional(),
    allProjects: z.boolean().default(true),
    limit: z.number().int().min(1).max(200).default(100),
  })
  .strict();
export type DashboardPromptsInput = z.input<typeof DashboardPromptsInputSchema>;

export function parseConfigurationErrors(error: z.ZodError): MemoriumError {
  return asInvalidArgument(error, 'settings');
}
