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
  options: {
    cwd?: string;
    input?: string;
    env?: Record<string, string | undefined>;
  } = {},
): CliResult {
  const env: Record<string, string | undefined> = { ...process.env };
  delete env.MEMORIUM_LANG;
  delete env.LC_ALL;
  delete env.LANG;
  for (const [key, value] of Object.entries(options.env ?? {})) {
    if (value === undefined) delete env[key];
    else env[key] = value;
  }
  const result = spawnSync(process.execPath, [CLI_PATH, ...args], {
    cwd: options.cwd ?? process.cwd(),
    input: options.input,
    encoding: 'utf8',
    env,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function initData(extraArgs: string[] = [], env?: Record<string, string | undefined>): string {
  const dir = tempDir('memorium-cli-i18n-');
  const dataDir = path.join(dir, 'data');
  const result = runCli(['init', '--data-dir', dataDir, '--json', ...extraArgs], { env });
  expect(result.status, result.stderr).toBe(0);
  return dataDir;
}

describe('CLI i18n EN/ES', () => {
  it('selects language with --lang, MEMORIUM_LANG and system locale deterministically', () => {
    const enFlag = runCli(['--help', '--lang', 'en'], { env: { LANG: 'es_ES.UTF-8' } });
    expect(enFlag.status).toBe(0);
    expect(enFlag.stdout).toContain('Usage: memorium <command> [options]');
    expect(enFlag.stdout).toContain('--lang <en|es>');
    expect(enFlag.stdout).toContain('MEMORIUM_LANG');
    expect(enFlag.stdout).not.toContain('Uso: memorium');

    const esFlagLeading = runCli(['--lang', 'es', '--help'], { env: { LANG: 'en_US.UTF-8' } });
    expect(esFlagLeading.status).toBe(0);
    expect(esFlagLeading.stdout).toContain('Uso: memorium <comando> [opciones]');
    expect(esFlagLeading.stdout).toContain('--lang <en|es>');
    expect(esFlagLeading.stdout).not.toContain('Usage: memorium');

    const enEnv = runCli(['--help'], { env: { MEMORIUM_LANG: 'en', LANG: 'es_ES.UTF-8' } });
    expect(enEnv.stdout).toContain('Usage: memorium');
    expect(enEnv.stdout).not.toContain('Uso: memorium');

    const esEnv = runCli(['--help'], { env: { MEMORIUM_LANG: 'es', LANG: 'en_US.UTF-8' } });
    expect(esEnv.stdout).toContain('Uso: memorium');
    expect(esEnv.stdout).not.toContain('Usage: memorium');

    const flagOverridesEnv = runCli(['--help'], {
      env: { MEMORIUM_LANG: 'es', LANG: 'es_ES.UTF-8' },
    });
    expect(flagOverridesEnv.stdout).toContain('Uso: memorium');
    const enOverride = runCli(['--help', '--lang', 'en'], {
      env: { MEMORIUM_LANG: 'es', LANG: 'es_ES.UTF-8' },
    });
    expect(enOverride.stdout).toContain('Usage: memorium');

    const systemEs = runCli(['--help'], { env: { LANG: 'es_ES.UTF-8' } });
    expect(systemEs.stdout).toContain('Uso: memorium');
    const systemFr = runCli(['--help'], { env: { LANG: 'fr_FR.UTF-8' } });
    expect(systemFr.stdout).toContain('Usage: memorium');
    const lcAllWins = runCli(['--help'], {
      env: { LC_ALL: 'en_US.UTF-8', LANG: 'es_ES.UTF-8' },
    });
    expect(lcAllWins.stdout).toContain('Usage: memorium');
  });

  it('localizes command help and rejects unsupported --lang values', () => {
    const enSave = runCli(['save', '--help', '--lang', 'en'], { env: { LANG: 'es_ES.UTF-8' } });
    expect(enSave.status).toBe(0);
    expect(enSave.stdout).toContain('Usage: memorium save');
    expect(enSave.stdout).toContain('quick save');
    expect(enSave.stdout).toContain('--lang <en|es>');
    expect(enSave.stdout).not.toContain('Uso: memorium');

    const esSave = runCli(['help', 'save', '--lang', 'es'], { env: { LANG: 'en_US.UTF-8' } });
    expect(esSave.status).toBe(0);
    expect(esSave.stdout).toContain('Uso: memorium save');
    expect(esSave.stdout).toContain('guardado rápido');
    expect(esSave.stdout).toContain('--lang <en|es>');
    expect(esSave.stdout).not.toContain('Usage: memorium');

    const invalid = runCli(['--help', '--lang', 'fr'], { env: { LANG: 'en_US.UTF-8' } });
    expect(invalid.status).toBe(1);
    expect(invalid.stdout).toBe('');
    expect(invalid.stderr).toContain('error [invalid_argument]');
    expect(invalid.stderr).toContain('fr');

    const invalidSpanishLocale = runCli(['--help', '--lang', 'fr'], {
      env: { LANG: 'es_ES.UTF-8' },
    });
    expect(invalidSpanishLocale.status).toBe(1);
    expect(invalidSpanishLocale.stderr).toContain('error [invalid_argument]');
    expect(invalidSpanishLocale.stderr).toContain('Unsupported --lang value "fr"');
    expect(invalidSpanishLocale.stderr).not.toContain('Valor de --lang no soportado');

    const invalidJson = runCli(['--help', '--lang', 'fr', '--json'], { env: { LANG: 'en_US.UTF-8' } });
    expect(invalidJson.status).toBe(1);
    expect((JSON.parse(invalidJson.stderr) as { error: { code: string } }).error.code).toBe(
      'invalid_argument',
    );
  });

  it('localizes init, doctor and search human output while keeping JSON unchanged', () => {
    const dir = tempDir('memorium-cli-i18n-run-');
    const dataDir = path.join(dir, 'data');
    const initEn = runCli(['init', '--data-dir', dataDir, '--lang', 'en'], {
      env: { LANG: 'es_ES.UTF-8' },
    });
    expect(initEn.status, initEn.stderr).toBe(0);
    expect(initEn.stdout).toContain('Memorium initialized at');
    expect(initEn.stdout).not.toContain('Memorium inicializado');

    const doctorEn = runCli(['doctor', '--data-dir', dataDir, '--lang', 'en'], {
      env: { LANG: 'es_ES.UTF-8' },
    });
    expect(doctorEn.status, doctorEn.stderr).toBe(0);
    expect(doctorEn.stdout).toContain('healthy: yes');
    expect(doctorEn.stdout).toContain('[ok] migrations:');
    expect(doctorEn.stdout).toContain('counts: observations=');
    expect(doctorEn.stdout).not.toContain('sano:');
    expect(doctorEn.stdout).not.toContain('recuentos:');

    const doctorEs = runCli(['doctor', '--data-dir', dataDir, '--lang', 'es'], {
      env: { LANG: 'en_US.UTF-8' },
    });
    expect(doctorEs.status, doctorEs.stderr).toBe(0);
    expect(doctorEs.stdout).toContain('sano: sí');
    expect(doctorEs.stdout).toContain('[ok] migraciones:');
    expect(doctorEs.stdout).toContain('recuentos: observaciones=');
    expect(doctorEs.stdout).not.toContain('healthy:');
    expect(doctorEs.stdout).not.toContain('[ok] migrations:');

    const doctorEnJson = runCli(['doctor', '--data-dir', dataDir, '--json', '--lang', 'en']);
    const doctorEsJson = runCli(['doctor', '--data-dir', dataDir, '--json', '--lang', 'es']);
    const enData = JSON.parse(doctorEnJson.stdout) as { ok: boolean; data: { healthy: boolean } };
    const esData = JSON.parse(doctorEsJson.stdout) as { ok: boolean; data: { healthy: boolean } };
    expect(enData.ok).toBe(true);
    expect(esData.ok).toBe(true);
    expect(esData.data.healthy).toBe(enData.data.healthy);

    const saveEn = runCli(
      [
        'save',
        'Decisión con tildes: acción, ñandú y corazón',
        '--data-dir',
        dataDir,
        '--project',
        'demo',
        '--lang',
        'en',
      ],
      { env: { LANG: 'es_ES.UTF-8' } },
    );
    expect(saveEn.status, saveEn.stderr).toBe(0);
    expect(saveEn.stdout).toContain('Observation obs_');
    expect(saveEn.stdout).toContain('created in project "demo".');
    expect(saveEn.stdout).not.toContain('Observación');

    const saveEs = runCli(
      [
        'save',
        'Otra decisión: acción y corazón',
        '--data-dir',
        dataDir,
        '--project',
        'demo',
        '--lang',
        'es',
      ],
      { env: { LANG: 'en_US.UTF-8' } },
    );
    expect(saveEs.status, saveEs.stderr).toBe(0);
    expect(saveEs.stdout).toContain('Observación obs_');
    expect(saveEs.stdout).toContain('creada en proyecto "demo".');
    expect(saveEs.stdout).not.toContain('Observation obs_');

    const searchEn = runCli(
      ['search', 'tildes', '--data-dir', dataDir, '--project', 'demo', '--lang', 'en'],
      { env: { LANG: 'es_ES.UTF-8' } },
    );
    expect(searchEn.status, searchEn.stderr).toBe(0);
    expect(searchEn.stdout).toContain('Results:');
    expect(searchEn.stdout).toContain('[complete]');
    expect(searchEn.stdout).toContain('(discovery/project/approved, fresh)');
    expect(searchEn.stdout).not.toContain('Resultados:');
    expect(searchEn.stdout).not.toContain('completa');

    const searchEs = runCli(
      ['search', 'tildes', '--data-dir', dataDir, '--project', 'demo', '--lang', 'es'],
      { env: { LANG: 'en_US.UTF-8' } },
    );
    expect(searchEs.status, searchEs.stderr).toBe(0);
    expect(searchEs.stdout).toContain('Resultados:');
    expect(searchEs.stdout).toContain('[completa]');
    expect(searchEs.stdout).toContain('(discovery/proyecto/aprobada, fresca)');
    expect(searchEs.stdout).not.toContain('Results:');
    expect(searchEs.stdout).not.toContain('complete');

    const noMatchEn = runCli(
      ['search', 'zzzznoexiste', '--data-dir', dataDir, '--project', 'demo', '--lang', 'en'],
    );
    expect(noMatchEn.stdout).toContain('No results (no_match).');
    expect(noMatchEn.stdout).not.toContain('Sin resultados');

    const noMatchEs = runCli(
      ['search', 'zzzznoexiste', '--data-dir', dataDir, '--project', 'demo', '--lang', 'es'],
    );
    expect(noMatchEs.stdout).toContain('Sin resultados (no_match).');
    expect(noMatchEs.stdout).not.toContain('No results');

    const searchJsonEn = runCli([
      'search',
      'tildes',
      '--data-dir',
      dataDir,
      '--project',
      'demo',
      '--json',
      '--lang',
      'en',
    ]);
    const searchJsonEs = runCli([
      'search',
      'tildes',
      '--data-dir',
      dataDir,
      '--project',
      'demo',
      '--json',
      '--lang',
      'es',
    ]);
    const enPayload = JSON.parse(searchJsonEn.stdout) as {
      ok: boolean;
      data: { count: number; results: Array<{ id: string; match: string }> };
    };
    const esPayload = JSON.parse(searchJsonEs.stdout) as { ok: boolean; data: { count: number } };
    expect(enPayload.ok).toBe(true);
    expect(esPayload.ok).toBe(true);
    expect(esPayload.data.count).toBe(enPayload.data.count);
    expect(enPayload.data.results.length).toBeGreaterThan(0);
  });

  it('localizes main error and usage messages', () => {
    const dataDir = initData();
    const missingEn = runCli(['search', '--data-dir', dataDir, '--lang', 'en']);
    expect(missingEn.status).toBe(1);
    expect(missingEn.stderr).toContain('error [invalid_argument]: Missing search query.');
    expect(missingEn.stderr).toContain('remediation:');

    const missingEs = runCli(['search', '--data-dir', dataDir, '--lang', 'es']);
    expect(missingEs.status).toBe(1);
    expect(missingEs.stderr).toContain('error [invalid_argument]: Falta la consulta de búsqueda.');
    expect(missingEs.stderr).toContain('remediación:');

    const unknownEn = runCli(['nope', '--lang', 'en']);
    expect(unknownEn.status).toBe(1);
    expect(unknownEn.stderr).toContain('Unknown command.');
    const unknownEs = runCli(['nope', '--lang', 'es']);
    expect(unknownEs.status).toBe(1);
    expect(unknownEs.stderr).toContain('Comando desconocido.');

    const missingContentEs = runCli([
      'save',
      '--title',
      'Solo título',
      '--data-dir',
      dataDir,
      '--lang',
      'es',
    ]);
    expect(missingContentEs.status).toBe(1);
    expect(missingContentEs.stderr).toContain('Falta --content.');
  });
});
