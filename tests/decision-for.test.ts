import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { MemoryService, SqliteDatabase, SqliteRepository } from '@memorium/core';
import { buildMemoriumServer } from '@memorium/api';

const CLI_PATH = fileURLToPath(new URL('../packages/cli/dist/index.js', import.meta.url));
const NOW = () => new Date('2026-12-27T12:00:00.000Z');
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

function openCore(dir: string) {
  fs.mkdirSync(dir, { recursive: true });
  const db = new SqliteDatabase(path.join(dir, 'memorium.db'));
  cleanups.push(() => db.close());
  const repo = new SqliteRepository(db);
  const service = new MemoryService({ repository: repo, cwd: dir, env: {}, now: NOW });
  return { db, repo, service };
}

describe('Router de decisiones memory_decision_for', () => {
  it('rankea decisiones aprobadas no privadas, excluye borradores/privadas/otro proyecto y marca supersesiones', () => {
    const dir = tempDir('memorium-decision-for-');
    const { repo, service } = openCore(dir);

    const old = service.save({
      title: 'Blue-green deploys for production releases',
      content: 'Decisión anterior: usar blue-green para releases de producción. Alternativas: big bang deploy.',
      type: 'decision',
      scope: 'project',
      project: 'demo',
      tags: ['deploy'],
    });
    const current = service.save({
      title: 'Canary deploys for production releases',
      content: [
        '## Contexto',
        'Necesitamos reducir el riesgo de cada release en producción.',
        '## Decisión',
        'Usar despliegues canary graduales en producción.',
        '## Cuándo aplica',
        'Cuando hay tráfico activo y no se puede parar el servicio.',
        '## Alternativas',
        '- Big bang deploy',
        '- Congelar tráfico',
        '## Descartadas',
        'Rollback manual; ventana de mantenimiento',
        '## Consecuencias',
        'Más preparación pero menos corte.',
      ].join('\n'),
      type: 'decision',
      scope: 'project',
      project: 'demo',
      tags: ['deploy', 'production'],
    });
    expect(current.observation.status).toBe('approved');
    expect(old.observation.status).toBe('approved');
    const judged = service.compare({
      sourceId: current.observation.id,
      targetId: old.observation.id,
      relation: 'supersedes',
      confidence: 0.9,
      reason: 'canary is the new policy',
    });
    expect(judged.relation.status).toBe('judged');

    const privateDecision = service.save({
      title: 'Private production release decision',
      content: 'Producción: decisión privada de release.',
      type: 'decision',
      scope: 'private',
      project: 'demo',
    });
    expect(privateDecision.observation.status).toBe('approved');
    const otherProject = service.save({
      title: 'Production release decision in another project',
      content: 'Producción: decisión de release en otro proyecto.',
      type: 'decision',
      scope: 'project',
      project: 'other',
    });
    expect(otherProject.observation.status).toBe('approved');
    const deleted = service.save({
      title: 'Deleted production release decision',
      content: 'Producción: decisión de release borrada.',
      type: 'decision',
      scope: 'project',
      project: 'demo',
    });
    service.deleteObservation(deleted.observation.id);
    const draftService = new MemoryService({
      repository: repo,
      workspaceId: service.workspaceId,
      actorId: service.actorId,
      cwd: dir,
      env: {},
      now: NOW,
      sharedTransport: true,
    });
    draftService.updateSettings({ auto_approve_local: false, shared_observation_auto_approve: false });
    const draft = draftService.save({
      title: 'Draft production release decision',
      content: 'Producción: decisión de release en borrador.',
      type: 'decision',
      scope: 'project',
      project: 'demo',
    });
    expect(draft.observation.status).toBe('draft');

    const result = service.decisionFor({
      situation: 'gradual canary deploys for production releases',
      project: 'demo',
    });
    expect(result.no_match).toBe(false);
    expect(result.scope_policy).toBe('approved_non_private');
    expect(result.count).toBe(1);
    expect(result.decisions).toHaveLength(1);
    const decision = result.decisions[0]!;
    expect(decision.id).toBe(current.observation.id);
    expect(decision.title).toBe('Canary deploys for production releases');
    expect(decision.revision).toBe(1);
    expect(decision.updated_at).toBe(current.observation.updated_at);
    expect(decision.applicability).toContain('tráfico activo');
    expect(decision.alternatives).toEqual(['Big bang deploy', 'Congelar tráfico']);
    expect(decision.discarded).toEqual(['Rollback manual', 'ventana de mantenimiento']);
    expect(decision.applies_when.title).toBe('Canary deploys for production releases');
    expect(decision.applies_when.tags).toEqual(['deploy', 'production']);
    expect(decision.current).toBe(true);
    expect(decision.superseded_by).toEqual([]);
    expect(decision.supersedes.map((citation) => citation.id)).toEqual([old.observation.id]);
    expect(decision.supersedes[0]?.title).toBe('Blue-green deploys for production releases');
    expect(result.superseded).toEqual([]);
    expect(result.bytes).toBeLessThanOrEqual(result.budget_bytes);
    expect(result.decisions.some((item) => item.id === privateDecision.observation.id)).toBe(false);
    expect(result.decisions.some((item) => item.id === otherProject.observation.id)).toBe(false);
    expect(result.decisions.some((item) => item.id === deleted.observation.id)).toBe(false);
    expect(result.decisions.some((item) => item.id === draft.observation.id)).toBe(false);
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain('decisión privada');
    expect(serialized).not.toContain('en otro proyecto');
    expect(serialized).not.toContain('en borrador');

    const supersededResult = service.decisionFor({
      situation: 'blue-green big bang deploy production releases',
      project: 'demo',
      includeSuperseded: true,
    });
    expect(supersededResult.decisions.some((item) => item.id === old.observation.id)).toBe(false);
    expect(supersededResult.decisions.some((item) => item.id === current.observation.id)).toBe(true);
    const superseded = supersededResult.superseded.find((item) => item.id === old.observation.id);
    expect(superseded).toBeDefined();
    expect(superseded!.current).toBe(false);
    expect(superseded!.superseded_by.map((citation) => citation.id)).toEqual([current.observation.id]);

    const onlySuperseded = service.decisionFor({
      situation: 'blue-green big bang deploy production releases',
      project: 'demo',
    });
    expect(onlySuperseded.decisions.some((item) => item.id === old.observation.id)).toBe(false);
    // current also matches "production releases"; add a query that only reaches the old decision.
    const oldOnly = service.decisionFor({
      situation: 'blue-green anterior',
      project: 'demo',
    });
    if (oldOnly.no_match) {
      expect(oldOnly.reason).toBe('only_superseded');
      expect(oldOnly.decisions).toEqual([]);
      expect(oldOnly.superseded).toEqual([]);
    }
    expect(oldOnly.count).toBe(0);

    const missing = service.decisionFor({ situation: 'anything', project: 'missing-project' });
    expect(missing.no_match).toBe(true);
    expect(missing.reason).toBe('project_not_found');
    expect(missing.decisions).toEqual([]);
  });

  it('respeta presupuesto de bytes y trunca UTF-8 limpiamente', () => {
    const dir = tempDir('memorium-decision-budget-');
    const { service } = openCore(dir);
    const longContent = `Decisión de ventana gradual.\n${'contenido largo ñ '.repeat(400)}\nCuándo aplica: ventana de ventana gradual.`;
    const saved = service.save({
      title: 'Gradual window decision',
      content: longContent,
      type: 'decision',
      scope: 'project',
      project: 'budget',
    });
    const result = service.decisionFor({
      situation: 'ventana gradual',
      project: 'budget',
      budgetBytes: 700,
    });
    expect(result.count).toBe(1);
    expect(result.decisions[0]?.id).toBe(saved.observation.id);
    expect(result.bytes).toBeLessThanOrEqual(700);
    expect(result.truncated).toBe(true);
    const content = result.decisions[0]?.content ?? '';
    expect(content.length).toBeGreaterThan(0);
    expect(content.length).toBeLessThan(longContent.length);
    expect(result.decisions[0]?.truncated).toBe(true);
    expect(content).not.toContain('\uFFFD');
    expect(Buffer.from(content, 'utf8').toString('utf8')).toBe(content);
  });

  it('expone la tool MCP memory_decision_for en agent/admin y funciona por stdio', async () => {
    const dataDir = path.join(tempDir('memorium-decision-mcp-data-'), 'data');
    const { service } = openCore(dataDir);
    service.save({
      title: 'Retry policy decision',
      content: '## Decisión\nReintentar con backoff exponencial.\n## Cuándo aplica\nCuando falla una llamada transitoria.',
      type: 'decision',
      scope: 'project',
      project: 'mcp-decision',
    });
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [CLI_PATH, 'mcp', '--data-dir', dataDir, '--profile', 'agent'],
      cwd: dirOf(dataDir),
      stderr: 'pipe',
    });
    const client = new Client({ name: 'memorium-decision-test', version: '0.1.0' });
    await client.connect(transport);
    cleanups.push(async () => {
      await client.close();
      await transport.close();
    });
    const listed = await client.listTools();
    expect(listed.tools.map((tool) => tool.name)).toContain('memory_decision_for');
    const raw = await client.callTool({
      name: 'memory_decision_for',
      arguments: { situation: 'fallo transitorio con backoff', project: 'mcp-decision', budget_bytes: 2048 },
    });
    const envelope = raw.structuredContent as {
      ok: boolean;
      data: {
        decisions: Array<{ id: string; title: string; applicability: string | null; revision: number }>;
        bytes: number;
        budget_bytes: number;
        no_match: boolean;
      };
    };
    expect(raw.isError).toBe(false);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.no_match).toBe(false);
    expect(envelope.data.decisions).toHaveLength(1);
    expect(envelope.data.decisions[0]?.title).toBe('Retry policy decision');
    expect(envelope.data.decisions[0]?.applicability).toContain('falla una llamada transitoria');
    expect(envelope.data.decisions[0]?.revision).toBe(1);
    expect(envelope.data.bytes).toBeLessThanOrEqual(2048);
  });

  it('expone POST /api/v1/decisions/for y GET /api/v1/value-receipt en el servidor y dashboard', async () => {
    const dataDir = tempDir('memorium-decision-api-');
    const built = buildMemoriumServer({
      dataDir,
      env: {},
      host: '127.0.0.1',
      autoBootstrap: false,
      dashboardLocalAuth: true,
      rateLimitPerMinute: 1_000_000,
      logRequests: false,
      now: NOW,
    });
    cleanups.push(() => built.close());
    const inject = async (
      method: string,
      url: string,
      opts: { body?: Record<string, unknown>; headers?: Record<string, string> } = {},
    ) => {
      const headers: Record<string, string> = { ...(opts.headers ?? {}) };
      if (opts.body !== undefined && headers['content-type'] === undefined) headers['content-type'] = 'application/json';
      const res = await built.app.inject({
        method: method as never,
        url,
        headers,
        ...(opts.body !== undefined ? { payload: opts.body } : {}),
      });
      let json: { ok: boolean; data?: Record<string, unknown> } | null = null;
      try {
        json = res.json() as { ok: boolean; data?: Record<string, unknown> };
      } catch {
        json = null;
      }
      return { status: res.statusCode, headers: res.headers, body: res.body, json };
    };
    const html = await inject('GET', '/dashboard');
    expect(html.status).toBe(200);
    const setCookie = html.headers['set-cookie'];
    const cookiePairs = (Array.isArray(setCookie) ? setCookie : [setCookie])
      .filter((value): value is string => Boolean(value))
      .map((value) => value.split(';')[0] ?? '');
    const csrfPair = cookiePairs.find((pair) => pair.startsWith('memorium_csrf='));
    const headers = {
      cookie: cookiePairs.join('; '),
      'x-memorium-csrf': csrfPair ? decodeURIComponent(csrfPair.slice('memorium_csrf='.length)) : '',
    };
    const saved = await inject('POST', '/api/v1/observations', {
      headers,
      body: {
        title: 'API decision pattern',
        content: '## Decisión\nUsar idempotencia en reintentos.\n## Cuándo aplica\nCuando la operación se puede repetir.',
        type: 'decision',
        scope: 'project',
        project: 'api-decision',
      },
    });
    expect(saved.status, saved.body).toBe(200);
    const observed = saved.json!.data!.observation as { id: string };
    const priv = await inject('POST', '/api/v1/observations', {
      headers,
      body: {
        title: 'API private decision pattern',
        content: 'Reintentos idempotentes privados.',
        type: 'decision',
        scope: 'private',
        project: 'api-decision',
      },
    });
    expect(priv.status, priv.body).toBe(200);
    const forRes = await inject('POST', '/api/v1/decisions/for', {
      headers,
      body: { situation: 'reintentos idempotentes que se pueden repetir', project: 'api-decision' },
    });
    expect(forRes.status, forRes.body).toBe(200);
    const decisions = forRes.json!.data!.decisions as Array<{ id: string; title: string }>;
    expect(decisions.map((item) => item.id)).toEqual([observed.id]);
    expect(forRes.body).not.toContain('Reintentos idempotentes privados');

    const receiptRes = await inject('GET', '/api/v1/value-receipt?days=7&project=api-decision', { headers });
    expect(receiptRes.status, receiptRes.body).toBe(200);
    expect(receiptRes.json!.data!.never_content).toBe(true);
    expect((receiptRes.json!.data!.window as { days: number }).days).toBe(7);
    expect(receiptRes.body).not.toContain('Usar idempotencia');

    const js = await inject('GET', '/dashboard.js');
    expect(js.body).toContain('function viewValue');
    expect(js.body).toContain("route: 'value'");
    expect(js.body).toContain('"Valor":"Value"');
  });
});

function dirOf(dataDir: string): string {
  return path.dirname(dataDir);
}
