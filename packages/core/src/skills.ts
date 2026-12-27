import type { Settings } from './config.js';
import type { SkillFreshnessView } from './judgment.js';
import {
  normalizeForMatch,
  redactText,
  sha256Hex,
  truncateUtf8,
  utf8ByteLength,
  type RedactionReport,
} from './redact.js';
import { prepareQuery } from './search.js';
import type { SkillRow } from './types.js';

export interface SkillArrays {
  steps: string[];
  checks: string[];
  antiPatterns: string[];
  references: string[];
  tags: string[];
}

export interface SkillPrivacyScan {
  clean: boolean;
  issues: string[];
  redaction: RedactionReport;
}

export interface SkillTestCheck {
  id: 'structure' | 'concision' | 'freshness' | 'trigger_test';
  ok: boolean;
  detail: string;
}

export interface SkillTestResult {
  passed: boolean;
  deterministic: true;
  checks: SkillTestCheck[];
  bytes: number;
  max_bytes: number;
  queries_tested: number;
  freshness: SkillFreshnessView;
  privacy: SkillPrivacyScan;
}

export function parseStringArray(raw: string): string[] {
  if (!raw) return [];
  try {
    const value = JSON.parse(raw) as unknown;
    if (!Array.isArray(value)) return [];
    return value.filter((item): item is string => typeof item === 'string');
  } catch {
    return [];
  }
}

export function parseSkillArrays(row: SkillRow): SkillArrays {
  return {
    steps: parseStringArray(row.steps_json),
    checks: parseStringArray(row.checks_json),
    antiPatterns: parseStringArray(row.anti_patterns_json),
    references: parseStringArray(row.references_json),
    tags: parseStringArray(row.tags_json),
  };
}

export function slugifySkillName(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72)
    .replace(/-+$/g, '');
  return slug.length > 0 ? slug : 'skill';
}

export function skillDocument(row: SkillRow, arrays: SkillArrays): string {
  return [
    row.name,
    row.summary,
    row.trigger_text,
    ...arrays.steps,
    ...arrays.checks,
    row.why_text,
    ...arrays.antiPatterns,
    ...arrays.references,
    ...arrays.tags,
  ].join('\n');
}

export function skillSnapshotJson(row: SkillRow, arrays: SkillArrays): string {
  return JSON.stringify({
    id: row.id,
    slug: row.slug,
    name: row.name,
    summary: row.summary,
    scope: row.scope,
    status: row.status,
    version: row.version,
    trigger: row.trigger_text,
    steps: arrays.steps,
    checks: arrays.checks,
    why: row.why_text,
    anti_patterns: arrays.antiPatterns,
    references: arrays.references,
    tags: arrays.tags,
    language: row.language,
    project_id: row.project_id,
    freshness_json: row.freshness_json,
    created_at: row.created_at,
    updated_at: row.updated_at,
  });
}

export function concatRedactionReports(reports: readonly RedactionReport[]): RedactionReport {
  const total: RedactionReport = { private_tags_removed: 0, secrets_redacted: 0, kinds: {} };
  for (const report of reports) {
    total.private_tags_removed += report.private_tags_removed;
    total.secrets_redacted += report.secrets_redacted;
    for (const [kind, count] of Object.entries(report.kinds)) {
      total.kinds[kind] = (total.kinds[kind] ?? 0) + count;
    }
  }
  return total;
}

/** Redacta secretos/<private> de todos los bloques textuales de una skill antes de guardar. */
export function redactSkillBlocks(input: {
  name: string;
  summary: string;
  trigger: string;
  steps: readonly string[];
  checks: readonly string[];
  why: string;
  antiPatterns: readonly string[];
  references: readonly string[];
}): {
  name: string;
  summary: string;
  trigger: string;
  steps: string[];
  checks: string[];
  why: string;
  antiPatterns: string[];
  references: string[];
  redaction: RedactionReport;
} {
  const reports: RedactionReport[] = [];
  const clean = (text: string, maxBytes?: number): string => {
    const redacted = redactText(text);
    reports.push(redacted.report);
    return maxBytes ? truncateUtf8(redacted.value, maxBytes).value : redacted.value;
  };
  return {
    name: clean(input.name, 400),
    summary: clean(input.summary, 4_000),
    trigger: clean(input.trigger, 8_000),
    steps: input.steps.map((item) => clean(item, 4_000)),
    checks: input.checks.map((item) => clean(item, 4_000)),
    why: clean(input.why, 8_000),
    antiPatterns: input.antiPatterns.map((item) => clean(item, 4_000)),
    references: input.references.map((item) => clean(item, 2_000)),
    redaction: concatRedactionReports(reports),
  };
}

export function scanSkillPrivacy(row: SkillRow, arrays: SkillArrays): SkillPrivacyScan {
  const texts: Array<{ field: string; text: string }> = [
    { field: 'name', text: row.name },
    { field: 'summary', text: row.summary },
    { field: 'trigger', text: row.trigger_text },
    { field: 'why', text: row.why_text },
    ...arrays.steps.map((text, index) => ({ field: `steps[${index}]`, text })),
    ...arrays.checks.map((text, index) => ({ field: `checks[${index}]`, text })),
    ...arrays.antiPatterns.map((text, index) => ({ field: `anti_patterns[${index}]`, text })),
    ...arrays.references.map((text, index) => ({ field: `references[${index}]`, text })),
  ];
  const issues: string[] = [];
  const reports: RedactionReport[] = [];
  for (const entry of texts) {
    // Los marcadores [REDACTED:*] son redacciones seguras ya aplicadas; no deben re-disparar el escáner.
    const scrubbed = entry.text.replace(/\[REDACTED:[^\]]+\]/g, '');
    const redacted = redactText(scrubbed);
    reports.push(redacted.report);
    if (redacted.report.private_tags_removed > 0) issues.push(`${entry.field}:private`);
    if (redacted.report.secrets_redacted > 0) {
      for (const kind of Object.keys(redacted.report.kinds)) {
        if (kind !== 'private') issues.push(`${entry.field}:${kind}`);
      }
    }
  }
  return {
    clean: issues.length === 0,
    issues: [...new Set(issues)].sort(),
    redaction: concatRedactionReports(reports),
  };
}

export function skillBytes(row: SkillRow, arrays: SkillArrays): number {
  return utf8ByteLength(skillDocument(row, arrays));
}

export function skillCoverageCount(
  row: SkillRow,
  arrays: SkillArrays,
  normalizedTerms: readonly string[],
): number {
  if (normalizedTerms.length === 0) return 0;
  const haystack = normalizeForMatch(skillDocument(row, arrays));
  let count = 0;
  for (const term of normalizedTerms) {
    if (term.length > 0 && haystack.includes(term)) count += 1;
  }
  return count;
}

export function runSkillTest(input: {
  row: SkillRow;
  arrays: SkillArrays;
  freshness: SkillFreshnessView;
  privacy: SkillPrivacyScan;
  settings: Settings;
  query?: string | undefined;
  queries?: readonly string[] | undefined;
}): SkillTestResult {
  const { row, arrays, freshness, settings } = input;
  const bytes = skillBytes(row, arrays);
  const structureIssues: string[] = [];
  if (row.name.trim().length === 0) structureIssues.push('name is empty');
  if (row.trigger_text.trim().length < 8) structureIssues.push('trigger is too short or missing');
  if (arrays.steps.length < 1) structureIssues.push('at least one step is required');
  if (arrays.checks.length < 1) structureIssues.push('at least one check is required');
  if (row.why_text.trim().length < 10) structureIssues.push('why is too short or missing');
  const structureOk = structureIssues.length === 0;

  const concisionOk = bytes <= settings.skill_max_bytes && arrays.steps.length <= 50 && arrays.checks.length <= 50;

  const freshnessOk = !freshness.needs_refresh;

  const queries: string[] = [];
  if (input.query && input.query.trim().length > 0) queries.push(input.query);
  if (input.queries) {
    for (const query of input.queries) {
      if (query.trim().length > 0) queries.push(query);
    }
  }
  if (queries.length === 0) queries.push(row.trigger_text);
  let triggerOk = true;
  const triggerDetails: string[] = [];
  for (const query of queries) {
    const prepared = prepareQuery(query);
    const terms = prepared.normalizedTerms;
    if (terms.length === 0) {
      triggerOk = false;
      triggerDetails.push('query has no searchable terms');
      continue;
    }
    const covered = skillCoverageCount(row, arrays, terms);
    const coverage = covered / terms.length;
    if (coverage < settings.search_min_term_coverage) triggerOk = false;
    triggerDetails.push(`${covered}/${terms.length}`);
  }

  const checks: SkillTestCheck[] = [
    {
      id: 'structure',
      ok: structureOk,
      detail: structureOk
        ? `steps=${arrays.steps.length} checks=${arrays.checks.length} trigger=${row.trigger_text.trim().length} chars`
        : structureIssues.join('; '),
    },
    {
      id: 'concision',
      ok: concisionOk,
      detail: `${bytes}/${settings.skill_max_bytes} bytes`,
    },
    {
      id: 'freshness',
      ok: freshnessOk,
      detail: `min_fresh=${freshness.min_fresh.toFixed(4)} oldest=${freshness.oldest_block}${freshness.stale_reported ? ' stale_reported=true' : ''}`,
    },
    {
      id: 'trigger_test',
      ok: triggerOk,
      detail: `coverage=${triggerDetails.join(',')} threshold=${settings.search_min_term_coverage}`,
    },
  ];

  return {
    passed: checks.every((check) => check.ok),
    deterministic: true,
    checks,
    bytes,
    max_bytes: settings.skill_max_bytes,
    queries_tested: queries.length,
    freshness,
    privacy: input.privacy,
  };
}

export function evidenceHash(evidence: string): string {
  return sha256Hex(evidence);
}
