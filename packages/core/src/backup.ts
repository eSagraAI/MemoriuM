import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  scryptSync,
} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { MemoriumError } from './errors.js';
import {
  assertLocalDataDir,
  databasePathForDataDir,
} from './paths.js';
import { SqliteDatabase } from './store/sqlite.js';
import { LATEST_SCHEMA_VERSION } from './store/migrations.js';
import { SqliteRepository } from './store/sqlite-repository.js';

export const BACKUP_FORMAT = 'memorium.backup';
export const BACKUP_VERSION = 1;
export const BACKUP_MAGIC = Buffer.from('MRMBK1\0\0', 'ascii');
const SCRYPT_N = 16_384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LEN = 32;
const SALT_LEN = 16;
const IV_LEN = 12;
const TAG_LEN = 16;
const HEADER_LEN = BACKUP_MAGIC.length + SALT_LEN + IV_LEN + TAG_LEN;

export interface BackupManifest {
  format: typeof BACKUP_FORMAT;
  version: typeof BACKUP_VERSION;
  created_at: string;
  algorithm: 'aes-256-gcm';
  kdf: 'scrypt';
  sqlite_schema_version: number;
  database_sha256: string;
  encrypted_sha256: string;
  bytes: number;
  verified_at: string | null;
}

export interface BackupState {
  latest: BackupManifest & { file: string; manifest_file: string } | null;
  last_restore: {
    restored_at: string;
    database_sha256: string;
    schema_version: number;
  } | null;
}

const ManifestSchema = z
  .object({
    format: z.literal(BACKUP_FORMAT),
    version: z.literal(BACKUP_VERSION),
    created_at: z.string(),
    algorithm: z.literal('aes-256-gcm'),
    kdf: z.literal('scrypt'),
    sqlite_schema_version: z.number().int().min(1),
    database_sha256: z.string().length(64),
    encrypted_sha256: z.string().length(64),
    bytes: z.number().int().positive(),
    verified_at: z.string().nullable(),
  })
  .strict();

export function deriveBackupKey(passphrase: string, salt: Buffer): Buffer {
  if (!passphrase || passphrase.length < 8) {
    throw new MemoriumError(
      'invalid_argument',
      'Backup passphrase is missing or too short.',
      'Provide a passphrase of at least 8 characters via MEMORIUM_BACKUP_PASSPHRASE, MEMORIUM_BACKUP_PASSPHRASE_FILE or stdin; never pass it in argv.',
    );
  }
  return scryptSync(passphrase, salt, KEY_LEN, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P });
}

export function encryptBackupPayload(plain: Buffer, passphrase: string): Buffer {
  const salt = randomBytes(SALT_LEN);
  const iv = randomBytes(IV_LEN);
  const key = deriveBackupKey(passphrase, salt);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(BACKUP_MAGIC);
  const ciphertext = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([BACKUP_MAGIC, salt, iv, tag, ciphertext]);
}

export function decryptBackupPayload(encrypted: Buffer, passphrase: string): Buffer {
  if (encrypted.length <= HEADER_LEN || !encrypted.subarray(0, BACKUP_MAGIC.length).equals(BACKUP_MAGIC)) {
    throw new MemoriumError(
      'integrity_failed',
      'Backup file header is missing or corrupted.',
      'Use a backup created by "memorium backup".',
    );
  }
  let offset = BACKUP_MAGIC.length;
  const salt = encrypted.subarray(offset, offset + SALT_LEN);
  offset += SALT_LEN;
  const iv = encrypted.subarray(offset, offset + IV_LEN);
  offset += IV_LEN;
  const tag = encrypted.subarray(offset, offset + TAG_LEN);
  offset += TAG_LEN;
  const ciphertext = encrypted.subarray(offset);
  try {
    const key = deriveBackupKey(passphrase, salt);
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(BACKUP_MAGIC);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch (error) {
    if (error instanceof MemoriumError) throw error;
    throw new MemoriumError(
      'integrity_failed',
      'Backup decryption failed (wrong passphrase or corrupted payload).',
      'Retry with the correct passphrase; confirm the backup checksum and manifest.',
    );
  }
}

export function ensurePrivateDir(dir: string): void {
  assertLocalDataDir(dir);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(dir, 0o700);
  } catch {
    // Windows and some filesystems ignore POSIX mode bits.
  }
}

export function ensurePrivateFile(file: string): void {
  try {
    fs.chmodSync(file, 0o600);
  } catch {
    // Ignore on platforms without POSIX permissions.
  }
}

export function backupStatePath(dataDir: string): string {
  return path.join(dataDir, 'backup-state.json');
}

export function backupDirectory(dataDir: string): string {
  return path.join(dataDir, 'backups');
}

function readBackupStateRaw(dataDir: string): BackupState {
  const statePath = backupStatePath(dataDir);
  if (!fs.existsSync(statePath)) return { latest: null, last_restore: null };
  try {
    const parsed = JSON.parse(fs.readFileSync(statePath, 'utf8')) as Partial<BackupState>;
    return {
      latest: parsed.latest ?? null,
      last_restore: parsed.last_restore ?? null,
    };
  } catch {
    return { latest: null, last_restore: null };
  }
}

export function readBackupState(dataDir: string): BackupState {
  return readBackupStateRaw(dataDir);
}

function writeBackupState(dataDir: string, state: BackupState): void {
  ensurePrivateDir(dataDir);
  const statePath = backupStatePath(dataDir);
  fs.writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
  ensurePrivateFile(statePath);
}

function timestampSlug(now: Date): string {
  return now.toISOString().replace(/[:.]/g, '-');
}

export interface CreateBackupOptions {
  dataDir: string;
  passphrase: string;
  outPath?: string;
  now?: () => Date;
}

export interface CreateBackupResult {
  file: string;
  manifest_file: string;
  manifest: BackupManifest;
  state: BackupState;
}

export async function createBackup(options: CreateBackupOptions): Promise<CreateBackupResult> {
  assertLocalDataDir(options.dataDir);
  const dbPath = databasePathForDataDir(options.dataDir);
  if (!fs.existsSync(dbPath)) {
    throw new MemoriumError(
      'not_found',
      'Database has not been initialized.',
      'Run "memorium init" or initialize the workspace before creating a backup.',
    );
  }
  const now = (options.now ?? (() => new Date()))();
  const createdAt = now.toISOString();
  ensurePrivateDir(options.dataDir);
  const backupDir = backupDirectory(options.dataDir);
  ensurePrivateDir(backupDir);
  const outPath = options.outPath
    ? path.resolve(options.outPath)
    : path.join(backupDir, `memorium-${timestampSlug(now)}.mrmbk`);
  const outDir = path.dirname(outPath);
  ensurePrivateDir(outDir);
  const tempSnapshot = path.join(
    outDir,
    `.memorium-snapshot-${process.pid}-${randomBytes(4).toString('hex')}.db`,
  );
  const tempEncrypted = path.join(
    outDir,
    `.memorium-backup-${process.pid}-${randomBytes(4).toString('hex')}.tmp`,
  );

  try {
    const db = new SqliteDatabase(dbPath, { applyMigrations: false });
    let schemaVersion = 0;
    try {
      const repo = new SqliteRepository(db);
      schemaVersion = repo.getDiagnostics().migrations.currentVersion;
      await db.backupTo(tempSnapshot);
    } finally {
      db.close();
    }
    const plain = fs.readFileSync(tempSnapshot);
    const databaseSha = createHash('sha256').update(plain).digest('hex');
    const encrypted = encryptBackupPayload(plain, options.passphrase);
    fs.writeFileSync(tempEncrypted, encrypted, { mode: 0o600 });
    ensurePrivateFile(tempEncrypted);
    // Verificación inmediata: descifra y compara el hash antes de publicar el backup.
    const verifyPlain = decryptBackupPayload(encrypted, options.passphrase);
    const verifiedSha = createHash('sha256').update(verifyPlain).digest('hex');
    if (verifiedSha !== databaseSha) {
      throw new MemoriumError(
        'integrity_failed',
        'Backup verification failed: decrypted snapshot hash does not match.',
        'Retry the backup; do not use the resulting file.',
      );
    }
    fs.renameSync(tempEncrypted, outPath);
    ensurePrivateFile(outPath);
    const manifest: BackupManifest = {
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
      created_at: createdAt,
      algorithm: 'aes-256-gcm',
      kdf: 'scrypt',
      sqlite_schema_version: schemaVersion,
      database_sha256: databaseSha,
      encrypted_sha256: createHash('sha256').update(encrypted).digest('hex'),
      bytes: encrypted.length,
      verified_at: createdAt,
    };
    const manifestPath = `${outPath}.manifest.json`;
    fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
    ensurePrivateFile(manifestPath);
    const state: BackupState = {
      latest: {
        ...manifest,
        file: path.basename(outPath),
        manifest_file: path.basename(manifestPath),
      },
      last_restore: readBackupStateRaw(options.dataDir).last_restore,
    };
    writeBackupState(options.dataDir, state);
    return { file: outPath, manifest_file: manifestPath, manifest, state };
  } finally {
    for (const temp of [tempSnapshot, tempEncrypted]) {
      try {
        if (fs.existsSync(temp)) fs.rmSync(temp, { force: true });
      } catch {
        // Best effort cleanup.
      }
    }
  }
}

export interface RestoreBackupOptions {
  dataDir: string;
  backupPath: string;
  passphrase: string;
  now?: () => Date;
}

export interface RestoreBackupResult {
  restored: true;
  database_sha256: string;
  schema_version: number;
  previous_database_saved: boolean;
  restored_at: string;
}

export function restoreBackup(options: RestoreBackupOptions): RestoreBackupResult {
  assertLocalDataDir(options.dataDir);
  const backupPath = path.resolve(options.backupPath);
  if (!fs.existsSync(backupPath)) {
    throw new MemoriumError(
      'not_found',
      'Backup file not found.',
      'Check the path passed to "memorium restore".',
    );
  }
  const manifestPath = `${backupPath}.manifest.json`;
  if (!fs.existsSync(manifestPath)) {
    throw new MemoriumError(
      'integrity_failed',
      'Backup manifest is missing.',
      'A valid backup requires its sibling .manifest.json with checksums.',
    );
  }
  const manifest = ManifestSchema.parse(JSON.parse(fs.readFileSync(manifestPath, 'utf8')));
  const encrypted = fs.readFileSync(backupPath);
  const encryptedSha = createHash('sha256').update(encrypted).digest('hex');
  if (encryptedSha !== manifest.encrypted_sha256) {
    throw new MemoriumError(
      'integrity_failed',
      'Backup encrypted checksum does not match its manifest.',
      'The backup file was modified or corrupted; use another backup.',
    );
  }
  const plain = decryptBackupPayload(encrypted, options.passphrase);
  const plainSha = createHash('sha256').update(plain).digest('hex');
  if (plainSha !== manifest.database_sha256) {
    throw new MemoriumError(
      'integrity_failed',
      'Restored database checksum does not match the manifest.',
      'Use another backup or repeat the backup with the same passphrase.',
    );
  }
  if (manifest.sqlite_schema_version > LATEST_SCHEMA_VERSION) {
    throw new MemoriumError(
      'unsupported_version',
      `Backup schema version ${manifest.sqlite_schema_version} is newer than this build supports (${LATEST_SCHEMA_VERSION}).`,
      'Upgrade Memorium before restoring this backup.',
    );
  }

  ensurePrivateDir(options.dataDir);
  const now = (options.now ?? (() => new Date()))();
  const restoredAt = now.toISOString();
  const dbPath = databasePathForDataDir(options.dataDir);
  const tempRestore = path.join(
    options.dataDir,
    `.memorium-restore-${process.pid}-${randomBytes(4).toString('hex')}.db`,
  );
  try {
    fs.writeFileSync(tempRestore, plain, { mode: 0o600 });
    ensurePrivateFile(tempRestore);
    const checkDb = new SqliteDatabase(tempRestore, { applyMigrations: false });
    try {
      const repo = new SqliteRepository(checkDb);
      const diagnostics = repo.getDiagnostics();
      const integrityOk = diagnostics.integrity.length > 0 && diagnostics.integrity.every((line) => line === 'ok');
      if (!integrityOk || diagnostics.foreign_key_violations !== 0) {
        throw new MemoriumError(
          'integrity_failed',
          'Backup snapshot failed SQLite integrity checks.',
          'Use another backup; do not restore a corrupted snapshot.',
        );
      }
      if (!diagnostics.migrations.ok && diagnostics.migrations.checksumMismatches.length > 0) {
        throw new MemoriumError(
          'integrity_failed',
          'Backup snapshot has migration checksum mismatches.',
          'Use another backup or upgrade Memorium.',
        );
      }
    } finally {
      checkDb.close();
    }

    let previousSaved = false;
    if (fs.existsSync(dbPath)) {
      const safetyPath = path.join(
        options.dataDir,
        `memorium.db.pre-restore-${timestampSlug(now)}`,
      );
      fs.renameSync(dbPath, safetyPath);
      ensurePrivateFile(safetyPath);
      previousSaved = true;
    }
    for (const suffix of ['-wal', '-shm']) {
      const sidecar = `${dbPath}${suffix}`;
      if (fs.existsSync(sidecar)) fs.rmSync(sidecar, { force: true });
    }
    fs.renameSync(tempRestore, dbPath);
    ensurePrivateFile(dbPath);

    const migrated = new SqliteDatabase(dbPath);
    let schemaVersion = 0;
    try {
      const repo = new SqliteRepository(migrated);
      schemaVersion = repo.getDiagnostics().migrations.currentVersion;
    } finally {
      migrated.close();
    }
    const previousState = readBackupStateRaw(options.dataDir);
    const state: BackupState = {
      latest: previousState.latest ?? {
        ...manifest,
        file: path.basename(backupPath),
        manifest_file: path.basename(manifestPath),
      },
      last_restore: {
        restored_at: restoredAt,
        database_sha256: plainSha,
        schema_version: schemaVersion,
      },
    };
    writeBackupState(options.dataDir, state);
    return {
      restored: true,
      database_sha256: plainSha,
      schema_version: schemaVersion,
      previous_database_saved: previousSaved,
      restored_at: restoredAt,
    };
  } finally {
    if (fs.existsSync(tempRestore)) {
      try {
        fs.rmSync(tempRestore, { force: true });
      } catch {
        // Best effort cleanup.
      }
    }
  }
}

export interface BackupHealth {
  ok: boolean;
  exists: boolean;
  age_hours: number | null;
  verified: boolean;
  created_at: string | null;
  max_age_hours: number;
  detail: string;
}

export function evaluateBackupHealth(options: {
  dataDir?: string | undefined;
  maxAgeHours?: number;
  now?: Date;
}): BackupHealth {
  const maxAgeHours = options.maxAgeHours ?? 168;
  if (!options.dataDir) {
    return {
      ok: true,
      exists: false,
      age_hours: null,
      verified: false,
      created_at: null,
      max_age_hours: maxAgeHours,
      detail: 'data directory not configured for backup checks',
    };
  }
  const state = readBackupStateRaw(options.dataDir);
  const latest = state.latest;
  if (!latest) {
    return {
      ok: false,
      exists: false,
      age_hours: null,
      verified: false,
      created_at: null,
      max_age_hours: maxAgeHours,
      detail: 'no backup registered yet',
    };
  }
  const now = options.now ?? new Date();
  const createdMs = Date.parse(latest.created_at);
  const ageHours = Number.isFinite(createdMs)
    ? Math.max(0, (now.getTime() - createdMs) / 3_600_000)
    : null;
  const verified = typeof latest.verified_at === 'string' && latest.verified_at.length > 0;
  const recent = ageHours !== null && ageHours <= maxAgeHours;
  return {
    ok: verified && recent,
    exists: true,
    age_hours: ageHours === null ? null : Number(ageHours.toFixed(2)),
    verified,
    created_at: latest.created_at,
    max_age_hours: maxAgeHours,
    detail: !verified
      ? 'latest backup is not verified'
      : ageHours === null
        ? 'backup timestamp is invalid'
        : recent
          ? `latest backup is ${Number(ageHours.toFixed(2))}h old (max ${maxAgeHours}h)`
          : `latest backup is ${Number(ageHours.toFixed(2))}h old (max ${maxAgeHours}h)`,
  };
}
