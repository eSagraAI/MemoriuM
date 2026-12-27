import { newId } from './ids.js';
import type { MemoryRepository } from './repository.js';
import type { ApprovalEntityType, ApprovalRequestRow } from './types.js';

export function ensurePendingApproval(
  repo: MemoryRepository,
  input: {
    workspaceId: string;
    entityType: ApprovalEntityType;
    entityId: string;
    requestedBy: string | null;
    action: string;
    payload?: Record<string, unknown>;
    now: string;
  },
): ApprovalRequestRow {
  const existing = repo.findPendingApproval(
    input.workspaceId,
    input.entityType,
    input.entityId,
    input.action,
  );
  if (existing) return existing;
  const row: ApprovalRequestRow = {
    id: newId('approval'),
    workspace_id: input.workspaceId,
    entity_type: input.entityType,
    entity_id: input.entityId,
    requested_by: input.requestedBy,
    action: input.action,
    payload_json: JSON.stringify(input.payload ?? {}),
    status: 'pending',
    decided_by: null,
    decided_at: null,
    reason: null,
    created_at: input.now,
    updated_at: input.now,
  };
  repo.insertApprovalRequest(row);
  return row;
}

export function resolvePendingApprovals(
  repo: MemoryRepository,
  input: {
    workspaceId: string;
    entityType: ApprovalEntityType;
    entityId: string;
    decidedBy: string | null;
    status: 'approved' | 'rejected' | 'cancelled';
    reason: string | null;
    now: string;
  },
): void {
  const pending = repo.listApprovalRequests(input.workspaceId, {
    status: 'pending',
    entityType: input.entityType,
    entityId: input.entityId,
  });
  for (const row of pending) {
    repo.updateApprovalRequest({
      ...row,
      status: input.status,
      decided_by: input.decidedBy,
      decided_at: input.now,
      reason: input.reason ?? row.reason,
      updated_at: input.now,
    });
  }
}
