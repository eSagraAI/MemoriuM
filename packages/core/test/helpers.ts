import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  MemoryService,
  SqliteDatabase,
  SqliteRepository,
} from '@memorium/core';

export interface MutableClock {
  now: () => Date;
  advanceDays(days: number): void;
  set(iso: string): void;
  iso(): string;
}

export function createClock(initial = '2026-12-26T12:00:00.000Z'): MutableClock {
  let current = Date.parse(initial);
  return {
    now: () => new Date(current),
    advanceDays(days: number) {
      current += days * 86_400_000;
    },
    set(iso: string) {
      current = Date.parse(iso);
    },
    iso: () => new Date(current).toISOString(),
  };
}

export function createTempDir(prefix = 'memorium-test-'): {
  dir: string;
  cleanup: () => void;
} {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  return {
    dir,
    cleanup: () => {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    },
  };
}

export interface TempDb {
  dir: string;
  dbPath: string;
  db: SqliteDatabase;
  repo: SqliteRepository;
  service: MemoryService;
  close: () => void;
}

export function createTempDb(options: {
  now?: () => Date;
  cwd?: string;
  env?: Record<string, string | undefined>;
  settings?: Record<string, unknown>;
  dir?: string;
  dbPath?: string;
} = {}): TempDb {
  const ownDir = options.dir === undefined;
  const dir = options.dir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'memorium-test-'));
  const dbPath = options.dbPath ?? path.join(dir, 'memorium.db');
  const db = new SqliteDatabase(dbPath);
  const repo = new SqliteRepository(db);
  const service = new MemoryService({
    repository: repo,
    cwd: options.cwd ?? dir,
    env: options.env,
    now: options.now,
  });
  if (options.settings) service.updateSettings(options.settings);
  return {
    dir,
    dbPath,
    db,
    repo,
    service,
    close: () => {
      try {
        db.close();
      } finally {
        if (ownDir) {
          fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
        }
      }
    },
  };
}

export function readDatabaseFiles(dbPath: string): string[] {
  const files: string[] = [];
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    const candidate = `${dbPath}${suffix}`;
    if (fs.existsSync(candidate)) files.push(candidate);
  }
  return files;
}
