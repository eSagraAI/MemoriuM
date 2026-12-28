import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  MemoryService,
  SqliteDatabase,
  SqliteRepository,
  computeSkillBreakEven,
  extractDecisionSections,
  estimateTokensFromBytes,
} from '@memorium/core';

const CLI_PATH = fileURLToPath(new URL('../packages/cli/dist/index.js', import.meta.url));
const NOW = () => new Date('2026-12-27T12:00:00.000Z');
const cleanups: Array<() => void> = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    try {
      cleanup();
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

function runCli(args: string[], env: Record<string, string> = {}): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [CLI_PATH, ...args], {
    encoding: 'utf8',
    env: { ...process.env, MEMORIUM_LANG: 'es', ...env },
    timeout: 60_000,
  });
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}

describe('Recibo de valor y break-even', () => {
  it('calcula el recibo desde el ledger con fórmula, muestra, supresión y sin contenido', async () => {
    const dir = tempDir('memorium-value-core-');
    fs.mkdirSync(dir, { recursive: true });
    const db = new SqliteDatabase(path.join(dir, 'memorium.db'));
    cleanups.push(() => db.close());
    const repo = new SqliteRepository(db);
    const service = new MemoryService({ repository: repo, cwd: dir, env: {}, now: NOW });

    const contentA = 'alpha '.repeat(80);
    const contentB = 'beta '.repeat(80);
    const a = service.save({ title: 'Alpha policy', content: contentA, type: 'discovery', scope: 'project', project: 'demo' });
    const b = service.save({ title: 'Beta policy', content: contentB, type: 'discovery', scope: 'project', project: 'demo' });
    expect(a.observation.status).toBe('approved');
    expect(b.observation.status).toBe('approved');

    const skill = service.skillCreate({
      name: 'Deploy release safely',
      summary: 'Checklist for production release deployments',
      trigger: 'Cuando hay que desplegar una release en producción',
      steps: ['Revisa variables de entorno', 'Ejecuta migraciones primero', 'Despliega y verifica salud'],
      checks: ['Las migraciones terminaron', 'El endpoint de salud responde'],
      why: 'Evita despliegues rotos y rollbacks manuales',
      scope: 'project',
      project: 'demo',
    });
    const promoted = service.skillPromote(skill.skill.id, { approve: true });
    expect(promoted.skill.status).toBe('approved');

    const assisted = await service.assistAsync({
      kind: 'start',
      project: 'demo',
      intent: 'desplegar release producción',
    });
    expect(assisted.skills.length).toBeGreaterThan(0);
    const searchHit = service.search({ query: 'alpha policy', project: 'demo' });
    expect(searchHit.count).toBeGreaterThan(0);
    const noMatch = service.search({ query: 'zzzz-not-present', project: 'demo', forceNoMatch: true });
    expect(noMatch.no_match).toBe(true);
    service.skillReportOutcome(skill.skill.id, {
      outcome: 'helped',
      source: 'user_confirmed',
      evidence: 'checks verified in production',
    });

    const receipt = service.valueReceipt({ days: 30, project: 'demo' });
    const expectedBytes =
      Buffer.byteLength('Alpha policy\n' + contentA, 'utf8') + Buffer.byteLength('Beta policy\n' + contentB, 'utf8');
    const expectedBaseline = estimateTokensFromBytes(expectedBytes);
    expect(receipt.corpus.observations_approved).toBe(2);
    expect(receipt.corpus.text_bytes).toBe(expectedBytes);
    expect(receipt.corpus.baseline_dump_tokens_per_assist).toBe(expectedBaseline);
    expect(receipt.own.assist.calls).toBe(1);
    expect(receipt.own.assist.injected_tokens).toBeGreaterThan(0);
    expect(receipt.own.assist.baseline_dump_tokens_per_assist).toBe(expectedBaseline);
    expect(receipt.own.assist.baseline_dump_tokens).toBe(expectedBaseline);
    expect(receipt.own.assist.saved_tokens).toBe(Math.max(0, expectedBaseline - receipt.own.assist.injected_tokens));
    expect(receipt.own.assist.saved_percent).toBe(
      Number(((receipt.own.assist.saved_tokens / expectedBaseline) * 100).toFixed(1)),
    );
    expect(receipt.own.assist.hit_rate).toBe(1);
    const ownEvents = service.ledger({ limit: 200 }).events;
    const expectedMemoryHits = ownEvents.filter(
      (event) => event.event_type === 'search' && event.trigger !== 'skill_search',
    ).length;
    const expectedMemoryMisses = ownEvents.filter(
      (event) => event.event_type === 'no_match' && event.trigger !== 'skill_search',
    ).length;
    const expectedSkillMisses = ownEvents.filter(
      (event) => event.event_type === 'no_match' && event.trigger === 'skill_search',
    ).length;
    expect(expectedMemoryHits).toBe(1);
    expect(expectedMemoryMisses).toBeGreaterThanOrEqual(1);
    expect(receipt.own.search.memory.hits).toBe(expectedMemoryHits);
    expect(receipt.own.search.memory.no_matches).toBe(expectedMemoryMisses);
    expect(receipt.own.search.memory.hit_rate).toBe(
      Number((expectedMemoryHits / (expectedMemoryHits + expectedMemoryMisses)).toFixed(4)),
    );
    expect(receipt.own.no_match.count).toBe(expectedMemoryMisses + expectedSkillMisses);
    const attempts = expectedMemoryHits + expectedMemoryMisses + expectedSkillMisses;
    expect(receipt.own.no_match.rate).toBe(Number(((expectedMemoryMisses + expectedSkillMisses) / attempts).toFixed(4)));
    expect(receipt.own.no_match.by_reason.some((item) => item.reason === 'forced')).toBe(true);
    expect(receipt.own.saves).toBe(ownEvents.filter((event) => event.event_type === 'save').length);
    expect(receipt.own.saves).toBeGreaterThanOrEqual(2);
    expect(receipt.own.skills.items).toHaveLength(1);
    const skillItem = receipt.own.skills.items[0]!;
    expect(skillItem.name).toBe('Deploy release safely');
    expect(skillItem.loads).toBeGreaterThanOrEqual(1);
    expect(skillItem.outcomes).toBe(1);
    expect(skillItem.positive_outcomes).toBe(1);
    expect(skillItem.break_even?.measured).toBe(false);
    expect(skillItem.break_even?.estimated).toBe(true);
    expect(skillItem.break_even?.formula).toContain('ceil');
    expect(skillItem.break_even?.assumptions.baseline_without_skill_tokens).toBe(1200);
    expect(receipt.skill_break_even.measured).toBe(false);
    expect(receipt.skill_break_even.formula).toContain('break_even_reuses');
    expect(receipt.skill_break_even.skills).toHaveLength(1);
    expect(receipt.basis.assist_savings).toContain('saved_tokens');
    expect(receipt.basis.baseline_dump).toContain('baseline_dump_tokens_per_assist');
    expect(receipt.window.days).toBe(30);
    expect(receipt.sample.window_days).toBe(30);
    expect(receipt.sample.own.events).toBeGreaterThan(0);
    expect(receipt.sample.team.suppressed).toBe(true);
    expect(receipt.sample.team.events).toBeNull();
    expect(receipt.suppression.team_suppressed).toBe(true);
    expect(receipt.suppression.reason).toBe('insufficient_active_actors');
    expect(receipt.team).toBeNull();
    expect(receipt.never_content).toBe(true);
    const serialized = JSON.stringify(receipt);
    expect(serialized).not.toContain('alpha alpha');
    expect(serialized).not.toContain('beta beta');
    expect(serialized).not.toContain('checks verified in production');

    // Dos actores más con actividad pública desbloquean el agregado de equipo.
    const actorB = new MemoryService({ repository: repo, cwd: dir, env: {}, now: NOW, actorKey: 'agent-b', actorName: 'Agent B' });
    const actorC = new MemoryService({ repository: repo, cwd: dir, env: {}, now: NOW, actorKey: 'agent-c', actorName: 'Agent C' });
    actorB.save({ title: 'Gamma public', content: 'gamma public', type: 'discovery', scope: 'project', project: 'demo' });
    actorB.save({ title: 'Gamma private', content: 'gamma secret content', type: 'discovery', scope: 'private', project: 'demo' });
    actorC.save({ title: 'Delta public', content: 'delta public', type: 'discovery', scope: 'project', project: 'demo' });
    const teamReceipt = service.valueReceipt({ days: 30, project: 'demo' });
    expect(teamReceipt.suppression.team_suppressed).toBe(false);
    expect(teamReceipt.team).not.toBeNull();
    expect(teamReceipt.sample.team.active_actors).toBe(3);
    expect(teamReceipt.team!.by_actor).toHaveLength(3);
    expect(teamReceipt.team!.events).toBeGreaterThan(teamReceipt.own.events);
    expect(teamReceipt.team!.by_actor.some((actor) => actor.actor_id.startsWith('act_') && actor.events > 0)).toBe(true);
    expect(JSON.stringify(teamReceipt)).not.toContain('gamma secret content');
    expect(teamReceipt.own.by_actor).toHaveLength(1);
    expect(teamReceipt.own.by_actor[0]?.actor_id).toBe(receipt.own.actor_id);

    // Filtro por proyecto: otro proyecto no arrastra la actividad de demo.
    service.save({ title: 'Other project', content: 'other content', type: 'discovery', scope: 'project', project: 'other' });
    const otherReceipt = service.valueReceipt({ days: 30, project: 'other' });
    expect(otherReceipt.project.label).toBe('other');
    expect(otherReceipt.own.assist.calls).toBe(0);
    expect(otherReceipt.corpus.observations_approved).toBe(1);
    expect(JSON.stringify(otherReceipt)).not.toContain('alpha alpha');
  });

  it('documenta y calcula break-even y extrae secciones de decisión de forma determinista', () => {
    const skill = {
      summary: 'Resumen breve',
      trigger_text: 'Cuando se rompe el despliegue',
      steps_json: JSON.stringify(['Paso uno', 'Paso dos']),
      checks_json: JSON.stringify(['Check uno']),
      why_text: 'Porque reduce tiempo de recuperación',
      anti_patterns_json: JSON.stringify(['No reiniciar sin mirar logs']),
      references_json: JSON.stringify(['docs/runbook.md']),
    };
    const result = computeSkillBreakEven({ skill, observed: { loads: 4, positive_outcomes: 2 } });
    expect(result.measured).toBe(false);
    expect(result.estimated).toBe(true);
    expect(result.basis).toBe('estimate');
    expect(result.capture_cost_tokens).toBe(result.content_tokens);
    expect(result.review_cost_tokens).toBe(result.content_tokens + 200);
    expect(result.total_cost_tokens).toBe(result.capture_cost_tokens + result.review_cost_tokens);
    expect(result.saving_per_reuse_tokens).toBe(1200 - result.content_tokens);
    expect(result.break_even_reuses).toBe(Math.ceil(result.total_cost_tokens / result.saving_per_reuse_tokens));
    expect(result.break_even_positive_outcomes).toBe(result.break_even_reuses);
    expect(result.observed.loads).toBe(4);
    expect(result.recovered_estimate_tokens).toBe(result.saving_per_reuse_tokens * 4);
    expect(result.recovered_estimate).toBe(4 >= (result.break_even_reuses ?? 0));
    const noSaving = computeSkillBreakEven({
      skill,
      assumptions: { baseline_without_skill_tokens: 1 },
    });
    expect(noSaving.saving_per_reuse_tokens).toBe(0);
    expect(noSaving.break_even_reuses).toBeNull();
    expect(noSaving.break_even_positive_outcomes).toBeNull();

    const sections = extractDecisionSections(
      [
        '## Contexto',
        'Migración de base de datos en producción.',
        '## Decisión',
        'Usar despliegue azul-verde.',
        '## Cuándo aplica',
        'Cuando hay tráfico activo y no se puede parar el servicio.',
        '## Alternativas',
        '- Big bang deploy',
        '- Congelar tráfico',
        '## Descartadas',
        'Rollback manual; ventana de mantenimiento',
        '## Consecuencias',
        'Más tiempo de preparación pero cero corte.',
      ].join('\n'),
    );
    expect(sections.context).toContain('Migración');
    expect(sections.decision).toContain('azul-verde');
    expect(sections.applicability).toContain('tráfico activo');
    expect(sections.alternatives).toEqual(['Big bang deploy', 'Congelar tráfico']);
    expect(sections.discarded).toEqual(['Rollback manual', 'ventana de mantenimiento']);
    expect(sections.consequences).toContain('cero corte');
    expect(extractDecisionSections('Texto plano sin secciones.').applicability).toBeNull();
  });

  it('CLI stats devuelve envelope JSON estable y salida humana EN/ES sin contenido', () => {
    const dir = tempDir('memorium-value-cli-');
    const init = runCli(['init', '--json', '--data-dir', dir]);
    expect(init.status, init.stderr).toBe(0);
    const saved = runCli([
      'save',
      '--json',
      '--data-dir',
      dir,
      '--project',
      'demo',
      '--title',
      'Private-ish content marker',
      '--content',
      'secret-sentinel-content should never appear in receipt output',
      '--type',
      'discovery',
    ]);
    expect(saved.status, saved.stderr).toBe(0);
    const searched = runCli(['search', 'zzzz-no-match', '--json', '--data-dir', dir, '--project', 'demo']);
    expect(searched.status, searched.stderr).toBe(0);

    const json = runCli(['stats', '--json', '--days', '7', '--project', 'demo', '--data-dir', dir]);
    expect(json.status, json.stderr).toBe(0);
    const envelope = JSON.parse(json.stdout) as {
      ok: boolean;
      data: {
        window: { days: number };
        basis: Record<string, string>;
        own: { events: number; saves: number; assist: { baseline_dump_tokens_per_assist: number } };
        sample: { window_days: number; own: { events: number } };
        never_content: boolean;
      };
      meta: Record<string, unknown>;
    };
    expect(envelope.ok).toBe(true);
    expect(envelope.data.window.days).toBe(7);
    expect(envelope.data.sample.window_days).toBe(7);
    expect(envelope.data.own.saves).toBe(1);
    expect(envelope.data.own.events).toBeGreaterThan(0);
    expect(envelope.data.own.assist.baseline_dump_tokens_per_assist).toBeGreaterThan(0);
    expect(envelope.data.basis.assist_savings).toContain('saved_tokens');
    expect(envelope.data.never_content).toBe(true);
    expect(json.stdout).not.toContain('secret-sentinel-content');
    expect(typeof envelope.meta.workspace_id).toBe('string');

    const es = runCli(['stats', '--days', '7', '--project', 'demo', '--data-dir', dir, '--lang', 'es']);
    expect(es.status, es.stderr).toBe(0);
    expect(es.stdout).toContain('Recibo de valor');
    expect(es.stdout).toContain('Base de cálculo y fórmulas');
    expect(es.stdout).toContain('Tu rastro');
    expect(es.stdout).not.toContain('secret-sentinel-content');

    const en = runCli(['stats', '--days', '7', '--project', 'demo', '--data-dir', dir, '--lang', 'en']);
    expect(en.status, en.stderr).toBe(0);
    expect(en.stdout).toContain('Value receipt');
    expect(en.stdout).toContain('Basis and formulas');
    expect(en.stdout).toContain('Own trace');
    expect(en.stdout).not.toContain('Recibo de valor');
    expect(en.stdout).not.toContain('secret-sentinel-content');
  });
});
