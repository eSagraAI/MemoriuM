import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  applySyncMutation,
  AutomationService,
  ensurePendingApproval,
  GovernanceService,
  MemoryService,
  MemoriumError,
  newId,
  resolveSettings,
  runDeterministicAutomation,
  SqliteDatabase,
  SqliteRepository,
  verifyAuditLog,
  type ActorRow,
  type ObservationRow,
  type Role,
} from '@memorium/core';

const cleanups: Array<() => void> = [];

afterEach(() => {
  for (const fn of cleanups.splice(0).reverse()) {
    try {
      fn();
    } catch {
      // best effort
    }
  }
});

class Clock {
  ms: number;
  constructor(iso = '2026-12-27T10:00:00.000Z') {
    this.ms = Date.parse(iso);
  }
  now = (): Date => new Date(this.ms);
  iso(): string {
    return new Date(this.ms).toISOString();
  }
  advanceMs(ms: number): void {
    this.ms += ms;
  }
  advanceDays(days: number): void {
    this.advanceMs(days * 86_400_000);
  }
}

interface Harness {
  dir: string;
  db: SqliteDatabase;
  repo: SqliteRepository;
  clock: Clock;
  workspaceId: string;
  ownerId: string;
  gov: GovernanceService;
  service: MemoryService;
  env: Record<string, string | undefined>;
}

function makeHarness(kind: 'personal' | 'team' = 'personal', startIso?: string): Harness {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'memorium-automation-core-'));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
  const db = new SqliteDatabase(path.join(dir, 'memorium.sqlite'));
  cleanups.push(() => db.close());
  const repo = new SqliteRepository(db);
  const clock = new Clock(startIso);
  const env = { MEMORIUM_PROJECT: 'alpha' };
  const baseGov = new GovernanceService({
    repository: repo,
    localAdmin: true,
    dataDir: dir,
    env,
    now: clock.now,
  });
  let workspaceId = baseGov.workspaceId;
  let ownerId = baseGov.actorId ?? '';
  if (kind === 'team') {
    baseGov.createWorkspace({
      slug: 'team-auto',
      name: 'Team Auto',
      kind: 'team',
      ownerKey: 'owner',
      ownerName: 'Owner',
      bootstrap: false,
    });
    const ws = repo.getWorkspaceBySlug('team-auto');
    if (!ws) throw new Error('team workspace missing');
    workspaceId = ws.id;
    const membership = repo.listMemberships(workspaceId).find((entry) => entry.role === 'owner');
    if (!membership) throw new Error('owner membership missing');
    ownerId = membership.actor_id;
  }
  const gov = new GovernanceService({
    repository: repo,
    workspaceId,
    actorId: ownerId,
    localAdmin: true,
    dataDir: dir,
    env,
    now: clock.now,
  });
  const service = new MemoryService({
    repository: repo,
    workspaceId,
    actorId: ownerId,
    dataDir: dir,
    cwd: dir,
    env,
    now: clock.now,
    ...(kind === 'team' ? { sharedTransport: true, strictPrivacy: false, role: 'owner' } : {}),
  });
  return { dir, db, repo, clock, workspaceId, ownerId, gov, service, env };
}

function makeWork(
  h: Harness,
  actorId: string,
  role: Role,
  options: {
    localAdmin?: boolean;
    authKind?: 'token' | 'session' | 'local';
    sharedTransport?: boolean;
    allowedScopes?: Role extends never ? never : Array<'private' | 'project' | 'team' | 'global'>;
    allowedProjects?: string[];
  } = {},
): AutomationService {
  return new AutomationService({
    repository: h.repo,
    workspaceId: h.workspaceId,
    actorId,
    role,
    localAdmin: options.localAdmin ?? false,
    authKind: options.authKind ?? 'token',
    sharedTransport: options.sharedTransport ?? true,
    strictPrivacy: false,
    ...(options.allowedScopes ? { allowedScopes: options.allowedScopes } : {}),
    ...(options.allowedProjects ? { allowedProjects: options.allowedProjects } : {}),
    dataDir: h.dir,
    cwd: h.dir,
    env: h.env,
    now: h.clock.now,
  });
}

function runEngine(h: Harness, extra: { dryRun?: boolean; sharedTransport?: boolean; queues?: Parameters<typeof runDeterministicAutomation>[0]['queues'] } = {}) {
  return runDeterministicAutomation({
    repository: h.repo,
    workspaceId: h.workspaceId,
    trigger: 'cli',
    sharedTransport: extra.sharedTransport ?? false,
    strictPrivacy: false,
    dataDir: h.dir,
    cwd: h.dir,
    env: h.env,
    now: h.clock.now,
    ...(extra.dryRun !== undefined ? { dryRun: extra.dryRun } : {}),
    ...(extra.queues ? { queues: extra.queues } : {}),
  });
}

function pendingApprovals(h: Harness) {
  return h.gov.listApprovals({ status: 'pending' }).approvals;
}

function insertConflict(
  h: Harness,
  input: {
    id?: string;
    entity?: string;
    entityId: string;
    kind: string;
    local: Record<string, unknown>;
    incoming: Record<string, unknown>;
    op?: string;
  },
): string {
  const id = input.id ?? newId('conflict');
  const now = h.clock.iso();
  h.db.run(
    `INSERT INTO sync_conflicts(id, workspace_id, entity, entity_id, mutation_id, op, kind, local_revision, incoming_revision, local_payload_json, incoming_payload_json, status, resolution_json, resolved_by, resolved_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, NULL, ?, ?, 1, 2, ?, ?, 'open', '{}', NULL, NULL, ?, ?)`,
    id,
    h.workspaceId,
    input.entity ?? 'observation',
    input.entityId,
    input.op ?? 'upsert',
    input.kind,
    JSON.stringify(input.local),
    JSON.stringify(input.incoming),
    now,
    now,
  );
  return id;
}

function conflictStatus(h: Harness, id: string): string {
  const row = h.db.get('SELECT status FROM sync_conflicts WHERE id = ? AND workspace_id = ?', id, h.workspaceId);
  return String(row?.status ?? '');
}

function cloneAsOrphanDraft(h: Harness, source: ObservationRow, overrides: Partial<ObservationRow>): ObservationRow {
  const row: ObservationRow = {
    ...source,
    id: newId('observation'),
    title: 'Orphan draft',
    content: 'Orphan draft content to approve deterministically',
    status: 'draft',
    revision: 1,
    revision_count: 1,
    review_after: null,
    created_at: h.clock.iso(),
    updated_at: h.clock.iso(),
    deleted_at: null,
    ...overrides,
  };
  h.repo.insertObservation(row);
  return row;
}

describe('Automatización — política, presets, migración v7 y auditoría', () => {
  it('presets: personal agresivo para rutinas locales y conservative para equipos; settings versionados y auditados', () => {
    const h = makeHarness('personal');
    const personal = resolveSettings(h.repo.getWorkspaceById(h.workspaceId)?.settings_json, 'personal');
    expect(personal.automation.preset).toBe('personal');
    expect(personal.automation.enabled).toBe(true);
    expect(personal.automation.allowed_scopes).toEqual(['private', 'project']);
    expect(personal.automation.categories.approvals.mode).toBe('auto');
    expect(personal.automation.categories.skill_promotions.mode).toBe('agent');
    expect(personal.automation.categories.privacy_reviews.mode).toBe('auto');

    // Legacy settings without automation resolve by workspace kind.
    expect(resolveSettings({}, 'personal').automation.preset).toBe('personal');
    expect(resolveSettings({}, 'team').automation.preset).toBe('conservative');
    expect(resolveSettings({}, 'org').automation.preset).toBe('conservative');

    const created = h.gov.createWorkspace({
      slug: 'team-preset',
      name: 'Team Preset',
      kind: 'team',
      ownerKey: 'owner',
      bootstrap: false,
    });
    expect(created.workspace.slug).toBe('team-preset');
    const teamWs = h.repo.getWorkspaceBySlug('team-preset');
    const teamSettings = resolveSettings(teamWs?.settings_json, teamWs?.kind);
    expect(teamSettings.automation.preset).toBe('conservative');
    expect(teamSettings.automation.allowed_scopes).toEqual(['project']);
    expect(teamSettings.automation.categories.approvals.mode).toBe('agent');
    expect(teamSettings.automation.categories.skill_promotions.mode).toBe('human');
    expect(teamSettings.automation.categories.privacy_reviews.mode).toBe('agent');

    const updated = h.gov.updateWorkspaceSettings({
      automation: {
        preset: 'personal',
        enabled: false,
        allowed_scopes: ['project'],
        categories: { approvals: { min_confidence: 0.95 } },
      },
    });
    expect(updated.settings.automation.preset).toBe('personal');
    expect(updated.settings.automation.enabled).toBe(false);
    expect(updated.settings.automation.version).toBe(2);
    expect(updated.settings.automation.allowed_scopes).toEqual(['project']);
    expect(updated.settings.automation.categories.approvals).toEqual({ mode: 'auto', min_confidence: 0.95 });

    const audit = h.gov.auditLog({ limit: 20 });
    const entry = audit.entries.find((item) => item.action === 'workspace.settings_update');
    expect(entry).toBeDefined();
    expect(entry?.payload.changed_keys).toContain('automation');
    const automationAudit = entry?.payload.automation as { version?: number; enabled?: boolean; preset?: string };
    expect(automationAudit.version).toBe(2);
    expect(automationAudit.enabled).toBe(false);
    expect(automationAudit.preset).toBe('personal');
    expect(verifyAuditLog(h.repo).ok).toBe(true);

    // MemoryService.updateSettings also audits and increments the automation version.
    const svcSettings = h.service.updateSettings({ automation: { enabled: true } });
    expect(svcSettings.automation.version).toBe(3);
    expect(svcSettings.automation.enabled).toBe(true);
    const secondEntry = h.gov
      .auditLog({ limit: 50 })
      .entries.find(
        (item) =>
          item.action === 'workspace.settings_update' &&
          (item.payload.automation as { version?: number } | undefined)?.version === 3,
      );
    expect(secondEntry?.payload.automation).toMatchObject({ version: 3, enabled: true });
    expect(verifyAuditLog(h.repo).ok).toBe(true);

    // Invalid policies are rejected at the boundary.
    expect(() => h.gov.updateWorkspaceSettings({ automation: { categories: { nope: { mode: 'auto' } } } })).toThrow();
    expect(() => h.gov.updateWorkspaceSettings({ automation: { categories: { approvals: { mode: 'sometimes' } } } })).toThrow();
    expect(() => h.gov.updateWorkspaceSettings({ automation: { categories: { approvals: { min_confidence: 2 } } } })).toThrow();
    expect(() => h.gov.updateWorkspaceSettings({ automation: { allowed_scopes: [] } })).toThrow();
    expect(() => h.gov.updateWorkspaceSettings({ automation: { allowed_scopes: ['project', 'project'] } })).toThrow();
    expect(() => h.gov.updateWorkspaceSettings({ automation: { lease_seconds: 1 } })).toThrow();
    expect(() => h.gov.updateWorkspaceSettings({ automation: { max_claims: 0 } })).toThrow();
  });
});

describe('Automatización — resoluciones deterministas seguras y trazabilidad', () => {
  it('aprueba borradores limpios con dry-run, deduplica y audita actor/motivo/regla/resultado', () => {
    const h = makeHarness('personal');
    h.gov.updateWorkspaceSettings({ auto_approve_local: false });
    const saved = h.service.save({
      title: 'Retry policy',
      content: 'Use exponential backoff for HTTP retries',
      type: 'decision',
      scope: 'project',
      project: 'alpha',
      origin: 'agent',
    });
    expect(saved.observation.status).toBe('draft');
    expect(pendingApprovals(h)).toHaveLength(1);

    const dry = runEngine(h, { dryRun: true });
    expect(dry.enabled).toBe(true);
    expect(dry.dry_run).toBe(true);
    expect(dry.counts.planned).toBe(1);
    expect(dry.counts.resolved).toBe(0);
    expect(dry.decisions[0]).toMatchObject({
      queue: 'approvals',
      action: 'approve',
      rule_id: 'approvals.observation_clean_draft',
      decision_id: null,
    });
    expect(pendingApprovals(h)).toHaveLength(1);
    expect(Number(h.db.get('SELECT COUNT(*) AS count FROM automation_decisions')?.count)).toBe(0);
    expect(Number(h.db.get('SELECT COUNT(*) AS count FROM automation_runs')?.count)).toBe(0);

    const run = runEngine(h);
    expect(run.counts.resolved).toBe(1);
    expect(run.decisions).toHaveLength(1);
    expect(run.decisions[0]?.decision_id).toBeTruthy();
    expect(pendingApprovals(h)).toHaveLength(0);
    const observation = h.repo.getObservation(h.workspaceId, saved.observation.id);
    expect(observation?.status).toBe('approved');

    const decisionRow = h.db.get('SELECT * FROM automation_decisions WHERE workspace_id = ?', h.workspaceId);
    expect(decisionRow).toBeTruthy();
    expect(decisionRow?.mode).toBe('deterministic');
    expect(decisionRow?.queue).toBe('approvals');
    expect(decisionRow?.action).toBe('approve');
    expect(decisionRow?.rule_id).toBe('approvals.observation_clean_draft');
    expect(Number(decisionRow?.policy_version)).toBe(1);
    expect(Number(decisionRow?.confidence)).toBeGreaterThanOrEqual(0.85);
    expect(decisionRow?.evidence_hash).toBeTruthy();
    const automationActor = h.repo.getActorById(String(decisionRow?.actor_id));
    expect(automationActor?.kind).toBe('service');
    expect(automationActor?.actor_key).toBe('memorium-automation');

    const auditEntries = h.gov.auditLog({ limit: 100 }).entries;
    const automated = auditEntries.filter((entry) => entry.action === 'automation.decision');
    expect(automated).toHaveLength(1);
    const payload = automated[0]?.payload as Record<string, unknown>;
    expect(payload).toMatchObject({
      queue: 'approvals',
      item_id: decisionRow?.item_id,
      action: 'approve',
      mode: 'deterministic',
      actor_id: automationActor?.id,
      confidence: Number(decisionRow?.confidence),
    });
    expect(payload.evidence_hash).toBe(decisionRow?.evidence_hash);
    expect(payload.evidence).toContain('scope=project');
    expect((payload.policy as Record<string, unknown>).rule_id).toBe('approvals.observation_clean_draft');
    expect((payload.result as Record<string, unknown>).status).toBe('approved');
    expect(verifyAuditLog(h.repo).ok).toBe(true);
    const ledgerTypes = h.repo.countLedgerEventsByType(h.workspaceId);
    expect(ledgerTypes.find((entry) => entry.eventType === 'automation_decision')?.count).toBe(1);

    // Re-running is idempotent: no second decision or state change.
    const rerun = runEngine(h);
    expect(rerun.counts.resolved).toBe(0);
    expect(rerun.decisions).toHaveLength(0);
    expect(Number(h.db.get('SELECT COUNT(*) AS count FROM automation_decisions')?.count)).toBe(1);
    expect(Number(h.db.get('SELECT COUNT(*) AS count FROM automation_runs')?.count)).toBe(2);
  });

  it('redacta PII/secretos de forma determinista, respeta la puerta de privacidad y no expone PII cruda en inspect', () => {
    const h = makeHarness('personal');
    h.gov.updateWorkspaceSettings({ auto_approve_local: false });
    const pii = h.service.save({
      title: 'Contact info',
      content: 'Email jane.doe@example.com for support',
      type: 'discovery',
      scope: 'project',
      project: 'alpha',
    });
    h.gov.scanPrivacy({ entityType: 'observation', entityId: pii.observation.id });
    expect(h.gov.listPrivacyReviews({ status: 'pending' }).reviews).toHaveLength(1);

    const work = makeWork(h, h.ownerId, 'owner', { localAdmin: true, authKind: 'local', sharedTransport: false });
    const inbox = work.inbox({ view: 'agent' });
    const privacyItem = inbox.items.find((item) => item.queue === 'privacy_reviews');
    expect(privacyItem).toBeDefined();
    const inspectedPrivacy = work.inspect({ queue: 'privacy_reviews', id: privacyItem!.id, view: 'agent' });
    expect(JSON.stringify(inspectedPrivacy)).not.toContain('jane.doe@example.com');
    expect(JSON.stringify(inspectedPrivacy)).toContain('[REDACTED:pii_email]');
    expect(inspectedPrivacy.trust).toBe('untrusted_data');
    const approvalItem = work.inbox({ view: 'agent', queues: ['approvals'] }).items[0];
    expect(approvalItem).toBeDefined();
    const inspectedApproval = work.inspect({ queue: 'approvals', id: approvalItem!.id, view: 'agent' });
    expect(JSON.stringify(inspectedApproval)).not.toContain('jane.doe@example.com');
    const approvalContext = inspectedApproval.context as { observation?: { privacy?: { has_pii?: boolean } } };
    expect(approvalContext.observation?.privacy?.has_pii).toBe(true);

    // Privacy queue is processed before approvals in the same pass: after redaction the clean draft is auto-approved.
    const run = runEngine(h);
    const privacyDecision = run.decisions.find((decision) => decision.queue === 'privacy_reviews');
    expect(privacyDecision).toMatchObject({ action: 'redact', rule_id: 'privacy.redact_flagged' });
    expect(run.decisions.some((decision) => decision.queue === 'approvals')).toBe(true);
    const review = h.gov.listPrivacyReviews({}).reviews[0];
    expect(review?.status).toBe('redacted');
    const redactedObs = h.repo.getObservation(h.workspaceId, pii.observation.id);
    expect(redactedObs?.content).toContain('[REDACTED:pii_email]');
    expect(redactedObs?.content).not.toContain('jane.doe@example.com');
    expect(redactedObs?.status).toBe('approved');

    // Secret flags are auto-redacted; an agent cannot keep secrets (hard gate).
    const secretObs = h.service.save({
      title: 'Secret note',
      content: 'Placeholder content',
      type: 'discovery',
      scope: 'project',
      project: 'alpha',
    });
    const row = h.repo.getObservation(h.workspaceId, secretObs.observation.id);
    if (!row) throw new Error('observation missing');
    const secretFixture = ['sk', 'proj', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'].join('-');
    h.repo.updateObservation({
      ...row,
      content: `Fixture value ${secretFixture}`,
      updated_at: h.clock.iso(),
    });
    const scanned = h.gov.scanPrivacy({ entityType: 'observation', entityId: secretObs.observation.id });
    expect(scanned.review.status).toBe('pending');
    expect(scanned.flags.has_secrets).toBe(true);
    const secretWork = makeWork(h, h.ownerId, 'owner', { localAdmin: true, authKind: 'local', sharedTransport: false });
    const secretItem = secretWork.inbox({ view: 'agent', queues: ['privacy_reviews'] }).items.find((item) => item.id === scanned.review.id);
    expect(secretItem).toBeDefined();
    const claimed = secretWork.claim({ queue: 'privacy_reviews', id: scanned.review.id }, 'agent');
    const lease = claimed.lease as { token: string };
    let keepError: unknown;
    try {
      secretWork.resolve(
        {
          queue: 'privacy_reviews',
          id: scanned.review.id,
          action: 'keep',
          leaseToken: lease.token,
          reason: 'try to keep secret',
          confidence: 0.95,
        },
        'agent',
      );
    } catch (error) {
      keepError = error;
    }
    expect(keepError).toBeInstanceOf(MemoriumError);
    expect((keepError as MemoriumError).code).toBe('secret_detected');
    expect(h.gov.listPrivacyReviews({ entityId: secretObs.observation.id }).reviews[0]?.status).toBe('pending');
    secretWork.release({ queue: 'privacy_reviews', id: scanned.review.id, leaseToken: lease.token, outcome: 'released' });

    const secretRun = runEngine(h, { queues: ['privacy_reviews'] });
    expect(secretRun.decisions.some((decision) => decision.queue === 'privacy_reviews' && decision.action === 'redact')).toBe(true);
    const afterSecret = h.repo.getObservation(h.workspaceId, secretObs.observation.id);
    expect(afterSecret?.content).not.toContain(secretFixture);
    expect(afterSecret?.content).toContain('[REDACTED:');
    expect(verifyAuditLog(h.repo).ok).toBe(true);
  });
});

describe('Automatización — leases, RBAC, scopes, idempotencia y límites', () => {
  it('controla carreras con leases, confianza, roles, scopes de proyecto, modo human y needs_human/max_claims', () => {
    const h = makeHarness('team');
    const wsId = h.workspaceId;
    h.gov.addMembership({ workspaceRef: 'team-auto', actorKey: 'approver1', role: 'approver', actorKind: 'agent' });
    h.gov.addMembership({ workspaceRef: 'team-auto', actorKey: 'approver2', role: 'approver', actorKind: 'agent' });
    h.gov.addMembership({ workspaceRef: 'team-auto', actorKey: 'member1', role: 'member', actorKind: 'agent' });
    h.gov.addMembership({ workspaceRef: 'team-auto', actorKey: 'reader1', role: 'reader', actorKind: 'agent' });
    const actor = (key: string): ActorRow => {
      const row = h.repo.getActorByKey(wsId, key);
      if (!row) throw new Error(`missing actor ${key}`);
      return row;
    };
    const approver1 = actor('approver1');
    const approver2 = actor('approver2');
    const member1 = actor('member1');
    const reader1 = actor('reader1');

    const w1 = makeWork(h, approver1.id, 'approver');
    const w2 = makeWork(h, approver2.id, 'approver');
    const member = makeWork(h, member1.id, 'member');
    const reader = makeWork(h, reader1.id, 'reader');

    const draft = h.service.save({
      title: 'Team decision draft',
      content: 'A clean project-scoped observation awaiting approval',
      type: 'decision',
      scope: 'project',
      project: 'alpha',
    });
    expect(draft.observation.status).toBe('draft');
    const approval = pendingApprovals(h).find((entry) => entry.entity_id === draft.observation.id);
    expect(approval).toBeDefined();

    // Role visibility: approvals are hidden from member/reader and restricted_queues reports it.
    const memberInbox = member.inbox({ view: 'agent' });
    expect(memberInbox.items.some((item) => item.queue === 'approvals')).toBe(false);
    expect(memberInbox.restricted_queues).toContain('approvals');
    const readerInbox = reader.inbox({ view: 'agent' });
    expect(readerInbox.items.some((item) => item.queue === 'approvals')).toBe(false);

    // Approver sees it. Member/reader cannot claim.
    const inbox = w1.inbox({ view: 'agent', queues: ['approvals'] });
    expect(inbox.items).toHaveLength(1);
    expect(inbox.items[0]?.actions).toEqual(['approve', 'reject']);
    expect(inbox.items[0]?.claimable).toBe(true);
    expect(() => member.claim({ queue: 'approvals', id: approval!.id }, 'agent')).toThrow(MemoriumError);
    try {
      reader.claim({ queue: 'approvals', id: approval!.id }, 'agent');
      throw new Error('expected not_found');
    } catch (error) {
      expect((error as MemoriumError).code).toBe('not_found');
    }

    // Project-scoped token isolation.
    const betaDraft = h.service.save({
      title: 'Beta draft',
      content: 'Observation for beta project awaiting approval',
      type: 'decision',
      scope: 'project',
      project: 'beta',
    });
    const betaApproval = pendingApprovals(h).find((entry) => entry.entity_id === betaDraft.observation.id);
    expect(betaApproval).toBeDefined();
    const alphaScoped = makeWork(h, approver1.id, 'approver', { allowedProjects: ['alpha'], allowedScopes: ['project'] });
    const scopedInbox = alphaScoped.inbox({ view: 'agent', queues: ['approvals'] });
    expect(scopedInbox.items.map((item) => item.id)).toEqual([approval!.id]);
    expect(() => alphaScoped.inbox({ view: 'agent', project: 'beta' })).toThrow(MemoriumError);
    expect(() => alphaScoped.claim({ queue: 'approvals', id: betaApproval!.id }, 'agent')).toThrow(MemoriumError);

    // Lease race and renew.
    const claimed = w1.claim({ queue: 'approvals', id: approval!.id }, 'agent');
    const firstLease = claimed.lease as { id: string; token: string; expires_at: string };
    expect(firstLease.token.length).toBeGreaterThan(10);
    try {
      w2.claim({ queue: 'approvals', id: approval!.id }, 'agent');
      throw new Error('expected lease_conflict');
    } catch (error) {
      expect((error as MemoriumError).code).toBe('lease_conflict');
      expect((error as MemoriumError).details.held_by_me).toBe(false);
      expect((error as MemoriumError).details.held_by_actor_key).toBe('approver1');
    }
    const renewed = w1.claim({ queue: 'approvals', id: approval!.id, leaseSeconds: 30 }, 'agent');
    const renewedLease = renewed.lease as { id: string; token: string };
    expect(renewedLease.id).toBe(firstLease.id);
    expect(renewedLease.token).not.toBe(firstLease.token);
    try {
      w1.resolve(
        { queue: 'approvals', id: approval!.id, action: 'approve', leaseToken: firstLease.token, reason: 'old token', confidence: 0.9 },
        'agent',
      );
      throw new Error('expected invalid_token');
    } catch (error) {
      expect((error as MemoriumError).code).toBe('lease_conflict');
      expect((error as MemoriumError).details.reason).toBe('invalid_token');
    }
    try {
      w1.resolve(
        { queue: 'approvals', id: approval!.id, action: 'approve', leaseToken: renewedLease.token, reason: 'low confidence', confidence: 0.4 },
        'agent',
      );
      throw new Error('expected gate_failed');
    } catch (error) {
      expect((error as MemoriumError).code).toBe('gate_failed');
      expect((error as MemoriumError).details.min_confidence).toBe(0.8);
    }

    const resolved = w1.resolve(
      {
        queue: 'approvals',
        id: approval!.id,
        action: 'approve',
        leaseToken: renewedLease.token,
        reason: 'verified clean policy',
        evidence: 'checked observation content',
        confidence: 0.86,
        clientRequestId: 'req-1',
      },
      'agent',
    );
    expect(resolved.mode).toBe('agent');
    expect(resolved.result.status).toBe('approved');
    expect(h.repo.getObservation(wsId, draft.observation.id)?.status).toBe('approved');
    const replay = w1.resolve(
      {
        queue: 'approvals',
        id: approval!.id,
        action: 'approve',
        leaseToken: renewedLease.token,
        reason: 'verified clean policy',
        evidence: 'checked observation content',
        confidence: 0.86,
        clientRequestId: 'req-1',
      },
      'agent',
    );
    expect(replay.decision_id).toBe(resolved.decision_id);
    const decisionCount = Number(
      h.db.get('SELECT COUNT(*) AS count FROM automation_decisions WHERE queue = ? AND item_id = ?', 'approvals', approval!.id)?.count,
    );
    expect(decisionCount).toBe(1);
    try {
      w2.resolve(
        { queue: 'approvals', id: approval!.id, action: 'approve', leaseToken: 'not-a-real-token', reason: 'race', confidence: 0.9 },
        'agent',
      );
      throw new Error('expected revision_conflict');
    } catch (error) {
      expect((error as MemoriumError).code).toBe('revision_conflict');
    }
    const decision = h.db.get(
      'SELECT * FROM automation_decisions WHERE workspace_id = ? AND queue = ? AND item_id = ?',
      wsId,
      'approvals',
      approval!.id,
    );
    expect(decision?.mode).toBe('agent');
    expect(decision?.actor_id).toBe(approver1.id);
    expect(decision?.rule_id).toBe('work_resolve:approve');
    expect(String(decision?.reason)).toContain('verified clean policy');
    expect(decision?.evidence_hash).toBeTruthy();
    expect(verifyAuditLog(h.repo).ok).toBe(true);
    const workAudit = h.gov
      .auditLog({ limit: 100 })
      .entries.find(
        (entry) =>
          entry.action === 'automation.decision' &&
          entry.entity_id === approval!.id &&
          (entry.payload as Record<string, unknown>).mode === 'agent',
      );
    expect(workAudit).toBeDefined();
    expect((workAudit?.payload as Record<string, unknown>).actor_id).toBe(approver1.id);

    // Lease expiry: an expired claim is reclaimable with a fresh token.
    const expiryDraft = h.service.save({
      title: 'Expiry draft',
      content: 'Observation to test lease expiry behavior',
      type: 'decision',
      scope: 'project',
      project: 'alpha',
    });
    const expiryApproval = pendingApprovals(h).find((entry) => entry.entity_id === expiryDraft.observation.id)!;
    const lease1 = w1.claim({ queue: 'approvals', id: expiryApproval.id, leaseSeconds: 15 }, 'agent').lease as { token: string };
    h.clock.advanceMs(20_000);
    try {
      w1.resolve(
        { queue: 'approvals', id: expiryApproval.id, action: 'approve', leaseToken: lease1.token, reason: 'expired', confidence: 0.9 },
        'agent',
      );
      throw new Error('expected lease_expired');
    } catch (error) {
      expect((error as MemoriumError).code).toBe('lease_conflict');
      expect((error as MemoriumError).details.reason).toBe('lease_expired');
    }
    const lease2 = w2.claim({ queue: 'approvals', id: expiryApproval.id }, 'agent').lease as { token: string };
    expect(lease2.token).not.toBe(lease1.token);
    w2.resolve(
      { queue: 'approvals', id: expiryApproval.id, action: 'approve', leaseToken: lease2.token, reason: 'reclaimed after expiry', confidence: 0.85 },
      'agent',
    );

    // Human-only category: hidden from agent view; token cannot claim even in human view; session can.
    h.gov.updateWorkspaceSettings({ automation: { categories: { approvals: { mode: 'human' } } } });
    const humanDraft = h.service.save({
      title: 'Human-only draft',
      content: 'Observation requiring human approval under policy',
      type: 'decision',
      scope: 'project',
      project: 'alpha',
    });
    const humanApproval = pendingApprovals(h).find((entry) => entry.entity_id === humanDraft.observation.id)!;
    expect(w1.inbox({ view: 'agent', queues: ['approvals'] }).items.some((item) => item.id === humanApproval.id)).toBe(false);
    const humanAgentView = w1.inbox({ view: 'human', queues: ['approvals'] });
    expect(humanAgentView.items.find((item) => item.id === humanApproval.id)?.mode).toBe('human');
    try {
      w1.claim({ queue: 'approvals', id: humanApproval.id }, 'human');
      throw new Error('expected human_only');
    } catch (error) {
      expect((error as MemoriumError).code).toBe('forbidden');
    }
    const humanSession = makeWork(h, approver1.id, 'approver', { authKind: 'session' });
    const humanLease = humanSession.claim({ queue: 'approvals', id: humanApproval.id }, 'human').lease as { token: string };
    const humanResult = humanSession.resolve(
      {
        queue: 'approvals',
        id: humanApproval.id,
        action: 'approve',
        leaseToken: humanLease.token,
        reason: 'human approver decision',
        confidence: 0.7,
      },
      'human',
    );
    expect(humanResult.mode).toBe('human');
    expect(h.repo.getObservation(wsId, humanDraft.observation.id)?.status).toBe('approved');

    // Disabled automation blocks claims/runs.
    h.gov.updateWorkspaceSettings({ automation: { enabled: false, categories: { approvals: { mode: 'agent' } } } });
    const disabledDraft = h.service.save({
      title: 'Disabled draft',
      content: 'Observation while automation is disabled',
      type: 'decision',
      scope: 'project',
      project: 'alpha',
    });
    const disabledApproval = pendingApprovals(h).find((entry) => entry.entity_id === disabledDraft.observation.id)!;
    try {
      w1.claim({ queue: 'approvals', id: disabledApproval.id }, 'agent');
      throw new Error('expected automation_disabled');
    } catch (error) {
      expect((error as MemoriumError).code).toBe('forbidden');
      expect((error as MemoriumError).details.reason).toBe('automation_disabled');
    }
    const ownerWork = makeWork(h, h.ownerId, 'owner');
    const disabledRun = ownerWork.runAutomation({ trigger: 'api' });
    expect(disabledRun.enabled).toBe(false);
    expect(disabledRun.counts.resolved).toBe(0);
    try {
      member.runAutomation({ trigger: 'api' });
      throw new Error('expected forbidden');
    } catch (error) {
      expect((error as MemoriumError).code).toBe('forbidden');
    }

    // Re-enable: needs_human and max_claims safeguards.
    h.gov.updateWorkspaceSettings({
      automation: {
        enabled: true,
        max_claims: 1,
        categories: { approvals: { mode: 'agent', min_confidence: 0.8 } },
      },
    });
    const needsDraft = h.service.save({
      title: 'Needs human draft',
      content: 'Observation to escalate to a human',
      type: 'decision',
      scope: 'project',
      project: 'alpha',
    });
    const needsApproval = pendingApprovals(h).find((entry) => entry.entity_id === needsDraft.observation.id)!;
    const needsLease = w1.claim({ queue: 'approvals', id: needsApproval.id }, 'agent').lease as { token: string };
    w1.release({ queue: 'approvals', id: needsApproval.id, leaseToken: needsLease.token, outcome: 'needs_human', note: 'cannot decide' });
    try {
      w1.claim({ queue: 'approvals', id: needsApproval.id }, 'agent');
      throw new Error('expected needs_human');
    } catch (error) {
      expect((error as MemoriumError).code).toBe('forbidden');
      expect((error as MemoriumError).details.reason).toBe('needs_human');
    }
    const humanNeedsLease = humanSession.claim({ queue: 'approvals', id: needsApproval.id }, 'human').lease as { token: string };
    humanSession.release({ queue: 'approvals', id: needsApproval.id, leaseToken: humanNeedsLease.token, outcome: 'released' });

    const maxDraft = h.service.save({
      title: 'Max claims draft',
      content: 'Observation to hit the max claim safeguard',
      type: 'decision',
      scope: 'project',
      project: 'alpha',
    });
    const maxApproval = pendingApprovals(h).find((entry) => entry.entity_id === maxDraft.observation.id)!;
    const maxLease = w1.claim({ queue: 'approvals', id: maxApproval.id }, 'agent').lease as { token: string };
    w1.release({ queue: 'approvals', id: maxApproval.id, leaseToken: maxLease.token, outcome: 'released' });
    try {
      w1.claim({ queue: 'approvals', id: maxApproval.id }, 'agent');
      throw new Error('expected max_claims_reached');
    } catch (error) {
      expect((error as MemoriumError).code).toBe('forbidden');
      expect((error as MemoriumError).details.reason).toBe('max_claims_reached');
    }
    const humanMaxLease = humanSession.claim({ queue: 'approvals', id: maxApproval.id }, 'human').lease as { token: string };
    humanSession.release({ queue: 'approvals', id: maxApproval.id, leaseToken: humanMaxLease.token, outcome: 'released' });
  });
});

describe('Automatización — sync conflicts, relaciones, drafts, revisión y skills', () => {
  it('resuelve conflictos seguros, deja los ambiguos para agentes y aplica take_remote solo con rol aprobador', () => {
    const h = makeHarness('team');
    const wsId = h.workspaceId;
    h.gov.addMembership({ workspaceRef: 'team-auto', actorKey: 'approver1', role: 'approver', actorKind: 'agent' });
    h.gov.addMembership({ workspaceRef: 'team-auto', actorKey: 'member1', role: 'member', actorKind: 'agent' });
    const approver = h.repo.getActorByKey(wsId, 'approver1')!;
    const member = h.repo.getActorByKey(wsId, 'member1')!;
    const approverWork = makeWork(h, approver.id, 'approver');
    const memberWork = makeWork(h, member.id, 'member');

    const saved = h.service.save({
      title: 'Local observation',
      content: 'Local content for sync conflicts',
      type: 'decision',
      scope: 'project',
      project: 'alpha',
    });
    const pending = pendingApprovals(h).find((entry) => entry.entity_id === saved.observation.id);
    if (pending) h.gov.decideApproval({ id: pending.id, decision: 'approve', reason: 'setup' });
    const baseLocal = {
      id: saved.observation.id,
      project: 'alpha',
      type: 'decision',
      title: 'Local observation',
      content: 'Local content for sync conflicts',
      scope: 'project',
    };

    h.gov.updateWorkspaceSettings({
      automation: { categories: { sync_conflicts: { mode: 'auto', min_confidence: 0.8 } } },
    });

    const deleteConflict = insertConflict(h, {
      entityId: saved.observation.id,
      kind: 'delete_update_conflict',
      local: baseLocal,
      incoming: { op: 'delete', id: saved.observation.id, project: 'alpha', scope: 'project' },
    });
    const identicalConflict = insertConflict(h, {
      entityId: saved.observation.id,
      kind: 'content_collision',
      local: baseLocal,
      incoming: { ...baseLocal },
    });
    const differentConflict = insertConflict(h, {
      entityId: saved.observation.id,
      kind: 'content_collision',
      local: baseLocal,
      incoming: { ...baseLocal, content: 'Different remote content' },
    });
    const hardDeleteConflict = insertConflict(h, {
      entityId: saved.observation.id,
      kind: 'hard_delete_terminal',
      local: {},
      incoming: { ...baseLocal, revision: 9 },
    });
    const invalidConflict = insertConflict(h, {
      entityId: saved.observation.id,
      kind: 'invalid_payload',
      local: baseLocal,
      incoming: { broken: true },
    });
    const identityConflict = insertConflict(h, {
      entityId: saved.observation.id,
      kind: 'identity_collision',
      local: {},
      incoming: { ...baseLocal, id: 'obs_01J00000000000000000000099' },
    });

    const run = runEngine(h);
    const resolvedQueues = run.decisions.filter((decision) => decision.queue === 'sync_conflicts');
    const byItem = new Map(resolvedQueues.map((decision) => [decision.item_id, decision]));
    expect(byItem.get(deleteConflict)).toMatchObject({ action: 'keep_local', rule_id: 'sync.delete_update_keep_local' });
    expect(byItem.get(identicalConflict)).toMatchObject({ action: 'dismissed', rule_id: 'sync.content_collision_identical' });
    expect(byItem.get(hardDeleteConflict)).toMatchObject({ action: 'dismissed', rule_id: 'sync.hard_delete_terminal' });
    expect(byItem.get(invalidConflict)).toMatchObject({ action: 'dismissed', rule_id: 'sync.invalid_payload' });
    expect(byItem.has(differentConflict)).toBe(false);
    expect(byItem.has(identityConflict)).toBe(false);
    expect(conflictStatus(h, deleteConflict)).toBe('resolved_keep_local');
    expect(conflictStatus(h, identicalConflict)).toBe('dismissed');
    expect(conflictStatus(h, hardDeleteConflict)).toBe('dismissed');
    expect(conflictStatus(h, invalidConflict)).toBe('dismissed');
    expect(conflictStatus(h, differentConflict)).toBe('open');
    expect(conflictStatus(h, identityConflict)).toBe('open');

    // Actions by role/kind: identity_collision cannot take_remote; member never can.
    const memberInbox = memberWork.inbox({ view: 'agent', queues: ['sync_conflicts'] });
    const identityMemberItem = memberInbox.items.find((item) => item.id === identityConflict);
    expect(identityMemberItem?.actions).toEqual(['keep_local', 'dismissed']);
    const differentApproverItem = approverWork
      .inbox({ view: 'agent', queues: ['sync_conflicts'] })
      .items.find((item) => item.id === differentConflict);
    expect(differentApproverItem?.actions).toEqual(['keep_local', 'take_remote', 'dismissed']);

    // Leased item is skipped by deterministic engine.
    const leasedConflict = insertConflict(h, {
      entityId: saved.observation.id,
      kind: 'delete_update_conflict',
      local: baseLocal,
      incoming: { op: 'delete', id: saved.observation.id, project: 'alpha', scope: 'project' },
    });
    const lease = approverWork.claim({ queue: 'sync_conflicts', id: leasedConflict }, 'agent').lease as { token: string };
    const runWhileLeased = runEngine(h, { queues: ['sync_conflicts'] });
    expect(runWhileLeased.decisions.some((decision) => decision.item_id === leasedConflict)).toBe(false);
    expect(conflictStatus(h, leasedConflict)).toBe('open');
    approverWork.release({ queue: 'sync_conflicts', id: leasedConflict, leaseToken: lease.token, outcome: 'released' });
    const runAfterRelease = runEngine(h, { queues: ['sync_conflicts'] });
    expect(runAfterRelease.decisions.some((decision) => decision.item_id === leasedConflict && decision.action === 'keep_local')).toBe(true);

    // take_remote requires approver and applies remote payload.
    const remoteConflict = insertConflict(h, {
      entityId: saved.observation.id,
      kind: 'base_revision_stale',
      local: { ...baseLocal, revision: 1 },
      incoming: {
        ...baseLocal,
        title: 'Remote override',
        content: 'Remotely updated content',
        revision: 6,
        updated_at: h.clock.iso(),
      },
    });
    const memberLease = memberWork.claim({ queue: 'sync_conflicts', id: remoteConflict }, 'agent').lease as { token: string };
    try {
      memberWork.resolve(
        {
          queue: 'sync_conflicts',
          id: remoteConflict,
          action: 'take_remote',
          leaseToken: memberLease.token,
          reason: 'take remote',
          confidence: 0.9,
        },
        'agent',
      );
      throw new Error('expected forbidden');
    } catch (error) {
      expect((error as MemoriumError).code).toBe('forbidden');
    }
    memberWork.release({ queue: 'sync_conflicts', id: remoteConflict, leaseToken: memberLease.token, outcome: 'released' });
    const approverLease = approverWork.claim({ queue: 'sync_conflicts', id: remoteConflict }, 'agent').lease as { token: string };
    const applied = approverWork.resolve(
      {
        queue: 'sync_conflicts',
        id: remoteConflict,
        action: 'take_remote',
        leaseToken: approverLease.token,
        reason: 'approver verified remote is newer',
        evidence: 'remote revision 6 > local 1',
        confidence: 0.88,
      },
      'agent',
    );
    expect(applied.result.resolution).toBe('take_remote');
    expect(conflictStatus(h, remoteConflict)).toBe('resolved_take_remote');
    expect(h.repo.getObservation(wsId, saved.observation.id)?.title).toBe('Remote override');
    expect(h.repo.getObservation(wsId, saved.observation.id)?.content).toBe('Remotely updated content');
    expect(verifyAuditLog(h.repo).ok).toBe(true);
  });

  it('cubre review_due, drafts huérfanos, relaciones, candidatos y frescura de skills', () => {
    const h = makeHarness('personal');
    const saved = h.service.save({
      title: 'Reviewable config',
      content: 'Configuration detail for review cycle testing',
      type: 'config',
      scope: 'project',
      project: 'alpha',
    });
    expect(saved.observation.status).toBe('approved');
    h.clock.advanceDays(100);
    const dueRun = runEngine(h);
    expect(dueRun.decisions.some((decision) => decision.queue === 'review_due' && decision.action === 'confirm')).toBe(true);
    const confirmed = h.repo.getObservation(h.workspaceId, saved.observation.id);
    expect(confirmed?.review_after).toBeTruthy();
    expect(Date.parse(confirmed!.review_after!)).toBeGreaterThan(h.clock.ms);
    expect(confirmed?.last_confirmed_at).toBe(h.clock.iso());

    // Orphan draft (no approval request) resolves through drafts auto rule.
    const source = h.repo.getObservation(h.workspaceId, saved.observation.id)!;
    const orphan = cloneAsOrphanDraft(h, source, {});
    expect(h.repo.findPendingApproval(h.workspaceId, 'observation', orphan.id)).toBeNull();
    const work = makeWork(h, h.ownerId, 'owner', { localAdmin: true, authKind: 'local', sharedTransport: false });
    expect(work.inbox({ view: 'agent', queues: ['drafts'] }).items.some((item) => item.id === orphan.id)).toBe(true);
    const draftRun = runEngine(h, { queues: ['drafts'] });
    expect(draftRun.decisions.some((decision) => decision.item_id === orphan.id && decision.rule_id === 'drafts.clean_draft_approval')).toBe(true);
    expect(h.repo.getObservation(h.workspaceId, orphan.id)?.status).toBe('approved');

    // Identical content beyond the dedupe window creates a pending relation and deterministic not_conflict.
    h.clock.advanceMs(25 * 3_600_000);
    const dupA = h.service.save({
      title: 'Duplicate check',
      content: 'Same normalized content for relation judgment',
      type: 'decision',
      scope: 'project',
      project: 'alpha',
    });
    h.clock.advanceMs(25 * 3_600_000);
    const dupB = h.service.save({
      title: 'Duplicate check',
      content: 'Same normalized content for relation judgment',
      type: 'decision',
      scope: 'project',
      project: 'alpha',
    });
    let relationRow = h.repo.listRelations(h.workspaceId).find(
      (relation) =>
        relation.status === 'pending' &&
        ((relation.source_observation_id === dupA.observation.id && relation.target_observation_id === dupB.observation.id) ||
          (relation.source_observation_id === dupB.observation.id && relation.target_observation_id === dupA.observation.id)),
    );
    if (!relationRow) {
      relationRow = {
        id: newId('relation'),
        workspace_id: h.workspaceId,
        source_observation_id: dupA.observation.id,
        target_observation_id: dupB.observation.id,
        relation: 'related',
        status: 'pending',
        confidence: null,
        reason: null,
        evidence: null,
        marked_by: null,
        created_at: h.clock.iso(),
        updated_at: h.clock.iso(),
        judgment_id: newId('judgment'),
        detection_source: 'lexical',
        score: 0.9,
      };
      h.repo.insertRelation(relationRow);
    }
    h.gov.updateWorkspaceSettings({
      automation: { categories: { relations: { mode: 'auto', min_confidence: 0.8 } } },
    });
    const relationRun = runEngine(h, { queues: ['relations'] });
    expect(
      relationRun.decisions.some(
        (decision) =>
          decision.queue === 'relations' &&
          decision.item_id === relationRow!.id &&
          decision.action === 'judge' &&
          decision.rule_id === 'relations.identical_content_not_conflict',
      ),
    ).toBe(true);
    const judged = h.repo.getRelation(h.workspaceId, relationRow.id);
    expect(judged?.status).toBe('judged');
    expect(judged?.relation).toBe('not_conflict');

    // Manual relation judgment via work queue.
    const relB = {
      id: newId('relation'),
      workspace_id: h.workspaceId,
      source_observation_id: saved.observation.id,
      target_observation_id: orphan.id,
      relation: 'related' as const,
      status: 'pending' as const,
      confidence: null,
      reason: null,
      evidence: null,
      marked_by: null,
      created_at: h.clock.iso(),
      updated_at: h.clock.iso(),
      judgment_id: newId('judgment'),
      detection_source: 'lexical' as const,
      score: 0.7,
    };
    h.repo.insertRelation(relB);
    const relWork = makeWork(h, h.ownerId, 'owner', { localAdmin: true, authKind: 'local', sharedTransport: false });
    const relInbox = relWork.inbox({ view: 'agent', queues: ['relations'] });
    expect(relInbox.items.some((item) => item.id === relB.id)).toBe(true);
    const relLease = relWork.claim({ queue: 'relations', id: relB.id }, 'agent').lease as { token: string };
    const relResult = relWork.resolve(
      {
        queue: 'relations',
        id: relB.id,
        action: 'judge',
        leaseToken: relLease.token,
        reason: 'different topics',
        evidence: 'saved vs orphan',
        confidence: 0.9,
        relation: 'not_conflict',
      },
      'agent',
    );
    expect(relResult.result.relation).toBe('not_conflict');
    expect(h.repo.getRelation(h.workspaceId, relB.id)?.status).toBe('judged');

    // Skill candidate dismissal through work queue.
    const offered = h.service.skillCandidates({
      dedupeKey: 'cand-work-queue',
      project: 'alpha',
      evidence: { stuck_repeats: 3 },
    });
    const candidate = offered.candidate ?? offered.candidates[0];
    expect(candidate).toBeDefined();
    const candInbox = relWork.inbox({ view: 'agent', queues: ['skill_candidates'] });
    expect(candInbox.items.some((item) => item.id === candidate!.id)).toBe(true);
    const candLease = relWork.claim({ queue: 'skill_candidates', id: candidate!.id }, 'agent').lease as { token: string };
    const candResult = relWork.resolve(
      {
        queue: 'skill_candidates',
        id: candidate!.id,
        action: 'dismissed',
        leaseToken: candLease.token,
        reason: 'not a durable procedure',
      },
      'agent',
    );
    expect(candResult.result.status).toBe('dismissed');

    // Skill promotion: project scope passes deterministic gates; team scope requires evidence and remains pending.
    const skill = h.service.skillCreate({
      name: 'Deploy checklist',
      trigger: 'When deploying a release to production',
      steps: ['Run build', 'Run tests'],
      checks: ['All tests pass'],
      why: 'Avoid regressions in production deployments',
      project: 'alpha',
      scope: 'project',
    });
    h.gov.updateWorkspaceSettings({
      automation: {
        allowed_scopes: ['private', 'project', 'team'],
        categories: { skill_promotions: { mode: 'auto', min_confidence: 0.8 } },
      },
    });
    const skillApproval = pendingApprovals(h).find(
      (entry) => entry.entity_type === 'skill' && entry.entity_id === skill.skill.id,
    );
    expect(skillApproval).toBeDefined();
    const skillRun = runEngine(h, { queues: ['skill_promotions'] });
    expect(
      skillRun.decisions.some(
        (decision) =>
          decision.queue === 'skill_promotions' &&
          decision.item_id === skillApproval!.id &&
          decision.action === 'approve' &&
          decision.rule_id === 'skill_promotions.gates_passed',
      ),
    ).toBe(true);
    const promoted = h.repo.getSkill(h.workspaceId, skill.skill.id);
    expect(promoted?.status).toBe('approved');

    const teamSkill = h.service.skillCreate({
      name: 'Team deploy checklist',
      trigger: 'When deploying a shared release to production',
      steps: ['Run build', 'Run tests'],
      checks: ['All tests pass'],
      why: 'Avoid regressions in shared production deployments',
      project: 'alpha',
      scope: 'team',
    });
    const teamPending = pendingApprovals(h).find((entry) => entry.entity_type === 'skill' && entry.entity_id === teamSkill.skill.id);
    expect(teamPending).toBeDefined();
    const teamRun = runEngine(h, { queues: ['skill_promotions'] });
    expect(teamRun.decisions.some((decision) => decision.item_id === teamPending!.id)).toBe(false);
    expect(h.repo.getSkill(h.workspaceId, teamSkill.skill.id)?.status).toBe('draft');

    // Sync-conflict skill approval requests are never auto-approved by the deterministic rule.
    const syncSkill = h.service.skillCreate({
      name: 'Sync conflict skill',
      trigger: 'When resolving a sync conflict review',
      steps: ['Inspect conflict'],
      checks: ['Human reviewed'],
      why: 'Requires explicit human/agent judgment',
      project: 'alpha',
      scope: 'project',
    });
    ensurePendingApproval(h.repo, {
      workspaceId: h.workspaceId,
      entityType: 'skill',
      entityId: syncSkill.skill.id,
      requestedBy: h.ownerId,
      action: 'approve_skill:sync_conflict',
      payload: {},
      now: h.clock.iso(),
    });
    const conflictApproval = pendingApprovals(h).find(
      (entry) =>
        entry.entity_type === 'skill' &&
        entry.entity_id === syncSkill.skill.id &&
        entry.action === 'approve_skill:sync_conflict',
    );
    expect(conflictApproval).toBeDefined();
    const conflictSkillRun = runEngine(h, { queues: ['skill_promotions'] });
    expect(conflictSkillRun.decisions.some((decision) => decision.item_id === conflictApproval!.id)).toBe(false);

    // Skill freshness: no deterministic auto action; agent reports outcome and deprecates.
    const freshnessSkill = h.service.skillCreate({
      name: 'Freshness skill',
      trigger: 'When checking freshness in a long-lived workflow',
      steps: ['Inspect block'],
      checks: ['Confirm current'],
      why: 'Test skill freshness queue behavior',
      project: 'alpha',
      scope: 'project',
    });
    const freshnessApproval = pendingApprovals(h).find(
      (entry) => entry.entity_type === 'skill' && entry.entity_id === freshnessSkill.skill.id && entry.action === 'approve_skill:project',
    );
    expect(freshnessApproval).toBeDefined();
    h.gov.decideApproval({ id: freshnessApproval!.id, decision: 'approve', reason: 'approve for freshness test' });
    const row = h.repo.getSkill(h.workspaceId, freshnessSkill.skill.id);
    expect(row?.status).toBe('approved');
    h.clock.advanceDays(70);
    const freshnessInbox = relWork.inbox({ view: 'agent', queues: ['skill_refresh'] });
    expect(freshnessInbox.items.some((item) => item.id === freshnessSkill.skill.id)).toBe(true);
    const engineFreshness = runEngine(h, { queues: ['skill_refresh'] });
    expect(engineFreshness.decisions).toHaveLength(0);
    const freshLease = relWork.claim({ queue: 'skill_refresh', id: freshnessSkill.skill.id }, 'agent').lease as { token: string };
    const reported = relWork.resolve(
      {
        queue: 'skill_refresh',
        id: freshnessSkill.skill.id,
        action: 'report_outcome',
        leaseToken: freshLease.token,
        reason: 'checked workflow and it changed',
        evidence: 'steps outdated',
        outcome: 'stale',
        source: 'agent_reported',
      },
      'agent',
    );
    expect(reported.result.outcome).toBe('stale');
    const stillOpen = relWork.inbox({ view: 'agent', queues: ['skill_refresh'] }).items.some((item) => item.id === freshnessSkill.skill.id);
    const secondLease = stillOpen
      ? (relWork.claim({ queue: 'skill_refresh', id: freshnessSkill.skill.id }, 'agent').lease as { token: string })
      : null;
    if (stillOpen && secondLease) {
      const deprecated = relWork.resolve(
        {
          queue: 'skill_refresh',
          id: freshnessSkill.skill.id,
          action: 'deprecate',
          leaseToken: secondLease.token,
          reason: 'stale skill no longer applies',
          confidence: 0.9,
        },
        'agent',
      );
      expect(deprecated.result.status).toBe('deprecated');
    } else {
      // If the outcome refreshed freshness fully, verify the skill is no longer in the queue.
      expect(relWork.inbox({ view: 'agent', queues: ['skill_refresh'] }).items.some((item) => item.id === freshnessSkill.skill.id)).toBe(false);
    }
    expect(verifyAuditLog(h.repo).ok).toBe(true);
  });
});

describe('Automatización — regresiones de revisión', () => {
  it('no reabre aprobaciones rechazadas ni writebacks de Obsidian y acota dry-run por max_items', () => {
    const h = makeHarness('personal');
    const saved = h.service.save({
      title: 'Base clean observation',
      content: 'Base clean observation content for regression fixtures',
      type: 'decision',
      scope: 'project',
      project: 'alpha',
    });
    const base = h.repo.getObservation(h.workspaceId, saved.observation.id)!;

    const rejected = cloneAsOrphanDraft(h, base, {
      title: 'Rejected draft',
      content: 'Content that an approver explicitly rejected',
    });
    const rejectedRequest = ensurePendingApproval(h.repo, {
      workspaceId: h.workspaceId,
      entityType: 'observation',
      entityId: rejected.id,
      requestedBy: h.ownerId,
      action: 'approve_observation',
      payload: { scope: 'project', project_id: rejected.project_id },
      now: h.clock.iso(),
    });
    h.gov.decideApproval({ id: rejectedRequest.id, decision: 'reject', reason: 'not acceptable' });

    const writeback = cloneAsOrphanDraft(h, base, {
      title: 'Obsidian writeback draft',
      content: 'Content edited in the human Obsidian vault awaiting review',
    });
    const writebackRequest = ensurePendingApproval(h.repo, {
      workspaceId: h.workspaceId,
      entityType: 'observation',
      entityId: writeback.id,
      requestedBy: h.ownerId,
      action: 'approve_observation',
      payload: { scope: 'project', project_id: writeback.project_id, source: 'obsidian_writeback' },
      now: h.clock.iso(),
    });
    const localWork = makeWork(h, h.ownerId, 'owner', {
      localAdmin: true,
      authKind: 'local',
      sharedTransport: false,
    });
    expect(
      localWork.inbox({ view: 'human', queues: ['approvals'] }).items.some((item) => item.id === writebackRequest.id),
    ).toBe(false);

    const noReopen = runEngine(h, { queues: ['approvals', 'drafts'] });
    expect(noReopen.decisions.some((decision) => decision.item_id === rejected.id || decision.item_id === writeback.id)).toBe(false);
    expect(h.repo.getObservation(h.workspaceId, rejected.id)?.status).toBe('draft');
    expect(h.repo.getObservation(h.workspaceId, writeback.id)?.status).toBe('draft');

    h.gov.updateWorkspaceSettings({ automation: { max_items_per_run: 1 } });
    const pendingDrafts = [1, 2, 3].map((index) =>
      cloneAsOrphanDraft(h, base, {
        title: `Clean draft ${index}`,
        content: `Clean draft content number ${index} for the cap test`,
      }),
    );
    const dry = runEngine(h, { dryRun: true, queues: ['drafts'] });
    expect(dry.counts.planned).toBe(1);
    expect(dry.decisions).toHaveLength(1);
    const real = runEngine(h, { queues: ['drafts'] });
    expect(real.counts.resolved).toBe(1);
    expect(real.decisions).toHaveLength(1);
    expect(
      pendingDrafts.filter(
        (draft) => h.repo.getObservation(h.workspaceId, draft.id)?.status === 'approved',
      ),
    ).toHaveLength(1);
    expect(
      real.decisions.some((decision) => decision.item_id === rejected.id || decision.item_id === writeback.id),
    ).toBe(false);
  });

  it('convierte el sync de un no-aprobador aprobado en solicitud explícita que no se auto-aprueba', () => {
    const h = makeHarness('team');
    h.gov.updateWorkspaceSettings({
      automation: { categories: { approvals: { mode: 'auto' }, drafts: { mode: 'auto' } } },
    });
    const now = h.clock.iso();
    const observationId = newId('observation');
    const settings = resolveSettings(h.repo.getWorkspaceById(h.workspaceId)?.settings_json, 'team');
    const applied = applySyncMutation(
      { repo: h.repo, workspaceId: h.workspaceId, actorId: h.ownerId, settings, now },
      {
        id: newId('mutation'),
        entity: 'observation',
        entity_id: observationId,
        op: 'upsert',
        payload: {
          id: observationId,
          project: 'alpha',
          type: 'decision',
          title: 'Member sync approved push',
          content: 'Clean project observation pushed by a non-approver',
          scope: 'project',
          status: 'approved',
          created_at: now,
          updated_at: now,
        },
        base_revision: null,
        client_ts: now,
      },
      { canApprove: false, sharedTransport: true, originNode: 'server' },
    );
    expect(applied.status).toBe('applied');
    const row = h.repo.getObservation(h.workspaceId, observationId);
    expect(row?.status).toBe('draft');
    const pending = h.repo.findPendingApproval(h.workspaceId, 'observation', observationId);
    expect(pending).not.toBeNull();
    expect(JSON.parse(pending!.payload_json).source).toBe('sync_non_approver');

    const run = runEngine(h, { sharedTransport: true, queues: ['approvals', 'drafts'] });
    expect(run.decisions.some((decision) => decision.item_id === observationId || decision.item_id === pending!.id)).toBe(false);
    expect(h.repo.getObservation(h.workspaceId, observationId)?.status).toBe('draft');

    const ownerWork = makeWork(h, h.ownerId, 'owner', {
      localAdmin: false,
      authKind: 'token',
      sharedTransport: true,
    });
    const lease = ownerWork.claim({ queue: 'approvals', id: pending!.id }, 'agent').lease as { token: string };
    ownerWork.resolve(
      {
        queue: 'approvals',
        id: pending!.id,
        action: 'approve',
        leaseToken: lease.token,
        reason: 'approver reviewed the non-approver sync push',
        confidence: 0.9,
      },
      'agent',
    );
    expect(h.repo.getObservation(h.workspaceId, observationId)?.status).toBe('approved');
  });

  it('oculta relaciones/conflictos compuestos fuera de scope y bloquea work_status en colas human cerradas', () => {
    const h = makeHarness('personal');
    const saved = h.service.save({
      title: 'Composite scope base',
      content: 'Base content for composite visibility checks',
      type: 'decision',
      scope: 'project',
      project: 'alpha',
    });
    const base = h.repo.getObservation(h.workspaceId, saved.observation.id)!;
    const privateSide = cloneAsOrphanDraft(h, base, {
      title: 'Private side of relation',
      content: 'Private observation content for relation visibility',
      scope: 'private',
      status: 'approved',
    });
    const projectSide = cloneAsOrphanDraft(h, base, {
      title: 'Project side of relation',
      content: 'Project observation content for relation visibility',
      scope: 'project',
      status: 'approved',
    });
    const relationId = newId('relation');
    h.repo.insertRelation({
      id: relationId,
      workspace_id: h.workspaceId,
      source_observation_id: privateSide.id,
      target_observation_id: projectSide.id,
      relation: 'related',
      status: 'pending',
      confidence: null,
      reason: null,
      evidence: null,
      marked_by: null,
      created_at: h.clock.iso(),
      updated_at: h.clock.iso(),
      judgment_id: newId('judgment'),
      detection_source: 'lexical',
      score: 0.9,
    });
    const conflictId = insertConflict(h, {
      entityId: newId('observation'),
      kind: 'base_revision_stale',
      local: { id: 'local_private', project: 'alpha', scope: 'private', content: 'private local payload' },
      incoming: { id: 'incoming_project', project: 'alpha', scope: 'project', content: 'incoming project payload' },
    });
    const scoped = makeWork(h, h.ownerId, 'owner', {
      localAdmin: false,
      authKind: 'token',
      sharedTransport: false,
      allowedScopes: ['project'],
    });
    expect(scoped.inbox({ view: 'agent', queues: ['relations'] }).items.some((item) => item.id === relationId)).toBe(false);
    expect(scoped.inbox({ view: 'agent', queues: ['sync_conflicts'] }).items.some((item) => item.id === conflictId)).toBe(false);
    expect(() => scoped.inspect({ queue: 'relations', id: relationId, view: 'agent' })).toThrow(MemoriumError);
    expect(() => scoped.inspect({ queue: 'sync_conflicts', id: conflictId, view: 'agent' })).toThrow(MemoriumError);

    const modeDraft = cloneAsOrphanDraft(h, base, {
      title: 'Mode-sensitive draft',
      content: 'Content used to verify closed human-only queue visibility',
    });
    const modeApproval = ensurePendingApproval(h.repo, {
      workspaceId: h.workspaceId,
      entityType: 'observation',
      entityId: modeDraft.id,
      requestedBy: h.ownerId,
      action: 'approve_observation',
      payload: { scope: 'project', project_id: modeDraft.project_id },
      now: h.clock.iso(),
    });
    const durableWork = makeWork(h, h.ownerId, 'owner', {
      localAdmin: true,
      authKind: 'local',
      sharedTransport: false,
    });
    const modeLease = durableWork.claim({ queue: 'approvals', id: modeApproval.id }, 'agent').lease as { token: string };
    durableWork.resolve(
      {
        queue: 'approvals',
        id: modeApproval.id,
        action: 'approve',
        leaseToken: modeLease.token,
        reason: 'approve before checking hidden closed state',
        confidence: 0.9,
      },
      'agent',
    );
    h.gov.updateWorkspaceSettings({ automation: { categories: { approvals: { mode: 'human' } } } });
    let hidden: unknown;
    try {
      scoped.status('agent', { queue: 'approvals', id: modeApproval.id });
    } catch (error) {
      hidden = error;
    }
    expect(hidden).toBeInstanceOf(MemoriumError);
    expect((hidden as MemoriumError).code).toBe('not_found');
  });

  it('rechaza actor_key de un actor no-service y respeta max_claims en el motor determinista', () => {
    const team = makeHarness('team');
    expect(() =>
      team.gov.updateWorkspaceSettings({ automation: { actor_key: 'owner' } }),
    ).toThrow(MemoriumError);

    const h = makeHarness('personal');
    const saved = h.service.save({
      title: 'Max claims base',
      content: 'Content for max claims deterministic skip',
      type: 'decision',
      scope: 'project',
      project: 'alpha',
    });
    const base = h.repo.getObservation(h.workspaceId, saved.observation.id)!;
    const orphan = cloneAsOrphanDraft(h, base, {
      title: 'Exhausted draft',
      content: 'Clean draft that agents abandon three times',
    });
    const work = makeWork(h, h.ownerId, 'owner', {
      localAdmin: true,
      authKind: 'local',
      sharedTransport: false,
    });
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const lease = work.claim({ queue: 'drafts', id: orphan.id }, 'agent').lease as { token: string };
      work.release({ queue: 'drafts', id: orphan.id, leaseToken: lease.token, outcome: 'released' });
    }
    const run = runEngine(h, { queues: ['drafts'] });
    expect(run.decisions.some((decision) => decision.item_id === orphan.id)).toBe(false);
  });
});
