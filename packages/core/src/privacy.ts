import { MemoriumError } from './errors.js';
import {
  normalizeForHash,
  redactText,
  sha256Hex,
  truncateUtf8,
} from './redact.js';
import type { ObservationRow, PrivacyReviewRow, SkillRow } from './types.js';
import { parseStringArray } from './skills.js';

export interface PiiPattern {
  kind: string;
  pattern: RegExp;
  replacement: string | ((...args: string[]) => string);
}

function digitsCount(value: string): number {
  let count = 0;
  for (const char of value) {
    if (char >= '0' && char <= '9') count += 1;
  }
  return count;
}

export const PII_PATTERNS: readonly PiiPattern[] = [
  {
    kind: 'email',
    pattern: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    replacement: '[REDACTED:pii_email]',
  },
  {
    kind: 'phone',
    pattern: /(?:\+\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)|\d{2,4})[\s.-]\d{2,4}[\s.-]\d{2,4}(?:[\s.-]\d{2,4})?/g,
    replacement: (match: string) => (digitsCount(match) >= 9 ? '[REDACTED:pii_phone]' : match),
  },
  {
    kind: 'phone',
    pattern: /\+\d{9,15}\b/g,
    replacement: '[REDACTED:pii_phone]',
  },
  {
    kind: 'address',
    pattern: /\b(?:calle|avenida|av\.|avda\.?|plaza|paseo|c\/|road|street|rue|strasse)\s+[^\n,;]{3,60}/gi,
    replacement: '[REDACTED:pii_address]',
  },
  {
    kind: 'document',
    pattern: /\b(?:DNI|NIE|NIF|CIF|SSN|passport|pasaporte)\s*[:#-]?\s*[A-Z0-9-]{6,14}\b/gi,
    replacement: '[REDACTED:pii_document]',
  },
  {
    kind: 'document',
    pattern: /\b\d{8}[A-Z]\b/g,
    replacement: '[REDACTED:pii_document]',
  },
];

export interface PrivacyScan {
  secrets: {
    blocked: boolean;
    total: number;
    kinds: Record<string, number>;
    private_tags_removed: number;
  };
  pii: {
    flagged: boolean;
    total: number;
    kinds: Record<string, number>;
  };
  flags: {
    secret_kinds: string[];
    pii_kinds: string[];
    has_secrets: boolean;
    has_pii: boolean;
    private_tags_removed: number;
  };
  /** Previsualización siempre redactada: secretos, <private> y PII enmascarados. */
  redacted_preview: string;
  items: Array<{ field: string; preview: string; pii_kinds: string[]; secret_kinds: string[] }>;
  clean: boolean;
  blocked: boolean;
}

export function redactPiiText(input: string): {
  value: string;
  kinds: Record<string, number>;
  total: number;
} {
  const kinds: Record<string, number> = {};
  let total = 0;
  let value = input;
  for (const entry of PII_PATTERNS) {
    value = value.replace(entry.pattern, (...args: string[]) => {
      const match = args[0] ?? '';
      let replacement: string;
      if (typeof entry.replacement === 'function') replacement = entry.replacement(match);
      else replacement = entry.replacement;
      if (replacement === match) return match;
      kinds[entry.kind] = (kinds[entry.kind] ?? 0) + 1;
      total += 1;
      return replacement;
    });
  }
  return { value, kinds, total };
}

export function redactSecretsAndPii(input: string): {
  value: string;
  secret_kinds: Record<string, number>;
  pii_kinds: Record<string, number>;
  private_tags_removed: number;
  secrets_total: number;
  pii_total: number;
} {
  const secret = redactText(input);
  const pii = redactPiiText(secret.value);
  const secretKinds: Record<string, number> = {};
  let secretsTotal = 0;
  for (const [kind, count] of Object.entries(secret.report.kinds)) {
    if (kind === 'private') continue;
    secretKinds[kind] = count;
    secretsTotal += count;
  }
  return {
    value: pii.value,
    secret_kinds: secretKinds,
    pii_kinds: pii.kinds,
    private_tags_removed: secret.report.private_tags_removed,
    secrets_total: secretsTotal,
    pii_total: pii.total,
  };
}

function mergeKinds(target: Record<string, number>, source: Record<string, number>): void {
  for (const [kind, count] of Object.entries(source)) {
    target[kind] = (target[kind] ?? 0) + count;
  }
}

export function scanPrivacyText(
  fields: ReadonlyArray<{ field: string; value: string }>,
  options: { previewBytes?: number } = {},
): PrivacyScan {
  const secretKinds: Record<string, number> = {};
  const piiKinds: Record<string, number> = {};
  let privateTagsRemoved = 0;
  let secretsTotal = 0;
  let piiTotal = 0;
  const items: PrivacyScan['items'] = [];

  for (const { field, value } of fields) {
    const redacted = redactSecretsAndPii(value);
    mergeKinds(secretKinds, redacted.secret_kinds);
    mergeKinds(piiKinds, redacted.pii_kinds);
    privateTagsRemoved += redacted.private_tags_removed;
    secretsTotal += redacted.secrets_total;
    piiTotal += redacted.pii_total;
    items.push({
      field,
      preview: truncateUtf8(redacted.value, options.previewBytes ?? 512).value,
      pii_kinds: Object.keys(redacted.pii_kinds),
      secret_kinds: Object.keys(redacted.secret_kinds),
    });
  }

  const preview = fields
    .map(({ field, value }) => {
      const redacted = redactSecretsAndPii(value);
      return `[${field}]\n${redacted.value}`;
    })
    .join('\n');
  const limited = truncateUtf8(preview, 2048);

  const hasSecrets = secretsTotal > 0 || privateTagsRemoved > 0;
  const hasPii = piiTotal > 0;
  return {
    secrets: {
      blocked: hasSecrets,
      total: secretsTotal,
      kinds: secretKinds,
      private_tags_removed: privateTagsRemoved,
    },
    pii: {
      flagged: hasPii,
      total: piiTotal,
      kinds: piiKinds,
    },
    flags: {
      secret_kinds: Object.keys(secretKinds),
      pii_kinds: Object.keys(piiKinds),
      has_secrets: hasSecrets,
      has_pii: hasPii,
      private_tags_removed: privateTagsRemoved,
    },
    redacted_preview: limited.value,
    items,
    clean: !hasSecrets && !hasPii,
    blocked: hasSecrets,
  };
}

export function scanObservationPrivacy(row: ObservationRow): PrivacyScan {
  return scanPrivacyText([
    { field: 'title', value: row.title },
    { field: 'content', value: row.content },
  ]);
}

export function scanSkillPrivacyFull(row: SkillRow): PrivacyScan {
  const arrays = {
    steps: parseStringArray(row.steps_json),
    checks: parseStringArray(row.checks_json),
    antiPatterns: parseStringArray(row.anti_patterns_json),
    references: parseStringArray(row.references_json),
    tags: parseStringArray(row.tags_json),
  };
  return scanPrivacyText([
    { field: 'name', value: row.name },
    { field: 'summary', value: row.summary },
    { field: 'trigger', value: row.trigger_text },
    { field: 'steps', value: arrays.steps.join('\n') },
    { field: 'checks', value: arrays.checks.join('\n') },
    { field: 'why', value: row.why_text },
    { field: 'anti_patterns', value: arrays.antiPatterns.join('\n') },
    { field: 'references', value: arrays.references.join('\n') },
    { field: 'tags', value: arrays.tags.join('\n') },
  ]);
}

export function scanApprovalPrivacy(row: ObservationRow, skill?: SkillRow): PrivacyScan {
  if (skill) return scanSkillPrivacyFull(skill);
  return scanObservationPrivacy(row);
}

/** Aplica redacción de secretos + PII a una fila de observación (decisión `redact`). */
export function redactObservationPrivacy(row: ObservationRow): ObservationRow {
  const title = redactSecretsAndPii(row.title);
  const content = redactSecretsAndPii(row.content);
  return {
    ...row,
    title: title.value,
    content: content.value,
    content_hash: sha256Hex(content.value),
    norm_hash: sha256Hex(
      `${normalizeForHash(title.value)}\n${normalizeForHash(content.value)}`,
    ),
  };
}

/** Aplica redacción de secretos + PII a todos los bloques de una skill (decisión `redact`). */
export function redactSkillPrivacy(row: SkillRow): SkillRow {
  const redact = (value: string): string => redactSecretsAndPii(value).value;
  const redactList = (raw: string): string =>
    JSON.stringify(parseStringArray(raw).map((item) => redact(item)));
  return {
    ...row,
    name: redact(row.name),
    summary: redact(row.summary),
    trigger_text: redact(row.trigger_text),
    steps_json: redactList(row.steps_json),
    checks_json: redactList(row.checks_json),
    why_text: redact(row.why_text),
    anti_patterns_json: redactList(row.anti_patterns_json),
    references_json: redactList(row.references_json),
    tags_json: redactList(row.tags_json),
  };
}

export function privacyReviewView(row: PrivacyReviewRow): {
  id: string;
  workspace_id: string;
  entity_type: string;
  entity_id: string;
  flags: Record<string, unknown>;
  redacted_preview: string;
  status: PrivacyReviewRow['status'];
  decided_by: string | null;
  decision_reason: string | null;
  created_at: string;
  decided_at: string | null;
} {
  let flags: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(row.flags_json) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      flags = parsed as Record<string, unknown>;
    }
  } catch {
    flags = {};
  }
  return {
    id: row.id,
    workspace_id: row.workspace_id,
    entity_type: row.entity_type,
    entity_id: row.entity_id,
    flags,
    redacted_preview: row.redacted_preview,
    status: row.status,
    decided_by: row.decided_by,
    decision_reason: row.decision_reason,
    created_at: row.created_at,
    decided_at: row.decided_at,
  };
}

export function privacyBlockedError(scan: PrivacyScan, remediation: string): MemoriumError {
  return new MemoriumError(
    'secret_detected',
    'High-confidence secrets or private blocks were detected and blocked.',
    remediation,
    {
      blocked: true,
      secret_kinds: scan.flags.secret_kinds,
      pii_kinds: scan.flags.pii_kinds,
      has_pii: scan.flags.has_pii,
      private_tags_removed: scan.flags.private_tags_removed,
      redacted_preview: scan.redacted_preview,
    },
  );
}
