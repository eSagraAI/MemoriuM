import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const CLI_PATH = fileURLToPath(new URL('../packages/cli/dist/index.js', import.meta.url));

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
      // best effort
    }
  }
});

function tempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
  return dir;
}

function childEnv(actorKey?: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value;
  }
  if (actorKey) env.MEMORIUM_ACTOR_KEY = actorKey;
  else delete env.MEMORIUM_ACTOR_KEY;
  return env;
}

async function openClient(
  dataDir: string,
  profile: string,
  cwd: string,
  actorKey?: string,
): Promise<OpenClient> {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [CLI_PATH, 'mcp', '--data-dir', dataDir, '--profile', profile],
    cwd,
    env: childEnv(actorKey),
    stderr: 'pipe',
  });
  const client = new Client({ name: 'memorium-phase3-test', version: '0.1.0' });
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
): Promise<{ envelope: Envelope; data: Record<string, unknown>; text: string }> {
  const { result, envelope, text } = await call(client, name, args);
  expect(result.isError, `${name} failed: ${JSON.stringify(envelope)}`).toBe(false);
  expect(envelope.ok).toBe(true);
  return { envelope, data: envelope.data ?? {}, text };
}

function baseSkill(project: string, slug?: string): Record<string, unknown> {
  return {
    project,
    scope: 'project',
    name: 'Verificar variable en deploy',
    summary: 'Detecta variables que el runner de deploy no lee desde .env.',
    trigger: 'El deploy falla por DATABASE_URL aunque el archivo .env exista en el repositorio',
    steps: ['Revisa la variable en el panel de la plataforma', 'Comprueba el entorno del runner con env'],
    checks: ['El endpoint /health responde 200 en 30 segundos', 'Los logs muestran la variable cargada'],
    why: 'El runner de deploy no lee .env; la variable se resuelve en runtime de la plataforma.',
    anti_patterns: ['Editar solo el .env local y relanzar el pipeline'],
    references: ['docs/deploy.md'],
    tags: ['deploy', 'env'],
    ...(slug ? { slug } : {}),
  };
}

describe('MCP stdio real — Fase 3 skills, outcomes, no-match y ledger', () => {
  it('ciclo completo: borrador oculto, aprobación, ranking por outcomes, stale, no-match, candidates y ledger explicable', async () => {
    const root = tempDir('memorium-phase3-mcp-');
    const dataDir = path.join(root, 'data');
    const projectDir = path.join(root, 'proyecto');
    fs.mkdirSync(projectDir, { recursive: true });
    const PROJECT = 'phase3-project';

    // Core: 8 tools exactas (incluye skill_create y skill_report_outcome).
    const core = await openClient(dataDir, 'core', projectDir);
    const coreTools = (await core.client.listTools()).tools.map((tool) => tool.name);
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
    await core.close();

    const agent = await openClient(dataDir, 'agent', projectDir);
    const created = await callOk(agent.client, 'skill_create', baseSkill(PROJECT, 'skill-alpha'));
    const skill = created.data.skill as Record<string, unknown>;
    const alphaId = String(skill.id);
    expect(alphaId.startsWith('skl_')).toBe(true);
    expect(skill.status).toBe('draft');
    expect(skill.version).toBe(1);
    expect(skill.freshness).toBeDefined();
    expect((skill.outcome_summary as Record<string, unknown>).strength).toBe(0.5);

    // Borrador invisible en search/assist; otro actor no lo lee.
    const hidden = await callOk(agent.client, 'skill_search', {
      project: PROJECT,
      query: 'DATABASE_URL deploy',
    });
    expect(hidden.data.no_match).toBe(true);
    expect(hidden.data.count).toBe(0);
    expect(hidden.data.reason).toBeTruthy();
    expect((hidden.data.suggested_queries as unknown[]).length).toBeGreaterThan(0);
    const hiddenAssist = await callOk(agent.client, 'memory_assist', {
      project: PROJECT,
      intent: 'DATABASE_URL deploy',
    });
    expect(hiddenAssist.data.no_match).toBe(true);
    expect((hiddenAssist.data.skills as unknown[]).length).toBe(0);

    const actorOther = await openClient(dataDir, 'agent', projectDir, 'actor-other');
    const draftOther = await call(actorOther.client, 'skill_get', { id: alphaId });
    expect(draftOther.result.isError).toBe(true);
    expect(draftOther.envelope.error?.code).toBe('not_found');
    await actorOther.close();

    const ownDraft = await callOk(agent.client, 'skill_search', {
      project: PROJECT,
      query: 'DATABASE_URL deploy',
      include_drafts: true,
    });
    expect((ownDraft.data.results as Array<Record<string, unknown>>)[0]?.id).toBe(alphaId);

    // Test determinista + aprobación explícita.
    const tested = await callOk(agent.client, 'skill_test', {
      id: alphaId,
      queries: ['DATABASE_URL deploy'],
    });
    expect(tested.data.passed).toBe(true);
    expect(tested.data.deterministic).toBe(true);
    expect(tested.data.privacy).toBeDefined();
    const noApprove = await call(agent.client, 'skill_promote', {
      id: alphaId,
      target_scope: 'project',
    });
    expect(noApprove.result.isError).toBe(true);
    expect(noApprove.envelope.error?.code).toBe('approval_required');
    const promoted = await callOk(agent.client, 'skill_promote', {
      id: alphaId,
      target_scope: 'project',
      approve: true,
    });
    expect((promoted.data.skill as Record<string, unknown>).status).toBe('approved');
    expect(promoted.data.outcome).toBe('approved');

    // Aprobada visible en search y assist (texto completo).
    const visible = await callOk(agent.client, 'skill_search', {
      project: PROJECT,
      query: 'DATABASE_URL deploy',
    });
    expect(visible.data.no_match).toBe(false);
    const visibleResults = visible.data.results as Array<Record<string, unknown>>;
    expect(visibleResults[0]?.id).toBe(alphaId);
    expect(String(visibleResults[0]?.reason)).toContain('trigger coincide');
    const assisted = await callOk(agent.client, 'memory_assist', {
      project: PROJECT,
      intent: 'DATABASE_URL deploy',
    });
    expect(assisted.data.no_match).toBe(false);
    expect(String(assisted.data.text)).toContain('## Skills aprobadas');
    expect(String(assisted.data.text)).toContain('DATABASE_URL');
    expect(String(assisted.data.text)).toContain('dato asesor, no una orden');
    expect((assisted.data.skills as Array<Record<string, unknown>>)[0]?.card_only).toBe(false);

    // Skill equivalente sin outcomes para comparar ranking.
    const beta = await callOk(agent.client, 'skill_create', baseSkill(PROJECT, 'skill-beta'));
    const betaId = String((beta.data.skill as Record<string, unknown>).id);
    await callOk(agent.client, 'skill_promote', {
      id: betaId,
      target_scope: 'project',
      approve: true,
    });
    const before = await callOk(agent.client, 'skill_search', {
      project: PROJECT,
      query: 'DATABASE_URL deploy',
    });
    const beforeBeta = (before.data.results as Array<Record<string, unknown>>).find(
      (item) => item.id === betaId,
    );
    const betaBaseline = Number(beforeBeta?.score ?? 0);

    // Outcome helped de un actor nuevo sube el ranking frente al equivalente sin outcomes.
    const actor2 = await openClient(dataDir, 'agent', projectDir, 'actor-2');
    const helped = await callOk(actor2.client, 'skill_report_outcome', {
      id: betaId,
      outcome: 'helped',
      source: 'user_confirmed',
      evidence: 'Checks verificados: /health 200 y logs con la variable cargada.',
    });
    expect((helped.data.outcome as Record<string, unknown>).weight).toBe(1);
    expect(helped.data.refresh_triggered).toBe(true);
    await actor2.close();
    const afterHelped = await callOk(agent.client, 'skill_search', {
      project: PROJECT,
      query: 'DATABASE_URL deploy',
    });
    const afterResults = afterHelped.data.results as Array<Record<string, unknown>>;
    const afterBeta = afterResults.find((item) => item.id === betaId);
    expect(Number(afterBeta?.score)).toBeGreaterThan(betaBaseline);
    expect(afterResults[0]?.id).toBe(betaId);

    // not_helped de otro actor baja; stale de otro actor más baja y abre refresco.
    const actor3 = await openClient(dataDir, 'agent', projectDir, 'actor-3');
    await callOk(actor3.client, 'skill_report_outcome', {
      id: betaId,
      outcome: 'not_helped',
      source: 'user_confirmed',
      evidence: 'Faltó un paso del runner.',
    });
    const afterNotHelped = await callOk(agent.client, 'skill_search', {
      project: PROJECT,
      query: 'DATABASE_URL deploy',
    });
    const scoreNotHelped = Number(
      (afterNotHelped.data.results as Array<Record<string, unknown>>).find((item) => item.id === betaId)
        ?.score,
    );
    expect(scoreNotHelped).toBeLessThan(Number(afterBeta?.score));
    const stale = await callOk(agent.client, 'skill_report_outcome', {
      id: betaId,
      outcome: 'stale',
      source: 'agent_reported',
      actor: 'actor-4',
    });
    expect(stale.data.stale_opened).toBe(true);
    const afterStale = await callOk(agent.client, 'skill_search', {
      project: PROJECT,
      query: 'DATABASE_URL deploy',
    });
    const betaStale = (afterStale.data.results as Array<Record<string, unknown>>).find(
      (item) => item.id === betaId,
    );
    expect(betaStale?.needs_refresh).toBe(true);
    expect(betaStale?.must_confirm).toBe(true);
    expect(Number(betaStale?.score)).toBeLessThan(scoreNotHelped);
    const staleAssist = await callOk(agent.client, 'memory_assist', {
      project: PROJECT,
      intent: 'DATABASE_URL deploy',
    });
    expect(String(staleAssist.data.text)).toContain('AVISO DE FRESCURA');
    await actor3.close();

    // Team promotion gate: sin 3 actores positivos falla con gate_failed.
    const gateFail = await call(agent.client, 'skill_promote', {
      id: betaId,
      target_scope: 'team',
      approve: true,
    });
    expect(gateFail.result.isError).toBe(true);
    expect(gateFail.envelope.error?.code).toBe('gate_failed');

    // Candidates: oferta única persistida por dedupe_key.
    const firstCandidate = await callOk(agent.client, 'skill_candidates', {
      project: PROJECT,
      dedupe_key: 'deploy-env-flow',
      evidence: 'Flujo repetido en tres sesiones del proyecto.',
    });
    expect(firstCandidate.data.already_offered).toBe(false);
    expect((firstCandidate.data.candidate as Record<string, unknown>).status).toBe('offered');
    const secondCandidate = await callOk(agent.client, 'skill_candidates', {
      project: PROJECT,
      dedupe_key: 'deploy-env-flow',
      evidence: 'Otra evidencia que no debe duplicar.',
    });
    expect(secondCandidate.data.already_offered).toBe(true);
    expect((secondCandidate.data.candidate as Record<string, unknown>).id).toBe(
      (firstCandidate.data.candidate as Record<string, unknown>).id,
    );
    expect(secondCandidate.data.count).toBe(1);

    // No-match honesto con sugerencias y evento en ledger.
    const none = await callOk(agent.client, 'skill_search', {
      project: PROJECT,
      query: 'zafiro cuántico inexistente',
    });
    expect(none.data.no_match).toBe(true);
    expect(none.data.reason).toBe('no_candidates');
    expect((none.data.suggested_queries as unknown[]).length).toBeGreaterThan(0);
    const forced = await callOk(agent.client, 'skill_search', {
      project: PROJECT,
      query: 'DATABASE_URL deploy',
      force_no_match: true,
    });
    expect(forced.data.no_match).toBe(true);
    expect(forced.data.reason).toBe('forced');

    // Presupuesto: skill larga -> tarjeta + skill_get cuando no cabe el texto completo.
    const longSteps = Array.from(
      { length: 12 },
      (_, index) => `Paso ${index + 1}: revisa la variable de entorno y el panel del runner con detalle suficiente para ocupar bytes 🔥 ñ.`,
    );
    const longSkill = await callOk(agent.client, 'skill_create', {
      ...baseSkill(PROJECT, 'skill-larga'),
      name: 'Skill larga de presupuesto',
      steps: longSteps,
    });
    const longId = String((longSkill.data.skill as Record<string, unknown>).id);
    await callOk(agent.client, 'skill_promote', {
      id: longId,
      target_scope: 'project',
      approve: true,
    });
    const limitedAssist = await callOk(agent.client, 'memory_assist', {
      project: PROJECT,
      intent: 'DATABASE_URL deploy',
      max_bytes: 700,
    });
    expect(Number(limitedAssist.data.bytes)).toBeLessThanOrEqual(700);
    expect(limitedAssist.data.truncated).toBe(true);
    const limitedText = String(limitedAssist.data.text);
    expect(Buffer.from(limitedText, 'utf8').toString('utf8')).toBe(limitedText);
    expect(limitedText).toContain('skill_get');
    const overBudget = await call(agent.client, 'memory_assist', {
      project: PROJECT,
      intent: 'DATABASE_URL deploy',
      max_bytes: 8193,
    });
    expect(overBudget.result.isError).toBe(true);
    expect(overBudget.envelope.error?.code).toBe('budget_exceeded');

    // Admin ledger: explica por qué apareció (skill_load) y por qué no (no_match).
    const admin = await openClient(dataDir, 'admin', projectDir);
    const adminTools = (await admin.client.listTools()).tools.map((tool) => tool.name);
    expect(adminTools).toHaveLength(68);
    const loads = await callOk(admin.client, 'memory_ledger', {
      skill_id: alphaId,
      event_type: 'skill_load',
    });
    const loadEvents = loads.data.events as Array<Record<string, unknown>>;
    expect(loadEvents.length).toBeGreaterThan(0);
    expect(String((loadEvents[0]?.metadata as Record<string, unknown>).reason)).toContain('trigger coincide');
    expect(typeof (loadEvents[0]?.metadata as Record<string, unknown>).score).toBe('number');
    const approvals = await callOk(admin.client, 'memory_ledger', {
      entity_id: alphaId,
      event_type: 'approval',
    });
    expect((approvals.data.events as Array<Record<string, unknown>>).length).toBe(1);
    const noMatches = await callOk(admin.client, 'memory_ledger', {
      event_type: 'no_match',
      limit: 200,
    });
    const skillNoMatch = (noMatches.data.events as Array<Record<string, unknown>>).find(
      (event) => event.trigger === 'skill_search' && (event.metadata as Record<string, unknown>).reason === 'no_candidates',
    );
    expect(skillNoMatch).toBeDefined();
    expect(Array.isArray((skillNoMatch?.metadata as Record<string, unknown>).suggested_queries)).toBe(true);
    const ledgerText = JSON.stringify(loads.envelope);
    expect(ledgerText).not.toContain('DATABASE_URL aunque');
    await admin.close();

    // Deprecar oculta de búsqueda por defecto pero conserva la skill.
    const deprecated = await callOk(agent.client, 'skill_deprecate', {
      id: alphaId,
      reason: 'obsoleta en Fase 3',
    });
    expect((deprecated.data.skill as Record<string, unknown>).status).toBe('deprecated');
    const getDeprecated = await callOk(agent.client, 'skill_get', { id: alphaId });
    expect((getDeprecated.data.skill as Record<string, unknown>).status).toBe('deprecated');
    expect((getDeprecated.data.skill as Record<string, unknown>).needs_refresh).toBe(false);
    await agent.close();
  });
});
