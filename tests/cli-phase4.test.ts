import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';

const CLI_PATH = fileURLToPath(new URL('../packages/cli/dist/index.js', import.meta.url));

function makeDir(prefix = 'memorium-cli4-'): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

interface CliRun {
  status: number | null;
  stdout: string;
  stderr: string;
  json: Record<string, unknown> | null;
}

function runCli(
  dataDir: string,
  args: string[],
  options: { env?: Record<string, string | undefined>; input?: string; cwd?: string } = {},
): CliRun {
  const env: Record<string, string | undefined> = { ...process.env };
  delete env.MEMORIUM_BACKUP_PASSPHRASE;
  delete env.MEMORIUM_BACKUP_PASSPHRASE_FILE;
  delete env.MEMORIUM_ACTOR_KEY;
  for (const [key, value] of Object.entries(options.env ?? {})) {
    if (value === undefined) delete env[key];
    else env[key] = value;
  }
  const result = spawnSync(
    process.execPath,
    [CLI_PATH, ...args, '--data-dir', dataDir, '--json'],
    {
      cwd: options.cwd ?? dataDir,
      encoding: 'utf8',
      env,
      ...(options.input !== undefined ? { input: options.input } : {}),
    },
  );
  let json: Record<string, unknown> | null = null;
  try {
    json = JSON.parse(result.stdout) as Record<string, unknown>;
  } catch {
    try {
      json = JSON.parse(result.stderr) as Record<string, unknown>;
    } catch {
      json = null;
    }
  }
  return { status: result.status, stdout: result.stdout, stderr: result.stderr, json };
}

function dataOf<T = Record<string, unknown>>(run: CliRun): T {
  expect(run.status, run.stderr || run.stdout).toBe(0);
  expect(run.json?.ok).toBe(true);
  return (run.json as { data: T }).data;
}

describe('CLI Fase 4 — workspaces, RBAC, aprobaciones, privacidad, audit, backup/restore', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0).reverse()) {
      try {
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
      } catch {
        // Windows may hold handles briefly.
      }
    }
  });

  function temp(): string {
    const dir = makeDir();
    dirs.push(dir);
    return dir;
  }

  it('operaciones de workspace, membership, tokens y bootstrap por CLI (sin secretos en listados)', () => {
    const dir = temp();
    const created = dataOf<{
      workspace: { id: string; slug: string };
      owner: { actor_id: string; actor_key: string };
      bootstrap_token: string;
    }>(runCli(dir, ['workspace', 'create', '--slug', 'acme', '--name', 'Acme', '--kind', 'team', '--owner-key', 'boss']));
    expect(created.workspace.slug).toBe('acme');
    expect(created.bootstrap_token).toMatch(/^mboot_/);
    expect(created.owner.actor_key).toBe('boss');

    const list = dataOf<{ workspaces: Array<{ slug: string; id: string }> }>(runCli(dir, ['workspace', 'list']));
    expect(list.workspaces.map((w) => w.slug)).toEqual(['acme']);

    const boot2 = dataOf<{ bootstrap_token: string; workspace_slug: string }>(
      runCli(dir, ['workspace', 'bootstrap', '--workspace', 'acme']),
    );
    expect(boot2.bootstrap_token).toMatch(/^mboot_/);
    expect(boot2.workspace_slug).toBe('acme');

    const member = dataOf<{ actor_id: string; actor_key: string; role: string }>(
      runCli(dir, ['membership', 'add', '--workspace', 'acme', '--actor-key', 'ana', '--actor-name', 'Ana', '--role', 'member']),
    );
    expect(member.role).toBe('member');
    const members = dataOf<{ memberships: Array<{ actor_key: string; role: string }> }>(
      runCli(dir, ['membership', 'list', '--workspace', 'acme']),
    );
    expect(members.memberships.some((m) => m.actor_key === 'ana')).toBe(true);

    const tokenCreated = dataOf<{
      token: string;
      token_meta: { id: string; prefix: string; scopes: Record<string, unknown> };
      actor: { actor_key: string };
    }>(
      runCli(dir, [
        'token', 'create', '--workspace', 'acme', '--actor-key', 'ana', '--role', 'member',
        '--label', 'ci', '--expires-days', '7', '--scopes', '{"profile":"agent","scopes":["project","team"]}',
      ]),
    );
    expect(tokenCreated.token).toMatch(/^mrm_[a-z0-9]{8}_[A-Za-z0-9_-]{16,}$/);
    expect(tokenCreated.token_meta.scopes.role).toBe('member');
    const secretPart = tokenCreated.token.split('_').slice(2).join('_');
    expect(JSON.stringify(tokenCreated.token_meta)).not.toContain(secretPart);

    const tokenList = runCli(dir, ['token', 'list', '--workspace', 'acme']);
    expect(tokenList.status).toBe(0);
    expect(tokenList.stdout).not.toContain(secretPart);
    expect(tokenList.stdout).not.toContain('secret_hash');

    const revoked = dataOf<{ revoked: boolean; token: { id: string } }>(
      runCli(dir, ['token', 'revoke', '--workspace', 'acme', '--id', tokenCreated.token_meta.id]),
    );
    expect(revoked.revoked).toBe(true);

    const ownerToken = dataOf<{ token: string }>(
      runCli(dir, ['token', 'create', '--workspace', 'acme', '--actor-key', 'boss', '--role', 'owner']),
    );
    expect(ownerToken.token).toMatch(/^mrm_/);

    // No se puede quitar el último owner.
    const removeOwner = runCli(dir, ['membership', 'remove', '--workspace', 'acme', '--actor-id', created.owner.actor_id]);
    expect(removeOwner.status).toBe(1);
    expect((removeOwner.json?.error as { code?: string } | undefined)?.code).toBe('invalid_argument');

    const removeAna = dataOf<{ removed: boolean }>(
      runCli(dir, ['membership', 'remove', '--workspace', 'acme', '--actor-key', 'ana']),
    );
    expect(removeAna.removed).toBe(true);
  });

  it('approval, privacy, forget-subject y audit por CLI; manipulación del audit detectada', () => {
    const dir = temp();
    // Workspace personal por defecto para que los comandos locales (save/skill) operen en él.
    dataOf(runCli(dir, ['workspace', 'create', '--slug', 'personal', '--name', 'Personal', '--kind', 'personal']));

    const saved = dataOf<{ observation: { id: string; status: string; scope: string } }>(
      runCli(dir, [
        'save', '--title', 'Propuesta equipo', '--content', 'Contenido para aprobación y privacidad.',
        '--project', 'cli-demo', '--scope', 'team',
      ]),
    );
    expect(saved.observation.status).toBe('draft');

    const approvals = dataOf<{ approvals: Array<{ id: string; entity_id: string; status: string }>; count: number }>(
      runCli(dir, ['approval', 'list', '--status', 'pending']),
    );
    const request = approvals.approvals.find((a) => a.entity_id === saved.observation.id);
    expect(request).toBeDefined();

    const rejectedNoReason = runCli(dir, ['approval', 'decide', request!.id, '--decision', 'reject']);
    expect(rejectedNoReason.status).toBe(1);
    const approved = dataOf<{ result: { approved: boolean } }>(
      runCli(dir, ['approval', 'decide', request!.id, '--decision', 'approve', '--reason', 'revisado']),
    );
    expect(approved.result.approved).toBe(true);

    // Privacidad: observación con PII -> scan -> previsualización redactada -> redact.
    const pii = dataOf<{ observation: { id: string; status: string } }>(
      runCli(dir, [
        'save', '--title', 'Contacto', '--content', 'Escríbeme a cli-user@example.com para coordinar.',
        '--project', 'cli-demo', '--scope', 'project',
      ]),
    );
    const scan = dataOf<{ review: { id: string; status: string; redacted_preview: string } }>(
      runCli(dir, ['privacy', 'scan', 'observation', pii.observation.id]),
    );
    expect(scan.review.status).toBe('pending');
    expect(scan.review.redacted_preview).toContain('[REDACTED:pii_email]');
    expect(scan.review.redacted_preview).not.toContain('cli-user@example.com');
    const decideKeepNoReason = runCli(dir, ['privacy', 'decide', scan.review.id, '--decision', 'keep']);
    expect(decideKeepNoReason.status).toBe(1);
    const redacted = dataOf<{ decision: string; entity_updated: boolean }>(
      runCli(dir, ['privacy', 'decide', scan.review.id, '--decision', 'redact', '--reason', 'sin PII']),
    );
    expect(redacted.decision).toBe('redact');
    expect(redacted.entity_updated).toBe(true);
    const got = dataOf<{ observation: { content: string } }>(runCli(dir, ['get', pii.observation.id]));
    expect(got.observation.content).toContain('[REDACTED:pii_email]');
    expect(got.observation.content).not.toContain('cli-user@example.com');

    // forget-subject: observación + skill + evidencia; nunca guarda el sujeto en audit/ledger.
    const subject = 'sujeto-cli-omega-7';
    const subjectObs = dataOf<{ observation: { id: string } }>(
      runCli(dir, [
        'save', '--title', `Nota de ${subject}`, '--content', `Datos de ${subject} que deben purgarse.`,
        '--project', 'cli-demo', '--scope', 'project',
      ]),
    );
    const subjectSkill = dataOf<{ skill: { id: string } }>(
      runCli(dir, [
        'skill', 'create', '--name', `Skill de ${subject}`,
        '--trigger', `Cuando aparece ${subject} en el sistema hay que actuar rápido`,
        '--steps', 'Paso uno', '--checks', 'Check uno',
        '--why', 'Explicación durable del procedimiento para el equipo.',
        '--project', 'cli-demo', '--scope', 'project',
      ]),
    );
    const dry = dataOf<{ dry_run: boolean; counts: { observations: number; skills: number } }>(
      runCli(dir, ['forget-subject', subject, '--dry-run']),
    );
    expect(dry.dry_run).toBe(true);
    expect(dry.counts.observations).toBeGreaterThanOrEqual(1);
    expect(dry.counts.skills).toBe(1);
    const purged = dataOf<{ dry_run: boolean; counts: { observations: number; skills: number } }>(
      runCli(dir, ['forget-subject', subject]),
    );
    expect(purged.dry_run).toBe(false);
    expect(purged.counts.skills).toBe(1);
    const gone = runCli(dir, ['get', subjectObs.observation.id]);
    expect(gone.status).toBe(1);
    expect(runCli(dir, ['skill', 'get', subjectSkill.skill.id]).status).toBe(1);
    const audit = dataOf<{ entries: Array<{ action: string }>; verification: { ok: boolean; checked: boolean } }>(
      runCli(dir, ['audit', '--verify', '--limit', '200']),
    );
    expect(audit.verification.ok).toBe(true);
    expect(audit.entries.some((entry) => entry.action === 'privacy.forget_subject')).toBe(true);
    expect(JSON.stringify(audit)).not.toContain(subject);
    expect(runCli(dir, ['ledger']).stdout).not.toContain(subject);

    // Manipular audit_log -> audit detecta la cadena rota y sale con código 1.
    const dbPath = path.join(dir, 'memorium.db');
    const raw = new DatabaseSync(dbPath);
    raw.exec("UPDATE audit_log SET payload_json = '{\"tampered\":true}' WHERE seq = (SELECT MIN(seq) FROM audit_log)");
    raw.close();
    const tampered = runCli(dir, ['audit', '--verify']);
    expect(tampered.status).toBe(1);
    expect(tampered.json?.ok).toBe(false);
    expect((tampered.json?.error as { code?: string } | undefined)?.code).toBe('integrity_failed');
    expect(JSON.stringify(tampered.json)).toContain('payload_hash_mismatch');
  });

  it('backup/restore CLI cifrado con passphrase por env/fichero/stdin (nunca argv), health real y doctor', () => {
    const dir = temp();
    const backupDir = path.join(dir, 'out');
    fs.mkdirSync(backupDir, { recursive: true });
    dataOf(runCli(dir, ['init']));
    const saved = dataOf<{ observation: { id: string } }>(
      runCli(dir, ['save', '--title', 'Antes del backup', '--content', 'Contenido persistente único ornitorrinco.', '--project', 'cli-backup']),
    );

    // Passphrase por argv prohibida (no existe --passphrase; --passphrase-file exige fichero).
    const argvAttempt = runCli(dir, ['backup', '--passphrase', 'no-debe-funcionar']);
    expect(argvAttempt.status).toBe(1);
    expect(argvAttempt.stderr).not.toContain('no-debe-funcionar');

    const passphrase = 'clave-muy-larga-de-backup';
    const passFile = path.join(dir, 'passphrase.txt');
    fs.writeFileSync(passFile, `${passphrase}\n`, { mode: 0o600 });

    // Sin passphrase -> error estructurado.
    const noPass = runCli(dir, ['backup']);
    expect(noPass.status).toBe(1);
    expect((noPass.json?.error as { code?: string } | undefined)?.code).toBe('invalid_argument');

    // Health antes de backup: sano pero degradado (backup ausente) y sonda de ledger.
    const healthBefore = runCli(dir, ['health']);
    expect(healthBefore.status).toBe(0);
    const healthBeforeData = dataOf<{ healthy: boolean; status: string; checks: Array<{ id: string; ok: boolean }> }>(healthBefore);
    expect(healthBeforeData.healthy).toBe(true);
    expect(healthBeforeData.status).toBe('degraded');
    expect(healthBeforeData.checks.find((check) => check.id === 'ledger')?.ok).toBe(true);
    expect(healthBeforeData.checks.find((check) => check.id === 'backup')?.ok).toBe(false);

    // Backup por fichero de passphrase -> archivo cifrado + manifest; passphrase nunca en salida.
    const backupFile = path.join(backupDir, 'snap.mrmbk');
    const backup = runCli(
      dir,
      ['backup', '--out', backupFile, '--passphrase-file', passFile],
      { env: { MEMORIUM_BACKUP_PASSPHRASE: undefined } },
    );
    const backupData = dataOf<{ file: string; manifest_file: string; manifest: { algorithm: string; kdf: string; encrypted_sha256: string; database_sha256: string } }>(backup);
    expect(fs.existsSync(backupData.file)).toBe(true);
    expect(fs.existsSync(backupData.manifest_file)).toBe(true);
    expect(backupData.manifest.algorithm).toBe('aes-256-gcm');
    expect(backupData.manifest.kdf).toBe('scrypt');
    expect(backup.stdout + backup.stderr).not.toContain(passphrase);
    expect(fs.readFileSync(backupData.manifest_file, 'utf8')).not.toContain(passphrase);
    expect(fs.readFileSync(backupData.file).includes(Buffer.from('ornitorrinco'))).toBe(false);

    const healthAfter = runCli(dir, ['health']);
    const healthAfterData = dataOf<{ healthy: boolean; status: string; checks: Array<{ id: string; ok: boolean }> }>(healthAfter);
    expect(healthAfterData.status).toBe('ok');
    expect(healthAfterData.checks.find((check) => check.id === 'backup')?.ok).toBe(true);

    const doctor = dataOf<{ healthy: boolean; checks: Array<{ id: string; ok: boolean }> }>(runCli(dir, ['doctor']));
    expect(doctor.healthy).toBe(true);
    expect(doctor.checks.find((check) => check.id === 'backup')?.ok).toBe(true);
    expect(doctor.checks.find((check) => check.id === 'audit_chain')?.ok).toBe(true);

    // Cambiar la base después del backup.
    runCli(dir, ['save', '--title', 'Después del backup', '--content', 'No debe sobrevivir al restore.', '--project', 'cli-backup']);

    // Passphrase incorrecta falla; backup manipulado falla checksum.
    const wrong = runCli(dir, ['restore', backupFile], {
      env: { MEMORIUM_BACKUP_PASSPHRASE: 'passphrase-mala' },
    });
    expect(wrong.status).toBe(1);
    expect((wrong.json?.error as { code?: string } | undefined)?.code).toBe('integrity_failed');
    const tamperedFile = path.join(backupDir, 'tampered.mrmbk');
    fs.copyFileSync(backupFile, tamperedFile);
    fs.copyFileSync(`${backupFile}.manifest.json`, `${tamperedFile}.manifest.json`);
    const bytes = fs.readFileSync(tamperedFile);
    bytes[bytes.length - 1] = (bytes[bytes.length - 1] ?? 0) ^ 0xff;
    fs.writeFileSync(tamperedFile, bytes);
    const tamperedRestore = runCli(dir, ['restore', tamperedFile], {
      env: { MEMORIUM_BACKUP_PASSPHRASE: passphrase },
    });
    expect(tamperedRestore.status).toBe(1);
    expect((tamperedRestore.json?.error as { code?: string } | undefined)?.code).toBe('integrity_failed');

    // Restore válido vía passphrase por env; la base vuelve al punto del backup.
    const restored = dataOf<{ restored: boolean; schema_version: number; previous_database_saved: boolean }>(
      runCli(dir, ['restore', backupFile], { env: { MEMORIUM_BACKUP_PASSPHRASE: passphrase } }),
    );
    expect(restored.restored).toBe(true);
    expect(restored.schema_version).toBe(6);
    expect(restored.previous_database_saved).toBe(true);

    const foundOld = dataOf<{ results: Array<{ id: string; title: string }> }>(
      runCli(dir, ['search', 'ornitorrinco', '--project', 'cli-backup']),
    );
    expect(foundOld.results.some((item) => item.id === saved.observation.id)).toBe(true);
    const foundNew = dataOf<{ results: Array<{ title: string }> }>(
      runCli(dir, ['search', 'sobrevivir', '--project', 'cli-backup']),
    );
    expect(foundNew.results).toHaveLength(0);

    // Backup/restore por stdin (passphrase nunca en argv).
    const stdinBackupFile = path.join(backupDir, 'stdin.mrmbk');
    const stdinBackup = runCli(dir, ['backup', '--out', stdinBackupFile, '--passphrase-stdin'], {
      input: `${passphrase}\n`,
    });
    expect(stdinBackup.status, stdinBackup.stderr).toBe(0);
    const stdinRestore = runCli(dir, ['restore', stdinBackupFile, '--passphrase-stdin'], {
      input: `${passphrase}\n`,
    });
    expect(stdinRestore.status, stdinRestore.stderr).toBe(0);
    expect(stdinBackup.stdout).not.toContain(passphrase);
    expect(stdinRestore.stdout).not.toContain(passphrase);
  });
});
