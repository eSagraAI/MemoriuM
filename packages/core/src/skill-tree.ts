import type { Settings } from './config.js';
import { daysBetweenClamped, type SkillFreshnessView, type SkillOutcomeSummary } from './judgment.js';
import {
  SCOPES,
  SKILL_STATUSES,
  type Scope,
  type SkillBlockName,
  type SkillStatus,
} from './types.js';

export const SKILL_TREE_BANDS = {
  strong_min: 1.2,
  medium_min: 0.7,
} as const;

export const SKILL_TREE_RETIREMENT_CRITERIA = {
  old_draft_days: 30,
  unused_days: 90,
  persistent_needs_refresh_below: 0.25,
  low_strength_below: SKILL_TREE_BANDS.medium_min,
  low_strength_min_outcomes: 3,
} as const;

export const SKILL_TREE_SCOPE_ORDER: readonly Scope[] = ['project', 'team', 'global', 'private'];

export type SkillStrengthBand = 'strong' | 'medium' | 'weak';

export interface SkillTreeReviewReason {
  code:
    | 'deprecated_or_archived'
    | 'old_draft'
    | 'unused'
    | 'persistent_needs_refresh'
    | 'low_strength';
  detail: string;
}

export interface SkillTreeReviewCandidate {
  eligible: boolean;
  reasons: SkillTreeReviewReason[];
}

export type SkillTreeActionKind =
  | 'approve_draft'
  | 'refresh_field'
  | 'report_outcome'
  | 'review_retirement'
  | 'none';

export interface SkillTreeRecommendedAction {
  action: SkillTreeActionKind;
  field: SkillBlockName | null;
  reason: string;
}

export interface SkillTreeItem {
  id: string;
  slug: string;
  name: string;
  summary: string;
  scope: Scope;
  status: SkillStatus;
  version: number;
  project_id: string | null;
  project: string | null;
  strength: number;
  band: SkillStrengthBand;
  freshness: SkillFreshnessView;
  needs_refresh: boolean;
  expired_fields: SkillBlockName[];
  usage: {
    outcome_count: number;
    positive_count: number;
    negative_count: number;
    positive_actors: number;
    positive_sessions: number;
    positive_actor_days: number;
    posterior: number;
    weighted_success: number;
    diversity: number;
    consensus: number;
    recency: number;
    strength: number;
    last_outcome_at: string | null;
  };
  review_candidate: SkillTreeReviewCandidate;
  recommended_action: SkillTreeRecommendedAction;
  created_at: string;
  updated_at: string;
}

export interface SkillTreeItemInput {
  id: string;
  slug: string;
  name: string;
  summary: string;
  scope: Scope;
  status: SkillStatus;
  version: number;
  project_id: string | null;
  project: string | null;
  freshness: SkillFreshnessView;
  outcome_summary: SkillOutcomeSummary;
  created_at: string;
  updated_at: string;
}

export interface SkillTreeScopeGroup {
  scope: Scope;
  count: number;
  needs_refresh: number;
  review_candidates: number;
  skills: SkillTreeItem[];
}

export interface SkillTreeProjectGroup {
  project_id: string | null;
  project: string | null;
  count: number;
  scopes: SkillTreeScopeGroup[];
}

export interface SkillTreeCriteria {
  bands: typeof SKILL_TREE_BANDS;
  retirement: {
    deprecated_or_archived: string;
    old_draft: { days: number; description: string };
    unused: { days: number; description: string };
    persistent_needs_refresh: { below: number; description: string };
    low_strength: { below: number; min_outcomes: number; description: string };
  };
  notes: string[];
}

export interface SkillTreeResult {
  generated_at: string;
  filters: {
    project: string | null;
    all_projects: boolean;
    scopes: Scope[] | null;
    statuses: SkillStatus[];
  };
  totals: {
    skills: number;
    needs_refresh: number;
    expired_fields: number;
    review_candidates: number;
    by_status: Record<SkillStatus, number>;
    by_scope: Record<Scope, number>;
  };
  criteria: SkillTreeCriteria;
  groups: SkillTreeProjectGroup[];
}

export function skillStrengthBand(strength: number): SkillStrengthBand {
  if (strength >= SKILL_TREE_BANDS.strong_min) return 'strong';
  if (strength >= SKILL_TREE_BANDS.medium_min) return 'medium';
  return 'weak';
}

export function skillTreeCriteria(settings: Settings): SkillTreeCriteria {
  return {
    bands: SKILL_TREE_BANDS,
    retirement: {
      deprecated_or_archived: 'status is deprecated or archived',
      old_draft: {
        days: SKILL_TREE_RETIREMENT_CRITERIA.old_draft_days,
        description: `draft older than ${SKILL_TREE_RETIREMENT_CRITERIA.old_draft_days} days`,
      },
      unused: {
        days: SKILL_TREE_RETIREMENT_CRITERIA.unused_days,
        description: `approved skill with zero outcomes and older than ${SKILL_TREE_RETIREMENT_CRITERIA.unused_days} days`,
      },
      persistent_needs_refresh: {
        below: SKILL_TREE_RETIREMENT_CRITERIA.persistent_needs_refresh_below,
        description: `oldest field freshness below ${SKILL_TREE_RETIREMENT_CRITERIA.persistent_needs_refresh_below} (needs_refresh threshold ${settings.skill_needs_refresh_threshold})`,
      },
      low_strength: {
        below: SKILL_TREE_RETIREMENT_CRITERIA.low_strength_below,
        min_outcomes: SKILL_TREE_RETIREMENT_CRITERIA.low_strength_min_outcomes,
        description: `strength below ${SKILL_TREE_RETIREMENT_CRITERIA.low_strength_below} with at least ${SKILL_TREE_RETIREMENT_CRITERIA.low_strength_min_outcomes} outcomes`,
      },
    },
    notes: [
      'Diagnostic only: review candidates are flagged, never deprecated, archived or deleted automatically.',
      'Field half-lives come from skill_freshness_half_lives_days; details/steps expire faster than trigger/checks/why.',
      'Strength = posterior * diversity * consensus * recency (consensus rewards distinct agents and sessions).',
    ],
  };
}

export function reviewCandidateForSkill(
  input: Pick<SkillTreeItemInput, 'status' | 'freshness' | 'outcome_summary' | 'created_at'>,
  strength: number,
  nowIso: string,
): SkillTreeReviewCandidate {
  const reasons: SkillTreeReviewReason[] = [];
  const criteria = SKILL_TREE_RETIREMENT_CRITERIA;
  if (input.status === 'deprecated' || input.status === 'archived') {
    reasons.push({
      code: 'deprecated_or_archived',
      detail: `status is ${input.status}`,
    });
  }
  const ageDays = daysBetweenClamped(input.created_at, nowIso);
  if (input.status === 'draft' && ageDays >= criteria.old_draft_days) {
    reasons.push({
      code: 'old_draft',
      detail: `draft is ${Math.floor(ageDays)} days old (>= ${criteria.old_draft_days})`,
    });
  }
  if (
    input.status === 'approved' &&
    input.outcome_summary.outcome_count === 0 &&
    ageDays >= criteria.unused_days
  ) {
    reasons.push({
      code: 'unused',
      detail: `approved with no outcomes for ${Math.floor(ageDays)} days (>= ${criteria.unused_days})`,
    });
  }
  if (
    input.freshness.needs_refresh &&
    input.freshness.min_fresh < criteria.persistent_needs_refresh_below
  ) {
    reasons.push({
      code: 'persistent_needs_refresh',
      detail: `oldest field freshness ${input.freshness.min_fresh.toFixed(3)} < ${criteria.persistent_needs_refresh_below} (${input.freshness.oldest_block})`,
    });
  }
  if (
    input.outcome_summary.outcome_count >= criteria.low_strength_min_outcomes &&
    strength < criteria.low_strength_below
  ) {
    reasons.push({
      code: 'low_strength',
      detail: `strength ${strength.toFixed(3)} < ${criteria.low_strength_below} with ${input.outcome_summary.outcome_count} outcomes`,
    });
  }
  return { eligible: reasons.length > 0, reasons };
}

export function recommendedActionForSkill(input: {
  status: SkillStatus;
  freshness: SkillFreshnessView;
  outcome_summary: SkillOutcomeSummary;
  reviewCandidate: SkillTreeReviewCandidate;
}): SkillTreeRecommendedAction {
  if (input.status === 'draft') {
    return {
      action: 'approve_draft',
      field: null,
      reason: 'draft skill: review with skill_test and approve or promote explicitly',
    };
  }
  if (input.freshness.expired_fields.length > 0) {
    const field = input.freshness.expired_fields[0] ?? input.freshness.oldest_block;
    const block = input.freshness.blocks.find((entry) => entry.block === field);
    return {
      action: 'refresh_field',
      field,
      reason: block
        ? `field ${field} expired: ${block.reason}`
        : `field ${field} needs refresh`,
    };
  }
  if (input.freshness.stale_reported) {
    return {
      action: 'refresh_field',
      field: input.freshness.oldest_block,
      reason: 'outcome marked the skill stale; re-verify the affected block(s)',
    };
  }
  if (input.status === 'approved' && input.outcome_summary.outcome_count === 0) {
    return {
      action: 'report_outcome',
      field: null,
      reason: 'no outcomes recorded yet; use it and report helped/passed/failed with evidence',
    };
  }
  if (input.reviewCandidate.eligible) {
    return {
      action: 'review_retirement',
      field: null,
      reason: input.reviewCandidate.reasons.map((reason) => reason.detail).join('; '),
    };
  }
  return {
    action: 'none',
    field: null,
    reason: 'fresh and supported; no action needed',
  };
}

export function buildSkillTreeItem(input: SkillTreeItemInput, nowIso: string): SkillTreeItem {
  const summary = input.outcome_summary;
  const strength = Number(summary.strength.toFixed(9));
  const reviewCandidate = reviewCandidateForSkill(input, strength, nowIso);
  return {
    id: input.id,
    slug: input.slug,
    name: input.name,
    summary: input.summary,
    scope: input.scope,
    status: input.status,
    version: input.version,
    project_id: input.project_id,
    project: input.project,
    strength,
    band: skillStrengthBand(strength),
    freshness: input.freshness,
    needs_refresh: input.freshness.needs_refresh,
    expired_fields: input.freshness.expired_fields,
    usage: {
      outcome_count: summary.outcome_count,
      positive_count: summary.positive_count,
      negative_count: summary.negative_count,
      positive_actors: summary.positive_actors,
      positive_sessions: summary.positive_sessions,
      positive_actor_days: summary.positive_actor_days,
      posterior: summary.posterior,
      weighted_success: summary.weighted_success,
      diversity: summary.diversity,
      consensus: summary.consensus,
      recency: summary.recency,
      strength: summary.strength,
      last_outcome_at: summary.last_outcome_at,
    },
    review_candidate: reviewCandidate,
    recommended_action: recommendedActionForSkill({
      status: input.status,
      freshness: input.freshness,
      outcome_summary: summary,
      reviewCandidate,
    }),
    created_at: input.created_at,
    updated_at: input.updated_at,
  };
}

export function buildSkillTree(input: {
  items: readonly SkillTreeItem[];
  nowIso: string;
  settings: Settings;
  filters: SkillTreeResult['filters'];
}): SkillTreeResult {
  const byStatus = Object.fromEntries(SKILL_STATUSES.map((status) => [status, 0])) as Record<SkillStatus, number>;
  const byScope = Object.fromEntries(SCOPES.map((scope) => [scope, 0])) as Record<Scope, number>;
  const projectMap = new Map<
    string,
    {
      project_id: string | null;
      project: string | null;
      scopes: Map<Scope, SkillTreeItem[]>;
    }
  >();
  let needsRefresh = 0;
  let expiredFields = 0;
  let reviewCandidates = 0;
  for (const item of input.items) {
    byStatus[item.status] += 1;
    byScope[item.scope] += 1;
    if (item.needs_refresh) needsRefresh += 1;
    expiredFields += item.expired_fields.length;
    if (item.review_candidate.eligible) reviewCandidates += 1;
    const key = item.project_id ?? '__global__';
    const group = projectMap.get(key) ?? {
      project_id: item.project_id,
      project: item.project,
      scopes: new Map<Scope, SkillTreeItem[]>(),
    };
    const list = group.scopes.get(item.scope) ?? [];
    list.push(item);
    group.scopes.set(item.scope, list);
    projectMap.set(key, group);
  }
  const groups: SkillTreeProjectGroup[] = [...projectMap.values()]
    .sort((a, b) => {
      if (a.project_id === null) return 1;
      if (b.project_id === null) return -1;
      return (a.project ?? '').localeCompare(b.project ?? '') || a.project_id.localeCompare(b.project_id);
    })
    .map((group) => {
      const scopes: SkillTreeScopeGroup[] = SKILL_TREE_SCOPE_ORDER.filter((scope) => group.scopes.has(scope)).map(
        (scope) => {
          const skills = [...(group.scopes.get(scope) ?? [])].sort(
            (a, b) =>
              b.strength - a.strength ||
              Number(b.needs_refresh) - Number(a.needs_refresh) ||
              a.name.localeCompare(b.name) ||
              a.id.localeCompare(b.id),
          );
          return {
            scope,
            count: skills.length,
            needs_refresh: skills.filter((skill) => skill.needs_refresh).length,
            review_candidates: skills.filter((skill) => skill.review_candidate.eligible).length,
            skills,
          };
        },
      );
      return {
        project_id: group.project_id,
        project: group.project,
        count: scopes.reduce((sum, scope) => sum + scope.count, 0),
        scopes,
      };
    });
  return {
    generated_at: input.nowIso,
    filters: input.filters,
    totals: {
      skills: input.items.length,
      needs_refresh: needsRefresh,
      expired_fields: expiredFields,
      review_candidates: reviewCandidates,
      by_status: byStatus,
      by_scope: byScope,
    },
    criteria: skillTreeCriteria(input.settings),
    groups,
  };
}
