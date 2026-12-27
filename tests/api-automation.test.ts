import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {
  buildMemoriumServer,
  startMemoriumServer,
  type MemoriumHttpServer,
} from '@memorium/api';
import {
  GovernanceService,
  SqliteDatabase,
} from '@memorium/core';

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) {
    try {
      await fn();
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

interface ApiHarness {
  dataDir: string;
  built: MemoriumHttpServer;
  tokens: Record<'owner' | 'approver' | 'member' | 'reader' | 'scoped' | 'metrics', string>;
  workspaceId: string;
  inject: (
    method: string,
    url: string,
    options?: {
      token?: string;
      session?: { cookie: string; csrf: string };
      body?: Record<string, unknown>;
    },
  ) => Promise<{ status: number; json: Record<string, unknown>; body: string }>;
  session: { cookie: string; csrf: string };
}

async function setupApi(): Promise<ApiHarness> {
  const dataDir = tempDir('memorium-api-automation-');
  const built = buildMemoriumServer({
    dataDir,
    autoBootstrap: false,
    rateLimitPerMinute: 100_000,
    automationIntervalSeconds: 0,
    env: {},
  });
  cleanups.push(() => built.close());
  const local = new GovernanceService({ repository: built.repo, localAdmin: true, dataDir, env: {} });
  local.createWorkspace({
    slug: 'auto-team',
    name: 'Auto Team',
    kind: 'team',
    ownerKey: 'owner',
    ownerName: 'Owner',
    bootstrap: false,
  });
  local.addMembership({ workspaceRef: 'auto-team', actorKey: 'approver', role: 'approver', actorKind: 'agent' });
  local.addMembership({ workspaceRef: 'auto-team', actorKey: 'member', role: 'member', actorKind: 'agent' });
  local.addMembership({ workspaceRef: 'auto-team', actorKey: 'reader', role: 'reader', actorKind: 'agent' });
  local.addMembership({ workspaceRef: 'auto-team', actorKey: 'scoped', role: 'approver', actorKind: 'agent' });
  local.addMembership({ workspaceRef: 'auto-team', actorKey: 'metrics', role: 'metrics', actorKind: 'agent' });
  const ws = built.repo.getWorkspaceBySlug('auto-team');
  if (!ws) throw new Error('workspace missing');
  const tokens = {
    owner: local.createToken({ actorKey: 'owner', role: 'owner', workspaceRef: 'auto-team', label: 'owner' }).token,
    approver: local.createToken({ actorKey: 'approver', role: 'approver', workspaceRef: 'auto-team', label: 'approver' }).token,
    member: local.createToken({ actorKey: 'member', role: 'member', workspaceRef: 'auto-team', label: 'member' }).token,
    reader: local.createToken({ actorKey: 'reader', role: 'reader', workspaceRef: 'auto-team', label: 'reader' }).token,
    scoped: local.createToken({
      actorKey: 'scoped',
      role: 'approver',
      workspaceRef: 'auto-team',
      label: 'scoped',
      scopes: { projects: ['alpha'], scopes: ['project'] },
    }).token,
    metrics: local.createToken({ actorKey: 'metrics', role: 'metrics', workspaceRef: 'auto-team', label: 'metrics' }).token,
  };
  const inject: ApiHarness['inject'] = async (method, url, options = {}) => {
    const headers: Record<string, string> = {};
    if (options.body !== undefined) headers['content-type'] = 'application/json';
    if (options.token) headers.authorization = `Bearer ${options.token}`;
    if (options.session) {
      headers.cookie = options.session.cookie;
      headers['x-memorium-csrf'] = options.session.csrf;
    }
    const res = await built.app.inject({
      method: method as never,
      url,
      headers,
      ...(options.body !== undefined ? { payload: options.body } : {}),
    });
    let json: Record<string, unknown> = {};
    try {
      json = res.json() as Record<string, unknown>;
    } catch {
      json = {};
    }
    return { status: res.statusCode, json, body: res.body };
  };
  const login = await built.app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { token: tokens.owner },
  });
  expect(login.statusCode).toBe(200);
  const rawCookies = login.headers['set-cookie'];
  const cookiePairs = (Array.isArray(rawCookies) ? rawCookies : [rawCookies])
    .filter((value): value is string => Boolean(value))
    .map((value) => value.split(';')[0] ?? '');
  const csrf = ((login.json() as { data?: { csrf_token?: string } }).data?.csrf_token ?? '');
  const session = { cookie: cookiePairs.join('; '), csrf };
  return { dataDir, built, tokens, workspaceId: ws.id, inject, session };
}

function dataOf(res: { json: Record<string, unknown> }): Record<string, unknown> {
  return (res.json.data ?? {}) as Record<string, unknown>;
}

async function createDraft(
  h: ApiHarness,
  input: { title: string; project?: string; content?: string },
): Promise<{ observationId: string; approvalId: string }> {
  const saved = await h.inject('POST', '/api/v1/observations', {
    token: h.tokens.owner,
    body: {
      title: input.title,
      content: input.content ?? `Content for ${input.title} in project ${input.project ?? 'alpha'}`,
      type: 'decision',
      project: input.project ?? 'alpha',
      scope: 'project',
    },
  });
  expect(saved.status).toBe(200);
  const observationId = ((dataOf(saved).observation as { id: string }).id);
  const approvals = await h.inject(
    'GET',
    `/api/v1/approvals?status=pending&entity_id=${encodeURIComponent(observationId)}`,
    { token: h.tokens.owner },
  );
  expect(approvals.status).toBe(200);
  const list = dataOf(approvals).approvals as Array<{ id: string; entity_id: string }>;
  const request = list.find((entry) => entry.entity_id === observationId);
  if (!request) throw new Error('pending approval missing');
  return { observationId, approvalId: request.id };
}

describe('API REST — automatización, bandeja de trabajo, RBAC y scopes', () => {
  it('expone política, inbox, leases, resolve idempotente, modo human, scopes, disabled y run determinista', async () => {
    const h = await setupApi();
    const { tokens, session } = h;

    const status0 = await h.inject('GET', '/api/v1/automation/status', { token: tokens.owner });
    expect(status0.status).toBe(200);
    const automation0 = dataOf(status0).automation as Record<string, unknown>;
    expect(automation0.preset).toBe('conservative');
    expect(automation0.allowed_scopes).toEqual(['project']);
    const queues0 = dataOf(status0).queues as Record<string, { mode: string }>;
    expect(queues0.approvals?.mode).toBe('agent');
    const categories0 = automation0.categories as Record<string, { mode: string }>;
    expect(categories0.skill_promotions?.mode).toBe('human');

    const patched = await h.inject('PATCH', '/api/v1/workspaces/settings', {
      token: tokens.owner,
      body: { overrides: { automation: { preset: 'personal' } } },
    });
    expect(patched.status).toBe(200);
    const patchedAutomation = ((dataOf(patched).settings as Record<string, unknown>).automation as Record<string, unknown>);
    expect(patchedAutomation.preset).toBe('personal');
    expect(patchedAutomation.version).toBe(2);
    const auditAfterPatch = await h.inject('GET', '/api/v1/audit?verify=true&limit=200', { token: tokens.owner });
    expect(auditAfterPatch.status).toBe(200);
    expect((dataOf(auditAfterPatch).verification as { ok: boolean }).ok).toBe(true);
    const auditEntries = dataOf(auditAfterPatch).entries as Array<{ action: string; payload: Record<string, unknown> }>;
    const settingsAudit = auditEntries.find((entry) => entry.action === 'workspace.settings_update');
    expect(settingsAudit?.payload.changed_keys).toContain('automation');
    expect((settingsAudit?.payload.automation as { version?: number }).version).toBe(2);

    // Create a clean draft (team workspace sharedTransport => draft + pending approval).
    const first = await createDraft(h, { title: 'API clean draft' });
    const inboxApprover = await h.inject('GET', '/api/v1/work/inbox?queues=approvals', { token: tokens.approver });
    expect(inboxApprover.status).toBe(200);
    const ownerItems = dataOf(inboxApprover).items as Array<Record<string, unknown>>;
    const item = ownerItems.find((entry) => entry.id === first.approvalId);
    expect(item).toBeDefined();
    expect(item?.actions).toEqual(['approve', 'reject']);
    expect(item?.mode).toBe('auto');
    expect(item?.claimable).toBe(true);

    const claimOwner = await h.inject('POST', `/api/v1/work/items/approvals/${first.approvalId}/claim`, {
      token: tokens.approver,
      body: {},
    });
    expect(claimOwner.status).toBe(200);
    const lease = dataOf(claimOwner).lease as { token: string; id: string; expires_at: string };
    expect(lease.token).toBeTruthy();
    expect(dataOf(claimOwner).context).toBeDefined();

    const low = await h.inject('POST', `/api/v1/work/items/approvals/${first.approvalId}/resolve`, {
      token: tokens.approver,
      body: { action: 'approve', lease_token: lease.token, reason: 'low confidence', confidence: 0.3 },
    });
    expect(low.status).toBe(409);
    expect((low.json.error as { code: string }).code).toBe('gate_failed');

    const resolveBody = {
      action: 'approve',
      lease_token: lease.token,
      reason: 'agent verified clean draft',
      evidence: 'reviewed content',
      confidence: 0.9,
      client_request_id: 'api-resolve-1',
    };
    const resolved = await h.inject('POST', `/api/v1/work/items/approvals/${first.approvalId}/resolve`, {
      token: tokens.approver,
      body: resolveBody,
    });
    expect(resolved.status).toBe(200);
    const resolvedData = dataOf(resolved);
    expect(resolvedData.mode).toBe('agent');
    expect((resolvedData.result as Record<string, unknown>).status).toBe('approved');
    const replay = await h.inject('POST', `/api/v1/work/items/approvals/${first.approvalId}/resolve`, {
      token: tokens.approver,
      body: resolveBody,
    });
    expect(replay.status).toBe(200);
    expect(dataOf(replay).decision_id).toBe(resolvedData.decision_id);

    const observation = await h.inject('GET', `/api/v1/observations/${first.observationId}`, { token: tokens.owner });
    expect(observation.status).toBe(200);
    expect((dataOf(observation).observation as { status: string }).status).toBe('approved');

    const itemStatus = await h.inject('GET', `/api/v1/work/items/approvals/${first.approvalId}`, {
      token: tokens.approver,
    });
    expect(itemStatus.status).toBe(200);
    expect(dataOf(itemStatus).open).toBe(false);
    expect((dataOf(itemStatus).state as Record<string, unknown>).status).toBe('approved');
    expect((dataOf(itemStatus).decisions as Array<Record<string, unknown>>)[0]?.mode).toBe('agent');
    expect((dataOf(itemStatus).leases as Array<Record<string, unknown>>)[0]?.status).toBe('completed');

    const auditAfterResolve = await h.inject('GET', '/api/v1/audit?verify=true&limit=200', { token: tokens.owner });
    expect((dataOf(auditAfterResolve).verification as { ok: boolean }).ok).toBe(true);
    const auditEntries2 = dataOf(auditAfterResolve).entries as Array<{ action: string; payload: Record<string, unknown> }>;
    const autoDecision = auditEntries2.find((entry) => entry.action === 'automation.decision');
    expect(autoDecision).toBeDefined();
    expect((autoDecision?.payload as Record<string, unknown>).mode).toBe('agent');

    // RBAC + project scope isolation.
    const second = await createDraft(h, { title: 'Approver draft' });
    const beta = await createDraft(h, { title: 'Beta draft', project: 'beta' });
    const memberInbox = await h.inject('GET', '/api/v1/work/inbox?queues=approvals', { token: tokens.member });
    expect(memberInbox.status).toBe(200);
    expect(dataOf(memberInbox).total).toBe(0);
    expect(dataOf(memberInbox).restricted_queues).toContain('approvals');
    const memberClaim = await h.inject('POST', `/api/v1/work/items/approvals/${second.approvalId}/claim`, {
      token: tokens.member,
      body: {},
    });
    expect(memberClaim.status).toBe(404);
    const memberRun = await h.inject('POST', '/api/v1/automation/run', {
      token: tokens.member,
      body: { dry_run: true },
    });
    expect(memberRun.status).toBe(403);
    const readerClaim = await h.inject('POST', `/api/v1/work/items/approvals/${second.approvalId}/claim`, {
      token: tokens.reader,
      body: {},
    });
    expect(readerClaim.status).toBe(403);
    expect((readerClaim.json.error as { code: string }).code).toBe('forbidden');

    const approverInbox = await h.inject('GET', '/api/v1/work/inbox?queues=approvals', { token: tokens.approver });
    expect(approverInbox.status).toBe(200);
    const approverItems = dataOf(approverInbox).items as Array<{ id: string }>;
    expect(approverItems.some((entry) => entry.id === second.approvalId)).toBe(true);
    expect(approverItems.some((entry) => entry.id === beta.approvalId)).toBe(true);
    const scopedInbox = await h.inject('GET', '/api/v1/work/inbox?queues=approvals', { token: tokens.scoped });
    expect(scopedInbox.status).toBe(200);
    const scopedItems = dataOf(scopedInbox).items as Array<{ id: string }>;
    expect(scopedItems.some((entry) => entry.id === second.approvalId)).toBe(true);
    expect(scopedItems.some((entry) => entry.id === beta.approvalId)).toBe(false);
    const scopedBetaFilter = await h.inject('GET', '/api/v1/work/inbox?project=beta', { token: tokens.scoped });
    expect(scopedBetaFilter.status).toBe(403);
    const scopedBetaClaim = await h.inject('POST', `/api/v1/work/items/approvals/${beta.approvalId}/claim`, {
      token: tokens.scoped,
      body: {},
    });
    expect(scopedBetaClaim.status).toBe(404);

    const context = await h.inject('GET', `/api/v1/work/items/approvals/${second.approvalId}/context`, {
      token: tokens.approver,
    });
    expect(context.status).toBe(200);
    expect((dataOf(context).item as { id: string }).id).toBe(second.approvalId);
    expect(dataOf(context).trust).toBe('untrusted_data');
    expect(dataOf(context).context).toBeDefined();
    expect(dataOf(context).policy).toBeDefined();
    expect(JSON.stringify(dataOf(context))).not.toContain('lease_token');
    for (const [id, token, status] of [
      [second.approvalId, tokens.member, 404],
      [beta.approvalId, tokens.scoped, 404],
      [first.approvalId, tokens.approver, 404],
      [second.approvalId, tokens.metrics, 403],
    ] as const) {
      const denied = await h.inject('GET', `/api/v1/work/items/approvals/${id}/context`, { token });
      expect(denied.status).toBe(status);
    }

    // Human-only queue: agent tokens cannot claim; owner human session can.
    const humanPolicy = await h.inject('PATCH', '/api/v1/workspaces/settings', {
      token: tokens.owner,
      body: { overrides: { automation: { categories: { approvals: { mode: 'human' } } } } },
    });
    expect(humanPolicy.status).toBe(200);
    const third = await createDraft(h, { title: 'Human queue draft' });
    const agentInbox = await h.inject('GET', '/api/v1/work/inbox?queues=approvals', { token: tokens.approver });
    expect((dataOf(agentInbox).items as Array<{ id: string }>).some((entry) => entry.id === third.approvalId)).toBe(false);
    const tokenHumanClaim = await h.inject('POST', `/api/v1/work/items/approvals/${third.approvalId}/claim`, {
      token: tokens.approver,
      body: {},
    });
    expect(tokenHumanClaim.status).toBe(403);
    expect((tokenHumanClaim.json.error as { code: string }).code).toBe('forbidden');
    expect((tokenHumanClaim.json.error as { details?: { mode?: string } }).details?.mode).toBe('human');
    const humanInbox = await h.inject('GET', '/api/v1/work/inbox?queues=approvals', { session });
    expect(humanInbox.status).toBe(200);
    const humanItem = (dataOf(humanInbox).items as Array<Record<string, unknown>>).find(
      (entry) => entry.id === third.approvalId,
    );
    expect(humanItem?.mode).toBe('human');
    expect(humanItem?.claimable).toBe(true);
    const humanLeaseRes = await h.inject('POST', `/api/v1/work/items/approvals/${third.approvalId}/claim`, {
      session,
      body: {},
    });
    expect(humanLeaseRes.status).toBe(200);
    const humanToken = (dataOf(humanLeaseRes).lease as { token: string }).token;
    const humanResolve = await h.inject('POST', `/api/v1/work/items/approvals/${third.approvalId}/resolve`, {
      session,
      body: {
        action: 'approve',
        lease_token: humanToken,
        reason: 'human session approved',
        confidence: 0.65,
      },
    });
    expect(humanResolve.status).toBe(200);

    // Disabled automation blocks claims and run; deterministic endpoint resolves clean drafts when enabled.
    await h.inject('PATCH', '/api/v1/workspaces/settings', {
      token: tokens.owner,
      body: { overrides: { automation: { enabled: false } } },
    });
    const disabledDraft = await createDraft(h, { title: 'Disabled automation draft' });
    const disabledClaim = await h.inject('POST', `/api/v1/work/items/approvals/${disabledDraft.approvalId}/claim`, {
      token: tokens.approver,
      body: {},
    });
    expect(disabledClaim.status).toBe(403);
    const disabledRun = await h.inject('POST', '/api/v1/automation/run', {
      token: tokens.owner,
      body: {},
    });
    expect(disabledRun.status).toBe(200);
    expect(dataOf(disabledRun).enabled).toBe(false);
    expect(dataOf(disabledRun).counts && (dataOf(disabledRun).counts as { resolved: number }).resolved).toBe(0);

    await h.inject('PATCH', '/api/v1/workspaces/settings', {
      token: tokens.owner,
      body: {
        overrides: {
          automation: {
            enabled: true,
            preset: 'personal',
            categories: { approvals: { mode: 'auto' } },
          },
        },
      },
    });
    // Approve pending leftovers cleanly so we can assert on the new deterministic target.
    await h.inject('PATCH', '/api/v1/workspaces/settings', {
      token: tokens.owner,
      body: { overrides: { automation: { categories: { approvals: { mode: 'human' } } } } },
    });
    for (const pending of [second, beta, disabledDraft]) {
      const leaseRes = await h.inject('POST', `/api/v1/work/items/approvals/${pending.approvalId}/claim`, {
        session,
        body: {},
      });
      if (leaseRes.status === 200) {
        await h.inject('POST', `/api/v1/work/items/approvals/${pending.approvalId}/resolve`, {
          session,
          body: {
            action: 'approve',
            lease_token: (dataOf(leaseRes).lease as { token: string }).token,
            reason: 'cleanup approve for deterministic run test',
            confidence: 0.8,
          },
        });
      }
    }
    await h.inject('PATCH', '/api/v1/workspaces/settings', {
      token: tokens.owner,
      body: {
        overrides: {
          automation: {
            preset: 'personal',
            categories: { approvals: { mode: 'auto', min_confidence: 0.8 } },
          },
        },
      },
    });
    const deterministicDraft = await createDraft(h, { title: 'Deterministic run draft' });
    const dryRun = await h.inject('POST', '/api/v1/automation/run', {
      token: tokens.owner,
      body: { dry_run: true, queues: ['approvals'] },
    });
    expect(dryRun.status).toBe(200);
    expect((dataOf(dryRun).counts as { planned: number; resolved: number }).planned).toBe(1);
    expect((dataOf(dryRun).counts as { planned: number; resolved: number }).resolved).toBe(0);
    const stillPending = await h.inject(
      'GET',
      `/api/v1/approvals?status=pending&entity_id=${deterministicDraft.observationId}`,
      { token: tokens.owner },
    );
    expect((dataOf(stillPending).approvals as unknown[]).length).toBe(1);
    const realRun = await h.inject('POST', '/api/v1/automation/run', {
      token: tokens.owner,
      body: { queues: ['approvals'] },
    });
    expect(realRun.status).toBe(200);
    expect((dataOf(realRun).counts as { resolved: number }).resolved).toBe(1);
    const approvedObs = await h.inject('GET', `/api/v1/observations/${deterministicDraft.observationId}`, {
      token: tokens.owner,
    });
    expect((dataOf(approvedObs).observation as { status: string }).status).toBe('approved');
    const statusAfter = await h.inject('GET', '/api/v1/automation/status', { token: tokens.owner });
    expect((dataOf(statusAfter).last_runs as unknown[]).length).toBeGreaterThanOrEqual(1);
    expect((dataOf(statusAfter).recent_decisions as unknown[]).length).toBeGreaterThanOrEqual(1);
    const auditFinal = await h.inject('GET', '/api/v1/audit?verify=true&limit=300', { token: tokens.owner });
    expect((dataOf(auditFinal).verification as { ok: boolean }).ok).toBe(true);
    const entries = dataOf(auditFinal).entries as Array<{ action: string; payload: Record<string, unknown> }>;
    expect(
      entries.some(
        (entry) =>
          entry.action === 'automation.decision' &&
          entry.payload.mode === 'deterministic' &&
          (entry.payload.policy as { rule_id?: string } | undefined)?.rule_id === 'approvals.observation_clean_draft',
      ),
    ).toBe(true);
  });
});

describe('API MCP HTTP y timer — work tools con RBAC/scopes y mantenimiento periódico', () => {
  it('sirve work tools, resources y RBAC en /mcp; member no escala y reader no muta', async () => {
    const h = await setupApi();
    await h.built.app.ready();
    await h.built.app.listen({ host: '127.0.0.1', port: 0 });
    const address = h.built.app.server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    const mcpUrl = new URL(`http://127.0.0.1:${port}/mcp`);
    const open = async (token: string): Promise<{ client: Client; close: () => Promise<void> }> => {
      const transport = new StreamableHTTPClientTransport(mcpUrl, {
        requestInit: { headers: { Authorization: `Bearer ${token}` } },
      });
      const client = new Client({ name: 'memorium-automation-test', version: '0.0.1' });
      await client.connect(transport);
      const close = async () => {
        try {
          await client.close();
        } finally {
          await transport.close();
        }
      };
      cleanups.push(close);
      return { client, close };
    };
    const draft = await createDraft(h, { title: 'MCP HTTP draft' });

    const approver = await open(h.tokens.approver);
    try {
      const list = await approver.client.listTools();
      expect(list.tools.some((tool) => tool.name === 'work_inbox')).toBe(true);
      const resources = await approver.client.listResources();
      expect(resources.resources.map((entry) => entry.uri)).toEqual(
        expect.arrayContaining(['memorium://protocol/agent', 'memorium://automation/policy', 'memorium://automation/inbox']),
      );
      const prompt = await approver.client.getPrompt({ name: 'memorium_work_triage', arguments: { queue: 'approvals' } });
      const promptText = prompt.messages.map((message) => ('text' in message.content ? message.content.text : '')).join('\n');
      expect(promptText).toContain('approvals');
      expect(promptText).toContain('work_inbox');

      const inbox = await approver.client.callTool({ name: 'work_inbox', arguments: { queues: ['approvals'] } });
      const inboxEnvelope = inbox.structuredContent as { ok: boolean; data: { items: Array<{ id: string; actions: string[] }> } };
      expect(inboxEnvelope.ok).toBe(true);
      const item = inboxEnvelope.data.items.find((entry) => entry.id === draft.approvalId);
      expect(item).toBeDefined();
      const claim = await approver.client.callTool({
        name: 'work_claim',
        arguments: { queue: 'approvals', id: draft.approvalId },
      });
      const claimEnvelope = claim.structuredContent as { ok: boolean; data: { lease: { token: string } } };
      expect(claimEnvelope.ok).toBe(true);
      const claimText = JSON.stringify(claimEnvelope.data);
      expect(claimText).toContain('untrusted_data');
      const resolve = await approver.client.callTool({
        name: 'work_resolve',
        arguments: {
          queue: 'approvals',
          id: draft.approvalId,
          action: 'approve',
          lease_token: claimEnvelope.data.lease.token,
          reason: 'MCP HTTP approver verified',
          confidence: 0.9,
        },
      });
      expect((resolve.structuredContent as { ok: boolean }).ok).toBe(true);
      const status = await approver.client.callTool({
        name: 'work_status',
        arguments: { queue: 'approvals', id: draft.approvalId },
      });
      const statusEnvelope = status.structuredContent as { ok: boolean; data: { open: boolean; decisions: unknown[] } };
      expect(statusEnvelope.ok).toBe(true);
      expect(statusEnvelope.data.open).toBe(false);
      expect(statusEnvelope.data.decisions.length).toBe(1);
    } finally {
      await approver.close();
    }

    const secondDraft = await createDraft(h, { title: 'MCP RBAC draft' });
    const member = await open(h.tokens.member);
    try {
      const claim = await member.client.callTool({
        name: 'work_claim',
        arguments: { queue: 'approvals', id: secondDraft.approvalId },
      });
      expect(claim.isError).toBe(true);
      const run = await member.client.callTool({ name: 'work_automation_run', arguments: { dry_run: true } });
      expect(run.isError).toBe(true);
      expect((run.structuredContent as { error: { code: string } }).error.code).toBe('forbidden');
    } finally {
      await member.close();
    }
    const reader = await open(h.tokens.reader);
    try {
      const inbox = await reader.client.callTool({ name: 'work_inbox', arguments: {} });
      expect((inbox.structuredContent as { ok: boolean }).ok).toBe(true);
      const claim = await reader.client.callTool({
        name: 'work_claim',
        arguments: { queue: 'approvals', id: secondDraft.approvalId },
      });
      expect(claim.isError).toBe(true);
      expect((claim.structuredContent as { error: { code: string } }).error.code).toBe('forbidden');
    } finally {
      await reader.close();
    }
  });

  it('el mantenimiento periódico del servidor resuelve trabajo una sola vez y usa actor de automatización', async () => {
    const dataDir = tempDir('memorium-timer-');
    const server = await startMemoriumServer({
      dataDir,
      host: '127.0.0.1',
      port: 0,
      logRequests: false,
      autoBootstrap: true,
      rateLimitPerMinute: 100_000,
      automationIntervalSeconds: 0.15,
      env: {},
    });
    cleanups.push(() => server.close());
    expect(server.bootstrapTokenFile).toBeTruthy();
    const bootstrapToken = fs.readFileSync(server.bootstrapTokenFile!, 'utf8').trim();
    const boot = await fetch(`${server.url}/api/v1/auth/bootstrap`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: bootstrapToken }),
    });
    expect(boot.status).toBe(200);
    const bootJson = (await boot.json()) as { data?: { csrf_token?: string } };
    const getSetCookie = (headers: Headers): string[] => {
      const extended = headers as Headers & { getSetCookie?: () => string[] };
      if (typeof extended.getSetCookie === 'function') return extended.getSetCookie();
      const single = headers.get('set-cookie');
      return single ? [single] : [];
    };
    const cookies = getSetCookie(boot.headers)
      .map((value) => value.split(';')[0] ?? '')
      .filter(Boolean);
    const cookie = cookies.join('; ');
    const csrf = bootJson.data?.csrf_token ?? '';
    const headers = {
      cookie,
      'x-memorium-csrf': csrf,
      'content-type': 'application/json',
    };
    const patch = await fetch(`${server.url}/api/v1/workspaces/settings`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({
        overrides: {
          automation: {
            preset: 'personal',
            categories: { approvals: { mode: 'auto', min_confidence: 0.8 } },
          },
        },
      }),
    });
    expect(patch.status).toBe(200);
    const save = await fetch(`${server.url}/api/v1/observations`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        title: 'Timer draft',
        content: 'Scheduled automation should approve this clean draft',
        type: 'decision',
        project: 'alpha',
        scope: 'project',
      }),
    });
    expect(save.status).toBe(200);
    const savedJson = (await save.json()) as { data: { observation: { id: string; status: string } } };
    expect(savedJson.data.observation.status).toBe('draft');
    const obsId = savedJson.data.observation.id;
    let finalStatus = 'draft';
    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline) {
      const res = await fetch(`${server.url}/api/v1/observations/${obsId}`, { headers });
      if (res.status === 200) {
        const json = (await res.json()) as { data: { observation: { status: string } } };
        finalStatus = json.data.observation.status;
        if (finalStatus === 'approved') break;
      }
      await new Promise((resolve) => setTimeout(resolve, 60));
    }
    expect(finalStatus).toBe('approved');
    const statusRes = await fetch(`${server.url}/api/v1/automation/status`, { headers });
    expect(statusRes.status).toBe(200);
    const statusJson = (await statusRes.json()) as {
      data: {
        last_runs: Array<{ trigger: string; status: string; summary?: { counts?: { resolved?: number } } }>;
        recent_decisions: Array<{ queue: string; rule_id: string; actor_id: string | null }>;
      };
    };
    const timerRun = statusJson.data.last_runs.find((run) => run.trigger === 'server_timer');
    expect(timerRun).toBeDefined();
    expect(timerRun?.status).toBe('completed');
    expect((timerRun?.summary?.counts?.resolved ?? 0)).toBeGreaterThanOrEqual(1);
    const decision = statusJson.data.recent_decisions.find(
      (entry) => entry.queue === 'approvals' && entry.rule_id === 'approvals.observation_clean_draft',
    );
    expect(decision).toBeDefined();
    expect(decision?.actor_id).toBeTruthy();
    const closeDb = new SqliteDatabase(path.join(dataDir, 'memorium.db'));
    try {
      const actor = closeDb.get('SELECT actor_key, kind FROM actors WHERE id = ?', decision!.actor_id);
      expect(actor?.actor_key).toBe('memorium-automation');
      expect(actor?.kind).toBe('service');
      const decisionCount = Number(
        closeDb.get(
          'SELECT COUNT(*) AS count FROM automation_decisions WHERE workspace_id = ? AND queue = ? AND action = ?',
          (await (await fetch(`${server.url}/api/v1/me`, { headers })).json() as { data: { workspace: { id: string } } }).data.workspace.id,
          'approvals',
          'approve',
        )?.count,
      );
      expect(decisionCount).toBe(1);
    } finally {
      closeDb.close();
    }
  });
});

describe('API — regresiones de revisión de automatización', () => {
  it('restringe recursos y prompts MCP por perfil, rol y scopes.tools', async () => {
    const h = await setupApi();
    await h.built.app.ready();
    await h.built.app.listen({ host: '127.0.0.1', port: 0 });
    const address = h.built.app.server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    const mcpUrl = new URL(`http://127.0.0.1:${port}/mcp`);
    const local = new GovernanceService({
      repository: h.built.repo,
      localAdmin: true,
      dataDir: h.dataDir,
      env: {},
    });
    const coreToken = local.createToken({
      actorKey: 'approver',
      role: 'approver',
      workspaceRef: 'auto-team',
      label: 'core-profile',
      scopes: { profile: 'core' },
    }).token;
    const limitedToken = local.createToken({
      actorKey: 'approver',
      role: 'approver',
      workspaceRef: 'auto-team',
      label: 'tool-limited',
      scopes: { profile: 'agent', tools: ['memory_search'] },
    }).token;

    const open = async (token: string): Promise<{ client: Client; close: () => Promise<void> }> => {
      const transport = new StreamableHTTPClientTransport(mcpUrl, {
        requestInit: { headers: { Authorization: `Bearer ${token}` } },
      });
      const client = new Client({ name: 'memorium-review-gating', version: '0.0.1' });
      await client.connect(transport);
      const close = async () => {
        try {
          await client.close();
        } finally {
          await transport.close();
        }
      };
      cleanups.push(close);
      return { client, close };
    };
    const assertOpaque = async (token: string): Promise<void> => {
      const opened = await open(token);
      try {
        const resources = await opened.client.listResources();
        expect(resources.resources.map((entry) => entry.uri)).toEqual(['memorium://protocol/agent']);
        const prompts = await opened.client.listPrompts();
        expect(prompts.prompts).toEqual([]);
        await expect(
          opened.client.readResource({ uri: 'memorium://automation/inbox' }),
        ).rejects.toThrow();
        await expect(
          opened.client.getPrompt({ name: 'memorium_work_triage', arguments: {} }),
        ).rejects.toThrow();
      } finally {
        await opened.close();
      }
    };
    await assertOpaque(h.tokens.metrics);
    await assertOpaque(coreToken);
    await assertOpaque(limitedToken);
  });

  it('filtra automation run por proyectos/scopes del token y oculta ítems cerrados en colas human', async () => {
    const h = await setupApi();
    const configure = await h.inject('PATCH', '/api/v1/workspaces/settings', {
      token: h.tokens.owner,
      body: { overrides: { automation: { preset: 'personal' } } },
    });
    expect(configure.status).toBe(200);
    const alpha = await createDraft(h, { title: 'Alpha scoped draft' });
    const beta = await createDraft(h, { title: 'Beta out of scope draft', project: 'beta' });

    const run = await h.inject('POST', '/api/v1/automation/run', {
      token: h.tokens.scoped,
      body: { queues: ['approvals'] },
    });
    expect(run.status).toBe(200);
    const decisions = dataOf(run).decisions as Array<{ item_id: string }>;
    expect(decisions.some((decision) => decision.item_id === alpha.approvalId)).toBe(true);
    expect(decisions.some((decision) => decision.item_id === beta.approvalId)).toBe(false);
    expect(h.built.repo.getObservation(h.workspaceId, alpha.observationId)?.status).toBe('approved');
    expect(h.built.repo.getObservation(h.workspaceId, beta.observationId)?.status).toBe('draft');

    const gamma = await createDraft(h, { title: 'Closed human mode draft' });
    const claim = await h.inject('POST', `/api/v1/work/items/approvals/${gamma.approvalId}/claim`, {
      token: h.tokens.approver,
      body: {},
    });
    expect(claim.status).toBe(200);
    const lease = dataOf(claim).lease as { token: string };
    const resolved = await h.inject('POST', `/api/v1/work/items/approvals/${gamma.approvalId}/resolve`, {
      token: h.tokens.approver,
      body: {
        action: 'approve',
        lease_token: lease.token,
        reason: 'approver validated closed human-mode fixture',
        confidence: 0.9,
      },
    });
    expect(resolved.status).toBe(200);
    const modeChange = await h.inject('PATCH', '/api/v1/workspaces/settings', {
      token: h.tokens.owner,
      body: { overrides: { automation: { categories: { approvals: { mode: 'human' } } } } },
    });
    expect(modeChange.status).toBe(200);
    const hidden = await h.inject('GET', `/api/v1/work/items/approvals/${gamma.approvalId}`, {
      token: h.tokens.approver,
    });
    expect(hidden.status).toBe(404);
    expect((hidden.json.error as { code: string }).code).toBe('not_found');
  });
});
