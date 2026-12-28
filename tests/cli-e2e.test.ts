import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  secretBearingObservation,
  syntheticSecrets,
} from '../packages/core/test/fixtures/synthetic-secrets.js';

const CLI_PATH = fileURLToPath(new URL('../packages/cli/dist/index.js', import.meta.url));

interface CliResult {
  status: number | null;
  stdout: string;
  stderr: string;
  json: unknown;
}

interface Envelope<T> {
  ok: boolean;
  data?: T;
  error?: {
    code: string;
    message: string;
    remediation: string;
    details: Record<string, unknown>;
  };
}

interface SaveData {
  outcome: string;
  observation: {
    id: string;
    project: string;
    status: string;
    revision_count: number;
    content: string;
    title: string;
    tags: string[];
    pinned: boolean;
    review_after: string | null;
  };
  capture: {
    redaction: { private_tags_removed: number; secrets_redacted: number };
  };
}

interface SearchData {
  results: Array<{ id: string; match: string; title: string; snippet: string }>;
  count: number;
  no_match: boolean;
  warnings: Array<{ code: string }>;
}

interface GetData {
  observation: {
    id: string;
    title: string;
    content: string;
    project: string;
    status: string;
    deleted: boolean;
    pinned: boolean;
    revision_count: number;
    content_hash: string;
    tags: string[];
    review_after: string | null;
  };
  history: {
    versions: Array<{ revision: number; title: string; content: string; change_reason: string | null }>;
    total: number;
    has_more: boolean;
    next_cursor: string | null;
  } | null;
}

interface DoctorData {
  healthy: boolean;
  checks: Array<{ id: string; ok: boolean }>;
  counts: Record<string, number>;
}

interface ContextData {
  text: string;
  bytes: number;
  budget_bytes: number;
  truncated: boolean;
  observations: Array<{ id: string; title: string }>;
  older_history: Array<{ period: string; count: number; ids: string[] }>;
}

interface ReviewListData {
  action: 'list';
  due: Array<{ id: string }>;
  drafts: Array<{ id: string }>;
  counts: { due: number; drafts: number };
}

interface ReviewActionData {
  action: string;
  observation: { id: string; status: string };
}

interface ExportPayload {
  format: string;
  schema_version: number;
  checksum: string;
  observations: Array<{
    id: string;
    project_id: string;
    title: string;
    content: string;
    content_hash: string;
    norm_hash: string;
    topic_key: string | null;
    scope: string;
    status: string;
    revision: number;
    revision_count: number;
    pinned_local: number;
    created_at: string;
    updated_at: string;
  }>;
  observation_versions: Array<{
    observation_id: string;
    revision: number;
    title: string;
    content: string;
    change_reason: string | null;
  }>;
  projects: Array<{ canonical_name: string }>;
  tags: Array<{ name: string }>;
  observation_tags: Array<{ observation_id: string; tag: string }>;
  prompts: Array<{ content: string }>;
  counts: Record<string, number>;
}

interface ImportData {
  workspace: string;
  counts: Record<string, number>;
  checksum_verified: boolean;
}

interface InitData {
  workspace_slug: string;
  schema_version: number;
  settings: { review_windows_days: Record<string, number | null> };
}

const cleanups: Array<() => void> = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    try {
      cleanup();
    } catch {
      // Best-effort temp cleanup.
    }
  }
});

function tempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
  return dir;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function runCli(
  args: string[],
  options: { cwd?: string; input?: string; env?: Record<string, string | undefined> } = {},
): CliResult {
  const result = spawnSync(process.execPath, [CLI_PATH, ...args], {
    cwd: options.cwd ?? process.cwd(),
    input: options.input,
    encoding: 'utf8',
    env: { ...process.env, MEMORIUM_LANG: 'es', ...options.env },
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
    json: parseJson(result.stdout.trim()),
  };
}

function okData<T>(result: CliResult, context: string): T {
  expect(result.status, `${context}: ${result.stderr}`).toBe(0);
  const envelope = result.json as Envelope<T> | undefined;
  expect(envelope?.ok, `${context}: ${result.stdout}`).toBe(true);
  return envelope?.data as T;
}

function errorData(result: CliResult): NonNullable<Envelope<unknown>['error']> {
  expect(result.status).not.toBe(0);
  const envelope = parseJson(result.stderr.trim()) as Envelope<unknown> | undefined;
  expect(envelope?.ok).toBe(false);
  if (!envelope?.error) throw new Error(`Expected structured error, got: ${result.stderr}`);
  return envelope.error;
}

function uniquePrefix(id: string, others: readonly string[]): string {
  for (let length = 8; length <= 26; length += 1) {
    const candidate = `obs_${id.slice(4, 4 + length)}`;
    if (candidate !== id && !others.some((other) => other.startsWith(candidate))) {
      return candidate;
    }
  }
  return id;
}

function readDatabaseFiles(dbPath: string): string[] {
  return ['', '-wal', '-shm', '-journal']
    .map((suffix) => `${dbPath}${suffix}`)
    .filter((candidate) => fs.existsSync(candidate));
}

describe('CLI memorium end-to-end', () => {
  it(
    'runs init -> doctor -> save -> search -> get -> history -> update -> export -> import into a clean DB with equivalent contents',
    () => {
      const root = tempDir('memorium-cli-e2e-');
      const dataDir = path.join(root, 'data');
      const cleanDataDir = path.join(root, 'clean-data');
      const workDir = path.join(root, 'work');
      fs.mkdirSync(workDir, { recursive: true });

      const init = okData<InitData>(
        runCli(['init', '--data-dir', dataDir, '--json']),
        'init',
      );
      expect(init.workspace_slug).toBe('personal');
      expect(init.schema_version).toBe(7);

      const doctor1 = okData<DoctorData>(
        runCli(['doctor', '--data-dir', dataDir, '--json']),
        'doctor',
      );
      expect(doctor1.healthy).toBe(true);
      expect(doctor1.checks.every((check) => check.ok)).toBe(true);

      const saved = okData<SaveData>(
        runCli(
          [
            'save',
            '--data-dir',
            dataDir,
            '--project',
            'demo',
            '--title',
            'Política de reintentos',
            '--content',
            'Usamos backoff exponencial con jitter en las colas.',
            '--type',
            'decision',
            '--scope',
            'project',
            '--topic-key',
            'auth/retry-policy',
            '--tags',
            'arquitectura,reintentos',
            '--json',
          ],
          { cwd: workDir },
        ),
        'save',
      );
      const id = saved.observation.id;
      expect(saved.outcome).toBe('created');
      expect(saved.observation.project).toBe('demo');
      expect(saved.observation.tags).toEqual(['arquitectura', 'reintentos']);
      expect(id).toMatch(/^obs_[0-9A-HJKMNP-TV-Z]{26}$/);

      // Isolation: another project and a private observation in the same project.
      const other = okData<SaveData>(
        runCli(
          [
            'save',
            '--data-dir',
            dataDir,
            '--project',
            'otro',
            '--title',
            'Contenido exclusivo de otro proyecto',
            '--content',
            'Palabra exclusiva otroproyecto.',
            '--type',
            'discovery',
            '--json',
          ],
          { cwd: workDir },
        ),
        'save other project',
      );
      const privateObs = okData<SaveData>(
        runCli(
          [
            'save',
            '--data-dir',
            dataDir,
            '--project',
            'demo',
            '--scope',
            'private',
            '--title',
            'Nota privada local',
            '--content',
            'Contenido privado no exportable.',
            '--type',
            'discovery',
            '--json',
          ],
          { cwd: workDir },
        ),
        'save private',
      );

      const searchDemo = okData<SearchData>(
        runCli(
          ['search', 'reintentos', '--data-dir', dataDir, '--project', 'demo', '--json'],
          { cwd: workDir },
        ),
        'search demo',
      );
      expect(searchDemo.results.map((item) => item.id)).toContain(id);
      expect(searchDemo.results[0]?.match).toBe('complete');

      const searchOtherTerm = okData<SearchData>(
        runCli(
          ['search', 'exclusivo', '--data-dir', dataDir, '--project', 'demo', '--json'],
          { cwd: workDir },
        ),
        'search isolation',
      );
      expect(searchOtherTerm.count).toBe(0);
      expect(searchOtherTerm.no_match).toBe(true);
      const searchOtherProject = okData<SearchData>(
        runCli(
          ['search', 'exclusivo', '--data-dir', dataDir, '--project', 'otro', '--json'],
          { cwd: workDir },
        ),
        'search other project',
      );
      expect(searchOtherProject.results.map((item) => item.id)).toContain(other.observation.id);

      const humanSearch = runCli(
        ['search', 'reintentos', '--data-dir', dataDir, '--project', 'demo'],
        { cwd: workDir },
      );
      expect(humanSearch.status).toBe(0);
      expect(humanSearch.stdout).toContain('Resultados:');
      expect(humanSearch.stdout).toContain('completa');

      const got = okData<GetData>(
        runCli(['get', id, '--data-dir', dataDir, '--json'], { cwd: workDir }),
        'get',
      );
      expect(got.observation.content).toBe('Usamos backoff exponencial con jitter en las colas.');
      expect(got.observation.review_after).toBeTruthy();

      const shortPrefix = uniquePrefix(id, [other.observation.id, privateObs.observation.id]);
      expect(shortPrefix).not.toBe(id);
      const prefixGet = okData<GetData>(
        runCli(['get', shortPrefix, '--data-dir', dataDir, '--json'], { cwd: workDir }),
        'get short prefix',
      );
      expect(prefixGet.observation.id).toBe(id);

      const updated = okData<SaveData & { previous_revision: number | null }>(
        runCli(
          [
            'update',
            id,
            '--data-dir',
            dataDir,
            '--content',
            'Usamos backoff exponencial con jitter y un máximo de 5 intentos.',
            '--reason',
            'precisión',
            '--json',
          ],
          { cwd: workDir },
        ),
        'update',
      );
      expect(updated.observation.revision_count).toBe(2);
      expect(updated.previous_revision).toBe(1);

      const history = okData<GetData>(
        runCli(['get', id, '--data-dir', dataDir, '--history', '--json'], { cwd: workDir }),
        'get history',
      );
      expect(history.history?.total).toBe(1);
      expect(history.history?.versions[0]?.content).toBe(
        'Usamos backoff exponencial con jitter en las colas.',
      );
      expect(history.history?.versions[0]?.change_reason).toBe('precisión');
      expect(history.history?.versions[0]?.revision).toBe(1);

      const paged = okData<GetData>(
        runCli(['get', id, '--data-dir', dataDir, '--history', '--limit', '1', '--json'], {
          cwd: workDir,
        }),
        'history page 1',
      );
      expect(paged.history?.versions).toHaveLength(1);
      expect(paged.history?.has_more).toBe(false);

      // Team scope starts as draft, is hidden by default and requires explicit review approval.
      const teamDraft = okData<SaveData>(
        runCli(
          [
            'save',
            '--data-dir',
            dataDir,
            '--project',
            'demo',
            '--scope',
            'team',
            '--title',
            'Convención de equipo pendiente',
            '--content',
            'Contenido pendiente de aprobación humana.',
            '--type',
            'pattern',
            '--json',
          ],
          { cwd: workDir },
        ),
        'save team draft',
      );
      expect(teamDraft.observation.status).toBe('draft');
      expect(
        okData<SearchData>(
          runCli(['search', 'pendiente', '--data-dir', dataDir, '--project', 'demo', '--json'], {
            cwd: workDir,
          }),
          'search draft hidden',
        ).count,
      ).toBe(0);

      const reviewList = okData<ReviewListData>(
        runCli(['review', '--data-dir', dataDir, '--project', 'demo', '--json'], {
          cwd: workDir,
        }),
        'review list',
      );
      expect(reviewList.drafts.map((item) => item.id)).toContain(teamDraft.observation.id);
      const approved = okData<ReviewActionData>(
        runCli(
          ['review', '--approve', teamDraft.observation.id, '--data-dir', dataDir, '--json'],
          { cwd: workDir },
        ),
        'review approve',
      );
      expect(approved.observation.status).toBe('approved');
      expect(
        okData<SearchData>(
          runCli(['search', 'pendiente', '--data-dir', dataDir, '--project', 'demo', '--json'], {
            cwd: workDir,
          }),
          'search approved draft',
        ).count,
      ).toBe(1);

      const timeline = okData<{ observations: Array<{ id: string }>; count: number }>(
        runCli(['timeline', '--data-dir', dataDir, '--project', 'demo', '--json'], {
          cwd: workDir,
        }),
        'timeline',
      );
      expect(timeline.observations.map((item) => item.id)).toContain(id);
      expect(timeline.observations.map((item) => item.id)).not.toContain(other.observation.id);

      const context = okData<ContextData>(
        runCli(
          [
            'context',
            '--data-dir',
            dataDir,
            '--project',
            'demo',
            '--budget-bytes',
            '2048',
            '--older-history',
            '--json',
          ],
          { cwd: workDir },
        ),
        'context',
      );
      expect(context.bytes).toBeLessThanOrEqual(2048);
      expect(context.budget_bytes).toBe(2048);
      expect(context.text).toContain('Contexto Memorium');
      expect(context.older_history.length).toBeGreaterThan(0);
      const humanContext = runCli(
        ['context', '--data-dir', dataDir, '--project', 'demo', '--budget-bytes', '2048'],
        { cwd: workDir },
      );
      expect(humanContext.status).toBe(0);
      expect(Buffer.byteLength(humanContext.stdout, 'utf8')).toBeLessThanOrEqual(2048);

      const pin = okData<{ observation: { pinned: boolean } }>(
        runCli(['pin', id, '--data-dir', dataDir, '--json'], { cwd: workDir }),
        'pin',
      );
      expect(pin.observation.pinned).toBe(true);
      const unpin = okData<{ observation: { pinned: boolean } }>(
        runCli(['unpin', id, '--data-dir', dataDir, '--json'], { cwd: workDir }),
        'unpin',
      );
      expect(unpin.observation.pinned).toBe(false);

      const disposable = okData<SaveData>(
        runCli(
          [
            'save',
            '--data-dir',
            dataDir,
            '--project',
            'demo',
            '--title',
            'Observación borrable',
            '--content',
            'Contenido descartable para borrado.',
            '--type',
            'discovery',
            '--json',
          ],
          { cwd: workDir },
        ),
        'save disposable',
      );
      const soft = okData<{ hard: boolean; deleted: boolean }>(
        runCli(['delete', disposable.observation.id, '--data-dir', dataDir, '--json'], {
          cwd: workDir,
        }),
        'soft delete',
      );
      expect(soft).toMatchObject({ hard: false, deleted: true });
      const missing = errorData(
        runCli(['get', disposable.observation.id, '--data-dir', dataDir, '--json'], {
          cwd: workDir,
        }),
      );
      expect(missing.code).toBe('not_found');
      const deletedView = okData<GetData>(
        runCli(
          [
            'get',
            disposable.observation.id,
            '--data-dir',
            dataDir,
            '--include-deleted',
            '--json',
          ],
          { cwd: workDir },
        ),
        'get include deleted',
      );
      expect(deletedView.observation.deleted).toBe(true);
      okData<{ hard: boolean }>(
        runCli(
          ['delete', disposable.observation.id, '--hard', '--data-dir', dataDir, '--json'],
          { cwd: workDir },
        ),
        'hard delete',
      );

      const exportFile = path.join(root, 'export-demo.json');
      const exportSummary = okData<{
        out: string;
        counts: Record<string, number>;
        checksum: string;
      }>(
        runCli(
          [
            'export',
            '--data-dir',
            dataDir,
            '--project',
            'demo',
            '--out',
            exportFile,
            '--json',
          ],
          { cwd: workDir },
        ),
        'export project',
      );
      expect(exportSummary.counts.observations).toBe(2);
      expect(exportSummary.counts.prompts).toBe(0);
      const exported = JSON.parse(fs.readFileSync(exportFile, 'utf8')) as ExportPayload;
      expect(exported.format).toBe('memorium.export');
      expect(exported.schema_version).toBe(2);
      expect(exported.checksum).toMatch(/^sha256:[0-9a-f]{64}$/);
      expect(exported.observations.map((obs) => obs.id).sort()).toEqual(
        [id, teamDraft.observation.id].sort(),
      );
      expect(exported.observations.every((obs) => obs.scope !== 'private')).toBe(true);
      expect(exported.observations.map((obs) => obs.id)).not.toContain(privateObs.observation.id);
      expect(exported.observations.map((obs) => obs.id)).not.toContain(other.observation.id);
      const exportText = JSON.stringify(exported);
      expect(exportText).not.toContain('Contenido privado no exportable.');
      expect(exportText).not.toContain('Palabra exclusiva otroproyecto.');
      expect(exported.observation_versions).toHaveLength(1);

      const privateExport = runCli(
        ['export', '--data-dir', dataDir, '--project', 'demo', '--scope', 'private', '--json'],
        { cwd: workDir },
      );
      expect(errorData(privateExport).code).toBe('scope_forbidden');

      const workspaceExportFile = path.join(root, 'export-workspace.json');
      okData<{ counts: Record<string, number> }>(
        runCli(
          ['export', '--data-dir', dataDir, '--out', workspaceExportFile, '--json'],
          { cwd: workDir },
        ),
        'export workspace',
      );
      const workspaceExport = JSON.parse(
        fs.readFileSync(workspaceExportFile, 'utf8'),
      ) as ExportPayload;
      expect(workspaceExport.observations.map((obs) => obs.id)).toContain(other.observation.id);
      expect(JSON.stringify(workspaceExport)).not.toContain('Contenido privado no exportable.');

      okData<InitData>(
        runCli(['init', '--data-dir', cleanDataDir, '--json']),
        'init clean',
      );
      const imported = okData<ImportData>(
        runCli(['import', exportFile, '--data-dir', cleanDataDir, '--json'], { cwd: workDir }),
        'import',
      );
      expect(imported.checksum_verified).toBe(true);
      expect(imported.counts).toEqual(exported.counts);

      const importedGet = okData<GetData>(
        runCli(['get', id, '--data-dir', cleanDataDir, '--history', '--json'], { cwd: workDir }),
        'get imported',
      );
      expect(importedGet.observation.content).toBe(
        'Usamos backoff exponencial con jitter y un máximo de 5 intentos.',
      );
      expect(importedGet.observation.content_hash).toBe(
        exported.observations.find((obs) => obs.id === id)?.content_hash,
      );
      expect(importedGet.observation.tags).toEqual(['arquitectura', 'reintentos']);
      expect(importedGet.history?.versions[0]?.content).toBe(
        'Usamos backoff exponencial con jitter en las colas.',
      );

      const importedSearch = okData<SearchData>(
        runCli(
          ['search', 'jitter', '--data-dir', cleanDataDir, '--project', 'demo', '--json'],
          { cwd: workDir },
        ),
        'search imported',
      );
      expect(importedSearch.results.map((item) => item.id)).toContain(id);
      expect(importedSearch.results.map((item) => item.id)).not.toContain(
        other.observation.id,
      );
      expect(
        okData<SearchData>(
          runCli(['search', 'privado', '--data-dir', cleanDataDir, '--project', 'demo', '--json'], {
            cwd: workDir,
          }),
          'search private after import',
        ).count,
      ).toBe(0);

      const reExportFile = path.join(root, 'export-reexport.json');
      okData<{ counts: Record<string, number> }>(
        runCli(
          ['export', '--data-dir', cleanDataDir, '--project', 'demo', '--out', reExportFile, '--json'],
          { cwd: workDir },
        ),
        're-export',
      );
      const reExport = JSON.parse(fs.readFileSync(reExportFile, 'utf8')) as ExportPayload;
      expect(reExport.counts).toEqual(exported.counts);
      expect(
        reExport.observations
          .map((obs) => ({
            id: obs.id,
            content: obs.content,
            content_hash: obs.content_hash,
            norm_hash: obs.norm_hash,
            topic_key: obs.topic_key,
            scope: obs.scope,
            status: obs.status,
            revision: obs.revision,
            revision_count: obs.revision_count,
            pinned_local: obs.pinned_local,
            created_at: obs.created_at,
            updated_at: obs.updated_at,
          }))
          .sort((a, b) => a.id.localeCompare(b.id)),
      ).toEqual(
        exported.observations
          .map((obs) => ({
            id: obs.id,
            content: obs.content,
            content_hash: obs.content_hash,
            norm_hash: obs.norm_hash,
            topic_key: obs.topic_key,
            scope: obs.scope,
            status: obs.status,
            revision: obs.revision,
            revision_count: obs.revision_count,
            pinned_local: obs.pinned_local,
            created_at: obs.created_at,
            updated_at: obs.updated_at,
          }))
          .sort((a, b) => a.id.localeCompare(b.id)),
      );
      expect(
        reExport.observation_versions
          .map((version) => ({
            observation_id: version.observation_id,
            revision: version.revision,
            title: version.title,
            content: version.content,
            change_reason: version.change_reason,
          }))
          .sort((a, b) => `${a.observation_id}:${a.revision}`.localeCompare(`${b.observation_id}:${b.revision}`)),
      ).toEqual(
        exported.observation_versions
          .map((version) => ({
            observation_id: version.observation_id,
            revision: version.revision,
            title: version.title,
            content: version.content,
            change_reason: version.change_reason,
          }))
          .sort((a, b) => `${a.observation_id}:${a.revision}`.localeCompare(`${b.observation_id}:${b.revision}`)),
      );

      const doctor2 = okData<DoctorData>(
        runCli(['doctor', '--data-dir', cleanDataDir, '--json'], { cwd: workDir }),
        'doctor clean',
      );
      expect(doctor2.healthy).toBe(true);
      expect(doctor2.counts.observations).toBe(2);
    },
    120_000,
  );

  it('supports project detection from cwd, stdin content, review window config and structured errors', () => {
    const root = tempDir('memorium-cli-detect-');
    const dataDir = path.join(root, 'data');
    const projectDir = path.join(root, 'project-detectado');
    const otherDir = path.join(root, 'elsewhere');
    fs.mkdirSync(projectDir, { recursive: true });
    fs.mkdirSync(otherDir, { recursive: true });

    okData<InitData>(
      runCli([
        'init',
        '--data-dir',
        dataDir,
        '--review-days',
        'config=3,learning=null',
        '--auto-approve',
        'true',
        '--json',
      ]),
      'init settings',
    );
    const initWithSettings = okData<InitData>(
      runCli(['init', '--data-dir', dataDir, '--json']),
      'init idempotent',
    );
    expect(initWithSettings.settings.review_windows_days.config).toBe(3);
    expect(initWithSettings.settings.review_windows_days.learning).toBeNull();

    const saved = okData<SaveData>(
      runCli(
        [
          'save',
          '--data-dir',
          dataDir,
          '--title',
          'Configuración detectada',
          '--content',
          '-',
          '--type',
          'config',
          '--json',
        ],
        { cwd: projectDir, input: 'Contenido leído desde stdin.\n' },
      ),
      'save with stdin and detection',
    );
    expect(saved.observation.project).toBe('project-detectado');
    expect(saved.observation.content).toBe('Contenido leído desde stdin.\n');
    expect(saved.observation.review_after).toBeTruthy();
    const diffDays =
      (Date.parse(saved.observation.review_after ?? '') - Date.now()) / 86_400_000;
    expect(diffDays).toBeGreaterThan(2.8);
    expect(diffDays).toBeLessThan(3.1);

    const found = okData<SearchData>(
      runCli(['search', 'stdin', '--data-dir', dataDir, '--json'], { cwd: projectDir }),
      'search from detected cwd',
    );
    expect(found.results.map((item) => item.id)).toContain(saved.observation.id);

    const withProject = okData<SearchData>(
      runCli(
        ['search', 'stdin', '--data-dir', dataDir, '--project', 'project-detectado', '--json'],
        { cwd: otherDir },
      ),
      'search explicit project from elsewhere',
    );
    expect(withProject.results.map((item) => item.id)).toContain(saved.observation.id);

    // Aliases and project listing.
    okData<{ alias: string }>(
      runCli(
        [
          'project',
          'alias',
          'alias-cli',
          '--project',
          'project-detectado',
          '--data-dir',
          dataDir,
          '--json',
        ],
        { cwd: otherDir },
      ),
      'project alias',
    );
    const projects = okData<{ projects: Array<{ canonical_name: string }> }>(
      runCli(['project', 'list', '--data-dir', dataDir, '--json'], { cwd: otherDir }),
      'project list',
    );
    expect(projects.projects.map((project) => project.canonical_name)).toContain(
      'project-detectado',
    );
    okData<SearchData>(
      runCli(
        ['search', 'stdin', '--data-dir', dataDir, '--project', 'alias-cli', '--json'],
        { cwd: otherDir },
      ),
      'search via alias',
    );

    // Structured errors: JSON envelope on stderr, no stack traces.
    const missingQuery = runCli(['search', '--data-dir', dataDir, '--json'], {
      cwd: otherDir,
    });
    const missingError = errorData(missingQuery);
    expect(missingError.code).toBe('invalid_argument');
    expect(missingError.message.length).toBeGreaterThan(0);
    expect(missingError.remediation.length).toBeGreaterThan(0);
    expect(missingQuery.stderr).not.toContain('    at ');
    expect(missingQuery.stdout).toBe('');

    const unknownCommand = runCli(['nope']);
    expect(unknownCommand.status).toBe(1);
    expect(unknownCommand.stderr).toContain('error [invalid_argument]');
    expect(unknownCommand.stderr).not.toContain('    at ');

    const notFound = runCli(
      ['get', 'obs_01J00000000000000000000000', '--data-dir', dataDir, '--json'],
      { cwd: otherDir },
    );
    expect(errorData(notFound).code).toBe('not_found');

    const badOption = runCli(['save', '--data-dir', dataDir, '--project', 'x', '--json'], {
      cwd: otherDir,
    });
    expect(errorData(badOption).code).toBe('invalid_argument');

    const badBudget = runCli(
      ['context', '--data-dir', dataDir, '--project', 'x', '--budget-bytes', '70000', '--json'],
      { cwd: otherDir },
    );
    expect(errorData(badBudget).code).toBe('budget_exceeded');
  }, 120_000);

  it('redacts secrets in CLI capture and leaks none into stdout, stderr, DB files or exports', () => {
    const root = tempDir('memorium-cli-secrets-');
    const dataDir = path.join(root, 'data');
    const workDir = path.join(root, 'work');
    fs.mkdirSync(workDir, { recursive: true });
    okData<InitData>(runCli(['init', '--data-dir', dataDir, '--json']), 'init');
    const secrets = syntheticSecrets();
    const input = secretBearingObservation();
    const githubToken = secrets.find((s) => s.name === 'github_token')?.value ?? '';
    const transcript: string[] = [];

    const savedResult = runCli(
      [
        'save',
        '--data-dir',
        dataDir,
        '--project',
        'seguro',
        '--title',
        input.title,
        '--content',
        input.content,
        '--type',
        'bugfix',
        '--json',
      ],
      { cwd: workDir },
    );
    transcript.push(savedResult.stdout, savedResult.stderr);
    const saved = okData<SaveData>(savedResult, 'save secret');
    expect(saved.capture.redaction.private_tags_removed).toBe(1);
    expect(saved.capture.redaction.secrets_redacted).toBeGreaterThanOrEqual(7);

    const humanSave = runCli(
      [
        'save',
        '--data-dir',
        dataDir,
        '--project',
        'seguro',
        '--title',
        'Nota con secreto',
        '--content',
        `password = "${secrets.find((s) => s.name === 'password_value')?.value ?? ''}"`,
      ],
      { cwd: workDir },
    );
    transcript.push(humanSave.stdout, humanSave.stderr);
    expect(humanSave.status).toBe(0);

    const searchResult = runCli(
      ['search', `secreto ${githubToken}`, '--data-dir', dataDir, '--project', 'seguro', '--json'],
      { cwd: workDir },
    );
    transcript.push(searchResult.stdout, searchResult.stderr);

    const getResult = runCli(
      ['get', saved.observation.id, '--data-dir', dataDir, '--json'],
      { cwd: workDir },
    );
    transcript.push(getResult.stdout, getResult.stderr);
    for (const secret of secrets) {
      expect(getResult.stdout).not.toContain(secret.value);
      expect(getResult.stderr).not.toContain(secret.value);
    }

    const exportFile = path.join(root, 'export-seguro.json');
    const exportResult = runCli(
      ['export', '--data-dir', dataDir, '--project', 'seguro', '--out', exportFile, '--json'],
      { cwd: workDir },
    );
    transcript.push(exportResult.stdout, exportResult.stderr);
    expect(exportResult.status).toBe(0);
    const exportBytes = fs.readFileSync(exportFile, 'utf8');

    const fullTranscript = transcript.join('\n');
    expect(fullTranscript).not.toContain(githubToken);
    for (const secret of secrets) {
      expect(fullTranscript.includes(secret.value), `transcript leaked ${secret.name}`).toBe(false);
      expect(exportBytes.includes(secret.value), `export leaked ${secret.name}`).toBe(false);
    }

    const dbFiles = readDatabaseFiles(path.join(dataDir, 'memorium.db'));
    expect(dbFiles.length).toBeGreaterThan(0);
    for (const file of dbFiles) {
      const bytes = fs.readFileSync(file);
      for (const secret of secrets) {
        expect(
          bytes.includes(Buffer.from(secret.value, 'utf8')),
          `${path.basename(file)} leaked ${secret.name}`,
        ).toBe(false);
      }
    }
  }, 120_000);
});
