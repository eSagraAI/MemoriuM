import { MemoriumError, toMemoriumError, ulid } from '@memorium/core';

export interface ProjectMeta {
  name: string;
  source?: string | undefined;
}

export interface ToolMeta {
  profile: string;
  version: string;
  tool: string;
  request_id: string;
  project?: ProjectMeta;
  budget_bytes?: number;
  bytes?: number;
  truncated?: boolean;
  original_bytes?: number;
  limit_bytes?: number;
  warnings: string[];
}

export interface SuccessEnvelope<T = unknown> {
  ok: true;
  data: T;
  meta: ToolMeta;
}

export interface ErrorEnvelope {
  ok: false;
  error: {
    code: string;
    message: string;
    remediation: string;
    details?: Record<string, unknown>;
  };
}

export type Envelope<T = unknown> = SuccessEnvelope<T> | ErrorEnvelope;

const WINDOWS_PATH = /\b[A-Za-z]:\\[^\s"'`<>|]+/g;
const POSIX_PATH = /\/(?:Users|home|root|tmp|var|opt|private|etc|workspace|mnt|srv|Volumes)\/[^\s"'`<>|]*/g;
const FILE_URL = /file:\/\/[^\s"'`<>|]+/g;

export function scrubSensitiveText(text: string): string {
  return text
    .replace(WINDOWS_PATH, '<path>')
    .replace(POSIX_PATH, '<path>')
    .replace(FILE_URL, '<path>');
}

function cleanErrorMessage(text: string): string {
  return scrubSensitiveText(text)
    .split(/\r?\n/)
    .filter((line) => !/^\s+at\s+/.test(line))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 2_000);
}

function sanitizeValue(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return scrubSensitiveText(value).slice(0, 2_000);
  if (typeof value === 'number' || typeof value === 'boolean' || value === null) return value;
  if (depth >= 4) return '[truncated]';
  if (Array.isArray(value)) return value.slice(0, 50).map((item) => sanitizeValue(item, depth + 1));
  if (typeof value === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>).slice(0, 50)) {
      result[key] = sanitizeValue(item, depth + 1);
    }
    return result;
  }
  return null;
}

function sanitizeDetails(details: Record<string, unknown>): Record<string, unknown> {
  return sanitizeValue(details) as Record<string, unknown>;
}

export function errorEnvelope(error: unknown): ErrorEnvelope {
  const err =
    error instanceof MemoriumError
      ? error
      : toMemoriumError(error);
  const details = sanitizeDetails(err.details ?? {});
  const envelopeError: ErrorEnvelope['error'] = {
    code: scrubSensitiveText(String(err.code)),
    message: cleanErrorMessage(err.message),
    remediation: cleanErrorMessage(err.remediation),
  };
  if (Object.keys(details).length > 0) envelopeError.details = details;
  return { ok: false, error: envelopeError };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function extractProject(tool: string, data: unknown): ProjectMeta | undefined {
  if (!isRecord(data)) return undefined;
  if (tool === 'memory_assist' || tool === 'memory_context' || tool === 'memory_current_project') {
    if (typeof data.project === 'string' && data.project.length > 0) {
      const source =
        typeof data.project_source === 'string'
          ? data.project_source
          : typeof data.source === 'string'
            ? data.source
            : undefined;
      return source ? { name: data.project, source } : { name: data.project };
    }
    return undefined;
  }
  if (isRecord(data.observation) && typeof data.observation.project === 'string') {
    return { name: data.observation.project };
  }
  if (isRecord(data.session) && typeof data.session.project === 'string') {
    return { name: data.session.project };
  }
  if (typeof data.project === 'string' && data.project.length > 0) {
    return { name: data.project };
  }
  return undefined;
}

function extractWarnings(data: unknown): string[] {
  if (!isRecord(data)) return [];
  const warnings: string[] = [];
  if (Array.isArray(data.warnings)) {
    for (const warning of data.warnings) {
      if (typeof warning === 'string') warnings.push(scrubSensitiveText(warning));
      else if (isRecord(warning)) {
        const code = typeof warning.code === 'string' ? warning.code : 'warning';
        const message = typeof warning.message === 'string' ? warning.message : '';
        warnings.push(scrubSensitiveText(message ? `${code}: ${message}` : code));
      }
    }
  }
  if (data.truncated === true) {
    warnings.push('Response text was truncated to fit the byte budget.');
  }
  return warnings;
}

export function buildMeta(options: {
  tool: string;
  profile: string;
  version: string;
  data: unknown;
  requestId?: string;
}): ToolMeta {
  const meta: ToolMeta = {
    profile: options.profile,
    version: options.version,
    tool: options.tool,
    request_id: options.requestId ?? `req_${ulid()}`,
    warnings: extractWarnings(options.data),
  };
  const project = extractProject(options.tool, options.data);
  if (project) meta.project = project;
  if (isRecord(options.data)) {
    if (typeof options.data.budget_bytes === 'number') meta.budget_bytes = options.data.budget_bytes;
    if (typeof options.data.bytes === 'number') meta.bytes = options.data.bytes;
    if (typeof options.data.truncated === 'boolean') meta.truncated = options.data.truncated;
    if (typeof options.data.original_bytes === 'number') meta.original_bytes = options.data.original_bytes;
    if (typeof options.data.limit_bytes === 'number') meta.limit_bytes = options.data.limit_bytes;
  }
  return meta;
}

export function successEnvelope<T>(data: T, meta: ToolMeta): SuccessEnvelope<T> {
  return { ok: true, data, meta };
}

export function compactText(envelope: Envelope): string {
  if (!envelope.ok) {
    const remediation = envelope.error.remediation;
    return `error [${envelope.error.code}]: ${envelope.error.message}\nremediation: ${remediation}`;
  }
  const data = envelope.data;
  if (isRecord(data) && typeof data.text === 'string') return data.text;
  return JSON.stringify(envelope);
}
