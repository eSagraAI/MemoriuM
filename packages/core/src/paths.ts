import os from 'node:os';
import path from 'node:path';
import { MemoriumError } from './errors.js';

export const DATABASE_FILENAME = 'memorium.db';

export function resolveDataDir(options: {
  dataDir?: string | undefined;
  env?: Record<string, string | undefined>;
  home?: string;
} = {}): string {
  const env = options.env ?? process.env;
  const raw =
    options.dataDir ??
    env.MEMORIUM_DATA_DIR ??
    path.join(options.home ?? os.homedir(), '.memorium');
  return path.resolve(raw);
}

export function assertLocalDataDir(dataDir: string): void {
  const normalized = dataDir.replace(/\\/g, '/');
  if (normalized.startsWith('//')) {
    throw new MemoriumError(
      'unavailable',
      'Data directory must be on a local filesystem, not a UNC/network share.',
      'Set MEMORIUM_DATA_DIR or --data-dir to a local path (WAL is unsafe on NFS/SMB).',
    );
  }
}

export function databasePathForDataDir(dataDir: string): string {
  return path.join(dataDir, DATABASE_FILENAME);
}
