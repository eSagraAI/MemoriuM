import { verifyAuditLog } from './audit.js';
import { evaluateBackupHealth, type BackupHealth } from './backup.js';
import { syncHealthChecks } from './sync.js';
import { doctorReportFromDiagnostics } from './doctor.js';
import { newId } from './ids.js';
import { MEMORIUM_VERSION } from './export-import.js';
import type { MemoryRepository } from './repository.js';
import type { LedgerEventRow } from './types.js';

export interface HealthCheck {
  id: string;
  ok: boolean;
  critical: boolean;
  detail: string;
}

export interface HealthReport {
  healthy: boolean;
  status: 'ok' | 'degraded' | 'unhealthy';
  version: string;
  profile: string | null;
  schema_version: number;
  checks: HealthCheck[];
  backup: BackupHealth;
  checked_at: string;
  probe_event_id: string | null;
}

export interface HealthOptions {
  repository: MemoryRepository;
  dataDir?: string | undefined;
  workspaceId?: string | undefined;
  actorId?: string | null;
  profile?: string | undefined;
  backupMaxAgeHours?: number | undefined;
  now?: (() => Date) | undefined;
  /** En tests con reloj fijo se puede omitir la sonda persistente. */
  skipLedgerProbe?: boolean | undefined;
}

export function checkMemoryHealth(options: HealthOptions): HealthReport {
  const now = (options.now ?? (() => new Date()))();
  const nowIso = now.toISOString();
  const checks: HealthCheck[] = [];
  const repo = options.repository;

  let diagnostics: ReturnType<MemoryRepository['getDiagnostics']> | null = null;
  let dbAccessible = false;
  try {
    diagnostics = repo.getDiagnostics();
    dbAccessible = true;
  } catch (error) {
    checks.push({
      id: 'database',
      ok: false,
      critical: true,
      detail: error instanceof Error ? error.message : 'database inaccessible',
    });
  }

  if (diagnostics) {
    checks.push({ id: 'database', ok: true, critical: true, detail: 'accessible' });
    const doctor = doctorReportFromDiagnostics(diagnostics);
    const migrations = doctor.checks.find((check) => check.id === 'migrations');
    const schema = doctor.checks.find((check) => check.id === 'schema');
    const integrity = doctor.checks.find((check) => check.id === 'integrity');
    const foreignKeys = doctor.checks.find((check) => check.id === 'foreign_keys');
    const fts = doctor.checks.find((check) => check.id === 'fts');
    checks.push({
      id: 'migrations',
      ok: migrations?.ok === true,
      critical: true,
      detail: migrations?.detail ?? 'unknown',
    });
    checks.push({
      id: 'schema',
      ok: schema?.ok === true,
      critical: true,
      detail: schema?.detail ?? 'unknown',
    });
    checks.push({
      id: 'integrity',
      ok: integrity?.ok === true,
      critical: true,
      detail: integrity?.detail ?? 'unknown',
    });
    checks.push({
      id: 'foreign_keys',
      ok: foreignKeys?.ok === true,
      critical: true,
      detail: foreignKeys?.detail ?? 'unknown',
    });
    checks.push({
      id: 'fts',
      ok: fts?.ok === true,
      critical: true,
      detail: fts?.detail ?? 'unknown',
    });

    const audit = verifyAuditLog(repo);
    checks.push({
      id: 'audit_chain',
      ok: audit.ok,
      critical: true,
      detail: audit.ok
        ? `verified ${audit.entries} entries`
        : `broken at seq ${audit.broken_at_seq ?? 'unknown'} (${audit.reason ?? 'unknown'})`,
    });
  }

  let probeId: string | null = null;
  if (!dbAccessible) {
    checks.push({
      id: 'ledger',
      ok: false,
      critical: true,
      detail: 'skipped because database is inaccessible',
    });
  } else if (options.skipLedgerProbe) {
    checks.push({
      id: 'ledger',
      ok: true,
      critical: true,
      detail: 'probe skipped by configuration',
    });
  } else {
    try {
      const workspaceId =
        options.workspaceId ?? repo.listWorkspaces()[0]?.id ?? 'health_probe';
      const probe: LedgerEventRow = {
        id: newId('ledger', now.getTime()),
        ts: nowIso,
        workspace_id: workspaceId,
        project_id: null,
        session_id: null,
        actor_id: options.actorId ?? null,
        host: null,
        event_type: 'health',
        entity_type: 'system',
        entity_id: null,
        query_hash: null,
        trigger: 'health_probe',
        latency_ms: 0,
        tokens_estimate: null,
        metadata_json: JSON.stringify({ probe: true, version: MEMORIUM_VERSION }),
      };
      repo.insertLedgerEvent(probe);
      const recent = repo.listLedgerEvents(workspaceId, 20);
      const written = recent.some((event) => event.id === probe.id);
      probeId = probe.id;
      checks.push({
        id: 'ledger',
        ok: written,
        critical: true,
        detail: written ? 'ledger write probe persisted' : 'ledger write probe not readable',
      });
    } catch (error) {
      checks.push({
        id: 'ledger',
        ok: false,
        critical: true,
        detail: error instanceof Error ? error.message : 'ledger write failed',
      });
    }
  }

  const backup = evaluateBackupHealth({
    dataDir: options.dataDir,
    ...(options.backupMaxAgeHours !== undefined
      ? { maxAgeHours: options.backupMaxAgeHours }
      : {}),
    now,
  });
  checks.push({
    id: 'backup',
    ok: backup.ok,
    critical: false,
    detail: backup.detail,
  });

  if (diagnostics) {
    const syncChecks = syncHealthChecks(repo, {
      now: nowIso,
      ...(options.workspaceId ? { workspaceId: options.workspaceId } : {}),
    });
    const syncOk = syncChecks.every((check) => check.ok);
    checks.push({
      id: 'sync',
      ok: syncOk,
      critical: false,
      detail: syncChecks
        .map((check) => `${check.id}: ${check.ok ? 'ok' : 'attention'} (${check.detail})`)
        .join('; '),
    });
  }

  const criticalOk = checks.filter((check) => check.critical).every((check) => check.ok);
  const allOk = checks.every((check) => check.ok);
  const healthy = criticalOk;
  return {
    healthy,
    status: !criticalOk ? 'unhealthy' : allOk ? 'ok' : 'degraded',
    version: MEMORIUM_VERSION,
    profile: options.profile ?? null,
    schema_version: diagnostics?.migrations.currentVersion ?? 0,
    checks,
    backup,
    checked_at: nowIso,
    probe_event_id: probeId,
  };
}
