import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  extractPassiveHandback,
  GovernanceService,
  MemoryService,
  newId,
  recordStuckSignal,
  resetStuckState,
  SqliteDatabase,
  SqliteRepository,
  stuckStateSummary,
} from '@memorium/core';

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

function createClock(start = '2026-12-27T09:00:00.000Z') {
  let ms = Date.parse(start);
  return {
    now: () => new Date(ms),
    advance(days: number) {
      ms += days * 86_400_000;
    },
  };
}

function createHarness(prefix: string, extra: Record<string, unknown> = {}) {
  const root = tempDir(prefix);
  const dataDir = path.join(root, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  const clock = createClock();
  const db = new SqliteDatabase(path.join(dataDir, 'memorium.db'));
  const repo = new SqliteRepository(db);
  const service = new MemoryService({
    repository: repo,
    cwd: root,
    dataDir,
    env: {},
    now: clock.now,
    ...extra,
  });
  const close = () => db.close();
  cleanups.push(close);
  return { root, dataDir, clock, db, repo, service, close };
}

async function startEmbeddingMock() {
  const requests: string[] = [];
  const vectorOf = (text: string): number[] => {
    const lower = text.toLowerCase();
    const v = [0.01, 0.01, 0.01, 0.01];
    if (/(deploy|despliegue|release|rollout|production|produccion)/.test(lower)) v[0] = 1;
    if (/(login|session|sesion|sign in|credential|auth)/.test(lower)) v[1] = 1;
    if (/(sqlite|database|migra|schema|esquema)/.test(lower)) v[2] = 1;
    if (/(obsidian|vault|boveda)/.test(lower)) v[3] = 1;
    return v;
  };
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => {
      body += String(chunk);
    });
    req.on('end', () => {
      const parsed = JSON.parse(body || '{}') as { input?: string };
      const input = String(parsed.input ?? '');
      requests.push(input);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ data: [{ embedding: vectorOf(input) }] }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as { port: number };
  cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  return { url: `http://127.0.0.1:${address.port}/v1`, requests };
}

describe('Fase 5 — contextos, reglas y journal', () => {
  it('versiona contextos, respeta presupuesto y los carga en assist; shared queda draft hasta aprobar', async () => {
    const h = createHarness('memorium-p5-ctx-');
    const PROJECT = 'ctx-demo';
    const saved = h.service.projectContextSave({
      project: PROJECT,
      name: 'Bundle principal',
      goals: ['Objetivo uno'],
      conventions: ['Convención uno'],
      constraints: ['Restricción uno'],
      references: ['docs/quickstart.md'],
    });
    expect(saved.outcome).toBe('created');
    expect(saved.approval_required).toBe(false);
    expect(saved.context.status).toBe('approved');
    expect(saved.context.version).toBe(1);

    const v2 = h.service.projectContextSave({
      project: PROJECT,
      goals: ['Objetivo uno', 'Objetivo dos'],
      conventions: ['Convención dos'],
      expectedVersion: 1,
    });
    expect(v2.context.version).toBe(2);
    expect(v2.context.goals).toEqual(['Objetivo uno', 'Objetivo dos']);
    expect(v2.context.references).toEqual(['docs/quickstart.md']);

    const fetched = h.service.projectContextGet({ project: PROJECT, history: true });
    expect(fetched.context?.version).toBe(2);
    expect(fetched.history?.count).toBeGreaterThanOrEqual(2);

    const assisted = await h.service.assistAsync({ project: PROJECT, intent: 'deploy', budgetBytes: 900 });
    expect(assisted.project_context?.id).toBe(saved.context.id);
    expect(assisted.bytes).toBeLessThanOrEqual(900);
    expect(assisted.text).toContain('Objetivo dos');

    h.service.updateSettings({ project_context_max_bytes: 256 });
    expect(() =>
      h.service.projectContextSave({ project: PROJECT, constraints: ['x'.repeat(400)] }),
    ).toThrowError(/budget/i);

    // Secreto redactado antes de guardar y nunca presente en el bundle.
    h.service.updateSettings({ project_context_max_bytes: 4096 });
    const syntheticKey = ['s', 'k', '-', '1234567890abcdefghijklmnop'].join('');
    const redacted = h.service.projectContextSave({
      project: PROJECT,
      goals: [`Contacto <private>no visible</private> y clave ${syntheticKey}`],
    });
    expect(redacted.redaction.private_tags_removed).toBeGreaterThan(0);
    expect(redacted.redaction.secrets_redacted).toBeGreaterThan(0);
    expect(JSON.stringify(redacted.context)).not.toContain('no visible');
    expect(JSON.stringify(redacted.context)).not.toContain('sk-1234567890');

    // Ámbito compartido: nace draft y no se carga hasta aprobación.
    const gov = new GovernanceService({ repository: h.repo, localAdmin: true, dataDir: h.dataDir, now: h.clock.now });
    const ws = gov.createWorkspace({ slug: 'ctx-team', name: 'Ctx Team', kind: 'team', ownerKey: 'owner', bootstrap: false });
    const token = gov.createToken({ actorKey: 'owner', role: 'owner', workspaceRef: 'ctx-team' }).token;
    const auth = new GovernanceService({ repository: h.repo, auth: gov.authenticateToken(token), dataDir: h.dataDir }).authContext as never;
    const shared = new MemoryService({
      repository: h.repo,
      workspaceId: ws.workspace.id as string,
      actorId: (auth as { actor: { id: string } }).actor.id,
      sharedTransport: true,
      strictPrivacy: true,
      cwd: h.root,
      dataDir: h.dataDir,
      env: {},
      now: h.clock.now,
    });
    const draft = shared.projectContextSave({ project: 'shared', goals: ['Objetivo compartido'] });
    expect(draft.context.status).toBe('draft');
    expect(draft.approval_required).toBe(true);
    expect((await shared.assistAsync({ project: 'shared' })).project_context).toBeNull();
    const approverGov = new GovernanceService({
      repository: h.repo,
      auth: auth as never,
      dataDir: h.dataDir,
      now: h.clock.now,
    });
    approverGov.decideApproval({ id: draft.approval_id as string, decision: 'approve', reason: 'ok' });
    const after = await shared.assistAsync({ project: 'shared' });
    expect(after.project_context?.goals).toEqual(['Objetivo compartido']);
  });

  it('evalúa reglas aprobadas por prioridad, empate→ask, refresh y journal explicable sin contenido', () => {
    const h = createHarness('memorium-p5-rules-');
    const PROJECT = 'rules-unit';
    const ask = h.service.decisionRuleCreate({
      project: PROJECT,
      ifText: 'fallo de deploy en producción',
      thenText: 'Pregunta al usuario antes de continuar',
      action: 'ask',
      priority: 30,
    }).rule;
    h.service.decisionRuleCreate({
      project: PROJECT,
      ifText: 'fallo de deploy en producción',
      thenText: 'Aplica rollback',
      action: 'apply',
      priority: 10,
    });
    const refresh = h.service.decisionRuleCreate({
      project: PROJECT,
      ifText: 'migración pendiente',
      thenText: 'Revisa el esquema antes de aplicar',
      action: 'refresh',
      priority: 5,
    }).rule;
    h.service.decisionRuleCreate({
      project: PROJECT,
      ifText: 'dato ambiguo',
      thenText: 'Pregunta cuál usar',
      action: 'ask',
      priority: 7,
    });
    h.service.decisionRuleCreate({
      project: PROJECT,
      ifText: 'dato ambiguo',
      thenText: 'Aplica valor por defecto',
      action: 'apply',
      priority: 7,
    });

    const askEval = h.service.decisionEvaluate({ project: PROJECT, situation: 'hay fallo de deploy en producción' });
    expect(askEval.action).toBe('ask');
    expect(askEval.rule?.id).toBe(ask.id);
    expect(askEval.question).toContain('Pregunta');

    const refreshEval = h.service.decisionEvaluate({ project: PROJECT, situation: 'migración pendiente sin revisar' });
    expect(refreshEval.action).toBe('refresh');
    expect(refreshEval.must_review).toBe(true);
    expect(refreshEval.rule?.id).toBe(refresh.id);

    const tie = h.service.decisionEvaluate({ project: PROJECT, situation: 'dato ambiguo detectado' });
    expect(tie.action).toBe('ask');
    expect(tie.outcome).toBe('tie');
    expect(tie.reason).toBe('priority_tie');
    expect(tie.candidates).toHaveLength(2);

    const draft = h.service.decisionRuleCreate({
      project: PROJECT,
      ifText: 'borrador aislado',
      thenText: 'No aplicar',
      action: 'apply',
      priority: 100,
    }).rule;
    h.repo.updateDecisionRule({ ...h.repo.getDecisionRule(h.service.workspaceId, draft.id)!, status: 'draft' });
    const ignored = h.service.decisionEvaluate({ project: PROJECT, situation: 'borrador aislado' });
    expect(ignored.action).toBe('none');
    expect(ignored.outcome).toBe('no_match');

    const journal = h.service.decisionJournal({ limit: 20 });
    expect(journal.count).toBeGreaterThanOrEqual(4);
    expect(JSON.stringify(journal.events)).not.toContain('fallo de deploy');
    expect(journal.events.every((event) => event.situation_hash.length === 64)).toBe(true);
    expect(h.service.ledger({ eventType: 'decision_evaluate' }).count).toBeGreaterThanOrEqual(4);

    // La deprecación retira la regla de evaluación.
    const decided = h.service.decisionRuleDecide(ask.id, { decision: 'deprecate', reason: 'obsoleta' });
    expect(decided.status).toBe('deprecated');
    const after = h.service.decisionEvaluate({ project: PROJECT, situation: 'fallo de deploy en producción' });
    expect(after.rule?.id).not.toBe(ask.id);
  });
});

describe('Fase 5 — conflictos, juicio, anotaciones y consolidación', () => {
  it('detecta candidatos al guardar, juzga, suprime not_conflict y anota conflictos juzgados', () => {
    const h = createHarness('memorium-p5-conf-');
    const PROJECT = 'conf-unit';
    const a = h.service.save({
      project: PROJECT,
      title: 'Ventana de mantenimiento sábado',
      content: 'mantenimiento programado el sábado de 02:00 a 04:00 UTC',
      type: 'policy',
      scope: 'project',
      topicKey: 'ops/ventana-sabado',
    });
    const b = h.service.save({
      project: PROJECT,
      title: 'Ventana de mantenimiento domingo',
      content: 'mantenimiento programado el domingo de 02:00 a 05:00 UTC',
      type: 'policy',
      scope: 'project',
      topicKey: 'ops/ventana-domingo',
    });
    expect(b.candidates.length).toBeGreaterThan(0);
    const candidate = b.candidates.find((item) => item.observation_id === a.observation.id);
    expect(candidate?.judgment_id).toMatch(/^jdg_/);

    const notConflict = h.service.judge({
      judgmentId: candidate!.judgment_id,
      relation: 'not_conflict',
      confidence: 0.92,
      reason: 'Ventanas distintas e intencionales',
    });
    expect(notConflict.suppressed_future_candidates).toBe(true);
    expect(h.service.listConflicts({ project: PROJECT }).relations).toHaveLength(0);

    const updatedA = h.service.save({
      project: PROJECT,
      title: 'Ventana de mantenimiento sábado',
      content: 'mantenimiento programado el sábado de 02:00 a 04:00 UTC v2',
      type: 'policy',
      scope: 'project',
      topicKey: 'ops/ventana-sabado',
    });
    expect(updatedA.outcome).toBe('updated');
    expect(updatedA.candidates.some((item) => item.observation_id === b.observation.id)).toBe(false);

    const low = h.service.judge({
      judgmentId: candidate!.judgment_id,
      relation: 'related',
      confidence: 0.4,
      reason: 'duda',
    });
    expect(low.must_confirm).toBe(true);
    expect(low.guidance).toBeTruthy();

    const conflict = h.service.judge({
      sourceId: a.observation.id,
      targetId: b.observation.id,
      relation: 'conflicts_with',
      confidence: 0.95,
      reason: 'Se solapan en la guardia',
    });
    expect(conflict.relation.status).toBe('judged');
    const search = h.service.search({ query: 'mantenimiento programado ventana', project: PROJECT });
    const hit = search.results.find((item) => item.id === a.observation.id);
    expect(hit?.annotations.conflicts).toContain(b.observation.id);
    expect(hit?.annotations.conflict).toContain('contested by');
    expect(h.service.listConflicts({ project: PROJECT }).judged_conflicts).toBe(1);
    const detail = h.service.getObservation(a.observation.id);
    expect(detail.relations.some((relation) => relation.relation === 'conflicts_with')).toBe(true);
  });

  it('consolida con preview/fingerprint, no escribe con fingerprint u owner caducado', () => {
    const h = createHarness('memorium-p5-cons-');
    const PROJECT = 'cons-unit';
    const source = h.service.save({
      project: PROJECT,
      title: 'Runbook antiguo',
      content: 'runbook deploy manual con pasos largos',
      type: 'pattern',
      scope: 'project',
    });
    const target = h.service.save({
      project: PROJECT,
      title: 'Runbook nuevo',
      content: 'runbook deploy automatizado con pasos cortos',
      type: 'pattern',
      scope: 'project',
    });
    const preview = h.service.consolidate({
      sourceId: source.observation.id,
      targetId: target.observation.id,
      tags: ['runbook'],
      reason: 'unificar',
    });
    expect(preview.wrote).toBe(false);
    expect(preview.fingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect(h.service.getObservation(target.observation.id).observation.revision_count).toBe(1);

    const confirmed = h.service.consolidate({
      sourceId: source.observation.id,
      targetId: target.observation.id,
      tags: ['runbook'],
      reason: 'unificar',
      confirm: true,
      fingerprint: preview.fingerprint,
    });
    expect(confirmed.wrote).toBe(true);
    expect(confirmed.source?.status).toBe('archived');
    expect(confirmed.target?.tags).toContain('runbook');
    const search = h.service.search({ query: 'Runbook nuevo', project: PROJECT });
    const hit = search.results.find((item) => item.id === target.observation.id);
    expect(hit?.annotations.supersedes).toContain(source.observation.id);

    // Revisión cambiada tras preview -> nueva preview, no escribe.
    const s2 = h.service.save({ project: PROJECT, title: 'Config vieja A', content: 'configuración antigua uno', type: 'config', scope: 'project' });
    const t2 = h.service.save({ project: PROJECT, title: 'Config nueva B', content: 'configuración nueva dos', type: 'config', scope: 'project' });
    const preview2 = h.service.consolidate({ sourceId: s2.observation.id, targetId: t2.observation.id });
    h.service.updateObservation(t2.observation.id, { content: 'configuración nueva dos v2' });
    const before = h.service.getObservation(t2.observation.id).observation;
    const stale = h.service.consolidate({
      sourceId: s2.observation.id,
      targetId: t2.observation.id,
      confirm: true,
      fingerprint: preview2.fingerprint,
    });
    expect(stale.stale).toBe(true);
    expect(stale.wrote).toBe(false);
    expect(stale.fingerprint).not.toBe(preview2.fingerprint);
    expect(h.service.getObservation(t2.observation.id).observation.revision_count).toBe(before.revision_count);

    // Owner cambiado -> no escribe.
    const preview3 = h.service.consolidate({
      sourceId: s2.observation.id,
      targetId: t2.observation.id,
      title: 'Config unificada',
    });
    const other = {
      id: newId('actor'),
      workspace_id: h.service.workspaceId,
      kind: 'user' as const,
      display_name: 'Otro',
      actor_key: 'otro',
      created_at: h.clock.now().toISOString(),
    };
    h.repo.insertActor(other);
    const row = h.repo.getObservation(h.service.workspaceId, s2.observation.id)!;
    h.repo.updateObservation({ ...row, author_id: other.id });
    const ownerChanged = h.service.consolidate({
      sourceId: s2.observation.id,
      targetId: t2.observation.id,
      title: 'Config unificada',
      confirm: true,
      fingerprint: preview3.fingerprint,
    });
    expect(ownerChanged.stale).toBe(true);
    expect(ownerChanged.wrote).toBe(false);
    expect(ownerChanged.reason).toMatch(/owner/i);
  });
});

describe('Fase 5 — búsqueda híbrida local opt-in', () => {
  it('desactivado por defecto (paridad), reindexa excluyendo private, mejora recall y cae a léxico', async () => {
    const mock = await startEmbeddingMock();
    const h = createHarness('memorium-p5-hybrid-');
    const PROJECT = 'hybrid-unit';
    h.service.save({ project: PROJECT, title: 'Política de despliegue', content: 'despliegue blue-green', type: 'decision', scope: 'project' });
    h.service.save({ project: PROJECT, title: 'Sesión usuario', content: 'login session cookie', type: 'discovery', scope: 'project' });
    h.service.save({ project: PROJECT, title: 'Esquema SQLite', content: 'database schema sqlite', type: 'architecture', scope: 'project' });
    h.service.save({ project: PROJECT, title: 'Privada', content: 'PRIVATE_UNIT_MARKER despliegue', type: 'discovery', scope: 'private' });

    const status0 = h.service.embeddingsStatus({ project: PROJECT });
    expect(status0.enabled).toBe(false);
    expect(status0.reason).toBe('disabled_by_default');
    const syncLex = h.service.search({ query: 'despliegue', project: PROJECT });
    const asyncLex = await h.service.searchAsync({ query: 'despliegue', project: PROJECT });
    expect(asyncLex).toEqual(syncLex);
    expect(asyncLex.embedding_mode).toBe('lexical');

    h.service.updateSettings({
      embedding_provider: 'openai-compatible',
      embedding_base_url: mock.url,
      embedding_model: 'mock-unit',
      hybrid_min_cosine: 0.72,
    });
    const reindex = await h.service.embeddingsReindex({ project: PROJECT });
    expect(reindex.failed).toBe(false);
    expect(reindex.skipped_private).toBe(1);
    expect(mock.requests.every((input) => !input.includes('PRIVATE_UNIT_MARKER'))).toBe(true);
    expect(h.service.embeddingsStatus({ project: PROJECT }).missing_vectors).toBe(0);

    const lexical = h.service.search({ query: 'release production rollout', project: PROJECT });
    expect(lexical.no_match).toBe(true);
    const hybrid = await h.service.searchAsync({ query: 'release production rollout', project: PROJECT });
    expect(hybrid.hybrid_used).toBe(true);
    expect(hybrid.embedding_mode).toBe('hybrid');
    expect(hybrid.results[0]?.title).toBe('Política de despliegue');
    expect(hybrid.results[0]?.score).toBeGreaterThan(0);
    const ledger = h.service.ledger({ eventType: 'search' });
    expect(ledger.events.some((event) => event.metadata.hybrid_used === true)).toBe(true);

    const assisted = await h.service.assistAsync({ project: PROJECT, intent: 'release production rollout', budgetBytes: 1024 });
    expect(assisted.observations.some((card) => card.title === 'Política de despliegue')).toBe(true);
    expect(assisted.bytes).toBeLessThanOrEqual(1024);

    // Provider caído -> fallback léxico con warning y sin pérdida.
    h.service.updateSettings({ embedding_base_url: 'http://127.0.0.1:1/v1', embedding_timeout_ms: 300 });
    const before = h.service.stats().counts.observations;
    const fallback = await h.service.searchAsync({ query: 'despliegue', project: PROJECT });
    expect(fallback.embedding_mode).toBe('lexical');
    expect(fallback.hybrid_used).toBe(false);
    expect(fallback.warnings.some((w) => w.code === 'embeddings_unavailable')).toBe(true);
    expect(fallback.results.some((item) => item.title === 'Política de despliegue')).toBe(true);
    expect(h.service.stats().counts.observations).toBe(before);
  });
});

describe('Fase 5 — Obsidian namespace, índice y writeback', () => {
  it('exporta idempotente, no toca fuera del namespace, preserva ediciones y limpia renombrados/borrados', () => {
    const h = createHarness('memorium-p5-obs-');
    const vault = path.join(h.root, 'vault');
    fs.mkdirSync(path.join(vault, '.obsidian'), { recursive: true });
    const outside = path.join(vault, 'fuera.md');
    fs.writeFileSync(outside, 'contenido humano intacto\n', 'utf8');
    const graph = path.join(vault, '.obsidian', 'graph.json');
    fs.writeFileSync(graph, '{"keep":true}\n', 'utf8');
    const PROJECT = 'obs-unit';
    const exported = h.service.save({
      project: PROJECT,
      title: 'Observación exportable',
      content: 'contenido de bóveda',
      type: 'decision',
      scope: 'project',
      topicKey: 'boveda/nota',
    });
    const toRename = h.service.save({ project: PROJECT, title: 'Renombrar nota', content: 'cambio de ruta', type: 'discovery', scope: 'project' });
    const toDelete = h.service.save({ project: PROJECT, title: 'Borrar nota', content: 'desaparece', type: 'discovery', scope: 'project' });
    h.service.save({ project: PROJECT, title: 'PRIVATE_OBS_TITLE', content: 'PRIVATE_OBS_BODY', type: 'discovery', scope: 'private' });

    const first = h.service.obsidianExport({ vaultPath: vault, project: PROJECT });
    expect(first.files_written).toBeGreaterThan(0);
    expect(fs.readFileSync(outside, 'utf8')).toBe('contenido humano intacto\n');
    expect(fs.readFileSync(graph, 'utf8')).toBe('{"keep":true}\n');
    expect(fs.existsSync(path.join(vault, 'memorium', 'graph-config.json'))).toBe(true);
    const namespace = path.join(vault, 'memorium');
    const all = fs
      .readdirSync(namespace, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
      .map((entry) => fs.readFileSync(path.join(entry.parentPath ?? namespace, entry.name), 'utf8'))
      .join('\n');
    expect(all).not.toContain('PRIVATE_OBS_TITLE');
    expect(all).not.toContain('PRIVATE_OBS_BODY');
    expect(all).toContain('[[hubs/collections/observations|Observaciones]]');

    const second = h.service.obsidianExport({ vaultPath: vault, project: PROJECT });
    expect(second.files_written).toBe(0);
    expect(second.files_updated).toBe(0);
    expect(second.files_unchanged).toBeGreaterThan(0);

    const statePath = path.join(namespace, '.sync-state.json');
    const state = JSON.parse(fs.readFileSync(statePath, 'utf8')) as { entries: Record<string, { id: string }> };
    const relFor = (id: string) => Object.keys(state.entries).find((key) => state.entries[key]?.id === id);
    const relExported = relFor(exported.observation.id)!;
    const relRename = relFor(toRename.observation.id)!;
    const relDelete = relFor(toDelete.observation.id)!;
    const noteFile = path.join(namespace, relExported);
    fs.appendFileSync(noteFile, '\nEDICION_HUMANA\n', 'utf8');
    const edited = fs.readFileSync(noteFile, 'utf8');
    h.service.updateObservation(exported.observation.id, { content: 'nuevo contenido en Memorium' });
    h.service.updateObservation(toRename.observation.id, { topicKey: 'boveda/renombrada' });
    h.service.deleteObservation(toDelete.observation.id);
    const third = h.service.obsidianExport({ vaultPath: vault, project: PROJECT });
    expect(fs.readFileSync(noteFile, 'utf8')).toBe(edited);
    expect(third.skipped_human_edited).toContain(relExported);
    expect(fs.existsSync(path.join(namespace, relRename))).toBe(false);
    expect(fs.existsSync(path.join(namespace, relDelete))).toBe(false);
    expect(third.files_deleted).toBeGreaterThanOrEqual(2);
    expect(fs.readFileSync(outside, 'utf8')).toBe('contenido humano intacto\n');

    const graphConfigPath = path.join(namespace, 'graph-config.json');
    fs.writeFileSync(graphConfigPath, '{"custom":1}\n', 'utf8');
    h.service.obsidianExport({ vaultPath: vault, project: PROJECT, graphConfig: 'preserve' });
    expect(fs.readFileSync(graphConfigPath, 'utf8')).toBe('{"custom":1}\n');
    const forced = h.service.obsidianExport({ vaultPath: vault, project: PROJECT, graphConfig: 'force' });
    expect(forced.graph_config_path).toBe(graphConfigPath);
    expect(fs.readFileSync(graphConfigPath, 'utf8')).toContain('memorium.graph-config.v1');
    fs.writeFileSync(graphConfigPath, '{"skip":1}\n', 'utf8');
    const skipped = h.service.obsidianExport({ vaultPath: vault, project: PROJECT, graphConfig: 'skip' });
    expect(skipped.graph_config_path).toBeNull();
    expect(fs.readFileSync(graphConfigPath, 'utf8')).toBe('{"skip":1}\n');
    expect(fs.readFileSync(graph, 'utf8')).toBe('{"keep":true}\n');
  });

  it('indexa la bóveda en solo lectura con citas/exclusiones y writeback encola revisión sin sobrescribir', () => {
    const h = createHarness('memorium-p5-obs2-');
    const vault = path.join(h.root, 'vault');
    fs.mkdirSync(path.join(vault, 'notas'), { recursive: true });
    fs.mkdirSync(path.join(vault, '.obsidian'), { recursive: true });
    fs.mkdirSync(path.join(vault, 'privado'), { recursive: true });
    fs.mkdirSync(path.join(vault, 'memorium'), { recursive: true });
    const alpha = path.join(vault, 'notas', 'alpha.md');
    fs.writeFileSync(alpha, '---\ntitle: Alpha\n---\n# Sección Uno\nTexto sobre despliegue.\n[[notas/beta|Beta]]\n# Otra\nMás texto.\n', 'utf8');
    fs.writeFileSync(path.join(vault, 'notas', 'privada.md'), '---\nprivate: true\n---\n# Privada\nOculta.\n', 'utf8');
    fs.writeFileSync(path.join(vault, 'notas', 'grande.md'), `# Grande\n${'x'.repeat(1000)}\n`, 'utf8');
    fs.writeFileSync(path.join(vault, '.obsidian', 'oculta.md'), '# Oculto\n', 'utf8');
    fs.writeFileSync(path.join(vault, 'privado', 'excluida.md'), '# Excluida\n', 'utf8');
    fs.writeFileSync(path.join(vault, 'memorium', 'export.md'), '# Export\n', 'utf8');
    const before = fs.readFileSync(alpha, 'utf8');

    const indexed = h.service.obsidianIndex({
      vaultPath: vault,
      includeGlobs: ['notas/**/*.md', 'privado/**/*.md', '.obsidian/**/*.md', 'memorium/**/*.md'],
      excludeGlobs: ['.obsidian/**', 'privado/**', 'memorium/**'],
      maxFileBytes: 500,
    });
    expect(indexed.entries).toBe(1);
    expect(indexed.citations).toContain('vault://notas/alpha.md#seccion-uno');
    expect(indexed.excluded).toBeGreaterThanOrEqual(4);
    expect(indexed.skipped_details.some((item) => item.path === 'notas/grande.md' && item.reason === 'too_large')).toBe(true);
    const search = h.service.obsidianSearch({ query: 'despliegue' });
    expect(search.count).toBe(1);
    expect(search.results[0]?.citation).toMatch(/^vault:\/\/notas\/alpha\.md#/);
    expect(fs.readFileSync(alpha, 'utf8')).toBe(before);
    const again = h.service.obsidianIndex({
      vaultPath: vault,
      includeGlobs: ['notas/**/*.md', 'privado/**/*.md', '.obsidian/**/*.md', 'memorium/**/*.md'],
      excludeGlobs: ['.obsidian/**', 'privado/**', 'memorium/**'],
      maxFileBytes: 500,
    });
    expect(again.indexed).toBe(0);
    expect(again.unchanged).toBe(1);
    expect(again.removed).toBe(0);

    // Writeback: nota gestionada editada -> borrador en revisión, nota intacta.
    const PROJECT = 'obs-wb';
    const saved = h.service.save({ project: PROJECT, title: 'Nota gestionada', content: 'contenido original', type: 'discovery', scope: 'project', topicKey: 'wb/nota' });
    h.service.obsidianExport({ vaultPath: vault, project: PROJECT });
    const state = JSON.parse(fs.readFileSync(path.join(vault, 'memorium', '.sync-state.json'), 'utf8')) as { entries: Record<string, { id: string }> };
    const rel = Object.keys(state.entries).find((key) => state.entries[key]?.id === saved.observation.id)!;
    const notePath = path.join(vault, 'memorium', rel);
    fs.appendFileSync(notePath, '\nCambio humano en Obsidian\n', 'utf8');
    const edited = fs.readFileSync(notePath, 'utf8');
    const wb = h.service.obsidianWriteback({ vaultPath: vault, notePath: rel, reason: 'edición' });
    expect(wb.status).toBe('pending_review');
    expect(wb.wrote_note).toBe(false);
    expect(fs.readFileSync(notePath, 'utf8')).toBe(edited);
    const after = h.service.getObservation(saved.observation.id, { history: true });
    expect(after.observation.status).toBe('draft');
    expect(after.observation.revision_count).toBeGreaterThanOrEqual(2);
    expect(after.history?.versions.length).toBeGreaterThanOrEqual(1);
    expect(after.observation.content).toContain('Cambio humano en Obsidian');
    expect(wb.approval_id).toBeTruthy();

    // Nota no gestionada -> ignorada; path traversal -> rechazado; archivo ajeno intacto.
    const unmanaged = path.join(vault, 'memorium', 'no-gestionada.md');
    fs.writeFileSync(unmanaged, '# Humana\n', 'utf8');
    expect(h.service.obsidianWriteback({ vaultPath: vault, notePath: 'no-gestionada.md' }).status).toBe('ignored');
    expect(() => h.service.obsidianWriteback({ vaultPath: vault, notePath: '../fuera.md' })).toThrow();
    expect(fs.existsSync(path.join(vault, 'fuera.md'))).toBe(false);

    // Symlink si el SO permite crearlo: nunca se escribe a través de él.
    const outsideFile = path.join(h.root, 'symlink-target.md');
    fs.writeFileSync(outsideFile, 'target intacto\n', 'utf8');
    const linkPath = path.join(vault, 'memorium', 'escape.md');
    let symlinkCreated = false;
    try {
      fs.symlinkSync(outsideFile, linkPath);
      symlinkCreated = true;
    } catch {
      // Windows sin privilegio de symlink: se omite esta frontera concreta.
    }
    if (symlinkCreated) {
      const beforeTarget = fs.readFileSync(outsideFile, 'utf8');
      expect(() => h.service.obsidianWriteback({ vaultPath: vault, notePath: 'escape.md' })).toThrow();
      expect(fs.readFileSync(outsideFile, 'utf8')).toBe(beforeTarget);
    }
  });
});

describe('Fase 5 — señal local de atascado y captura pasiva', () => {
  it('detecta repetición/fallos, oferta una sola vez por episodio y no guarda args crudos', () => {
    const dataDir = tempDir('memorium-p5-stuck-');
    const now = '2026-12-27T14:00:00.000Z';
    const base = {
      dataDir,
      host: 'claude-code',
      sessionId: 's1',
      toolName: 'read_file',
      argsHash: 'abc123',
      now,
      repeatThreshold: 3,
      failureThreshold: 5,
    };
    expect(recordStuckSignal({ ...base, failed: true }).stuck).toBe(false);
    expect(recordStuckSignal({ ...base, failed: true }).stuck).toBe(false);
    const third = recordStuckSignal({ ...base, failed: true });
    expect(third.stuck).toBe(true);
    expect(third.should_offer).toBe(true);
    expect(third.candidate_dedupe_key).toMatch(/^stuck:/);
    const fourth = recordStuckSignal({ ...base, failed: true });
    expect(fourth.should_offer).toBe(false);
    expect(fourth.already_offered).toBe(true);
    const state = fs.readFileSync(path.join(dataDir, 'hook-stuck-state.json'), 'utf8');
    expect(state).not.toContain('raw_tool_input');
    expect(stuckStateSummary(dataDir).sessions).toBe(1);
    resetStuckState(dataDir);
    expect(stuckStateSummary(dataDir).sessions).toBe(0);

    expect(extractPassiveHandback({ handback: '   ' }, 2048)).toBeNull();
    const fromOutput = extractPassiveHandback(
      { output: '## Key Learnings:\n- Uno\n- Dos\n## Otra\nignorar' },
      2048,
    );
    expect(fromOutput?.source).toBe('key_learnings');
    expect(fromOutput?.text).toContain('Uno');
    expect(fromOutput?.text).not.toContain('ignorar');
    const long = extractPassiveHandback({ handback: 'z'.repeat(5000) }, 256);
    expect(long?.bytes).toBeLessThanOrEqual(256);
  });
});
