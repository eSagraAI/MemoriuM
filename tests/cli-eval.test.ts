import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const CLI_PATH = fileURLToPath(new URL('../packages/cli/dist/index.js', import.meta.url));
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

interface CliResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

function run(args: string[], options: { cwd?: string; env?: Record<string, string> } = {}): CliResult {
  const result = spawnSync(process.execPath, [CLI_PATH, ...args], {
    cwd: options.cwd ?? process.cwd(),
    encoding: 'utf8',
    env: { ...process.env, MEMORIUM_LANG: 'es', ...(options.env ?? {}) },
    timeout: 60_000,
  });
  if (result.error) throw result.error;
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}

interface EvalResult {
  fixture_version: string;
  sample: {
    fixture_version: string;
    fixture_name: string;
    cases: number;
    answerable_cases: number;
    abstain_cases: number;
    k: number;
    leak_probes: number;
  };
  metrics: {
    recall_at_1: number;
    recall_at_k: number;
    mrr: number;
    abstention_false_positive_rate: number;
    leak_rate: number;
  };
  cases: Array<{
    id: string;
    mode: string;
    expected_keys: string[];
    retrieved_keys: string[];
    first_relevant_rank: number | null;
    recall_at_1: number;
    recall_at_k: number;
    reciprocal_rank: number;
    false_positive_abstention: boolean;
    leaked_probes: string[];
  }>;
}

function okData<T>(result: CliResult): T {
  expect(result.status, result.stderr).toBe(0);
  const parsed = JSON.parse(result.stdout) as { ok: boolean; data: T; error?: unknown };
  expect(parsed.ok, JSON.stringify(parsed.error)).toBe(true);
  return parsed.data;
}

describe('memorium eval reproducible y offline', () => {
  it('ejecuta el fixture integrado con métricas estables, idénticas al repetir y sin tocar la BD real', () => {
    const realDataDir = tempDir('memorium-eval-realdata-');
    const first = run(['eval', '--data-dir', realDataDir, '--json']);
    const second = run(['eval', '--data-dir', realDataDir, '--json']);
    expect(first.status, first.stderr).toBe(0);
    expect(second.status, second.stderr).toBe(0);
    expect(first.stdout).toBe(second.stdout);
    // La base temporal efímera nunca crea ni modifica el data-dir del usuario.
    expect(fs.readdirSync(realDataDir)).toEqual([]);

    const data = okData<EvalResult>(first);
    expect(data.fixture_version).toBe('1');
    expect(data.sample.fixture_version).toBe('1');
    expect(data.sample.fixture_name).toBe('memorium-builtin');
    expect(data.sample.k).toBe(5);
    expect(data.sample.cases).toBe(10);
    expect(data.sample.answerable_cases).toBe(7);
    expect(data.sample.abstain_cases).toBe(3);
    expect(data.sample.leak_probes).toBeGreaterThanOrEqual(4);
    expect(data.metrics.recall_at_k).toBeGreaterThanOrEqual(0.95);
    expect(data.metrics.recall_at_1).toBeGreaterThan(0.85);
    expect(data.metrics.mrr).toBeGreaterThan(0.95);
    expect(data.metrics.abstention_false_positive_rate).toBe(0);
    expect(data.metrics.leak_rate).toBe(0);

    const searchRetry = data.cases.find((item) => item.id === 'search-retry');
    expect(searchRetry?.retrieved_keys[0]).toBe('obs-retry');
    expect(searchRetry?.first_relevant_rank).toBe(1);
    const abstainSearch = data.cases.find((item) => item.id === 'abstain-search');
    expect(abstainSearch?.false_positive_abstention).toBe(false);
    for (const item of data.cases) {
      expect(item.leaked_probes).toEqual([]);
    }
    // Ninguna salida imprime sondas de fuga ni rutas temporales.
    expect(first.stdout).not.toContain('EVAL_SENTINEL');
    expect(first.stdout).not.toContain(os.tmpdir());

    const human = run(['eval']);
    expect(human.status, human.stderr).toBe(0);
    expect(human.stdout).toContain('Memorium eval');
    expect(human.stdout).toContain('Recall@1');
    expect(human.stdout).toContain('Tasa de fuga: 0.00%');
  });

  it('acepta --k y un fixture externo versionado con sondas de fuga', () => {
    const dir = tempDir('memorium-eval-custom-');
    const casesPath = path.join(dir, 'cases.json');
    const marker = 'CUSTOM_EVAL_SENTINEL_MARKER';
    fs.writeFileSync(
      casesPath,
      JSON.stringify({
        fixture_version: 'custom-1',
        name: 'custom-eval',
        default_project: 'custom-proj',
        seed: {
          observations: [
            {
              key: 'obs-good',
              project: 'custom-proj',
              title: 'Política de despliegue azul verde',
              content: 'El despliegue azul verde cambia el tráfico tras verificar salud.',
              type: 'decision',
              scope: 'project',
            },
            {
              key: 'obs-draft',
              project: 'custom-proj',
              title: 'Borrador oculto',
              content: `${marker} borrador azul verde`,
              type: 'pattern',
              scope: 'team',
            },
          ],
          skills: [],
        },
        leak_probes: [
          { id: 'draft-probe', kind: 'draft', marker, observation_key: 'obs-draft' },
        ],
        cases: [
          {
            id: 'hit',
            question: 'despliegue azul verde',
            project: 'custom-proj',
            mode: 'search',
            expected: ['obs-good'],
          },
          {
            id: 'abstain',
            question: 'receta vegana quinoa',
            project: 'custom-proj',
            mode: 'search',
            expected: [],
            expect_abstain: true,
          },
        ],
      }),
      'utf8',
    );
    const result = run(['eval', '--cases', casesPath, '--k', '1', '--json']);
    const data = okData<EvalResult>(result);
    expect(data.fixture_version).toBe('custom-1');
    expect(data.sample.k).toBe(1);
    expect(data.sample.answerable_cases).toBe(1);
    expect(data.metrics.recall_at_1).toBe(1);
    expect(data.metrics.recall_at_k).toBe(1);
    expect(data.metrics.mrr).toBe(1);
    expect(data.metrics.abstention_false_positive_rate).toBe(0);
    expect(data.metrics.leak_rate).toBe(0);
    expect(result.stdout).not.toContain(marker);

    const badK = run(['eval', '--k', '0', '--json']);
    expect(badK.status).toBe(1);
    expect((JSON.parse(badK.stderr) as { error: { code: string } }).error.code).toBe('invalid_argument');
    const missing = run(['eval', '--cases', path.join(dir, 'missing.json'), '--json']);
    expect(missing.status).toBe(1);
    expect((JSON.parse(missing.stderr) as { error: { code: string } }).error.code).toBe('invalid_argument');
  });
});

describe('memorium goal report', () => {
  it('registra goal_unmet por CLI sin contenido y reduce la fuerza de la skill', () => {
    const dir = tempDir('memorium-goal-cli-data-');
    const cwd = tempDir('memorium-goal-cli-cwd-');
    const init = run(['init', '--data-dir', dir, '--json'], { cwd });
    expect(init.status, init.stderr).toBe(0);
    const created = run(
      [
        'skill',
        'create',
        '--data-dir',
        dir,
        '--project',
        'goal-demo',
        '--name',
        'Reintentos con backoff',
        '--trigger',
        'reintentos backoff jitter worker',
        '--steps',
        'Definir máximo|Aplicar backoff',
        '--checks',
        'Máximo aplicado|Jitter presente',
        '--why',
        'Reduce fallos en cascada del worker.',
        '--json',
      ],
      { cwd },
    );
    expect(created.status, created.stderr).toBe(0);
    const skillId = (JSON.parse(created.stdout) as { data: { skill: { id: string } } }).data.skill.id;
    const promoted = run(
      ['skill', 'promote', skillId, '--data-dir', dir, '--approve', '--json'],
      { cwd },
    );
    expect(promoted.status, promoted.stderr).toBe(0);
    const helped = run(
      [
        'skill',
        'outcome',
        skillId,
        'helped',
        '--source',
        'user_confirmed',
        '--data-dir',
        dir,
        '--json',
      ],
      { cwd },
    );
    expect(helped.status, helped.stderr).toBe(0);
    const before = (JSON.parse(helped.stdout) as { data: { skill: { strength: number } } }).data.skill.strength;
    const reported = run(
      ['goal', 'report', '--data-dir', dir, '--skill', skillId, '--json'],
      { cwd },
    );
    expect(reported.status, reported.stderr).toBe(0);
    const data = (JSON.parse(reported.stdout) as {
      data: {
        outcome: string;
        reported: boolean;
        skill_ids: string[];
        affected_skills: Array<{ strength_before: number; strength_after: number }>;
      };
    }).data;
    expect(data.outcome).toBe('unmet');
    expect(data.reported).toBe(true);
    expect(data.skill_ids).toEqual([skillId]);
    expect(data.affected_skills[0]?.strength_after).toBeLessThan(before);
    const ledger = run(['ledger', '--event-type', 'goal_unmet', '--data-dir', dir, '--json'], { cwd });
    expect(ledger.status, ledger.stderr).toBe(0);
    const events = (JSON.parse(ledger.stdout) as { data: { events: Array<{ metadata: Record<string, unknown> }> } }).data.events;
    expect(events).toHaveLength(1);
    expect(events[0]?.metadata.skill_ids).toEqual([skillId]);
  });
});
