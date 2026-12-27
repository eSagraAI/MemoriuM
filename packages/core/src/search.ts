import { normalizeForMatch, truncateUtf8 } from './redact.js';
import type { ObservationRow } from './types.js';

export interface PreparedQuery {
  raw: string;
  terms: string[];
  normalizedTerms: string[];
  longTerms: string[];
  shortTerms: string[];
}

export function prepareQuery(raw: string): PreparedQuery {
  const terms = raw
    .split(/\s+/)
    .map((term) => term.trim())
    .filter((term) => term.length > 0 && /[\p{L}\p{N}]/u.test(term));
  const normalizedTerms = terms.map((term) => normalizeForMatch(term));
  const longTerms: string[] = [];
  const shortTerms: string[] = [];
  terms.forEach((term, index) => {
    if ([...(normalizedTerms[index] ?? term)].length < 3) shortTerms.push(term);
    else longTerms.push(term);
  });
  return { raw, terms, normalizedTerms, longTerms, shortTerms };
}

export function sanitizeFtsTerm(term: string): string {
  const cleaned = term.replace(/\u0000/g, ' ').replace(/"/g, '""');
  return `"${cleaned}"`;
}

export function buildFtsMatch(terms: readonly string[], operator: 'AND' | 'OR'): string {
  return terms.map(sanitizeFtsTerm).join(` ${operator} `);
}

export function coverageCount(
  row: Pick<ObservationRow, 'title' | 'content' | 'type' | 'topic_key' | 'tags'>,
  normalizedTerms: readonly string[],
): number {
  if (normalizedTerms.length === 0) return 0;
  const haystack = normalizeForMatch(
    [row.title, row.content, row.type, row.topic_key ?? '', row.tags].join(' '),
  );
  let count = 0;
  for (const term of normalizedTerms) {
    if (term.length > 0 && haystack.includes(term)) count += 1;
  }
  return count;
}

export function matchesAllTerms(
  row: Pick<ObservationRow, 'title' | 'content' | 'type' | 'topic_key' | 'tags'>,
  normalizedTerms: readonly string[],
): boolean {
  return normalizedTerms.length > 0 && coverageCount(row, normalizedTerms) === normalizedTerms.length;
}

export function makeSnippet(content: string, maxBytes = 240): string {
  const collapsed = content.replace(/\s+/g, ' ').trim();
  return truncateUtf8(collapsed, maxBytes).value;
}

export function freshnessHalfLifeDays(
  type: string,
  reviewWindows: Record<string, number | null>,
): number {
  const window = reviewWindows[type];
  return typeof window === 'number' && window > 0 ? window : 180;
}

export function freshnessScore(
  lastConfirmedAt: string,
  nowIso: string,
  halfLifeDays: number,
): number {
  const days = Math.max(0, (Date.parse(nowIso) - Date.parse(lastConfirmedAt)) / 86_400_000);
  const factor = 0.6 + 0.4 * 2 ** (-days / halfLifeDays);
  return Math.max(0.6, Math.min(1, factor));
}
