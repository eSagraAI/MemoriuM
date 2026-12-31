import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { appendAuditEntry } from './audit.js';
import { resolveSettings } from './config.js';
import { MemoriumError } from './errors.js';
import { newId } from './ids.js';
import { normalizeProjectName } from './project.js';
import {
  contentHash,
  normHash,
  redactText,
  sha256Hex,
  truncateUtf8,
} from './redact.js';
import type { MemoryRepository } from './repository.js';
import { SqliteDatabase } from './store/sqlite.js';
import { SqliteRepository } from './store/sqlite-repository.js';
import {
  OBSERVATION_TYPES,
  RELATION_KINDS,
  type ObservationType,
  type RelationKind,
  type Scope,
} from './types.js';

export const ENGRAM_EXPORT_VERSIONS = ['0.1.0', '0.2.0'] as const;
export const ENGRAM_ACTOR_KEY = 'engram-import';
export const ENGRAM_SUPPORTED_SOURCE = 'engram export JSON (version 0.1.0 legacy or 0.2.0 current)';

const nullableString = z.string().nullable().optional();
const optionalString = z.string().optional();

const EngramSessionSchema = z
  .object({
    id: z.string().min(1),
    project: z.string(),
    ownership_mode: optionalString,
    directory: z.string().nullable().optional(),
    started_at: z.string(),
    ended_at: nullableString,
    summary: nullableString,
  })
  .strict();

const EngramObservationSchema = z
  .object({
    id: z.number().int(),
    sync_id: z.string().min(1),
    session_id: z.string().nullable().optional(),
    type: z.string(),
    title: z.string(),
    content: z.string(),
    tool_name: nullableString,
    project: nullableString,
    scope: optionalString,
    org: nullableString,
    topic_key: nullableString,
    revision_count: z.number().int().min(0).optional(),
    duplicate_count: z.number().int().min(0).optional(),
    last_seen_at: nullableString,
    review_after: nullableString,
    superseded_by_sync_id: nullableString,
    pinned: z.boolean().optional(),
    created_at: z.string(),
    updated_at: z.string(),
    deleted_at: nullableString,
  })
  .strict();

const EngramPromptSchema = z
  .object({
    source_inbox_id: nullableString,
    id: z.number().int(),
    sync_id: z.string().min(1),
    session_id: z.string().nullable().optional(),
    content: z.string(),
    project: nullableString,
    created_at: z.string(),
  })
  .strict();

const EngramRelationSchema = z
  .object({
    sync_id: z.string().min(1),
    source_id: z.string().min(1),
    target_id: z.string().min(1),
    relation: z.string().min(1),
    reason: nullableString,
    evidence: nullableString,
    confidence: z.number().nullable().optional(),
    judgment_status: z.string().optional(),
    marked_by_actor: nullableString,
    marked_by_kind: nullableString,
    marked_by_model: nullableString,
    session_id: nullableString,
    superseded_at: nullableString,
    superseded_by_relation_sync_id: nullableString,
    created_at: z.string(),
    updated_at: z.string(),
  })
  .strict();

const EngramPromptTombstoneSchema = z
  .object({
    sync_id: z.string().min(1),
    session_id: z.string().nullable().optional(),
    project: nullableString,
    source_inbox_id: nullableString,
    deleted_at: z.string(),
  })
  .strict();

export const EngramExportSchema = z
  .object({
    version: z.string().min(1),
    exported_at: z.string(),
    sessions: z.array(EngramSessionSchema).nullish().transform((value) => value ?? []),
    observations: z.array(EngramObservationSchema),
    prompts: z.array(EngramPromptSchema).nullish().transform((value) => value ?? []),
    relations: z.array(EngramRelationSchema).nullish().transform((value) => value ?? []),
    prompt_tombstones: z.array(EngramPromptTombstoneSchema).nullish().transform((value) => value ?? []),
  })
  .strict();

export type EngramExport = z.infer<typeof EngramExportSchema>;

const ENCODING = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

function deterministicUlid(seed: string): string {
  const digest = createHash('sha256').update(seed, 'utf8').digest();
  let value = 0n;
  for (let index = 0; index < 16; index += 1) {
    value = (value << 8n) | BigInt(digest[index] ?? 0);
  }
  const chars = new Array<string>(26);
  for (let index = 25; index >= 0; index -= 1) {
    chars[index] = ENCODING[Number(value & 31n)] ?? '0';
    value >>= 5n;
  }
  return chars.join('');
}

function deterministicId(prefix: string, seed: string): string {
  return `${prefix}_${deterministicUlid(seed)}`;
}

function mapObservationType(raw: string): { type: ObservationType; mapped: boolean } {
  const value = raw.trim().toLowerCase();
  if ((OBSERVATION_TYPES as readonly string[]).includes(value)) {
    return { type: value as ObservationType, mapped: true };
  }
  if (['bug', 'fix', 'hotfix', 'incident'].includes(value)) return { type: 'bugfix', mapped: false };
  if (['design', 'adr', 'refactor', 'boundary'].includes(value)) return { type: 'architecture', mapped: false };
  if (['fact', 'note', 'insight'].includes(value)) return { type: 'discovery', mapped: false };
  if (['guideline', 'standard'].includes(value)) return { type: 'policy', mapped: false };
  if (['handback', 'handoff'].includes(value)) return { type: 'handoff', mapped: false };
  return { type: 'discovery', mapped: false };
}

function mapScope(raw: string): { scope: Scope; mapped: boolean } {
  const value = raw.trim().toLowerCase();
  if (value === 'project' || value === '') return { scope: 'project', mapped: value !== '' };
  if (value === 'team') return { scope: 'team', mapped: true };
  if (value === 'global') return { scope: 'global', mapped: true };
  if (value === 'personal' || value === 'private') return { scope: 'private', mapped: true };
  if (value === 'org' || value === 'organization') return { scope: 'team', mapped: false };
  return { scope: 'project', mapped: false };
}

function mapRelationKind(raw: string): { relation: RelationKind; mapped: boolean } {
  const value = raw.trim().toLowerCase();
  if ((RELATION_KINDS as readonly string[]).includes(value)) {
    return { relation: value as RelationKind, mapped: true };
  }
  if (value === 'superseded_by') return { relation: 'supersedes', mapped: false };
  if (value === 'conflict' || value === 'contradicts') return { relation: 'conflicts_with', mapped: false };
  if (value === 'duplicate' || value === 'same') return { relation: 'related', mapped: false };
  return { relation: 'related', mapped: false };
}

function sanitizeTopicKey(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const normalised = raw.trim().toLowerCase();
  if (normalised.length === 0 || normalised.length > 100) return null;
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)?$/.test(normalised)) return null;
  return normalised;
}

export function parseEngramExport(raw: unknown): EngramExport {
  let value: unknown = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value) as unknown;
    } catch {
      throw new MemoriumError(
        'import_failed',
        'Engram export is not valid JSON.',
        'Use the JSON file produced by "engram export" (never the internal SQLite database).',
      );
    }
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new MemoriumError(
      'import_failed',
      'Engram export must be a JSON object.',
      'Use the JSON file produced by "engram export".',
    );
  }
  const record = value as Record<string, unknown>;
  const version = typeof record.version === 'string' ? record.version : null;
  if (!version || !(ENGRAM_EXPORT_VERSIONS as readonly string[]).includes(version)) {
    throw new MemoriumError(
      'unsupported_version',
      'Unsupported Engram export version.',
      `Supported versions: ${ENGRAM_EXPORT_VERSIONS.join(', ')}. Export again with a supported Engram CLI.`,
      { version, supported_versions: [...ENGRAM_EXPORT_VERSIONS] },
    );
  }
  const parsed = EngramExportSchema.safeParse(value);
  if (!parsed.success) {
    throw new MemoriumError(
      'import_failed',
      'Engram export does not match the expected schema.',
      'Use the official "engram export" JSON; Memorium never reads Engram internal SQLite files.',
      {
        version,
        issues: parsed.error.issues.slice(0, 20).map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      },
    );
  }
  return parsed.data;
}

export interface EngramCounts {
  projects: number;
  sessions: number;
  session_summaries: number;
  observations: number;
  observation_versions_synthesized: number;
  relations: number;
  prompts: number;
  skipped_private: number;
  skipped_deleted: number;
  skipped_prompts: number;
  skipped_dangling_relations: number;
  skipped_existing: number;
  skipped_prompt_tombstones: number;
}

export interface EngramDiscrepancy {
  kind: string;
  ref: string;
  detail: string;
}

export interface EngramMigrationReport {
  ok: true;
  mode: 'shadow' | 'apply';
  shadow: boolean;
  batch_id: string;
  legacy_source: 'engram';
  source_version: string;
  source_checksum: string;
  source_counts: {
    sessions: number;
    observations: number;
    prompts: number;
    relations: number;
    prompt_tombstones: number;
  };
  counts: EngramCounts;
  discrepancies: EngramDiscrepancy[];
  warnings: string[];
  rollback: { available: boolean; batch_id: string; source_untouched: true };
  source_modified: false;
  target_modified: boolean;
  shadow_dir?: string;
}

interface ImportIntoOptions {
  repo: MemoryRepository;
  workspaceId: string;
  parsed: EngramExport;
  shadow: boolean;
  includePrompts: boolean;
  includePrivate: boolean;
  actualMode: 'shadow' | 'apply';
  now: string;
  actorId?: string | null;
}

interface ImportIntoResult {
  batch_id: string;
  counts: EngramCounts;
  discrepancies: EngramDiscrepancy[];
  warnings: string[];
}

function importEngramIntoRepo(options: ImportIntoOptions): ImportIntoResult {
  const { repo, workspaceId, parsed, shadow, includePrompts, includePrivate, now } = options;
  const db = repo.database();
  const targetWorkspace = repo.getWorkspaceById(workspaceId);
  const settings = resolveSettings(targetWorkspace?.settings_json, targetWorkspace?.kind);
  const discrepancies: EngramDiscrepancy[] = [];
  const warnings: string[] = [];
  const counts: EngramCounts = {
    projects: 0,
    sessions: 0,
    session_summaries: 0,
    observations: 0,
    observation_versions_synthesized: 0,
    relations: 0,
    prompts: 0,
    skipped_private: 0,
    skipped_deleted: 0,
    skipped_prompts: 0,
    skipped_dangling_relations: 0,
    skipped_existing: 0,
    skipped_prompt_tombstones: parsed.prompt_tombstones.length,
  };
  const insertedItems: Array<{ entity: string; entity_id: string }> = [];
  const maxTitleBytes = settings.max_title_bytes;
  const maxContentBytes = settings.max_observation_bytes;

  const actor = (() => {
    const existing = repo.getActorByKey(workspaceId, ENGRAM_ACTOR_KEY);
    if (existing) return existing;
    const row = {
      id: deterministicId('act', `engram-actor:${workspaceId}`),
      workspace_id: workspaceId,
      kind: 'user' as const,
      display_name: 'Engram Import',
      actor_key: ENGRAM_ACTOR_KEY,
      created_at: now,
    };
    repo.insertActor(row);
    insertedItems.push({ entity: 'actor', entity_id: row.id });
    return row;
  })();

  const projectMap = new Map<string, string | null>();
  const ensureProjectByName = (raw: string | null | undefined): string | null => {
    if (!raw || raw.trim().length === 0) return null;
    const canonical = normalizeProjectName(raw) || 'default';
    if (projectMap.has(canonical)) return projectMap.get(canonical) ?? null;
    const existing = repo.getProjectByCanonicalName(workspaceId, canonical);
    if (existing) {
      projectMap.set(canonical, existing.id);
      return existing.id;
    }
    const id = deterministicId('prj', `engram-project:${workspaceId}:${canonical}`);
    repo.insertProject({
      id,
      workspace_id: workspaceId,
      canonical_name: canonical,
      created_at: now,
      archived_at: null,
    });
    insertedItems.push({ entity: 'project', entity_id: id });
    projectMap.set(canonical, id);
    counts.projects += 1;
    return id;
  };

  const sessionIdBySource = new Map<string, string | null>();
  const insertSessionSummary = (
    sourceSession: z.infer<typeof EngramSessionSchema>,
    sessionId: string | null,
    projectId: string | null,
    summary: string,
  ): string | null => {
    if (!projectId || summary.trim().length === 0) return null;
    const summaryId = deterministicId('obs', `engram-session-summary:${workspaceId}:${sourceSession.id}`);
    if (repo.getObservation(workspaceId, summaryId)) return summaryId;
    const title = truncateUtf8(`Session summary: ${sourceSession.id}`, maxTitleBytes).value;
    const content = truncateUtf8(summary, maxContentBytes).value;
    repo.insertObservation({
      id: summaryId,
      workspace_id: workspaceId,
      project_id: projectId,
      session_id: sessionId,
      type: 'session_summary',
      title,
      content,
      content_hash: contentHash(content),
      norm_hash: normHash(title, content),
      topic_key: null,
      scope: 'project',
      status: 'approved',
      author_id: actor.id,
      origin: 'import',
      language: null,
      revision: 1,
      revision_count: 1,
      duplicate_count: 0,
      last_seen_at: sourceSession.ended_at ?? sourceSession.started_at,
      pinned_local: 0,
      pinned_at: null,
      pinned_by: null,
      review_after: null,
      last_confirmed_at: sourceSession.ended_at ?? sourceSession.started_at,
      created_at: sourceSession.started_at,
      updated_at: sourceSession.ended_at ?? sourceSession.started_at,
      deleted_at: null,
      tags: '',
      truncation_json: JSON.stringify({ synthesized: 'session_summary' }),
    });
    insertedItems.push({ entity: 'observation', entity_id: summaryId });
    counts.session_summaries += 1;
    return summaryId;
  };

  const batchId = newId('batch');
  try {
    repo.transaction(() => {
      // 1. Sessions (and projects inferred from them).
      for (const sourceSession of parsed.sessions) {
        const projectId = ensureProjectByName(sourceSession.project);
        const sessionId = deterministicId('ses', `engram-session:${workspaceId}:${sourceSession.id}`);
        if (repo.getSession(workspaceId, sessionId)) {
          sessionIdBySource.set(sourceSession.id, sessionId);
          counts.skipped_existing += 1;
          continue;
        }
        const endedAt = sourceSession.ended_at ?? null;
        repo.insertSession({
          id: sessionId,
          workspace_id: workspaceId,
          project_id: projectId,
          host: null,
          agent: 'engram',
          directory: sourceSession.directory ?? null,
          started_at: sourceSession.started_at,
          ended_at: endedAt,
          summary_observation_id: null,
          status: endedAt ? 'ended' : 'active',
          runtime_lease_expires_at: null,
        });
        insertedItems.push({ entity: 'session', entity_id: sessionId });
        sessionIdBySource.set(sourceSession.id, sessionId);
        counts.sessions += 1;
        const summaryId = insertSessionSummary(
          sourceSession,
          sessionId,
          projectId,
          sourceSession.summary ?? '',
        );
        if (summaryId) {
          const sessionRow = repo.getSession(workspaceId, sessionId);
          if (sessionRow) {
            repo.updateSession({ ...sessionRow, summary_observation_id: summaryId });
          }
        }
        if (sourceSession.summary && !summaryId) {
          discrepancies.push({
            kind: 'session_summary_without_project',
            ref: sourceSession.id,
            detail: 'Session had a summary but no project; summary was skipped.',
          });
        }
      }

      // 2. Observations.
      const observationIdBySyncId = new Map<string, string>();
      for (const source of parsed.observations) {
        const entityId = deterministicId('obs', `engram-observation:${workspaceId}:${source.sync_id}`);
        observationIdBySyncId.set(source.sync_id, entityId);
        if (!source.sync_id || source.sync_id.trim().length === 0) {
          discrepancies.push({ kind: 'missing_sync_id', ref: String(source.id), detail: 'Observation without sync_id skipped.' });
          continue;
        }
        if (source.deleted_at) {
          counts.skipped_deleted += 1;
          discrepancies.push({ kind: 'deleted_observation', ref: source.sync_id, detail: 'Deleted Engram observation skipped (tombstones are not imported as live memories).' });
          continue;
        }
        const mappedScope = mapScope(source.scope ?? 'project');
        if (mappedScope.scope === 'private' && !includePrivate) {
          counts.skipped_private += 1;
          continue;
        }
        if (!mappedScope.mapped) {
          discrepancies.push({ kind: 'scope_mapped', ref: source.sync_id, detail: `Scope "${source.scope ?? ''}" mapped to ${mappedScope.scope}.` });
        }
        const projectId = ensureProjectByName(source.project ?? '');
        if (!projectId) {
          discrepancies.push({ kind: 'missing_project', ref: source.sync_id, detail: 'Observation without a project could not be mapped and was skipped.' });
          continue;
        }
        if (repo.getObservation(workspaceId, entityId)) {
          counts.skipped_existing += 1;
          continue;
        }
        const mappedType = mapObservationType(source.type);
        if (!mappedType.mapped) {
          discrepancies.push({ kind: 'type_mapped', ref: source.sync_id, detail: `Type "${source.type}" mapped to ${mappedType.type}.` });
        }
        let topicKey = sanitizeTopicKey(source.topic_key);
        if (source.topic_key && topicKey === null) {
          discrepancies.push({ kind: 'invalid_topic_key', ref: source.sync_id, detail: 'Engram topic_key does not match Memorium format; imported without topic_key.' });
        }
        if (topicKey) {
          const collision = repo.findLivingByTopicKey(workspaceId, projectId, mappedScope.scope, topicKey);
          if (collision) {
            discrepancies.push({ kind: 'topic_key_collision', ref: source.sync_id, detail: `topic_key "${topicKey}" already exists (${collision.id}); imported without topic_key to avoid conflict.` });
            topicKey = null;
          }
        }
        const title = truncateUtf8(source.title, maxTitleBytes).value;
        const content = truncateUtf8(redactText(source.content).value, maxContentBytes).value;
        if (title !== source.title || content !== source.content) {
          discrepancies.push({ kind: 'content_truncated_or_redacted', ref: source.sync_id, detail: 'Title/content was redacted or truncated to workspace limits.' });
        }
        const revisionCount = Math.max(1, source.revision_count ?? 1);
        const sessionId = source.session_id ? sessionIdBySource.get(source.session_id) ?? null : null;
        repo.insertObservation({
          id: entityId,
          workspace_id: workspaceId,
          project_id: projectId,
          session_id: sessionId,
          type: mappedType.type,
          title,
          content,
          content_hash: contentHash(content),
          norm_hash: normHash(title, content),
          topic_key: topicKey,
          scope: mappedScope.scope,
          status: 'approved',
          author_id: actor.id,
          origin: 'import',
          language: null,
          revision: revisionCount,
          revision_count: revisionCount,
          duplicate_count: source.duplicate_count ?? 0,
          last_seen_at: source.last_seen_at ?? source.updated_at,
          pinned_local: source.pinned ? 1 : 0,
          pinned_at: null,
          pinned_by: null,
          review_after: source.review_after ?? null,
          last_confirmed_at: source.updated_at,
          created_at: source.created_at,
          updated_at: source.updated_at,
          deleted_at: null,
          tags: '',
          truncation_json: JSON.stringify({ source: 'engram' }),
        });
        insertedItems.push({ entity: 'observation', entity_id: entityId });
        counts.observations += 1;
        if (revisionCount > 1) {
          const synthesizedRevision = Math.max(1, revisionCount - 1);
          repo.insertObservationVersion({
            observation_id: entityId,
            revision: synthesizedRevision,
            title,
            content,
            changed_by: actor.id,
            change_reason: 'synthesized from Engram revision_count (history not present in export)',
            created_at: source.created_at,
          });
          counts.observation_versions_synthesized += 1;
          discrepancies.push({
            kind: 'synthesized_version',
            ref: source.sync_id,
            detail: `revision_count=${revisionCount}; history was not exported, so revision ${synthesizedRevision} is synthesized from current content.`,
          });
        }
      }

      // 3. Prompts (opt-in only; excluded by default).
      if (includePrompts) {
        for (const source of parsed.prompts) {
          const promptId = deterministicId('prm', `engram-prompt:${workspaceId}:${source.sync_id}`);
          const existing = db.get('SELECT id FROM prompts WHERE id = ?', promptId);
          if (existing) {
            counts.skipped_existing += 1;
            continue;
          }
          const projectId = ensureProjectByName(source.project ?? '');
          const sessionId = source.session_id ? sessionIdBySource.get(source.session_id) ?? null : null;
          const content = truncateUtf8(redactText(source.content).value, settings.max_prompt_bytes).value;
          repo.insertPrompt({
            id: promptId,
            workspace_id: workspaceId,
            project_id: projectId,
            session_id: sessionId,
            content,
            content_hash: contentHash(content),
            inbox_key: source.source_inbox_id ?? null,
            created_at: source.created_at,
            deleted_at: null,
          });
          insertedItems.push({ entity: 'prompt', entity_id: promptId });
          counts.prompts += 1;
        }
      } else {
        counts.skipped_prompts = parsed.prompts.length;
      }

      // 4. Relations.
      for (const source of parsed.relations) {
        const relationId = deterministicId('rel', `engram-relation:${workspaceId}:${source.sync_id}`);
        if (repo.getRelation(workspaceId, relationId)) {
          counts.skipped_existing += 1;
          continue;
        }
        const sourceObservationId = observationIdBySyncId.get(source.source_id);
        const targetObservationId = observationIdBySyncId.get(source.target_id);
        const sourceExists = sourceObservationId ? repo.getObservation(workspaceId, sourceObservationId) : null;
        const targetExists = targetObservationId ? repo.getObservation(workspaceId, targetObservationId) : null;
        if (!sourceObservationId || !targetObservationId || !sourceExists || !targetExists) {
          counts.skipped_dangling_relations += 1;
          discrepancies.push({
            kind: 'dangling_relation',
            ref: source.sync_id,
            detail: 'Relation endpoint was not imported (deleted, private, or missing); relation skipped.',
          });
          continue;
        }
        const mapped = mapRelationKind(source.relation);
        if (!mapped.mapped) {
          discrepancies.push({ kind: 'relation_mapped', ref: source.sync_id, detail: `Relation "${source.relation}" mapped to ${mapped.relation}.` });
        }
        const judgmentStatus = (source.judgment_status ?? 'pending').trim().toLowerCase();
        if (judgmentStatus === 'orphaned') {
          discrepancies.push({ kind: 'orphaned_relation', ref: source.sync_id, detail: 'Orphaned Engram relation imported as pending related relation.' });
        }
        const reason = source.reason ? truncateUtf8(redactText(source.reason).value, 4_096).value : null;
        const evidence = source.evidence ? truncateUtf8(redactText(source.evidence).value, 4_096).value : null;
        repo.insertRelation({
          id: relationId,
          workspace_id: workspaceId,
          source_observation_id: sourceObservationId,
          target_observation_id: targetObservationId,
          relation: mapped.relation,
          status: judgmentStatus === 'pending' || judgmentStatus === 'orphaned' ? 'pending' : 'judged',
          confidence: source.confidence ?? null,
          reason,
          evidence,
          marked_by: actor.id,
          created_at: source.created_at,
          updated_at: source.updated_at,
          judgment_id: deterministicId('jdg', `engram-relation:${source.sync_id}`),
          detection_source: 'engram_import',
          score: source.confidence ?? null,
        });
        insertedItems.push({ entity: 'relation', entity_id: relationId });
        counts.relations += 1;
      }

      const sourceCounts = {
        sessions: parsed.sessions.length,
        observations: parsed.observations.length,
        prompts: parsed.prompts.length,
        relations: parsed.relations.length,
        prompt_tombstones: parsed.prompt_tombstones.length,
      };
      const checksum = `sha256:${sha256Hex(JSON.stringify(parsed))}`;
      db.run(
        `INSERT INTO import_batches
          (id, workspace_id, kind, legacy_source, source_version, checksum, shadow, status, counts_json, report_json, created_at, completed_at, rolled_back_at)
         VALUES (?, ?, 'engram', 'engram', ?, ?, ?, 'completed', ?, ?, ?, ?, NULL)`,
        batchId,
        workspaceId,
        parsed.version,
        checksum,
        shadow ? 1 : 0,
        JSON.stringify(counts),
        JSON.stringify({
          source_counts: sourceCounts,
          discrepancies: discrepancies.slice(0, 100),
          warnings: warnings.slice(0, 50),
          actual_mode: options.actualMode,
        }),
        now,
        now,
      );
      for (const item of insertedItems) {
        db.run(
          `INSERT OR IGNORE INTO import_batch_items (batch_id, entity, entity_id, action, previous_json, created_at)
           VALUES (?, ?, ?, 'inserted', NULL, ?)`,
          batchId,
          item.entity,
          item.entity_id,
          now,
        );
      }
      appendAuditEntry(
        repo,
        {
          workspaceId,
          actorId: options.actorId ?? actor.id,
          action: 'migration.engram',
          entityType: 'import_batch',
          entityId: batchId,
          payload: {
            shadow,
            actual_mode: options.actualMode,
            source_version: parsed.version,
            counts,
            include_prompts: includePrompts,
            include_private: includePrivate,
            discrepancies: discrepancies.length,
          },
          ts: now,
        },
        now,
      );
      if (includePrompts) {
        appendAuditEntry(
          repo,
          {
            workspaceId,
            actorId: options.actorId ?? actor.id,
            action: 'migration.include_prompts',
            entityType: 'import_batch',
            entityId: batchId,
            payload: { prompts: counts.prompts, source: 'engram' },
            ts: now,
          },
          now,
        );
      }
      if (includePrivate) {
        appendAuditEntry(
          repo,
          {
            workspaceId,
            actorId: options.actorId ?? actor.id,
            action: 'migration.include_private',
            entityType: 'import_batch',
            entityId: batchId,
            payload: { skipped_private: counts.skipped_private, source: 'engram' },
            ts: now,
          },
          now,
        );
      }
      repo.insertLedgerEvent({
        id: newId('ledger'),
        ts: now,
        workspace_id: workspaceId,
        project_id: null,
        session_id: null,
        actor_id: options.actorId ?? actor.id,
        host: null,
        event_type: 'migration',
        entity_type: 'import_batch',
        entity_id: batchId,
        query_hash: null,
        trigger: 'engram',
        latency_ms: 0,
        tokens_estimate: null,
        metadata_json: JSON.stringify({
          legacy_source: 'engram',
          source_version: parsed.version,
          shadow,
          counts,
          discrepancies: discrepancies.length,
        }),
      });
    });
  } catch (error) {
    if (error instanceof MemoriumError) throw error;
    throw new MemoriumError(
      'import_failed',
      'Engram migration failed while writing data; the transaction was rolled back.',
      'Run with --shadow first, check discrepancies, and retry on a clean target or after rollback.',
      { reason: error instanceof Error ? error.message.slice(0, 200) : 'database_error' },
    );
  }
  return { batch_id: batchId, counts, discrepancies, warnings };
}

export interface EngramMigrateOptions {
  input: unknown;
  mode?: 'shadow' | 'apply';
  dataDir?: string;
  workspaceSlug?: string;
  confirm?: boolean;
  shadowDir?: string;
  includePrompts?: boolean;
  includePrivate?: boolean;
  actorId?: string | null;
  now?: string;
  repository?: MemoryRepository;
  workspaceId?: string;
}

function resolveWorkspaceForMigration(
  repo: MemoryRepository,
  workspaceId: string | undefined,
  workspaceSlug: string | undefined,
  now: string,
): { workspaceId: string; slug: string } {
  if (workspaceId) {
    const found = repo.getWorkspaceById(workspaceId);
    if (!found) throw new MemoriumError('not_found', 'Workspace not found.', 'Check the workspace identifier.');
    return { workspaceId: found.id, slug: found.slug };
  }
  if (workspaceSlug) {
    const bySlug = repo.getWorkspaceBySlug(workspaceSlug);
    if (bySlug) return { workspaceId: bySlug.id, slug: bySlug.slug };
    const id = newId('workspace');
    repo.insertWorkspace({
      id,
      slug: workspaceSlug,
      name: workspaceSlug,
      kind: 'team',
      settings_json: '{}',
      created_at: now,
      updated_at: now,
    });
    repo.getOrCreateDefaultActor(id, now);
    return { workspaceId: id, slug: workspaceSlug };
  }
  const slug = 'engram-shadow';
  const existing = repo.getWorkspaceBySlug(slug);
  if (existing) return { workspaceId: existing.id, slug };
  const workspace = repo.getOrCreateDefaultWorkspace(now);
  return { workspaceId: workspace.id, slug: workspace.slug };
}

export function migrateEngram(options: EngramMigrateOptions): EngramMigrationReport {
  const mode = options.mode ?? 'shadow';
  const now = options.now ?? new Date().toISOString();
  const parsed = parseEngramExport(options.input);
  const includePrompts = options.includePrompts === true;
  const includePrivate = options.includePrivate === true;

  if (mode === 'apply' && options.confirm !== true) {
    throw new MemoriumError(
      'invalid_argument',
      'Applying an Engram migration requires explicit confirmation.',
      'Run in shadow mode first, review the report, then repeat with --apply --confirm.',
      { mode: 'apply', confirmation_required: true },
    );
  }

  if (mode === 'shadow') {
    let shadowRoot: string;
    let keepShadow = false;
    if (options.shadowDir) {
      shadowRoot = path.resolve(options.shadowDir);
      fs.mkdirSync(shadowRoot, { recursive: true });
      keepShadow = true;
    } else {
      shadowRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'memorium-engram-shadow-'));
    }
    const dbPath = path.join(shadowRoot, 'memorium.db');
    let repo: SqliteRepository;
    let db: SqliteDatabase | undefined;
    try {
      db = new SqliteDatabase(dbPath);
      repo = new SqliteRepository(db);
      const target = resolveWorkspaceForMigration(repo, undefined, options.workspaceSlug ?? 'engram-shadow', now);
      const result = importEngramIntoRepo({
        repo,
        workspaceId: target.workspaceId,
        parsed,
        shadow: true,
        includePrompts,
        includePrivate,
        actualMode: 'shadow',
        now,
        actorId: options.actorId ?? null,
      });
      const report: EngramMigrationReport = {
        ok: true,
        mode: 'shadow',
        shadow: true,
        batch_id: result.batch_id,
        legacy_source: 'engram',
        source_version: parsed.version,
        source_checksum: `sha256:${sha256Hex(JSON.stringify(parsed))}`,
        source_counts: {
          sessions: parsed.sessions.length,
          observations: parsed.observations.length,
          prompts: parsed.prompts.length,
          relations: parsed.relations.length,
          prompt_tombstones: parsed.prompt_tombstones.length,
        },
        counts: result.counts,
        discrepancies: result.discrepancies,
        warnings: result.warnings,
        rollback: { available: false, batch_id: result.batch_id, source_untouched: true },
        source_modified: false,
        target_modified: false,
        ...(options.shadowDir ? { shadow_dir: shadowRoot } : {}),
      };
      return report;
    } finally {
      db?.close();
      if (!keepShadow) {
        try {
          fs.rmSync(shadowRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
        } catch {
          // Temp cleanup is best effort.
        }
      }
    }
  }

  // apply mode: explicit confirmation required above.
  let repo: MemoryRepository;
  let close: (() => void) | null = null;
  if (options.repository) {
    repo = options.repository;
  } else {
    if (!options.dataDir) {
      throw new MemoriumError(
        'invalid_argument',
        'Applying an Engram migration requires --data-dir or an existing Memorium installation.',
        'Pass --data-dir <dir> or configure MEMORIUM_DATA_DIR.',
      );
    }
    fs.mkdirSync(options.dataDir, { recursive: true, mode: 0o700 });
    const db = new SqliteDatabase(path.join(options.dataDir, 'memorium.db'));
    const sqliteRepo = new SqliteRepository(db);
    repo = sqliteRepo;
    close = () => db.close();
  }
  try {
    const target = resolveWorkspaceForMigration(repo, options.workspaceId, options.workspaceSlug, now);
    const result = importEngramIntoRepo({
      repo,
      workspaceId: target.workspaceId,
      parsed,
      shadow: false,
      includePrompts,
      includePrivate,
      actualMode: 'apply',
      now,
      actorId: options.actorId ?? null,
    });
    return {
      ok: true,
      mode: 'apply',
      shadow: false,
      batch_id: result.batch_id,
      legacy_source: 'engram',
      source_version: parsed.version,
      source_checksum: `sha256:${sha256Hex(JSON.stringify(parsed))}`,
      source_counts: {
        sessions: parsed.sessions.length,
        observations: parsed.observations.length,
        prompts: parsed.prompts.length,
        relations: parsed.relations.length,
        prompt_tombstones: parsed.prompt_tombstones.length,
      },
      counts: result.counts,
      discrepancies: result.discrepancies,
      warnings: result.warnings,
      rollback: { available: true, batch_id: result.batch_id, source_untouched: true },
      source_modified: false,
      target_modified: true,
    };
  } finally {
    close?.();
  }
}

export interface ImportBatchView {
  id: string;
  workspace_id: string;
  kind: string;
  legacy_source: string | null;
  source_version: string | null;
  checksum: string | null;
  shadow: boolean;
  status: string;
  counts: Record<string, unknown>;
  report: Record<string, unknown>;
  created_at: string;
  completed_at: string | null;
  rolled_back_at: string | null;
}

function mapBatchRow(row: Record<string, unknown>): ImportBatchView {
  const parse = (value: unknown): Record<string, unknown> => {
    if (typeof value !== 'string') return {};
    try {
      const parsed: unknown = JSON.parse(value);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  };
  return {
    id: String(row.id),
    workspace_id: String(row.workspace_id),
    kind: String(row.kind),
    legacy_source: row.legacy_source == null ? null : String(row.legacy_source),
    source_version: row.source_version == null ? null : String(row.source_version),
    checksum: row.checksum == null ? null : String(row.checksum),
    shadow: Number(row.shadow) === 1,
    status: String(row.status),
    counts: parse(row.counts_json),
    report: parse(row.report_json),
    created_at: String(row.created_at),
    completed_at: row.completed_at == null ? null : String(row.completed_at),
    rolled_back_at: row.rolled_back_at == null ? null : String(row.rolled_back_at),
  };
}

export function listImportBatches(
  repo: MemoryRepository,
  workspaceId?: string,
  limit = 100,
): ImportBatchView[] {
  const db = repo.database();
  const rows = workspaceId
    ? db.all(
        'SELECT * FROM import_batches WHERE workspace_id = ? ORDER BY created_at DESC, id DESC LIMIT ?',
        workspaceId,
        Math.min(Math.max(limit, 1), 500),
      )
    : db.all(
        'SELECT * FROM import_batches ORDER BY created_at DESC, id DESC LIMIT ?',
        Math.min(Math.max(limit, 1), 500),
      );
  return rows.map(mapBatchRow);
}

export function getImportBatch(repo: MemoryRepository, batchId: string): ImportBatchView | null {
  const row = repo.database().get('SELECT * FROM import_batches WHERE id = ?', batchId);
  return row ? mapBatchRow(row) : null;
}

export interface RollbackImportOptions {
  repo: MemoryRepository;
  batchId: string;
  actorId?: string | null;
  now?: string;
}

export interface RollbackImportResult {
  ok: true;
  batch_id: string;
  status: 'rolled_back';
  deleted: Record<string, number>;
  total_deleted: number;
  source_untouched: true;
}

export function rollbackImportBatch(options: RollbackImportOptions): RollbackImportResult {
  const repo = options.repo;
  const db = repo.database();
  const now = options.now ?? new Date().toISOString();
  const batch = getImportBatch(repo, options.batchId);
  if (!batch) {
    throw new MemoriumError('not_found', 'Import batch not found.', 'List batches with "memorium migrate batches".', { batch_id: options.batchId });
  }
  if (batch.shadow) {
    throw new MemoriumError(
      'invalid_argument',
      'Shadow batches are temporary and cannot be rolled back from the target database.',
      'Run the import with --apply --confirm first if you need a rollbackable batch.',
      { batch_id: batch.id, shadow: true },
    );
  }
  if (batch.status !== 'completed') {
    throw new MemoriumError(
      'sync_conflict',
      `Import batch status is "${batch.status}" and cannot be rolled back again.`,
      'Only completed batches can be rolled back once.',
      { batch_id: batch.id, status: batch.status },
    );
  }
  if (batch.kind !== 'engram') {
    throw new MemoriumError(
      'invalid_argument',
      'Rollback is currently supported only for Engram migration batches.',
      'Engram batches track every inserted entity in import_batch_items; export batches are atomic imports.',
      { batch_id: batch.id, kind: batch.kind },
    );
  }
  const deleted: Record<string, number> = {};
  repo.transaction(() => {
    const items = db.all('SELECT entity, entity_id FROM import_batch_items WHERE batch_id = ?', batch.id);
    const byEntity = new Map<string, string[]>();
    for (const item of items) {
      const entity = String(item.entity);
      const list = byEntity.get(entity) ?? [];
      list.push(String(item.entity_id));
      byEntity.set(entity, list);
    }
    const order = ['relation', 'prompt', 'observation', 'session', 'project', 'actor'];
    const tables: Record<string, string> = {
      relation: 'relations',
      prompt: 'prompts',
      observation: 'observations',
      session: 'sessions',
      project: 'projects',
      actor: 'actors',
    };
    for (const entity of order) {
      const ids = byEntity.get(entity) ?? [];
      const table = tables[entity];
      if (!table || ids.length === 0) continue;
      let count = 0;
      for (const id of ids) {
        const result = db.run(
          entity === 'actor' ? `DELETE FROM ${table} WHERE id = ?` : `DELETE FROM ${table} WHERE id = ? AND workspace_id = ?`,
          ...(entity === 'actor' ? [id] : [id, batch.workspace_id]),
        );
        count += Number(result.changes ?? 0);
      }
      deleted[entity] = count;
    }
    db.run(
      "UPDATE import_batches SET status = 'rolled_back', rolled_back_at = ? WHERE id = ?",
      now,
      batch.id,
    );
    appendAuditEntry(
      repo,
      {
        workspaceId: batch.workspace_id,
        actorId: options.actorId ?? null,
        action: 'migration.rollback',
        entityType: 'import_batch',
        entityId: batch.id,
        payload: {
          legacy_source: batch.legacy_source,
          deleted,
          source_untouched: true,
        },
        ts: now,
      },
      now,
    );
    repo.insertLedgerEvent({
      id: newId('ledger'),
      ts: now,
      workspace_id: batch.workspace_id,
      project_id: null,
      session_id: null,
      actor_id: options.actorId ?? null,
      host: null,
      event_type: 'migration',
      entity_type: 'import_batch',
      entity_id: batch.id,
      query_hash: null,
      trigger: 'rollback',
      latency_ms: 0,
      tokens_estimate: null,
      metadata_json: JSON.stringify({ legacy_source: batch.legacy_source, deleted }),
    });
  });
  const total = Object.values(deleted).reduce((sum, value) => sum + value, 0);
  return {
    ok: true,
    batch_id: batch.id,
    status: 'rolled_back',
    deleted,
    total_deleted: total,
    source_untouched: true,
  };
}
