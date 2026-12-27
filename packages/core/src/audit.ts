import { createHash } from 'node:crypto';
import { MemoriumError } from './errors.js';
import { sha256Hex } from './redact.js';
import type { MemoryRepository } from './repository.js';
import type { AuditLogRow } from './types.js';

export const AUDIT_GENESIS_HASH = '0'.repeat(64);

export interface AuditInput {
  workspaceId: string;
  actorId: string | null;
  action: string;
  entityType?: string | null;
  entityId?: string | null;
  payload?: Record<string, unknown>;
  ts?: string;
}

export interface AuditVerification {
  ok: boolean;
  entries: number;
  first_seq: number | null;
  last_seq: number | null;
  last_hash: string | null;
  broken_at_seq: number | null;
  reason: string | null;
}

export function auditPayloadHash(payloadJson: string): string {
  return sha256Hex(payloadJson);
}

export function computeAuditHash(row: {
  prev_hash: string;
  ts: string;
  workspace_id: string;
  actor_id: string | null;
  action: string;
  entity_type: string | null;
  entity_id: string | null;
  payload_hash: string;
}): string {
  const canonical = [
    row.prev_hash,
    row.ts,
    row.workspace_id,
    row.actor_id ?? '',
    row.action,
    row.entity_type ?? '',
    row.entity_id ?? '',
    row.payload_hash,
  ].join('|');
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

export function appendAuditEntry(repo: MemoryRepository, input: AuditInput, nowIso?: string): AuditLogRow {
  const payload = input.payload ?? {};
  const payloadJson = JSON.stringify(payload);
  const payloadHash = auditPayloadHash(payloadJson);
  return repo.transaction(() => {
    const last = repo.getLastAuditEntry();
    const prevHash = last?.hash ?? AUDIT_GENESIS_HASH;
    const ts = input.ts ?? nowIso ?? new Date().toISOString();
    const base = {
      ts,
      workspace_id: input.workspaceId,
      actor_id: input.actorId,
      action: input.action,
      entity_type: input.entityType ?? null,
      entity_id: input.entityId ?? null,
      payload_json: payloadJson,
      payload_hash: payloadHash,
      prev_hash: prevHash,
    };
    const hash = computeAuditHash(base);
    return repo.insertAuditEntry({ ...base, hash });
  });
}

export function verifyAuditEntries(rows: readonly AuditLogRow[]): AuditVerification {
  let prevHash = AUDIT_GENESIS_HASH;
  let expectedSeq: number | null = null;
  for (const row of rows) {
    if (expectedSeq !== null && row.seq !== expectedSeq) {
      return {
        ok: false,
        entries: rows.length,
        first_seq: rows[0]?.seq ?? null,
        last_seq: rows[rows.length - 1]?.seq ?? null,
        last_hash: rows[rows.length - 1]?.hash ?? null,
        broken_at_seq: row.seq,
        reason: 'seq_gap',
      };
    }
    expectedSeq = row.seq + 1;
    const expectedPayloadHash = auditPayloadHash(row.payload_json);
    if (expectedPayloadHash !== row.payload_hash) {
      return {
        ok: false,
        entries: rows.length,
        first_seq: rows[0]?.seq ?? null,
        last_seq: rows[rows.length - 1]?.seq ?? null,
        last_hash: rows[rows.length - 1]?.hash ?? null,
        broken_at_seq: row.seq,
        reason: 'payload_hash_mismatch',
      };
    }
    if (row.prev_hash !== prevHash) {
      return {
        ok: false,
        entries: rows.length,
        first_seq: rows[0]?.seq ?? null,
        last_seq: rows[rows.length - 1]?.seq ?? null,
        last_hash: rows[rows.length - 1]?.hash ?? null,
        broken_at_seq: row.seq,
        reason: 'prev_hash_mismatch',
      };
    }
    const computed = computeAuditHash({
      prev_hash: row.prev_hash,
      ts: row.ts,
      workspace_id: row.workspace_id,
      actor_id: row.actor_id,
      action: row.action,
      entity_type: row.entity_type,
      entity_id: row.entity_id,
      payload_hash: row.payload_hash,
    });
    if (computed !== row.hash) {
      return {
        ok: false,
        entries: rows.length,
        first_seq: rows[0]?.seq ?? null,
        last_seq: rows[rows.length - 1]?.seq ?? null,
        last_hash: rows[rows.length - 1]?.hash ?? null,
        broken_at_seq: row.seq,
        reason: 'hash_mismatch',
      };
    }
    prevHash = row.hash;
  }
  return {
    ok: true,
    entries: rows.length,
    first_seq: rows[0]?.seq ?? null,
    last_seq: rows[rows.length - 1]?.seq ?? null,
    last_hash: rows[rows.length - 1]?.hash ?? null,
    broken_at_seq: null,
    reason: null,
  };
}

export function verifyAuditLog(repo: MemoryRepository): AuditVerification {
  return verifyAuditEntries(repo.listAllAuditEntries());
}

export function assertAuditLog(repo: MemoryRepository): void {
  const verification = verifyAuditLog(repo);
  if (!verification.ok) {
    throw new MemoriumError(
      'integrity_failed',
      'Audit log hash chain verification failed.',
      'Inspect the audit_log table; a modified or missing entry must be investigated before trusting decisions.',
      {
        broken_at_seq: verification.broken_at_seq,
        reason: verification.reason,
        entries: verification.entries,
      },
    );
  }
}
