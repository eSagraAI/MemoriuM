/**
 * Suppresses only Node's ExperimentalWarning emitted when loading `node:sqlite`.
 * Every other warning (including other ExperimentalWarning instances) is forwarded untouched.
 *
 * `process.on('warning')` cannot suppress Node's default warning printout, so the CLI wraps
 * `emitWarning` once, before dynamically importing the module graph that loads `node:sqlite`.
 * The wrapper is narrowly scoped to the SQLite ExperimentalWarning and forwards every other
 * call with its original arguments.
 */
export function isSqliteExperimentalWarning(warning: unknown, args: readonly unknown[]): boolean {
  const message =
    typeof warning === 'string'
      ? warning
      : warning instanceof Error
        ? warning.message
        : '';
  if (!/^SQLite is an experimental feature/i.test(message)) return false;
  const first = args[0];
  let type: unknown;
  let subtype: unknown;
  if (typeof first === 'string') {
    type = first;
  } else if (first !== null && typeof first === 'object') {
    const options = first as { type?: unknown; code?: unknown };
    type = options.type;
    subtype = options.code;
  }
  if (type !== 'ExperimentalWarning') return false;
  if (subtype !== undefined && !/sqlite/i.test(String(subtype))) return false;
  return true;
}

const INSTALLED = Symbol.for('memorium.sqliteExperimentalWarningFilter');

export function installSqliteExperimentalWarningFilter(): void {
  const markerTarget = process as NodeJS.Process & { [INSTALLED]?: boolean };
  if (markerTarget[INSTALLED]) return;
  markerTarget[INSTALLED] = true;
  const originalEmitWarning = process.emitWarning.bind(process);
  process.emitWarning = ((warning: string | Error, ...args: unknown[]) => {
    if (isSqliteExperimentalWarning(warning, args)) return;
    return (originalEmitWarning as (...params: unknown[]) => void)(warning, ...args);
  }) as typeof process.emitWarning;
}
