import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const CLI_PATH = fileURLToPath(new URL('../packages/cli/dist/index.js', import.meta.url));

interface CliResult {
  status: number | null;
  stdout: string;
  stderr: string;
  json: Record<string, unknown> | null;
  error: Record<string, unknown> | null;
}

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

function run(dataDir: string, args: string[], cwd: string, extraEnv: Record<string, string> = {}): CliResult {
  const result = spawnSync(process.execPath, [CLI_PATH, ...args, '--data-dir', dataDir, '--json'], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, ...extraEnv },
  });
  let json: Record<string, unknown> | null = null;
  let error: Record<string, unknown> | null = null;
  try {
    if (result.status === 0 && result.stdout.trim().startsWith('{')) {
      json = JSON.parse(result.stdout) as Record<string, unknown>;
    } else if (result.stderr.trim().startsWith('{')) {
      error = JSON.parse(result.stderr) as Record<string, unknown>;
    }
  } catch {
    // assertion below reports raw output
  }
  return { status: result.status, stdout: result.stdout, stderr: result.stderr, json, error };
}

function data(result: CliResult): Record<string, unknown> {
  expect(result.status, result.stderr || result.stdout).toBe(0);
  expect(result.json?.ok).toBe(true);
  return result.json?.data as Record<string, unknown>;
}

describe('CLI Fase 3 — skills, ledger y settings sin MCP', () => {
  it('ciclo completo por CLI con envelopes JSON y UI en español', () => {
    const root = tempDir('memorium-cli-phase3-');
    const dataDir = path.join(root, 'data');
    const projectDir = path.join(root, 'proyecto');
    fs.mkdirSync(projectDir, { recursive: true });

    const init = run(dataDir, ['init'], projectDir);
    expect(data(init).schema_version).toBe(7);

    const humanCreate = spawnSync(
      process.execPath,
      [
        CLI_PATH,
        'skill',
        'create',
        '--name',
        'Verificar variable en deploy',
        '--trigger',
        'El deploy falla por DATABASE_URL aunque .env exista',
        '--steps',
        'Revisa el panel|Comprueba el runner',
        '--checks',
        '/health responde 200',
        '--why',
        'El runner no lee .env; la variable se resuelve en runtime.',
        '--project',
        'cli-proyecto',
        '--data-dir',
        dataDir,
      ],
      { cwd: projectDir, encoding: 'utf8', env: { ...process.env, MEMORIUM_LANG: 'es' } },
    );
    expect(humanCreate.status).toBe(0);
    expect(humanCreate.stdout).toContain('borrador');
    expect(humanCreate.stdout).toContain('skill_promote');

    const created = run(
      dataDir,
      [
        'skill',
        'create',
        '--name',
        'Verificar variable en deploy',
        '--trigger',
        'El deploy falla por DATABASE_URL aunque .env exista',
        '--steps',
        'Revisa el panel|Comprueba el runner',
        '--checks',
        '/health responde 200',
        '--why',
        'El runner no lee .env; la variable se resuelve en runtime.',
        '--project',
        'cli-proyecto',
        '--tags',
        'deploy,env',
      ],
      projectDir,
    );
    const skill = data(created).skill as Record<string, unknown>;
    const id = String(skill.id);
    expect(id.startsWith('skl_')).toBe(true);
    expect(skill.status).toBe('draft');

    const hidden = run(
      dataDir,
      ['skill', 'search', 'DATABASE_URL', 'deploy', '--project', 'cli-proyecto'],
      projectDir,
    );
    expect(data(hidden).no_match).toBe(true);
    expect(data(hidden).reason).toBe('no_candidates');

    const tested = run(dataDir, ['skill', 'test', id, '--query', 'DATABASE_URL deploy'], projectDir);
    expect(data(tested).passed).toBe(true);

    const noApprove = run(
      dataDir,
      ['skill', 'promote', id, '--scope', 'project'],
      projectDir,
    );
    expect(noApprove.status).toBe(1);
    expect((noApprove.error?.error as Record<string, unknown> | undefined)?.code).toBe(
      'approval_required',
    );

    const promoted = run(
      dataDir,
      ['skill', 'promote', id, '--scope', 'project', '--approve'],
      projectDir,
    );
    expect((data(promoted).skill as Record<string, unknown>).status).toBe('approved');

    const visible = run(
      dataDir,
      ['skill', 'search', 'DATABASE_URL', 'deploy', '--project', 'cli-proyecto'],
      projectDir,
    );
    const visibleData = data(visible);
    expect(visibleData.no_match).toBe(false);
    expect((visibleData.results as Array<Record<string, unknown>>)[0]?.id).toBe(id);
    expect(String((visibleData.results as Array<Record<string, unknown>>)[0]?.reason)).toContain(
      'trigger coincide',
    );

    const outcome = run(
      dataDir,
      [
        'skill',
        'outcome',
        id,
        'helped',
        '--source',
        'user_confirmed',
        '--evidence',
        'Checks verificados en local.',
        '--actor-key',
        'cli-actor',
      ],
      projectDir,
    );
    expect((data(outcome).outcome as Record<string, unknown>).weight).toBe(1);
    expect(data(outcome).refresh_triggered).toBe(true);

    const got = run(dataDir, ['skill', 'get', id, '--history'], projectDir);
    const gotSkill = data(got).skill as Record<string, unknown>;
    expect(gotSkill.status).toBe('approved');
    expect((gotSkill.outcome_summary as Record<string, unknown>).positive_actors).toBe(1);
    expect(((data(got).history as Record<string, unknown>).versions as unknown[]).length).toBe(1);

    const updated = run(
      dataDir,
      [
        'skill',
        'update',
        id,
        '--why',
        'El runner inyecta la variable en runtime; el .env solo aplica en local.',
        '--reason',
        'precisión',
      ],
      projectDir,
    );
    expect(data(updated).version_created).toBe(2);
    expect(data(updated).status_reset_to_draft).toBe(true);
    expect((data(updated).skill as Record<string, unknown>).status).toBe('draft');

    run(dataDir, ['skill', 'promote', id, '--scope', 'project', '--approve'], projectDir);
    const deprecated = run(dataDir, ['skill', 'deprecate', id, '--reason', 'obsoleta'], projectDir);
    expect((data(deprecated).skill as Record<string, unknown>).status).toBe('deprecated');

    const candidate1 = run(
      dataDir,
      [
        'skill',
        'candidates',
        '--project',
        'cli-proyecto',
        '--dedupe-key',
        'cli-flow',
        '--evidence',
        'Flujo reutilizable visto en dos sesiones.',
      ],
      projectDir,
    );
    expect(data(candidate1).already_offered).toBe(false);
    const candidate2 = run(
      dataDir,
      [
        'skill',
        'candidates',
        '--project',
        'cli-proyecto',
        '--dedupe-key',
        'cli-flow',
        '--evidence',
        'No debe duplicar.',
      ],
      projectDir,
    );
    expect(data(candidate2).already_offered).toBe(true);
    expect(data(candidate2).count).toBe(1);

    const none = run(
      dataDir,
      ['skill', 'search', 'zafiro', 'cuantico', '--project', 'cli-proyecto', '--force-no-match'],
      projectDir,
    );
    expect(data(none).no_match).toBe(true);
    expect(data(none).reason).toBe('forced');

    const loads = run(
      dataDir,
      ['ledger', '--event-type', 'skill_load', '--skill', id],
      projectDir,
    );
    const loadData = data(loads);
    expect(Number(loadData.count)).toBeGreaterThanOrEqual(1);
    const loadEvent = (loadData.events as Array<Record<string, unknown>>)[0];
    expect(String((loadEvent?.metadata as Record<string, unknown>).reason)).toContain('trigger coincide');
    const noMatches = run(dataDir, ['ledger', '--event-type', 'no_match'], projectDir);
    expect(Number(data(noMatches).count)).toBeGreaterThanOrEqual(1);

    const settings = run(dataDir, ['settings'], projectDir);
    const settingsData = data(settings).settings as Record<string, unknown>;
    expect(settingsData.rrf_k).toBe(60);
    expect(settingsData.skill_promote_min_positive_actors).toBe(3);
    expect(settingsData.skill_freshness_half_lives_days).toEqual({
      why: 365,
      trigger: 180,
      steps: 60,
      checks: 180,
      details: 30,
    });
    const updatedSettings = run(
      dataDir,
      ['settings', '--set', '{"search_min_term_coverage":0.75}'],
      projectDir,
    );
    expect((data(updatedSettings).settings as Record<string, unknown>).search_min_term_coverage).toBe(
      0.75,
    );
  });
});
