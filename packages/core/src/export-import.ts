import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from 'node:crypto';
import { z } from 'zod';
import { MemoriumError } from './errors.js';
import { sha256Hex } from './redact.js';
import { assertJsonDepth } from './security.js';
import {
  ACTOR_KINDS,
  OBSERVATION_STATUSES,
  OBSERVATION_TYPES,
  ORIGINS,
  RELATION_KINDS,
  RELATION_STATUSES,
  SCOPES,
  SKILL_CANDIDATE_STATUSES,
  SKILL_OUTCOME_SOURCES,
  SKILL_OUTCOMES,
  SKILL_STATUSES,
  WORKSPACE_KINDS,
  type ObservationRow,
} from './types.js';

export const EXPORT_FORMAT = 'memorium.export';
export const ENCRYPTED_EXPORT_FORMAT = 'memorium.export.encrypted';
export const EXPORT_SCHEMA_VERSION = 2;
export const EXPORT_SCHEMA_VERSION_V1 = 1;
export const MEMORIUM_VERSION = '1.2.0';
export const GENERATOR_NAME = 'memorium';

const WorkspaceKindSchema = z.enum(WORKSPACE_KINDS);
const ActorKindSchema = z.enum(ACTOR_KINDS);
const ObservationTypeSchema = z.enum(OBSERVATION_TYPES);
const ObservationStatusSchema = z.enum(OBSERVATION_STATUSES);
const ScopeSchema = z.enum(SCOPES);
const OriginSchema = z.enum(ORIGINS);
const RelationKindSchema = z.enum(RELATION_KINDS);
const RelationStatusSchema = z.enum(RELATION_STATUSES);
const SkillStatusSchema = z.enum(SKILL_STATUSES);
const SkillOutcomeSchema = z.enum(SKILL_OUTCOMES);
const SkillOutcomeSourceSchema = z.enum(SKILL_OUTCOME_SOURCES);
const SkillCandidateStatusSchema = z.enum(SKILL_CANDIDATE_STATUSES);

const ExportWorkspaceSchema = z
  .object({
    id: z.string().min(1),
    slug: z.string().min(1),
    name: z.string(),
    kind: WorkspaceKindSchema,
    settings: z.record(z.string(), z.unknown()),
    created_at: z.string(),
    updated_at: z.string(),
  })
  .strict();

const ExportActorSchema = z
  .object({
    id: z.string().min(1),
    workspace_id: z.string().min(1),
    kind: ActorKindSchema,
    display_name: z.string(),
    actor_key: z.string(),
    created_at: z.string(),
  })
  .strict();

const ExportProjectSchema = z
  .object({
    id: z.string().min(1),
    workspace_id: z.string().min(1),
    canonical_name: z.string().min(1),
    created_at: z.string(),
    archived_at: z.string().nullable(),
  })
  .strict();

const ExportProjectAliasSchema = z
  .object({
    workspace_id: z.string().min(1),
    project_id: z.string().min(1),
    kind: z.enum(['key', 'cwd', 'git_remote']),
    alias: z.string(),
    alias_hash: z.string(),
    created_at: z.string(),
  })
  .strict();

const ExportSessionSchema = z
  .object({
    id: z.string().min(1),
    workspace_id: z.string().min(1),
    project_id: z.string().nullable(),
    host: z.string().nullable(),
    agent: z.string().nullable(),
    directory: z.string().nullable(),
    started_at: z.string(),
    ended_at: z.string().nullable(),
    summary_observation_id: z.string().nullable(),
    status: z.enum(['active', 'ended']),
    runtime_lease_expires_at: z.string().nullable(),
    parent_session_id: z.string().nullable().optional(),
    root_session_id: z.string().nullable().optional(),
  })
  .strict();

const ExportSessionFinalizationSchema = z
  .object({
    session_id: z.string().min(1),
    workspace_id: z.string().min(1),
    summary_observation_id: z.string().min(1),
    summary_mutation_id: z.string(),
    summary_hash: z.string(),
    finalized_at: z.string(),
    summary_json: z.string(),
  })
  .strict();

export const ExportObservationSchema = z
  .object({
    id: z.string().min(1),
    workspace_id: z.string().min(1),
    project_id: z.string().min(1),
    session_id: z.string().nullable(),
    type: ObservationTypeSchema,
    title: z.string(),
    content: z.string(),
    content_hash: z.string(),
    norm_hash: z.string(),
    topic_key: z.string().nullable(),
    scope: ScopeSchema,
    status: ObservationStatusSchema,
    author_id: z.string().min(1),
    origin: OriginSchema,
    language: z.string().nullable(),
    revision: z.number().int().min(1),
    revision_count: z.number().int().min(1),
    duplicate_count: z.number().int().min(0),
    last_seen_at: z.string(),
    pinned_local: z.number().int().min(0).max(1).optional(),
    pinned: z.boolean().optional(),
    pinned_at: z.string().nullable().optional(),
    pinned_by: z.string().nullable().optional(),
    review_after: z.string().nullable(),
    last_confirmed_at: z.string(),
    created_at: z.string(),
    updated_at: z.string(),
    deleted_at: z.string().nullable(),
    truncation_json: z.string(),
  })
  .strict();

const ExportObservationVersionSchema = z
  .object({
    observation_id: z.string().min(1),
    revision: z.number().int().min(1),
    title: z.string(),
    content: z.string(),
    changed_by: z.string().nullable(),
    change_reason: z.string().nullable(),
    created_at: z.string(),
  })
  .strict();

const ExportTagSchema = z
  .object({
    workspace_id: z.string().min(1),
    name: z.string().min(1),
    created_at: z.string(),
  })
  .strict();

const ExportObservationTagSchema = z
  .object({
    observation_id: z.string().min(1),
    workspace_id: z.string().min(1),
    tag: z.string().min(1),
  })
  .strict();

const ExportRelationSchemaV1 = z
  .object({
    id: z.string().min(1),
    workspace_id: z.string().min(1),
    source_observation_id: z.string().min(1),
    target_observation_id: z.string().min(1),
    relation: RelationKindSchema,
    status: RelationStatusSchema,
    confidence: z.number().nullable(),
    reason: z.string().nullable(),
    evidence: z.string().nullable(),
    marked_by: z.string().nullable(),
    created_at: z.string(),
    updated_at: z.string(),
  })
  .strict();

const ExportRelationSchema = z
  .object({
    id: z.string().min(1),
    workspace_id: z.string().min(1),
    source_observation_id: z.string().min(1),
    target_observation_id: z.string().min(1),
    relation: RelationKindSchema,
    status: RelationStatusSchema,
    confidence: z.number().nullable(),
    reason: z.string().nullable(),
    evidence: z.string().nullable(),
    marked_by: z.string().nullable(),
    created_at: z.string(),
    updated_at: z.string(),
    judgment_id: z.string().nullable(),
    detection_source: z.string().nullable(),
    score: z.number().nullable(),
  })
  .strict();

const ExportPromptSchema = z
  .object({
    id: z.string().min(1),
    workspace_id: z.string().min(1),
    project_id: z.string().nullable(),
    session_id: z.string().nullable(),
    content: z.string(),
    content_hash: z.string(),
    inbox_key: z.string().nullable(),
    created_at: z.string(),
    deleted_at: z.string().nullable(),
  })
  .strict();

const ExportSkillSchema = z
  .object({
    id: z.string().min(1),
    workspace_id: z.string().min(1),
    project_id: z.string().nullable(),
    slug: z.string().min(1),
    name: z.string(),
    summary: z.string(),
    scope: ScopeSchema,
    status: SkillStatusSchema,
    version: z.number().int().min(1),
    trigger_text: z.string(),
    steps_json: z.string(),
    checks_json: z.string(),
    why_text: z.string(),
    anti_patterns_json: z.string(),
    references_json: z.string(),
    tags_json: z.string(),
    language: z.string().nullable(),
    author_id: z.string().min(1),
    approved_by: z.string().nullable(),
    approved_at: z.string().nullable(),
    promotion_state: z.string(),
    freshness_json: z.string(),
    created_at: z.string(),
    updated_at: z.string(),
    deleted_at: z.string().nullable(),
  })
  .strict();

const ExportSkillVersionSchema = z
  .object({
    skill_id: z.string().min(1),
    version: z.number().int().min(1),
    snapshot_json: z.string(),
    changed_by: z.string().nullable(),
    reason: z.string().nullable(),
    created_at: z.string(),
  })
  .strict();

const ExportSkillOutcomeSchema = z
  .object({
    id: z.string().min(1),
    workspace_id: z.string().min(1),
    skill_id: z.string().min(1),
    skill_version: z.number().int().min(1),
    session_id: z.string().nullable(),
    actor_id: z.string().min(1),
    host: z.string().nullable(),
    outcome: SkillOutcomeSchema,
    source: SkillOutcomeSourceSchema,
    evidence: z.string().nullable(),
    weight: z.number(),
    created_at: z.string(),
  })
  .strict();

const ExportSkillCandidateSchema = z
  .object({
    id: z.string().min(1),
    workspace_id: z.string().min(1),
    project_id: z.string().nullable(),
    dedupe_key: z.string(),
    status: SkillCandidateStatusSchema,
    evidence_json: z.string(),
    offered_at: z.string(),
    decided_at: z.string().nullable(),
  })
  .strict();

const ExportProjectContextSchema = z
  .object({
    id: z.string().min(1),
    workspace_id: z.string().min(1),
    project_id: z.string().nullable(),
    name: z.string(),
    version: z.number().int().min(1),
    goals_json: z.string(),
    conventions_json: z.string(),
    constraints_json: z.string(),
    references_json: z.string(),
    scope: ScopeSchema,
    status: z.enum(['draft', 'approved', 'archived']),
    author_id: z.string().min(1),
    approved_by: z.string().nullable(),
    approved_at: z.string().nullable(),
    updated_by: z.string().nullable(),
    created_at: z.string(),
    updated_at: z.string(),
    deleted_at: z.string().nullable(),
  })
  .strict();

const ExportProjectContextVersionSchema = z
  .object({
    context_id: z.string().min(1),
    version: z.number().int().min(1),
    snapshot_json: z.string(),
    changed_by: z.string().nullable(),
    reason: z.string().nullable(),
    created_at: z.string(),
  })
  .strict();

const ExportDecisionRuleSchema = z
  .object({
    id: z.string().min(1),
    workspace_id: z.string().min(1),
    project_id: z.string().nullable(),
    if_text: z.string(),
    if_tags_json: z.string(),
    then_text: z.string(),
    action: z.enum(['apply', 'ask', 'refresh']),
    priority: z.number().int(),
    skill_id: z.string().nullable(),
    status: z.enum(['draft', 'approved', 'deprecated']),
    author_id: z.string().min(1),
    approved_by: z.string().nullable(),
    approved_at: z.string().nullable(),
    reason: z.string().nullable(),
    created_at: z.string(),
    updated_at: z.string(),
    deleted_at: z.string().nullable(),
  })
  .strict();

const ExportDecisionJournalSchema = z
  .object({
    id: z.string().min(1),
    workspace_id: z.string().min(1),
    project_id: z.string().nullable(),
    rule_id: z.string().nullable(),
    situation_hash: z.string(),
    branch: z.string(),
    outcome: z.string(),
    session_id: z.string().nullable(),
    actor_id: z.string().min(1),
    metadata_json: z.string(),
    created_at: z.string(),
  })
  .strict();

const ExportConsolidationSchema = z
  .object({
    id: z.string().min(1),
    workspace_id: z.string().min(1),
    project_id: z.string().nullable(),
    source_observation_id: z.string().min(1),
    target_observation_id: z.string().min(1),
    plan_json: z.string(),
    fingerprint: z.string(),
    status: z.enum(['planned', 'completed', 'failed_uncertain', 'cancelled']),
    owner_source: z.string(),
    owner_target: z.string(),
    source_revision: z.number().int(),
    target_revision: z.number().int(),
    actor_id: z.string().min(1),
    created_at: z.string(),
    confirmed_at: z.string().nullable(),
    completed_at: z.string().nullable(),
  })
  .strict();

const ExportCountsSchemaV1 = z
  .object({
    actors: z.number().int().min(0),
    projects: z.number().int().min(0),
    sessions: z.number().int().min(0),
    observations: z.number().int().min(0),
    observation_versions: z.number().int().min(0),
    tags: z.number().int().min(0),
    observation_tags: z.number().int().min(0),
    relations: z.number().int().min(0),
    prompts: z.number().int().min(0),
  })
  .strict();

const ExportCountsSchema = z
  .object({
    actors: z.number().int().min(0),
    projects: z.number().int().min(0),
    project_aliases: z.number().int().min(0),
    sessions: z.number().int().min(0),
    session_finalizations: z.number().int().min(0),
    observations: z.number().int().min(0),
    observation_versions: z.number().int().min(0),
    tags: z.number().int().min(0),
    observation_tags: z.number().int().min(0),
    relations: z.number().int().min(0),
    prompts: z.number().int().min(0),
    skills: z.number().int().min(0),
    skill_versions: z.number().int().min(0),
    skill_outcomes: z.number().int().min(0),
    skill_candidates: z.number().int().min(0),
    project_contexts: z.number().int().min(0),
    project_context_versions: z.number().int().min(0),
    decision_rules: z.number().int().min(0),
    decision_journal: z.number().int().min(0),
    memory_consolidations: z.number().int().min(0),
  })
  .strict();

const ExportPayloadSchemaV1 = z
  .object({
    format: z.literal(EXPORT_FORMAT),
    schema_version: z.literal(EXPORT_SCHEMA_VERSION_V1),
    exported_at: z.string(),
    generator: z.object({ name: z.literal(GENERATOR_NAME), version: z.string() }).strict(),
    workspace: ExportWorkspaceSchema,
    actors: z.array(ExportActorSchema),
    projects: z.array(ExportProjectSchema),
    sessions: z.array(ExportSessionSchema),
    observations: z.array(ExportObservationSchema),
    observation_versions: z.array(ExportObservationVersionSchema),
    tags: z.array(ExportTagSchema),
    observation_tags: z.array(ExportObservationTagSchema),
    relations: z.array(ExportRelationSchemaV1),
    prompts: z.array(ExportPromptSchema),
    counts: ExportCountsSchemaV1,
    checksum: z.string().regex(/^sha256:[0-9a-f]{64}$/),
  })
  .strict();

export const ExportPayloadSchema = z
  .object({
    format: z.literal(EXPORT_FORMAT),
    schema_version: z.literal(EXPORT_SCHEMA_VERSION),
    exported_at: z.string(),
    generator: z.object({ name: z.literal(GENERATOR_NAME), version: z.string() }).strict(),
    workspace: ExportWorkspaceSchema,
    actors: z.array(ExportActorSchema),
    projects: z.array(ExportProjectSchema),
    project_aliases: z.array(ExportProjectAliasSchema),
    sessions: z.array(ExportSessionSchema),
    session_finalizations: z.array(ExportSessionFinalizationSchema),
    observations: z.array(ExportObservationSchema),
    observation_versions: z.array(ExportObservationVersionSchema),
    tags: z.array(ExportTagSchema),
    observation_tags: z.array(ExportObservationTagSchema),
    relations: z.array(ExportRelationSchema),
    prompts: z.array(ExportPromptSchema),
    skills: z.array(ExportSkillSchema),
    skill_versions: z.array(ExportSkillVersionSchema),
    skill_outcomes: z.array(ExportSkillOutcomeSchema),
    skill_candidates: z.array(ExportSkillCandidateSchema),
    project_contexts: z.array(ExportProjectContextSchema),
    project_context_versions: z.array(ExportProjectContextVersionSchema),
    decision_rules: z.array(ExportDecisionRuleSchema),
    decision_journal: z.array(ExportDecisionJournalSchema),
    memory_consolidations: z.array(ExportConsolidationSchema),
    counts: ExportCountsSchema,
    checksum: z.string().regex(/^sha256:[0-9a-f]{64}$/),
  })
  .strict();

export type ExportPayloadV1 = z.infer<typeof ExportPayloadSchemaV1>;
export type ExportPayloadV2 = z.infer<typeof ExportPayloadSchema>;
export type ExportPayload = ExportPayloadV2;
export type ExportObservation = z.infer<typeof ExportObservationSchema>;
export type ExportPayloadWithoutChecksum = Omit<ExportPayloadV2, 'checksum'>;

export function toExportObservation(row: ObservationRow): ExportObservation {
  const { tags: _tags, ...rest } = row;
  return {
    ...rest,
    pinned_local: row.pinned_local,
    pinned: row.pinned_local === 1,
    pinned_at: row.pinned_at ?? null,
    pinned_by: row.pinned_by ?? null,
  };
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => canonicalize(item));
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      sorted[key] = canonicalize(record[key]);
    }
    return sorted;
  }
  return value;
}

export function stableStringify(value: unknown): string {
  return JSON.stringify(canonicalize(value));
}

export function computeExportChecksum(payloadWithoutChecksum: unknown): string {
  return `sha256:${sha256Hex(stableStringify(payloadWithoutChecksum))}`;
}

function sha256Buffer(value: Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function importError(
  message: string,
  remediation: string,
  details: Record<string, unknown> = {},
): MemoriumError {
  return new MemoriumError('import_failed', message, remediation, details);
}

function verifyCountsV1(payload: ExportPayloadV1): void {
  const pairs: Array<[keyof ExportPayloadV1['counts'], unknown[]]> = [
    ['actors', payload.actors],
    ['projects', payload.projects],
    ['sessions', payload.sessions],
    ['observations', payload.observations],
    ['observation_versions', payload.observation_versions],
    ['tags', payload.tags],
    ['observation_tags', payload.observation_tags],
    ['relations', payload.relations],
    ['prompts', payload.prompts],
  ];
  for (const [key, collection] of pairs) {
    if (payload.counts[key] !== collection.length) {
      throw importError(
        `Export count mismatch for "${key}".`,
        'Re-export from the source database; the file may be truncated or edited.',
        { field: key, declared: payload.counts[key], actual: collection.length },
      );
    }
  }
}

function verifyCounts(payload: ExportPayloadV2): void {
  const pairs: Array<[keyof ExportPayloadV2['counts'], unknown[]]> = [
    ['actors', payload.actors],
    ['projects', payload.projects],
    ['project_aliases', payload.project_aliases],
    ['sessions', payload.sessions],
    ['session_finalizations', payload.session_finalizations],
    ['observations', payload.observations],
    ['observation_versions', payload.observation_versions],
    ['tags', payload.tags],
    ['observation_tags', payload.observation_tags],
    ['relations', payload.relations],
    ['prompts', payload.prompts],
    ['skills', payload.skills],
    ['skill_versions', payload.skill_versions],
    ['skill_outcomes', payload.skill_outcomes],
    ['skill_candidates', payload.skill_candidates],
    ['project_contexts', payload.project_contexts],
    ['project_context_versions', payload.project_context_versions],
    ['decision_rules', payload.decision_rules],
    ['decision_journal', payload.decision_journal],
    ['memory_consolidations', payload.memory_consolidations],
  ];
  for (const [key, collection] of pairs) {
    if (payload.counts[key] !== collection.length) {
      throw importError(
        `Export count mismatch for "${key}".`,
        'Re-export from the source database; the file may be truncated or edited.',
        { field: key, declared: payload.counts[key], actual: collection.length },
      );
    }
  }
}

export function emptyExportCounts(): ExportPayloadV2['counts'] {
  return {
    actors: 0,
    projects: 0,
    project_aliases: 0,
    sessions: 0,
    session_finalizations: 0,
    observations: 0,
    observation_versions: 0,
    tags: 0,
    observation_tags: 0,
    relations: 0,
    prompts: 0,
    skills: 0,
    skill_versions: 0,
    skill_outcomes: 0,
    skill_candidates: 0,
    project_contexts: 0,
    project_context_versions: 0,
    decision_rules: 0,
    decision_journal: 0,
    memory_consolidations: 0,
  };
}

function convertV1ToV2(payload: ExportPayloadV1): ExportPayloadV2 {
  const counts = {
    ...emptyExportCounts(),
    actors: payload.counts.actors,
    projects: payload.counts.projects,
    sessions: payload.counts.sessions,
    observations: payload.counts.observations,
    observation_versions: payload.counts.observation_versions,
    tags: payload.counts.tags,
    observation_tags: payload.counts.observation_tags,
    relations: payload.counts.relations,
    prompts: payload.counts.prompts,
  };
  return {
    format: EXPORT_FORMAT,
    schema_version: EXPORT_SCHEMA_VERSION,
    exported_at: payload.exported_at,
    generator: payload.generator,
    workspace: payload.workspace,
    actors: payload.actors,
    projects: payload.projects,
    project_aliases: [],
    sessions: payload.sessions,
    session_finalizations: [],
    observations: payload.observations,
    observation_versions: payload.observation_versions,
    tags: payload.tags,
    observation_tags: payload.observation_tags,
    relations: payload.relations.map((relation) => ({
      ...relation,
      judgment_id: null,
      detection_source: 'import',
      score: null,
    })),
    prompts: payload.prompts,
    skills: [],
    skill_versions: [],
    skill_outcomes: [],
    skill_candidates: [],
    project_contexts: [],
    project_context_versions: [],
    decision_rules: [],
    decision_journal: [],
    memory_consolidations: [],
    counts,
    checksum: payload.checksum,
  };
}

export interface VerifiedExport {
  payload: ExportPayloadV2;
  source_schema_version: 1 | 2;
}

export function verifyExportPayloadDetailed(raw: unknown): VerifiedExport {
  assertJsonDepth(raw);
  if (!isPlainObject(raw)) {
    throw importError(
      'Export payload must be a JSON object.',
      'Import a JSON export produced by "memorium export".',
    );
  }
  if (raw.format !== EXPORT_FORMAT) {
    throw importError(
      'Unsupported export format.',
      'Use an export generated by Memorium (format "memorium.export").',
      { format: typeof raw.format === 'string' ? raw.format : null },
    );
  }
  const version = raw.schema_version;
  if (version !== EXPORT_SCHEMA_VERSION_V1 && version !== EXPORT_SCHEMA_VERSION) {
    throw new MemoriumError(
      'unsupported_version',
      'Unsupported export schema_version.',
      `This build supports schema_version ${EXPORT_SCHEMA_VERSION_V1} (legacy adapter) and ${EXPORT_SCHEMA_VERSION}.`,
      {
        schema_version: typeof version === 'number' ? version : null,
        supported_version: EXPORT_SCHEMA_VERSION,
      },
    );
  }
  const checksum = raw.checksum;
  if (typeof checksum !== 'string') {
    throw importError('Export checksum is missing.', 'Re-export from the source database.');
  }
  const { checksum: _checksum, ...withoutChecksum } = raw;
  const expected = computeExportChecksum(withoutChecksum);
  if (expected !== checksum) {
    throw importError(
      'Export checksum mismatch.',
      'The export file was modified or corrupted; re-export from the source database.',
    );
  }
  if (version === EXPORT_SCHEMA_VERSION_V1) {
    const parsed = ExportPayloadSchemaV1.safeParse(raw);
    if (!parsed.success) {
      throw importError(
        'Export payload does not match schema version 1.',
        'Re-export from the source database using the same version.',
        {
          issues: parsed.error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
        },
      );
    }
    verifyCountsV1(parsed.data);
    return { payload: convertV1ToV2(parsed.data), source_schema_version: 1 };
  }
  const parsed = ExportPayloadSchema.safeParse(raw);
  if (!parsed.success) {
    throw importError(
      'Export payload does not match schema version 2.',
      'Re-export from the source database using the same version.',
      {
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      },
    );
  }
  verifyCounts(parsed.data);
  return { payload: parsed.data, source_schema_version: 2 };
}

export function verifyExportPayload(raw: unknown): ExportPayloadV2 {
  return verifyExportPayloadDetailed(raw).payload;
}

// ── Encrypted export envelope (AES-256-GCM + scrypt; passphrase never in argv) ──

const EXPORT_MAGIC = Buffer.from('MRMEX1\0\0', 'ascii');
const EXPORT_SCRYPT_N = 16_384;
const EXPORT_SCRYPT_R = 8;
const EXPORT_SCRYPT_P = 1;
const EXPORT_KEY_LEN = 32;
const EXPORT_SALT_LEN = 16;
const EXPORT_IV_LEN = 12;
const EXPORT_TAG_LEN = 16;

export const EncryptedExportEnvelopeSchema = z
  .object({
    format: z.literal(ENCRYPTED_EXPORT_FORMAT),
    schema_version: z.literal(2),
    algorithm: z.literal('aes-256-gcm'),
    kdf: z.literal('scrypt'),
    kdf_params: z
      .object({
        N: z.literal(EXPORT_SCRYPT_N),
        r: z.literal(EXPORT_SCRYPT_R),
        p: z.literal(EXPORT_SCRYPT_P),
      })
      .strict(),
    salt: z.string().min(1),
    iv: z.string().min(1),
    tag: z.string().min(1),
    ciphertext: z.string().min(1),
    plaintext_sha256: z.string().regex(/^sha256:[0-9a-f]{64}$/),
  })
  .strict();

export type EncryptedExportEnvelope = z.infer<typeof EncryptedExportEnvelopeSchema>;

function exportKey(passphrase: string, salt: Buffer): Buffer {
  if (!passphrase || passphrase.length < 8) {
    throw new MemoriumError(
      'invalid_argument',
      'Export passphrase is missing or too short.',
      'Provide a passphrase of at least 8 characters via MEMORIUM_EXPORT_PASSPHRASE, --passphrase-file or stdin; never pass it in argv.',
    );
  }
  return scryptSync(passphrase, salt, EXPORT_KEY_LEN, {
    N: EXPORT_SCRYPT_N,
    r: EXPORT_SCRYPT_R,
    p: EXPORT_SCRYPT_P,
  });
}

export function isEncryptedExportEnvelope(raw: unknown): boolean {
  return isPlainObject(raw) && raw.format === ENCRYPTED_EXPORT_FORMAT;
}

export function encryptExportPayload(
  payload: ExportPayloadV2,
  passphrase: string,
): EncryptedExportEnvelope {
  const plain = Buffer.from(JSON.stringify(payload), 'utf8');
  const salt = randomBytes(EXPORT_SALT_LEN);
  const iv = randomBytes(EXPORT_IV_LEN);
  const key = exportKey(passphrase, salt);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(EXPORT_MAGIC);
  const ciphertext = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    format: ENCRYPTED_EXPORT_FORMAT,
    schema_version: 2,
    algorithm: 'aes-256-gcm',
    kdf: 'scrypt',
    kdf_params: {
      N: EXPORT_SCRYPT_N,
      r: EXPORT_SCRYPT_R,
      p: EXPORT_SCRYPT_P,
    },
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: ciphertext.toString('base64'),
    plaintext_sha256: `sha256:${sha256Buffer(plain)}`,
  };
}

export function decryptExportEnvelope(
  raw: unknown,
  passphrase: string,
): ExportPayloadV2 {
  const parsed = EncryptedExportEnvelopeSchema.safeParse(raw);
  if (!parsed.success) {
    throw new MemoriumError(
      'import_failed',
      'Encrypted export envelope is malformed.',
      'Use an encrypted export generated by "memorium export --encrypt".',
    );
  }
  const envelope = parsed.data;
  const salt = Buffer.from(envelope.salt, 'base64');
  const iv = Buffer.from(envelope.iv, 'base64');
  const tag = Buffer.from(envelope.tag, 'base64');
  const ciphertext = Buffer.from(envelope.ciphertext, 'base64');
  if (
    salt.length !== EXPORT_SALT_LEN ||
    iv.length !== EXPORT_IV_LEN ||
    tag.length !== EXPORT_TAG_LEN
  ) {
    throw new MemoriumError(
      'integrity_failed',
      'Encrypted export header has invalid lengths.',
      'Re-export with --encrypt or check for file corruption.',
    );
  }
  let plain: Buffer;
  try {
    const key = exportKey(passphrase, salt);
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(EXPORT_MAGIC);
    decipher.setAuthTag(tag);
    plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch (error) {
    if (error instanceof MemoriumError) throw error;
    throw new MemoriumError(
      'integrity_failed',
      'Encrypted export decryption failed (wrong passphrase or corrupted payload).',
      'Retry with the correct passphrase; confirm the file was not modified.',
    );
  }
  if (`sha256:${sha256Buffer(plain)}` !== envelope.plaintext_sha256) {
    throw new MemoriumError(
      'integrity_failed',
      'Encrypted export plaintext checksum mismatch.',
      'Re-export the payload; the encrypted envelope may have been tampered with.',
    );
  }
  let decoded: unknown;
  try {
    decoded = JSON.parse(plain.toString('utf8')) as unknown;
  } catch {
    throw new MemoriumError(
      'import_failed',
      'Decrypted export is not valid JSON.',
      'Re-export the payload.',
    );
  }
  return verifyExportPayload(decoded);
}
