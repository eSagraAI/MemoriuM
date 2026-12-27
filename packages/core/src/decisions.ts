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
