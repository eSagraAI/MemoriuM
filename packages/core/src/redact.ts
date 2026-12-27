import { createHash } from 'node:crypto';

export interface RedactionReport {
  private_tags_removed: number;
  secrets_redacted: number;
  kinds: Record<string, number>;
}

export interface RedactedText {
  value: string;
  report: RedactionReport;
}

export interface TruncationInfo {
  truncated: boolean;
  original_bytes: number;
  limit_bytes: number;
}

export interface TruncatedText extends TruncationInfo {
  value: string;
}

export interface CaptureLimits {
  maxTitleBytes: number;
  maxContentBytes: number;
}

export interface CaptureResult {
  title: string;
  content: string;
  redaction: RedactionReport;
  truncation: {
    title: TruncationInfo;
    content: TruncationInfo;
  };
}

interface SecretPattern {
  kind: string;
  pattern: RegExp;
  replacement: string | ((substring: string, ...args: string[]) => string);
}

const PRIVATE_BLOCK = '[REDACTED:private]';

function emptyReport(): RedactionReport {
  return { private_tags_removed: 0, secrets_redacted: 0, kinds: {} };
}

function bump(report: RedactionReport, kind: string, type: 'private' | 'secret'): void {
  if (type === 'private') report.private_tags_removed += 1;
  else report.secrets_redacted += 1;
  report.kinds[kind] = (report.kinds[kind] ?? 0) + 1;
}

function replacePattern(
  text: string,
  pattern: RegExp,
  kind: string,
  replacement: string | ((...args: string[]) => string),
  report: RedactionReport,
): string {
  return text.replace(pattern, (...args: string[]) => {
    bump(report, kind, 'secret');
    if (typeof replacement === 'function') return replacement(...args);
    return replacement;
  });
}

const SECRET_PATTERNS: SecretPattern[] = [
  {
    kind: 'private_key',
    pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    replacement: '[REDACTED:private_key]',
  },
  {
    kind: 'private_key',
    pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*$/g,
    replacement: '[REDACTED:private_key]',
  },
  {
    kind: 'aws_access_key',
    pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
    replacement: '[REDACTED:aws_access_key]',
  },
  {
    kind: 'github_token',
    pattern: /\bgh[pousr]_[A-Za-z0-9]{36,}\b/g,
    replacement: '[REDACTED:github_token]',
  },
  {
    kind: 'github_token',
    pattern: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
    replacement: '[REDACTED:github_token]',
  },
  {
    kind: 'api_key',
    pattern: /\bsk-(?:ant-)?[A-Za-z0-9_-]{20,}\b/g,
    replacement: '[REDACTED:api_key]',
  },
  {
    kind: 'stripe_key',
    pattern: /\b(?:sk|rk)_(?:live|test)_[0-9A-Za-z]{16,}\b/g,
    replacement: '[REDACTED:stripe_key]',
  },
  {
    kind: 'slack_token',
    pattern: /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/g,
    replacement: '[REDACTED:slack_token]',
  },
  {
    kind: 'google_api_key',
    pattern: /\bAIza[0-9A-Za-z_-]{35}\b/g,
    replacement: '[REDACTED:google_api_key]',
  },
  {
    kind: 'jwt',
    pattern: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
    replacement: '[REDACTED:jwt]',
  },
  {
    kind: 'bearer_token',
    pattern: /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}\b/gi,
    replacement: '[REDACTED:bearer_token]',
  },
  {
    kind: 'basic_auth',
    pattern: /(\bAuthorization\s*[:=]\s*Basic\s+)[A-Za-z0-9+/=]{12,}/gi,
    replacement: (_match, prefix = '') => `${prefix}[REDACTED:basic_auth]`,
  },
  {
    kind: 'connection_string',
    pattern: /([a-z][a-z0-9+.-]*:\/\/[^:\s/@]+:)([^@\s/]+)(@)/gi,
    replacement: (_match, prefix = '', _secret = '', suffix = '') =>
      `${prefix}[REDACTED:connection_string]${suffix}`,
  },
  {
    kind: 'credential',
    pattern:
      /\b([A-Za-z0-9_.-]*(?:password|passwd|pwd|secret|api[_-]?key|apikey|access[_-]?token|refresh[_-]?token|auth[_-]?token|client[_-]?secret))\b(["']?)\s*([:=])\s*(["']?)(?!\[REDACTED:)([^\s'"]{8,})\4/gi,
    replacement: (_match, key = '', quoteAfterKey = '', sep = '', quoteBeforeValue = '') =>
      `${key}${quoteAfterKey}${sep} ${quoteBeforeValue}[REDACTED:credential]${quoteBeforeValue}`,
  },
];

export function redactText(input: string): RedactedText {
  const report = emptyReport();
  let text = input;

  const privatePatterns: RegExp[] = [
    /<private\b[^>]*>[\s\S]*?<\/private\s*>/gi,
    /\[private\][\s\S]*?\[\/private\]/gi,
  ];
  for (const pattern of privatePatterns) {
    text = text.replace(pattern, () => {
      bump(report, 'private', 'private');
      return PRIVATE_BLOCK;
    });
  }

  for (const opener of [/<private\b[^>]*>/i, /\[private\]/i]) {
    const match = opener.exec(text);
    if (match && match.index >= 0) {
      text = `${text.slice(0, match.index)}${PRIVATE_BLOCK}`;
      bump(report, 'private', 'private');
    }
  }

  text = text
    .replace(/<\/private\s*>/gi, '')
    .replace(/\[\/private\]/gi, '');

  for (const entry of SECRET_PATTERNS) {
    text = replacePattern(text, entry.pattern, entry.kind, entry.replacement, report);
  }

  return { value: text, report };
}

export function sliceUtf8ToBytes(text: string, maxBytes: number): string {
  if (maxBytes <= 0) return '';
  const buffer = Buffer.from(text, 'utf8');
  if (buffer.length <= maxBytes) return text;
  let end = maxBytes;
  while (end > 0 && ((buffer[end] ?? 0) & 0xc0) === 0x80) {
    end -= 1;
  }
  return buffer.subarray(0, end).toString('utf8');
}

export function utf8ByteLength(text: string): number {
  return Buffer.byteLength(text, 'utf8');
}

export function truncateUtf8(
  input: string,
  limitBytes: number,
  marker = '…',
): TruncatedText {
  const originalBytes = utf8ByteLength(input);
  if (limitBytes <= 0) {
    return {
      value: '',
      truncated: originalBytes > 0,
      original_bytes: originalBytes,
      limit_bytes: Math.max(0, limitBytes),
    };
  }
  if (originalBytes <= limitBytes) {
    return {
      value: input,
      truncated: false,
      original_bytes: originalBytes,
      limit_bytes: limitBytes,
    };
  }
  const markerBytes = utf8ByteLength(marker);
  const useMarker = markerBytes > 0 && limitBytes >= markerBytes;
  const prefixLimit = useMarker ? limitBytes - markerBytes : limitBytes;
  const prefix = sliceUtf8ToBytes(input, prefixLimit);
  const value = useMarker ? `${prefix}${marker}` : prefix;
  return {
    value,
    truncated: true,
    original_bytes: originalBytes,
    limit_bytes: limitBytes,
  };
}

export function redactAndTruncate(
  input: string,
  limitBytes: number,
): { value: string; redaction: RedactionReport; truncation: TruncationInfo } {
  const redacted = redactText(input);
  const truncated = truncateUtf8(redacted.value, limitBytes);
  return {
    value: truncated.value,
    redaction: redacted.report,
    truncation: {
      truncated: truncated.truncated,
      original_bytes: truncated.original_bytes,
      limit_bytes: truncated.limit_bytes,
    },
  };
}

export function applyCaptureLimits(input: {
  title: string;
  content: string;
  limits: CaptureLimits;
}): CaptureResult {
  const title = redactAndTruncate(input.title, input.limits.maxTitleBytes);
  const content = redactAndTruncate(input.content, input.limits.maxContentBytes);
  const kinds: Record<string, number> = {};
  for (const report of [title.redaction, content.redaction]) {
    for (const [kind, count] of Object.entries(report.kinds)) {
      kinds[kind] = (kinds[kind] ?? 0) + count;
    }
  }
  return {
    title: title.value,
    content: content.value,
    redaction: {
      private_tags_removed:
        title.redaction.private_tags_removed + content.redaction.private_tags_removed,
      secrets_redacted:
        title.redaction.secrets_redacted + content.redaction.secrets_redacted,
      kinds,
    },
    truncation: {
      title: title.truncation,
      content: content.truncation,
    },
  };
}

export function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

export function normalizeForHash(text: string): string {
  return text.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();
}

export function contentHash(content: string): string {
  return sha256Hex(content);
}

export function normHash(title: string, content: string): string {
  return sha256Hex(`${normalizeForHash(title)}\n${normalizeForHash(content)}`);
}

export function normalizeForMatch(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}
