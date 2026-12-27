import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import {
  MemoriumError,
  MemoryService,
  MIGRATIONS,
  migrationChecksum,
  runDoctor,
  SqliteDatabase,
  SqliteRepository,
} from '@memorium/core';
import { createTempDir } from './helpers.js';

describe('SQLite store, migrations and doctor', () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  });

  function tempDir(): string {
    const { dir, cleanup } = createTempDir('memorium-store-');
    cleanups.push(cleanup);
    return dir;
  }

  it('opens with WAL, busy_timeout, foreign_keys, synchronous=NORMAL and FTS5 schema', () => {
    const dir = tempDir();
    const dbPath = path.join(dir, 'memorium.db');
    const db = new SqliteDatabase(dbPath);
    cleanups.push(() => db.close());
    const repo = new SqliteRepository(db);
    const diag = repo.getDiagnostics();

    expect(diag.journal_mode).toBe('wal');
    expect(diag.foreign_keys).toBe(1);
    expect(diag.busy_timeout).toBe(5000);
    expect(diag.synchronous).toBe(1);
    expect(diag.integrity).toEqual(['ok']);
    expect(diag.foreign_key_violations).toBe(0);
    expect(diag.fts_ok).toBe(true);
    expect(diag.migrations.ok).toBe(true);
    expect(diag.migrations.currentVersion).toBe(6);
    expect(diag.migrations.applied).toHaveLength(6);
    expect(diag.migrations.applied[0]?.checksum).toBe(
      migrationChecksum(MIGRATIONS[0]?.sql ?? ''),
    );
    expect(diag.migrations.applied[1]?.checksum).toBe(
      migrationChecksum(MIGRATIONS[1]?.sql ?? ''),
    );
    expect(diag.migrations.applied[2]?.checksum).toBe(
      migrationChecksum(MIGRATIONS[2]?.sql ?? ''),
    );
    expect(diag.migrations.applied[3]?.checksum).toBe(
      migrationChecksum(MIGRATIONS[3]?.sql ?? ''),
    );
    for (const table of [
      'workspaces',
      'actors',
      'projects',
      'project_aliases',
      'sessions',
      'observations',
      'observation_versions',
      'observation_tags',
      'tags',
      'relations',
      'prompts',
      'ledger_events',
      'observation_fts',
      'session_finalizations',
      'idempotency_records',
      'skills',
      'skill_versions',
      'skill_outcomes',
      'skill_candidates',
      'skills_fts',
      'memberships',
      'tokens',
      'bootstrap_tokens',
      'ui_sessions',
      'approval_requests',
      'privacy_reviews',
      'audit_log',
      'schema_migrations',
    ]) {
      expect(diag.schema_tables).toContain(table);
    }

    const service = new MemoryService({ repository: repo, cwd: dir });
    expect(service.init().schema_version).toBe(6);
    expect(fs.existsSync(dbPath)).toBe(true);
  });

  it('rejects a tampered migration checksum on open and doctor reports it unhealthy', () => {
    const dir = tempDir();
    const dbPath = path.join(dir, 'memorium.db');
    new SqliteDatabase(dbPath).close();

    const raw = new DatabaseSync(dbPath);
    raw.exec("UPDATE schema_migrations SET checksum = 'tampered' WHERE version = 1");
    raw.close();

    try {
      new SqliteDatabase(dbPath);
      expect.unreachable('open should fail with a checksum mismatch');
    } catch (error) {
      expect(error).toBeInstanceOf(MemoriumError);
      expect((error as MemoriumError).code).toBe('migration_failed');
      expect((error as MemoriumError).message).toMatch(/checksum mismatch/i);
    }

    const report = runDoctor(dir);
    expect(report.healthy).toBe(false);
    const migrations = report.checks.find((check) => check.id === 'migrations');
    expect(migrations?.ok).toBe(false);
    expect(report.migrations.checksumMismatches).toEqual([1]);
  });

  it('rejects a database from a newer schema version', () => {
    const dir = tempDir();
    const dbPath = path.join(dir, 'memorium.db');
    new SqliteDatabase(dbPath).close();
    const raw = new DatabaseSync(dbPath);
    raw
      .prepare(
        'INSERT INTO schema_migrations(version, name, applied_at, checksum) VALUES (?, ?, ?, ?)',
      )
      .run(99, 'future', '2026-12-26T00:00:00.000Z', 'future-checksum');
    raw.close();

    try {
      new SqliteDatabase(dbPath);
      expect.unreachable('open should reject a newer schema');
    } catch (error) {
      expect(error).toBeInstanceOf(MemoriumError);
      expect((error as MemoriumError).code).toBe('migration_failed');
      expect((error as MemoriumError).message).toMatch(/newer than this build supports/);
    }
  });

  it('doctor reports healthy after init and unhealthy for a missing database', () => {
    const dir = tempDir();
    const db = new SqliteDatabase(path.join(dir, 'memorium.db'));
    const repo = new SqliteRepository(db);
    const service = new MemoryService({ repository: repo, cwd: dir });
    service.save({ project: 'demo', title: 'Demo', content: 'Contenido de prueba.' });
    db.close();

    const report = runDoctor(dir);
    expect(report.healthy).toBe(true);
    expect(report.schema_version).toBe(6);
    expect(report.checks.every((check) => check.ok)).toBe(true);
    expect(report.pragmas.journal_mode).toBe('wal');
    expect(report.pragmas.busy_timeout).toBe(5000);
    expect(report.counts.observations).toBe(1);

    const emptyDir = tempDir();
    expect(() => runDoctor(emptyDir)).toThrowError(MemoriumError);
    try {
      runDoctor(emptyDir);
    } catch (error) {
      expect((error as MemoriumError).code).toBe('not_found');
    }
  });

  it('persists data across reopen and keeps FTS/triggers consistent after tag and content changes', () => {
    const dir = tempDir();
    const dbPath = path.join(dir, 'memorium.db');
    const db = new SqliteDatabase(dbPath);
    const repo = new SqliteRepository(db);
    const service = new MemoryService({ repository: repo, cwd: dir });
    const saved = service.save({
      project: 'demo',
      title: 'Etiquetas y FTS',
      content: 'Contenido inicial con palabra clave.',
      tags: ['uno', 'dos'],
    });
    expect(service.search({ project: 'demo', query: 'uno' }).count).toBe(1);
    expect(service.search({ project: 'demo', query: 'dos' }).count).toBe(1);
    service.updateObservation(saved.observation.id, { tags: ['tres'] });
    expect(service.search({ project: 'demo', query: 'uno' }).count).toBe(0);
    expect(service.search({ project: 'demo', query: 'tres' }).count).toBe(1);
    db.close();

    const db2 = new SqliteDatabase(dbPath);
    cleanups.push(() => db2.close());
    const repo2 = new SqliteRepository(db2);
    const service2 = new MemoryService({ repository: repo2, cwd: dir });
    const loaded = service2.getObservation(saved.observation.id);
    expect(loaded.observation.content).toBe('Contenido inicial con palabra clave.');
    expect(loaded.observation.tags).toEqual(['tres']);
    expect(service2.search({ project: 'demo', query: 'tres' }).count).toBe(1);
    expect(repo2.getDiagnostics().fts_ok).toBe(true);
    expect(repo2.getDiagnostics().integrity).toEqual(['ok']);
  });
});
