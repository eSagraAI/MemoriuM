import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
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

function run(args: string[], options: { cwd?: string; dir?: string; input?: string; env?: Record<string, string> } = {}): CliResult {
  const fullArgs = options.dir ? [...args, '--data-dir', options.dir] : args;
  const result = spawnSync(process.execPath, [CLI_PATH, ...fullArgs], {
    cwd: options.cwd,
    input: options.input,
    encoding: 'utf8',
    env: { ...process.env, MEMORIUM_LANG: 'es', ...(options.env ?? {}) },
    timeout: 60_000,
  });
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}

function okJson<T = Record<string, unknown>>(result: CliResult): T {
  expect(result.status, result.stderr).toBe(0);
  const parsed = JSON.parse(result.stdout) as { ok: boolean; data?: T; error?: unknown };
  expect(parsed.ok, JSON.stringify(parsed.error)).toBe(true);
  return parsed.data as T;
}

describe('CLI Fase 5 — contextos, decisiones, juicio, consolidación, obsidian y stuck', () => {
  it('flujo completo por CLI con envelopes JSON y salida humana en español', () => {
    const dir = tempDir('memorium-cli-p5-data-');
    const cwd = tempDir('memorium-cli-p5-cwd-');
    expect(run(['init', '--json'], { dir, cwd }).status).toBe(0);

    const saved = okJson<{ observation: { id: string }; candidates: Array<{ judgment_id: string; observation_id: string }> }>(
      run(
        [
          'save',
          '--json',
          '--project',
          'cli-p5',
          '--title',
          'Ventana de mantenimiento sábado',
          '--content',
          'mantenimiento programado el sábado de 02:00 a 04:00 UTC',
          '--type',
          'policy',
          '--scope',
          'project',
        ],
        { dir, cwd },
      ),
    );
    expect(saved.observation.id).toMatch(/^obs_/);
    const savedB = okJson<{ observation: { id: string }; candidates: Array<{ judgment_id: string; observation_id: string }> }>(
      run(
        [
          'save',
          '--json',
          '--project',
          'cli-p5',
          '--title',
          'Ventana de mantenimiento domingo',
          '--content',
          'mantenimiento programado el domingo de 02:00 a 05:00 UTC',
          '--type',
          'policy',
          '--scope',
          'project',
        ],
        { dir, cwd },
      ),
    );
    const candidate = savedB.candidates.find((item) => item.observation_id === saved.observation.id);
    expect(candidate?.judgment_id).toMatch(/^jdg_/);

    const judged = okJson<{ relation: { status: string; relation: string }; suppressed_future_candidates: boolean }>(
      run(
        [
          'judge',
          candidate!.judgment_id,
          '--relation',
          'conflicts_with',
          '--confidence',
          '0.9',
          '--reason',
          'se solapan',
          '--json',
        ],
        { dir, cwd },
      ),
    );
    expect(judged.relation.status).toBe('judged');
    expect(judged.relation.relation).toBe('conflicts_with');
    expect(judged.suppressed_future_candidates).toBe(false);

    const compared = okJson<{ must_confirm: boolean; relation: { status: string } }>(
      run(
        ['compare', saved.observation.id, savedB.observation.id, '--relation', 'related', '--confidence', '0.4', '--json'],
        { dir, cwd },
      ),
    );
    expect(compared.must_confirm).toBe(true);
    expect(compared.relation.status).toBe('judged');
    const restored = okJson<{ relation: { relation: string } }>(
      run(
        ['judge', candidate!.judgment_id, '--relation', 'conflicts_with', '--confidence', '0.9', '--reason', 'se solapan', '--json'],
        { dir, cwd },
      ),
    );
    expect(restored.relation.relation).toBe('conflicts_with');

    const conflicts = okJson<{ count: number; judged_conflicts: number }>(
      run(['conflicts', '--project', 'cli-p5', '--json'], { dir, cwd }),
    );
    expect(conflicts.count).toBeGreaterThanOrEqual(1);

    const preview = okJson<{ wrote: boolean; fingerprint: string }>(
      run(
        ['consolidate', saved.observation.id, savedB.observation.id, '--reason', 'unificar', '--json'],
        { dir, cwd },
      ),
    );
    expect(preview.wrote).toBe(false);
    expect(preview.fingerprint).toMatch(/^[a-f0-9]{64}$/);
    const confirmed = okJson<{ wrote: boolean; source: { status: string } }>(
      run(
        [
          'consolidate',
          saved.observation.id,
          savedB.observation.id,
          '--reason',
          'unificar',
          '--confirm',
          '--fingerprint',
          preview.fingerprint,
          '--json',
        ],
        { dir, cwd },
      ),
    );
    expect(confirmed.wrote).toBe(true);
    expect(confirmed.source.status).toBe('archived');

    // Contextos de proyecto por CLI.
    const ctx = okJson<{ context: { id: string; status: string; version: number } }>(
      run(
        [
          'project-context',
          'save',
          '--project',
          'cli-p5',
          '--name',
          'Contexto CLI',
          '--goals',
          'Objetivo CLI|Otro objetivo',
          '--conventions',
          'Convención CLI',
          '--json',
        ],
        { dir, cwd },
      ),
    );
    expect(ctx.context.status).toBe('approved');
    expect(ctx.context.version).toBe(1);
    const ctxGet = okJson<{ context: { goals: string[] }; history: { count: number } | null }>(
      run(['project-context', 'get', '--project', 'cli-p5', '--history', '--json'], { dir, cwd }),
    );
    expect(ctxGet.context.goals).toEqual(['Objetivo CLI', 'Otro objetivo']);
    expect(ctxGet.history?.count).toBeGreaterThanOrEqual(1);
    const humanCtx = run(['project-context', 'get', '--project', 'cli-p5'], { dir, cwd });
    expect(humanCtx.status).toBe(0);
    expect(humanCtx.stdout).toContain('Contexto');
    expect(humanCtx.stdout).toContain('Objetivo CLI');

    // Reglas de decisión por CLI.
    const askRule = okJson<{ rule: { id: string; status: string } }>(
      run(
        [
          'decision',
          'create',
          '--project',
          'cli-p5',
          '--if',
          'deploy falla en producción',
          '--then',
          'Preguntar al usuario',
          '--action',
          'ask',
          '--priority',
          '10',
          '--json',
        ],
        { dir, cwd },
      ),
    );
    expect(askRule.rule.status).toBe('approved');
    okJson(
      run(
        [
          'decision',
          'create',
          '--project',
          'cli-p5',
          '--if',
          'migración pendiente',
          '--then',
          'Revisar esquema',
          '--action',
          'refresh',
          '--priority',
          '5',
          '--json',
        ],
        { dir, cwd },
      ),
    );
    const evaluateAsk = okJson<{ action: string; question: string | null; journal_id: string }>(
      run(['decision', 'evaluate', 'deploy falla en producción', '--project', 'cli-p5', '--json'], { dir, cwd }),
    );
    expect(evaluateAsk.action).toBe('ask');
    expect(evaluateAsk.question).toContain('Preguntar');
    expect(evaluateAsk.journal_id).toMatch(/^djn_/);
    const evaluateRefresh = okJson<{ action: string; must_review: boolean }>(
      run(['decision', 'evaluate', 'migración pendiente', '--project', 'cli-p5', '--json'], { dir, cwd }),
    );
    expect(evaluateRefresh.action).toBe('refresh');
    expect(evaluateRefresh.must_review).toBe(true);
    const rules = okJson<{ count: number }>(run(['decision', 'rules', '--project', 'cli-p5', '--json'], { dir, cwd }));
    expect(rules.count).toBeGreaterThanOrEqual(2);
    const journal = okJson<{ count: number; events: Array<{ situation_hash: string }> }>(
      run(['decision', 'journal', '--json'], { dir, cwd }),
    );
    expect(journal.count).toBeGreaterThanOrEqual(2);
    expect(journal.events[0]?.situation_hash).toMatch(/^[a-f0-9]{64}$/);

    // Embeddings desactivados por defecto y sin fallo.
    const emb = okJson<{ enabled: boolean; reason: string; stored_vectors: number }>(
      run(['embeddings', 'status', '--json'], { dir, cwd }),
    );
    expect(emb.enabled).toBe(false);
    expect(emb.reason).toBe('disabled_by_default');
    expect(emb.stored_vectors).toBe(0);
    const reindex = okJson<{ failed: boolean; indexed: number }>(
      run(['embeddings', 'reindex', '--json'], { dir, cwd }),
    );
    expect(reindex.failed).toBe(false);
    expect(reindex.indexed).toBe(0);

    // Obsidian: export, index de una nota, search con cita, status.
    const vault = tempDir('memorium-cli-p5-vault-');
    fs.mkdirSync(path.join(vault, 'notas'), { recursive: true });
    const outside = path.join(vault, 'humana.md');
    fs.writeFileSync(outside, 'no tocar\n', 'utf8');
    fs.writeFileSync(path.join(vault, 'notas', 'curada.md'), '# Sección\nContenido sobre despliegue curado.\n', 'utf8');
    const exported = okJson<{ files_written: number; namespace: string }>(
      run(['obsidian', 'export', '--vault', vault, '--project', 'cli-p5', '--json'], { dir, cwd }),
    );
    expect(exported.files_written).toBeGreaterThan(0);
    expect(fs.readFileSync(outside, 'utf8')).toBe('no tocar\n');
    const indexed = okJson<{ entries: number; citations: string[] }>(
      run(
        ['obsidian', 'index', '--vault', vault, '--include-globs', 'notas/**/*.md', '--exclude-globs', 'memorium/**', '--json'],
        { dir, cwd },
      ),
    );
    expect(indexed.entries).toBe(1);
    expect(indexed.citations.join('\n')).toContain('vault://notas/curada.md#');
    const vSearch = okJson<{ count: number; results: Array<{ citation: string }> }>(
      run(['obsidian', 'search', 'despliegue', '--json'], { dir, cwd }),
    );
    expect(vSearch.count).toBe(1);
    expect(vSearch.results[0]?.citation).toMatch(/^vault:\/\/notas\/curada\.md#/);
    const status = okJson<{ index: { entry_count: number } | null; namespace_present: boolean }>(
      run(['obsidian', 'status', '--vault', vault, '--json'], { dir, cwd }),
    );
    expect(status.namespace_present).toBe(true);
    expect(status.index?.entry_count).toBe(1);

    // Hook stuck-signal por CLI: fail-open, oferta única y sin args crudos.
    const signal = JSON.stringify({
      project: 'cli-p5',
      session_id: 'cli-sess',
      tool_name: 'grep',
      tool_input: { pattern: 'RAW_ARG_SENTINEL' },
      failed: true,
      success: false,
    });
    const first = run(['hook', 'claude-code', 'stuck-signal'], { dir, cwd, input: signal });
    const second = run(['hook', 'claude-code', 'stuck-signal'], { dir, cwd, input: signal });
    const third = run(['hook', 'claude-code', 'stuck-signal'], { dir, cwd, input: signal });
    const fourth = run(['hook', 'claude-code', 'stuck-signal'], { dir, cwd, input: signal });
    expect(first.status).toBe(0);
    expect(second.status).toBe(0);
    expect(third.status).toBe(0);
    expect(fourth.status).toBe(0);
    expect(JSON.parse(first.stdout).data.stuck).toBe(false);
    expect(JSON.parse(second.stdout).data.stuck).toBe(false);
    expect(JSON.parse(third.stdout).data.stuck).toBe(true);
    expect(JSON.parse(third.stdout).data.offered).toBe(true);
    expect(JSON.parse(fourth.stdout).data.already_offered).toBe(true);
    expect(JSON.parse(fourth.stdout).context).toBeUndefined();
    expect(JSON.parse(third.stdout).data.telemetry_sent).toBe(false);
    const stateFilePath = path.join(dir, 'hook-stuck-state.json');
    expect(fs.existsSync(stateFilePath)).toBe(true);
    expect(fs.readFileSync(stateFilePath, 'utf8')).not.toContain('RAW_ARG_SENTINEL');
    const bad = run(['hook', 'claude-code', 'stuck-signal'], { dir, cwd, input: '{invalid' });
    expect(bad.status).toBe(0);
    expect(JSON.parse(bad.stdout).ok).toBe(false);
    expect(JSON.parse(bad.stdout).continue).toBe(true);
    const stuckStatus = okJson<{ sessions: number; offered_episodes: number }>(
      run(['stuck', 'status', '--json'], { dir, cwd }),
    );
    expect(stuckStatus.sessions).toBe(1);
    expect(stuckStatus.offered_episodes).toBe(1);
    okJson(run(['stuck', 'reset', '--json'], { dir, cwd }));
    const afterReset = okJson<{ sessions: number }>(run(['stuck', 'status', '--json'], { dir, cwd }));
    expect(afterReset.sessions).toBe(0);
  }, 120_000);
});
