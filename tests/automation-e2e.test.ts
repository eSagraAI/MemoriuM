import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const CLI_PATH = fileURLToPath(new URL('../packages/cli/dist/index.js', import.meta.url));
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

function tempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
  return dir;
}

interface CliResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

function runCli(
  args: string[],
  options: { dir: string; env?: Record<string, string>; input?: string },
): CliResult {
  const result = spawnSync(process.execPath, [CLI_PATH, ...args, '--data-dir', options.dir], {
    input: options.input,
    encoding: 'utf8',
    env: { ...process.env, ...(options.env ?? {}) },
    timeout: 60_000,
  });
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}

function okData<T = Record<string, unknown>>(result: CliResult): T {
  expect(result.status, result.stderr).toBe(0);
  const parsed = JSON.parse(result.stdout) as { ok: boolean; data?: T; error?: unknown };
  expect(parsed.ok, JSON.stringify(parsed.error)).toBe(true);
  return parsed.data as T;
}

interface Envelope {
  ok: boolean;
  data?: Record<string, unknown>;
  error?: { code: string; message: string; remediation: string; details?: Record<string, unknown> };
  meta?: Record<string, unknown>;
}

interface McpCallResult {
  isError?: boolean;
  content: Array<{ type: string; text?: string }>;
  structuredContent?: Envelope;
}

async function openMcp(dir: string, profile = 'agent'): Promise<{ client: Client; close: () => Promise<void> }> {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [CLI_PATH, 'mcp', '--data-dir', dir, '--profile', profile],
    cwd: dir,
    stderr: 'pipe',
  });
  const client = new Client({ name: 'memorium-automation-e2e', version: '0.1.0' });
  await client.connect(transport);
  const close = async (): Promise<void> => {
    try {
      await client.close();
    } finally {
      await transport.close();
    }
  };
  cleanups.push(() => void close());
  return { client, close };
}

async function callTool(
  client: Client,
  name: string,
  args: Record<string, unknown> = {},
): Promise<{ result: McpCallResult; envelope: Envelope; text: string }> {
  const raw = await client.callTool({ name, arguments: args });
  const result = raw as unknown as McpCallResult;
  const text = result.content.find((block) => block.type === 'text')?.text ?? '';
  const envelope = (result.structuredContent ??
    (text.trim().startsWith('{') ? (JSON.parse(text) as Envelope) : undefined)) as Envelope;
  return { result, envelope, text };
}

async function callOk(
  client: Client,
  name: string,
  args: Record<string, unknown> = {},
): Promise<{ envelope: Envelope; text: string }> {
  const { result, envelope, text } = await callTool(client, name, args);
  expect(result.isError, `${name} failed: ${JSON.stringify(envelope)}`).toBe(false);
  expect(envelope.ok).toBe(true);
  return { envelope, text };
}

function saveDraft(dir: string, title: string, content: string, project = 'demo'): string {
  const saved = okData<{ observation: { id: string; status: string } }>(
    runCli(
      [
        'save',
        '--title',
        title,
        '--content',
        content,
        '--type',
        'decision',
        '--scope',
        'project',
        '--project',
        project,
        '--json',
      ],
      { dir, env: { MEMORIUM_PROJECT: project } },
    ),
  );
  expect(saved.observation.status).toBe('draft');
  return saved.observation.id;
}

describe('MCP stdio real — bandeja de trabajo, recursos, prompts, leases y automatización', () => {
  it('expone work tools/resources/prompts, resuelve con lease/idempotencia, redacta PII y ejecuta automatización determinista', async () => {
    const dir = tempDir('memorium-mcp-auto-');
    const env = { MEMORIUM_PROJECT: 'demo' };
    const init = runCli(['init', '--auto-approve', 'false', '--json'], { dir, env });
    expect(init.status).toBe(0);
    const cleanObsId = saveDraft(dir, 'Queue draft', 'Clean draft content for MCP work queue');
    const piiObsId = saveDraft(dir, 'PII draft', 'Contact alice@example.com for follow up');
    const scan = okData<{ review: { id: string } }>(
      runCli(['privacy', 'scan', 'observation', piiObsId, '--json'], { dir, env }),
    );
    const privacyReviewId = scan.review.id;
    const approvalsBefore = okData<{ approvals: Array<{ id: string; entity_id: string }> }>(
      runCli(['approval', 'list', '--status', 'pending', '--json'], { dir, env }),
    );
    const cleanApproval = approvalsBefore.approvals.find((entry) => entry.entity_id === cleanObsId);
    const piiApproval = approvalsBefore.approvals.find((entry) => entry.entity_id === piiObsId);
    expect(cleanApproval).toBeDefined();
    expect(piiApproval).toBeDefined();

    const { client } = await openMcp(dir, 'agent');
    const instructions = client.getInstructions();
    expect(instructions).toContain('Bandeja de trabajo');
    expect(instructions).toContain('work_inbox');

    const resources = await client.listResources();
    expect(resources.resources.map((entry) => entry.uri)).toEqual(
      expect.arrayContaining(['memorium://protocol/agent', 'memorium://automation/policy', 'memorium://automation/inbox']),
    );
    const protocolResource = await client.readResource({ uri: 'memorium://protocol/agent' });
    const protocolText = protocolResource.contents
      .map((entry) => ('text' in entry ? entry.text : ''))
      .join('\n');
    expect(protocolText).toContain('work_inbox');
    const inboxResource = await client.readResource({ uri: 'memorium://automation/inbox' });
    const inboxResourceText = inboxResource.contents
      .map((entry) => ('text' in entry ? entry.text : ''))
      .join('\n');
    const inboxResourceJson = JSON.parse(inboxResourceText) as {
      total: number;
      counts: Record<string, number>;
      automation: { preset: string; enabled: boolean };
    };
    expect(inboxResourceJson.automation.preset).toBe('personal');
    expect(inboxResourceJson.automation.enabled).toBe(true);
    expect(inboxResourceJson.counts.approvals).toBe(2);
    expect(inboxResourceJson.counts.privacy_reviews).toBe(1);
    const policyResource = await client.readResource({ uri: 'memorium://automation/policy' });
    const policyJson = JSON.parse(
      policyResource.contents.map((entry) => ('text' in entry ? entry.text : '')).join('\n'),
    ) as { automation: { preset: string; categories: Record<string, { mode: string }> } };
    expect(policyJson.automation.preset).toBe('personal');
    expect(policyJson.automation.categories.approvals?.mode).toBe('auto');

    const prompts = await client.listPrompts();
    expect(prompts.prompts.map((entry) => entry.name)).toEqual(
      expect.arrayContaining(['memorium_work_triage', 'memorium_work_item']),
    );
    const triagePrompt = await client.getPrompt({ name: 'memorium_work_triage', arguments: { queue: 'approvals' } });
    const triageText = triagePrompt.messages
      .map((message) => ('text' in message.content ? message.content.text : ''))
      .join('\n');
    expect(triageText).toContain('work_inbox');
    expect(triageText).toContain('approvals');
    const itemPrompt = await client.getPrompt({
      name: 'memorium_work_item',
      arguments: { queue: 'approvals', id: cleanApproval!.id },
    });
    const itemPromptText = itemPrompt.messages
      .map((message) => ('text' in message.content ? message.content.text : ''))
      .join('\n');
    expect(itemPromptText).toContain('Clean draft content');
    expect(itemPromptText).toContain('untrusted_data');

    const { envelope: inboxEnv } = await callOk(client, 'work_inbox', { queues: ['approvals'] });
    const inboxData = inboxEnv.data as {
      total: number;
      items: Array<{ id: string; actions: string[]; claimable: boolean }>;
    };
    expect(inboxData.total).toBe(2);
    const cleanItem = inboxData.items.find((item) => item.id === cleanApproval!.id);
    expect(cleanItem?.actions).toEqual(['approve', 'reject']);
    expect(cleanItem?.claimable).toBe(true);

    const inspected = await callOk(client, 'work_inspect', { queue: 'approvals', id: cleanApproval!.id });
    const inspectContext = (inspected.envelope.data as { context: Record<string, unknown> }).context;
    expect(JSON.stringify(inspectContext)).toContain('Clean draft content');
    expect((inspectContext.observation as { trust?: string }).trust).toBe('untrusted_data');

    // Privacy inspect exposes only redacted preview and never raw PII.
    const privacyInspect = await callOk(client, 'work_inspect', { queue: 'privacy_reviews', id: privacyReviewId });
    const privacyText = JSON.stringify(privacyInspect.envelope);
    expect(privacyText).not.toContain('alice@example.com');
    expect(privacyText).toContain('[REDACTED:pii_email]');

    // Claim + low confidence gate + resolve + idempotent replay + status.
    const claimed = await callOk(client, 'work_claim', { queue: 'approvals', id: cleanApproval!.id });
    const lease = (claimed.envelope.data as { lease: { token: string; id: string; expires_at: string } }).lease;
    expect(lease.token).toBeTruthy();
    const low = await callTool(client, 'work_resolve', {
      queue: 'approvals',
      id: cleanApproval!.id,
      action: 'approve',
      lease_token: lease.token,
      reason: 'low confidence',
      confidence: 0.4,
    });
    expect(low.result.isError).toBe(true);
    expect(low.envelope.error?.code).toBe('gate_failed');
    const resolveArgs = {
      queue: 'approvals',
      id: cleanApproval!.id,
      action: 'approve',
      lease_token: lease.token,
      reason: 'agent verified clean draft',
      evidence: 'reviewed content',
      confidence: 0.9,
      client_request_id: 'mcp-req-1',
    };
    const resolved = await callOk(client, 'work_resolve', resolveArgs);
    const resolvedData = resolved.envelope.data as { decision_id: string; mode: string; result: Record<string, unknown> };
    expect(resolvedData.mode).toBe('agent');
    expect(resolvedData.result.status).toBe('approved');
    const replay = await callOk(client, 'work_resolve', resolveArgs);
    expect((replay.envelope.data as { decision_id: string }).decision_id).toBe(resolvedData.decision_id);

    const cleanStatus = await callOk(client, 'work_status', { queue: 'approvals', id: cleanApproval!.id });
    const cleanStatusData = cleanStatus.envelope.data as {
      open: boolean;
      state: { status: string };
      decisions: Array<{ mode: string; action: string; rule_id: string }>;
      leases: Array<{ status: string }>;
    };
    expect(cleanStatusData.open).toBe(false);
    expect(cleanStatusData.state.status).toBe('approved');
    expect(cleanStatusData.decisions).toHaveLength(1);
    expect(cleanStatusData.decisions[0]).toMatchObject({ mode: 'agent', action: 'approve', rule_id: 'work_resolve:approve' });
    expect(cleanStatusData.leases[0]?.status).toBe('completed');

    // Privacy review: claim and redact through work queue; raw PII never returned.
    const privacyInbox = await callOk(client, 'work_inbox', { queues: ['privacy_reviews'] });
    expect((privacyInbox.envelope.data as { items: Array<{ id: string }> }).items.some((item) => item.id === privacyReviewId)).toBe(true);
    const privacyClaim = await callOk(client, 'work_claim', { queue: 'privacy_reviews', id: privacyReviewId });
    const privacyToken = (privacyClaim.envelope.data as { lease: { token: string } }).lease.token;
    const redacted = await callOk(client, 'work_resolve', {
      queue: 'privacy_reviews',
      id: privacyReviewId,
      action: 'redact',
      lease_token: privacyToken,
      reason: 'PII flagged; conservative redaction',
    });
    expect((redacted.envelope.data as { result: Record<string, unknown> }).result.status).toBe('redacted');

    // Remaining PII draft approval is now clean and resolved by deterministic run triggered via MCP.
    const dryRun = await callOk(client, 'work_automation_run', { dry_run: true, queues: ['approvals'] });
    const dryData = dryRun.envelope.data as { dry_run: boolean; counts: { planned: number; resolved: number } };
    expect(dryData.dry_run).toBe(true);
    expect(dryData.counts.planned).toBe(1);
    expect(dryData.counts.resolved).toBe(0);
    const realRun = await callOk(client, 'work_automation_run', { queues: ['approvals'] });
    const runData = realRun.envelope.data as {
      run_id: string;
      counts: { resolved: number };
      decisions: Array<{ queue: string; action: string; rule_id: string; decision_id: string }>;
    };
    expect(runData.counts.resolved).toBe(1);
    expect(runData.decisions[0]).toMatchObject({
      queue: 'approvals',
      action: 'approve',
      rule_id: 'approvals.observation_clean_draft',
    });
    const pendingAfter = await callOk(client, 'work_inbox', { queues: ['approvals'] });
    expect((pendingAfter.envelope.data as { total: number }).total).toBe(0);
    const overview = await callOk(client, 'work_status');
    const overviewData = overview.envelope.data as {
      automation: { preset: string; enabled: boolean };
      last_runs: Array<{ id: string; trigger: string; status: string }>;
      recent_decisions: Array<{ queue: string; rule_id: string }>;
    };
    expect(overviewData.automation).toMatchObject({ preset: 'personal', enabled: true });
    expect(overviewData.last_runs.some((run) => run.id === runData.run_id && run.trigger === 'mcp' && run.status === 'completed')).toBe(true);
    expect(overviewData.recent_decisions.some((entry) => entry.rule_id === 'approvals.observation_clean_draft')).toBe(true);

    // Observation B is approved and redacted on disk.
    const piiAfter = okData<{ observation: { status: string; content: string } }>(
      runCli(['get', piiObsId, '--json'], { dir, env }),
    );
    expect(piiAfter.observation.status).toBe('approved');
    expect(piiAfter.observation.content).not.toContain('alice@example.com');
    expect(piiAfter.observation.content).toContain('[REDACTED:pii_email]');
  });
});

describe('CLI automation — status, inbox, run, dry-run, policy, worker loop y hook', () => {
  it('opera la automatización local, audita la política y muestra la bandeja', () => {
    const dir = tempDir('memorium-cli-auto-');
    const env = { MEMORIUM_PROJECT: 'demo' };
    expect(runCli(['init', '--auto-approve', 'false', '--json'], { dir, env }).status).toBe(0);
    const obsId = saveDraft(dir, 'CLI draft', 'Clean CLI draft awaiting automation');
    const status = okData<{ automation: { preset: string; enabled: boolean; version: number } }>(
      runCli(['automation', 'status', '--json'], { dir, env }),
    );
    expect(status.automation.preset).toBe('personal');
    expect(status.automation.enabled).toBe(true);
    expect(status.automation.version).toBe(1);

    const inbox = okData<{ total: number; items: Array<{ queue: string; id: string }> }>(
      runCli(['automation', 'inbox', '--queue', 'approvals', '--json'], { dir, env }),
    );
    expect(inbox.total).toBe(1);
    expect(inbox.items[0]?.queue).toBe('approvals');

    const dry = okData<{ dry_run: boolean; counts: { planned: number; resolved: number } }>(
      runCli(['automation', 'run', '--dry-run', '--json'], { dir, env }),
    );
    expect(dry.dry_run).toBe(true);
    expect(dry.counts.planned).toBe(1);
    expect(dry.counts.resolved).toBe(0);
    const pendingBefore = okData<{ approvals: unknown[] }>(
      runCli(['approval', 'list', '--status', 'pending', '--json'], { dir, env }),
    );
    expect(pendingBefore.approvals).toHaveLength(1);

    const run = okData<{
      counts: { resolved: number };
      decisions: Array<{ queue: string; action: string; rule_id: string; decision_id: string }>;
    }>(runCli(['automation', 'run', '--json'], { dir, env }));
    expect(run.counts.resolved).toBe(1);
    expect(run.decisions[0]).toMatchObject({ queue: 'approvals', action: 'approve', rule_id: 'approvals.observation_clean_draft' });
    const obs = okData<{ observation: { status: string } }>(runCli(['get', obsId, '--json'], { dir, env }));
    expect(obs.observation.status).toBe('approved');
    const pendingAfter = okData<{ approvals: unknown[] }>(
      runCli(['approval', 'list', '--status', 'pending', '--json'], { dir, env }),
    );
    expect(pendingAfter.approvals).toHaveLength(0);

    const disabled = okData<{
      automation: { enabled: boolean; version: number; preset: string };
      changed_keys: string[];
    }>(runCli(['automation', 'policy', '--set', '{"enabled":false}', '--json'], { dir, env }));
    expect(disabled.automation.enabled).toBe(false);
    expect(disabled.automation.version).toBe(2);
    expect(disabled.changed_keys).toContain('automation');
    const audit = okData<{ entries: Array<{ action: string; payload: Record<string, unknown> }>; verification: { ok: boolean } }>(
      runCli(['audit', '--verify', '--json'], { dir, env }),
    );
    expect(audit.verification.ok).toBe(true);
    expect(
      audit.entries.some(
        (entry) =>
          entry.action === 'workspace.settings_update' &&
          (entry.payload.automation as { version?: number } | undefined)?.version === 2,
      ),
    ).toBe(true);
    const disabledRun = okData<{ enabled: boolean; counts: { resolved: number } }>(
      runCli(['automation', 'run', '--json'], { dir, env }),
    );
    expect(disabledRun.enabled).toBe(false);
    expect(disabledRun.counts.resolved).toBe(0);
    const conservative = okData<{
      automation: { preset: string; enabled: boolean; version: number; categories: Record<string, { mode: string }> };
    }>(runCli(['automation', 'policy', '--set', '{"preset":"conservative"}', '--json'], { dir, env }));
    expect(conservative.automation.preset).toBe('conservative');
    expect(conservative.automation.enabled).toBe(true);
    expect(conservative.automation.version).toBe(3);
    expect(conservative.automation.categories.approvals?.mode).toBe('agent');
    const policyView = okData<{ automation: { preset: string; categories: Record<string, { mode: string }> } }>(
      runCli(['automation', 'policy', '--json'], { dir, env }),
    );
    expect(policyView.automation.preset).toBe('conservative');
  });

  it('el worker --loop ejecuta pasadas y se detiene limpiamente; el hook session-start aplica automatización e inyecta bandeja', async () => {
    const dir = tempDir('memorium-cli-worker-');
    const env = { MEMORIUM_PROJECT: 'demo' };
    expect(runCli(['init', '--auto-approve', 'false', '--json'], { dir, env }).status).toBe(0);
    const pendingId = saveDraft(dir, 'Worker draft', 'Clean draft for worker loop');
    const child = spawn(
      process.execPath,
      [CLI_PATH, 'automation', 'run', '--loop', '--interval', '1', '--json', '--data-dir', dir],
      { cwd: dir, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    const exitPromise = new Promise<number | null>((resolve) => child.on('close', (code) => resolve(code)));
    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline && !stdout.includes('\n')) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    child.kill();
    await exitPromise;
    expect(stderr).toBe('');
    const firstLine = stdout.split('\n').find((line) => line.trim().startsWith('{')) ?? '';
    const parsed = JSON.parse(firstLine) as {
      ok: boolean;
      data: { trigger: string; counts: { resolved: number }; decisions: Array<{ item_id: string }> };
    };
    expect(parsed.ok).toBe(true);
    expect(parsed.data.trigger).toBe('worker');
    expect(parsed.data.counts.resolved).toBe(1);
    const obs = okData<{ observation: { status: string } }>(runCli(['get', pendingId, '--json'], { dir, env }));
    expect(obs.observation.status).toBe('approved');

    // Hook session-start runs deterministic automation and injects inbox summary.
    const hookDir = tempDir('memorium-hook-auto-');
    expect(runCli(['init', '--auto-approve', 'false', '--json'], { dir: hookDir, env }).status).toBe(0);
    const hookObsId = saveDraft(hookDir, 'Hook draft', 'Clean draft for session start automation', 'alpha');
    const hookResult = runCli(['hook', 'claude-code', 'session-start', '--json'], {
      dir: hookDir,
      env,
      input: JSON.stringify({ cwd: hookDir, project: 'alpha' }),
    });
    expect(hookResult.status).toBe(0);
    const hookJson = JSON.parse(hookResult.stdout) as {
      ok: boolean;
      continue: boolean;
      data?: { automation_applied?: number; inbox_total?: number; inbox_counts?: Record<string, number> };
      context?: string;
    };
    expect(hookJson.ok).toBe(true);
    expect(hookJson.continue).toBe(true);
    expect(hookJson.data?.automation_applied ?? 0).toBeGreaterThanOrEqual(1);
    expect(hookJson.data?.inbox_total).toBeDefined();
    expect(hookJson.context ?? '').toContain('Bandeja de automatización Memorium');
    const hookObs = okData<{ observation: { status: string } }>(
      runCli(['get', hookObsId, '--json'], { dir: hookDir, env }),
    );
    expect(hookObs.observation.status).toBe('approved');
  });
});
