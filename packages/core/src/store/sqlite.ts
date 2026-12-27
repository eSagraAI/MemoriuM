import {
  DatabaseSync,
  backup as sqliteBackup,
  type SQLInputValue,
  type StatementSync,
} from 'node:sqlite';
import { MemoriumError } from '../errors.js';
import { normalizeForMatch } from '../redact.js';
import { runMigrations } from './migrations.js';

export type QueryParams = SQLInputValue[];
export type SqlRow = Record<string, unknown>;

export interface SqliteOpenOptions {
  /** Apply pending migrations on open (default true). Doctor opens with false. */
  applyMigrations?: boolean;
  readOnly?: boolean;
}

export class SqliteDatabase {
  readonly path: string;
  private readonly db: DatabaseSync;
  private readonly statements = new Map<string, StatementSync>();
  private depth = 0;
  private closed = false;

  constructor(filePath: string, options: SqliteOpenOptions = {}) {
    this.path = filePath;
    try {
      this.db = new DatabaseSync(filePath, {
        timeout: 5_000,
        enableForeignKeyConstraints: true,
        readOnly: options.readOnly ?? false,
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'unknown error';
      throw new MemoriumError(
        'unavailable',
        `Cannot open SQLite database: ${detail}`,
        'Check that the data directory exists and is writable, and that the path is on a local filesystem.',
      );
    }

    this.db.function('memorium_norm', { deterministic: true }, (value) => {
      return value === null || value === undefined ? '' : normalizeForMatch(String(value));
    });

    if (!options.readOnly) {
      this.exec('PRAGMA busy_timeout = 5000');
      const modeRow = this.get('PRAGMA journal_mode = WAL');
      const journalMode = String(modeRow?.journal_mode ?? '').toLowerCase();
      if (filePath !== ':memory:' && journalMode !== 'wal') {
        this.close();
        throw new MemoriumError(
          'database_error',
          `SQLite WAL mode could not be enabled (journal_mode=${journalMode || 'unknown'}).`,
          'Use a local filesystem path; WAL is unsafe or unavailable on network filesystems (NFS/SMB).',
          { journal_mode: journalMode },
        );
      }
      this.exec('PRAGMA foreign_keys = ON');
      this.exec('PRAGMA synchronous = NORMAL');
      // Keep FTS5 merge/sort temp structures in memory: avoids dependence on the
      // OS temp directory (which can be unavailable/short-lived) and avoids
      // leaving transient content on disk.
      this.exec('PRAGMA temp_store = MEMORY');
    }

    if (!options.readOnly && options.applyMigrations !== false) {
      try {
        runMigrations(this);
      } catch (error) {
        this.close();
        throw error;
      }
    }
  }

  private statement(sql: string): StatementSync {
    let stmt = this.statements.get(sql);
    if (!stmt) {
      try {
        stmt = this.db.prepare(sql);
      } catch (error) {
        throw this.wrapError(error, 'Failed to prepare SQL statement.');
      }
      this.statements.set(sql, stmt);
    }
    return stmt;
  }

  private wrapError(error: unknown, fallback: string): MemoriumError {
    if (error instanceof MemoriumError) return error;
    const message = error instanceof Error ? error.message : fallback;
    return new MemoriumError(
      'database_error',
      `${fallback} ${message}`,
      'Run "memorium doctor" and review the database state.',
    );
  }

  exec(sql: string): void {
    try {
      this.db.exec(sql);
    } catch (error) {
      throw this.wrapError(error, 'SQLite execution failed.');
    }
  }

  get(sql: string, ...params: QueryParams): SqlRow | undefined {
    try {
      const row = this.statement(sql).get(...params);
      return row ? (row as SqlRow) : undefined;
    } catch (error) {
      throw this.wrapError(error, 'SQLite query failed.');
    }
  }

  all(sql: string, ...params: QueryParams): SqlRow[] {
    try {
      return this.statement(sql).all(...params) as SqlRow[];
    } catch (error) {
      throw this.wrapError(error, 'SQLite query failed.');
    }
  }

  /**
   * Executes a statement on a fresh (uncached) prepared statement. Used for diagnostics
   * (PRAGMA integrity_check / FTS integrity-check) where SQLite may report stale results if a
   * long-lived cached statement is reused after other connections checkpointed the WAL.
   */
  allUncached(sql: string, ...params: QueryParams): SqlRow[] {
    try {
      return this.db.prepare(sql).all(...params) as SqlRow[];
    } catch (error) {
      throw this.wrapError(error, 'SQLite query failed.');
    }
  }

  runUncached(sql: string, ...params: QueryParams): { changes: number; lastInsertRowid: number | bigint } {
    try {
      const result = this.db.prepare(sql).run(...params);
      return {
        changes: Number(result.changes),
        lastInsertRowid: result.lastInsertRowid,
      };
    } catch (error) {
      throw this.wrapError(error, 'SQLite write failed.');
    }
  }

  run(
    sql: string,
    ...params: QueryParams
  ): { changes: number; lastInsertRowid: number | bigint } {
    try {
      const result = this.statement(sql).run(...params);
      return {
        changes: Number(result.changes),
        lastInsertRowid: result.lastInsertRowid,
      };
    } catch (error) {
      throw this.wrapError(error, 'SQLite write failed.');
    }
  }

  transaction<T>(fn: () => T): T {
    if (this.closed) {
      throw new MemoriumError('database_error', 'Database is closed.', 'Reopen the database.');
    }
    if (this.depth > 0) {
      const savepoint = `memorium_sp_${this.depth}`;
      this.db.exec(`SAVEPOINT ${savepoint}`);
      this.depth += 1;
      try {
        const result = fn();
        this.db.exec(`RELEASE ${savepoint}`);
        return result;
      } catch (error) {
        try {
          this.db.exec(`ROLLBACK TO ${savepoint}`);
          this.db.exec(`RELEASE ${savepoint}`);
        } catch {
          // Outer transaction will roll back.
        }
        throw error;
      } finally {
        this.depth -= 1;
      }
    }
    this.db.exec('BEGIN IMMEDIATE');
    this.depth = 1;
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // Nothing else to do.
      }
      throw error;
    } finally {
      this.depth = 0;
    }
  }

  async backupTo(destinationPath: string): Promise<void> {
    if (this.closed) {
      throw new MemoriumError('database_error', 'Database is closed.', 'Reopen the database.');
    }
    await sqliteBackup(this.db, destinationPath);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.statements.clear();
    this.db.close();
  }
}
