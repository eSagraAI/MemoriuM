import { truncateUtf8, utf8ByteLength } from './redact.js';
import { MS_PER_DAY } from './time.js';
import type { ObservationRow } from './types.js';

export interface OlderHistoryBucket {
  period: string;
  count: number;
  ids: string[];
}

export interface ContextBuildInput {
  projectLabel: string;
  now: string;
  recent: ObservationRow[];
  historyRows: ObservationRow[];
  olderHistory: boolean;
  compact: boolean;
  budgetBytes: number;
  olderHistoryCapBytes: number;
  olderHistoryFraction: number;
}

export interface ContextBuildOutput {
  text: string;
  bytes: number;
  budget_bytes: number;
  truncated: boolean;
  original_bytes: number;
  limit_bytes: number;
  included: ObservationRow[];
  older_history: OlderHistoryBucket[];
  older_history_cap_bytes: number;
  older_history_bytes: number;
}

export function isoWeekKey(date: Date): string {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = Date.UTC(d.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((d.getTime() - yearStart) / MS_PER_DAY + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

export function periodKey(iso: string, nowIso: string): string {
  const date = new Date(iso);
  const now = new Date(nowIso);
  const diffDays = (now.getTime() - date.getTime()) / MS_PER_DAY;
  if (diffDays < 56) return isoWeekKey(date);
  if (diffDays < 365) {
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
  }
  return `${date.getUTCFullYear()}-Q${Math.floor(date.getUTCMonth() / 3) + 1}`;
}

export function buildOlderHistoryBuckets(
  rows: readonly ObservationRow[],
  nowIso: string,
): OlderHistoryBucket[] {
  const buckets = new Map<string, OlderHistoryBucket>();
  for (const row of rows) {
    const period = periodKey(row.updated_at, nowIso);
    let bucket = buckets.get(period);
    if (!bucket) {
      bucket = { period, count: 0, ids: [] };
      buckets.set(period, bucket);
    }
    bucket.count += 1;
    bucket.ids.push(row.id);
  }
  return [...buckets.values()];
}

function observationLine(row: ObservationRow, compact: boolean, nowIso: string): string {
  const flags: string[] = [];
  if (row.pinned_local === 1) flags.push('fijada');
  if (row.review_after && Date.parse(row.review_after) <= Date.parse(nowIso)) flags.push('revisar');
  const flagText = flags.length > 0 ? `, ${flags.join(', ')}` : '';
  const title = truncateUtf8(row.title.replace(/\s+/g, ' '), 200).value;
  if (compact) return `- [${row.id}] (${row.type}, ${row.scope}${flagText}) ${title}\n`;
  const preview = truncateUtf8(row.content.replace(/\s+/g, ' ').trim(), 160).value;
  return `- [${row.id}] (${row.type}, ${row.scope}${flagText}) ${title} — ${preview}\n`;
}

function bucketLine(bucket: OlderHistoryBucket): string {
  const shown = bucket.ids.slice(0, 12);
  const extra = bucket.ids.length - shown.length;
  const ids = extra > 0 ? `${shown.join(', ')}, +${extra}` : shown.join(', ');
  const noun = bucket.count === 1 ? 'observación' : 'observaciones';
  return `- ${bucket.period}: ${bucket.count} ${noun} — ${ids}\n`;
}

export function buildContext(input: ContextBuildInput): ContextBuildOutput {
  const budget = Math.max(0, input.budgetBytes);
  const olderCap = input.olderHistory
    ? Math.max(
        0,
        Math.min(
          input.olderHistoryCapBytes,
          Math.floor(budget * input.olderHistoryFraction),
        ),
      )
    : 0;
  const recentLimit = input.olderHistory ? Math.max(0, budget - olderCap) : budget;

  let output = '';
  let bytes = 0;
  let truncated = false;
  const included: ObservationRow[] = [];

  function append(line: string, absoluteLimit: number): 'full' | 'partial' | 'none' {
    const remaining = absoluteLimit - bytes;
    if (remaining <= 0) {
      truncated = true;
      return 'none';
    }
    const lineBytes = utf8ByteLength(line);
    if (lineBytes <= remaining) {
      output += line;
      bytes += lineBytes;
      return 'full';
    }
    const piece = truncateUtf8(line, remaining).value;
    output += piece;
    bytes += utf8ByteLength(piece);
    truncated = true;
    return 'partial';
  }

  const header = `# Contexto Memorium — ${input.projectLabel}\n`;
  const headerResult = append(header, budget);
  if (headerResult !== 'full') {
    return {
      text: output,
      bytes,
      budget_bytes: budget,
      truncated: true,
      original_bytes: fullContextBytes(input),
      limit_bytes: budget,
      included,
      older_history: [],
      older_history_cap_bytes: olderCap,
      older_history_bytes: 0,
    };
  }

  const recentHeader = '\n## Observaciones recientes\n';
  append(recentHeader, recentLimit);
  if (input.recent.length === 0) {
    append('- Sin observaciones recientes.\n', recentLimit);
  } else {
    for (const row of input.recent) {
      const result = append(observationLine(row, input.compact, input.now), recentLimit);
      if (result === 'full') included.push(row);
      if (result !== 'full') break;
    }
    if (included.length < input.recent.length) truncated = true;
  }

  const older_history = input.olderHistory
    ? buildOlderHistoryBuckets(input.historyRows, input.now)
    : [];
  let olderHistoryBytes = 0;

  if (input.olderHistory) {
    const olderStart = bytes;
    const olderAbsoluteLimit = Math.min(budget, bytes + olderCap);
    if (olderCap <= 0) {
      truncated = true;
    } else {
      const olderHeaderResult = append('\n## Historial anterior\n', olderAbsoluteLimit);
      if (olderHeaderResult === 'full') {
        if (older_history.length === 0) {
          append('- Sin historial anterior.\n', olderAbsoluteLimit);
        } else {
          for (const bucket of older_history) {
            const result = append(bucketLine(bucket), olderAbsoluteLimit);
            if (result !== 'full') break;
          }
        }
      }
    }
    olderHistoryBytes = bytes - olderStart;
  }

  return {
    text: output,
    bytes,
    budget_bytes: budget,
    truncated,
    original_bytes: truncated ? fullContextBytes(input) : bytes,
    limit_bytes: budget,
    included,
    older_history,
    older_history_cap_bytes: olderCap,
    older_history_bytes: olderHistoryBytes,
  };
}

function fullContextBytes(input: ContextBuildInput): number {
  let text = `# Contexto Memorium — ${input.projectLabel}\n`;
  text += '\n## Observaciones recientes\n';
  if (input.recent.length === 0) {
    text += '- Sin observaciones recientes.\n';
  } else {
    for (const row of input.recent) {
      text += observationLine(row, input.compact, input.now);
    }
  }
  if (input.olderHistory) {
    text += '\n## Historial anterior\n';
    const buckets = buildOlderHistoryBuckets(input.historyRows, input.now);
    if (buckets.length === 0) {
      text += '- Sin historial anterior.\n';
    } else {
      for (const bucket of buckets) text += bucketLine(bucket);
    }
  }
  return utf8ByteLength(text);
}
