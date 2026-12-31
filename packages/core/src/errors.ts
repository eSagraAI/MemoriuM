export type ErrorCode =
  | 'invalid_argument'
  | 'not_found'
  | 'project_ambiguous'
  | 'project_required'
  | 'owner_mismatch'
  | 'revision_conflict'
  | 'lease_conflict'
  | 'session_already_ended'
  | 'approval_required'
  | 'gate_failed'
  | 'secret_detected'
  | 'privacy_blocked'
  | 'scope_forbidden'
  | 'token_revoked'
  | 'unauthorized'
  | 'forbidden'
  | 'budget_exceeded'
  | 'sync_conflict'
  | 'migration_failed'
  | 'integrity_failed'
  | 'import_failed'
  | 'export_failed'
  | 'unsupported_version'
  | 'ambiguous_id'
  | 'database_error'
  | 'project_not_empty'
  | 'unavailable';

export interface ErrorJSON {
  ok: false;
  error: {
    code: ErrorCode;
    message: string;
    remediation: string;
    details: Record<string, unknown>;
  };
}

export class MemoriumError extends Error {
  readonly code: ErrorCode;
  readonly remediation: string;
  readonly details: Record<string, unknown>;

  constructor(
    code: ErrorCode,
    message: string,
    remediation: string,
    details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'MemoriumError';
    this.code = code;
    this.remediation = remediation;
    this.details = details;
  }

  toJSON(): ErrorJSON {
    return {
      ok: false,
      error: {
        code: this.code,
        message: this.message,
        remediation: this.remediation,
        details: this.details,
      },
    };
  }
}

export function toMemoriumError(error: unknown): MemoriumError {
  if (error instanceof MemoriumError) return error;
  if (error instanceof Error) {
    return new MemoriumError(
      'database_error',
      error.message || 'Unexpected internal error.',
      'Run "memorium doctor" and review the message. No stack trace or content is included.',
    );
  }
  return new MemoriumError(
    'database_error',
    'Unexpected internal error.',
    'Run "memorium doctor" and review the message.',
  );
}
