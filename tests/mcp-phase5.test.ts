import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { MemoryService, SqliteDatabase, SqliteRepository } from '@memorium/core';

const CLI_PATH = fileURLToPath(new URL('../packages/cli/dist/index.js', import.meta.url));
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

interface Envelope {
  ok: boolean;
  data?: Record<string, unknown>;
  meta?: Record<string, unknown>;
  error?: { code: string; message: string; remediation: string; details?: Record<string, unknown> };
}

interface McpCallResult {
  isError?: boolean;
  content: Array<{ type: string; text?: string }>;
  structuredContent?: Envelope;
}

interface OpenedClient {
  client: Client;
  close: () => Promise<void>;
}

function childEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value;
  }
  delete env.MEMORIUM_ACTOR_KEY;
  delete env.MEMORIUM_PROFILE;
  return env;
}

async function openClient(dataDir: string, profile: string, cwd: string): Promise<OpenedClient> {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [CLI_PATH, 'mcp', '--data-dir', dataDir, '--profile', profile],
    cwd,
    env: childEnv(),
    stderr: 'pipe',
  });
  const client = new Client({ name: 'memorium-phase5-test', version: '0.1.0' });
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

async function call(
  client: Client,
  name: string,
  args: Record<string, unknown> = {},
): Promise<{ result: McpCallResult; envelope: Envelope; text: string }> {
  const raw = await client.callTool({ name, arguments: args });
  const result = raw as unknown as McpCallResult;
  const text = result.content.find((block) => block.type === 'text')?.text ?? '';
  const envelope = result.structuredContent as Envelope;
  return { result, envelope, text };
}

async function callOk(
  client: Client,
  name: string,
  args: Record<string, unknown> = {},
): Promise<{ envelope: Envelope; data: Record<string, unknown> }> {
  const { result, envelope } = await call(client, name, args);
  expect(result.isError, `${name} failed: ${JSON.stringify(envelope)}`).toBe(false);
  expect(envelope.ok).toBe(true);
  return { envelope, data: envelope.data ?? {} };
}

describe('MCP stdio Fase 5 — contextos, decisiones, juicio, consolidación y superficies admin', () => {
  it('respeta perfiles y ejecuta el circuito de Fase 5 en agent y admin', async () => {
    const dataDir = path.join(tempDir('memorium-mcp-p5-data-'), 'data');
    fs.mkdirSync(dataDir, { recursive: true });
    const projectDir = tempDir('memorium-mcp-p5-cwd-');
    const PROJECT = 'mcp-p5';

    // Regla aprobada local creada en el núcleo antes de abrir MCP.
    const seedDb = new SqliteDatabase(path.join(dataDir, 'memorium.db'));
    const seedRepo = new SqliteRepository(seedDb);
    const seedService = new MemoryService({ repository: seedRepo, cwd: projectDir, env: {} });
    seedService.decisionRuleCreate({
      project: PROJECT,
      ifText: 'deploy falla en producción',
      thenText: 'Pregunta al usuario antes de continuar',
      action: 'ask',
      priority: 5,
    });
    seedDb.close();

    const agent = await openClient(dataDir, 'agent', projectDir);
    const agentTools = (await agent.client.listTools()).tools.map((tool) => tool.name);
    for (const tool of [
      'project_context_get',
      'project_context_save',
      'decision_evaluate',
      'memory_judge',
      'memory_compare',
    ]) {
      expect(agentTools).toContain(tool);
    }
    expect(agentTools).not.toContain('memory_consolidate');
    expect(agentTools).not.toContain('obsidian_export');
    expect(agentTools).not.toContain('embeddings_status');

    const ctxSaved = await callOk(agent.client, 'project_context_save', {
      project: PROJECT,
      name: 'Contexto MCP',
      goals: ['Objetivo MCP'],
      conventions: ['Convención MCP'],
      constraints: ['Restricción MCP'],
      references: ['docs/ARCH.md'],
    });
    const context = ctxSaved.data.context as { id: string; status: string; version: number };
    expect(context.status).toBe('approved');
    expect(context.version).toBe(1);
    const ctxGet = await callOk(agent.client, 'project_context_get', {
      project: PROJECT,
      history: true,
    });
    expect((ctxGet.data.context as { goals: string[] }).goals).toEqual(['Objetivo MCP']);
    expect((ctxGet.data.history as { count: number }).count).toBeGreaterThanOrEqual(1);

    const assisted = await callOk(agent.client, 'memory_assist', {
      project: PROJECT,
      intent: 'deploy',
      max_bytes: 1500,
    });
    expect((assisted.data.project_context as { id: string }).id).toBe(context.id);
    expect((assisted.data.bytes as number) <= 1500).toBe(true);

    const decision = await callOk(agent.client, 'decision_evaluate', {
      project: PROJECT,
      situation: 'hay deploy falla en producción',
    });
    expect(decision.data.action).toBe('ask');
    expect(decision.data.question).toContain('Pregunta');
    expect(String(decision.data.journal_id)).toMatch(/^djn_/);

    const savedA = await callOk(agent.client, 'memory_save', {
      project: PROJECT,
      title: 'Ventana de mantenimiento sábado',
      content: 'mantenimiento programado el sábado de 02:00 a 04:00 UTC',
      type: 'policy',
      scope: 'project',
    });
    const savedB = await callOk(agent.client, 'memory_save', {
      project: PROJECT,
      title: 'Ventana de mantenimiento domingo',
      content: 'mantenimiento programado el domingo de 02:00 a 05:00 UTC',
      type: 'policy',
      scope: 'project',
    });
    const idA = (savedA.data.observation as { id: string }).id;
    const idB = (savedB.data.observation as { id: string }).id;
    const candidates = (savedB.data.candidates as Array<{ judgment_id: string; observation_id: string }>) ?? [];
    expect(candidates.length).toBeGreaterThanOrEqual(1);
    const candidate = candidates.find((item) => item.observation_id === idA) ?? candidates[0]!;

    const judged = await callOk(agent.client, 'memory_judge', {
      judgment_id: candidate.judgment_id,
      relation: 'conflicts_with',
      confidence: 0.93,
      reason: 'se solapan',
    });
    expect((judged.data.relation as { status: string }).status).toBe('judged');
    expect(judged.data.must_confirm).toBe(false);

    const compared = await callOk(agent.client, 'memory_compare', {
      source_id: idA,
      target_id: idB,
      relation: 'conflicts_with',
      confidence: 0.5,
      reason: 'baja confianza',
    });
    expect(compared.data.must_confirm).toBe(true);
    expect(compared.data.guidance).toBeTruthy();

    const search = await callOk(agent.client, 'memory_search', {
      project: PROJECT,
      query: 'mantenimiento programado ventana',
    });
    const hit = (search.data.results as Array<Record<string, unknown>>).find((item) => item.id === idA);
    expect((hit?.annotations as { conflicts?: string[] })?.conflicts).toContain(idB);
    expect(search.data.embedding_mode).toBe('lexical');

    const forbidden = await call(agent.client, 'memory_consolidate', {
      source_id: idA,
      target_id: idB,
    });
    expect(forbidden.result.isError).toBe(true);
    expect(forbidden.envelope.error?.code).toBe('forbidden');
    await agent.close();

    const admin = await openClient(dataDir, 'admin', projectDir);
    const adminTools = (await admin.client.listTools()).tools.map((tool) => tool.name);
    for (const tool of ['memory_consolidate', 'obsidian_export', 'obsidian_index', 'embeddings_status', 'embeddings_reindex']) {
      expect(adminTools).toContain(tool);
    }
    const preview = await callOk(admin.client, 'memory_consolidate', {
      source_id: idA,
      target_id: idB,
      reason: 'unificar',
    });
    expect(preview.data.wrote).toBe(false);
    const fingerprint = String(preview.data.fingerprint);
    const confirmed = await callOk(admin.client, 'memory_consolidate', {
      source_id: idA,
      target_id: idB,
      reason: 'unificar',
      confirm: true,
      fingerprint,
    });
    expect(confirmed.data.wrote).toBe(true);
    expect((confirmed.data.source as { status: string }).status).toBe('archived');

    const embStatus = await callOk(admin.client, 'embeddings_status', {});
    expect(embStatus.data.enabled).toBe(false);
    expect(embStatus.data.reason).toBe('disabled_by_default');
    const embReindex = await callOk(admin.client, 'embeddings_reindex', { force: false });
    expect(embReindex.data.failed).toBe(false);

    const vault = tempDir('memorium-mcp-p5-vault-');
    fs.mkdirSync(path.join(vault, 'notas'), { recursive: true });
    fs.writeFileSync(path.join(vault, 'notas', 'mcp.md'), '# Sección MCP\nTexto sobre despliegue.\n', 'utf8');
    const exported = await callOk(admin.client, 'obsidian_export', {
      vault_path: vault,
      project: PROJECT,
      graph_config: 'preserve',
    });
    expect((exported.data.files_written as number)).toBeGreaterThan(0);
    const indexed = await callOk(admin.client, 'obsidian_index', {
      vault_path: vault,
      include_globs: ['notas/**/*.md'],
      exclude_globs: ['memorium/**'],
    });
    expect(indexed.data.entries).toBe(1);
    expect((indexed.data.citations as string[]).join('\n')).toContain('vault://notas/mcp.md#');
    await admin.close();
  });
});
