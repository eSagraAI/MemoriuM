/**
 * Value receipt helpers: local, deterministic estimates built from ledger events.
 * Token counts are estimates (ceil(utf8_bytes / 4)), never measured model cost.
 */

export const VALUE_TOKENS_BYTES_PER_TOKEN = 4;

export function estimateTokensFromBytes(bytes: number): number {
  if (!Number.isFinite(bytes) || bytes <= 0) return 0;
  return Math.ceil(bytes / VALUE_TOKENS_BYTES_PER_TOKEN);
}

export function estimateTokensFromText(text: string): number {
  return estimateTokensFromBytes(Buffer.byteLength(text, 'utf8'));
}

function parseStringArray(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === 'string');
  } catch {
    return [];
  }
}

export interface SkillTextFields {
  summary: string;
  trigger_text: string;
  steps_json: string;
  checks_json: string;
  why_text: string;
  anti_patterns_json: string;
  references_json: string;
}

export function skillTextForEstimate(skill: SkillTextFields): string {
  return [
    skill.summary,
    skill.trigger_text,
    ...parseStringArray(skill.steps_json),
    ...parseStringArray(skill.checks_json),
    skill.why_text,
    ...parseStringArray(skill.anti_patterns_json),
    ...parseStringArray(skill.references_json),
  ]
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .join('\n');
}

export interface SkillBreakEvenAssumptions {
  bytes_per_token: number;
  review_passes: number;
  review_overhead_tokens: number;
  baseline_without_skill_tokens: number;
}

export const DEFAULT_SKILL_BREAK_EVEN_ASSUMPTIONS: SkillBreakEvenAssumptions = {
  bytes_per_token: VALUE_TOKENS_BYTES_PER_TOKEN,
  review_passes: 1,
  review_overhead_tokens: 200,
  baseline_without_skill_tokens: 1200,
};

export const SKILL_BREAK_EVEN_FORMULA =
  'tokens = ceil(utf8_bytes / bytes_per_token); ' +
  'capture_cost_tokens = content_tokens; ' +
  'review_cost_tokens = ceil(content_tokens * review_passes) + review_overhead_tokens; ' +
  'total_cost_tokens = capture_cost_tokens + review_cost_tokens; ' +
  'saving_per_reuse_tokens = max(0, baseline_without_skill_tokens - content_tokens); ' +
  'break_even_reuses = saving_per_reuse_tokens > 0 ? ceil(total_cost_tokens / saving_per_reuse_tokens) : null';

export interface SkillBreakEvenObserved {
  loads: number;
  positive_outcomes: number;
  negative_outcomes: number;
  stale_outcomes: number;
}

export interface SkillBreakEvenInput {
  skill: SkillTextFields;
  observed?: Partial<SkillBreakEvenObserved> | undefined;
  assumptions?: Partial<SkillBreakEvenAssumptions> | undefined;
}

export interface SkillBreakEvenResult {
  measured: false;
  estimated: true;
  basis: 'estimate';
  formula: string;
  note: string;
  assumptions: SkillBreakEvenAssumptions;
  content_tokens: number;
  capture_cost_tokens: number;
  review_cost_tokens: number;
  total_cost_tokens: number;
  injected_tokens_per_reuse: number;
  avoided_tokens_per_reuse: number;
  saving_per_reuse_tokens: number;
  break_even_reuses: number | null;
  break_even_positive_outcomes: number | null;
  observed: SkillBreakEvenObserved;
  recovered_estimate_tokens: number;
  recovered_estimate_percent: number | null;
  recovered_estimate: boolean;
}

export function computeSkillBreakEven(input: SkillBreakEvenInput): SkillBreakEvenResult {
  const assumptions: SkillBreakEvenAssumptions = {
    ...DEFAULT_SKILL_BREAK_EVEN_ASSUMPTIONS,
    ...(input.assumptions ?? {}),
  };
  const bytesPerToken =
    Number.isFinite(assumptions.bytes_per_token) && assumptions.bytes_per_token > 0
      ? assumptions.bytes_per_token
      : VALUE_TOKENS_BYTES_PER_TOKEN;
  const reviewPasses = Number.isFinite(assumptions.review_passes) && assumptions.review_passes >= 0
    ? assumptions.review_passes
    : 1;
  const reviewOverhead = Number.isFinite(assumptions.review_overhead_tokens) && assumptions.review_overhead_tokens >= 0
    ? assumptions.review_overhead_tokens
    : 0;
  const baseline = Number.isFinite(assumptions.baseline_without_skill_tokens) && assumptions.baseline_without_skill_tokens >= 0
    ? assumptions.baseline_without_skill_tokens
    : 0;
  const normalizedAssumptions: SkillBreakEvenAssumptions = {
    bytes_per_token: bytesPerToken,
    review_passes: reviewPasses,
    review_overhead_tokens: reviewOverhead,
    baseline_without_skill_tokens: baseline,
  };

  const text = skillTextForEstimate(input.skill);
  const contentTokens = Math.ceil(Buffer.byteLength(text, 'utf8') / bytesPerToken);
  const captureCostTokens = contentTokens;
  const reviewCostTokens = Math.ceil(contentTokens * reviewPasses) + reviewOverhead;
  const totalCostTokens = captureCostTokens + reviewCostTokens;
  const injectedPerReuse = contentTokens;
  const avoidedPerReuse = baseline;
  const savingPerReuse = Math.max(0, avoidedPerReuse - injectedPerReuse);
  const breakEven =
    savingPerReuse > 0 && totalCostTokens > 0
      ? Math.ceil(totalCostTokens / savingPerReuse)
      : null;
  const observed: SkillBreakEvenObserved = {
    loads: Math.max(0, input.observed?.loads ?? 0),
    positive_outcomes: Math.max(0, input.observed?.positive_outcomes ?? 0),
    negative_outcomes: Math.max(0, input.observed?.negative_outcomes ?? 0),
    stale_outcomes: Math.max(0, input.observed?.stale_outcomes ?? 0),
  };
  const recoveredTokens = savingPerReuse * observed.loads;
  const recoveredPercent = totalCostTokens > 0
    ? Number(((recoveredTokens / totalCostTokens) * 100).toFixed(1))
    : null;

  return {
    measured: false,
    estimated: true,
    basis: 'estimate',
    formula: SKILL_BREAK_EVEN_FORMULA,
    note:
      'Estimate only: combines the skill text size with explicit review assumptions and observed ledger loads; it is not measured model cost.',
    assumptions: normalizedAssumptions,
    content_tokens: contentTokens,
    capture_cost_tokens: captureCostTokens,
    review_cost_tokens: reviewCostTokens,
    total_cost_tokens: totalCostTokens,
    injected_tokens_per_reuse: injectedPerReuse,
    avoided_tokens_per_reuse: avoidedPerReuse,
    saving_per_reuse_tokens: savingPerReuse,
    break_even_reuses: breakEven,
    break_even_positive_outcomes: breakEven,
    observed,
    recovered_estimate_tokens: recoveredTokens,
    recovered_estimate_percent: recoveredPercent,
    recovered_estimate: breakEven !== null && observed.loads >= breakEven,
  };
}

export interface ValueLedgerEventLike {
  event_type: string;
  actor_id: string | null;
  entity_type?: string | null | undefined;
  entity_id?: string | null | undefined;
  trigger?: string | null | undefined;
  tokens_estimate: number | null;
  metadata: Record<string, unknown>;
}

export interface ValueReceiptSearchStats {
  hits: number;
  no_matches: number;
  attempts: number;
  hit_rate: number | null;
}

export interface ValueReceiptSkillStats {
  skill_id: string;
  loads: number;
  outcomes: number;
  by_outcome: Record<string, number>;
  positive_outcomes: number;
}

export interface ValueReceiptActorStats {
  actor_id: string;
  events: number;
  assists: number;
  injected_tokens: number;
  searches: number;
  no_matches: number;
  skill_loads: number;
  skill_outcomes: number;
  saves: number;
}

export interface ValueReceiptSlice {
  events: number;
  counts_by_type: Record<string, number>;
  assist: {
    calls: number;
    injected_tokens: number;
    no_match_calls: number;
    hit_rate: number | null;
    baseline_dump_tokens_per_assist: number;
    baseline_dump_tokens: number;
    saved_tokens: number;
    saved_percent: number;
  };
  search: {
    memory: ValueReceiptSearchStats;
    skill: ValueReceiptSearchStats;
    combined: ValueReceiptSearchStats;
  };
  no_match: {
    count: number;
    rate: number | null;
    by_reason: Array<{ reason: string; count: number }>;
  };
  skills: {
    loads: number;
    outcomes: number;
    by_outcome: Record<string, number>;
    positive_outcomes: number;
    items: ValueReceiptSkillStats[];
  };
  saves: number;
  by_actor: ValueReceiptActorStats[];
}

function round4(value: number): number {
  return Number(value.toFixed(4));
}

function rate(hits: number, attempts: number): number | null {
  return attempts > 0 ? round4(hits / attempts) : null;
}

function outcomeOf(metadata: Record<string, unknown>): string {
  return typeof metadata.outcome === 'string' && metadata.outcome.length > 0 ? metadata.outcome : 'unknown';
}

export function summarizeValueEvents(
  events: readonly ValueLedgerEventLike[],
  options: { baselineDumpTokensPerAssist?: number } = {},
): ValueReceiptSlice {
  const baselinePerAssist = Math.max(0, Math.floor(options.baselineDumpTokensPerAssist ?? 0));
  const countsByType: Record<string, number> = {};
  const byReason = new Map<string, number>();
  const byOutcome: Record<string, number> = {};
  const skillMap = new Map<string, ValueReceiptSkillStats>();
  const actorMap = new Map<string, ValueReceiptActorStats>();

  let assists = 0;
  let assistNoMatch = 0;
  let injected = 0;
  let memoryHits = 0;
  let memoryNoMatches = 0;
  let skillHits = 0;
  let skillNoMatches = 0;
  let saves = 0;
  let skillLoads = 0;
  let skillOutcomes = 0;
  let positiveOutcomes = 0;

  const actorEntry = (actorId: string): ValueReceiptActorStats => {
    let entry = actorMap.get(actorId);
    if (!entry) {
      entry = {
        actor_id: actorId,
        events: 0,
        assists: 0,
        injected_tokens: 0,
        searches: 0,
        no_matches: 0,
        skill_loads: 0,
        skill_outcomes: 0,
        saves: 0,
      };
      actorMap.set(actorId, entry);
    }
    return entry;
  };

  const skillEntry = (skillId: string): ValueReceiptSkillStats => {
    let entry = skillMap.get(skillId);
    if (!entry) {
      entry = { skill_id: skillId, loads: 0, outcomes: 0, by_outcome: {}, positive_outcomes: 0 };
      skillMap.set(skillId, entry);
    }
    return entry;
  };

  for (const event of events) {
    const type = event.event_type;
    countsByType[type] = (countsByType[type] ?? 0) + 1;
    const actorId = event.actor_id && event.actor_id.length > 0 ? event.actor_id : 'unknown';
    const actor = actorEntry(actorId);
    actor.events += 1;
    const isSkillSearch = event.trigger === 'skill_search';
    const tokens =
      event.tokens_estimate !== null && Number.isFinite(event.tokens_estimate)
        ? Math.max(0, Math.round(event.tokens_estimate))
        : 0;

    if (type === 'assist') {
      assists += 1;
      injected += tokens;
      actor.assists += 1;
      actor.injected_tokens += tokens;
      if (event.metadata.no_match === true) assistNoMatch += 1;
    } else if (type === 'search') {
      if (isSkillSearch) skillHits += 1;
      else memoryHits += 1;
      actor.searches += 1;
    } else if (type === 'no_match') {
      if (isSkillSearch) skillNoMatches += 1;
      else memoryNoMatches += 1;
      actor.no_matches += 1;
      const reason =
        typeof event.metadata.reason === 'string' && event.metadata.reason.length > 0
          ? event.metadata.reason.slice(0, 60)
          : 'unknown';
      byReason.set(reason, (byReason.get(reason) ?? 0) + 1);
    } else if (type === 'save') {
      saves += 1;
      actor.saves += 1;
    } else if (type === 'skill_load') {
      skillLoads += 1;
      actor.skill_loads += 1;
      const skillId = event.entity_id ?? 'unknown';
      skillEntry(skillId).loads += 1;
    } else if (type === 'skill_outcome') {
      skillOutcomes += 1;
      actor.skill_outcomes += 1;
      const outcome = outcomeOf(event.metadata);
      byOutcome[outcome] = (byOutcome[outcome] ?? 0) + 1;
      const skillId = event.entity_id ?? 'unknown';
      const entry = skillEntry(skillId);
      entry.outcomes += 1;
      entry.by_outcome[outcome] = (entry.by_outcome[outcome] ?? 0) + 1;
      if (outcome === 'helped' || outcome === 'passed') {
        positiveOutcomes += 1;
        entry.positive_outcomes += 1;
      }
    }
  }

  const memoryAttempts = memoryHits + memoryNoMatches;
  const skillAttempts = skillHits + skillNoMatches;
  const combinedHits = memoryHits + skillHits;
  const combinedMisses = memoryNoMatches + skillNoMatches;
  const combinedAttempts = combinedHits + combinedMisses;
  const baselineTotal = baselinePerAssist * assists;
  const savedTokens = Math.max(0, baselineTotal - injected);
  const savedPercent = baselineTotal > 0 ? Number(((savedTokens / baselineTotal) * 100).toFixed(1)) : 0;
  const noMatchByReason = [...byReason.entries()]
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason));

  return {
    events: events.length,
    counts_by_type: countsByType,
    assist: {
      calls: assists,
      injected_tokens: injected,
      no_match_calls: assistNoMatch,
      hit_rate: assists > 0 ? round4((assists - assistNoMatch) / assists) : null,
      baseline_dump_tokens_per_assist: baselinePerAssist,
      baseline_dump_tokens: baselineTotal,
      saved_tokens: savedTokens,
      saved_percent: savedPercent,
    },
    search: {
      memory: {
        hits: memoryHits,
        no_matches: memoryNoMatches,
        attempts: memoryAttempts,
        hit_rate: rate(memoryHits, memoryAttempts),
      },
      skill: {
        hits: skillHits,
        no_matches: skillNoMatches,
        attempts: skillAttempts,
        hit_rate: rate(skillHits, skillAttempts),
      },
      combined: {
        hits: combinedHits,
        no_matches: combinedMisses,
        attempts: combinedAttempts,
        hit_rate: rate(combinedHits, combinedAttempts),
      },
    },
    no_match: {
      count: combinedMisses,
      rate: combinedAttempts > 0 ? round4(combinedMisses / combinedAttempts) : null,
      by_reason: noMatchByReason,
    },
    skills: {
      loads: skillLoads,
      outcomes: skillOutcomes,
      by_outcome: byOutcome,
      positive_outcomes: positiveOutcomes,
      items: [...skillMap.values()].sort(
        (a, b) => b.loads + b.outcomes - (a.loads + a.outcomes) || a.skill_id.localeCompare(b.skill_id),
      ),
    },
    saves,
    by_actor: [...actorMap.values()].sort(
      (a, b) => b.events - a.events || a.actor_id.localeCompare(b.actor_id),
    ),
  };
}
