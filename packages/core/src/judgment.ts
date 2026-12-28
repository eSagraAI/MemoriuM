import type { Settings } from './config.js';
import { MS_PER_DAY } from './time.js';
import {
  SKILL_BLOCKS,
  type SkillBlockName,
  type SkillOutcomeKind,
  type SkillOutcomeRow,
  type SkillOutcomeSource,
  type SkillRow,
  type Scope,
} from './types.js';

/**
 * Fórmulas públicas de juicio v1.
 * Cualquier cambio aquí exige actualizar los tests que congelan los valores.
 */

export interface FreshnessBlockView {
  block: SkillBlockName;
  verified_at: string;
  days: number;
  half_life_days: number;
  freshness: number;
  needs_refresh: boolean;
}

export interface SkillFreshnessView {
  state: 'fresh' | 'needs_refresh';
  min_block: number;
  min_fresh: number;
  oldest_block: SkillBlockName;
  oldest_verified_at: string;
  needs_refresh: boolean;
  stale_reported: boolean;
  stale_at: string | null;
  blocks: FreshnessBlockView[];
}

export interface SkillOutcomeSummary {
  h: number;
  m: number;
  posterior: number;
  weighted_success: number;
  raw_success_rate: number;
  positive_actors: number;
  diversity: number;
  recency: number;
  strength: number;
  last_outcome_at: string | null;
  outcome_count: number;
  positive_count: number;
  negative_count: number;
}

export interface SkillFreshnessMap {
  why?: string | undefined;
  trigger?: string | undefined;
  steps?: string | undefined;
  checks?: string | undefined;
  details?: string | undefined;
  stale_at?: string | null | undefined;
}

export interface OutcomeContribution {
  sign: 'positive' | 'negative';
  weight: number;
}

export function daysBetweenClamped(fromIso: string, toIso: string): number {
  const diff = (Date.parse(toIso) - Date.parse(fromIso)) / MS_PER_DAY;
  if (!Number.isFinite(diff)) return 0;
  return Math.max(0, diff);
}

export function outcomeContribution(
  outcome: SkillOutcomeKind,
  source: SkillOutcomeSource,
  settings: Settings,
): OutcomeContribution {
  const weights = settings.outcome_weights;
  if (outcome === 'stale') {
    return { sign: 'negative', weight: weights.stale };
  }
  const sign: 'positive' | 'negative' =
    outcome === 'helped' || outcome === 'passed' ? 'positive' : 'negative';
  const table = sign === 'positive' ? weights.positive : weights.negative;
  return { sign, weight: table[source] };
}

export function outcomeWeight(
  outcome: SkillOutcomeKind,
  source: SkillOutcomeSource,
  settings: Settings,
): number {
  return outcomeContribution(outcome, source, settings).weight;
}

/**
 * h = Σ pesos positivos, m = Σ pesos negativos.
 * Cada actor cuenta como máximo una vez por skill y día (UTC) para h y para m:
 * se toma el peso máximo del actor/día en cada signo para evitar inflado.
 */
export function aggregateSkillOutcomes(
  outcomes: readonly Pick<SkillOutcomeRow, 'actor_id' | 'outcome' | 'source' | 'created_at'>[],
  settings: Settings,
  nowIso: string,
): SkillOutcomeSummary {
  const perActorDay = new Map<string, { positive: number; negative: number }>();
  const positiveActors = new Set<string>();
  let lastOutcomeAt: string | null = null;
  let positiveCount = 0;
  let negativeCount = 0;

  for (const outcome of outcomes) {
    const contribution = outcomeContribution(outcome.outcome, outcome.source, settings);
    const day = outcome.created_at.slice(0, 10);
    const key = `${outcome.actor_id}|${day}`;
    const bucket = perActorDay.get(key) ?? { positive: 0, negative: 0 };
    if (contribution.sign === 'positive') {
      bucket.positive = Math.max(bucket.positive, contribution.weight);
      positiveActors.add(outcome.actor_id);
      positiveCount += 1;
    } else {
      bucket.negative = Math.max(bucket.negative, contribution.weight);
      negativeCount += 1;
    }
    perActorDay.set(key, bucket);
    if (lastOutcomeAt === null || Date.parse(outcome.created_at) > Date.parse(lastOutcomeAt)) {
      lastOutcomeAt = outcome.created_at;
    }
  }

  let h = 0;
  let m = 0;
  for (const bucket of perActorDay.values()) {
    h += bucket.positive;
    m += bucket.negative;
  }

  const posterior = (h + 1) / (h + m + 2);
  const diversity = 1 + Math.log(1 + positiveActors.size);
  const recency =
    lastOutcomeAt === null
      ? 1
      : 0.5 + 0.5 * 2 ** (-daysBetweenClamped(lastOutcomeAt, nowIso) / settings.skill_recency_half_life_days);
  const strength = posterior * diversity * recency;

  return {
    h,
    m,
    posterior,
    weighted_success: posterior,
    raw_success_rate: h + m > 0 ? h / (h + m) : 0,
    positive_actors: positiveActors.size,
    diversity,
    recency,
    strength,
    last_outcome_at: lastOutcomeAt,
    outcome_count: outcomes.length,
    positive_count: positiveCount,
    negative_count: negativeCount,
  };
}

export function blockFreshness(
  verifiedAt: string,
  nowIso: string,
  halfLifeDays: number,
): number {
  if (!(halfLifeDays > 0) || !Number.isFinite(Date.parse(verifiedAt))) return 0;
  const days = daysBetweenClamped(verifiedAt, nowIso);
  const value = 2 ** (-days / halfLifeDays);
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

export function computeSkillFreshness(
  freshness: SkillFreshnessMap,
  fallbackVerifiedAt: string,
  nowIso: string,
  settings: Settings,
): SkillFreshnessView {
  const blocks: FreshnessBlockView[] = [];
  let minFresh = Number.POSITIVE_INFINITY;
  let oldestBlock: SkillBlockName = 'why';
  let oldestVerifiedAt = fallbackVerifiedAt;

  for (const block of SKILL_BLOCKS) {
    const verifiedAt = freshness[block] ?? fallbackVerifiedAt;
    const halfLife = settings.skill_freshness_half_lives_days[block];
    const value = blockFreshness(verifiedAt, nowIso, halfLife);
    blocks.push({
      block,
      verified_at: verifiedAt,
      days: daysBetweenClamped(verifiedAt, nowIso),
      half_life_days: halfLife,
      freshness: value,
      needs_refresh: value < settings.skill_needs_refresh_threshold,
    });
    if (value < minFresh) {
      minFresh = value;
      oldestBlock = block;
      oldestVerifiedAt = verifiedAt;
    }
  }

  const staleAt = freshness.stale_at ?? null;
  const staleReported = staleAt !== null && staleAt !== undefined;
  const belowThreshold = minFresh < settings.skill_needs_refresh_threshold;
  const needsRefresh = belowThreshold || staleReported;
  return {
    state: needsRefresh ? 'needs_refresh' : 'fresh',
    min_block: minFresh,
    min_fresh: minFresh,
    oldest_block: oldestBlock,
    oldest_verified_at: oldestVerifiedAt,
    needs_refresh: needsRefresh,
    stale_reported: staleReported,
    stale_at: staleAt ?? null,
    blocks,
  };
}

export function freshnessFactor(minFresh: number, settings: Settings): number {
  return settings.skill_freshness_floor + settings.skill_freshness_weight * minFresh;
}

export function recencyFactor(
  lastOutcomeAt: string | null,
  nowIso: string,
  halfLifeDays: number,
): number {
  if (lastOutcomeAt === null) return 1;
  return 0.5 + 0.5 * 2 ** (-daysBetweenClamped(lastOutcomeAt, nowIso) / halfLifeDays);
}

export function rrfScore(ranks: readonly number[], k: number): number {
  let sum = 0;
  for (const rank of ranks) {
    if (rank >= 1) sum += 1 / (k + rank);
  }
  return sum;
}

export function skillScopeFactor(input: {
  skillScope: Scope;
  skillProjectId: string | null;
  requestedScope?: Scope | undefined;
  contextProjectId: string | null;
  settings: Settings;
}): number {
  if (input.requestedScope && input.skillScope === input.requestedScope) return 1;
  if (input.contextProjectId === null) return 1;
  if (input.skillScope === 'team' || input.skillScope === 'global') {
    return input.settings.skill_scope_factor_shared;
  }
  if (input.skillScope === 'project' && input.skillProjectId !== input.contextProjectId) {
    return input.settings.skill_scope_factor_shared;
  }
  return 1;
}

export function skillFinalScore(input: {
  rrf: number;
  scopeFactor: number;
  strength: number;
  freshnessFactor: number;
  boosts?: number | undefined;
}): number {
  const value =
    input.rrf *
    input.scopeFactor *
    input.strength *
    input.freshnessFactor *
    (input.boosts ?? 1);
  return Number.isFinite(value) ? value : 0;
}

export function observationFreshnessScore(
  lastConfirmedAt: string,
  nowIso: string,
  halfLifeDays: number,
  settings: Settings,
): number {
  const days = daysBetweenClamped(lastConfirmedAt, nowIso);
  const raw =
    settings.observation_freshness_floor +
    settings.observation_freshness_weight * 2 ** (-days / halfLifeDays);
  return Math.max(
    settings.observation_freshness_floor,
    Math.min(1, Number.isFinite(raw) ? raw : settings.observation_freshness_floor),
  );
}

export function observationBoost(
  pinned: boolean,
  confirmations: number,
  settings: Settings,
): number {
  const pinBoost = pinned ? settings.observation_pin_boost : 1;
  const confirmationBoost =
    1 + settings.observation_confirmation_boost_coeff * Math.log(1 + Math.max(0, confirmations));
  return pinBoost * confirmationBoost;
}

export function parseFreshnessJson(raw: string): SkillFreshnessMap {
  if (!raw) return {};
  try {
    const value = JSON.parse(raw) as unknown;
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return {};
    return value as SkillFreshnessMap;
  } catch {
    return {};
  }
}

export function freshnessJsonForBlocks(verifiedAt: string, map: SkillFreshnessMap = {}): string {
  const out: SkillFreshnessMap = {
    why: map.why ?? verifiedAt,
    trigger: map.trigger ?? verifiedAt,
    steps: map.steps ?? verifiedAt,
    checks: map.checks ?? verifiedAt,
    details: map.details ?? verifiedAt,
  };
  if (map.stale_at) out.stale_at = map.stale_at;
  return JSON.stringify(out);
}

export function skillRowDoc(row: SkillRow, arrays: {
  steps: readonly string[];
  checks: readonly string[];
  antiPatterns: readonly string[];
  references: readonly string[];
  tags: readonly string[];
}): string {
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
  ].join(' ');
}
