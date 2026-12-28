import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const CLI_PATH = fileURLToPath(new URL('../packages/cli/dist/index.js', import.meta.url));
const cleanups: Array<() => void> = [];

interface CliResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

interface SaveEnvelope {
  ok: boolean;
  data: {
    outcome: string;
    observation: {
      id: string;
      title: string;
      content: string;
      type: string;
      scope: string;
      project: string;
      tags: string[];
      topic_key: string | null;
    };
    capture: {
      redaction: { private_tags_removed: number; secrets_redacted: number };
    };
  };
}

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

function runCli(
  args: string[],
  options: { cwd?: string; input?: string; env?: Record<string, string | undefined> } = {},
): CliResult {
  const result = spawnSync(process.execPath, [CLI_PATH, ...args], {
    cwd: options.cwd ?? process.cwd(),
    input: options.input,
    encoding: 'utf8',
    env: { ...process.env, MEMORIUM_LANG: 'es', ...(options.env ?? {}) },
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function initData(): string {
  const dir = tempDir('memorium-cli-save-');
  const dataDir = path.join(dir, 'data');
  const result = runCli(['init', '--data-dir', dataDir, '--json']);
  expect(result.status, result.stderr).toBe(0);
  return dataDir;
}

function parseSave(result: CliResult, context: string): SaveEnvelope {
  expect(result.status, `${context}: ${result.stderr}`).toBe(0);
  const parsed = JSON.parse(result.stdout) as SaveEnvelope;
  expect(parsed.ok, context).toBe(true);
  return parsed;
}

function invalidArgument(result: CliResult): string {
  expect(result.status).not.toBe(0);
  const parsed = JSON.parse(result.stderr) as { ok: boolean; error: { code: string } };
  expect(parsed.ok).toBe(false);
  expect(parsed.error.code).toBe('invalid_argument');
  return parsed.error.code;
}

describe('memorium save quick positional form', () => {
  it('saves one-line positional text, derives the title, preserves accents/quotes and deduplicates', () => {
    const dataDir = initData();
    const text = 'Decisión: usar "comillas dobles", \'simples\' y tildes (ñandú, acción, corazón).';

    const first = parseSave(
      runCli([
        'save',
        text,
        '--project',
        'demo',
        '--type',
        'decision',
        '--tags',
        'rapido,acentos',
        '--data-dir',
        dataDir,
        '--json',
      ]),
      'quick save',
    );
    expect(first.data.outcome).toBe('created');
    expect(first.data.observation.content).toBe(text);
    expect(first.data.observation.title).toBe(text);
    expect(first.data.observation.type).toBe('decision');
    expect(first.data.observation.project).toBe('demo');
    expect(first.data.observation.tags).toEqual(expect.arrayContaining(['rapido', 'acentos']));

    const duplicate = parseSave(
      runCli(['save', text, '--project', 'demo', '--type', 'decision', '--data-dir', dataDir, '--json']),
      'quick save duplicate',
    );
    expect(duplicate.data.outcome).toBe('deduplicated');
    expect(duplicate.data.observation.id).toBe(first.data.observation.id);
    expect(duplicate.data.observation.title).toBe(text);
  });

  it('derives a readable ~80-character title for long multi-line text', () => {
    const dataDir = initData();
    const longText = [
      'Esta es una memoria extensa con tildes: acción, ñandú y corazón,',
      'que continúa en varias líneas para comprobar el recorte legible del título',
      'automático sin perder el contenido original al guardar la observación completa.',
    ].join('\n');

    const saved = parseSave(
      runCli(['save', longText, '--project', 'demo', '--data-dir', dataDir, '--json']),
      'long quick save',
    );
    const title = saved.data.observation.title;
    expect(saved.data.observation.content).toBe(longText);
    expect(Array.from(title).length).toBeLessThanOrEqual(80);
    expect(title.endsWith('…')).toBe(true);
    expect(title).not.toContain('\n');
    expect(title).toContain('acción');
    const collapsed = longText.replace(/\s+/gu, ' ').trim();
    expect(collapsed.startsWith(title.slice(0, -1))).toBe(true);
    // Cut at a word boundary: the character after the kept prefix is whitespace.
    expect(/\s/u.test(collapsed.charAt(title.length - 1))).toBe(true);
  });

  it('keeps --title/--content, stdin and explicit title overriding derived title', () => {
    const dataDir = initData();

    const explicit = parseSave(
      runCli([
        'save',
        '--title',
        'Título explícito',
        '--content',
        'Contenido explícito con tildes: corazón.',
        '--type',
        'bugfix',
        '--scope',
        'project',
        '--project',
        'demo',
        '--topic-key',
        'demo/tema',
        '--tags',
        'a,b',
        '--data-dir',
        dataDir,
        '--json',
      ]),
      'explicit title/content',
    );
    expect(explicit.data.observation.title).toBe('Título explícito');
    expect(explicit.data.observation.content).toBe('Contenido explícito con tildes: corazón.');
    expect(explicit.data.observation.topic_key).toBe('demo/tema');
    expect(explicit.data.observation.tags).toEqual(expect.arrayContaining(['a', 'b']));

    const withTitle = parseSave(
      runCli([
        'save',
        'Contenido posicional',
        '--title',
        'Título sobre posición',
        '--project',
        'demo',
        '--data-dir',
        dataDir,
        '--json',
      ]),
      'title + positional content',
    );
    expect(withTitle.data.observation.title).toBe('Título sobre posición');
    expect(withTitle.data.observation.content).toBe('Contenido posicional');

    const fromStdin = parseSave(
      runCli(
        ['save', '--title', 'Desde stdin', '--content', '-', '--project', 'demo', '--data-dir', dataDir, '--json'],
        { input: 'Contenido leído desde stdin.\n' },
      ),
      'stdin content',
    );
    expect(fromStdin.data.observation.title).toBe('Desde stdin');
    expect(fromStdin.data.observation.content).toBe('Contenido leído desde stdin.\n');

    const human = runCli(['save', 'Texto rápido humano', '--project', 'demo', '--data-dir', dataDir]);
    expect(human.status, human.stderr).toBe(0);
    expect(human.stdout).toContain('Observación obs_');
    expect(human.stdout).toContain('creada en proyecto "demo".');
  });

  it('preserves validations for missing, conflicting, empty and multiple positional arguments', () => {
    const dataDir = initData();

    invalidArgument(runCli(['save', '--content', 'solo contenido', '--data-dir', dataDir, '--json']));
    invalidArgument(runCli(['save', '--title', 'solo título', '--data-dir', dataDir, '--json']));
    invalidArgument(
      runCli(['save', 'texto', '--content', 'otro', '--data-dir', dataDir, '--json']),
    );
    invalidArgument(runCli(['save', 'uno', 'dos', '--data-dir', dataDir, '--json']));
    invalidArgument(runCli(['save', '   ', '--data-dir', dataDir, '--json']));
    invalidArgument(runCli(['save', '--title', 'x', '--content', '   ', '--data-dir', dataDir, '--json']));
  });
});
