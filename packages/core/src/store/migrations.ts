import { createHash } from 'node:crypto';
import { MemoriumError } from '../errors.js';
import { MIGRATION_001_SQL } from './migration-001.js';
import { MIGRATION_002_SQL } from './migration-002.js';
import { MIGRATION_003_SQL } from './migration-003.js';
import { MIGRATION_004_SQL } from './migration-004.js';
import { MIGRATION_005_SQL } from './migration-005.js';
import { MIGRATION_006_SQL } from './migration-006.js';
import { MIGRATION_007_SQL } from './migration-007.js';
import { MIGRATION_008_SQL } from './migration-008.js';
import type { SqliteDatabase } from './sqlite.js';

export interface Migration {
  version: number;
  name: string;
  sql: string;
}

export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: 'initial_schema',
    sql: MIGRATION_001_SQL,
  },
  {
    version: 2,
    name: 'sessions_handoff_and_idempotency',
    sql: MIGRATION_002_SQL,
  },
  {
    version: 3,
    name: 'skills_outcomes_and_ledger',
    sql: MIGRATION_003_SQL,
  },
  {
    version: 4,
    name: 'governance_privacy_selfhost',
    sql: MIGRATION_004_SQL,
  },
  {
    version: 5,
    name: 'contexts_decisions_hybrid_obsidian',
    sql: MIGRATION_005_SQL,
  },
  {
    version: 6,
    name: 'sync_adapters_engram_migration',
    sql: MIGRATION_006_SQL,
  },
  {
    version: 7,
    name: 'automation_work_queue',
    sql: MIGRATION_007_SQL,
  },
  {
    version: 8,
    name: 'native_pin_and_project_lifecycle',
    sql: MIGRATION_008_SQL,
  },
];

export const LATEST_SCHEMA_VERSION = 8;

export function migrationChecksum(sql: string): string {
  return createHash('sha256').update(sql, 'utf8').digest('hex');
}

export interface MigrationState {
  currentVersion: number;
  applied: Array<{ version: number; name: string; applied_at: string; checksum: string }>;
  pending: number[];
  checksumMismatches: number[];
  unknownVersions: number[];
  gap: boolean;
  ok: boolean;
}

function tableExists(db: SqliteDatabase, name: string): boolean {
  const row = db.get(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
    name,
  );
  return Boolean(row);
}

export function verifyMigrations(db: SqliteDatabase): MigrationState {
  const supportedVersion = Math.max(...MIGRATIONS.map((migration) => migration.version));
  if (!tableExists(db, 'schema_migrations')) {
    return {
      currentVersion: 0,
      applied: [],
      pending: MIGRATIONS.map((m) => m.version),
      checksumMismatches: [],
      unknownVersions: [],
      gap: false,
      ok: false,
    };
  }

  const appliedRows = db.all(
    'SELECT version, name, applied_at, checksum FROM schema_migrations ORDER BY version ASC',
  );
  const applied = appliedRows.map((row) => ({
    version: Number(row.version),
    name: String(row.name),
    applied_at: String(row.applied_at),
    checksum: String(row.checksum),
  }));
  const appliedVersions = new Set(applied.map((row) => row.version));
  const knownVersions = new Set(MIGRATIONS.map((migration) => migration.version));

  const checksumMismatches: number[] = [];
  const unknownVersions: number[] = [];
  for (const row of applied) {
    const migration = MIGRATIONS.find((item) => item.version === row.version);
    if (!migration) {
      unknownVersions.push(row.version);
      continue;
    }
    if (migrationChecksum(migration.sql) !== row.checksum) {
      checksumMismatches.push(row.version);
    }
  }

  let gap = false;
  for (const migration of MIGRATIONS) {
    if (!appliedVersions.has(migration.version) && applied.some((row) => row.version > migration.version)) {
      gap = true;
    }
  }

  const pending = MIGRATIONS
    .filter((migration) => !appliedVersions.has(migration.version))
    .map((migration) => migration.version);
  const appliedUnknown = [...appliedVersions].filter((version) => !knownVersions.has(version));

  return {
    currentVersion: applied.length > 0 ? Math.max(...applied.map((row) => row.version)) : 0,
    applied,
    pending,
    checksumMismatches,
    unknownVersions: [...unknownVersions, ...appliedUnknown],
    gap,
    ok:
      pending.length === 0 &&
      checksumMismatches.length === 0 &&
      unknownVersions.length === 0 &&
      appliedUnknown.length === 0 &&
      gap === false &&
      supportedVersion > 0,
  };
}

export function runMigrations(
  db: SqliteDatabase,
  now: () => Date = () => new Date(),
): { applied: number[]; currentVersion: number } {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL,
      checksum TEXT NOT NULL
    ) STRICT;
  `);

  const supportedVersion = Math.max(...MIGRATIONS.map((migration) => migration.version));
  const state = verifyMigrations(db);

  if (state.unknownVersions.length > 0) {
    const newer = Math.max(...state.unknownVersions);
    throw new MemoriumError(
      'migration_failed',
      `Database schema version ${newer} is newer than this build supports (${supportedVersion}).`,
      'Upgrade Memorium before opening this database. Do not downgrade or edit applied migrations.',
      { applied_version: newer, supported_version: supportedVersion },
    );
  }
  if (state.checksumMismatches.length > 0) {
    throw new MemoriumError(
      'migration_failed',
      `Migration checksum mismatch for version ${state.checksumMismatches.join(', ')}.`,
      'Do not modify applied migrations; add a new migration instead.',
      { versions: state.checksumMismatches },
    );
  }
  if (state.gap) {
    throw new MemoriumError(
      'migration_failed',
      'Applied migrations contain a gap.',
      'Restore a consistent database backup or run a supported migration path.',
    );
  }

  const appliedNow: number[] = [];
  for (const migration of MIGRATIONS) {
    if (state.applied.some((row) => row.version === migration.version)) continue;
    const checksum = migrationChecksum(migration.sql);
    const appliedAt = now().toISOString();
    db.transaction(() => {
      db.exec(migration.sql);
      db.run(
        'INSERT INTO schema_migrations(version, name, applied_at, checksum) VALUES (?, ?, ?, ?)',
        migration.version,
        migration.name,
        appliedAt,
        checksum,
      );
    });
    appliedNow.push(migration.version);
  }

  return { applied: appliedNow, currentVersion: supportedVersion };
}
