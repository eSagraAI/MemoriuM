import { normalizeForMatch, sha256Hex } from './redact.js';
import type { DecisionRuleRow } from './types.js';

const STOPWORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'that',
  'this',
  'from',
  'when',
  'then',
  'if',
  'si',
  'para',
  'con',
  'que',
  'por',
  'una',
  'uno',
  'los',
  'las',
  'del',
  'como',
  'cuando',
  'entonces',
  'de',
  'la',
  'el',
  'en',
  'y',
  'o',
]);

export function tokenizeForMatch(input: string): string[] {
  const normalized = normalizeForMatch(input);
  const tokens = normalized
    .split(/[^a-z0-9_]+/u)
    .map((token) => token.trim())
    .filter((token) => token.length >= 2 && !STOPWORDS.has(token));
  return [...new Set(tokens)];
}

export function parseStringArrayJson(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === 'string');
  } catch {
    return [];
  }
}

export interface RuleMatchInput {
  rule: Pick<DecisionRuleRow, 'id' | 'if_text' | 'if_tags_json' | 'action' | 'priority'>;
  situation: string;
  tags: readonly string[];
}

export interface RuleMatchResult {
  matched: boolean;
  score: number;
  reason: string;
}

export function ruleMatches(input: RuleMatchInput): RuleMatchResult {
  const situationNorm = normalizeForMatch(input.situation);
  const situationTokens = new Set(tokenizeForMatch(input.situation));
  const ruleTokens = tokenizeForMatch(input.rule.if_text);
  const ruleTags = parseStringArrayJson(input.rule.if_tags_json).map((tag) => normalizeForMatch(tag));
  const providedTags = new Set(input.tags.map((tag) => normalizeForMatch(tag)));

  if (ruleTokens.length === 0 && ruleTags.length === 0) {
    return { matched: false, score: 0, reason: 'empty_condition' };
  }

  let matchedTokens = 0;
  for (const token of ruleTokens) {
    if (situationTokens.has(token) || situationNorm.includes(token)) matchedTokens += 1;
  }
  const textOk = ruleTokens.length === 0 || matchedTokens === ruleTokens.length;

  let tagsOk = true;
  if (ruleTags.length > 0) {
    const hits = ruleTags.filter(
      (tag) => providedTags.has(tag) || situationNorm.includes(tag),
    ).length;
    tagsOk = hits > 0;
  }

  if (!textOk || !tagsOk) {
    return {
      matched: false,
      score: 0,
      reason: !textOk ? 'text_mismatch' : 'tag_mismatch',
    };
  }
  const score =
    ruleTokens.length > 0 ? matchedTokens / ruleTokens.length : 0.5;
  return {
    matched: true,
    score: Number(score.toFixed(4)),
    reason: `matched ${matchedTokens}/${ruleTokens.length} term(s)${ruleTags.length > 0 ? ' + tag' : ''}`,
  };
}

export function situationHash(situation: string): string {
  return sha256Hex(normalizeForMatch(situation).trim());
}

export function normalizeTagSet(tags: readonly string[]): string[] {
  return [...new Set(tags.map((tag) => normalizeForMatch(tag)).filter(Boolean))].sort();
}

export function lexicalSimilarity(a: string, b: string): number {
  const setA = new Set(tokenizeForMatch(a));
  const setB = new Set(tokenizeForMatch(b));
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersection = 0;
  for (const token of setA) {
    if (setB.has(token)) intersection += 1;
  }
  const union = setA.size + setB.size - intersection;
  return union > 0 ? intersection / union : 0;
}

export function observationPairScore(
  a: { title: string; content: string; topic_key: string | null },
  b: { title: string; content: string; topic_key: string | null },
): number {
  if (a.topic_key && b.topic_key && a.topic_key === b.topic_key) return 1;
  const titleScore = lexicalSimilarity(a.title, b.title);
  const contentScore = lexicalSimilarity(a.content, b.content);
  const titleTokensA = new Set(tokenizeForMatch(a.title));
  const titleTokensB = new Set(tokenizeForMatch(b.title));
  let titleOverlap = 0;
  for (const token of titleTokensA) {
    if (titleTokensB.has(token)) titleOverlap += 1;
  }
  const titleDice =
    titleTokensA.size + titleTokensB.size > 0
      ? (2 * titleOverlap) / (titleTokensA.size + titleTokensB.size)
      : 0;
  return Number(Math.max(titleDice * 0.75 + titleScore * 0.25, contentScore * 0.85).toFixed(6));
}

export interface ConsolidationFingerprintInput {
  sourceId: string;
  targetId: string;
  sourceRevision: number;
  targetRevision: number;
  sourceOwner: string;
  targetOwner: string;
  title: string;
  content: string;
  tags: readonly string[];
  action: string;
}

export function consolidationFingerprint(input: ConsolidationFingerprintInput): string {
  const canonical = JSON.stringify({
    source_id: input.sourceId,
    target_id: input.targetId,
    source_revision: input.sourceRevision,
    target_revision: input.targetRevision,
    source_owner: input.sourceOwner,
    target_owner: input.targetOwner,
    title: input.title,
    content_sha: sha256Hex(input.content),
    tags: normalizeTagSet(input.tags),
    action: input.action,
  });
  return sha256Hex(canonical);
}

export function mergeTagLists(
  existing: readonly string[],
  incoming: readonly string[],
  maxTags: number,
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const tag of [...existing, ...incoming]) {
    const clean = tag.trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= maxTags) break;
  }
  return out;
}

export interface DecisionPatternSections {
  context: string | null;
  decision: string | null;
  applicability: string | null;
  alternatives: string[];
  discarded: string[];
  consequences: string | null;
}

type DecisionSectionKey = keyof DecisionPatternSections;

const DECISION_SECTION_LABELS: Array<{ key: DecisionSectionKey; pattern: RegExp }> = [
  {
    key: 'applicability',
    pattern:
      /^(aplicabilidad|aplica cuando|cu[aá]ndo aplica|cu[aá]ndo usarla|applies when|applicability|when to use|when)\b/u,
  },
  { key: 'alternatives', pattern: /^(alternativas?|alternatives?)\b/u },
  { key: 'discarded', pattern: /^(descartadas?|descartados?|rechazadas?|rechazados?|discarded|rejected)\b/u },
  { key: 'context', pattern: /^(contexto|context)\b/u },
  { key: 'decision', pattern: /^(decisi[oó]n|decision)\b/u },
  { key: 'consequences', pattern: /^(consecuencias?|consequences?|trade-?offs?)\b/u },
];

function normalizeDecisionLabel(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[`*_#]/g, '')
    .replace(/^\s*(?:[-+•]|\d+[.)])\s*/u, '')
    .trim();
}

const DECISION_LABEL_MAX_LENGTH = 48;

const EXACT_DECISION_LABELS = new Set([
  'aplicabilidad',
  'aplica cuando',
  'cuando aplica',
  'cuando usarla',
  'applies when',
  'applicability',
  'when to use',
  'when',
  'alternativa',
  'alternativas',
  'alternative',
  'alternatives',
  'descartada',
  'descartadas',
  'descartado',
  'descartados',
  'rechazada',
  'rechazadas',
  'rechazado',
  'rechazados',
  'discarded',
  'rejected',
  'contexto',
  'context',
  'decision',
  'consecuencia',
  'consecuencias',
  'consequence',
  'consequences',
  'trade-off',
  'trade-offs',
  'tradeoff',
  'tradeoffs',
]);

function matchDecisionLabel(raw: string): { key: DecisionSectionKey; inline: string } | null {
  const cleaned = raw.trim();
  if (!cleaned) return null;
  const withoutBullet = cleaned.replace(/^\s*(?:[-+•]|\d+[.)])\s*/u, '');
  const markdownHeading = /^#{1,6}\s+/u.test(cleaned);
  const boldHeading = /^\*\*[^*]+\*\*:?$/u.test(withoutBullet);
  const hasColon = withoutBullet.includes(':');
  const shortPlain = withoutBullet.length <= DECISION_LABEL_MAX_LENGTH;
  if (!markdownHeading && !boldHeading && !hasColon && !shortPlain) return null;
  const colonIndex = withoutBullet.indexOf(':');
  const labelPart = normalizeDecisionLabel(colonIndex >= 0 ? withoutBullet.slice(0, colonIndex) : withoutBullet);
  const inline = colonIndex >= 0 ? withoutBullet.slice(colonIndex + 1).trim() : '';
  for (const entry of DECISION_SECTION_LABELS) {
    if (!entry.pattern.test(labelPart)) continue;
    if (!markdownHeading && !boldHeading && !hasColon && !EXACT_DECISION_LABELS.has(labelPart)) {
      // Plain headings must be the label alone ("Alternativas", "When to use").
      return null;
    }
    return { key: entry.key, inline };
  }
  return null;
}

function splitDecisionListLines(lines: readonly string[]): string[] {
  const out: string[] = [];
  for (const raw of lines) {
    for (const piece of raw.split(/[;|]/u)) {
      const clean = piece
        .replace(/^\s*(?:[-+•]|\d+[.)])\s*/u, '')
        .replace(/\s+/gu, ' ')
        .trim();
      if (clean.length > 0) out.push(clean);
    }
  }
  return out;
}

/**
 * Extracts structured decision sections from a markdown-ish decision observation.
 * Any section that is not present is returned as null/empty; nothing is invented.
 */
export function extractDecisionSections(content: string): DecisionPatternSections {
  const buckets = new Map<DecisionSectionKey, string[]>();
  let current: DecisionSectionKey | null = null;
  const lines = content.split(/\r?\n/u);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const matched = matchDecisionLabel(rawLine);
    if (matched) {
      current = matched.key;
      const existing = buckets.get(current) ?? [];
      if (matched.inline) existing.push(matched.inline);
      buckets.set(current, existing);
      continue;
    }
    if (current) {
      const existing = buckets.get(current) ?? [];
      existing.push(line);
      buckets.set(current, existing);
    }
  }
  const textOf = (key: DecisionSectionKey): string | null => {
    const values = buckets.get(key);
    if (!values || values.length === 0) return null;
    const joined = values
      .map((line) => line.replace(/^\s*(?:[-+•]|\d+[.)])\s*/u, '').trim())
      .filter((line) => line.length > 0)
      .join('\n')
      .trim();
    return joined.length > 0 ? joined : null;
  };
  const listOf = (key: DecisionSectionKey): string[] => {
    const values = buckets.get(key);
    if (!values) return [];
    return [...new Set(splitDecisionListLines(values))];
  };
  return {
    context: textOf('context'),
    decision: textOf('decision'),
    applicability: textOf('applicability'),
    alternatives: listOf('alternatives'),
    discarded: listOf('discarded'),
    consequences: textOf('consequences'),
  };
}
