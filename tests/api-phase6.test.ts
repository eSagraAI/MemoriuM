import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildMemoriumServer } from '@memorium/api';
import { enqueueOfflineMutation, migrateEngram } from '@memorium/core';

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    try {
      await cleanup();
    } catch {
      // best effort
    }
  }
});

function tempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
  return dir;
}

async function openServer(prefix: string) {
  const dataDir = tempDir(prefix);
  const built = buildMemoriumServer({ dataDir, now: () => new Date('2026-12-27T12:00:00.000Z'), env: {}, logRequests: false });
  cleanups.push(() => built.close());
  const bootstrap = fs.readFileSync(built.bootstrapTokenFile!, 'utf8').trim();
  const inject = async (
    method: string,
    url: string,
    options: { body?: Record<string, unknown>; headers?: Record<string, string> } = {},
  ) => {
    const headers: Record<string, string> = { ...(options.headers ?? {}) };
    if (options.body !== undefined) headers['content-type'] = 'application/json';
    const res = await built.app.inject({
      method: method as never,
      url,
      headers,
      ...(options.body !== undefined ? { payload: options.body } : {}),
    });
    let json: Record<string, unknown> | null = null;
    try {
      json = res.json() as Record<string, unknown>;
    } catch {
      json = null;
    }
    return { status: res.statusCode, headers: res.headers, body: res.body, json };
  };
  const boot = await inject('POST', '/api/v1/auth/bootstrap', { body: { token: bootstrap } });
  const rawCookies = Array.isArray(boot.headers['set-cookie'])
    ? boot.headers['set-cookie']
    : [boot.headers['set-cookie']].filter(Boolean);
  const pairs = rawCookies
    .filter((value): value is string => Boolean(value))
    .map((value) => value.split(';')[0] ?? '');
  const cookie = pairs.join('; ');
  const csrfPair = pairs.find((pair) => pair.startsWith('memorium_csrf='));
  const csrf = csrfPair ? decodeURIComponent(csrfPair.slice('memorium_csrf='.length)) : '';
  const authHeaders = { cookie, 'x-memorium-csrf': csrf };
  const authed = (method: string, url: string, body?: Record<string, unknown>) =>
    inject(method, url, { headers: authHeaders, ...(body !== undefined ? { body } : {}) });
  const me = await authed('GET', '/api/v1/me');
  const workspaceId = ((me.json?.data as { workspace: { id: string } }).workspace).id;
  return { built, dataDir, inject, authed, workspaceId };
}

function dataOf(res: { json: Record<string, unknown> | null }): Record<string, unknown> {
  return (res.json?.data ?? {}) as Record<string, unknown>;
}

describe('API Fase 6 — sync servidor, conflictos, migración, repair y UI', () => {
  it('push/pull replican con idempotencia, tombstones, conflictos, scopes y privacidad negativa', async () => {
    const s = await openServer('memorium-api-p6-');
    const page = await s.authed('GET', '/');
    expect(page.status).toBe(200);
    expect(page.body).toContain('id="view-sync"');
    expect(page.body).toContain('Sync, conflictos y migración');
    const js = await s.authed('GET', '/ui.js');
    expect(js.body).toContain('loadSync');
    expect(js.body).not.toContain('http://');
    expect(js.body).not.toContain('https://');

    const basePayload = {
      id: 'obs_01J0000000000000000000P601',
      project: 'api-sync',
      type: 'decision',
      title: 'Observación servidor',
      content: 'Contenido push servidor.',
      scope: 'project',
      status: 'approved',
      origin: 'agent',
      revision: 1,
      created_at: '2026-12-27T10:00:00.000Z',
      updated_at: '2026-12-27T10:00:00.000Z',
      tags: [],
      author_key: 'api-tester',
      author_name: 'API Tester',
    };
    const push = await s.authed('POST', '/api/v1/sync/push', {
      workspace_id: 'other-workspace-must-be-ignored',
      mutations: [
        {
          id: 'api-mut-1',
          entity: 'observation',
          entity_id: basePayload.id,
          op: 'upsert',
          payload: basePayload,
          base_revision: null,
          client_ts: '2026-12-27T10:00:00.000Z',
        },
      ],
    });
    expect(push.status).toBe(200);
    const pushData = dataOf(push);
    expect(pushData.workspace_id).toBe(s.workspaceId);
    const accepted = pushData.accepted as Array<Record<string, unknown>>;
    expect(accepted[0]?.status).toBe('applied');
    expect(Number(accepted[0]?.server_seq)).toBeGreaterThanOrEqual(1);

    // Replay with same mutation id is idempotent.
    const replay = await s.authed('POST', '/api/v1/sync/push', {
      mutations: [
        { id: 'api-mut-1', entity: 'observation', entity_id: basePayload.id, op: 'upsert', payload: basePayload, base_revision: null, client_ts: '2026-12-27T10:00:00.000Z' },
      ],
    });
    expect(replay.status).toBe(200);
    expect((dataOf(replay).accepted as Array<Record<string, unknown>>)[0]?.status).toBe('duplicate');
    expect((dataOf(replay).accepted as Array<Record<string, unknown>>)[0]?.server_seq).toBe(accepted[0]?.server_seq);

    // Stale base_revision creates conflict, never overwrites silently.
    const stale = await s.authed('POST', '/api/v1/sync/push', {
      mutations: [
        {
          id: 'api-mut-stale',
          entity: 'observation',
          entity_id: basePayload.id,
          op: 'upsert',
          payload: { ...basePayload, content: 'Contenido obsoleto', revision: 2, updated_at: '2026-12-27T10:05:00.000Z' },
          base_revision: 99,
          client_ts: '2026-12-27T10:05:00.000Z',
        },
      ],
    });
    expect(stale.status).toBe(200);
    expect((dataOf(stale).accepted as Array<Record<string, unknown>>)[0]?.status).toBe('conflict');
    const conflicts = await s.authed('GET', '/api/v1/sync/conflicts?status=open');
    expect(conflicts.status).toBe(200);
    const conflictList = dataOf(conflicts).conflicts as Array<Record<string, unknown>>;
    expect(conflictList.some((c) => c.kind === 'base_revision_stale' && c.entity_id === basePayload.id)).toBe(true);

    // Privacy negative on shared transport.
    const promptPush = await s.authed('POST', '/api/v1/sync/push', {
      mutations: [{ id: 'api-mut-prompt', entity: 'prompt', entity_id: 'prm_x', op: 'upsert', payload: { id: 'prm_x', content: 'NO-PROMPT' }, client_ts: '2026-12-27T10:00:00.000Z' }],
    });
    expect(promptPush.status).toBe(422);
    expect((promptPush.json?.error as { code: string }).code).toBe('privacy_blocked');
    const privatePush = await s.authed('POST', '/api/v1/sync/push', {
      mutations: [{ id: 'api-mut-private', entity: 'observation', entity_id: 'obs_priv', op: 'upsert', payload: { ...basePayload, id: 'obs_priv', scope: 'private', content: 'NO-PRIVATE' }, client_ts: '2026-12-27T10:00:00.000Z' }],
    });
    expect(privatePush.status).toBe(403);
    expect((privatePush.json?.error as { code: string }).code).toBe('scope_forbidden');
    const draftPush = await s.authed('POST', '/api/v1/sync/push', {
      mutations: [{ id: 'api-mut-draft', entity: 'observation', entity_id: 'obs_draft', op: 'upsert', payload: { ...basePayload, id: 'obs_draft', status: 'draft' }, client_ts: '2026-12-27T10:00:00.000Z' }],
    });
    expect(draftPush.status).toBe(422);
    expect((draftPush.json?.error as { code: string }).code).toBe('privacy_blocked');

    // Pull respects since/limit and includes tombstones after delete push.
    const page1 = await s.authed('GET', '/api/v1/sync/pull?since=0&limit=1');
    expect(page1.status).toBe(200);
    const page1Data = dataOf(page1);
    expect(page1Data.items as unknown[]).toHaveLength(1);
    expect(page1Data.has_more).toBe(true);
    const cursor = Number(page1Data.next_cursor);
    const deletePush = await s.authed('POST', '/api/v1/sync/push', {
      mutations: [
        {
          id: 'api-mut-delete',
          entity: 'observation',
          entity_id: basePayload.id,
          op: 'delete',
          payload: { id: basePayload.id, project: 'api-sync', scope: 'project', revision: 1, deleted_at: '2026-12-27T11:00:00.000Z', updated_at: '2026-12-27T11:00:00.000Z' },
          client_ts: '2026-12-27T11:00:00.000Z',
        },
      ],
    });
    expect(deletePush.status).toBe(200);
    expect((dataOf(deletePush).accepted as Array<Record<string, unknown>>)[0]?.status).toBe('applied');
    const afterDelete = await s.authed('GET', `/api/v1/sync/pull?since=${cursor}&limit=50`);
    const deletedItem = (dataOf(afterDelete).items as Array<Record<string, unknown>>).find((item) => item.id === 'api-mut-delete');
    expect(deletedItem?.op).toBe('delete');
    expect((deletedItem?.payload as { deleted_at?: string }).deleted_at).toBe('2026-12-27T11:00:00.000Z');
    const pulledText = JSON.stringify(afterDelete.json);
    expect(pulledText).not.toContain('NO-PROMPT');
    expect(pulledText).not.toContain('NO-PRIVATE');

    // Resolve conflict through REST.
    const conflictId = String(conflictList.find((c) => c.kind === 'base_revision_stale')?.id);
    const resolve = await s.authed('POST', `/api/v1/sync/conflicts/${encodeURIComponent(conflictId)}/resolve`, { resolution: 'keep_local' });
    expect(resolve.status).toBe(200);
    expect(dataOf(resolve).status).toBe('resolved_keep_local');

    // Scoped token: project allowlist filters pull items.
    const tokenCreate = await s.authed('POST', '/api/v1/tokens', {
      actor_key: 'scoped-reader',
      role: 'reader',
      scopes: { projects: ['allowed-only'] },
    });
    expect(tokenCreate.status).toBe(200);
    const scopedToken = dataOf(tokenCreate).token as string;
    const scopedPull = await s.inject('GET', '/api/v1/sync/pull?since=0&limit=100', {
      headers: { authorization: `Bearer ${scopedToken}` },
    });
    expect(scopedPull.status).toBe(200);
    expect((dataOf(scopedPull).items as unknown[])).toHaveLength(0);
    expect((dataOf(scopedPull).policy as Record<string, unknown>).projects_filtered).toBe(true);

    // Status endpoint reflects server state.
    const status = await s.authed('GET', '/api/v1/sync/status');
    expect(status.status).toBe(200);
    const statusData = dataOf(status);
    expect(statusData.workspace_id).toBe(s.workspaceId);
    expect(Number(statusData.mutations)).toBeGreaterThanOrEqual(3);
    expect(Number(statusData.conflicts_open)).toBe(0);
    expect(statusData.node_id).toMatch(/^node_/);
    // Reader cannot push.
    const readerTokenCreate = await s.authed('POST', '/api/v1/tokens', { actor_key: 'reader-push', role: 'reader' });
    const readerToken = dataOf(readerTokenCreate).token as string;
    const readerPush = await s.inject('POST', '/api/v1/sync/push', {
      headers: { authorization: `Bearer ${readerToken}` },
      body: { mutations: [{ id: 'read', entity: 'observation', entity_id: 'obs_read', op: 'upsert', payload: basePayload }] },
    });
    expect(readerPush.status).toBe(403);
  });

  it('expone batches de migración, rollback, cola offline y repair previsualización/confirmación', async () => {
    const s = await openServer('memorium-api-p6-mig-');
    const fixture = {
      version: '0.2.0',
      exported_at: '2026-12-27T08:00:00.000Z',
      sessions: [],
      observations: [
        {
          id: 1,
          sync_id: '01JAPIMIGOBS0000000000000001',
          session_id: '',
          type: 'decision',
          title: 'Migrada por API',
          content: 'Contenido migrado API.',
          project: 'api-mig',
          scope: 'project',
          revision_count: 1,
          duplicate_count: 0,
          pinned: false,
          created_at: '2026-12-26T08:00:00.000Z',
          updated_at: '2026-12-26T08:00:00.000Z',
          deleted_at: null,
        },
      ],
      prompts: [],
      relations: [],
      prompt_tombstones: [],
    };
    const report = migrateEngram({
      input: fixture,
      mode: 'apply',
      confirm: true,
      repository: s.built.repo,
      workspaceId: s.workspaceId,
      now: '2026-12-27T12:10:00.000Z',
    });
    const batches = await s.authed('GET', '/api/v1/migrations/batches');
    expect(batches.status).toBe(200);
    expect((dataOf(batches).batches as Array<Record<string, unknown>>).some((batch) => batch.id === report.batch_id && batch.kind === 'engram')).toBe(true);
    const rollback = await s.authed('POST', '/api/v1/migrations/rollback', { batch_id: report.batch_id });
    expect(rollback.status).toBe(200);
    expect(dataOf(rollback).status).toBe('rolled_back');
    expect(Number(dataOf(rollback).total_deleted)).toBeGreaterThanOrEqual(1);

    // Offline queue: stalled row visible, repair preview then explicit confirm.
    enqueueOfflineMutation({
      repo: s.built.repo,
      workspaceId: s.workspaceId,
      targetKey: 'server',
      now: '2026-12-27T12:00:00.000Z',
      mutation: {
        id: 'api-queue-failed',
        entity: 'observation',
        entity_id: 'obs_01J0000000000000000000P602',
        op: 'upsert',
        payload: { id: 'obs_01J0000000000000000000P602', project: 'api-sync', type: 'decision', title: 'Q', content: 'Q', scope: 'project', status: 'approved' },
        base_revision: null,
        client_ts: '2026-12-27T12:00:00.000Z',
      },
    });
    s.built.repo.database().run(
      "UPDATE sync_offline_queue SET status = 'failed', attempts = 8, last_error = 'upstream down' WHERE id = 'api-queue-failed'",
    );
    const queue = await s.authed('GET', '/api/v1/sync/queue?status=failed');
    expect(queue.status).toBe(200);
    expect((dataOf(queue).queue as Array<Record<string, unknown>>).some((row) => row.id === 'api-queue-failed')).toBe(true);
    const health = await s.authed('GET', '/api/v1/health');
    expect(health.status).toBe(200);
    expect(Number((dataOf(health).schema_version ?? s.built.repo.getDiagnostics().migrations.currentVersion))).toBe(6);

    const preview = await s.authed('GET', '/api/v1/repair/preview');
    expect(preview.status).toBe(200);
    expect((dataOf(preview).actions as Array<Record<string, unknown>>).some((action) => action.id === 'requeue_offline_queue')).toBe(true);
    const noConfirm = await s.authed('POST', '/api/v1/repair', {});
    expect(noConfirm.status).toBe(400);
    const applied = await s.authed('POST', '/api/v1/repair', { confirm: true });
    expect(applied.status).toBe(200);
    expect(Number(dataOf(applied).applied)).toBeGreaterThanOrEqual(1);
    const after = await s.authed('GET', '/api/v1/sync/queue?status=pending');
    expect((dataOf(after).queue as Array<Record<string, unknown>>).some((row) => row.id === 'api-queue-failed')).toBe(true);
    const audit = await s.authed('GET', '/api/v1/audit');
    expect(audit.status).toBe(after.status === 401 ? 401 : 200);
  });
});
