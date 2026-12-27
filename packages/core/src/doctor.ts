import fs from 'node:fs';
import path from 'node:path';
import { databasePathForDataDir, DATABASE_FILENAME } from './paths.js';
import { MemoriumError } from './errors.js';
import type { RepositoryDiagnostics } from './repository.js';
import { SqliteDatabase } from './store/sqlite.js';
import { SqliteRepository } from './store/sqlite-repository.js';
import type { MigrationState } from './store/migrations.js';
import { verifyAuditLog } from './audit.js';
import { evaluateBackupHealth, readBackupState } from './backup.js';
import { syncHealthChecks, verifyGitSyncDirectory } from './sync.js';

export interface DoctorCheck {
  id: string;
  ok: boolean;
  detail: string;
}

export interface DoctorReport {
  healthy: boolean;
  checks: DoctorCheck[];
  schema_version: number;
  migrations: MigrationState;
  pragmas: {
    journal_mode: string;
    foreign_keys: number;
    busy_timeout: number;
    synchronous: number;
  };
  counts: Record<string, number>;
}

const REQUIRED_TABLES = [
  'schema_migrations',
  'workspaces',
  'actors',
  'projects',
  'project_aliases',
  'sessions',
  'observations',
  'observation_versions',
  'tags',
  'observation_tags',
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
  'project_contexts',
  'project_context_versions',
  'decision_rules',
  'decision_journal',
  'observation_embeddings',
  'memory_consolidations',
  'vault_index_entries',
  'vault_index_state',
  'vault_writebacks',
  'node_identity',
  'sync_mutations',
  'sync_tombstones',
  'sync_conflicts',
  'sync_targets',
  'sync_chunks',
  'sync_chunk_targets',
  'sync_offline_queue',
  'import_batches',
  'import_batch_items',
  'work_leases',
  'automation_runs',
  'automation_decisions',
] as const;

export function doctorReportFromDiagnostics(diag: RepositoryDiagnostics): DoctorReport {
  const tableSet = new Set(diag.schema_tables);
  const missingTables = REQUIRED_TABLES.filter((table) => !tableSet.has(table));
  const migrationsOk = diag.migrations.ok;
  const integrityOk = diag.integrity.length > 0 && diag.integrity.every((line) => line === 'ok');
  const ftsOk = diag.fts_ok === true;
  const pragmasOk =
    diag.journal_mode === 'wal' &&
    diag.foreign_keys === 1 &&
    diag.busy_timeout >= 5_000 &&
    diag.synchronous === 1;
  const workspaceOk = (diag.counts.workspaces ?? 0) > 0 && (diag.counts.actors ?? 0) > 0;

  const checks: DoctorCheck[] = [
    {
      id: 'migrations',
      ok: migrationsOk,
      detail: migrationsOk
        ? `schema version ${diag.migrations.currentVersion}`
        : `pending=${diag.migrations.pending.join(',') || 'none'} checksum_mismatches=${diag.migrations.checksumMismatches.join(',') || 'none'} unknown=${diag.migrations.unknownVersions.join(',') || 'none'}`,
    },
    {
      id: 'schema',
      ok: missingTables.length === 0,
      detail: missingTables.length === 0 ? 'required tables present' : `missing: ${missingTables.join(', ')}`,
    },
    {
      id: 'integrity',
      ok: integrityOk,
      detail: integrityOk ? 'ok' : diag.integrity.slice(0, 5).join('; ') || 'no result',
    },
    {
      id: 'foreign_keys',
      ok: diag.foreign_key_violations === 0,
      detail:
        diag.foreign_key_violations === 0
          ? 'no violations'
          : `${diag.foreign_key_violations} violation(s)`,
    },
    {
      id: 'fts',
      ok: ftsOk,
      detail:
        diag.fts_ok === null
          ? 'observation_fts missing'
          : diag.fts_ok
            ? 'integrity-check ok'
            : 'integrity-check failed',
    },
    {
      id: 'pragmas',
      ok: pragmasOk,
      detail: `journal_mode=${diag.journal_mode} foreign_keys=${diag.foreign_keys} busy_timeout=${diag.busy_timeout} synchronous=${diag.synchronous}`,
    },
    {
      id: 'workspace',
      ok: workspaceOk,
      detail: `workspaces=${diag.counts.workspaces ?? 0} actors=${diag.counts.actors ?? 0}`,
    },
  ];

  return {
    healthy: checks.every((check) => check.ok),
    checks,
    schema_version: diag.migrations.currentVersion,
    migrations: diag.migrations,
    pragmas: {
      journal_mode: diag.journal_mode,
      foreign_keys: diag.foreign_keys,
      busy_timeout: diag.busy_timeout,
      synchronous: diag.synchronous,
    },
    counts: diag.counts,
  };
}

export function runDoctor(
  dataDir: string,
  options: { syncDir?: string | undefined; cwd?: string | undefined } = {},
): DoctorReport {
  const dbPath = databasePathForDataDir(dataDir);
  if (!fs.existsSync(dbPath)) {
    throw new MemoriumError(
      'not_found',
      'Database has not been initialized.',
      'Run "memorium init" first.',
      { database: DATABASE_FILENAME },
    );
  }
  const db = new SqliteDatabase(dbPath, { applyMigrations: false });
  try {
    const repo = new SqliteRepository(db);
    const diagnostics = repo.getDiagnostics();
    const base = doctorReportFromDiagnostics(diagnostics);
    let audit = { ok: true, entries: 0, broken: null as number | null, reason: null as string | null };
    try {
      const verification = verifyAuditLog(repo);
      audit = {
        ok: verification.ok,
        entries: verification.entries,
        broken: verification.broken_at_seq,
        reason: verification.reason,
      };
    } catch (error) {
      audit = {
        ok: false,
        entries: 0,
        broken: null,
        reason: error instanceof Error ? error.message : 'audit verification failed',
      };
    }
    const backupState = readBackupState(dataDir);
    const backup = evaluateBackupHealth({ dataDir });
    const backupCheck = backupState.latest
      ? {
          id: 'backup',
          ok: backup.ok,
          detail: backup.detail,
        }
      : {
          id: 'backup',
          ok: true,
          detail: 'no backup registered yet (run "memorium backup")',
        };
    const syncChecks = syncHealthChecks(repo);
    const syncDir = options.syncDir ?? path.join(options.cwd ?? process.cwd(), '.memorium-sync');
    let manifestCheck: DoctorCheck;
    if (fs.existsSync(syncDir)) {
      const verified = verifyGitSyncDirectory(syncDir);
      manifestCheck = {
        id: 'sync_manifest',
        ok: verified.manifest_ok && verified.corrupt_chunks.length === 0 && verified.errors.length === 0,
        detail:
          verified.manifest_ok && verified.corrupt_chunks.length === 0 && verified.errors.length === 0
            ? `${verified.entries} manifest entries, ${verified.ok_chunks} chunks verified`
            : `errors=${verified.errors.join('; ') || 'none'} corrupt=${verified.corrupt_chunks.length}`,
      };
    } else {
      manifestCheck = {
        id: 'sync_manifest',
        ok: true,
        detail: 'no .memorium-sync directory in cwd (git sync not initialized here)',
      };
    }
    const checks = [
      ...base.checks,
      {
        id: 'audit_chain',
        ok: audit.ok,
        detail: audit.ok
          ? `verified ${audit.entries} entries`
          : `broken at seq ${audit.broken ?? 'unknown'} (${audit.reason ?? 'unknown'})`,
      },
      backupCheck,
      ...syncChecks,
      manifestCheck,
    ];
    return {
      ...base,
      checks,
      healthy: checks.every((check) => check.ok),
    };
  } finally {
    db.close();
  }
}
