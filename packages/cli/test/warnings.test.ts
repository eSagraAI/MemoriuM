import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { isSqliteExperimentalWarning } from '../src/warnings.js';

const WARNINGS_PATH = fileURLToPath(new URL('../dist/warnings.js', import.meta.url));

describe('SQLite experimental warning filter', () => {
  it('matches only the node:sqlite ExperimentalWarning', () => {
    expect(
      isSqliteExperimentalWarning(
        'SQLite is an experimental feature and might change at any time',
        ['ExperimentalWarning', null, null],
      ),
    ).toBe(true);
    expect(
      isSqliteExperimentalWarning('SQLite is an experimental feature and might change at any time', [
        { type: 'ExperimentalWarning' },
      ]),
    ).toBe(true);
    expect(
      isSqliteExperimentalWarning('SQLite is an experimental feature and might change at any time', [
        { type: 'ExperimentalWarning', code: 'SQLITE_EXPERIMENTAL' },
      ]),
    ).toBe(true);
    expect(
      isSqliteExperimentalWarning('SQLite is an experimental feature and might change at any time', [
        'DeprecationWarning',
      ]),
    ).toBe(false);
    expect(isSqliteExperimentalWarning('Some other warning', ['ExperimentalWarning'])).toBe(false);
    expect(
      isSqliteExperimentalWarning('SQLite is an experimental feature and might change at any time', [
        { type: 'ExperimentalWarning', code: 'OTHER' },
      ]),
    ).toBe(false);
    expect(
      isSqliteExperimentalWarning(
        new Error('SQLite is an experimental feature and might change at any time'),
        [{ type: 'ExperimentalWarning', code: 'SQLITE' }],
      ),
    ).toBe(true);
  });

  it('installed filter suppresses only the sqlite warning and forwards the rest', () => {
    const script = `import { installSqliteExperimentalWarningFilter } from ${JSON.stringify(pathToFileURL(WARNINGS_PATH).href)};
installSqliteExperimentalWarningFilter();
installSqliteExperimentalWarningFilter();
process.emitWarning('SQLite is an experimental feature and might change at any time', 'ExperimentalWarning');
process.emitWarning('unrelated experimental warning', 'ExperimentalWarning');
process.emitWarning('regular deprecation warning', 'DeprecationWarning');
`;
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      encoding: 'utf8',
    });
    expect(result.status, result.stderr).toBe(0);
    expect(result.stderr).not.toContain('SQLite is an experimental feature');
    expect(result.stderr).toContain('unrelated experimental warning');
    expect(result.stderr).toContain('regular deprecation warning');
  });
});
