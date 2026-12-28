import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { utf8ByteLength } from '@memorium/core';

const CLI_PATH = fileURLToPath(new URL('../packages/cli/dist/index.js', import.meta.url));

interface Envelope {
  ok: boolean;
  data?: Record<string, unknown> & {
    text?: string;
    bytes?: number;
    budget_bytes?: number;
    truncated?: boolean;
    original_bytes?: number;
    limit_bytes?: number;
    meta?: Record<string, unknown>;
  };
  meta?: Record<string, unknown>;
  error?: {
    code: string;
    message: string;
    remediation: string;
    details?: Record<string, unknown>;
  };
}

interface McpCallResult {
  isError?: boolean;
  content: Array<{ type: string; text?: string }>;
  structuredContent?: Envelope;
}

interface OpenClient {
  client: Client;
  close: () => Promise<void>;
}

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    try {
      await cleanup();
    } catch {
      // best effort cleanup
    }
  }
});

function tempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
  return dir;
}

async function openClient(dataDir: string, profile: string, cwd?: string): Promise<OpenClient> {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [CLI_PATH, 'mcp', '--data-dir', dataDir, '--profile', profile],
    cwd: cwd ?? process.cwd(),
    stderr: 'pipe',
  });
  const client = new Client({ name: 'memorium-test', version: '0.1.0' });
  await client.connect(transport);
  const close = async (): Promise<void> => {
    try {
      await client.close();
    } finally {
      await transport.close();
    }
  };
  cleanups.push(close);
  return { client, close };
}

async function listToolNames(client: Client): Promise<string[]> {
  const result = await client.listTools();
  return result.tools.map((tool) => tool.name);
}

async function call(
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
): Promise<{ envelope: Envelope; text: string; result: McpCallResult }> {
  const { result, envelope, text } = await call(client, name, args);
  expect(result.isError, `${name} failed: ${JSON.stringify(envelope)}`).toBe(false);
  expect(envelope.ok).toBe(true);
  return { envelope, text, result };
}

function expectValidUtf8(text: string): void {
  expect(text).not.toContain('\uFFFD');
  expect(Buffer.from(text, 'utf8').toString('utf8')).toBe(text);
}

describe('MCP stdio real — perfiles, tools y contrato', () => {
  it('expone la lista exacta por perfil, core <= 8 y rechaza tools fuera de perfil', async () => {
    const dataDir = tempDir('memorium-mcp-profiles-');
    const core = await openClient(dataDir, 'core');
    const coreTools = await listToolNames(core.client);
    expect(coreTools).toEqual([
      'memory_assist',
      'memory_search',
      'memory_get',
      'memory_context',
      'memory_save',
      'memory_session_finalize',
      'skill_create',
      'skill_report_outcome',
    ]);
    expect(coreTools.length).toBeLessThanOrEqual(8);
    const coreDelete = await call(core.client, 'memory_delete', { id: 'obs_x' });
    expect(coreDelete.result.isError).toBe(true);
    expect(coreDelete.envelope.error?.code).toBe('forbidden');
    await core.close();

    const agent = await openClient(dataDir, 'agent');
    const agentTools = await listToolNames(agent.client);
    expect(agentTools).toHaveLength(44);
    expect(agentTools).toContain('memory_timeline');
    expect(agentTools).toContain('memory_update');
    expect(agentTools).toContain('memory_review');
    expect(agentTools).toContain('memory_session_start');
    expect(agentTools).toContain('memory_session_summary');
    expect(agentTools).toContain('memory_current_project');
    expect(agentTools).toContain('memory_list_projects');
    expect(agentTools).toContain('memory_stats');
    expect(agentTools).toContain('memory_doctor');
    expect(agentTools).toContain('memory_save_prompt');
    expect(agentTools).toContain('skill_create');
    expect(agentTools).toContain('skill_get');
    expect(agentTools).toContain('skill_search');
    expect(agentTools).toContain('skill_update');
    expect(agentTools).toContain('skill_test');
    expect(agentTools).toContain('skill_report_outcome');
    expect(agentTools).toContain('skill_candidates');
    expect(agentTools).toContain('skill_promote');
    expect(agentTools).toContain('skill_deprecate');
    expect(agentTools).toContain('skill_tree');
    expect(agentTools).toContain('skill_refresh');
    expect(agentTools).toContain('skill_export_md');
    expect(agentTools).toContain('skill_import_md');
    expect(agentTools).not.toContain('memory_delete');
    expect(agentTools).toContain('memory_ledger');
    expect(agentTools).toContain('memory_decision_for');
    expect(agentTools).not.toContain('memory_export');
    expect(agentTools).not.toContain('memory_import');
    const agentDelete = await call(agent.client, 'memory_delete', { id: 'obs_x' });
    expect(agentDelete.result.isError).toBe(true);
    expect(agentDelete.envelope.error?.code).toBe('forbidden');
    await agent.close();

    const admin = await openClient(dataDir, 'admin');
    const adminTools = await listToolNames(admin.client);
    expect(adminTools).toHaveLength(69);
    expect(adminTools).toContain('memory_decision_for');
    expect(adminTools).toEqual(expect.arrayContaining([
      'memory_delete',
      'memory_ledger',
      'memory_export',
      'memory_import',
    ]));
    const doctor = await callOk(admin.client, 'memory_doctor');
    expect(doctor.envelope.data?.healthy).toBe(true);
    expect(doctor.envelope.data?.profile).toBe('admin');
    expect(doctor.envelope.data?.schema_version).toBe(7);
    const stats = await callOk(admin.client, 'memory_stats');
    expect(stats.envelope.data?.workspace_slug).toBe('personal');
    await admin.close();
  });

  it('lista los JSON Schema por tools/list coherentes con additionalProperties=false', async () => {
    const dataDir = tempDir('memorium-mcp-schemas-');
    const agent = await openClient(dataDir, 'agent');
    const listed = await agent.client.listTools();
    for (const tool of listed.tools) {
      const schema = tool.inputSchema as unknown as Record<string, unknown>;
      expect(schema.type).toBe('object');
      expect(schema.additionalProperties).toBe(false);
      expect(tool.description && tool.description.length).toBeGreaterThan(10);
    }
    await agent.close();
  });
});

describe('MCP stdio real — handoff entre sesiones, finalize y ledger', () => {
  it('sesión A guarda/actualiza/finaliza y sesión B recupera con llamadas registradas; finalize reintentado no duplica', async () => {
    const dataDir = tempDir('memorium-mcp-handoff-');
    const projectDir = path.join(tempDir('memorium-mcp-proj-'), 'juniper-workspace');
    fs.mkdirSync(projectDir, { recursive: true });

    const a = await openClient(dataDir, 'agent', projectDir);
    const started = await callOk(a.client, 'memory_session_start', {
      project: 'juniper',
      host: 'claude-code',
      agent: 'claude',
      directory: projectDir,
      client_request_id: 'start-a',
    });
    const sessionA = started.envelope.data?.session as Record<string, unknown>;
    expect(String(sessionA.id)).toMatch(/^ses_/);
    expect(sessionA.status).toBe('active');
    const restarted = await callOk(a.client, 'memory_session_start', {
      project: 'juniper',
      host: 'claude-code',
      directory: projectDir,
      client_request_id: 'start-a',
    });
    expect((restarted.envelope.data?.session as Record<string, unknown>).id).toBe(sessionA.id);

    const saved = await callOk(a.client, 'memory_save', {
      project: 'juniper',
      title: 'Juniper root token',
      content: 'El token raíz de Juniper vive en config/juniper.json (borrador).',
      type: 'handoff',
      topic_key: 'juniper/root-token',
      tags: ['juniper', 'auth'],
      client_request_id: 'save-a-1',
    });
    const observation = saved.envelope.data?.observation as Record<string, unknown>;
    const obsId = String(observation.id);
    expect(obsId).toMatch(/^obs_/);
    const replaySave = await callOk(a.client, 'memory_save', {
      project: 'juniper',
      title: 'Juniper root token',
      content: 'El token raíz de Juniper vive en config/juniper.json (borrador).',
      type: 'handoff',
      topic_key: 'juniper/root-token',
      tags: ['juniper', 'auth'],
      client_request_id: 'save-a-1',
    });
    expect((replaySave.envelope.data?.observation as Record<string, unknown>).id).toBe(obsId);
    expect(replaySave.envelope.data?.outcome).toBe('created');

    const updated = await callOk(a.client, 'memory_update', {
      id: obsId,
      content: 'El token raíz de Juniper vive en config/juniper.json y se rota los lunes.',
      reason: 'verificado en código',
      client_request_id: 'update-a-1',
    });
    expect((updated.envelope.data?.observation as Record<string, unknown>).revision_count).toBe(2);
    const replayUpdate = await callOk(a.client, 'memory_update', {
      id: obsId,
      content: 'El token raíz de Juniper vive en config/juniper.json y se rota los lunes.',
      reason: 'verificado en código',
      client_request_id: 'update-a-1',
    });
    expect((replayUpdate.envelope.data?.observation as Record<string, unknown>).revision_count).toBe(2);

    const finalized = await callOk(a.client, 'memory_session_finalize', {
      session_id: sessionA.id,
      summary: 'Juniper: token raíz en config/juniper.json; rotación los lunes; pendiente revisar deploy.',
      client_request_id: 'finalize-a-1',
    });
    expect(finalized.envelope.data?.already_finalized).toBe(false);
    const summaryId = String(finalized.envelope.data?.summary_observation_id);
    expect(summaryId).toMatch(/^obs_/);
    expect((finalized.envelope.data?.session as Record<string, unknown>).status).toBe('ended');
    const retry = await callOk(a.client, 'memory_session_finalize', {
      session_id: sessionA.id,
      summary: 'otro texto que no debe aplicarse',
      client_request_id: 'finalize-a-2',
    });
    expect(retry.envelope.data?.already_finalized).toBe(true);
    expect(String(retry.envelope.data?.summary_observation_id)).toBe(summaryId);
    const afterRetry = await callOk(a.client, 'memory_get', { id: summaryId, history: true });
    const summaryObs = afterRetry.envelope.data?.observation as Record<string, unknown>;
    expect(summaryObs.content).toContain('rotación los lunes');
    expect(summaryObs.content).not.toContain('otro texto');
    expect(summaryObs.revision_count).toBe(1);

    const summaryAfterEnd = await call(a.client, 'memory_session_summary', {
      session_id: sessionA.id,
      summary: 'tarde',
    });
    expect(summaryAfterEnd.result.isError).toBe(true);
    expect(summaryAfterEnd.envelope.error?.code).toBe('session_already_ended');
    await a.close();

    // Sesión B en un proceso MCP nuevo: recupera el handoff de A.
    const b = await openClient(dataDir, 'agent', projectDir);
    const resumed = await callOk(b.client, 'memory_session_start', {
      project: 'juniper',
      host: 'claude-code',
      directory: projectDir,
      resume: true,
    });
    const sessionB = resumed.envelope.data?.session as Record<string, unknown>;
    expect(sessionB.id).not.toBe(sessionA.id);
    expect(resumed.envelope.data?.resumed_from_session_id).toBe(sessionA.id);
    expect(sessionB.parent_session_id).toBe(sessionA.id);
    expect(sessionB.root_session_id).toBe(sessionA.id);

    const assisted = await callOk(b.client, 'memory_assist', {
      project: 'juniper',
      kind: 'start',
      intent: 'token raíz Juniper rotación',
      max_bytes: 4096,
    });
    const handoffs = (assisted.envelope.data?.handoffs ?? []) as Array<Record<string, unknown>>;
    expect(handoffs.map((card) => card.id)).toContain(summaryId);
    expect(assisted.text).toContain('Juniper');
    expect(assisted.text).toBe(assisted.envelope.data?.text);
    expect(assisted.envelope.meta?.project).toEqual({ name: 'juniper', source: 'explicit' });
    expect(assisted.envelope.meta?.profile).toBe('agent');
    expect(assisted.envelope.meta?.budget_bytes).toBe(4096);
    expect(typeof assisted.envelope.meta?.request_id).toBe('string');

    const fetched = await callOk(b.client, 'memory_get', { id: summaryId });
    expect((fetched.envelope.data?.observation as Record<string, unknown>).content).toContain('config/juniper.json');
    const searched = await callOk(b.client, 'memory_search', {
      project: 'juniper',
      query: 'config/juniper.json',
    });
    const results = (searched.envelope.data?.results ?? []) as Array<Record<string, unknown>>;
    expect(results.length).toBeGreaterThan(0);
    expect(results.some((item) => item.id === obsId || item.id === summaryId)).toBe(true);
    const searchedGet = await callOk(b.client, 'memory_get', { id: obsId });
    expect((searchedGet.envelope.data?.observation as Record<string, unknown>).content).toContain('se rota los lunes');
    await b.close();

    // Admin: ledger registra las recuperaciones y no duplicó el finalize.
    const admin = await openClient(dataDir, 'admin', projectDir);
    const ledger = await callOk(admin.client, 'memory_ledger', { limit: 200 });
    const events = (ledger.envelope.data?.events ?? []) as Array<Record<string, unknown>>;
    expect(events.filter((event) => event.event_type === 'session_finalize')).toHaveLength(1);
    expect(
      events.some(
        (event) =>
          event.event_type === 'get' &&
          event.entity_id === summaryId &&
          event.session_id === null,
      ),
    ).toBe(true);
    expect(events.some((event) => event.event_type === 'assist')).toBe(true);
    expect(events.some((event) => event.event_type === 'session_start')).toBe(true);
    expect(JSON.stringify(ledger)).not.toContain('config/juniper.json');
    expect(JSON.stringify(ledger)).not.toContain('token raíz');

    const stats = await callOk(admin.client, 'memory_stats');
    const sessions = stats.envelope.data?.sessions as Record<string, number>;
    expect(sessions.finalized).toBe(1);
    expect(sessions.ended).toBe(1);
    expect(sessions.active).toBe(1);

    const exported = await callOk(admin.client, 'memory_export', { project: 'juniper' });
    const payload = exported.envelope.data as Record<string, unknown>;
    expect(payload.format).toBe('memorium.export');
    expect((payload.counts as Record<string, number>).observations).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(payload.prompts)).toBe('[]');
    await admin.close();

    // Import admin en base limpia vía MCP.
    const cleanDataDir = tempDir('memorium-mcp-import-');
    const cleanAdmin = await openClient(cleanDataDir, 'admin');
    const imported = await callOk(cleanAdmin.client, 'memory_import', { payload });
    expect(imported.envelope.data?.checksum_verified).toBe(true);
    expect((imported.envelope.data?.counts as Record<string, number>).observations).toBe(2);
    const importedSearch = await callOk(cleanAdmin.client, 'memory_search', {
      project: 'juniper',
      query: 'Juniper',
    });
    const importedResults = (importedSearch.envelope.data?.results ?? []) as Array<Record<string, unknown>>;
    expect(importedResults.length).toBeGreaterThan(0);
    await cleanAdmin.close();
  });

  it('gestiona sesiones: end, client_request_id replay, conflictos de reanudación y summary inválido', async () => {
    const dataDir = tempDir('memorium-mcp-sessions-');
    const projectDir = path.join(tempDir('memorium-mcp-sessions-proj-'), 'sesiones');
    fs.mkdirSync(projectDir, { recursive: true });
    const agent = await openClient(dataDir, 'agent', projectDir);
    const started = await callOk(agent.client, 'memory_session_start', {
      project: 'demo',
      host: 'codex',
      cwd: projectDir,
    });
    const sessionId = String((started.envelope.data?.session as Record<string, unknown>).id);

    const emptySummary = await call(agent.client, 'memory_session_summary', { session_id: sessionId });
    expect(emptySummary.result.isError).toBe(true);
    expect(emptySummary.envelope.error?.code).toBe('invalid_argument');

    const badParent = await call(agent.client, 'memory_session_start', {
      project: 'demo',
      host: 'codex',
      resume: false,
      parent_session_id: sessionId,
    });
    expect(badParent.result.isError).toBe(true);
    expect(badParent.envelope.error?.code).toBe('invalid_argument');

    const summary = await callOk(agent.client, 'memory_session_summary', {
      session_id: sessionId,
      goal: 'Verificar cierre',
      discoveries: ['El lease es local'],
      client_request_id: 'sum-1',
    });
    expect((summary.envelope.data?.observation as Record<string, unknown>).type).toBe('session_summary');

    const ended = await callOk(agent.client, 'memory_session_end', {
      session_id: sessionId,
      client_request_id: 'end-1',
    });
    expect((ended.envelope.data?.session as Record<string, unknown>).status).toBe('ended');
    const replay = await callOk(agent.client, 'memory_session_end', {
      session_id: sessionId,
      client_request_id: 'end-1',
    });
    expect((replay.envelope.data?.session as Record<string, unknown>).ended_at).toBe(
      (ended.envelope.data?.session as Record<string, unknown>).ended_at,
    );
    const endAgain = await call(agent.client, 'memory_session_end', { session_id: sessionId });
    expect(endAgain.result.isError).toBe(true);
    expect(endAgain.envelope.error?.code).toBe('session_already_ended');
    const finalizeEnded = await call(agent.client, 'memory_session_finalize', {
      session_id: sessionId,
      summary: 'no debe rellenar',
    });
    expect(finalizeEnded.result.isError).toBe(true);
    expect(finalizeEnded.envelope.error?.code).toBe('session_already_ended');
    await agent.close();
  });
});

describe('MCP stdio real — presupuestos, errores, prompts, secretos e aislamiento', () => {
  it('respeta presupuestos assist/context, trunca UTF-8 válido y expone flags en meta', async () => {
    const dataDir = tempDir('memorium-mcp-budgets-');
    const agent = await openClient(dataDir, 'agent');
    for (let index = 0; index < 24; index += 1) {
      await callOk(agent.client, 'memory_save', {
        project: 'presupuesto',
        title: `Patrón ${index} 🔥 ñandú`,
        content: `Contenido multibyte ${index}: café, 🔥🚀, 漢字 y emoji 👩‍💻 para llenar el presupuesto con seguridad.`,
        type: 'pattern',
        tags: ['presupuesto'],
      });
    }
    const defaultAssist = await callOk(agent.client, 'memory_assist', { project: 'presupuesto' });
    expect(defaultAssist.envelope.data?.budget_bytes).toBe(4096);
    expect(defaultAssist.envelope.meta?.budget_bytes).toBe(4096);
    expect(Number(defaultAssist.envelope.data?.bytes)).toBeLessThanOrEqual(4096);
    expect(defaultAssist.envelope.meta?.truncated).toBe(false);
    expectValidUtf8(defaultAssist.text);

    const tiny = await callOk(agent.client, 'memory_assist', {
      project: 'presupuesto',
      max_bytes: 90,
    });
    expect(tiny.envelope.data?.bytes).toBeLessThanOrEqual(90);
    expect(utf8ByteLength(tiny.text)).toBeLessThanOrEqual(90);
    expect(tiny.envelope.data?.truncated).toBe(true);
    expect(tiny.envelope.meta?.budget_bytes).toBe(90);
    expect(tiny.envelope.meta?.truncated).toBe(true);
    expect(tiny.envelope.meta?.limit_bytes).toBe(90);
    expect(Number(tiny.envelope.meta?.original_bytes)).toBeGreaterThan(90);
    expect((tiny.envelope.meta?.warnings as string[]).length).toBeGreaterThan(0);
    expectValidUtf8(tiny.text);

    const maxAssist = await callOk(agent.client, 'memory_assist', {
      project: 'presupuesto',
      max_bytes: 8192,
    });
    expect(maxAssist.envelope.data?.budget_bytes).toBe(8192);
    const overAssist = await call(agent.client, 'memory_assist', {
      project: 'presupuesto',
      max_bytes: 8193,
    });
    expect(overAssist.result.isError).toBe(true);
    expect(overAssist.envelope.error?.code).toBe('budget_exceeded');
    expect(overAssist.envelope.error?.details?.max_bytes).toBe(8192);

    const compact = await callOk(agent.client, 'memory_assist', {
      project: 'presupuesto',
      compact: true,
    });
    expect(compact.envelope.data?.compact).toBe(true);
    expect(compact.text).not.toContain('Contenido multibyte');
    expectValidUtf8(compact.text);

    const defaultContext = await callOk(agent.client, 'memory_context', { project: 'presupuesto' });
    expect(defaultContext.envelope.data?.budget_bytes).toBe(16_384);
    expect(defaultContext.envelope.meta?.budget_bytes).toBe(16_384);
    expect(Number(defaultContext.envelope.data?.bytes)).toBeLessThanOrEqual(16_384);
    expect(defaultContext.text).toContain('Contexto Memorium');

    const tinyContext = await callOk(agent.client, 'memory_context', {
      project: 'presupuesto',
      budget_bytes: 140,
      older_history: true,
    });
    expect(tinyContext.envelope.data?.bytes).toBeLessThanOrEqual(140);
    expect(tinyContext.envelope.data?.truncated).toBe(true);
    expect(tinyContext.envelope.meta?.limit_bytes).toBe(140);
    expect(Number(tinyContext.envelope.meta?.original_bytes)).toBeGreaterThan(140);
    expect(Array.isArray(tinyContext.envelope.data?.older_history)).toBe(true);
    expectValidUtf8(tinyContext.text);

    const overContext = await call(agent.client, 'memory_context', {
      project: 'presupuesto',
      budget_bytes: 65_537,
    });
    expect(overContext.result.isError).toBe(true);
    expect(overContext.envelope.error?.code).toBe('budget_exceeded');
    expect(overContext.envelope.error?.details?.max_bytes).toBe(65_536);
    await agent.close();
  });

  it('devuelve errores estructurados sin stack/rutas y respeta opt-in de prompts, secretos y aislamiento', async () => {
    const dataDir = tempDir('memorium-mcp-security-');
    const projectDir = path.join(tempDir('memorium-mcp-security-proj-'), 'seguridad');
    fs.mkdirSync(projectDir, { recursive: true });
    const agent = await openClient(dataDir, 'agent', projectDir);

    const invalidArgs = await call(agent.client, 'memory_save', { title: 'sin contenido' });
    expect(invalidArgs.result.isError).toBe(true);
    expect(invalidArgs.envelope.ok).toBe(false);
    expect(invalidArgs.envelope.error?.code).toBe('invalid_argument');
    expect(Array.isArray(invalidArgs.envelope.error?.details?.issues)).toBe(true);
    expect(invalidArgs.envelope.error?.message).toBeTruthy();
    expect(invalidArgs.envelope.error?.remediation).toBeTruthy();

    const unknownTool = await call(agent.client, 'memory_nope', {});
    expect(unknownTool.result.isError).toBe(true);
    expect(unknownTool.envelope.error?.code).toBe('forbidden');

    const notFoundId = 'obs_01MAT33RCDHPKSA5RS4DZJ9NMQ';
    const notFound = await call(agent.client, 'memory_get', { id: notFoundId });
    expect(notFound.result.isError).toBe(true);
    expect(notFound.envelope.error?.code).toBe('not_found');
    const invalidId = await call(agent.client, 'memory_get', { id: 'nope' });
    expect(invalidId.envelope.error?.code).toBe('invalid_argument');
    const serializedErrors = JSON.stringify([invalidArgs.envelope, unknownTool.envelope, notFound.envelope]);
    expect(serializedErrors).not.toContain('    at ');
    expect(serializedErrors).not.toContain('stack');
    expect(serializedErrors).not.toContain('MemoriuM');

    const current = await callOk(agent.client, 'memory_current_project', { project: 'seguridad' });
    expect(current.envelope.data?.project).toBe('seguridad');
    expect(current.envelope.data?.source).toBe('explicit');
    expect(JSON.stringify(current.envelope)).not.toContain(projectDir.replace(/\\/g, '\\\\'));
    const detected = await callOk(agent.client, 'memory_current_project', { cwd: projectDir });
    expect(detected.envelope.data?.project).toBe('seguridad');

    // Prompts: off por defecto, opt-in, dedupe por source_inbox_id y sin fuga en ledger/export.
    const secret = ['sk-', 'Q'.repeat(32)].join('');
    const promptDenied = await call(agent.client, 'memory_save_prompt', {
      content: 'prompt no opt-in',
      project: 'seguridad',
    });
    expect(promptDenied.result.isError).toBe(true);
    expect(promptDenied.envelope.error?.code).toBe('privacy_blocked');
    const promptSaved = await callOk(agent.client, 'memory_save_prompt', {
      content: `Preferencia de estilo con token ${secret}.`,
      project: 'seguridad',
      source_inbox_id: 'mcp-inbox-1',
      opt_in: true,
    });
    expect(promptSaved.envelope.data?.outcome).toBe('created');
    const promptReplay = await callOk(agent.client, 'memory_save_prompt', {
      content: 'otro texto',
      project: 'seguridad',
      source_inbox_id: 'mcp-inbox-1',
      opt_in: true,
    });
    expect(promptReplay.envelope.data?.outcome).toBe('deduplicated');
    expect(JSON.stringify(promptSaved.envelope)).not.toContain(secret);
    expect(JSON.stringify(promptSaved.envelope)).toContain('[REDACTED:api_key]');

    // Secretos y <private> redactados antes de guardar; sin fuga en respuestas, búsquedas, assist ni DB.
    const saved = await callOk(agent.client, 'memory_save', {
      project: 'alpha',
      title: 'Handoff alpha con secreto',
      content: `Clave ${secret} y <private>bloque oculto</private> más contexto alpha.`,
      type: 'handoff',
      tags: ['alpha'],
    });
    const savedObs = saved.envelope.data?.observation as Record<string, unknown>;
    const alphaId = String(savedObs.id);
    expect(String(savedObs.content)).not.toContain(secret);
    expect(String(savedObs.content)).not.toContain('bloque oculto');
    expect(JSON.stringify(saved.envelope)).not.toContain(secret);
    expect(JSON.stringify(saved.envelope)).not.toContain('bloque oculto');
    const alphaPrivate = await callOk(agent.client, 'memory_save', {
      project: 'alpha',
      scope: 'private',
      title: 'Handoff alpha privado',
      content: 'Nota privada alpha.',
      type: 'handoff',
    });
    const beta = await callOk(agent.client, 'memory_save', {
      project: 'beta',
      title: 'Handoff beta',
      content: 'Nota exclusiva de beta.',
      type: 'handoff',
    });
    const betaId = String((beta.envelope.data?.observation as Record<string, unknown>).id);

    const alphaAssist = await callOk(agent.client, 'memory_assist', {
      project: 'alpha',
      intent: 'handoff alpha',
    });
    const alphaHandoffs = (alphaAssist.envelope.data?.handoffs ?? []) as Array<Record<string, unknown>>;
    expect(alphaHandoffs.map((card) => card.id)).toContain(alphaId);
    expect(alphaHandoffs.map((card) => card.id)).not.toContain(betaId);
    expect(alphaAssist.text).not.toContain(secret);
    expect(alphaAssist.text).not.toContain('bloque oculto');
    expect(JSON.stringify(alphaAssist.envelope)).not.toContain(secret);
    expect(JSON.stringify(alphaAssist.envelope)).not.toContain('Nota exclusiva de beta');

    const scopedAssist = await callOk(agent.client, 'memory_assist', {
      project: 'alpha',
      scopes: ['project'],
    });
    const scopedHandoffs = (scopedAssist.envelope.data?.handoffs ?? []) as Array<Record<string, unknown>>;
    expect(scopedHandoffs.map((card) => card.id)).not.toContain(
      String((alphaPrivate.envelope.data?.observation as Record<string, unknown>).id),
    );

    const search = await callOk(agent.client, 'memory_search', {
      project: 'alpha',
      query: 'handoff',
      all_projects: false,
    });
    const results = (search.envelope.data?.results ?? []) as Array<Record<string, unknown>>;
    expect(results.map((item) => item.id)).toContain(alphaId);
    expect(results.map((item) => item.id)).not.toContain(betaId);
    expect(JSON.stringify(search.envelope)).not.toContain(secret);

    const get = await callOk(agent.client, 'memory_get', { id: alphaId });
    expect(JSON.stringify(get.envelope)).not.toContain(secret);
    expect(JSON.stringify(get.envelope)).not.toContain('bloque oculto');

    // Otro proyecto no ve handoffs de alpha.
    const betaAssist = await callOk(agent.client, 'memory_assist', { project: 'beta' });
    const betaHandoffs = (betaAssist.envelope.data?.handoffs ?? []) as Array<Record<string, unknown>>;
    expect(betaHandoffs.map((card) => card.id)).toContain(betaId);
    expect(betaHandoffs.map((card) => card.id)).not.toContain(alphaId);

    // Revisión y timeline básicos por MCP.
    const timeline = await callOk(agent.client, 'memory_timeline', { project: 'alpha' });
    expect((timeline.envelope.data?.observations as Array<Record<string, unknown>>).length).toBeGreaterThan(0);
    const review = await callOk(agent.client, 'memory_review', { project: 'alpha' });
    expect(review.envelope.data?.action).toBe('list');
    const listed = await callOk(agent.client, 'memory_list_projects');
    const projectNames = (listed.envelope.data?.projects as Array<Record<string, unknown>>).map(
      (project) => project.canonical_name,
    );
    expect(projectNames).toEqual(expect.arrayContaining(['alpha', 'beta']));
    await agent.close();

    // Admin: ledger/export no contienen secretos ni prompts por defecto.
    const admin = await openClient(dataDir, 'admin', projectDir);
    const ledger = await callOk(admin.client, 'memory_ledger', { limit: 200 });
    const ledgerText = JSON.stringify(ledger.envelope);
    expect(ledgerText).not.toContain(secret);
    expect(ledgerText).not.toContain('bloque oculto');
    expect(ledgerText).not.toContain('Preferencia de estilo');
    expect(ledgerText).not.toContain('Nota exclusiva de beta');
    const savedPromptEvents = (ledger.envelope.data?.events as Array<Record<string, unknown>>).filter(
      (event) => event.event_type === 'save_prompt',
    );
    expect(savedPromptEvents).toHaveLength(2);
    const exported = await callOk(admin.client, 'memory_export', {});
    expect((exported.envelope.data?.prompts as unknown[]).length).toBe(0);
    expect(JSON.stringify(exported.envelope)).not.toContain(secret);
    const exportedWithPrompts = await callOk(admin.client, 'memory_export', { include_prompts: true });
    expect((exportedWithPrompts.envelope.data?.prompts as unknown[]).length).toBe(1);

    const deleted = await callOk(admin.client, 'memory_delete', { id: alphaId });
    expect(deleted.envelope.data?.deleted).toBe(true);
    const gone = await call(admin.client, 'memory_get', { id: alphaId });
    expect(gone.result.isError).toBe(true);
    expect(gone.envelope.error?.code).toBe('not_found');
    const deletedVisible = await callOk(admin.client, 'memory_get', {
      id: alphaId,
      include_deleted: true,
    });
    expect((deletedVisible.envelope.data?.observation as Record<string, unknown>).deleted).toBe(true);
    await admin.close();

    // Ficheros SQLite/WAL sin secretos en claro.
    for (const suffix of ['', '-wal', '-shm']) {
      const file = path.join(dataDir, `memorium.db${suffix}`);
      if (!fs.existsSync(file)) continue;
      const content = fs.readFileSync(file);
      expect(content.includes(Buffer.from(secret, 'utf8'))).toBe(false);
      expect(content.includes(Buffer.from('bloque oculto', 'utf8'))).toBe(false);
    }
  });
});
