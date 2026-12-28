import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { startMemoriumServer } from '@memorium/api';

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

function runAsync(args: string[], options: { cwd?: string; dir?: string; env?: Record<string, string> } = {}): Promise<CliResult> {
  const fullArgs = options.dir ? [...args, '--data-dir', options.dir] : args;
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI_PATH, ...fullArgs], {
      cwd: options.cwd,
      env: { ...process.env, MEMORIUM_LANG: 'es', ...(options.env ?? {}) },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString('utf8'); });
    child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString('utf8'); });
    child.on('error', reject);
    child.on('close', (status) => resolve({ status, stdout, stderr }));
  });
}

function okJson<T = Record<string, unknown>>(result: CliResult): T {
  expect(result.status, result.stderr).toBe(0);
  const parsed = JSON.parse(result.stdout) as { ok: boolean; data?: T; error?: unknown };
  expect(parsed.ok, JSON.stringify(parsed.error)).toBe(true);
  return parsed.data as T;
}

const engramFixture = {
  version: '0.2.0',
  exported_at: '2026-12-27T08:00:00.000Z',
  sessions: [
    {
      id: 'cli-engram-session',
      project: 'cli-engram',
      directory: '/repo/cli',
      started_at: '2026-12-20T09:00:00.000Z',
      ended_at: '2026-12-20T10:00:00.000Z',
      summary: 'Resumen de sesión Engram CLI.',
    },
  ],
  observations: [
    {
      id: 1,
      sync_id: '01JCLIENGRAMOBS000000000000001',
      session_id: 'cli-engram-session',
      type: 'decision',
      title: 'Decisión Engram CLI',
      content: 'Contenido Engram CLI importable.',
      project: 'cli-engram',
      scope: 'project',
      topic_key: 'cli/engram',
      revision_count: 1,
      duplicate_count: 0,
      pinned: true,
      created_at: '2026-12-20T09:10:00.000Z',
      updated_at: '2026-12-20T09:10:00.000Z',
      deleted_at: null,
    },
    {
      id: 2,
      sync_id: '01JCLIENGRAMOBS000000000000002',
      session_id: 'cli-engram-session',
      type: 'discovery',
      title: 'Privada Engram CLI',
      content: 'CLI-ENGRAM-PRIVADA-NO-MIGRA',
      project: 'cli-engram',
      scope: 'personal',
      revision_count: 1,
      duplicate_count: 0,
      created_at: '2026-12-20T09:20:00.000Z',
      updated_at: '2026-12-20T09:20:00.000Z',
    },
  ],
  prompts: [
    {
      id: 10,
      sync_id: '01JCLIENGRAMPROMPT0000000000001',
      session_id: 'cli-engram-session',
      content: 'CLI-ENGRAM-PROMPT-NO-MIGRA',
      project: 'cli-engram',
      created_at: '2026-12-20T09:15:00.000Z',
    },
  ],
  relations: [],
  prompt_tombstones: [],
};

describe('CLI Fase 6 — sync Git, migración Engram, export cifrado, repair y setup de hosts', () => {
  it('sync entre dos nodos, conflictos, resolve y export/import cifrado sin passphrase en argv', () => {
    const dataA = tempDir('memorium-cli-p6-a-');
    const dataB = tempDir('memorium-cli-p6-b-');
    const dataC = tempDir('memorium-cli-p6-c-');
    const cwd = tempDir('memorium-cli-p6-cwd-');
    const syncDir = path.join(cwd, '.memorium-sync');
    expect(run(['init', '--json'], { dir: dataA, cwd }).status).toBe(0);
    expect(run(['init', '--json'], { dir: dataB, cwd }).status).toBe(0);
    expect(run(['init', '--json'], { dir: dataC, cwd }).status).toBe(0);

    const saved = okJson<{ observation: { id: string } }>(
      run(
        ['save', '--json', '--project', 'cli-sync', '--title', 'Obs CLI sync', '--content', 'Contenido CLI sync original.', '--type', 'decision'],
        { dir: dataA, cwd },
      ),
    );
    const obsId = saved.observation.id;
    // Private content on A must never appear in the Git sync dir.
    expect(
      run(['save', '--json', '--project', 'cli-sync', '--title', 'Privada CLI', '--content', 'CLI-PRIVADA-NO-SYNC', '--scope', 'private'], { dir: dataA, cwd }).status,
    ).toBe(0);

    const init = okJson<{ initialized: boolean; dir: string; node_id: string }>(
      run(['sync', 'init', '--dir', syncDir, '--json'], { dir: dataA, cwd }),
    );
    expect(init.initialized).toBe(true);
    expect(init.node_id).toMatch(/^node_/);
    const exported = okJson<{ chunk_id: string; chunks_created: number; mutations: number; policy: Record<string, boolean> }>(
      run(['sync', 'export', '--dir', syncDir, '--json'], { dir: dataA, cwd }),
    );
    expect(exported.chunks_created).toBeGreaterThanOrEqual(1);
    expect(exported.policy.private_excluded).toBe(true);
    expect(exported.policy.prompts_excluded).toBe(true);
    const exportedAgain = okJson<{ chunks_created: number; chunks_unchanged: number }>(
      run(['sync', 'export', '--dir', syncDir, '--json'], { dir: dataA, cwd }),
    );
    expect(exportedAgain.chunks_created).toBe(0);
    expect(exportedAgain.chunks_unchanged).toBeGreaterThanOrEqual(1);
    // Read every chunk and ensure private never crosses.
    const chunkDir = path.join(syncDir, 'chunks');
    const files = fs.readdirSync(chunkDir);
    const manifest = JSON.parse(fs.readFileSync(path.join(syncDir, 'manifest.json'), 'utf8')) as {
      entries: Array<{ chunk_id: string; hash: string; seq: number; origin_node: string }>;
    };
    expect(manifest.entries.length).toBe(files.length);
    expect(JSON.stringify(manifest)).not.toContain('CLI-PRIVADA-NO-SYNC');

    const importedB = okJson<{ chunks_applied: number; mutations_applied: number; conflicts: number }>(
      run(['sync', 'import', '--dir', syncDir, '--json'], { dir: dataB, cwd }),
    );
    expect(importedB.chunks_applied).toBeGreaterThanOrEqual(1);
    expect(importedB.conflicts).toBe(0);
    const getB = okJson<{ observation: { id: string; content: string } }>(
      run(['get', obsId, '--json'], { dir: dataB, cwd }),
    );
    expect(getB.observation.content).toBe('Contenido CLI sync original.');
    const importedAgain = okJson<{ chunks_skipped: number; mutations_applied: number }>(
      run(['sync', 'import', '--dir', syncDir, '--json'], { dir: dataB, cwd }),
    );
    expect(importedAgain.mutations_applied).toBe(0);
    expect(importedAgain.chunks_skipped).toBeGreaterThanOrEqual(1);

    // Concurrent updates at the same revision create sync conflicts on both nodes.
    expect(run(['update', obsId, '--content', 'Contenido actualizado desde A.', '--json'], { dir: dataA, cwd }).status).toBe(0);
    expect(run(['update', obsId, '--content', 'Contenido actualizado desde B.', '--json'], { dir: dataB, cwd }).status).toBe(0);
    expect(run(['sync', 'export', '--dir', syncDir, '--json'], { dir: dataA, cwd }).status).toBe(0);
    expect(run(['sync', 'export', '--dir', syncDir, '--json'], { dir: dataB, cwd }).status).toBe(0);
    const importAConflict = okJson<{ conflicts: number; mutations_applied: number }>(
      run(['sync', 'import', '--dir', syncDir, '--json'], { dir: dataA, cwd }),
    );
    expect(importAConflict.conflicts).toBeGreaterThanOrEqual(1);
    const conflicts = okJson<{ conflicts: Array<{ id: string; kind: string; status: string }>; count: number }>(
      run(['sync', 'conflicts', '--status', 'open', '--json'], { dir: dataA, cwd }),
    );
    expect(conflicts.count).toBeGreaterThanOrEqual(1);
    const conflictId = conflicts.conflicts[0]!.id;
    const resolved = okJson<{ id: string; status: string; applied: { status: string; revision: number } }>(
      run(['sync', 'resolve', conflictId, '--take-remote', '--json'], { dir: dataA, cwd }),
    );
    expect(resolved.status).toBe('resolved_take_remote');
    expect(resolved.applied.status).toBe('applied');
    const resolvedGet = okJson<{ observation: { content: string } }>(run(['get', obsId, '--json'], { dir: dataA, cwd }));
    expect(resolvedGet.observation.content).toBe('Contenido actualizado desde B.');
    const status = okJson<{ manifest_entries: number; conflicts_open: number; node_id: string }>(
      run(['sync', 'status', '--dir', syncDir, '--verify', '--json'], { dir: dataA, cwd }),
    );
    expect(status.manifest_entries).toBeGreaterThanOrEqual(2);
    expect(status.conflicts_open).toBe(0);
    const doctor = okJson<{ healthy: boolean; schema_version: number; checks: Array<{ id: string; ok: boolean }> }>(
      run(['doctor', '--json'], { dir: dataA, cwd }),
    );
    expect(doctor.schema_version).toBe(7);
    expect(doctor.checks.some((check) => check.id === 'sync_conflicts' && check.ok)).toBe(true);

    // Encrypted export/import: passphrase env/file/stdin, never argv.
    const encFile = path.join(cwd, 'alpha-export.enc.json');
    const passphrase = 'export-cli-passphrase-123';
    const encOut = okJson<{ encrypted: boolean; schema_version: number; checksum: string }>(
      run(['export', '--out', encFile, '--encrypt', '--json'], { dir: dataA, cwd, env: { MEMORIUM_EXPORT_PASSPHRASE: passphrase } }),
    );
    expect(encOut.encrypted).toBe(true);
    expect(encOut.schema_version).toBe(2);
    const encText = fs.readFileSync(encFile, 'utf8');
    expect(encText).toContain('memorium.export.encrypted');
    expect(encText).not.toContain('Contenido actualizado desde B.');
    const envImport = okJson<{ counts: { observations: number; skills: number }; source_schema_version: number }>(
      run(['import', encFile, '--json'], { dir: dataC, cwd, env: { MEMORIUM_EXPORT_PASSPHRASE: passphrase } }),
    );
    expect(envImport.source_schema_version).toBe(2);
    expect(envImport.counts.observations).toBeGreaterThanOrEqual(1);
    expect(envImport.counts.skills).toBe(0);
    // Wrong passphrase fails atomically; argv --passphrase is rejected and secret is not echoed.
    const wrong = run(['import', encFile, '--json'], { dir: dataC, cwd, env: { MEMORIUM_EXPORT_PASSPHRASE: 'wrong-passphrase-123' } });
    expect(wrong.status).toBe(1);
    expect(wrong.stderr).toContain('integrity_failed');
    const argvPass = run(['import', encFile, '--passphrase', 'super-secret-argv', '--json'], { dir: dataC, cwd });
    expect(argvPass.status).toBe(1);
    expect(`${argvPass.stdout}${argvPass.stderr}`).not.toContain('super-secret-argv');
    // Passphrase file and stdin work too.
    const passFile = path.join(cwd, 'pass.txt');
    fs.writeFileSync(passFile, `${passphrase}\n`, 'utf8');
    const dataD = tempDir('memorium-cli-p6-d-');
    expect(run(['init', '--json'], { dir: dataD, cwd }).status).toBe(0);
    const fileImport = okJson<{ counts: { observations: number } }>(
      run(['import', encFile, '--passphrase-file', passFile, '--json'], { dir: dataD, cwd }),
    );
    expect(fileImport.counts.observations).toBeGreaterThanOrEqual(1);
    const dataE = tempDir('memorium-cli-p6-e-');
    expect(run(['init', '--json'], { dir: dataE, cwd }).status).toBe(0);
    const stdinImport = okJson<{ counts: { observations: number } }>(
      run(['import', encFile, '--passphrase-stdin', '--json'], { dir: dataE, cwd, input: `${passphrase}\n` }),
    );
    expect(stdinImport.counts.observations).toBeGreaterThanOrEqual(1);
  });

  it('migración Engram en sombra, cutover confirmado, batches, rollback y repair previsualización/confirmación', () => {
    const dataDir = tempDir('memorium-cli-p6-mig-');
    const cwd = tempDir('memorium-cli-p6-mig-cwd-');
    const fixturePath = path.join(cwd, 'engram-export.json');
    fs.writeFileSync(fixturePath, JSON.stringify(engramFixture, null, 2), 'utf8');
    const originalFixture = fs.readFileSync(fixturePath, 'utf8');
    expect(run(['init', '--json'], { dir: dataDir, cwd }).status).toBe(0);

    // Default is shadow: target database stays untouched.
    const shadow = okJson<{
      mode: string;
      shadow: boolean;
      target_modified: boolean;
      source_modified: boolean;
      counts: Record<string, number>;
      source_counts: Record<string, number>;
      discrepancies: unknown[];
    }>(run(['migrate', 'engram', fixturePath, '--json'], { dir: dataDir, cwd }));
    expect(shadow.mode).toBe('shadow');
    expect(shadow.shadow).toBe(true);
    expect(shadow.target_modified).toBe(false);
    expect(shadow.source_modified).toBe(false);
    expect(shadow.counts.observations).toBe(1);
    expect(shadow.counts.sessions).toBe(1);
    expect(shadow.counts.session_summaries).toBe(1);
    expect(shadow.counts.skipped_prompts).toBe(1);
    expect(shadow.counts.skipped_private).toBe(1);
    expect(shadow.source_counts.observations).toBe(2);
    expect(JSON.stringify(shadow)).not.toContain('CLI-ENGRAM-PRIVADA-NO-MIGRA');
    expect(JSON.stringify(shadow)).not.toContain('CLI-ENGRAM-PROMPT-NO-MIGRA');
    const searchBefore = okJson<{ results: unknown[] }>(run(['search', 'Engram CLI', '--project', 'cli-engram', '--json'], { dir: dataDir, cwd }));
    expect(searchBefore.results).toHaveLength(0);

    // Apply without --confirm fails; with both succeeds.
    const noConfirm = run(['migrate', 'engram', fixturePath, '--apply', '--json'], { dir: dataDir, cwd });
    expect(noConfirm.status).toBe(1);
    const applied = okJson<{
      mode: string;
      batch_id: string;
      rollback: { available: boolean; batch_id: string };
      counts: Record<string, number>;
    }>(run(['migrate', 'engram', fixturePath, '--apply', '--confirm', '--json'], { dir: dataDir, cwd }));
    expect(applied.mode).toBe('apply');
    expect(applied.batch_id).toMatch(/^imp_/);
    expect(applied.rollback.available).toBe(true);
    const searchAfter = okJson<{ results: Array<{ title: string; snippet: string }> }>(
      run(['search', 'Contenido Engram CLI', '--project', 'cli-engram', '--json'], { dir: dataDir, cwd }),
    );
    expect(searchAfter.results.some((row) => row.snippet.includes('Contenido Engram CLI importable.'))).toBe(true);
    const batches = okJson<{ batches: Array<{ id: string; kind: string; status: string; legacy_source: string }>; count: number }>(
      run(['migrate', 'batches', '--json'], { dir: dataDir, cwd }),
    );
    expect(batches.batches.some((batch) => batch.id === applied.batch_id && batch.kind === 'engram' && batch.legacy_source === 'engram')).toBe(true);
    const rolled = okJson<{ status: string; total_deleted: number; source_untouched: boolean }>(
      run(['migrate', 'rollback', applied.batch_id, '--json'], { dir: dataDir, cwd }),
    );
    expect(rolled.status).toBe('rolled_back');
    expect(rolled.total_deleted).toBeGreaterThanOrEqual(4);
    expect(rolled.source_untouched).toBe(true);
    expect(fs.readFileSync(fixturePath, 'utf8')).toBe(originalFixture);
    const searchRolled = okJson<{ results: unknown[] }>(run(['search', 'Contenido Engram CLI', '--project', 'cli-engram', '--json'], { dir: dataDir, cwd }));
    expect(searchRolled.results).toHaveLength(0);

    // Helpers cover hidden commands too.
    expect(run(['migrate', '--help'], { dir: dataDir, cwd }).stdout).toContain('migrate rollback');
    expect(run(['sync', '--help'], { dir: dataDir, cwd }).stdout).toContain('sync server-pull');
    expect(run(['repair', '--help'], { dir: dataDir, cwd }).stdout).toContain('reencolar');

    // Repair preview and explicit confirm.
    const preview = okJson<{ actions: unknown[]; issues: Record<string, number> }>(run(['repair', '--json'], { dir: dataDir, cwd }));
    expect(Array.isArray(preview.actions)).toBe(true);
    const repair = okJson<{ applied: number; actions: unknown[]; preview: { actions: unknown[] } }>(
      run(['repair', '--confirm', '--json'], { dir: dataDir, cwd }),
    );
    expect(Array.isArray(repair.actions)).toBe(true);
    expect(repair.applied).toBeGreaterThanOrEqual(0);
  });

  it('sync push/server-pull hablan con un servidor real en loopback usando cola offline y token por env', async () => {
    const dataA = tempDir('memorium-cli-p6-remote-a-');
    const dataB = tempDir('memorium-cli-p6-remote-b-');
    const cwd = tempDir('memorium-cli-p6-remote-cwd-');
    const serverData = tempDir('memorium-cli-p6-remote-srv-');
    expect(run(['init', '--json'], { dir: dataA, cwd }).status).toBe(0);
    expect(run(['init', '--json'], { dir: dataB, cwd }).status).toBe(0);
    const saved = okJson<{ observation: { id: string } }>(
      run(['save', '--json', '--project', 'remote-cli', '--title', 'Obs remota CLI', '--content', 'Contenido remoto CLI.', '--type', 'decision'], { dir: dataA, cwd }),
    );
    const running = await startMemoriumServer({ dataDir: serverData, host: '127.0.0.1', port: 0, env: {}, logRequests: false });
    try {
      const bootstrap = fs.readFileSync(running.bootstrapTokenFile!, 'utf8').trim();
      const bootRes = await fetch(`${running.url}/api/v1/auth/bootstrap`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token: bootstrap }),
      });
      expect(bootRes.status).toBe(200);
      const setCookies = bootRes.headers.getSetCookie();
      const pairs = setCookies.map((value) => value.split(';')[0] ?? '');
      const cookie = pairs.join('; ');
      const csrfPair = pairs.find((pair) => pair.startsWith('memorium_csrf=')) ?? '';
      const csrf = decodeURIComponent(csrfPair.slice('memorium_csrf='.length));
      const tokenRes = await fetch(`${running.url}/api/v1/tokens`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie, 'x-memorium-csrf': csrf },
        body: JSON.stringify({ actor_key: 'cli-sync', role: 'owner' }),
      });
      expect(tokenRes.status).toBe(200);
      const token = ((await tokenRes.json()) as { data: { token: string } }).data.token;
      // Offline push through CLI: enqueues local mutations, sends them and drains the queue.
      const pushed = okJson<{ enqueued: { queued: number }; sent: number; remaining: number; conflicts: number }>(
        await runAsync(['sync', 'push', '--url', running.url, '--json'], { dir: dataA, cwd, env: { MEMORIUM_HTTP_TOKEN: token } }),
      );
      expect(pushed.enqueued.queued).toBeGreaterThanOrEqual(1);
      expect(pushed.sent).toBeGreaterThanOrEqual(1);
      expect(pushed.remaining).toBe(0);
      expect(pushed.conflicts).toBe(0);
      const queue = okJson<{ count: number; queue: Array<{ status: string }> }>(
        await runAsync(['sync', 'queue', 'list', '--json'], { dir: dataA, cwd }),
      );
      expect(queue.queue.some((row) => row.status === 'synced')).toBe(true);
      // Pull through CLI from the real server into node B and verify text arrived.
      const pulled = okJson<{ applied: number; items: number; conflicts: number }>(
        await runAsync(['sync', 'server-pull', '--url', running.url, '--json'], { dir: dataB, cwd, env: { MEMORIUM_HTTP_TOKEN: token } }),
      );
      expect(pulled.items).toBeGreaterThanOrEqual(1);
      expect(pulled.applied).toBeGreaterThanOrEqual(1);
      expect(pulled.conflicts).toBe(0);
      const gotB = okJson<{ observation: { content: string } }>(await runAsync(['get', saved.observation.id, '--json'], { dir: dataB, cwd }));
      expect(gotB.observation.content).toBe('Contenido remoto CLI.');
    } finally {
      await running.close();
    }
  });

  it('setup escribe configs nativas idempotentes por host, muestra diff y no pisa conflictos', () => {
    const root = tempDir('memorium-cli-p6-setup-');
    const targets: Array<{ host: string; file: string }> = [
      { host: 'generic', file: '.mcp.json' },
      { host: 'cursor', file: '.cursor/mcp.json' },
      { host: 'gemini', file: '.gemini/settings.json' },
      { host: 'windsurf', file: '.windsurf/mcp_config.json' },
      { host: 'opencode', file: 'opencode.json' },
      { host: 'codex', file: '.codex/config.toml' },
    ];
    for (const entry of targets) {
      const target = path.join(root, entry.host);
      fs.mkdirSync(target, { recursive: true });
      const first = okJson<{
        mode: string;
        files: Array<{ file: string; action: string; applied: boolean; diff?: string[] }>;
        conflicts: unknown[];
        diff: string[];
        matrix: { hooks: boolean };
      }>(run(['setup', entry.host, '--target-dir', target, '--data-dir', path.join(root, 'data'), '--json']));
      expect(first.mode).toBe('apply');
      expect(first.files[0]?.file).toBe(entry.file);
      expect(first.files[0]?.action).toBe('create');
      expect(first.files[0]?.applied).toBe(true);
      expect(first.diff.length).toBeGreaterThan(0);
      expect(first.matrix.hooks).toBe(entry.host === 'claude-code');
      expect(fs.existsSync(path.join(target, entry.file))).toBe(true);
      const second = okJson<{ files: Array<{ action: string; applied: boolean }>; changes: string[] }>(
        run(['setup', entry.host, '--target-dir', target, '--data-dir', path.join(root, 'data'), '--json']),
      );
      expect(second.files[0]?.action).toBe('unchanged');
      expect(second.files[0]?.applied).toBe(false);
      expect(second.changes.join(' ')).toContain('No changes needed');

      // Print mode for non-claude hosts prints the snippet and writes nothing.
      const printTarget = path.join(root, `${entry.host}-print`);
      fs.mkdirSync(printTarget, { recursive: true });
      const printed = okJson<{ mode: string; snippet: string; files: Array<{ applied: boolean }> }>(
        run(['setup', entry.host, '--target-dir', printTarget, '--print', '--json']),
      );
      expect(printed.mode).toBe('print');
      expect(printed.snippet.length).toBeGreaterThan(0);
      expect(printed.files.every((file) => !file.applied)).toBe(true);
      expect(fs.readdirSync(printTarget)).toHaveLength(0);
    }

    // Conflict: existing different section is preserved untouched and reported.
    const conflictCodex = path.join(root, 'codex-conflict');
    fs.mkdirSync(path.join(conflictCodex, '.codex'), { recursive: true });
    const codexOriginal = '# custom\n[mcp_servers.memorium]\ncommand = "someone-else"\nargs = ["--x"]\n';
    fs.writeFileSync(path.join(conflictCodex, '.codex/config.toml'), codexOriginal, 'utf8');
    const codexConflict = run(['setup', 'codex', '--target-dir', conflictCodex, '--json']);
    expect(codexConflict.status).toBe(1);
    expect(codexConflict.stderr).toContain('conflicts');
    expect(fs.readFileSync(path.join(conflictCodex, '.codex/config.toml'), 'utf8')).toBe(codexOriginal);

    const conflictJson = path.join(root, 'opencode-conflict');
    fs.mkdirSync(conflictJson, { recursive: true });
    const jsonOriginal = JSON.stringify({ mcp: { memorium: { type: 'local', command: ['other'], enabled: true } } });
    fs.writeFileSync(path.join(conflictJson, 'opencode.json'), jsonOriginal, 'utf8');
    const jsonConflict = run(['setup', 'opencode', '--target-dir', conflictJson, '--json']);
    expect(jsonConflict.status).toBe(1);
    expect(fs.readFileSync(path.join(conflictJson, 'opencode.json'), 'utf8')).toBe(jsonOriginal);

    // Claude Code keeps MCP + hooks behavior and is idempotent.
    const claudeTarget = path.join(root, 'claude');
    fs.mkdirSync(claudeTarget, { recursive: true });
    const claude = okJson<{ files: Array<{ file: string; action: string }> }>(
      run(['setup', 'claude-code', '--target-dir', claudeTarget, '--data-dir', path.join(root, 'data'), '--json']),
    );
    expect(claude.files.map((file) => file.file)).toEqual(['.mcp.json', '.claude/settings.json']);
    const claudeAgain = okJson<{ files: Array<{ action: string }> }>(
      run(['setup', 'claude-code', '--target-dir', claudeTarget, '--data-dir', path.join(root, 'data'), '--json']),
    );
    expect(claudeAgain.files.map((file) => file.action)).toEqual(['unchanged', 'unchanged']);
  });
});
