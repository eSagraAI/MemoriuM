import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { z } from 'zod';
import { appendAuditEntry } from './audit.js';
import { ensurePendingApproval } from './approval-utils.js';
import type { Settings } from './config.js';
import { resolveSettings } from './config.js';
import { MemoriumError } from './errors.js';
import { newId } from './ids.js';
import { scanPrivacyText, privacyBlockedError } from './privacy.js';
import { normalizeProjectName } from './project.js';
import { assertJsonDepth } from './security.js';
import {
  contentHash,
  normHash,
  redactText,
  sha256Hex,
  truncateUtf8,
} from './redact.js';
import type { MemoryRepository } from './repository.js';
import type {
  ObservationRow,
  ObservationType,
  Scope,
  SkillRow,
} from './types.js';
import {
  OBSERVATION_STATUSES,
  OBSERVATION_TYPES,
  ORIGINS,
  SCOPES,
  SKILL_STATUSES,
} from './types.js';

export const SYNC_SCHEMA_VERSION = 1;
export const SYNC_DIR_NAME = '.memorium-sync';
export const SYNC_MANIFEST_FORMAT = 'memorium.sync.manifest';
export const SYNC_MAX_CHUNK_COMPRESSED_BYTES = 4 * 1024 * 1024;
export const SYNC_MAX_CHUNK_UNCOMPRESSED_BYTES = 8 * 1024 * 1024;
export const SYNC_MAX_MANIFEST_BYTES = 1024 * 1024;
export const SYNC_MAX_MANIFEST_ENTRIES = 10_000;
export const SYNC_MAX_MUTATIONS_PER_CHUNK = 500;
export const SYNC_QUEUE_MAX_ATTEMPTS = 8;
const SYNC_BACKOFF_BASE_MS = 2_000;
const SYNC_BACKOFF_MAX_MS = 300_000;

export const SYNC_ENTITIES = [
  'observation',
  'skill',
  'project_context',
  'decision_rule',
  'relation',
  'prompt',
] as const;
export type SyncEntity = (typeof SYNC_ENTITIES)[number];

export const SYNC_OPS = ['upsert', 'delete', 'hard_delete', 'restore'] as const;
export type SyncOp = (typeof SYNC_OPS)[number];

export interface SyncMutation {
  id: string;
  entity: SyncEntity;
  entity_id: string;
  op: SyncOp;
  payload: Record<string, unknown>;
  base_revision: number | null;
  client_ts: string;
}

export interface SyncApplyResult {
  mutation_id: string;
  entity: SyncEntity;
  entity_id: string;
  status: 'applied' | 'duplicate' | 'conflict' | 'rejected';
  server_seq: number | null;
  revision: number | null;
  conflict_id: string | null;
  detail: string;
  restored?: boolean;
}

export interface SyncApplyOptions {
  originNode?: string;
  sharedTransport?: boolean;
  actorId?: string | null;
  force?: boolean;
  record?: boolean;
  /** False for non-approver server roles: approved entries are demoted to draft. */
  canApprove?: boolean;
}

const ObservationSyncPayloadSchema = z.object({
  id: z.string().min(1),
  project: z.string().min(1),
  session_id: z.string().nullable().optional(),
  type: z.enum(OBSERVATION_TYPES),
  title: z.string(),
  content: z.string(),
  topic_key: z.string().nullable().optional(),
  scope: z.enum(SCOPES),
  status: z.enum(OBSERVATION_STATUSES).optional(),
  origin: z.enum(ORIGINS).optional(),
  language: z.string().nullable().optional(),
  revision: z.number().int().min(1).optional(),
  revision_count: z.number().int().min(1).optional(),
  duplicate_count: z.number().int().min(0).optional(),
  last_seen_at: z.string().optional(),
  pinned: z.boolean().optional(),
  pinned_local: z.union([z.boolean(), z.number().int().min(0).max(1)]).optional(),
  pinned_at: z.string().nullable().optional(),
  pinned_by: z.string().nullable().optional(),
  review_after: z.string().nullable().optional(),
  last_confirmed_at: z.string().optional(),
  created_at: z.string().optional(),
  updated_at: z.string().optional(),
  deleted_at: z.string().nullable().optional(),
  tags: z.array(z.string()).optional(),
  author_key: z.string().optional(),
  author_name: z.string().optional(),
  author_kind: z.enum(['user', 'agent', 'service']).optional(),
});

const SkillSyncPayloadSchema = z.object({
  id: z.string().min(1),
  slug: z.string().min(1),
  project: z.string().nullable().optional(),
  name: z.string(),
  summary: z.string().optional(),
  scope: z.enum(SCOPES),
  status: z.enum(SKILL_STATUSES).optional(),
  version: z.number().int().min(1).optional(),
  trigger_text: z.string(),
  steps_json: z.string(),
  checks_json: z.string(),
  why_text: z.string(),
  anti_patterns_json: z.string().optional(),
  references_json: z.string().optional(),
  tags_json: z.string().optional(),
  language: z.string().nullable().optional(),
  approved_at: z.string().nullable().optional(),
  approved_by_key: z.string().nullable().optional(),
  promotion_state: z.string().optional(),
  freshness_json: z.string().optional(),
  created_at: z.string().optional(),
  updated_at: z.string().optional(),
  deleted_at: z.string().nullable().optional(),
  author_key: z.string().optional(),
  author_name: z.string().optional(),
  author_kind: z.enum(['user', 'agent', 'service']).optional(),
});

const ContextSyncPayloadSchema = z.object({
  id: z.string().min(1),
  project: z.string().nullable().optional(),
  name: z.string(),
  version: z.number().int().min(1).optional(),
  goals_json: z.string(),
  conventions_json: z.string(),
  constraints_json: z.string(),
  references_json: z.string(),
  scope: z.enum(SCOPES),
  status: z.string().optional(),
  approved_at: z.string().nullable().optional(),
  created_at: z.string().optional(),
  updated_at: z.string().optional(),
  author_key: z.string().optional(),
  author_name: z.string().optional(),
  author_kind: z.enum(['user', 'agent', 'service']).optional(),
});

const RuleSyncPayloadSchema = z.object({
  id: z.string().min(1),
  project: z.string().nullable().optional(),
  if_text: z.string(),
  if_tags_json: z.string(),
  then_text: z.string(),
  action: z.enum(['apply', 'ask', 'refresh']),
  priority: z.number().int(),
  skill_id: z.string().nullable().optional(),
  status: z.string().optional(),
  approved_at: z.string().nullable().optional(),
  reason: z.string().nullable().optional(),
  created_at: z.string().optional(),
  updated_at: z.string().optional(),
  author_key: z.string().optional(),
  author_name: z.string().optional(),
  author_kind: z.enum(['user', 'agent', 'service']).optional(),
});

const PromptSyncPayloadSchema = z.object({
  id: z.string().min(1),
  project: z.string().nullable().optional(),
  session_id: z.string().nullable().optional(),
  content: z.string(),
  inbox_key: z.string().nullable().optional(),
  created_at: z.string().optional(),
});

export type ObservationSyncPayload = z.infer<typeof ObservationSyncPayloadSchema>;
export type SkillSyncPayload = z.infer<typeof SkillSyncPayloadSchema>;
export type PromptSyncPayload = z.infer<typeof PromptSyncPayloadSchema>;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function intOrNull(value: unknown): number | null {
  if (typeof value === 'number' && Number.isInteger(value)) return value;
  if (value === null || value === undefined) return null;
  return null;
}

function parseJsonObject(raw: unknown): Record<string, unknown> {
  if (typeof raw !== 'string') return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    return asRecord(parsed) ?? {};
  } catch {
    return {};
  }
}

function isoMs(value: string | null | undefined): number {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function sha256Buffer(value: Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}

export function ensureNodeIdentity(repo: MemoryRepository, now = new Date().toISOString()): string {
  const db = repo.database();
  const existing = db.get('SELECT node_id FROM node_identity WHERE id = 1');
  if (existing) return String(existing.node_id);
  const nodeId = newId('node');
  db.run(
    'INSERT OR IGNORE INTO node_identity(id, node_id, created_at) VALUES (1, ?, ?)',
    nodeId,
    now,
  );
  const row = db.get('SELECT node_id FROM node_identity WHERE id = 1');
  return String(row?.node_id ?? nodeId);
}

export function getNodeIdentity(repo: MemoryRepository): string | null {
  const row = repo.database().get('SELECT node_id FROM node_identity WHERE id = 1');
  return row ? String(row.node_id) : null;
}

function targetKeyForGit(dir: string): string {
  return `git:${path.resolve(dir).replace(/\\/g, '/')}`;
}

// ── Payload builders ─────────────────────────────────────────────────────────

export function buildObservationSyncPayload(
  repo: MemoryRepository,
  workspaceId: string,
  row: ObservationRow,
): ObservationSyncPayload {
  const project = repo.getProjectById(row.project_id);
  const author = repo.getActorById(row.author_id);
  const tags = repo
    .database()
    .all(
      'SELECT tag FROM observation_tags WHERE workspace_id = ? AND observation_id = ? ORDER BY tag ASC',
      workspaceId,
      row.id,
    )
    .map((entry) => String(entry.tag));
  return {
    id: row.id,
    project: project?.canonical_name ?? row.project_id,
    session_id: row.session_id,
    type: row.type,
    title: row.title,
    content: row.content,
    topic_key: row.topic_key,
    scope: row.scope,
    status: row.status,
    origin: row.origin,
    language: row.language,
    revision: row.revision,
    revision_count: row.revision_count,
    duplicate_count: row.duplicate_count,
    last_seen_at: row.last_seen_at,
    pinned: row.pinned_local === 1,
    pinned_local: row.pinned_local,
    pinned_at: row.pinned_at,
    pinned_by: row.pinned_by,
    review_after: row.review_after,
    last_confirmed_at: row.last_confirmed_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
    deleted_at: row.deleted_at,
    tags,
    author_key: author?.actor_key ?? 'local-user',
    author_name: author?.display_name ?? 'Local User',
    author_kind: author?.kind ?? 'user',
  };
}

export function buildSkillSyncPayload(
  repo: MemoryRepository,
  workspaceId: string,
  row: SkillRow,
): SkillSyncPayload {
  const project = row.project_id ? repo.getProjectById(row.project_id) : null;
  const author = repo.getActorById(row.author_id);
  const approver = row.approved_by ? repo.getActorById(row.approved_by) : null;
  void workspaceId;
  return {
    id: row.id,
    slug: row.slug,
    project: project?.canonical_name ?? null,
    name: row.name,
    summary: row.summary,
    scope: row.scope,
    status: row.status,
    version: row.version,
    trigger_text: row.trigger_text,
    steps_json: row.steps_json,
    checks_json: row.checks_json,
    why_text: row.why_text,
    anti_patterns_json: row.anti_patterns_json,
    references_json: row.references_json,
    tags_json: row.tags_json,
    language: row.language,
    approved_at: row.approved_at,
    approved_by_key: approver?.actor_key ?? null,
    promotion_state: row.promotion_state,
    freshness_json: row.freshness_json,
    created_at: row.created_at,
    updated_at: row.updated_at,
    deleted_at: row.deleted_at,
    author_key: author?.actor_key ?? 'local-user',
    author_name: author?.display_name ?? 'Local User',
    author_kind: author?.kind ?? 'user',
  };
}

function buildContextPayload(
  repo: MemoryRepository,
  row: {
    id: string;
    project_id: string | null;
    name: string;
    version: number;
    goals_json: string;
    conventions_json: string;
    constraints_json: string;
    references_json: string;
    scope: Scope;
    status: string;
    approved_at: string | null;
    created_at: string;
    updated_at: string;
    author_id: string;
  },
): Record<string, unknown> {
  const project = row.project_id ? repo.getProjectById(row.project_id) : null;
  const author = repo.getActorById(row.author_id);
  return {
    id: row.id,
    project: project?.canonical_name ?? null,
    name: row.name,
    version: row.version,
    goals_json: row.goals_json,
    conventions_json: row.conventions_json,
    constraints_json: row.constraints_json,
    references_json: row.references_json,
    scope: row.scope,
    status: row.status,
    approved_at: row.approved_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
    author_key: author?.actor_key ?? 'local-user',
    author_name: author?.display_name ?? 'Local User',
    author_kind: author?.kind ?? 'user',
  };
}

function buildRulePayload(
  repo: MemoryRepository,
  row: {
    id: string;
    project_id: string | null;
    if_text: string;
    if_tags_json: string;
    then_text: string;
    action: string;
    priority: number;
    skill_id: string | null;
    status: string;
    approved_at: string | null;
    reason: string | null;
    created_at: string;
    updated_at: string;
    author_id: string;
  },
): Record<string, unknown> {
  const project = row.project_id ? repo.getProjectById(row.project_id) : null;
  const author = repo.getActorById(row.author_id);
  return {
    id: row.id,
    project: project?.canonical_name ?? null,
    if_text: row.if_text,
    if_tags_json: row.if_tags_json,
    then_text: row.then_text,
    action: row.action,
    priority: row.priority,
    skill_id: row.skill_id,
    status: row.status,
    approved_at: row.approved_at,
    reason: row.reason,
    created_at: row.created_at,
    updated_at: row.updated_at,
    author_key: author?.actor_key ?? 'local-user',
    author_name: author?.display_name ?? 'Local User',
    author_kind: author?.kind ?? 'user',
  };
}

function mutationIdFor(entity: string, entityId: string, op: string, signature: string): string {
  return `mut_${sha256Hex(`${entity}:${entityId}:${op}:${signature}`).slice(0, 40)}`;
}

function scanPayloadForSecrets(payload: Record<string, unknown>): void {
  const fields: Array<{ field: string; value: string }> = [];
  for (const key of [
    'title',
    'content',
    'name',
    'summary',
    'trigger_text',
    'steps_json',
    'checks_json',
    'why_text',
    'anti_patterns_json',
    'references_json',
    'goals_json',
    'conventions_json',
    'constraints_json',
    'if_text',
    'then_text',
  ]) {
    const value = payload[key];
    if (typeof value === 'string' && value.length > 0) fields.push({ field: key, value });
  }
  if (fields.length === 0) return;
  const scan = scanPrivacyText(fields);
  if (scan.flags.has_secrets || scan.flags.private_tags_removed > 0) {
    throw privacyBlockedError(
      scan,
      'Secrets and <private> blocks never cross a shared sync transport; redact the entry before syncing.',
    );
  }
}

function validateTransportPrivacy(
  payload: Record<string, unknown>,
  settings: Settings,
  sharedTransport: boolean,
  entity: SyncEntity,
): void {
  const scope = str(payload.scope);
  if (scope === 'private' && sharedTransport && !settings.shared_transport_allow_private) {
    throw new MemoriumError(
      'scope_forbidden',
      'Private entries are rejected on shared sync transport by policy.',
      'Private data stays on the device; an owner must explicitly enable shared_transport_allow_private to override.',
      { scope: 'private', entity },
    );
  }
  if (sharedTransport && scope === 'global' && !settings.global_sharing_enabled) {
    throw new MemoriumError(
      'scope_forbidden',
      'Global scope is disabled for this workspace.',
      'An owner must enable global_sharing_enabled before global entries cross sync.',
      { scope: 'global', entity },
    );
  }
  const status = str(payload.status);
  if (
    sharedTransport &&
    entity !== 'prompt' &&
    status === 'draft' &&
    !settings.shared_transport_allow_drafts
  ) {
    throw new MemoriumError(
      'privacy_blocked',
      'Draft entries are rejected on shared sync transport by default.',
      'Approve the entry before syncing; an owner can explicitly enable shared_transport_allow_drafts with audit.',
      { entity, status: 'draft' },
    );
  }
  scanPayloadForSecrets(payload);
}

// ── Mutation normalization ───────────────────────────────────────────────────

export function normalizeSyncMutation(
  raw: unknown,
  options: { now?: string; actorKey?: string; actorName?: string } = {},
): SyncMutation {
  assertJsonDepth(raw);
  const record = asRecord(raw);
  if (!record) {
    throw new MemoriumError('invalid_argument', 'Sync mutation must be an object.', 'Send {id, entity, entity_id, op, payload, base_revision, client_ts}.');
  }
  const now = options.now ?? new Date().toISOString();
  const entityRaw = str(record.entity);
  if (!entityRaw || !(SYNC_ENTITIES as readonly string[]).includes(entityRaw)) {
    throw new MemoriumError('invalid_argument', `Unsupported sync entity "${entityRaw ?? ''}".`, `Use one of: ${SYNC_ENTITIES.join(', ')}.`);
  }
  const entity = entityRaw as SyncEntity;
  const opRaw = str(record.op);
  const op: SyncOp = (SYNC_OPS as readonly string[]).includes(opRaw ?? '')
    ? (opRaw as SyncOp)
    : 'upsert';
  const clientTs =
    str(record.client_ts) ??
    (() => {
      const payload = asRecord(record.payload);
      return str(payload?.updated_at) ?? str(record.updated_at) ?? now;
    })();
  let payload: Record<string, unknown> | null = asRecord(record.payload);
  let entityId = str(record.entity_id) ?? (payload ? str(payload.id) : undefined);

  if (!payload) {
    if (entity === 'observation') {
      const title = str(record.title);
      const content = str(record.content);
      if (title === undefined || content === undefined) {
        throw new MemoriumError('invalid_argument', 'Sync observation mutation requires title and content.', 'Provide the full payload or a legacy flat observation.');
      }
      const id = entityId ?? str(record.id) ?? newId('observation');
      entityId = id;
      payload = {
        id,
        project: str(record.project) ?? str(record.project_id) ?? 'default',
        type: str(record.type) ?? 'discovery',
        title,
        content,
        scope: str(record.scope) ?? 'project',
        status: str(record.status) ?? 'approved',
        origin: str(record.origin) ?? 'agent',
        revision: intOrNull(record.revision) ?? 1,
        created_at: str(record.created_at) ?? clientTs,
        updated_at: str(record.updated_at) ?? clientTs,
        tags: Array.isArray(record.tags) ? record.tags.filter((tag): tag is string => typeof tag === 'string') : [],
        ...(str(record.topic_key) !== undefined ? { topic_key: str(record.topic_key) } : {}),
        ...(record.review_after === null || typeof record.review_after === 'string' ? { review_after: record.review_after } : {}),
        ...(options.actorKey ? { author_key: options.actorKey } : {}),
        ...(options.actorName ? { author_name: options.actorName } : {}),
      };
    } else if (entity === 'skill') {
      entityId = entityId ?? newId('skill');
      payload = { ...record, id: entityId };
      delete payload.entity;
      delete payload.entity_id;
      delete payload.op;
      delete payload.client_ts;
      delete payload.base_revision;
      delete payload.client_request_id;
      delete payload.workspace_id;
    } else {
      if (!entityId) {
        throw new MemoriumError('invalid_argument', 'Sync mutation requires entity_id or payload.id.', 'Send {id, entity, entity_id, op, payload, base_revision, client_ts}.');
      }
      payload = { ...record, id: entityId };
      delete payload.entity;
      delete payload.entity_id;
      delete payload.op;
      delete payload.client_ts;
      delete payload.base_revision;
      delete payload.client_request_id;
      delete payload.workspace_id;
    }
  }
  if (!entityId) {
    entityId = str(payload.id) ?? newId(entity === 'observation' ? 'observation' : entity === 'skill' ? 'skill' : 'relation');
  }
  const mutationId =
    str(record.id) ??
    str(record.client_request_id) ??
    mutationIdFor(entity, entityId, op, JSON.stringify(record));
  return {
    id: mutationId,
    entity,
    entity_id: entityId,
    op,
    payload,
    base_revision: intOrNull(record.base_revision),
    client_ts: clientTs,
  };
}

export function validateSyncPayload(entity: SyncEntity, payload: Record<string, unknown>): Record<string, unknown> {
  if (entity === 'observation') return ObservationSyncPayloadSchema.parse(payload) as Record<string, unknown>;
  if (entity === 'skill') return SkillSyncPayloadSchema.parse(payload) as Record<string, unknown>;
  if (entity === 'project_context') return ContextSyncPayloadSchema.parse(payload) as Record<string, unknown>;
  if (entity === 'decision_rule') return RuleSyncPayloadSchema.parse(payload) as Record<string, unknown>;
  if (entity === 'prompt') return PromptSyncPayloadSchema.parse(payload) as Record<string, unknown>;
  return payload;
}

// ── Low-level sync table helpers ─────────────────────────────────────────────

interface TombstoneRow {
  entity: SyncEntity;
  entity_id: string;
  deleted_at: string;
  hard_delete: number;
  revision: number | null;
  server_seq: number;
  payload_json: string;
}

function getTombstone(
  repo: MemoryRepository,
  workspaceId: string,
  entity: string,
  entityId: string,
): TombstoneRow | null {
  const row = repo
    .database()
    .get(
      'SELECT entity, entity_id, deleted_at, hard_delete, revision, server_seq, payload_json FROM sync_tombstones WHERE workspace_id = ? AND entity = ? AND entity_id = ?',
      workspaceId,
      entity,
      entityId,
    );
  if (!row) return null;
  return {
    entity: String(row.entity) as SyncEntity,
    entity_id: String(row.entity_id),
    deleted_at: String(row.deleted_at),
    hard_delete: Number(row.hard_delete),
    revision: row.revision === null ? null : Number(row.revision),
    server_seq: Number(row.server_seq ?? 0),
    payload_json: String(row.payload_json ?? '{}'),
  };
}

function nextServerSeq(repo: MemoryRepository, workspaceId: string): number {
  const row = repo
    .database()
    .get(
      'SELECT COALESCE(MAX(server_seq), 0) AS seq FROM sync_mutations WHERE workspace_id = ?',
      workspaceId,
    );
  return Number(row?.seq ?? 0) + 1;
}

function recordMutation(
  repo: MemoryRepository,
  workspaceId: string,
  mutation: SyncMutation,
  serverSeq: number,
  originNode: string,
  actorId: string | null,
  status: SyncApplyResult['status'],
  resultRevision: number | null,
  conflictId: string | null,
  now: string,
): void {
  repo.database().run(
    `INSERT OR IGNORE INTO sync_mutations
      (workspace_id, server_seq, mutation_id, origin_node, entity, entity_id, op, payload_json, base_revision, result_revision, client_ts, accepted_at, actor_id, status, conflict_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    workspaceId,
    serverSeq,
    mutation.id,
    originNode,
    mutation.entity,
    mutation.entity_id,
    mutation.op,
    JSON.stringify(mutation.payload),
    mutation.base_revision,
    resultRevision,
    mutation.client_ts,
    now,
    actorId,
    status,
    conflictId,
  );
}

function recordConflict(
  repo: MemoryRepository,
  workspaceId: string,
  mutation: SyncMutation,
  kind:
    | 'base_revision_stale'
    | 'content_collision'
    | 'identity_collision'
    | 'delete_update_conflict'
    | 'hard_delete_terminal'
    | 'skill_approved_conflict'
    | 'privacy_blocked'
    | 'invalid_payload',
  localRevision: number | null,
  localPayload: Record<string, unknown>,
  incomingRevision: number | null,
  incomingPayload: Record<string, unknown>,
  now: string,
): string {
  const id = newId('conflict');
  repo.database().run(
    `INSERT INTO sync_conflicts
      (id, workspace_id, entity, entity_id, mutation_id, op, kind, local_revision, incoming_revision, local_payload_json, incoming_payload_json, status, resolution_json, resolved_by, resolved_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', '{}', NULL, NULL, ?, ?)`,
    id,
    workspaceId,
    mutation.entity,
    mutation.entity_id,
    mutation.id,
    mutation.op,
    kind,
    localRevision,
    incomingRevision,
    JSON.stringify(localPayload),
    JSON.stringify(incomingPayload),
    now,
    now,
  );
  return id;
}

function upsertTombstone(
  repo: MemoryRepository,
  workspaceId: string,
  mutation: SyncMutation,
  deletedAt: string,
  hardDelete: boolean,
  revision: number | null,
  serverSeq: number,
  payload: Record<string, unknown>,
  now: string,
): void {
  repo.database().run(
    `INSERT INTO sync_tombstones
      (workspace_id, entity, entity_id, origin_node, deleted_at, hard_delete, revision, server_seq, mutation_id, payload_json, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(workspace_id, entity, entity_id) DO UPDATE SET
       origin_node = excluded.origin_node,
       deleted_at = excluded.deleted_at,
       hard_delete = MAX(sync_tombstones.hard_delete, excluded.hard_delete),
       revision = excluded.revision,
       server_seq = excluded.server_seq,
       mutation_id = excluded.mutation_id,
       payload_json = excluded.payload_json,
       updated_at = excluded.updated_at`,
    workspaceId,
    mutation.entity,
    mutation.entity_id,
    'local',
    deletedAt,
    hardDelete ? 1 : 0,
    revision,
    serverSeq,
    mutation.id,
    JSON.stringify(payload),
    now,
  );
}

function ensureProject(
  repo: MemoryRepository,
  workspaceId: string,
  projectName: string | null | undefined,
  now: string,
): string | null {
  if (projectName === null || projectName === undefined || projectName.trim() === '') return null;
  const canonical = normalizeProjectName(projectName) || 'default';
  const existing = repo.getProjectByCanonicalName(workspaceId, canonical);
  if (existing) return existing.id;
  const id = newId('project');
  repo.insertProject({
    id,
    workspace_id: workspaceId,
    canonical_name: canonical,
    created_at: now,
    archived_at: null,
  });
  return id;
}

function ensureActor(
  repo: MemoryRepository,
  workspaceId: string,
  payload: Record<string, unknown>,
  now: string,
): string {
  const actorKey = str(payload.author_key) ?? 'sync-remote';
  const existing = repo.getActorByKey(workspaceId, actorKey);
  if (existing) return existing.id;
  const kindRaw = str(payload.author_kind);
  const kind = kindRaw === 'agent' || kindRaw === 'service' ? kindRaw : 'user';
  const row = {
    id: newId('actor'),
    workspace_id: workspaceId,
    kind,
    display_name: str(payload.author_name) ?? actorKey,
    actor_key: actorKey,
    created_at: now,
  } as const;
  repo.insertActor(row);
  return row.id;
}

function actorByKey(
  repo: MemoryRepository,
  workspaceId: string,
  key: string | null | undefined,
  now: string,
): string | null {
  if (!key) return null;
  return repo.getActorByKey(workspaceId, key)?.id ?? ensureActor(repo, workspaceId, { author_key: key, author_name: key }, now);
}

// ── Entity apply ─────────────────────────────────────────────────────────────

function safeTopicKey(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const value = raw.trim().toLowerCase();
  if (value.length === 0 || value.length > 100) return null;
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)?$/.test(value)) return null;
  return value;
}

function normalizeSyncTags(tags: unknown): string[] {
  if (!Array.isArray(tags)) return [];
  const result: string[] = [];
  for (const raw of tags) {
    if (typeof raw !== 'string') continue;
    const cleaned = raw.normalize('NFC').trim().replace(/^#+/, '').toLowerCase().replace(/\s+/g, '-').slice(0, 64);
    if (cleaned.length === 0) continue;
    if (!result.includes(cleaned)) result.push(cleaned);
    if (result.length >= 200) break;
  }
  return result;
}

function rowExistsInOtherWorkspace(
  repo: MemoryRepository,
  table: 'observations' | 'skills' | 'project_contexts' | 'decision_rules' | 'prompts',
  id: string,
  workspaceId: string,
): boolean {
  const row = repo.database().get(`SELECT workspace_id FROM ${table} WHERE id = ?`, id);
  return Boolean(row && String(row.workspace_id) !== workspaceId);
}

function applyObservationMutation(
  repo: MemoryRepository,
  workspaceId: string,
  mutation: SyncMutation,
  settings: Settings,
  sharedTransport: boolean,
  now: string,
  force: boolean,
  serverSeq: number,
  originNode: string,
  actorId: string | null,
  canApprove: boolean,
): SyncApplyResult {
  const rawPayload = mutation.payload;
  const rawId = str(rawPayload.id);
  if (!rawId) {
    throw new MemoriumError('invalid_argument', 'Sync observation mutation requires payload.id.', 'Send the full payload for upserts; delete tombstones require at least id.');
  }
  let payload: ObservationSyncPayload;
  if (mutation.op === 'delete' || mutation.op === 'hard_delete') {
    const scopeRaw = str(rawPayload.scope);
    const typeRaw = str(rawPayload.type);
    payload = {
      id: rawId,
      project: str(rawPayload.project) ?? 'default',
      scope: (SCOPES as readonly string[]).includes(scopeRaw ?? '') ? (scopeRaw as Scope) : 'project',
      title: typeof rawPayload.title === 'string' ? rawPayload.title : '',
      content: typeof rawPayload.content === 'string' ? rawPayload.content : '',
      type: (OBSERVATION_TYPES as readonly string[]).includes(typeRaw ?? '') ? (typeRaw as ObservationType) : 'discovery',
      status: 'approved',
      deleted_at: str(rawPayload.deleted_at) ?? str(rawPayload.updated_at) ?? mutation.client_ts,
      updated_at: str(rawPayload.updated_at) ?? mutation.client_ts,
    } as ObservationSyncPayload;
  } else {
    payload = ObservationSyncPayloadSchema.parse(rawPayload) as ObservationSyncPayload;
  }
  const incomingRevision = payload.revision ?? 1;
  const tombstone = getTombstone(repo, workspaceId, 'observation', payload.id);

  if (mutation.op === 'delete' || mutation.op === 'hard_delete') {
    const hard = mutation.op === 'hard_delete';
    const local = repo.getObservation(workspaceId, payload.id);
    const deletedAt =
      payload.deleted_at ?? payload.updated_at ?? mutation.client_ts ?? now;
    const compactPayload: Record<string, unknown> = {
      id: payload.id,
      project: local ? repo.getProjectById(local.project_id)?.canonical_name ?? payload.project : payload.project,
      scope: local?.scope ?? payload.scope,
      deleted_at: deletedAt,
      hard,
      updated_at: deletedAt,
    };
    if (local) {
      // An older soft-delete must not erase a strictly newer live update; record the
      // conflict and keep the newer text. The reverse direction (newer update over
      // a soft-delete tombstone) restores the row in the upsert branch below.
      if (!hard && !force && local.deleted_at === null && isoMs(local.updated_at) > isoMs(deletedAt)) {
        const conflictId = recordConflict(
          repo,
          workspaceId,
          mutation,
          'delete_update_conflict',
          local.revision,
          buildObservationSyncPayload(repo, workspaceId, local) as unknown as Record<string, unknown>,
          incomingRevision,
          mutation.payload,
          now,
        );
        recordMutation(repo, workspaceId, mutation, serverSeq, originNode, actorId, 'conflict', null, conflictId, now);
        return {
          mutation_id: mutation.id,
          entity: mutation.entity,
          entity_id: payload.id,
          status: 'conflict',
          server_seq: serverSeq,
          revision: null,
          conflict_id: conflictId,
          detail: `soft-delete (${deletedAt}) is older than local live update (${local.updated_at})`,
        };
      }
      if (hard) {
        repo.hardDeleteObservation(workspaceId, local.id);
      } else {
        const nextRevision = Math.max(local.revision + 1, incomingRevision);
        const versionExists = repo
          .listObservationVersions(local.id, { limit: 1000 })
          .some((version) => version.revision === local.revision);
        if (!versionExists) {
          repo.insertObservationVersion({
            observation_id: local.id,
            revision: local.revision,
            title: local.title,
            content: local.content,
            changed_by: local.author_id,
            change_reason: 'sync_delete_snapshot',
            created_at: now,
          });
        }
        repo.updateObservation({
          ...local,
          deleted_at: deletedAt,
          updated_at: deletedAt,
          revision: nextRevision,
        });
      }
    }
    upsertTombstone(repo, workspaceId, mutation, deletedAt, hard, incomingRevision, serverSeq, compactPayload, now);
    recordMutation(repo, workspaceId, mutation, serverSeq, originNode, actorId, 'applied', incomingRevision, null, now);
    return {
      mutation_id: mutation.id,
      entity: mutation.entity,
      entity_id: payload.id,
      status: 'applied',
      server_seq: serverSeq,
      revision: incomingRevision,
      conflict_id: null,
      detail: hard ? 'hard-deleted (terminal tombstone)' : 'soft-deleted',
    };
  }

  // Upsert / restore
  if (tombstone?.hard_delete === 1) {
    const conflictId = recordConflict(repo, workspaceId, mutation, 'hard_delete_terminal', localRevisionOfObservation(repo, workspaceId, payload.id), localPayloadOfObservation(repo, workspaceId, payload.id), incomingRevision, mutation.payload, now);
    recordMutation(repo, workspaceId, mutation, serverSeq, originNode, actorId, 'conflict', null, conflictId, now);
    return {
      mutation_id: mutation.id,
      entity: mutation.entity,
      entity_id: payload.id,
      status: 'conflict',
      server_seq: serverSeq,
      revision: null,
      conflict_id: conflictId,
      detail: 'hard-deleted IDs are terminal and never resurrect',
    };
  }
  if (tombstone && tombstone.hard_delete === 0 && !force) {
    const incomingTs = payload.updated_at ?? mutation.client_ts;
    if (isoMs(incomingTs) <= isoMs(tombstone.deleted_at)) {
      const conflictId = recordConflict(repo, workspaceId, mutation, 'delete_update_conflict', localRevisionOfObservation(repo, workspaceId, payload.id), localPayloadOfObservation(repo, workspaceId, payload.id), incomingRevision, mutation.payload, now);
      recordMutation(repo, workspaceId, mutation, serverSeq, originNode, actorId, 'conflict', null, conflictId, now);
      return {
        mutation_id: mutation.id,
        entity: mutation.entity,
        entity_id: payload.id,
        status: 'conflict',
        server_seq: serverSeq,
        revision: null,
        conflict_id: conflictId,
        detail: `update is not strictly newer than soft-delete tombstone (${tombstone.deleted_at})`,
      };
    }
  }
  if (rowExistsInOtherWorkspace(repo, 'observations', payload.id, workspaceId)) {
    const conflictId = recordConflict(repo, workspaceId, mutation, 'identity_collision', null, {}, incomingRevision, mutation.payload, now);
    recordMutation(repo, workspaceId, mutation, serverSeq, originNode, actorId, 'conflict', null, conflictId, now);
    return {
      mutation_id: mutation.id,
      entity: mutation.entity,
      entity_id: payload.id,
      status: 'conflict',
      server_seq: serverSeq,
      revision: null,
      conflict_id: conflictId,
      detail: 'observation ID already exists in another workspace',
    };
  }

  const existing = repo.getObservation(workspaceId, payload.id);
  const incomingTitle = payload.title;
  const incomingContent = payload.content;
  const incomingContentHash = contentHash(incomingContent);
  const sameText =
    existing !== null &&
    existing.title === incomingTitle &&
    existing.content === incomingContent;
  const restoringSoftDelete = existing !== null && existing.deleted_at !== null;

  if (existing !== null && !force && !restoringSoftDelete) {
    if (mutation.base_revision !== null && existing.revision !== mutation.base_revision) {
      if (!sameText) {
        const conflictId = recordConflict(repo, workspaceId, mutation, 'base_revision_stale', existing.revision, buildObservationSyncPayload(repo, workspaceId, existing), incomingRevision, mutation.payload, now);
        recordMutation(repo, workspaceId, mutation, serverSeq, originNode, actorId, 'conflict', null, conflictId, now);
        return {
          mutation_id: mutation.id,
          entity: mutation.entity,
          entity_id: payload.id,
          status: 'conflict',
          server_seq: serverSeq,
          revision: null,
          conflict_id: conflictId,
          detail: `base_revision ${mutation.base_revision} is stale (local revision ${existing.revision})`,
        };
      }
    }
    if (incomingRevision < existing.revision) {
      if (incomingContentHash !== existing.content_hash || existing.title !== incomingTitle) {
        const conflictId = recordConflict(repo, workspaceId, mutation, 'base_revision_stale', existing.revision, buildObservationSyncPayload(repo, workspaceId, existing), incomingRevision, mutation.payload, now);
        recordMutation(repo, workspaceId, mutation, serverSeq, originNode, actorId, 'conflict', null, conflictId, now);
        return {
          mutation_id: mutation.id,
          entity: mutation.entity,
          entity_id: payload.id,
          status: 'conflict',
          server_seq: serverSeq,
          revision: null,
          conflict_id: conflictId,
          detail: `incoming revision ${incomingRevision} is older than local revision ${existing.revision}`,
        };
      }
      recordMutation(repo, workspaceId, mutation, serverSeq, originNode, actorId, 'applied', existing.revision, null, now);
      return {
        mutation_id: mutation.id,
        entity: mutation.entity,
        entity_id: payload.id,
        status: 'applied',
        server_seq: serverSeq,
        revision: existing.revision,
        conflict_id: null,
        detail: 'stale duplicate content ignored',
      };
    }
    if (incomingRevision === existing.revision) {
      if (!sameText) {
        const conflictId = recordConflict(repo, workspaceId, mutation, 'content_collision', existing.revision, buildObservationSyncPayload(repo, workspaceId, existing), incomingRevision, mutation.payload, now);
        recordMutation(repo, workspaceId, mutation, serverSeq, originNode, actorId, 'conflict', null, conflictId, now);
        return {
          mutation_id: mutation.id,
          entity: mutation.entity,
          entity_id: payload.id,
          status: 'conflict',
          server_seq: serverSeq,
          revision: null,
          conflict_id: conflictId,
          detail: 'same revision with different content/base is an identity collision',
        };
      }
    }
  }

  const projectName = normalizeProjectName(payload.project);
  const project = repo.getProjectByCanonicalName(workspaceId, projectName);
  const projectId = project?.id ?? ensureProject(repo, workspaceId, payload.project, now);
  if (!projectId) {
    throw new MemoriumError('invalid_argument', 'Observation payload requires a valid project.', 'Provide project canonical name.');
  }
  const injectedActorId = actorId ?? ensureActor(repo, workspaceId, mutation.payload, now);
  const sessionId =
    payload.session_id && repo.getSession(workspaceId, payload.session_id) ? payload.session_id : null;
  const revision = existing
    ? restoringSoftDelete
      ? Math.max(existing.revision + 1, incomingRevision)
      : Math.max(existing.revision, incomingRevision === existing.revision ? existing.revision : incomingRevision)
    : incomingRevision;
  const updatedAt = payload.updated_at ?? mutation.client_ts ?? now;
  const createdAt = existing?.created_at ?? payload.created_at ?? updatedAt;
  const restored = Boolean(existing?.deleted_at) || Boolean(tombstone && tombstone.hard_delete === 0);
  const topicKey = safeTopicKey(payload.topic_key);
  if (existing && existing.revision < revision) {
    const versionExists = repo
      .listObservationVersions(existing.id, { limit: 1000 })
      .some((version) => version.revision === existing.revision);
    if (!versionExists) {
      repo.insertObservationVersion({
        observation_id: existing.id,
        revision: existing.revision,
        title: existing.title,
        content: existing.content,
        changed_by: existing.author_id,
        change_reason: 'sync_snapshot',
        created_at: now,
      });
    }
  }
  const requestedStatus = payload.status ?? 'approved';
  const legacyPinned =
    payload.pinned_local === true
      ? true
      : payload.pinned_local === false
        ? false
        : typeof payload.pinned_local === 'number'
          ? payload.pinned_local === 1
          : undefined;
  const pinnedValue = payload.pinned ?? legacyPinned ?? (existing?.pinned_local === 1);
  const pinnedLocal = pinnedValue ? 1 : 0;
  const pinnedAt = pinnedValue
    ? payload.pinned_at !== undefined
      ? payload.pinned_at
      : existing?.pinned_at ?? null
    : null;
  const pinnedBy = pinnedValue
    ? payload.pinned_by !== undefined
      ? payload.pinned_by
      : existing?.pinned_by ?? null
    : null;
  const row: ObservationRow = {
    id: payload.id,
    workspace_id: workspaceId,
    project_id: projectId,
    session_id: sessionId,
    type: payload.type,
    title: incomingTitle,
    content: incomingContent,
    content_hash: incomingContentHash,
    norm_hash: normHash(incomingTitle, incomingContent),
    topic_key: topicKey,
    scope: payload.scope,
    status: canApprove ? requestedStatus : 'draft',
    author_id: injectedActorId,
    origin: payload.origin ?? 'import',
    language: payload.language ?? null,
    revision,
    revision_count: Math.max(payload.revision_count ?? revision, revision),
    duplicate_count: payload.duplicate_count ?? existing?.duplicate_count ?? 0,
    last_seen_at: payload.last_seen_at ?? updatedAt,
    pinned_local: pinnedLocal,
    pinned_at: pinnedAt,
    pinned_by: pinnedBy,
    review_after: payload.review_after === undefined ? existing?.review_after ?? null : payload.review_after,
    last_confirmed_at: payload.last_confirmed_at ?? existing?.last_confirmed_at ?? updatedAt,
    created_at: createdAt,
    updated_at: updatedAt,
    deleted_at: null,
    tags: existing?.tags ?? '',
    truncation_json: existing?.truncation_json ?? '{}',
  };
  if (existing) {
    repo.updateObservation(row);
  } else {
    repo.insertObservation(row);
  }
  const tags = normalizeSyncTags(payload.tags);
  if (payload.tags !== undefined) {
    repo.setObservationTags(workspaceId, payload.id, tags, now);
  }
  if (!canApprove && requestedStatus === 'approved') {
    ensurePendingApproval(repo, {
      workspaceId,
      entityType: 'observation',
      entityId: row.id,
      requestedBy: injectedActorId,
      action: 'approve_observation',
      payload: {
        scope: row.scope,
        project_id: row.project_id,
        source: 'sync_non_approver',
      },
      now,
    });
  }
  if (tombstone && restored) {
    repo.database().run(
      'DELETE FROM sync_tombstones WHERE workspace_id = ? AND entity = ? AND entity_id = ?',
      workspaceId,
      'observation',
      payload.id,
    );
  }
  recordMutation(repo, workspaceId, mutation, serverSeq, originNode, actorId, 'applied', revision, null, now);
  return {
    mutation_id: mutation.id,
    entity: mutation.entity,
    entity_id: payload.id,
    status: 'applied',
    server_seq: serverSeq,
    revision,
    conflict_id: null,
    detail: restored ? 'restored from soft-delete (newer update)' : existing ? 'updated' : 'inserted',
    restored,
  };
}

function localRevisionOfObservation(repo: MemoryRepository, workspaceId: string, id: string): number | null {
  return repo.getObservation(workspaceId, id)?.revision ?? null;
}

function localPayloadOfObservation(repo: MemoryRepository, workspaceId: string, id: string): Record<string, unknown> {
  const row = repo.getObservation(workspaceId, id);
  return row ? (buildObservationSyncPayload(repo, workspaceId, row) as unknown as Record<string, unknown>) : {};
}

function skillSnapshot(row: SkillRow): Record<string, unknown> {
  const { ...rest } = row;
  return rest as unknown as Record<string, unknown>;
}

function applySkillMutation(
  repo: MemoryRepository,
  workspaceId: string,
  mutation: SyncMutation,
  now: string,
  force: boolean,
  serverSeq: number,
  originNode: string,
  actorId: string | null,
  canApprove: boolean,
): SyncApplyResult {
  const rawPayload = mutation.payload;
  const rawId = str(rawPayload.id);
  if (!rawId) {
    throw new MemoriumError('invalid_argument', 'Sync skill mutation requires payload.id.', 'Send the full skill payload for upserts; delete tombstones require at least id.');
  }
  if (mutation.op === 'delete' || mutation.op === 'hard_delete') {
    const hard = mutation.op === 'hard_delete';
    const local = repo.getSkill(workspaceId, rawId);
    const scopeRaw = str(rawPayload.scope);
    const scope = (SCOPES as readonly string[]).includes(scopeRaw ?? '') ? (scopeRaw as Scope) : 'project';
    const deletedAt = str(rawPayload.deleted_at) ?? str(rawPayload.updated_at) ?? mutation.client_ts;
    const incomingRevision = intOrNull(rawPayload.version) ?? local?.version ?? 1;
    const compact = { id: rawId, slug: str(rawPayload.slug) ?? local?.slug ?? rawId, project: str(rawPayload.project) ?? null, scope, status: local?.status ?? str(rawPayload.status) ?? 'archived', deleted_at: deletedAt, hard, updated_at: deletedAt };
    if (local) {
      if (hard) repo.hardDeleteSkill(workspaceId, local.id);
      else repo.updateSkill({ ...local, status: 'archived', deleted_at: deletedAt, updated_at: deletedAt });
    }
    upsertTombstone(repo, workspaceId, mutation, deletedAt, hard, incomingRevision, serverSeq, compact, now);
    recordMutation(repo, workspaceId, mutation, serverSeq, originNode, actorId, 'applied', incomingRevision, null, now);
    return { mutation_id: mutation.id, entity: mutation.entity, entity_id: rawId, status: 'applied', server_seq: serverSeq, revision: incomingRevision, conflict_id: null, detail: hard ? 'hard-deleted skill' : 'archived skill' };
  }
  const payload = SkillSyncPayloadSchema.parse(rawPayload) as SkillSyncPayload;
  const incomingRevision = payload.version ?? 1;
  const tombstone = getTombstone(repo, workspaceId, 'skill', payload.id);
  if (tombstone?.hard_delete === 1) {
    const local = repo.getSkill(workspaceId, payload.id);
    const conflictId = recordConflict(repo, workspaceId, mutation, 'hard_delete_terminal', local?.version ?? null, local ? skillSnapshot(local) : {}, incomingRevision, mutation.payload, now);
    recordMutation(repo, workspaceId, mutation, serverSeq, originNode, actorId, 'conflict', null, conflictId, now);
    return { mutation_id: mutation.id, entity: mutation.entity, entity_id: payload.id, status: 'conflict', server_seq: serverSeq, revision: null, conflict_id: conflictId, detail: 'hard-deleted skill IDs are terminal' };
  }
  if (tombstone && tombstone.hard_delete === 0 && !force) {
    const incomingTs = payload.updated_at ?? mutation.client_ts;
    if (isoMs(incomingTs) <= isoMs(tombstone.deleted_at)) {
      const local = repo.getSkill(workspaceId, payload.id);
      const conflictId = recordConflict(repo, workspaceId, mutation, 'delete_update_conflict', local?.version ?? null, local ? skillSnapshot(local) : {}, incomingRevision, mutation.payload, now);
      recordMutation(repo, workspaceId, mutation, serverSeq, originNode, actorId, 'conflict', null, conflictId, now);
      return { mutation_id: mutation.id, entity: mutation.entity, entity_id: payload.id, status: 'conflict', server_seq: serverSeq, revision: null, conflict_id: conflictId, detail: 'skill update not strictly newer than tombstone' };
    }
  }
  if (rowExistsInOtherWorkspace(repo, 'skills', payload.id, workspaceId)) {
    const conflictId = recordConflict(repo, workspaceId, mutation, 'identity_collision', null, {}, incomingRevision, mutation.payload, now);
    recordMutation(repo, workspaceId, mutation, serverSeq, originNode, actorId, 'conflict', null, conflictId, now);
    return { mutation_id: mutation.id, entity: mutation.entity, entity_id: payload.id, status: 'conflict', server_seq: serverSeq, revision: null, conflict_id: conflictId, detail: 'skill ID exists in another workspace' };
  }
  const project = payload.project ? ensureProject(repo, workspaceId, payload.project, now) : null;
  const existing = repo.getSkill(workspaceId, payload.id);
  if (!existing) {
    const bySlug = repo.getSkillBySlug(workspaceId, project, payload.slug);
    if (bySlug) {
      const conflictId = recordConflict(repo, workspaceId, mutation, 'identity_collision', bySlug.version, skillSnapshot(bySlug), incomingRevision, mutation.payload, now);
      recordMutation(repo, workspaceId, mutation, serverSeq, originNode, actorId, 'conflict', null, conflictId, now);
      return { mutation_id: mutation.id, entity: mutation.entity, entity_id: payload.id, status: 'conflict', server_seq: serverSeq, revision: null, conflict_id: conflictId, detail: 'slug already exists with another skill ID' };
    }
  }
  const incomingStatus = canApprove ? (payload.status ?? 'draft') : 'draft';
  const sameSkill =
    existing !== null &&
    existing.name === payload.name &&
    existing.trigger_text === payload.trigger_text &&
    existing.steps_json === payload.steps_json &&
    existing.checks_json === payload.checks_json &&
    existing.why_text === payload.why_text;
  if (existing && !force) {
    if (existing.status === 'approved' && incomingStatus === 'approved' && (!sameSkill || incomingRevision !== existing.version)) {
      const conflictId = recordConflict(repo, workspaceId, mutation, 'skill_approved_conflict', existing.version, skillSnapshot(existing), incomingRevision, mutation.payload, now);
      const pendingVersion = Math.max(existing.version, incomingRevision) + 1;
      const versionExists = repo
        .listSkillVersions(existing.id, 1000)
        .some((version) => version.version === pendingVersion);
      if (!versionExists) {
        repo.insertSkillVersion({
          skill_id: existing.id,
          version: pendingVersion,
          snapshot_json: JSON.stringify({ incoming: payload, base_version: existing.version }),
          changed_by: actorId,
          reason: 'sync_conflict_pending_review',
          created_at: now,
        });
      }
      const approvalId = newId('approval');
      repo.database().run(
        `INSERT OR IGNORE INTO approval_requests
          (id, workspace_id, entity_type, entity_id, requested_by, action, payload_json, status, decided_by, decided_at, reason, created_at, updated_at)
         VALUES (?, ?, 'skill', ?, ?, 'approve_skill:sync_conflict', ?, 'pending', NULL, NULL, ?, ?, ?)`,
        approvalId,
        workspaceId,
        existing.id,
        actorId,
        JSON.stringify({ conflict_id: conflictId, incoming_version: incomingRevision, current_version: existing.version }),
        `Sync conflict: approved skill version ${incomingRevision} differs from local approved version ${existing.version}.`,
        now,
        now,
      );
      recordMutation(repo, workspaceId, mutation, serverSeq, originNode, actorId, 'conflict', null, conflictId, now);
      return { mutation_id: mutation.id, entity: mutation.entity, entity_id: payload.id, status: 'conflict', server_seq: serverSeq, revision: null, conflict_id: conflictId, detail: 'approved skill conflict queued for human/draft review; approved skill was not replaced' };
    }
    if (incomingRevision < existing.version) {
      if (!sameSkill) {
        const conflictId = recordConflict(repo, workspaceId, mutation, 'base_revision_stale', existing.version, skillSnapshot(existing), incomingRevision, mutation.payload, now);
        recordMutation(repo, workspaceId, mutation, serverSeq, originNode, actorId, 'conflict', null, conflictId, now);
        return { mutation_id: mutation.id, entity: mutation.entity, entity_id: payload.id, status: 'conflict', server_seq: serverSeq, revision: null, conflict_id: conflictId, detail: `incoming skill version ${incomingRevision} older than local ${existing.version}` };
      }
      recordMutation(repo, workspaceId, mutation, serverSeq, originNode, actorId, 'applied', existing.version, null, now);
      return { mutation_id: mutation.id, entity: mutation.entity, entity_id: payload.id, status: 'applied', server_seq: serverSeq, revision: existing.version, conflict_id: null, detail: 'stale duplicate skill ignored' };
    }
    if (incomingRevision === existing.version && !sameSkill) {
      const conflictId = recordConflict(repo, workspaceId, mutation, 'content_collision', existing.version, skillSnapshot(existing), incomingRevision, mutation.payload, now);
      recordMutation(repo, workspaceId, mutation, serverSeq, originNode, actorId, 'conflict', null, conflictId, now);
      return { mutation_id: mutation.id, entity: mutation.entity, entity_id: payload.id, status: 'conflict', server_seq: serverSeq, revision: null, conflict_id: conflictId, detail: 'same skill version with different content' };
    }
    if (incomingRevision === existing.version && sameSkill && existing.status === incomingStatus) {
      recordMutation(repo, workspaceId, mutation, serverSeq, originNode, actorId, 'applied', existing.version, null, now);
      return { mutation_id: mutation.id, entity: mutation.entity, entity_id: payload.id, status: 'applied', server_seq: serverSeq, revision: existing.version, conflict_id: null, detail: 'unchanged skill (duplicate)' };
    }
  }
  const authorId = actorId ?? ensureActor(repo, workspaceId, mutation.payload, now);
  const approverId =
    canApprove && incomingStatus === 'approved'
      ? (actorId ?? actorByKey(repo, workspaceId, payload.approved_by_key, now))
      : existing?.approved_by ?? null;
  const updatedAt = payload.updated_at ?? mutation.client_ts ?? now;
  const createdAt = existing?.created_at ?? payload.created_at ?? updatedAt;
  const version = existing ? Math.max(existing.version, incomingRevision) : incomingRevision;
  if (existing && version > existing.version) {
    const versionExists = repo.listSkillVersions(existing.id, 1000).some((entry) => entry.version === existing.version);
    if (!versionExists) {
      repo.insertSkillVersion({
        skill_id: existing.id,
        version: existing.version,
        snapshot_json: JSON.stringify(existing),
        changed_by: actorId,
        reason: 'sync_snapshot',
        created_at: now,
      });
    }
  }
  const next: SkillRow = {
    id: payload.id,
    workspace_id: workspaceId,
    project_id: project,
    slug: payload.slug,
    name: payload.name,
    summary: payload.summary ?? '',
    scope: payload.scope,
    status: incomingStatus,
    version,
    trigger_text: payload.trigger_text,
    steps_json: payload.steps_json,
    checks_json: payload.checks_json,
    why_text: payload.why_text,
    anti_patterns_json: payload.anti_patterns_json ?? '[]',
    references_json: payload.references_json ?? '[]',
    tags_json: payload.tags_json ?? '[]',
    language: payload.language ?? null,
    author_id: authorId,
    approved_by: approverId,
    approved_at: incomingStatus === 'approved' ? (payload.approved_at ?? existing?.approved_at ?? now) : null,
    promotion_state: payload.promotion_state ?? existing?.promotion_state ?? 'pending_approval',
    freshness_json: payload.freshness_json ?? existing?.freshness_json ?? '{}',
    created_at: createdAt,
    updated_at: updatedAt,
    deleted_at: null,
  };
  if (existing) repo.updateSkill(next);
  else repo.insertSkill(next);
  if (tombstone && tombstone.hard_delete === 0) {
    repo.database().run('DELETE FROM sync_tombstones WHERE workspace_id = ? AND entity = ? AND entity_id = ?', workspaceId, 'skill', payload.id);
  }
  recordMutation(repo, workspaceId, mutation, serverSeq, originNode, actorId, 'applied', version, null, now);
  return { mutation_id: mutation.id, entity: mutation.entity, entity_id: payload.id, status: 'applied', server_seq: serverSeq, revision: version, conflict_id: null, detail: existing ? 'updated skill' : 'inserted skill' };
}

function applyContextMutation(
  repo: MemoryRepository,
  workspaceId: string,
  mutation: SyncMutation,
  now: string,
  serverSeq: number,
  originNode: string,
  actorId: string | null,
  canApprove: boolean,
): SyncApplyResult {
  if (mutation.op === 'delete' || mutation.op === 'hard_delete') {
    const rawId = str(mutation.payload.id);
    if (!rawId) throw new MemoriumError('invalid_argument', 'Sync context delete requires payload.id.', 'Include id in the tombstone payload.');
    const existing = repo.getProjectContext(workspaceId, rawId);
    const deletedAt = str(mutation.payload.deleted_at) ?? str(mutation.payload.updated_at) ?? mutation.client_ts;
    const revision = intOrNull(mutation.payload.version) ?? existing?.version ?? 1;
    if (existing) {
      repo.updateProjectContext({ ...existing, deleted_at: deletedAt, updated_at: deletedAt });
    }
    upsertTombstone(repo, workspaceId, mutation, deletedAt, mutation.op === 'hard_delete', revision, serverSeq, mutation.payload, now);
    recordMutation(repo, workspaceId, mutation, serverSeq, originNode, actorId, 'applied', revision, null, now);
    return { mutation_id: mutation.id, entity: mutation.entity, entity_id: rawId, status: 'applied', server_seq: serverSeq, revision, conflict_id: null, detail: 'soft-deleted project context' };
  }
  const payload = ContextSyncPayloadSchema.parse(mutation.payload);
  const tombstone = getTombstone(repo, workspaceId, 'project_context', payload.id);
  if (tombstone?.hard_delete === 1) {
    const conflictId = recordConflict(repo, workspaceId, mutation, 'hard_delete_terminal', null, {}, payload.version ?? 1, mutation.payload, now);
    recordMutation(repo, workspaceId, mutation, serverSeq, originNode, actorId, 'conflict', null, conflictId, now);
    return { mutation_id: mutation.id, entity: mutation.entity, entity_id: payload.id, status: 'conflict', server_seq: serverSeq, revision: null, conflict_id: conflictId, detail: 'hard-deleted context is terminal' };
  }
  const contextUpdatedAt = payload.updated_at ?? mutation.client_ts ?? now;
  if (tombstone && tombstone.hard_delete === 0 && Date.parse(contextUpdatedAt) <= Date.parse(tombstone.deleted_at)) {
    const conflictId = recordConflict(repo, workspaceId, mutation, 'delete_update_conflict', null, {}, payload.version ?? 1, mutation.payload, now);
    recordMutation(repo, workspaceId, mutation, serverSeq, originNode, actorId, 'conflict', null, conflictId, now);
    return { mutation_id: mutation.id, entity: mutation.entity, entity_id: payload.id, status: 'conflict', server_seq: serverSeq, revision: null, conflict_id: conflictId, detail: 'context update is not newer than its delete tombstone' };
  }
  const existing = repo.getProjectContext(workspaceId, payload.id);
  const incomingVersion = payload.version ?? 1;
  if (existing && incomingVersion < existing.version) {
    recordMutation(repo, workspaceId, mutation, serverSeq, originNode, actorId, 'applied', existing.version, null, now);
    return { mutation_id: mutation.id, entity: mutation.entity, entity_id: payload.id, status: 'applied', server_seq: serverSeq, revision: existing.version, conflict_id: null, detail: 'stale context ignored' };
  }
  if (existing && incomingVersion === existing.version) {
    const unchanged =
      existing.name === payload.name &&
      existing.goals_json === payload.goals_json &&
      existing.conventions_json === payload.conventions_json &&
      existing.constraints_json === payload.constraints_json &&
      existing.references_json === payload.references_json;
    if (!unchanged) {
      const conflictId = recordConflict(repo, workspaceId, mutation, 'content_collision', existing.version, existing as unknown as Record<string, unknown>, incomingVersion, mutation.payload, now);
      recordMutation(repo, workspaceId, mutation, serverSeq, originNode, actorId, 'conflict', null, conflictId, now);
      return { mutation_id: mutation.id, entity: mutation.entity, entity_id: payload.id, status: 'conflict', server_seq: serverSeq, revision: null, conflict_id: conflictId, detail: 'same context version with different content' };
    }
    recordMutation(repo, workspaceId, mutation, serverSeq, originNode, actorId, 'applied', existing.version, null, now);
    return { mutation_id: mutation.id, entity: mutation.entity, entity_id: payload.id, status: 'applied', server_seq: serverSeq, revision: existing.version, conflict_id: null, detail: 'unchanged context' };
  }
  const projectId = payload.project ? ensureProject(repo, workspaceId, payload.project, now) : null;
  const authorId = actorId ?? ensureActor(repo, workspaceId, mutation.payload, now);
  const updatedAt = payload.updated_at ?? mutation.client_ts ?? now;
  const contextStatus = (canApprove ? (payload.status ?? 'draft') : 'draft') as 'draft' | 'approved' | 'archived';
  const row = {
    id: payload.id,
    workspace_id: workspaceId,
    project_id: projectId,
    name: payload.name,
    version: incomingVersion,
    goals_json: payload.goals_json,
    conventions_json: payload.conventions_json,
    constraints_json: payload.constraints_json,
    references_json: payload.references_json,
    scope: payload.scope,
    status: contextStatus,
    author_id: authorId,
    approved_by: contextStatus === 'approved' ? (actorId ?? existing?.approved_by ?? null) : existing?.approved_by ?? null,
    approved_at: contextStatus === 'approved' ? (payload.approved_at ?? existing?.approved_at ?? now) : null,
    updated_by: actorId ?? authorId,
    created_at: existing?.created_at ?? payload.created_at ?? updatedAt,
    updated_at: updatedAt,
    deleted_at: null,
  };
  if (existing) repo.updateProjectContext(row);
  else repo.insertProjectContext(row);
  repo.insertProjectContextVersion({
    context_id: row.id,
    version: incomingVersion,
    snapshot_json: JSON.stringify(row),
    changed_by: actorId,
    reason: 'sync',
    created_at: updatedAt,
  });
  if (tombstone) repo.database().run('DELETE FROM sync_tombstones WHERE workspace_id = ? AND entity = ? AND entity_id = ?', workspaceId, 'project_context', payload.id);
  recordMutation(repo, workspaceId, mutation, serverSeq, originNode, actorId, 'applied', incomingVersion, null, now);
  return { mutation_id: mutation.id, entity: mutation.entity, entity_id: payload.id, status: 'applied', server_seq: serverSeq, revision: incomingVersion, conflict_id: null, detail: existing ? 'updated context' : 'inserted context' };
}

function applyRuleMutation(
  repo: MemoryRepository,
  workspaceId: string,
  mutation: SyncMutation,
  now: string,
  serverSeq: number,
  originNode: string,
  actorId: string | null,
  canApprove: boolean,
): SyncApplyResult {
  if (mutation.op === 'delete' || mutation.op === 'hard_delete') {
    const rawId = str(mutation.payload.id);
    if (!rawId) throw new MemoriumError('invalid_argument', 'Sync rule delete requires payload.id.', 'Include id in the tombstone payload.');
    const existing = repo.getDecisionRule(workspaceId, rawId);
    const deletedAt = str(mutation.payload.deleted_at) ?? str(mutation.payload.updated_at) ?? mutation.client_ts;
    if (existing) {
      repo.updateDecisionRule({ ...existing, deleted_at: deletedAt, updated_at: deletedAt });
    }
    upsertTombstone(repo, workspaceId, mutation, deletedAt, mutation.op === 'hard_delete', 1, serverSeq, mutation.payload, now);
    recordMutation(repo, workspaceId, mutation, serverSeq, originNode, actorId, 'applied', 1, null, now);
    return { mutation_id: mutation.id, entity: mutation.entity, entity_id: rawId, status: 'applied', server_seq: serverSeq, revision: 1, conflict_id: null, detail: 'deleted decision rule' };
  }
  const payload = RuleSyncPayloadSchema.parse(mutation.payload);
  const ruleTombstone = getTombstone(repo, workspaceId, 'decision_rule', payload.id);
  if (ruleTombstone?.hard_delete === 1) {
    const conflictId = recordConflict(repo, workspaceId, mutation, 'hard_delete_terminal', null, {}, 1, mutation.payload, now);
    recordMutation(repo, workspaceId, mutation, serverSeq, originNode, actorId, 'conflict', null, conflictId, now);
    return { mutation_id: mutation.id, entity: mutation.entity, entity_id: payload.id, status: 'conflict', server_seq: serverSeq, revision: null, conflict_id: conflictId, detail: 'hard-deleted decision rule is terminal' };
  }
  const ruleUpdatedAt = payload.updated_at ?? mutation.client_ts ?? now;
  if (ruleTombstone && ruleTombstone.hard_delete === 0 && Date.parse(ruleUpdatedAt) <= Date.parse(ruleTombstone.deleted_at)) {
    const conflictId = recordConflict(repo, workspaceId, mutation, 'delete_update_conflict', null, {}, 1, mutation.payload, now);
    recordMutation(repo, workspaceId, mutation, serverSeq, originNode, actorId, 'conflict', null, conflictId, now);
    return { mutation_id: mutation.id, entity: mutation.entity, entity_id: payload.id, status: 'conflict', server_seq: serverSeq, revision: null, conflict_id: conflictId, detail: 'rule update is not newer than its delete tombstone' };
  }
  const existing = repo.getDecisionRule(workspaceId, payload.id);
  if (existing) {
    const same =
      existing.if_text === payload.if_text &&
      existing.then_text === payload.then_text &&
      existing.action === payload.action &&
      existing.priority === payload.priority &&
      existing.status === (payload.status ?? 'draft');
    if (same) {
      recordMutation(repo, workspaceId, mutation, serverSeq, originNode, actorId, 'applied', 1, null, now);
      return { mutation_id: mutation.id, entity: mutation.entity, entity_id: payload.id, status: 'applied', server_seq: serverSeq, revision: 1, conflict_id: null, detail: 'unchanged rule' };
    }
    if ((existing.status === 'approved' && payload.status === 'approved') && !payload.updated_at) {
      const conflictId = recordConflict(repo, workspaceId, mutation, 'content_collision', 1, existing as unknown as Record<string, unknown>, 1, mutation.payload, now);
      recordMutation(repo, workspaceId, mutation, serverSeq, originNode, actorId, 'conflict', null, conflictId, now);
      return { mutation_id: mutation.id, entity: mutation.entity, entity_id: payload.id, status: 'conflict', server_seq: serverSeq, revision: null, conflict_id: conflictId, detail: 'approved rule differs without newer timestamp' };
    }
  }
  const projectId = payload.project ? ensureProject(repo, workspaceId, payload.project, now) : null;
  const authorId = actorId ?? ensureActor(repo, workspaceId, mutation.payload, now);
  const updatedAt = payload.updated_at ?? mutation.client_ts ?? now;
  const ruleStatus = (canApprove ? (payload.status ?? 'draft') : 'draft') as 'draft' | 'approved' | 'deprecated';
  const row = {
    id: payload.id,
    workspace_id: workspaceId,
    project_id: projectId,
    if_text: payload.if_text,
    if_tags_json: payload.if_tags_json,
    then_text: payload.then_text,
    action: payload.action,
    priority: payload.priority,
    skill_id: payload.skill_id ?? null,
    status: ruleStatus,
    author_id: authorId,
    approved_by: ruleStatus === 'approved' ? (actorId ?? existing?.approved_by ?? null) : existing?.approved_by ?? null,
    approved_at: ruleStatus === 'approved' ? (payload.approved_at ?? existing?.approved_at ?? now) : null,
    reason: payload.reason ?? null,
    created_at: existing?.created_at ?? payload.created_at ?? updatedAt,
    updated_at: updatedAt,
    deleted_at: null,
  };
  if (existing) repo.updateDecisionRule(row);
  else repo.insertDecisionRule(row);
  if (ruleTombstone && ruleTombstone.hard_delete === 0) {
    repo.database().run('DELETE FROM sync_tombstones WHERE workspace_id = ? AND entity = ? AND entity_id = ?', workspaceId, 'decision_rule', payload.id);
  }
  recordMutation(repo, workspaceId, mutation, serverSeq, originNode, actorId, 'applied', 1, null, now);
  return { mutation_id: mutation.id, entity: mutation.entity, entity_id: payload.id, status: 'applied', server_seq: serverSeq, revision: 1, conflict_id: null, detail: existing ? 'updated rule' : 'inserted rule' };
}

function applyPromptMutation(
  repo: MemoryRepository,
  workspaceId: string,
  mutation: SyncMutation,
  settings: Settings,
  sharedTransport: boolean,
  now: string,
  serverSeq: number,
  originNode: string,
  actorId: string | null,
): SyncApplyResult {
  if (sharedTransport && !settings.shared_transport_allow_prompts) {
    throw new MemoriumError('privacy_blocked', 'Prompts are rejected on shared transport by default.', 'Prompts stay local unless an owner enables shared_transport_allow_prompts.');
  }
  if (mutation.op === 'delete' || mutation.op === 'hard_delete') {
    const rawId = str(mutation.payload.id);
    if (!rawId) throw new MemoriumError('invalid_argument', 'Sync prompt delete requires payload.id.', 'Include id in the tombstone payload.');
    repo.hardDeletePrompt(workspaceId, rawId);
    const minimalTombstone = {
      id: rawId,
      deleted_at: mutation.client_ts,
      updated_at: mutation.client_ts,
    };
    upsertTombstone(repo, workspaceId, mutation, mutation.client_ts, mutation.op === 'hard_delete', 1, serverSeq, minimalTombstone, now);
    recordMutation(repo, workspaceId, mutation, serverSeq, originNode, actorId, 'applied', 1, null, now);
    return { mutation_id: mutation.id, entity: mutation.entity, entity_id: rawId, status: 'applied', server_seq: serverSeq, revision: 1, conflict_id: null, detail: 'prompt deleted' };
  }
  const payload = PromptSyncPayloadSchema.parse(mutation.payload);
  const promptTombstone = getTombstone(repo, workspaceId, 'prompt', payload.id);
  if (promptTombstone?.hard_delete === 1) {
    const conflictId = recordConflict(repo, workspaceId, mutation, 'hard_delete_terminal', null, {}, 1, mutation.payload, now);
    recordMutation(repo, workspaceId, mutation, serverSeq, originNode, actorId, 'conflict', null, conflictId, now);
    return { mutation_id: mutation.id, entity: mutation.entity, entity_id: payload.id, status: 'conflict', server_seq: serverSeq, revision: null, conflict_id: conflictId, detail: 'hard-deleted prompt is terminal' };
  }
  if (
    promptTombstone &&
    promptTombstone.hard_delete === 0 &&
    Date.parse(payload.created_at ?? mutation.client_ts ?? now) <= Date.parse(promptTombstone.deleted_at)
  ) {
    const conflictId = recordConflict(repo, workspaceId, mutation, 'delete_update_conflict', null, {}, 1, mutation.payload, now);
    recordMutation(repo, workspaceId, mutation, serverSeq, originNode, actorId, 'conflict', null, conflictId, now);
    return { mutation_id: mutation.id, entity: mutation.entity, entity_id: payload.id, status: 'conflict', server_seq: serverSeq, revision: null, conflict_id: conflictId, detail: 'prompt upsert is not newer than its delete tombstone' };
  }
  const existingRow = repo.database().get('SELECT * FROM prompts WHERE id = ?', payload.id);
  if (existingRow && String(existingRow.workspace_id) !== workspaceId) {
    const conflictId = recordConflict(repo, workspaceId, mutation, 'identity_collision', null, {}, 1, mutation.payload, now);
    recordMutation(repo, workspaceId, mutation, serverSeq, originNode, actorId, 'conflict', null, conflictId, now);
    return { mutation_id: mutation.id, entity: mutation.entity, entity_id: payload.id, status: 'conflict', server_seq: serverSeq, revision: null, conflict_id: conflictId, detail: 'prompt ID exists in another workspace' };
  }
  if (existingRow) {
    if (String(existingRow.content) === payload.content) {
      recordMutation(repo, workspaceId, mutation, serverSeq, originNode, actorId, 'applied', 1, null, now);
      return { mutation_id: mutation.id, entity: mutation.entity, entity_id: payload.id, status: 'applied', server_seq: serverSeq, revision: 1, conflict_id: null, detail: 'unchanged prompt' };
    }
    const conflictId = recordConflict(repo, workspaceId, mutation, 'content_collision', 1, { id: payload.id, content_hash: String(existingRow.content_hash) }, 1, mutation.payload, now);
    recordMutation(repo, workspaceId, mutation, serverSeq, originNode, actorId, 'conflict', null, conflictId, now);
    return { mutation_id: mutation.id, entity: mutation.entity, entity_id: payload.id, status: 'conflict', server_seq: serverSeq, revision: null, conflict_id: conflictId, detail: 'prompt id collision' };
  }
  const content = truncateUtf8(redactText(payload.content).value, settings.max_prompt_bytes).value;
  const projectId = payload.project ? ensureProject(repo, workspaceId, payload.project, now) : null;
  repo.insertPrompt({
    id: payload.id,
    workspace_id: workspaceId,
    project_id: projectId,
    session_id: payload.session_id ?? null,
    content,
    content_hash: contentHash(content),
    inbox_key: payload.inbox_key ?? null,
    created_at: payload.created_at ?? mutation.client_ts ?? now,
    deleted_at: null,
  });
  if (promptTombstone && promptTombstone.hard_delete === 0) {
    repo.database().run('DELETE FROM sync_tombstones WHERE workspace_id = ? AND entity = ? AND entity_id = ?', workspaceId, 'prompt', payload.id);
  }
  recordMutation(repo, workspaceId, mutation, serverSeq, originNode, actorId, 'applied', 1, null, now);
  return { mutation_id: mutation.id, entity: mutation.entity, entity_id: payload.id, status: 'applied', server_seq: serverSeq, revision: 1, conflict_id: null, detail: 'inserted prompt' };
}

export interface SyncApplyContext {
  repo: MemoryRepository;
  workspaceId: string;
  actorId?: string | null;
  settings: Settings;
  now?: string;
}

export function applySyncMutation(
  ctx: SyncApplyContext,
  mutationInput: SyncMutation,
  options: SyncApplyOptions = {},
): SyncApplyResult {
  const now = ctx.now ?? new Date().toISOString();
  const sharedTransport = options.sharedTransport ?? true;
  const originNode = options.originNode ?? 'local';
  const actorId = options.actorId ?? ctx.actorId ?? null;
  const repo = ctx.repo;
  const workspaceId = ctx.workspaceId;
  const force = options.force === true;
  const canApprove = options.canApprove !== false;
  const mutation = mutationInput;

  // Idempotency by mutation id (replays never duplicate or re-apply).
  const existingMutation = repo
    .database()
    .get(
      'SELECT entity_id, status, server_seq, conflict_id FROM sync_mutations WHERE workspace_id = ? AND mutation_id = ?',
      workspaceId,
      mutation.id,
    );
  if (existingMutation) {
    return {
      mutation_id: mutation.id,
      entity: mutation.entity,
      entity_id: String(existingMutation.entity_id),
      status: 'duplicate',
      server_seq: Number(existingMutation.server_seq),
      revision: null,
      conflict_id: existingMutation.conflict_id == null ? null : String(existingMutation.conflict_id),
      detail: `duplicate mutation ${mutation.id} (original status ${String(existingMutation.status)})`,
    };
  }

  if (mutation.entity === 'relation') {
    // Relations are derived messaging; record the mutation without changing graph state.
    const seq = nextServerSeq(repo, workspaceId);
    recordMutation(repo, workspaceId, mutation, seq, originNode, actorId, 'applied', null, null, now);
    return { mutation_id: mutation.id, entity: mutation.entity, entity_id: mutation.entity_id, status: 'applied', server_seq: seq, revision: null, conflict_id: null, detail: 'relation mutation recorded' };
  }

  validateTransportPrivacy(mutation.payload, ctx.settings, sharedTransport, mutation.entity);
  if (mutation.op === 'upsert' || mutation.op === 'restore') {
    validateSyncPayload(mutation.entity, mutation.payload);
  } else if (!str(mutation.payload.id)) {
    throw new MemoriumError('invalid_argument', 'Sync delete mutation requires payload.id.', 'Send a tombstone payload with at least {id}.');
  }
  const seq = nextServerSeq(repo, workspaceId);
  const result =
    mutation.entity === 'observation'
      ? applyObservationMutation(repo, workspaceId, mutation, ctx.settings, sharedTransport, now, force, seq, originNode, actorId, canApprove)
      : mutation.entity === 'skill'
        ? applySkillMutation(repo, workspaceId, mutation, now, force, seq, originNode, actorId, canApprove)
        : mutation.entity === 'project_context'
          ? applyContextMutation(repo, workspaceId, mutation, now, seq, originNode, actorId, canApprove)
          : mutation.entity === 'decision_rule'
            ? applyRuleMutation(repo, workspaceId, mutation, now, seq, originNode, actorId, canApprove)
            : applyPromptMutation(repo, workspaceId, mutation, ctx.settings, sharedTransport, now, seq, originNode, actorId);
  return result;
}

// ── Server replication helpers ────────────────────────────────────────────────

export interface SyncPushOptions {
  repo: MemoryRepository;
  workspaceId: string;
  actorId: string | null;
  settings: Settings;
  rawMutations: unknown[];
  now?: string;
  actorKey?: string;
  actorName?: string;
  originNode?: string;
  /** False for member/reader server roles: approved entries cannot be published via push. */
  canApprove?: boolean;
}

export interface SyncPushAccepted {
  id: string;
  entity: string;
  entity_id: string;
  status: SyncApplyResult['status'];
  outcome: string;
  server_seq: number | null;
  revision: number | null;
  conflict_id: string | null;
  detail: string;
}

export interface SyncPushResult {
  workspace_id: string;
  accepted: SyncPushAccepted[];
  count: number;
  conflicts: number;
  applied: number;
  duplicates: number;
}

export function pushServerMutations(options: SyncPushOptions): SyncPushResult {
  const now = options.now ?? new Date().toISOString();
  const repo = options.repo;
  const workspaceId = options.workspaceId;
  const canApprove = options.canApprove !== false;
  return repo.transaction(() => {
  const accepted: SyncPushAccepted[] = [];
  let auditedPrompts = false;
  let auditedPrivate = false;
  let auditedDrafts = false;
  for (const raw of options.rawMutations) {
    const record = asRecord(raw);
    const entity = str(record?.entity);
    if (entity === 'prompt' && !options.settings.shared_transport_allow_prompts) {
      throw new MemoriumError(
        'privacy_blocked',
        'Prompts are rejected on shared transport by default.',
        'Prompts stay local; server sync never accepts prompt entities unless an owner enables shared_transport_allow_prompts.',
      );
    }
    if (entity === 'prompt' && !auditedPrompts) {
      appendAuditEntry(
        repo,
        {
          workspaceId,
          actorId: options.actorId,
          action: 'sync.push_prompts',
          entityType: 'workspace',
          entityId: workspaceId,
          payload: { shared_transport_allow_prompts: true, source: options.originNode ?? 'server' },
          ts: now,
        },
        now,
      );
      auditedPrompts = true;
    }
    const mutation = normalizeSyncMutation(raw, {
      now,
      ...(options.actorKey ? { actorKey: options.actorKey } : {}),
      ...(options.actorName ? { actorName: options.actorName } : {}),
    });
    const scopePrivate =
      (mutation.entity === 'observation' ||
        mutation.entity === 'skill' ||
        mutation.entity === 'project_context') &&
      str(mutation.payload.scope) === 'private';
    if (scopePrivate && !options.settings.shared_transport_allow_private) {
      throw new MemoriumError(
        'scope_forbidden',
        'Private entities are rejected by sync policy.',
        'Private data never leaves the device and is not accepted by the server.',
        { scope: 'private' },
      );
    }
    if (scopePrivate && !auditedPrivate) {
      appendAuditEntry(
        repo,
        {
          workspaceId,
          actorId: options.actorId,
          action: 'sync.push_private',
          entityType: mutation.entity,
          entityId: mutation.entity_id,
          payload: { shared_transport_allow_private: true, entity: mutation.entity },
          ts: now,
        },
        now,
      );
      auditedPrivate = true;
    }
    const isDraft =
      mutation.entity !== 'prompt' && str(mutation.payload.status) === 'draft';
    if (isDraft && !options.settings.shared_transport_allow_drafts) {
      throw new MemoriumError(
        'privacy_blocked',
        'Draft entries are rejected on shared transport by default.',
        'Approve the entry before pushing; an owner can enable shared_transport_allow_drafts with audit.',
        { entity: mutation.entity, status: 'draft' },
      );
    }
    if (isDraft && !auditedDrafts) {
      appendAuditEntry(
        repo,
        {
          workspaceId,
          actorId: options.actorId,
          action: 'sync.push_drafts',
          entityType: mutation.entity,
          entityId: mutation.entity_id,
          payload: { shared_transport_allow_drafts: true, entity: mutation.entity },
          ts: now,
        },
        now,
      );
      auditedDrafts = true;
    }
    // Non-approver roles can push, but approved entries are demoted to draft by applySyncMutation.
    const result = applySyncMutation(
      { repo, workspaceId, actorId: options.actorId, settings: options.settings, now },
      mutation,
      {
        sharedTransport: true,
        actorId: options.actorId,
        originNode: options.originNode ?? 'server',
        canApprove,
      },
    );
    accepted.push({
      id: mutation.id,
      entity: mutation.entity,
      entity_id: result.entity_id,
      status: result.status,
      outcome: result.status,
      server_seq: result.server_seq,
      revision: result.revision,
      conflict_id: result.conflict_id,
      detail: result.detail,
    });
  }
  const count = accepted.length;
  const conflicts = accepted.filter((entry) => entry.status === 'conflict').length;
  const applied = accepted.filter((entry) => entry.status === 'applied').length;
  const duplicates = accepted.filter((entry) => entry.status === 'duplicate').length;
  return { workspace_id: workspaceId, accepted, count, conflicts, applied, duplicates };
  });
}

function collectEligibleLocalMutations(
  repo: MemoryRepository,
  workspaceId: string,
  settings: Settings,
  options: { includePrompts?: boolean; includeContexts?: boolean } = {},
): SyncMutation[] {
  const mutations: SyncMutation[] = [];
  const scopes: Scope[] = settings.global_sharing_enabled
    ? ['project', 'team', 'global']
    : ['project', 'team'];
  const observations = repo.queryObservations(
    { workspaceId, scopes, statuses: ['approved'] },
    { orderBy: 'created_asc' },
  );
  for (const row of observations) {
    if (row.deleted_at !== null) continue;
    const payload = buildObservationSyncPayload(repo, workspaceId, row);
    const signature = `${row.revision}:${row.content_hash}:${row.title}:${row.updated_at}`;
    mutations.push({
      id: mutationIdFor('observation', row.id, 'upsert', signature),
      entity: 'observation',
      entity_id: row.id,
      op: 'upsert',
      payload: payload as unknown as Record<string, unknown>,
      base_revision: null,
      client_ts: row.updated_at,
    });
  }
  const skills = repo.listSkills(workspaceId).filter(
    (skill) =>
      skill.deleted_at === null &&
      skill.scope !== 'private' &&
      scopes.includes(skill.scope) &&
      skill.status === 'approved',
  );
  for (const skill of skills) {
    const payload = buildSkillSyncPayload(repo, workspaceId, skill);
    const signature = `${skill.version}:${skill.updated_at}:${sha256Hex(JSON.stringify(payload))}`;
    mutations.push({
      id: mutationIdFor('skill', skill.id, 'upsert', signature),
      entity: 'skill',
      entity_id: skill.id,
      op: 'upsert',
      payload: payload as unknown as Record<string, unknown>,
      base_revision: null,
      client_ts: skill.updated_at,
    });
  }
  if (options.includeContexts !== false) {
    const contexts = repo
      .listProjectContexts(workspaceId)
      .filter(
        (context) =>
          context.deleted_at === null &&
          context.scope !== 'private' &&
          scopes.includes(context.scope) &&
          context.status === 'approved',
      );
    for (const context of contexts) {
      const payload = buildContextPayload(repo, context);
      mutations.push({
        id: mutationIdFor('project_context', context.id, 'upsert', `${context.version}:${context.updated_at}`),
        entity: 'project_context',
        entity_id: context.id,
        op: 'upsert',
        payload,
        base_revision: null,
        client_ts: context.updated_at,
      });
    }
    const rules = repo
      .listDecisionRules(workspaceId, { includeWorkspaceWide: true, status: 'approved', limit: 1000 })
      .filter((rule) => rule.deleted_at === null);
    for (const rule of rules) {
      mutations.push({
        id: mutationIdFor('decision_rule', rule.id, 'upsert', `${rule.updated_at}:${rule.priority}`),
        entity: 'decision_rule',
        entity_id: rule.id,
        op: 'upsert',
        payload: buildRulePayload(repo, rule),
        base_revision: null,
        client_ts: rule.updated_at,
      });
    }
  }
  if (options.includePrompts) {
    const prompts = repo.listPrompts(workspaceId);
    for (const prompt of prompts) {
      if (prompt.deleted_at !== null) continue;
      const project = prompt.project_id ? repo.getProjectById(prompt.project_id) : null;
      mutations.push({
        id: mutationIdFor('prompt', prompt.id, 'upsert', prompt.content_hash),
        entity: 'prompt',
        entity_id: prompt.id,
        op: 'upsert',
        payload: {
          id: prompt.id,
          project: project?.canonical_name ?? null,
          session_id: prompt.session_id,
          content: prompt.content,
          inbox_key: prompt.inbox_key,
          created_at: prompt.created_at,
        },
        base_revision: null,
        client_ts: prompt.created_at,
      });
    }
  }
  // Tombstones recorded locally (soft/hard deletes) for non-private scopes.
  const tombstones = repo
    .database()
    .all('SELECT * FROM sync_tombstones WHERE workspace_id = ? ORDER BY updated_at ASC, entity_id ASC', workspaceId);
  for (const row of tombstones) {
    const payload = parseJsonObject(row.payload_json);
    const scope = str(payload.scope);
    if (scope === 'private' || payload.private === true) continue;
    if (scope && !scopes.includes(scope as Scope)) continue;
    const entity = String(row.entity) as SyncEntity;
    if (!(SYNC_ENTITIES as readonly string[]).includes(entity)) continue;
    if (entity === 'prompt' && (!options.includePrompts || !settings.shared_transport_allow_prompts)) continue;
    const hard = Number(row.hard_delete) === 1;
    const deletedAt = String(row.deleted_at);
    const tombstonePayload =
      entity === 'prompt'
        ? { id: String(row.entity_id), deleted_at: deletedAt, updated_at: deletedAt }
        : {
            ...payload,
            id: String(row.entity_id),
            deleted_at: deletedAt,
            updated_at: deletedAt,
            ...(row.revision !== null && row.revision !== undefined ? { revision: Number(row.revision) } : {}),
          };
    mutations.push({
      id: mutationIdFor(entity, String(row.entity_id), hard ? 'hard_delete' : 'delete', `${deletedAt}:${String(row.updated_at)}`),
      entity,
      entity_id: String(row.entity_id),
      op: hard ? 'hard_delete' : 'delete',
      payload: tombstonePayload,
      base_revision: null,
      client_ts: deletedAt,
    });
  }
  mutations.sort((a, b) => {
    if (a.entity !== b.entity) return a.entity.localeCompare(b.entity);
    if (a.entity_id !== b.entity_id) return a.entity_id.localeCompare(b.entity_id);
    if (a.op !== b.op) return a.op.localeCompare(b.op);
    return a.id.localeCompare(b.id);
  });
  return mutations;
}

interface PullRow {
  server_seq: number;
  mutation_id: string;
  origin_node: string;
  entity: string;
  entity_id: string;
  op: string;
  payload_json: string;
  base_revision: number | null;
  result_revision: number | null;
  client_ts: string;
  accepted_at: string;
  status: string;
}

function backfillLocalSyncMutations(
  repo: MemoryRepository,
  workspaceId: string,
  settings: Settings,
  nodeId: string,
  now: string,
): void {
  const db = repo.database();
  const mutations = collectEligibleLocalMutations(repo, workspaceId, settings, {
    includePrompts: settings.shared_transport_allow_prompts,
  });
  for (const mutation of mutations) {
    if (mutation.op !== 'upsert') continue;
    const already = db.get(
      'SELECT seq FROM sync_mutations WHERE workspace_id = ? AND entity = ? AND entity_id = ? LIMIT 1',
      workspaceId,
      mutation.entity,
      mutation.entity_id,
    );
    if (already) continue;
    const seq = nextServerSeq(repo, workspaceId);
    const payload = mutation.payload;
    const revision =
      typeof payload.revision === 'number'
        ? payload.revision
        : typeof payload.version === 'number'
          ? payload.version
          : 1;
    recordMutation(repo, workspaceId, mutation, seq, nodeId, null, 'applied', revision, null, now);
  }
  // Soft-deleted observations that predate sync hooks still produce tombstones on pull.
  const deletedRows = db.all(
    `SELECT o.* FROM observations o
      WHERE o.workspace_id = ? AND o.deleted_at IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM sync_mutations m WHERE m.workspace_id = o.workspace_id AND m.entity = 'observation' AND m.entity_id = o.id)`,
    workspaceId,
  );
  for (const row of deletedRows) {
    const observation = repo.getObservation(workspaceId, String(row.id));
    if (!observation || observation.scope === 'private') continue;
    const project = repo.getProjectById(observation.project_id);
    const payload: Record<string, unknown> = {
      id: observation.id,
      project: project?.canonical_name ?? observation.project_id,
      scope: observation.scope,
      status: observation.status,
      deleted_at: observation.deleted_at,
      updated_at: observation.deleted_at ?? observation.updated_at,
    };
    const mutation: SyncMutation = {
      id: mutationIdFor('observation', observation.id, 'delete', `${observation.deleted_at}:${observation.updated_at}`),
      entity: 'observation',
      entity_id: observation.id,
      op: 'delete',
      payload,
      base_revision: null,
      client_ts: observation.deleted_at ?? observation.updated_at,
    };
    const seq = nextServerSeq(repo, workspaceId);
    recordMutation(repo, workspaceId, mutation, seq, nodeId, null, 'applied', observation.revision, null, now);
    upsertTombstone(repo, workspaceId, mutation, mutation.client_ts, false, observation.revision, seq, payload, now);
  }
}

export interface SyncPullOptions {
  repo: MemoryRepository;
  workspaceId: string;
  since?: number;
  limit?: number;
  allowedScopes?: readonly Scope[] | null;
  allowedProjects?: readonly string[] | null;
  includePrompts?: boolean;
  settings?: Settings;
  now?: string;
  backfill?: boolean;
}

export interface SyncPullItem {
  server_seq: number;
  id: string;
  entity: string;
  entity_id: string;
  op: string;
  payload: unknown;
  base_revision: number | null;
  client_ts: string;
  accepted_at: string;
  status: string;
  origin_node: string;
}

export interface SyncPullResult {
  workspace_id: string;
  next_cursor: number;
  has_more: boolean;
  items: SyncPullItem[];
  count: number;
  policy: {
    private_excluded: boolean;
    prompts_excluded: boolean;
    drafts_excluded: boolean;
    archived_excluded: boolean;
    scopes_filtered: boolean;
    projects_filtered: boolean;
  };
}

export function pullServerMutations(options: SyncPullOptions): SyncPullResult {
  const repo = options.repo;
  const workspaceId = options.workspaceId;
  const now = options.now ?? new Date().toISOString();
  const pullWorkspace = repo.getWorkspaceById(workspaceId);
  const settings = options.settings ?? resolveSettings(pullWorkspace?.settings_json, pullWorkspace?.kind);
  const limit = Math.min(Math.max(options.limit ?? 100, 1), 500);
  const since = Math.max(0, Math.floor(options.since ?? 0));
  if (options.backfill !== false) {
    const nodeId = ensureNodeIdentity(repo, now);
    backfillLocalSyncMutations(repo, workspaceId, settings, nodeId, now);
  }
  const db = repo.database();
  const allowedScopes = options.allowedScopes ?? null;
  const allowedProjects = options.allowedProjects ?? null;
  const includePrompts = options.includePrompts === true && settings.shared_transport_allow_prompts;
  const allowPrivate = settings.shared_transport_allow_private;
  const allowDrafts = settings.shared_transport_allow_drafts;
  const items: SyncPullItem[] = [];
  let cursor = since;
  let hasMore = false;
  let scannedAny = false;
  while (items.length <= limit) {
    const rows = db.all(
      `SELECT server_seq, mutation_id, origin_node, entity, entity_id, op, payload_json, base_revision, result_revision, client_ts, accepted_at, status
       FROM sync_mutations
       WHERE workspace_id = ? AND server_seq > ? AND status IN ('applied','duplicate','conflict')
       ORDER BY server_seq ASC LIMIT 100`,
      workspaceId,
      cursor,
    ) as unknown as PullRow[];
    if (rows.length === 0) break;
    scannedAny = true;
    let stop = false;
    for (const row of rows) {
      cursor = Number(row.server_seq);
      const payload = parseJsonObject(row.payload_json);
      const scope = str(payload.scope);
      const project = str(payload.project);
      if (row.entity === 'prompt' && !includePrompts) continue;
      if (scope === 'private' && !allowPrivate) continue;
      if (scope === 'global' && !settings.global_sharing_enabled) continue;
      if (allowedScopes && scope && !allowedScopes.includes(scope as Scope)) continue;
      if (allowedProjects && allowedProjects.length > 0) {
        if (!project || !allowedProjects.includes(project)) continue;
      }
      if (!allowDrafts && str(payload.status) === 'draft' && row.entity !== 'prompt') continue;
      if (items.length === limit) {
        hasMore = true;
        stop = true;
        break;
      }
      items.push({
        server_seq: Number(row.server_seq),
        id: String(row.mutation_id),
        entity: String(row.entity),
        entity_id: String(row.entity_id),
        op: String(row.op),
        payload,
        base_revision: row.base_revision === null ? null : Number(row.base_revision),
        client_ts: String(row.client_ts),
        accepted_at: String(row.accepted_at),
        status: String(row.status),
        origin_node: String(row.origin_node),
      });
    }
    if (stop || rows.length < 100) break;
  }
  const nextCursor = items.length > 0 ? (items[items.length - 1]?.server_seq ?? cursor) : cursor;
  // If scanning exhausted rows, cursor is the last scanned server_seq; if more remain, use last included.
  const effectiveCursor = hasMore ? nextCursor : scannedAny ? cursor : since;
  return {
    workspace_id: workspaceId,
    next_cursor: effectiveCursor,
    has_more: hasMore,
    items,
    count: items.length,
    policy: {
      private_excluded: !allowPrivate,
      prompts_excluded: !includePrompts,
      drafts_excluded: !allowDrafts,
      archived_excluded: true,
      scopes_filtered: allowedScopes !== null,
      projects_filtered: allowedProjects !== null && allowedProjects.length > 0,
    },
  };
}

// ── Git chunks sync ───────────────────────────────────────────────────────────

export interface SyncManifestEntry {
  chunk_id: string;
  hash: string;
  size_bytes: number;
  created_at: string;
  seq: number;
  origin_node: string;
  schema_version: number;
  mutations: number;
}

export interface SyncManifest {
  format: typeof SYNC_MANIFEST_FORMAT;
  schema_version: number;
  entries: SyncManifestEntry[];
}

const ManifestEntrySchema = z
  .object({
    chunk_id: z.string().regex(/^[0-9a-f]{64}$/),
    hash: z.string().regex(/^sha256:[0-9a-f]{64}$/),
    size_bytes: z.number().int().positive(),
    created_at: z.string(),
    seq: z.number().int().min(1),
    origin_node: z.string().min(1),
    schema_version: z.number().int().min(1),
    mutations: z.number().int().min(1),
  })
  .strict();

const ManifestSchema = z
  .object({
    format: z.literal(SYNC_MANIFEST_FORMAT),
    schema_version: z.literal(SYNC_SCHEMA_VERSION),
    entries: z.array(ManifestEntrySchema),
  })
  .strict();

const ChunkHeaderSchema = z
  .object({
    type: z.literal('chunk'),
    schema_version: z.literal(SYNC_SCHEMA_VERSION),
    origin_node: z.string().min(1),
  })
  .strict();

interface ChunkMutationLine {
  type: 'mutation';
  seq: number;
  id: string;
  entity: SyncEntity;
  entity_id: string;
  op: SyncOp;
  payload: Record<string, unknown>;
  base_revision: number | null;
  client_ts: string;
}

export interface GitExportOptions {
  repo: MemoryRepository;
  workspaceId: string;
  actorId?: string | null;
  dir: string;
  now?: string;
  includePrompts?: boolean;
  includePrivate?: boolean;
}

export interface GitExportResult {
  dir: string;
  target_key: string;
  node_id: string;
  chunk_id: string | null;
  chunks_created: number;
  chunks_unchanged: number;
  mutations: number;
  manifest_entries: number;
  includes_prompts: boolean;
  policy: {
    private_excluded: boolean;
    prompts_excluded: boolean;
    drafts_excluded: boolean;
    scopes: string[];
  };
}

function manifestPath(dir: string): string {
  return path.join(dir, 'manifest.json');
}

function chunksDir(dir: string): string {
  return path.join(dir, 'chunks');
}

function chunkFilePath(dir: string, chunkId: string): string {
  return path.join(chunksDir(dir), `${chunkId}.jsonl.gz`);
}

export function readSyncManifest(dir: string): SyncManifest {
  const file = manifestPath(dir);
  if (!fs.existsSync(file)) {
    return { format: SYNC_MANIFEST_FORMAT, schema_version: SYNC_SCHEMA_VERSION, entries: [] };
  }
  let manifestStat: fs.Stats;
  try {
    manifestStat = fs.statSync(file);
  } catch {
    throw new MemoriumError(
      'integrity_failed',
      'Sync manifest could not be read.',
      'Verify the sync directory is trusted and contains only Memorium sync data.',
      { file: 'manifest.json' },
    );
  }
  if (manifestStat.size > SYNC_MAX_MANIFEST_BYTES) {
    throw new MemoriumError(
      'integrity_failed',
      'Sync manifest exceeds the size limit.',
      'Reject oversized sync directories; re-export from a healthy node.',
      { file: 'manifest.json', limit_bytes: SYNC_MAX_MANIFEST_BYTES },
    );
  }
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8')) as unknown;
  } catch {
    throw new MemoriumError(
      'integrity_failed',
      'Sync manifest is not valid JSON.',
      'Restore manifest.json from the shared sync directory or re-export from a healthy node.',
      { file: 'manifest.json' },
    );
  }
  const parsed = ManifestSchema.safeParse(raw);
  if (!parsed.success) {
    throw new MemoriumError(
      'integrity_failed',
      'Sync manifest does not match the expected schema.',
      'Verify the sync directory is trusted and contains only Memorium sync data.',
      { file: 'manifest.json' },
    );
  }
  if (parsed.data.entries.length > SYNC_MAX_MANIFEST_ENTRIES) {
    throw new MemoriumError(
      'integrity_failed',
      'Sync manifest contains too many entries.',
      'Reject oversized sync directories; re-export from a healthy node.',
      { file: 'manifest.json', limit_entries: SYNC_MAX_MANIFEST_ENTRIES },
    );
  }
  return parsed.data;
}

function writeManifestAtomic(dir: string, manifest: SyncManifest): void {
  fs.mkdirSync(dir, { recursive: true });
  const file = manifestPath(dir);
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, file);
}

function serializeMutationLine(mutation: SyncMutation, seq: number): string {
  const line: ChunkMutationLine = {
    type: 'mutation',
    seq,
    id: mutation.id,
    entity: mutation.entity,
    entity_id: mutation.entity_id,
    op: mutation.op,
    payload: mutation.payload,
    base_revision: mutation.base_revision,
    client_ts: mutation.client_ts,
  };
  return JSON.stringify(line);
}

function buildChunks(mutations: SyncMutation[], originNode: string): Array<{ mutations: SyncMutation[]; lines: string[] }> {
  const result: Array<{ mutations: SyncMutation[]; lines: string[] }> = [];
  let current: SyncMutation[] = [];
  let currentBytes = 0;
  const header = JSON.stringify({
    type: 'chunk',
    schema_version: SYNC_SCHEMA_VERSION,
    origin_node: originNode,
  });
  const flush = (): void => {
    if (current.length === 0) return;
    const lines = [header, ...current.map((mutation, index) => serializeMutationLine(mutation, index + 1))];
    result.push({ mutations: current, lines });
    current = [];
    currentBytes = 0;
  };
  for (const mutation of mutations) {
    const lineBytes = Buffer.byteLength(serializeMutationLine(mutation, 1), 'utf8') + 1;
    if (
      current.length >= SYNC_MAX_MUTATIONS_PER_CHUNK ||
      (current.length > 0 && currentBytes + lineBytes > 2 * 1024 * 1024)
    ) {
      flush();
    }
    current.push(mutation);
    currentBytes += lineBytes;
  }
  flush();
  return result;
}

export function gitExportSync(options: GitExportOptions): GitExportResult {
  const repo = options.repo;
  const workspaceId = options.workspaceId;
  const dir = path.resolve(options.dir);
  const now = options.now ?? new Date().toISOString();
  const workspace = repo.getWorkspaceById(workspaceId);
  if (!workspace) {
    throw new MemoriumError('not_found', 'Workspace not found.', 'Initialize the database first.');
  }
  const settings = resolveSettings(workspace.settings_json, workspace.kind);
  const includePrompts = options.includePrompts === true;
  if (includePrompts && !settings.shared_transport_allow_prompts) {
    throw new MemoriumError(
      'privacy_blocked',
      'Prompts cannot be exported to Git sync by policy.',
      'Prompts stay local unless an owner enables shared_transport_allow_prompts; prompts are never included by default.',
    );
  }
  if (options.includePrivate === true && !settings.shared_transport_allow_private) {
    throw new MemoriumError(
      'scope_forbidden',
      'Private entries cannot be exported to Git sync by policy.',
      'Private data stays on the device; an owner must explicitly enable shared_transport_allow_private.',
      { scope: 'private' },
    );
  }
  const nodeId = ensureNodeIdentity(repo, now);
  const targetKey = targetKeyForGit(dir);
  const mutations = collectEligibleLocalMutations(repo, workspaceId, settings, {
    includePrompts,
  });
  // The export side re-validates privacy even when the database was written before policies existed.
  for (const mutation of mutations) {
    if (mutation.entity !== 'prompt') {
      validateTransportPrivacy(mutation.payload, settings, true, mutation.entity);
    } else {
      scanPayloadForSecrets(mutation.payload);
    }
  }
  fs.mkdirSync(chunksDir(dir), { recursive: true });
  const manifest = readSyncManifest(dir);
  const knownChunks = new Set(manifest.entries.map((entry) => entry.chunk_id));
  let nextSeq =
    manifest.entries.reduce((max, entry) => Math.max(max, entry.seq), 0) + 1;
  const chunks = buildChunks(mutations, nodeId);
  let chunksCreated = 0;
  let chunksUnchanged = 0;
  let lastChunkId: string | null = null;
  const db = repo.database();
  for (const chunk of chunks) {
    const plain = Buffer.from(`${chunk.lines.join('\n')}\n`, 'utf8');
    if (plain.length > SYNC_MAX_CHUNK_UNCOMPRESSED_BYTES) {
      throw new MemoriumError('invalid_argument', 'Sync chunk exceeds maximum uncompressed size.', 'Reduce local changes per export or raise the chunk limit.', { bytes: plain.length });
    }
    const compressed = gzipSync(plain, { level: 9 });
    const chunkId = sha256Buffer(compressed);
    const hash = `sha256:${chunkId}`;
    const file = chunkFilePath(dir, chunkId);
    const fileExists = fs.existsSync(file);
    let createdThisChunk = false;
    if (fileExists) {
      const existing = fs.readFileSync(file);
      if (sha256Buffer(existing) !== chunkId) {
        throw new MemoriumError(
          'integrity_failed',
          'Existing sync chunk content does not match its hash ID.',
          'Never rewrite existing chunks; restore the chunk from another node or remove only the corrupted copy explicitly.',
          { chunk_id: chunkId },
        );
      }
      chunksUnchanged += 1;
    } else {
      try {
        fs.writeFileSync(file, compressed, { flag: 'wx', mode: 0o644 });
        createdThisChunk = true;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
          const existing = fs.readFileSync(file);
          if (sha256Buffer(existing) !== chunkId) {
            throw new MemoriumError('integrity_failed', 'Existing sync chunk content does not match its hash ID.', 'Do not overwrite existing chunks; investigate the sync directory.');
          }
          chunksUnchanged += 1;
        } else {
          throw error;
        }
      }
    }
    if (createdThisChunk) chunksCreated += 1;
    lastChunkId = chunkId;
    db.run(
      `INSERT OR IGNORE INTO sync_chunks (chunk_id, schema_version, origin_node, seq, content_hash, size_bytes, manifest_entry_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      chunkId,
      SYNC_SCHEMA_VERSION,
      nodeId,
      manifest.entries.find((entry) => entry.chunk_id === chunkId)?.seq ?? nextSeq,
      hash,
      compressed.length,
      JSON.stringify({ mutations: chunk.mutations.length }),
      now,
    );
    if (!knownChunks.has(chunkId)) {
      const entry: SyncManifestEntry = {
        chunk_id: chunkId,
        hash,
        size_bytes: compressed.length,
        created_at: now,
        seq: nextSeq,
        origin_node: nodeId,
        schema_version: SYNC_SCHEMA_VERSION,
        mutations: chunk.mutations.length,
      };
      manifest.entries.push(entry);
      knownChunks.add(chunkId);
      nextSeq += 1;
      db.run(
        `INSERT OR IGNORE INTO sync_chunk_targets (target_key, chunk_id, workspace_id, seq, status, applied_at, result_json)
         VALUES (?, ?, ?, ?, 'applied', ?, ?)`,
        targetKey,
        chunkId,
        workspaceId,
        entry.seq,
        now,
        JSON.stringify({ owned_by_origin: true, mutations: chunk.mutations.length }),
      );
    }
  }
  writeManifestAtomic(dir, manifest);
  db.run(
    `INSERT INTO sync_targets (workspace_id, target_key, kind, location, cursor_seq, last_pull_at, last_push_at, status_json, created_at, updated_at)
     VALUES (?, ?, 'git', ?, ?, NULL, ?, ?, ?, ?)
     ON CONFLICT(workspace_id, target_key) DO UPDATE SET
       location = excluded.location,
       last_push_at = excluded.last_push_at,
       status_json = excluded.status_json,
       updated_at = excluded.updated_at`,
    workspaceId,
    targetKey,
    dir,
    manifest.entries.reduce((max, entry) => Math.max(max, entry.seq), 0),
    now,
    JSON.stringify({ mutations: mutations.length, chunks_created: chunksCreated, chunks_unchanged: chunksUnchanged }),
    now,
    now,
  );
  if (includePrompts) {
    appendAuditEntry(
      repo,
      {
        workspaceId,
        actorId: options.actorId ?? null,
        action: 'sync.git_export_prompts',
        entityType: 'workspace',
        entityId: workspaceId,
        payload: { shared_transport_allow_prompts: true, target: 'git', mutations: mutations.length },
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
    actor_id: options.actorId ?? null,
    host: null,
    event_type: 'sync',
    entity_type: 'workspace',
    entity_id: workspaceId,
    query_hash: null,
    trigger: 'git_export',
    latency_ms: 0,
    tokens_estimate: null,
    metadata_json: JSON.stringify({
      target: 'git',
      chunks_created: chunksCreated,
      chunks_unchanged: chunksUnchanged,
      mutations: mutations.length,
      includes_prompts: includePrompts,
    }),
  });
  return {
    dir,
    target_key: targetKey,
    node_id: nodeId,
    chunk_id: lastChunkId,
    chunks_created: chunksCreated,
    chunks_unchanged: chunksUnchanged,
    mutations: mutations.length,
    manifest_entries: manifest.entries.length,
    includes_prompts: includePrompts,
    policy: {
      private_excluded: !options.includePrivate,
      prompts_excluded: !includePrompts,
      drafts_excluded: true,
      scopes: settings.global_sharing_enabled ? ['project', 'team', 'global'] : ['project', 'team'],
    },
  };
}

export interface GitImportOptions {
  repo: MemoryRepository;
  workspaceId: string;
  dir: string;
  actorId?: string | null;
  now?: string;
  targetKey?: string;
  settings?: Settings;
}

export interface GitImportResult {
  dir: string;
  target_key: string;
  manifest_entries: number;
  chunks_seen: number;
  chunks_applied: number;
  chunks_skipped: number;
  chunks_rejected: number;
  chunks_owned: number;
  mutations_applied: number;
  mutations_duplicate: number;
  conflicts: number;
  next_seq: number;
  pending_chunks: number;
}

function markRejectedChunk(
  repo: MemoryRepository,
  workspaceId: string,
  targetKey: string,
  entry: SyncManifestEntry,
  now: string,
  reason: string,
): void {
  const db = repo.database();
  db.run(
    `INSERT OR IGNORE INTO sync_chunks (chunk_id, schema_version, origin_node, seq, content_hash, size_bytes, manifest_entry_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    entry.chunk_id,
    entry.schema_version,
    entry.origin_node,
    entry.seq,
    entry.hash,
    entry.size_bytes,
    JSON.stringify(entry),
    now,
  );
  db.run(
    `INSERT INTO sync_chunk_targets (target_key, chunk_id, workspace_id, seq, status, applied_at, result_json)
     VALUES (?, ?, ?, ?, 'rejected', ?, ?)
     ON CONFLICT(target_key, chunk_id) DO UPDATE SET status = 'rejected', applied_at = excluded.applied_at, result_json = excluded.result_json`,
    targetKey,
    entry.chunk_id,
    workspaceId,
    entry.seq,
    now,
    JSON.stringify({ error: truncateUtf8(redactText(reason).value, 500).value }),
  );
}

export function gitImportSync(options: GitImportOptions): GitImportResult {
  const repo = options.repo;
  const workspaceId = options.workspaceId;
  const dir = path.resolve(options.dir);
  const now = options.now ?? new Date().toISOString();
  const workspace = repo.getWorkspaceById(workspaceId);
  if (!workspace) {
    throw new MemoriumError('not_found', 'Workspace not found.', 'Initialize the database first.');
  }
  const settings = options.settings ?? resolveSettings(workspace.settings_json, workspace.kind);
  const nodeId = ensureNodeIdentity(repo, now);
  const targetKey = options.targetKey ?? targetKeyForGit(dir);
  const manifest = readSyncManifest(dir);
  const entries = [...manifest.entries].sort((a, b) => a.seq - b.seq);
  const db = repo.database();
  let chunksApplied = 0;
  let chunksSkipped = 0;
  let chunksRejected = 0;
  let chunksOwned = 0;
  let mutationsApplied = 0;
  let mutationsDuplicate = 0;
  let conflicts = 0;
  let maxSeq = 0;
  for (const entry of entries) {
    maxSeq = Math.max(maxSeq, entry.seq);
    const state = db.get(
      'SELECT status FROM sync_chunk_targets WHERE target_key = ? AND chunk_id = ?',
      targetKey,
      entry.chunk_id,
    );
    if (state) {
      chunksSkipped += 1;
      continue;
    }
    if (entry.origin_node === nodeId) {
      db.run(
        `INSERT OR IGNORE INTO sync_chunks (chunk_id, schema_version, origin_node, seq, content_hash, size_bytes, manifest_entry_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        entry.chunk_id,
        entry.schema_version,
        entry.origin_node,
        entry.seq,
        entry.hash,
        entry.size_bytes,
        JSON.stringify(entry),
        now,
      );
      db.run(
        `INSERT OR IGNORE INTO sync_chunk_targets (target_key, chunk_id, workspace_id, seq, status, applied_at, result_json)
         VALUES (?, ?, ?, ?, 'applied', ?, ?)`,
        targetKey,
        entry.chunk_id,
        workspaceId,
        entry.seq,
        now,
        JSON.stringify({ owned_by_origin: true }),
      );
      chunksOwned += 1;
      chunksSkipped += 1;
      continue;
    }
    const file = chunkFilePath(dir, entry.chunk_id);
    if (!fs.existsSync(file)) {
      markRejectedChunk(repo, workspaceId, targetKey, entry, now, 'chunk file missing');
      chunksRejected += 1;
      throw new MemoriumError(
        'integrity_failed',
        'Sync chunk file is missing for a manifest entry.',
        'Restore chunks/<id>.jsonl.gz from a healthy node before importing.',
        { chunk_id: entry.chunk_id, seq: entry.seq },
      );
    }
    let compressed: Buffer;
    try {
      const chunkStat = fs.statSync(file);
      if (chunkStat.size > SYNC_MAX_CHUNK_COMPRESSED_BYTES) {
        markRejectedChunk(repo, workspaceId, targetKey, entry, now, 'chunk file exceeds compressed size limit');
        chunksRejected += 1;
        throw new MemoriumError(
          'integrity_failed',
          'Sync chunk file exceeds the compressed size limit.',
          'Reject oversized chunks; re-export from a healthy node.',
          { chunk_id: entry.chunk_id, limit_bytes: SYNC_MAX_CHUNK_COMPRESSED_BYTES },
        );
      }
      compressed = fs.readFileSync(file);
    } catch (error) {
      if (error instanceof MemoriumError) throw error;
      markRejectedChunk(repo, workspaceId, targetKey, entry, now, 'chunk file unreadable');
      chunksRejected += 1;
      throw new MemoriumError('integrity_failed', 'Sync chunk file could not be read.', 'Check filesystem permissions and the sync directory.', { chunk_id: entry.chunk_id });
    }
    if (
      compressed.length > SYNC_MAX_CHUNK_COMPRESSED_BYTES ||
      compressed.length !== entry.size_bytes ||
      `sha256:${sha256Buffer(compressed)}` !== entry.hash ||
      sha256Buffer(compressed) !== entry.chunk_id
    ) {
      markRejectedChunk(repo, workspaceId, targetKey, entry, now, 'checksum or size mismatch');
      chunksRejected += 1;
      throw new MemoriumError(
        'integrity_failed',
        'Sync chunk checksum or size does not match its manifest entry.',
        'The chunk is corrupted or the manifest was edited; discard the untrusted directory and re-pull.',
        { chunk_id: entry.chunk_id, seq: entry.seq },
      );
    }
    let plain: Buffer;
    try {
      plain = gunzipSync(compressed, { maxOutputLength: SYNC_MAX_CHUNK_UNCOMPRESSED_BYTES });
    } catch {
      markRejectedChunk(repo, workspaceId, targetKey, entry, now, 'gzip decompression failed or exceeded limit');
      chunksRejected += 1;
      throw new MemoriumError(
        'integrity_failed',
        'Sync chunk is not valid gzip or exceeds the decompression limit.',
        'Reject gzip bombs by using only trusted sync directories; re-export the chunk from a healthy node.',
        { chunk_id: entry.chunk_id },
      );
    }
    const text = plain.toString('utf8');
    const lines = text.split('\n').filter((line) => line.length > 0);
    if (lines.length !== entry.mutations + 1) {
      markRejectedChunk(repo, workspaceId, targetKey, entry, now, 'mutation count mismatch');
      chunksRejected += 1;
      throw new MemoriumError('integrity_failed', 'Sync chunk mutation count does not match manifest.', 'Re-export from a healthy node.', { chunk_id: entry.chunk_id });
    }
    let header: unknown;
    try {
      header = JSON.parse(lines[0] ?? '') as unknown;
    } catch {
      markRejectedChunk(repo, workspaceId, targetKey, entry, now, 'chunk header invalid JSON');
      chunksRejected += 1;
      throw new MemoriumError('integrity_failed', 'Sync chunk header is not valid JSON.', 'Re-export the chunk.', { chunk_id: entry.chunk_id });
    }
    const parsedHeader = ChunkHeaderSchema.safeParse(header);
    if (!parsedHeader.success || parsedHeader.data.origin_node !== entry.origin_node) {
      markRejectedChunk(repo, workspaceId, targetKey, entry, now, 'chunk header schema/origin mismatch');
      chunksRejected += 1;
      throw new MemoriumError('integrity_failed', 'Sync chunk header does not match its manifest entry.', 'Re-export from a healthy node.', { chunk_id: entry.chunk_id });
    }
    const parsedMutations: SyncMutation[] = [];
    for (const line of lines.slice(1)) {
      let record: Record<string, unknown> | null;
      try {
        record = asRecord(JSON.parse(line) as unknown);
      } catch {
        markRejectedChunk(repo, workspaceId, targetKey, entry, now, 'mutation line invalid JSON');
        chunksRejected += 1;
        throw new MemoriumError('integrity_failed', 'Sync chunk contains an invalid JSON line.', 'Re-export the chunk.', { chunk_id: entry.chunk_id });
      }
      if (!record || record.type !== 'mutation') {
        markRejectedChunk(repo, workspaceId, targetKey, entry, now, 'unexpected chunk line');
        chunksRejected += 1;
        throw new MemoriumError('integrity_failed', 'Sync chunk line is not a mutation record.', 'Re-export the chunk.', { chunk_id: entry.chunk_id });
      }
      try {
        const mutation = normalizeSyncMutation(record, { now });
        if (mutation.op === 'upsert' || mutation.op === 'restore') {
          validateSyncPayload(mutation.entity, mutation.payload);
        } else if (!str(mutation.payload.id)) {
          throw new Error('delete mutation without payload.id');
        }
        parsedMutations.push(mutation);
      } catch {
        markRejectedChunk(repo, workspaceId, targetKey, entry, now, 'mutation schema validation failed');
        chunksRejected += 1;
        throw new MemoriumError('integrity_failed', 'Sync chunk contains a mutation with an invalid schema.', 'Re-export the chunk from a compatible Memorium node.', { chunk_id: entry.chunk_id });
      }
    }
    let applied = 0;
    let duplicate = 0;
    let chunkConflicts = 0;
    for (const mutation of parsedMutations) {
      const result = applySyncMutation(
        { repo, workspaceId, actorId: options.actorId ?? null, settings, now },
        mutation,
        { sharedTransport: true, originNode: entry.origin_node, actorId: options.actorId ?? null },
      );
      if (result.status === 'applied') applied += 1;
      else if (result.status === 'duplicate') duplicate += 1;
      else if (result.status === 'conflict') chunkConflicts += 1;
    }
    mutationsApplied += applied;
    mutationsDuplicate += duplicate;
    conflicts += chunkConflicts;
    chunksApplied += 1;
    db.run(
      `INSERT OR IGNORE INTO sync_chunks (chunk_id, schema_version, origin_node, seq, content_hash, size_bytes, manifest_entry_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      entry.chunk_id,
      entry.schema_version,
      entry.origin_node,
      entry.seq,
      entry.hash,
      entry.size_bytes,
      JSON.stringify(entry),
      now,
    );
    db.run(
      `INSERT INTO sync_chunk_targets (target_key, chunk_id, workspace_id, seq, status, applied_at, result_json)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(target_key, chunk_id) DO NOTHING`,
      targetKey,
      entry.chunk_id,
      workspaceId,
      entry.seq,
      chunkConflicts > 0 ? 'conflict' : 'applied',
      now,
      JSON.stringify({
        applied,
        duplicate,
        conflicts: chunkConflicts,
        origin_node: entry.origin_node,
      }),
    );
  }
  db.run(
    `INSERT INTO sync_targets (workspace_id, target_key, kind, location, cursor_seq, last_pull_at, last_push_at, status_json, created_at, updated_at)
     VALUES (?, ?, 'git', ?, ?, ?, NULL, ?, ?, ?)
     ON CONFLICT(workspace_id, target_key) DO UPDATE SET
       location = excluded.location,
       cursor_seq = MAX(sync_targets.cursor_seq, excluded.cursor_seq),
       last_pull_at = excluded.last_pull_at,
       status_json = excluded.status_json,
       updated_at = excluded.updated_at`,
    workspaceId,
    targetKey,
    dir,
    maxSeq,
    now,
    JSON.stringify({
      chunks_applied: chunksApplied,
      chunks_skipped: chunksSkipped,
      conflicts,
    }),
    now,
    now,
  );
  const pending = entries.filter((entry) => {
    const state = db.get(
      'SELECT status FROM sync_chunk_targets WHERE target_key = ? AND chunk_id = ?',
      targetKey,
      entry.chunk_id,
    );
    return !state;
  }).length;
  repo.insertLedgerEvent({
    id: newId('ledger'),
    ts: now,
    workspace_id: workspaceId,
    project_id: null,
    session_id: null,
    actor_id: options.actorId ?? null,
    host: null,
    event_type: 'sync',
    entity_type: 'workspace',
    entity_id: workspaceId,
    query_hash: null,
    trigger: 'git_import',
    latency_ms: 0,
    tokens_estimate: null,
    metadata_json: JSON.stringify({
      target: 'git',
      chunks_applied: chunksApplied,
      chunks_skipped: chunksSkipped,
      mutations_applied: mutationsApplied,
      mutations_duplicate: mutationsDuplicate,
      conflicts,
    }),
  });
  return {
    dir,
    target_key: targetKey,
    manifest_entries: entries.length,
    chunks_seen: entries.length,
    chunks_applied: chunksApplied,
    chunks_skipped: chunksSkipped,
    chunks_rejected: chunksRejected,
    chunks_owned: chunksOwned,
    mutations_applied: mutationsApplied,
    mutations_duplicate: mutationsDuplicate,
    conflicts,
    next_seq: maxSeq,
    pending_chunks: pending,
  };
}

export interface GitVerifyResult {
  dir: string;
  manifest_ok: boolean;
  entries: number;
  ok_chunks: number;
  corrupt_chunks: Array<{ chunk_id: string; reason: string }>;
  errors: string[];
}

export function verifyGitSyncDirectory(dir: string): GitVerifyResult {
  const resolved = path.resolve(dir);
  const result: GitVerifyResult = {
    dir: resolved,
    manifest_ok: true,
    entries: 0,
    ok_chunks: 0,
    corrupt_chunks: [],
    errors: [],
  };
  try {
    const manifest = readSyncManifest(resolved);
    result.entries = manifest.entries.length;
    const seen = new Set<string>();
    for (const entry of manifest.entries) {
      if (seen.has(entry.chunk_id)) {
        result.errors.push(`duplicate manifest chunk_id ${entry.chunk_id}`);
      }
      seen.add(entry.chunk_id);
      const file = chunkFilePath(resolved, entry.chunk_id);
      if (!fs.existsSync(file)) {
        result.corrupt_chunks.push({ chunk_id: entry.chunk_id, reason: 'missing' });
        continue;
      }
      const compressedStat = fs.statSync(file);
      if (compressedStat.size > SYNC_MAX_CHUNK_COMPRESSED_BYTES) {
        result.corrupt_chunks.push({ chunk_id: entry.chunk_id, reason: 'compressed size exceeds limit' });
        continue;
      }
      const compressed = fs.readFileSync(file);
      if (
        compressed.length !== entry.size_bytes ||
        `sha256:${sha256Buffer(compressed)}` !== entry.hash ||
        sha256Buffer(compressed) !== entry.chunk_id
      ) {
        result.corrupt_chunks.push({ chunk_id: entry.chunk_id, reason: 'checksum/size mismatch' });
        continue;
      }
      try {
        const plain = gunzipSync(compressed, { maxOutputLength: SYNC_MAX_CHUNK_UNCOMPRESSED_BYTES });
        const lines = plain.toString('utf8').split('\n').filter((line) => line.length > 0);
        const header = ChunkHeaderSchema.safeParse(JSON.parse(lines[0] ?? '') as unknown);
        if (!header.success || header.data.origin_node !== entry.origin_node || lines.length !== entry.mutations + 1) {
          result.corrupt_chunks.push({ chunk_id: entry.chunk_id, reason: 'header/count mismatch' });
          continue;
        }
        result.ok_chunks += 1;
      } catch {
        result.corrupt_chunks.push({ chunk_id: entry.chunk_id, reason: 'gzip/JSON invalid' });
      }
    }
  } catch (error) {
    result.manifest_ok = false;
    result.errors.push(error instanceof Error ? error.message : 'manifest invalid');
  }
  return result;
}

export interface SyncStatusResult {
  workspace_id: string;
  node_id: string;
  git_dir: string;
  manifest_entries: number;
  pending_chunks: number;
  applied_chunks: number;
  rejected_chunks: number;
  corrupt_chunks: Array<{ chunk_id: string; reason: string }>;
  conflicts_open: number;
  queue: Record<string, number>;
  targets: Array<{
    target_key: string;
    kind: string;
    location: string;
    cursor_seq: number;
    last_pull_at: string | null;
    last_push_at: string | null;
  }>;
  import_batches: { completed: number; rolled_back: number; failed: number; pending: number };
  mutations: number;
  tombstones: number;
}

export function syncStatus(options: {
  repo: MemoryRepository;
  workspaceId: string;
  dir: string;
  now?: string;
}): SyncStatusResult {
  const repo = options.repo;
  const workspaceId = options.workspaceId;
  const dir = path.resolve(options.dir);
  const db = repo.database();
  const nodeId = ensureNodeIdentity(repo, options.now);
  const targetKey = targetKeyForGit(dir);
  let manifestEntries = 0;
  let pendingChunks = 0;
  let corrupt: Array<{ chunk_id: string; reason: string }> = [];
  try {
    const manifest = readSyncManifest(dir);
    manifestEntries = manifest.entries.length;
    const verify = verifyGitSyncDirectory(dir);
    corrupt = verify.corrupt_chunks;
    pendingChunks = manifest.entries.filter((entry) => {
      if (entry.origin_node === nodeId) return false;
      const state = db.get(
        'SELECT status FROM sync_chunk_targets WHERE target_key = ? AND chunk_id = ?',
        targetKey,
        entry.chunk_id,
      );
      return !state;
    }).length;
  } catch {
    corrupt = [{ chunk_id: 'manifest', reason: 'manifest invalid' }];
  }
  const applied = db.get(
    "SELECT COUNT(*) AS count FROM sync_chunk_targets WHERE workspace_id = ? AND status IN ('applied','duplicate','conflict')",
    workspaceId,
  );
  const rejected = db.get(
    "SELECT COUNT(*) AS count FROM sync_chunk_targets WHERE workspace_id = ? AND status = 'rejected'",
    workspaceId,
  );
  const conflictsRow = db.get(
    "SELECT COUNT(*) AS count FROM sync_conflicts WHERE workspace_id = ? AND status = 'open'",
    workspaceId,
  );
  const queue: Record<string, number> = { pending: 0, retry: 0, synced: 0, conflict: 0, failed: 0 };
  for (const row of db.all(
    'SELECT status, COUNT(*) AS count FROM sync_offline_queue WHERE workspace_id = ? GROUP BY status',
    workspaceId,
  )) {
    queue[String(row.status)] = Number(row.count);
  }
  const targets = db
    .all('SELECT * FROM sync_targets WHERE workspace_id = ? ORDER BY target_key ASC', workspaceId)
    .map((row) => ({
      target_key: String(row.target_key),
      kind: String(row.kind),
      location: String(row.location ?? ''),
      cursor_seq: Number(row.cursor_seq ?? 0),
      last_pull_at: row.last_pull_at == null ? null : String(row.last_pull_at),
      last_push_at: row.last_push_at == null ? null : String(row.last_push_at),
    }));
  const batchCounts = { completed: 0, rolled_back: 0, failed: 0, pending: 0 };
  for (const row of db.all(
    'SELECT status, COUNT(*) AS count FROM import_batches WHERE workspace_id = ? GROUP BY status',
    workspaceId,
  )) {
    const key = String(row.status);
    if (key === 'completed' || key === 'rolled_back' || key === 'failed' || key === 'pending') {
      batchCounts[key] = Number(row.count);
    }
  }
  const mutationCount = db.get('SELECT COUNT(*) AS count FROM sync_mutations WHERE workspace_id = ?', workspaceId);
  const tombstoneCount = db.get('SELECT COUNT(*) AS count FROM sync_tombstones WHERE workspace_id = ?', workspaceId);
  return {
    workspace_id: workspaceId,
    node_id: nodeId,
    git_dir: dir,
    manifest_entries: manifestEntries,
    pending_chunks: pendingChunks,
    applied_chunks: Number(applied?.count ?? 0),
    rejected_chunks: Number(rejected?.count ?? 0),
    corrupt_chunks: corrupt,
    conflicts_open: Number(conflictsRow?.count ?? 0),
    queue,
    targets,
    import_batches: batchCounts,
    mutations: Number(mutationCount?.count ?? 0),
    tombstones: Number(tombstoneCount?.count ?? 0),
  };
}

// ── Conflict resolution ──────────────────────────────────────────────────────

export function listSyncConflicts(
  repo: MemoryRepository,
  workspaceId: string,
  filter: { status?: string; limit?: number } = {},
): Array<Record<string, unknown>> {
  const clauses = ['workspace_id = ?'];
  const params: Array<string | number> = [workspaceId];
  if (filter.status) {
    clauses.push('status = ?');
    params.push(filter.status);
  }
  const limit = Math.min(Math.max(filter.limit ?? 100, 1), 500);
  return repo
    .database()
    .all(
      `SELECT * FROM sync_conflicts WHERE ${clauses.join(' AND ')} ORDER BY created_at DESC, id DESC LIMIT ?`,
      ...params,
      limit,
    )
    .map((row) => ({
      id: String(row.id),
      workspace_id: String(row.workspace_id),
      entity: String(row.entity),
      entity_id: String(row.entity_id),
      mutation_id: row.mutation_id == null ? null : String(row.mutation_id),
      kind: String(row.kind),
      local_revision: row.local_revision == null ? null : Number(row.local_revision),
      incoming_revision: row.incoming_revision == null ? null : Number(row.incoming_revision),
      local_payload: parseJsonObject(row.local_payload_json),
      incoming_payload: parseJsonObject(row.incoming_payload_json),
      status: String(row.status),
      resolution: parseJsonObject(row.resolution_json),
      resolved_by: row.resolved_by == null ? null : String(row.resolved_by),
      resolved_at: row.resolved_at == null ? null : String(row.resolved_at),
      created_at: String(row.created_at),
      updated_at: String(row.updated_at),
    }));
}

export function resolveSyncConflict(options: {
  repo: MemoryRepository;
  workspaceId: string;
  conflictId: string;
  resolution: 'keep_local' | 'take_remote' | 'dismissed';
  actorId?: string | null;
  now?: string;
  /** False for member roles: take_remote requires owner/approver. */
  canApprove?: boolean;
}): Record<string, unknown> {
  const repo = options.repo;
  const db = repo.database();
  const now = options.now ?? new Date().toISOString();
  const row = db.get(
    'SELECT * FROM sync_conflicts WHERE workspace_id = ? AND id = ?',
    options.workspaceId,
    options.conflictId,
  );
  if (!row) {
    throw new MemoriumError('not_found', 'Sync conflict not found.', 'List open conflicts with "memorium sync conflicts".', { entity: 'sync_conflict' });
  }
  if (String(row.status) !== 'open') {
    throw new MemoriumError(
      'sync_conflict',
      'Sync conflict is already resolved.',
      'Open a new conflict only when a later mutation collides again.',
      { conflict_id: options.conflictId, status: String(row.status) },
    );
  }
  const workspace = repo.getWorkspaceById(options.workspaceId);
  const settings = resolveSettings(workspace?.settings_json, workspace?.kind);
  let applied: SyncApplyResult | null = null;
  if (options.resolution === 'take_remote') {
    if (options.canApprove === false) {
      throw new MemoriumError(
        'forbidden',
        'Only owner or approver roles can resolve a sync conflict by taking the remote version.',
        'Use keep_local/dismissed with a member token, or resolve with an approver/owner token.',
        { conflict_id: options.conflictId, entity: String(row.entity) },
      );
    }
    const payload = parseJsonObject(row.incoming_payload_json);
    const entity = String(row.entity) as SyncEntity;
    const mutation: SyncMutation = {
      id: `resolve_${options.conflictId}`,
      entity,
      entity_id: String(row.entity_id),
      op: String(row.op ?? 'upsert') === 'delete' ? 'delete' : 'upsert',
      payload: payload.id ? payload : { ...payload, id: String(row.entity_id) },
      base_revision: null,
      client_ts: now,
    };
    applied = applySyncMutation(
      { repo, workspaceId: options.workspaceId, actorId: options.actorId ?? null, settings, now },
      mutation,
      { sharedTransport: true, actorId: options.actorId ?? null, originNode: 'server', force: true, canApprove: true },
    );
  }
  const status = options.resolution === 'take_remote' ? 'resolved_take_remote' : options.resolution === 'keep_local' ? 'resolved_keep_local' : 'dismissed';
  db.run(
    `UPDATE sync_conflicts SET status = ?, resolution_json = ?, resolved_by = ?, resolved_at = ?, updated_at = ? WHERE workspace_id = ? AND id = ?`,
    status,
    JSON.stringify({ resolution: options.resolution, applied: applied ? { status: applied.status, revision: applied.revision } : null }),
    options.actorId ?? null,
    now,
    now,
    options.workspaceId,
    options.conflictId,
  );
  appendAuditEntry(
    repo,
    {
      workspaceId: options.workspaceId,
      actorId: options.actorId ?? null,
      action: 'sync.conflict_resolve',
      entityType: String(row.entity),
      entityId: String(row.entity_id),
      payload: { conflict_id: options.conflictId, kind: String(row.kind), resolution: options.resolution, applied_status: applied?.status ?? null },
      ts: now,
    },
    now,
  );
  return {
    id: options.conflictId,
    status,
    resolution: options.resolution,
    applied,
  };
}

// ── Offline queue ────────────────────────────────────────────────────────────

export interface OfflineQueueRow {
  seq: number;
  id: string;
  workspace_id: string;
  target_key: string;
  entity: string;
  entity_id: string;
  op: SyncOp;
  payload: Record<string, unknown>;
  base_revision: number | null;
  client_ts: string;
  status: string;
  attempts: number;
  next_retry_at: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

function mapQueueRow(row: Record<string, unknown>): OfflineQueueRow {
  return {
    seq: Number(row.seq),
    id: String(row.id),
    workspace_id: String(row.workspace_id),
    target_key: String(row.target_key),
    entity: String(row.entity),
    entity_id: String(row.entity_id),
    op: String(row.op) as SyncOp,
    payload: parseJsonObject(row.payload_json),
    base_revision: row.base_revision == null ? null : Number(row.base_revision),
    client_ts: String(row.client_ts),
    status: String(row.status),
    attempts: Number(row.attempts ?? 0),
    next_retry_at: row.next_retry_at == null ? null : String(row.next_retry_at),
    last_error: row.last_error == null ? null : String(row.last_error),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

export function enqueueOfflineMutation(options: {
  repo: MemoryRepository;
  workspaceId: string;
  targetKey: string;
  mutation: SyncMutation;
  now?: string;
}): OfflineQueueRow {
  const now = options.now ?? new Date().toISOString();
  const db = options.repo.database();
  const existing = db.get(
    'SELECT seq FROM sync_offline_queue WHERE id = ? AND workspace_id = ?',
    options.mutation.id,
    options.workspaceId,
  );
  if (!existing) {
    db.run(
      `INSERT INTO sync_offline_queue
        (id, workspace_id, target_key, entity, entity_id, op, payload_json, base_revision, client_ts, status, attempts, next_retry_at, last_error, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, NULL, NULL, ?, ?)`,
      options.mutation.id,
      options.workspaceId,
      options.targetKey,
      options.mutation.entity,
      options.mutation.entity_id,
      options.mutation.op,
      JSON.stringify(options.mutation.payload),
      options.mutation.base_revision,
      options.mutation.client_ts,
      now,
      now,
    );
  }
  const row = db.get(
    'SELECT * FROM sync_offline_queue WHERE id = ? AND workspace_id = ?',
    options.mutation.id,
    options.workspaceId,
  );
  return mapQueueRow(row ?? {});
}

export function enqueueLocalMutationsForServer(options: {
  repo: MemoryRepository;
  workspaceId: string;
  targetKey?: string;
  includePrompts?: boolean;
  now?: string;
}): { queued: number; skipped: number } {
  const now = options.now ?? new Date().toISOString();
  const workspace = options.repo.getWorkspaceById(options.workspaceId);
  const settings = resolveSettings(workspace?.settings_json, workspace?.kind);
  const targetKey = options.targetKey ?? 'server';
  const mutations = collectEligibleLocalMutations(options.repo, options.workspaceId, settings, {
    includePrompts: options.includePrompts === true && settings.shared_transport_allow_prompts,
  });
  let queued = 0;
  let skipped = 0;
  for (const mutation of mutations) {
    const existing = options.repo
      .database()
      .get('SELECT status FROM sync_offline_queue WHERE id = ? AND workspace_id = ?', mutation.id, options.workspaceId);
    if (existing) {
      skipped += 1;
      continue;
    }
    enqueueOfflineMutation({ repo: options.repo, workspaceId: options.workspaceId, targetKey, mutation, now });
    queued += 1;
  }
  return { queued, skipped };
}

export function listOfflineQueue(options: {
  repo: MemoryRepository;
  workspaceId: string;
  targetKey?: string;
  status?: string;
  limit?: number;
}): OfflineQueueRow[] {
  const clauses = ['workspace_id = ?'];
  const params: Array<string | number> = [options.workspaceId];
  if (options.targetKey) {
    clauses.push('target_key = ?');
    params.push(options.targetKey);
  }
  if (options.status) {
    clauses.push('status = ?');
    params.push(options.status);
  }
  const limit = Math.min(Math.max(options.limit ?? 200, 1), 1000);
  return options.repo
    .database()
    .all(
      `SELECT * FROM sync_offline_queue WHERE ${clauses.join(' AND ')} ORDER BY entity ASC, seq ASC LIMIT ?`,
      ...params,
      limit,
    )
    .map(mapQueueRow);
}

function queueMutation(row: OfflineQueueRow): SyncMutation {
  return {
    id: row.id,
    entity: row.entity as SyncEntity,
    entity_id: row.entity_id,
    op: row.op,
    payload: row.payload,
    base_revision: row.base_revision,
    client_ts: row.client_ts,
  };
}

export function markOfflineQueueSuccess(
  repo: MemoryRepository,
  workspaceId: string,
  id: string,
  result: { status?: string; conflict_id?: string | null; server_seq?: number | null } | null,
  now: string,
): void {
  const status = result?.status === 'conflict' ? 'conflict' : 'synced';
  repo.database().run(
    `UPDATE sync_offline_queue SET status = ?, last_error = ?, next_retry_at = NULL, updated_at = ? WHERE workspace_id = ? AND id = ?`,
    status,
    result?.conflict_id ? `conflict:${result.conflict_id}` : null,
    now,
    workspaceId,
    id,
  );
}

export function markOfflineQueueFailure(
  repo: MemoryRepository,
  workspaceId: string,
  id: string,
  errorMessage: string,
  now: string,
): { attempts: number; next_retry_at: string; status: string } {
  const db = repo.database();
  const row = db.get('SELECT attempts FROM sync_offline_queue WHERE workspace_id = ? AND id = ?', workspaceId, id);
  const attempts = Number(row?.attempts ?? 0) + 1;
  const backoffMs = Math.min(SYNC_BACKOFF_MAX_MS, SYNC_BACKOFF_BASE_MS * 2 ** Math.min(attempts - 1, 8));
  const nextRetry = new Date(isoMs(now) + backoffMs).toISOString();
  const status = attempts >= SYNC_QUEUE_MAX_ATTEMPTS ? 'failed' : 'retry';
  db.run(
    `UPDATE sync_offline_queue SET status = ?, attempts = ?, next_retry_at = ?, last_error = ?, updated_at = ? WHERE workspace_id = ? AND id = ?`,
    status,
    attempts,
    nextRetry,
    truncateUtf8(redactText(errorMessage).value, 500).value,
    now,
    workspaceId,
    id,
  );
  return { attempts, next_retry_at: nextRetry, status };
}

export interface OfflineProcessResult {
  sent: number;
  conflicts: number;
  failed: number;
  remaining: number;
  errors: string[];
}

export async function processOfflineQueue(options: {
  repo: MemoryRepository;
  workspaceId: string;
  targetKey?: string;
  now?: () => Date;
  batchSize?: number;
  maxBatches?: number;
  sender: (mutations: SyncMutation[]) => Promise<Array<{ id: string; status?: string; conflict_id?: string | null; server_seq?: number | null }>>;
}): Promise<OfflineProcessResult> {
  const repo = options.repo;
  const db = repo.database();
  const targetKey = options.targetKey ?? 'server';
  const batchSize = Math.min(Math.max(options.batchSize ?? 50, 1), 200);
  const maxBatches = Math.max(1, options.maxBatches ?? 10);
  const nowFn = options.now ?? (() => new Date());
  let sent = 0;
  let conflicts = 0;
  let failed = 0;
  const errors: string[] = [];
  for (let batch = 0; batch < maxBatches; batch += 1) {
    const now = nowFn().toISOString();
    const rows = db
      .all(
        `SELECT * FROM sync_offline_queue
         WHERE workspace_id = ? AND target_key = ?
           AND (status = 'pending' OR (status = 'retry' AND (next_retry_at IS NULL OR next_retry_at <= ?)))
         ORDER BY entity ASC, seq ASC LIMIT ?`,
        options.workspaceId,
        targetKey,
        now,
        batchSize,
      )
      .map(mapQueueRow);
    if (rows.length === 0) break;
    const mutations = rows.map(queueMutation);
    let results: Array<{ id: string; status?: string; conflict_id?: string | null; server_seq?: number | null }>;
    try {
      results = await options.sender(mutations);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'transport error';
      errors.push(message);
      for (const row of rows) {
        const outcome = markOfflineQueueFailure(repo, options.workspaceId, row.id, message, nowFn().toISOString());
        if (outcome.status === 'failed') failed += 1;
      }
      break;
    }
    const byId = new Map(results.map((entry) => [entry.id, entry]));
    for (const row of rows) {
      const result = byId.get(row.id);
      if (result) {
        markOfflineQueueSuccess(repo, options.workspaceId, row.id, result, nowFn().toISOString());
        sent += 1;
        if (result.status === 'conflict') conflicts += 1;
      } else {
        const outcome = markOfflineQueueFailure(repo, options.workspaceId, row.id, 'mutation missing from server response', nowFn().toISOString());
        if (outcome.status === 'failed') failed += 1;
      }
    }
  }
  const remainingRow = db.get(
    `SELECT COUNT(*) AS count FROM sync_offline_queue WHERE workspace_id = ? AND target_key = ? AND status IN ('pending','retry','failed')`,
    options.workspaceId,
    targetKey,
  );
  return { sent, conflicts, failed, remaining: Number(remainingRow?.count ?? 0), errors };
}

// ── Doctor / health / repair ─────────────────────────────────────────────────

export function syncHealthChecks(
  repo: MemoryRepository,
  options: { now?: string; workspaceId?: string } = {},
): Array<{ id: string; ok: boolean; detail: string }> {
  const db = repo.database();
  const now = options.now ?? new Date().toISOString();
  const scopedWorkspace = options.workspaceId !== undefined ? ' AND workspace_id = ?' : '';
  const params = options.workspaceId !== undefined ? [options.workspaceId] : [];
  const queueRows = db.all(
    `SELECT status, attempts, next_retry_at, created_at FROM sync_offline_queue WHERE 1 = 1${scopedWorkspace}`,
    ...params,
  );
  let pending = 0;
  let retry = 0;
  let failed = 0;
  let stalled = 0;
  for (const row of queueRows) {
    const status = String(row.status);
    if (status === 'pending') pending += 1;
    if (status === 'retry') retry += 1;
    if (status === 'failed') failed += 1;
    if (
      (status === 'retry' || (status === 'pending' && Number(row.attempts ?? 0) >= 1)) &&
      (Number(row.attempts ?? 0) >= 5 || isoMs(now) - isoMs(String(row.created_at)) > 24 * 60 * 60 * 1000)
    ) {
      stalled += 1;
    }
  }
  const conflicts = db.get(
    `SELECT COUNT(*) AS count FROM sync_conflicts WHERE status = 'open'${scopedWorkspace}`,
    ...params,
  );
  const rejected = db.get(
    `SELECT COUNT(*) AS count FROM sync_chunk_targets WHERE status = 'rejected'${scopedWorkspace}`,
    ...params,
  );
  const failedBatches = db.get(
    `SELECT COUNT(*) AS count FROM import_batches WHERE status IN ('pending','failed')${scopedWorkspace}`,
    ...params,
  );
  return [
    {
      id: 'sync_queue',
      ok: failed === 0 && stalled === 0,
      detail: `pending=${pending} retry=${retry} failed=${failed} stalled=${stalled}`,
    },
    {
      id: 'sync_conflicts',
      ok: Number(conflicts?.count ?? 0) === 0,
      detail: `open=${Number(conflicts?.count ?? 0)}`,
    },
    {
      id: 'sync_chunks',
      ok: Number(rejected?.count ?? 0) === 0,
      detail: `rejected=${Number(rejected?.count ?? 0)}`,
    },
    {
      id: 'import_batches',
      ok: Number(failedBatches?.count ?? 0) === 0,
      detail: `incomplete=${Number(failedBatches?.count ?? 0)}`,
    },
  ];
}

export interface RepairPreview {
  actions: Array<{
    id: string;
    description: string;
    count: number;
    safe: boolean;
    reversible: boolean;
  }>;
  total_actions: number;
  issues: {
    open_conflicts: number;
    rejected_chunks: number;
    incomplete_batches: number;
    queued_failures: number;
  };
}

export function previewRepair(
  repo: MemoryRepository,
  options: { workspaceId?: string; now?: string } = {},
): RepairPreview {
  const db = repo.database();
  const scope = options.workspaceId !== undefined ? ' AND workspace_id = ?' : '';
  const params = options.workspaceId !== undefined ? [options.workspaceId] : [];
  const queued = Number(
    db.get(`SELECT COUNT(*) AS count FROM sync_offline_queue WHERE status IN ('retry','failed')${scope}`, ...params)?.count ?? 0,
  );
  const rejected = Number(
    db.get(`SELECT COUNT(*) AS count FROM sync_chunk_targets WHERE status = 'rejected'${scope}`, ...params)?.count ?? 0,
  );
  const conflicts = Number(
    db.get(`SELECT COUNT(*) AS count FROM sync_conflicts WHERE status = 'open'${scope}`, ...params)?.count ?? 0,
  );
  const batches = Number(
    db.get(`SELECT COUNT(*) AS count FROM import_batches WHERE status IN ('pending','failed')${scope}`, ...params)?.count ?? 0,
  );
  const actions: RepairPreview['actions'] = [];
  if (queued > 0) {
    actions.push({
      id: 'requeue_offline_queue',
      description: 'Reset failed/retry offline queue rows to pending and clear backoff timestamps (no mutation content is deleted).',
      count: queued,
      safe: true,
      reversible: true,
    });
  }
  if (rejected > 0) {
    actions.push({
      id: 'reset_rejected_chunks',
      description: 'Delete rejected chunk-target state rows so immutable chunks can be re-validated and re-imported.',
      count: rejected,
      safe: true,
      reversible: true,
    });
  }
  return {
    actions,
    total_actions: actions.reduce((sum, action) => sum + action.count, 0),
    issues: {
      open_conflicts: conflicts,
      rejected_chunks: rejected,
      incomplete_batches: batches,
      queued_failures: queued,
    },
  };
}

export interface RepairApplyResult {
  applied: number;
  actions: Array<{ id: string; count: number }>;
  preview: RepairPreview;
}

export function applyRepair(
  repo: MemoryRepository,
  options: { workspaceId?: string; actorId?: string | null; now?: string } = {},
): RepairApplyResult {
  const now = options.now ?? new Date().toISOString();
  const preview = previewRepair(repo, options);
  const db = repo.database();
  const workspaceId =
    options.workspaceId ?? repo.listWorkspaces()[0]?.id ?? null;
  const appliedActions: Array<{ id: string; count: number }> = [];
  repo.transaction(() => {
    for (const action of preview.actions) {
      if (action.id === 'requeue_offline_queue') {
        const scope = options.workspaceId !== undefined ? ' AND workspace_id = ?' : '';
        const params = options.workspaceId !== undefined ? [options.workspaceId] : [];
        db.run(
          `UPDATE sync_offline_queue SET status = 'pending', attempts = 0, next_retry_at = NULL, updated_at = ? WHERE status IN ('retry','failed')${scope}`,
          now,
          ...params,
        );
        appliedActions.push({ id: action.id, count: action.count });
      } else if (action.id === 'reset_rejected_chunks') {
        const scope = options.workspaceId !== undefined ? ' AND workspace_id = ?' : '';
        const params = options.workspaceId !== undefined ? [options.workspaceId] : [];
        db.run(`DELETE FROM sync_chunk_targets WHERE status = 'rejected'${scope}`, ...params);
        appliedActions.push({ id: action.id, count: action.count });
      }
    }
    if (appliedActions.length > 0 && workspaceId) {
      appendAuditEntry(
        repo,
        {
          workspaceId,
          actorId: options.actorId ?? null,
          action: 'repair.apply',
          entityType: 'workspace',
          entityId: workspaceId,
          payload: {
            actions: appliedActions.map((entry) => entry.id),
            counts: appliedActions,
            dry_run: false,
          },
          ts: now,
        },
        now,
      );
    }
  });
  return {
    applied: appliedActions.reduce((sum, action) => sum + action.count, 0),
    actions: appliedActions,
    preview,
  };
}

export function buildSyncStatusForWorkspace(
  repo: MemoryRepository,
  workspaceId: string,
  dir: string,
  now?: string,
): SyncStatusResult {
  return syncStatus({ repo, workspaceId, dir, now });
}

// ── Local write hooks (so pull/Git export see edits without a full rescan) ───

function recordLocalUpsertMutation(
  repo: MemoryRepository,
  workspaceId: string,
  entity: SyncEntity,
  entityId: string,
  payload: Record<string, unknown>,
  revision: number,
  clientTs: string,
  now: string,
): void {
  const db = repo.database();
  const nodeId = ensureNodeIdentity(repo, now);
  const mutation: SyncMutation = {
    id: mutationIdFor(entity, entityId, 'upsert', `${revision}:${clientTs}:${sha256Hex(JSON.stringify(payload))}`),
    entity,
    entity_id: entityId,
    op: 'upsert',
    payload,
    base_revision: null,
    client_ts: clientTs,
  };
  const existing = db.get(
    'SELECT seq FROM sync_mutations WHERE workspace_id = ? AND mutation_id = ?',
    workspaceId,
    mutation.id,
  );
  if (existing) return;
  const seq = nextServerSeq(repo, workspaceId);
  recordMutation(repo, workspaceId, mutation, seq, nodeId, null, 'applied', revision, null, now);
  void db;
}

export function recordLocalObservationSync(
  repo: MemoryRepository,
  workspaceId: string,
  observationId: string,
  now: string,
): void {
  try {
    const row = repo.getObservation(workspaceId, observationId);
    if (!row || row.deleted_at !== null || row.scope === 'private') return;
    const payload = buildObservationSyncPayload(repo, workspaceId, row) as unknown as Record<string, unknown>;
    recordLocalUpsertMutation(repo, workspaceId, 'observation', row.id, JSON.parse(JSON.stringify(payload)) as Record<string, unknown>, row.revision, row.updated_at, now);
  } catch {
    // Sync bookkeeping must never break local writes.
  }
}

export function recordLocalObservationDeletion(
  repo: MemoryRepository,
  workspaceId: string,
  row: ObservationRow,
  hard: boolean,
  now: string,
): void {
  try {
    if (row.scope === 'private') return;
    const db = repo.database();
    const nodeId = ensureNodeIdentity(repo, now);
    const project = repo.getProjectById(row.project_id);
    const payload: Record<string, unknown> = {
      id: row.id,
      project: project?.canonical_name ?? row.project_id,
      scope: row.scope,
      status: row.status,
      deleted_at: now,
      hard,
      updated_at: now,
    };
    const mutation: SyncMutation = {
      id: mutationIdFor('observation', row.id, hard ? 'hard_delete' : 'delete', `${row.revision}:${now}`),
      entity: 'observation',
      entity_id: row.id,
      op: hard ? 'hard_delete' : 'delete',
      payload,
      base_revision: null,
      client_ts: now,
    };
    const existing = db.get(
      'SELECT seq FROM sync_mutations WHERE workspace_id = ? AND mutation_id = ?',
      workspaceId,
      mutation.id,
    );
    if (existing) return;
    const seq = nextServerSeq(repo, workspaceId);
    recordMutation(repo, workspaceId, mutation, seq, nodeId, null, 'applied', row.revision, null, now);
    upsertTombstone(repo, workspaceId, mutation, now, hard, row.revision, seq, payload, now);
  } catch {
    // Sync bookkeeping must never break local deletes.
  }
}

export function recordLocalSkillSync(
  repo: MemoryRepository,
  workspaceId: string,
  skillId: string,
  now: string,
): void {
  try {
    const row = repo.getSkill(workspaceId, skillId);
    if (!row || row.scope === 'private' || row.deleted_at !== null) return;
    const payload = buildSkillSyncPayload(repo, workspaceId, row) as unknown as Record<string, unknown>;
    recordLocalUpsertMutation(repo, workspaceId, 'skill', row.id, JSON.parse(JSON.stringify(payload)) as Record<string, unknown>, row.version, row.updated_at, now);
  } catch {
    // Sync bookkeeping must never break local writes.
  }
}

export function recordLocalSkillDeletion(
  repo: MemoryRepository,
  workspaceId: string,
  row: SkillRow,
  hard: boolean,
  now: string,
): void {
  try {
    if (row.scope === 'private') return;
    const db = repo.database();
    const nodeId = ensureNodeIdentity(repo, now);
    const project = row.project_id ? repo.getProjectById(row.project_id) : null;
    const payload: Record<string, unknown> = {
      id: row.id,
      project: project?.canonical_name ?? null,
      scope: row.scope,
      status: row.status,
      deleted_at: now,
      hard,
      updated_at: now,
    };
    const mutation: SyncMutation = {
      id: mutationIdFor('skill', row.id, hard ? 'hard_delete' : 'delete', `${row.version}:${now}`),
      entity: 'skill',
      entity_id: row.id,
      op: hard ? 'hard_delete' : 'delete',
      payload,
      base_revision: null,
      client_ts: now,
    };
    const existing = db.get(
      'SELECT seq FROM sync_mutations WHERE workspace_id = ? AND mutation_id = ?',
      workspaceId,
      mutation.id,
    );
    if (existing) return;
    const seq = nextServerSeq(repo, workspaceId);
    recordMutation(repo, workspaceId, mutation, seq, nodeId, null, 'applied', row.version, null, now);
    upsertTombstone(repo, workspaceId, mutation, now, hard, row.version, seq, payload, now);
  } catch {
    // Sync bookkeeping must never break local deletes.
  }
}

/**
 * Records a local hard-delete tombstone for entities without a dedicated sync
 * mutation path (project_context, decision_rule, prompt, project). The migration
 * 008 CHECK allows 'project' in sync_tombstones.
 */
export function recordLocalEntityTombstone(options: {
  repo: MemoryRepository;
  workspaceId: string;
  entity: 'project_context' | 'decision_rule' | 'prompt' | 'project';
  entityId: string;
  payload: Record<string, unknown>;
  revision?: number | null;
  hard?: boolean;
  now: string;
}): void {
  try {
    const db = options.repo.database();
    ensureNodeIdentity(options.repo, options.now);
    const hard = options.hard ?? true;
    const revision = options.revision ?? null;
    const mutationId = `local_${options.entity}_${options.entityId}_${hard ? 'hard' : 'soft'}_${options.now}`;
    db.run(
      `INSERT INTO sync_tombstones
        (workspace_id, entity, entity_id, origin_node, deleted_at, hard_delete, revision, server_seq, mutation_id, payload_json, updated_at)
       VALUES (?, ?, ?, 'local', ?, ?, ?, 0, ?, ?, ?)
       ON CONFLICT(workspace_id, entity, entity_id) DO UPDATE SET
         origin_node = excluded.origin_node,
         deleted_at = excluded.deleted_at,
         hard_delete = MAX(sync_tombstones.hard_delete, excluded.hard_delete),
         revision = excluded.revision,
         payload_json = excluded.payload_json,
         updated_at = excluded.updated_at`,
      options.workspaceId,
      options.entity,
      options.entityId,
      options.now,
      hard ? 1 : 0,
      revision,
      mutationId,
      JSON.stringify(options.payload),
      options.now,
    );
  } catch {
    // Sync bookkeeping must never break local deletes.
  }
}
