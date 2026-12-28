import { z } from 'zod';
import { MemoriumError } from './errors.js';
import {
  OBSERVATION_TYPES,
  SCOPES,
  type ObservationType,
  type Scope,
  type WorkspaceKind,
} from './types.js';

export const AUTOMATION_CATEGORIES = [
  'approvals',
  'skill_promotions',
  'privacy_reviews',
  'relations',
  'sync_conflicts',
  'review_due',
  'drafts',
  'skill_candidates',
  'skill_refresh',
] as const;
export type AutomationCategory = (typeof AUTOMATION_CATEGORIES)[number];

export const AUTOMATION_MODES = ['auto', 'agent', 'human', 'off'] as const;
export type AutomationMode = (typeof AUTOMATION_MODES)[number];

export const AUTOMATION_PRESETS = ['personal', 'conservative'] as const;
export type AutomationPreset = (typeof AUTOMATION_PRESETS)[number];
export type AutomationPresetValue = AutomationPreset | 'custom';

export interface AutomationCategoryPolicy {
  mode: AutomationMode;
  min_confidence: number;
}

export interface AutomationSettings {
  preset: AutomationPresetValue;
  enabled: boolean;
  version: number;
  allowed_scopes: Scope[];
  lease_seconds: number;
  max_claims: number;
  max_items_per_run: number;
  actor_key: string;
  categories: Record<AutomationCategory, AutomationCategoryPolicy>;
}

export function cloneAutomationSettings(input: AutomationSettings): AutomationSettings {
  const categories = {} as Record<AutomationCategory, AutomationCategoryPolicy>;
  for (const category of AUTOMATION_CATEGORIES) {
    const policy = input.categories[category];
    categories[category] = { mode: policy.mode, min_confidence: policy.min_confidence };
  }
  return {
    preset: input.preset,
    enabled: input.enabled,
    version: input.version,
    allowed_scopes: [...input.allowed_scopes],
    lease_seconds: input.lease_seconds,
    max_claims: input.max_claims,
    max_items_per_run: input.max_items_per_run,
    actor_key: input.actor_key,
    categories,
  };
}

export function automationPreset(preset: AutomationPreset): AutomationSettings {
  if (preset === 'personal') {
    return {
      preset: 'personal',
      enabled: true,
      version: 1,
      allowed_scopes: ['private', 'project'],
      lease_seconds: 120,
      max_claims: 3,
      max_items_per_run: 50,
      actor_key: 'memorium-automation',
      categories: {
        approvals: { mode: 'auto', min_confidence: 0.85 },
        skill_promotions: { mode: 'agent', min_confidence: 0.8 },
        privacy_reviews: { mode: 'auto', min_confidence: 0.9 },
        relations: { mode: 'agent', min_confidence: 0.7 },
        sync_conflicts: { mode: 'auto', min_confidence: 0.85 },
        review_due: { mode: 'auto', min_confidence: 0.8 },
        drafts: { mode: 'auto', min_confidence: 0.85 },
        skill_candidates: { mode: 'agent', min_confidence: 0.6 },
        skill_refresh: { mode: 'auto', min_confidence: 0.7 },
      },
    };
  }
  return {
    preset: 'conservative',
    enabled: true,
    version: 1,
    allowed_scopes: ['project'],
    lease_seconds: 180,
    max_claims: 3,
    max_items_per_run: 50,
    actor_key: 'memorium-automation',
    categories: {
      approvals: { mode: 'agent', min_confidence: 0.8 },
      skill_promotions: { mode: 'human', min_confidence: 0.9 },
      privacy_reviews: { mode: 'agent', min_confidence: 0.85 },
      relations: { mode: 'agent', min_confidence: 0.7 },
      sync_conflicts: { mode: 'agent', min_confidence: 0.8 },
      review_due: { mode: 'agent', min_confidence: 0.75 },
      drafts: { mode: 'agent', min_confidence: 0.8 },
      skill_candidates: { mode: 'agent', min_confidence: 0.6 },
      skill_refresh: { mode: 'agent', min_confidence: 0.7 },
    },
  };
}

export const DEFAULT_REVIEW_WINDOWS_DAYS: Record<ObservationType, number | null> = {
  config: 90,
  preference: 90,
  discovery: 180,
  pattern: 180,
  decision: 180,
  architecture: 360,
  bugfix: 360,
  policy: 360,
  learning: null,
  session_summary: null,
  handoff: null,
};

export interface SkillFreshnessHalfLives {
  why: number;
  trigger: number;
  steps: number;
  checks: number;
  details: number;
}

export interface OutcomeWeights {
  user_confirmed: number;
  ci: number;
  agent_reported: number;
  inferred: number;
}

export interface Settings {
  auto_approve_local: boolean;
  review_windows_days: Record<ObservationType, number | null>;
  dedupe_window_hours: number;
  max_observation_bytes: number;
  max_title_bytes: number;
  max_prompt_bytes: number;
  max_tags_per_observation: number;
  context_default_budget_bytes: number;
  context_max_budget_bytes: number;
  assist_default_budget_bytes: number;
  assist_max_budget_bytes: number;
  context_recent_limit: number;
  older_history_cap_bytes: number;
  older_history_budget_fraction: number;
  search_default_limit: number;
  search_candidate_pool: number;
  /**
   * Frescura selectiva por campo/bloque de skill (días de semivida).
   * `details` (comandos, rutas, versiones, referencias y anti-patrones) y `steps`
   * caducan rápido; `trigger`, `checks` y `why` (principio) envejecen despacio.
   */
  skill_freshness_half_lives_days: SkillFreshnessHalfLives;
  /** Tabla de pesos de outcome por procedencia (fórmulas v1). */
  outcome_weights: {
    positive: OutcomeWeights;
    negative: OutcomeWeights;
    stale: number;
  };
  skill_recency_half_life_days: number;
  /** Peso del componente aditivo de consenso por agentes/sesiones distintos (0 lo desactiva). */
  skill_consensus_weight: number;
  skill_freshness_floor: number;
  skill_freshness_weight: number;
  skill_needs_refresh_threshold: number;
  rrf_k: number;
  skill_scope_factor_shared: number;
  observation_freshness_floor: number;
  observation_freshness_weight: number;
  observation_pin_boost: number;
  observation_confirmation_boost_coeff: number;
  search_min_term_coverage: number;
  skill_search_min_final_score: number;
  observation_search_min_score: number;
  skill_max_bytes: number;
  skill_promote_min_positive_actors: number;
  skill_promote_min_weighted_success: number;
  skill_auto_approve_private: boolean;
  outcome_evidence_max_bytes: number;
  skill_candidate_max_bytes: number;
  /** Política de servidor/transporte compartido y gobernanza. */
  shared_transport_allow_private: boolean;
  shared_transport_allow_prompts: boolean;
  shared_transport_allow_drafts: boolean;
  shared_observation_auto_approve: boolean;
  shared_approval_required: boolean;
  global_sharing_enabled: boolean;
  metrics_min_active_actors: number;
  metrics_window_days: number;
  backup_max_age_hours: number;
  /** Contexto de proyecto, decisiones, búsqueda híbrida, conflictos y captura pasiva. */
  project_context_max_bytes: number;
  embedding_provider: 'none' | 'ollama' | 'openai-compatible';
  embedding_base_url: string;
  embedding_model: string;
  embedding_timeout_ms: number;
  embedding_batch_size: number;
  hybrid_min_cosine: number;
  hybrid_candidate_limit: number;
  conflict_similarity_threshold: number;
  conflict_lexical_threshold: number;
  conflict_candidate_limit: number;
  stuck_repeat_threshold: number;
  stuck_failure_threshold: number;
  passive_capture_max_bytes: number;
  /** Priming proactivo en hook user-prompt (local, solo skills aprobadas no privadas). */
  hook_priming_enabled: boolean;
  hook_priming_max_skills: number;
  hook_priming_max_bytes: number;
  /** Política de automatización y bandeja de trabajo del workspace. */
  automation: AutomationSettings;
}

export const DEFAULT_SETTINGS: Settings = {
  auto_approve_local: true,
  review_windows_days: DEFAULT_REVIEW_WINDOWS_DAYS,
  dedupe_window_hours: 24,
  max_observation_bytes: 65_536,
  max_title_bytes: 512,
  max_prompt_bytes: 32_768,
  max_tags_per_observation: 20,
  context_default_budget_bytes: 16_384,
  context_max_budget_bytes: 65_536,
  assist_default_budget_bytes: 4_096,
  assist_max_budget_bytes: 8_192,
  context_recent_limit: 200,
  older_history_cap_bytes: 2_048,
  older_history_budget_fraction: 0.25,
  search_default_limit: 10,
  search_candidate_pool: 200,
  skill_freshness_half_lives_days: {
    why: 365,
    trigger: 180,
    steps: 60,
    checks: 180,
    details: 30,
  },
  outcome_weights: {
    positive: { user_confirmed: 1.0, ci: 1.0, agent_reported: 0.7, inferred: 0.4 },
    negative: { user_confirmed: 1.0, ci: 0.8, agent_reported: 0.7, inferred: 0.4 },
    stale: 0.8,
  },
  skill_recency_half_life_days: 90,
  skill_consensus_weight: 0.5,
  skill_freshness_floor: 0.3,
  skill_freshness_weight: 0.7,
  skill_needs_refresh_threshold: 0.5,
  rrf_k: 60,
  skill_scope_factor_shared: 0.85,
  observation_freshness_floor: 0.6,
  observation_freshness_weight: 0.4,
  observation_pin_boost: 1.25,
  observation_confirmation_boost_coeff: 0.1,
  search_min_term_coverage: 0.5,
  skill_search_min_final_score: 0.001,
  observation_search_min_score: 0.01,
  skill_max_bytes: 8192,
  skill_promote_min_positive_actors: 3,
  skill_promote_min_weighted_success: 0.7,
  skill_auto_approve_private: false,
  outcome_evidence_max_bytes: 2048,
  skill_candidate_max_bytes: 2048,
  shared_transport_allow_private: false,
  shared_transport_allow_prompts: false,
  shared_transport_allow_drafts: false,
  shared_observation_auto_approve: false,
  shared_approval_required: true,
  global_sharing_enabled: false,
  metrics_min_active_actors: 3,
  metrics_window_days: 14,
  backup_max_age_hours: 168,
  project_context_max_bytes: 4_096,
  embedding_provider: 'none',
  embedding_base_url: '',
  embedding_model: '',
  embedding_timeout_ms: 5_000,
  embedding_batch_size: 64,
  hybrid_min_cosine: 0.72,
  hybrid_candidate_limit: 50,
  conflict_similarity_threshold: 0.72,
  conflict_lexical_threshold: 0.4,
  conflict_candidate_limit: 5,
  stuck_repeat_threshold: 3,
  stuck_failure_threshold: 5,
  passive_capture_max_bytes: 2_048,
  hook_priming_enabled: true,
  hook_priming_max_skills: 2,
  hook_priming_max_bytes: 800,
  automation: automationPreset('conservative'),
};

const AutomationCategoryOverrideSchema = z
  .object({
    mode: z.enum(AUTOMATION_MODES).optional(),
    min_confidence: z.number().min(0).max(1).optional(),
  })
  .strict();

const AutomationOverrideSchema = z
  .object({
    preset: z.enum(['personal', 'conservative', 'custom']).optional(),
    enabled: z.boolean().optional(),
    version: z.number().int().positive().optional(),
    allowed_scopes: z.array(z.enum(SCOPES)).min(1).max(4).optional(),
    lease_seconds: z.number().int().min(15).max(3600).optional(),
    max_claims: z.number().int().min(1).max(20).optional(),
    max_items_per_run: z.number().int().min(1).max(500).optional(),
    actor_key: z
      .string()
      .min(2)
      .max(80)
      .regex(/^[a-z0-9][a-z0-9._-]*$/, 'actor_key must be lowercase letters, digits, dots, underscores or hyphens.')
      .optional(),
    categories: z.record(z.string(), AutomationCategoryOverrideSchema).optional(),
  })
  .strict();

const AUTOMATION_CATEGORY_SET = new Set<string>(AUTOMATION_CATEGORIES);

const OutcomeWeightsOverrideSchema = z
  .object({
    user_confirmed: z.number().positive().optional(),
    ci: z.number().positive().optional(),
    agent_reported: z.number().positive().optional(),
    inferred: z.number().positive().optional(),
  })
  .strict();

const SettingsOverrideSchema = z
  .object({
    auto_approve_local: z.boolean().optional(),
    automation: AutomationOverrideSchema.optional(),
    skill_freshness_half_lives_days: z
      .object({
        why: z.number().positive().optional(),
        trigger: z.number().positive().optional(),
        steps: z.number().positive().optional(),
        checks: z.number().positive().optional(),
        details: z.number().positive().optional(),
      })
      .strict()
      .optional(),
    outcome_weights: z
      .object({
        positive: OutcomeWeightsOverrideSchema.optional(),
        negative: OutcomeWeightsOverrideSchema.optional(),
        stale: z.number().positive().optional(),
      })
      .strict()
      .optional(),
    skill_recency_half_life_days: z.number().positive().optional(),
    skill_consensus_weight: z.number().min(0).max(2).optional(),
    skill_freshness_floor: z.number().min(0).max(1).optional(),
    skill_freshness_weight: z.number().min(0).max(1).optional(),
    skill_needs_refresh_threshold: z.number().min(0).max(1).optional(),
    rrf_k: z.number().positive().optional(),
    skill_scope_factor_shared: z.number().min(0).max(1).optional(),
    observation_freshness_floor: z.number().min(0).max(1).optional(),
    observation_freshness_weight: z.number().min(0).max(1).optional(),
    observation_pin_boost: z.number().min(1).optional(),
    observation_confirmation_boost_coeff: z.number().min(0).optional(),
    search_min_term_coverage: z.number().min(0).max(1).optional(),
    skill_search_min_final_score: z.number().min(0).optional(),
    observation_search_min_score: z.number().min(0).optional(),
    skill_max_bytes: z.number().int().positive().optional(),
    skill_promote_min_positive_actors: z.number().int().positive().optional(),
    skill_promote_min_weighted_success: z.number().min(0).max(1).optional(),
    skill_auto_approve_private: z.boolean().optional(),
    outcome_evidence_max_bytes: z.number().int().positive().optional(),
    skill_candidate_max_bytes: z.number().int().positive().optional(),
    shared_transport_allow_private: z.boolean().optional(),
    shared_transport_allow_prompts: z.boolean().optional(),
    shared_transport_allow_drafts: z.boolean().optional(),
    shared_observation_auto_approve: z.boolean().optional(),
    shared_approval_required: z.boolean().optional(),
    global_sharing_enabled: z.boolean().optional(),
    metrics_min_active_actors: z.number().int().min(1).max(100).optional(),
    metrics_window_days: z.number().int().min(1).max(365).optional(),
    backup_max_age_hours: z.number().int().positive().optional(),
    project_context_max_bytes: z.number().int().min(256).max(65_536).optional(),
    embedding_provider: z.enum(['none', 'ollama', 'openai-compatible']).optional(),
    embedding_base_url: z.string().max(2_000).optional(),
    embedding_model: z.string().max(200).optional(),
    embedding_timeout_ms: z.number().int().min(100).max(120_000).optional(),
    embedding_batch_size: z.number().int().min(1).max(512).optional(),
    hybrid_min_cosine: z.number().min(0).max(1).optional(),
    hybrid_candidate_limit: z.number().int().min(1).max(500).optional(),
    conflict_similarity_threshold: z.number().min(0).max(1).optional(),
    conflict_lexical_threshold: z.number().min(0).max(1).optional(),
    conflict_candidate_limit: z.number().int().min(1).max(50).optional(),
    stuck_repeat_threshold: z.number().int().min(2).max(50).optional(),
    stuck_failure_threshold: z.number().int().min(2).max(100).optional(),
    passive_capture_max_bytes: z.number().int().min(64).max(65_536).optional(),
    hook_priming_enabled: z.boolean().optional(),
    hook_priming_max_skills: z.number().int().min(1).max(5).optional(),
    hook_priming_max_bytes: z.number().int().min(256).max(8_192).optional(),
    review_windows_days: z
      .record(z.string(), z.number().int().positive().nullable())
      .optional(),
    dedupe_window_hours: z.number().positive().optional(),
    max_observation_bytes: z.number().int().positive().optional(),
    max_title_bytes: z.number().int().positive().optional(),
    max_prompt_bytes: z.number().int().positive().optional(),
    max_tags_per_observation: z.number().int().positive().optional(),
    context_default_budget_bytes: z.number().int().positive().optional(),
    context_max_budget_bytes: z.number().int().positive().optional(),
    assist_default_budget_bytes: z.number().int().positive().optional(),
    assist_max_budget_bytes: z.number().int().positive().optional(),
    context_recent_limit: z.number().int().positive().optional(),
    older_history_cap_bytes: z.number().int().positive().optional(),
    older_history_budget_fraction: z.number().positive().max(1).optional(),
    search_default_limit: z.number().int().positive().optional(),
    search_candidate_pool: z.number().int().positive().optional(),
  })
  .strict();

type SettingsOverride = z.infer<typeof SettingsOverrideSchema>;

const OBSERVATION_TYPE_SET = new Set<string>(OBSERVATION_TYPES);

function invalidSettings(message: string, details: Record<string, unknown> = {}): never {
  throw new MemoriumError(
    'invalid_argument',
    message,
    'Provide valid workspace settings (see defaults in README/docs).',
    details,
  );
}

function cloneDefaults(workspaceKind?: WorkspaceKind): Settings {
  return {
    ...DEFAULT_SETTINGS,
    review_windows_days: { ...DEFAULT_REVIEW_WINDOWS_DAYS },
    skill_freshness_half_lives_days: { ...DEFAULT_SETTINGS.skill_freshness_half_lives_days },
    outcome_weights: {
      positive: { ...DEFAULT_SETTINGS.outcome_weights.positive },
      negative: { ...DEFAULT_SETTINGS.outcome_weights.negative },
      stale: DEFAULT_SETTINGS.outcome_weights.stale,
    },
    automation: automationPreset(workspaceKind === 'personal' ? 'personal' : 'conservative'),
  };
}

export function defaultSettingsForWorkspaceKind(kind?: WorkspaceKind): Settings {
  return cloneDefaults(kind);
}

function parseRaw(raw: unknown): unknown {
  if (raw === null || raw === undefined || raw === '') return undefined;
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw) as unknown;
    } catch {
      invalidSettings('Workspace settings are not valid JSON.');
    }
  }
  return raw;
}

function validateOverride(value: unknown): SettingsOverride {
  const parsed = SettingsOverrideSchema.safeParse(value);
  if (!parsed.success) {
    invalidSettings('Invalid workspace settings override.', {
      issues: parsed.error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      })),
    });
  }
  if (parsed.data.review_windows_days) {
    for (const key of Object.keys(parsed.data.review_windows_days)) {
      if (!OBSERVATION_TYPE_SET.has(key)) {
        invalidSettings('Unknown observation type in review_windows_days.', {
          type: key,
        });
      }
    }
  }
  if (parsed.data.automation?.categories) {
    for (const key of Object.keys(parsed.data.automation.categories)) {
      if (!AUTOMATION_CATEGORY_SET.has(key)) {
        invalidSettings('Unknown automation category.', { category: key });
      }
    }
  }
  if (parsed.data.automation?.allowed_scopes) {
    const unique = new Set(parsed.data.automation.allowed_scopes);
    if (unique.size !== parsed.data.automation.allowed_scopes.length) {
      invalidSettings('automation.allowed_scopes must not contain duplicates.');
    }
  }
  return parsed.data;
}

function applyOverride(
  base: Settings,
  override: SettingsOverride,
  mode: 'stored' | 'update' = 'update',
): Settings {
  const merged: Settings = {
    ...base,
    review_windows_days: { ...base.review_windows_days },
    skill_freshness_half_lives_days: { ...base.skill_freshness_half_lives_days },
    outcome_weights: {
      positive: { ...base.outcome_weights.positive },
      negative: { ...base.outcome_weights.negative },
      stale: base.outcome_weights.stale,
    },
    automation: cloneAutomationSettings(base.automation),
  };

  if (override.auto_approve_local !== undefined) merged.auto_approve_local = override.auto_approve_local;
  if (override.dedupe_window_hours !== undefined) merged.dedupe_window_hours = override.dedupe_window_hours;
  if (override.max_observation_bytes !== undefined) merged.max_observation_bytes = override.max_observation_bytes;
  if (override.max_title_bytes !== undefined) merged.max_title_bytes = override.max_title_bytes;
  if (override.max_prompt_bytes !== undefined) merged.max_prompt_bytes = override.max_prompt_bytes;
  if (override.max_tags_per_observation !== undefined) merged.max_tags_per_observation = override.max_tags_per_observation;
  if (override.context_default_budget_bytes !== undefined) merged.context_default_budget_bytes = override.context_default_budget_bytes;
  if (override.context_max_budget_bytes !== undefined) merged.context_max_budget_bytes = override.context_max_budget_bytes;
  if (override.assist_default_budget_bytes !== undefined) merged.assist_default_budget_bytes = override.assist_default_budget_bytes;
  if (override.assist_max_budget_bytes !== undefined) merged.assist_max_budget_bytes = override.assist_max_budget_bytes;
  if (override.context_recent_limit !== undefined) merged.context_recent_limit = override.context_recent_limit;
  if (override.older_history_cap_bytes !== undefined) merged.older_history_cap_bytes = override.older_history_cap_bytes;
  if (override.older_history_budget_fraction !== undefined) merged.older_history_budget_fraction = override.older_history_budget_fraction;
  if (override.search_default_limit !== undefined) merged.search_default_limit = override.search_default_limit;
  if (override.search_candidate_pool !== undefined) merged.search_candidate_pool = override.search_candidate_pool;
  if (override.skill_recency_half_life_days !== undefined) merged.skill_recency_half_life_days = override.skill_recency_half_life_days;
  if (override.skill_consensus_weight !== undefined) merged.skill_consensus_weight = override.skill_consensus_weight;
  if (override.skill_freshness_floor !== undefined) merged.skill_freshness_floor = override.skill_freshness_floor;
  if (override.skill_freshness_weight !== undefined) merged.skill_freshness_weight = override.skill_freshness_weight;
  if (override.skill_needs_refresh_threshold !== undefined) merged.skill_needs_refresh_threshold = override.skill_needs_refresh_threshold;
  if (override.rrf_k !== undefined) merged.rrf_k = override.rrf_k;
  if (override.skill_scope_factor_shared !== undefined) merged.skill_scope_factor_shared = override.skill_scope_factor_shared;
  if (override.observation_freshness_floor !== undefined) merged.observation_freshness_floor = override.observation_freshness_floor;
  if (override.observation_freshness_weight !== undefined) merged.observation_freshness_weight = override.observation_freshness_weight;
  if (override.observation_pin_boost !== undefined) merged.observation_pin_boost = override.observation_pin_boost;
  if (override.observation_confirmation_boost_coeff !== undefined) merged.observation_confirmation_boost_coeff = override.observation_confirmation_boost_coeff;
  if (override.search_min_term_coverage !== undefined) merged.search_min_term_coverage = override.search_min_term_coverage;
  if (override.skill_search_min_final_score !== undefined) merged.skill_search_min_final_score = override.skill_search_min_final_score;
  if (override.observation_search_min_score !== undefined) merged.observation_search_min_score = override.observation_search_min_score;
  if (override.skill_max_bytes !== undefined) merged.skill_max_bytes = override.skill_max_bytes;
  if (override.skill_promote_min_positive_actors !== undefined) merged.skill_promote_min_positive_actors = override.skill_promote_min_positive_actors;
  if (override.skill_promote_min_weighted_success !== undefined) merged.skill_promote_min_weighted_success = override.skill_promote_min_weighted_success;
  if (override.skill_auto_approve_private !== undefined) merged.skill_auto_approve_private = override.skill_auto_approve_private;
  if (override.outcome_evidence_max_bytes !== undefined) merged.outcome_evidence_max_bytes = override.outcome_evidence_max_bytes;
  if (override.skill_candidate_max_bytes !== undefined) merged.skill_candidate_max_bytes = override.skill_candidate_max_bytes;
  if (override.shared_transport_allow_private !== undefined) merged.shared_transport_allow_private = override.shared_transport_allow_private;
  if (override.shared_transport_allow_prompts !== undefined) merged.shared_transport_allow_prompts = override.shared_transport_allow_prompts;
  if (override.shared_transport_allow_drafts !== undefined) merged.shared_transport_allow_drafts = override.shared_transport_allow_drafts;
  if (override.shared_observation_auto_approve !== undefined) merged.shared_observation_auto_approve = override.shared_observation_auto_approve;
  if (override.shared_approval_required !== undefined) merged.shared_approval_required = override.shared_approval_required;
  if (override.global_sharing_enabled !== undefined) merged.global_sharing_enabled = override.global_sharing_enabled;
  if (override.metrics_min_active_actors !== undefined) merged.metrics_min_active_actors = override.metrics_min_active_actors;
  if (override.metrics_window_days !== undefined) merged.metrics_window_days = override.metrics_window_days;
  if (override.backup_max_age_hours !== undefined) merged.backup_max_age_hours = override.backup_max_age_hours;
  if (override.project_context_max_bytes !== undefined) merged.project_context_max_bytes = override.project_context_max_bytes;
  if (override.embedding_provider !== undefined) merged.embedding_provider = override.embedding_provider;
  if (override.embedding_base_url !== undefined) merged.embedding_base_url = override.embedding_base_url;
  if (override.embedding_model !== undefined) merged.embedding_model = override.embedding_model;
  if (override.embedding_timeout_ms !== undefined) merged.embedding_timeout_ms = override.embedding_timeout_ms;
  if (override.embedding_batch_size !== undefined) merged.embedding_batch_size = override.embedding_batch_size;
  if (override.hybrid_min_cosine !== undefined) merged.hybrid_min_cosine = override.hybrid_min_cosine;
  if (override.hybrid_candidate_limit !== undefined) merged.hybrid_candidate_limit = override.hybrid_candidate_limit;
  if (override.conflict_similarity_threshold !== undefined) merged.conflict_similarity_threshold = override.conflict_similarity_threshold;
  if (override.conflict_lexical_threshold !== undefined) merged.conflict_lexical_threshold = override.conflict_lexical_threshold;
  if (override.conflict_candidate_limit !== undefined) merged.conflict_candidate_limit = override.conflict_candidate_limit;
  if (override.stuck_repeat_threshold !== undefined) merged.stuck_repeat_threshold = override.stuck_repeat_threshold;
  if (override.stuck_failure_threshold !== undefined) merged.stuck_failure_threshold = override.stuck_failure_threshold;
  if (override.passive_capture_max_bytes !== undefined) merged.passive_capture_max_bytes = override.passive_capture_max_bytes;
  if (override.hook_priming_enabled !== undefined) merged.hook_priming_enabled = override.hook_priming_enabled;
  if (override.hook_priming_max_skills !== undefined) merged.hook_priming_max_skills = override.hook_priming_max_skills;
  if (override.hook_priming_max_bytes !== undefined) merged.hook_priming_max_bytes = override.hook_priming_max_bytes;

  if (override.skill_freshness_half_lives_days) {
    for (const [key, days] of Object.entries(override.skill_freshness_half_lives_days)) {
      if (days !== undefined) {
        merged.skill_freshness_half_lives_days[key as keyof SkillFreshnessHalfLives] = days;
      }
    }
  }
  if (override.outcome_weights) {
    if (override.outcome_weights.positive) {
      for (const [key, weight] of Object.entries(override.outcome_weights.positive)) {
        if (weight !== undefined) {
          merged.outcome_weights.positive[key as keyof OutcomeWeights] = weight;
        }
      }
    }
    if (override.outcome_weights.negative) {
      for (const [key, weight] of Object.entries(override.outcome_weights.negative)) {
        if (weight !== undefined) {
          merged.outcome_weights.negative[key as keyof OutcomeWeights] = weight;
        }
      }
    }
    if (override.outcome_weights.stale !== undefined) {
      merged.outcome_weights.stale = override.outcome_weights.stale;
    }
  }

  if (override.review_windows_days) {
    for (const [key, days] of Object.entries(override.review_windows_days)) {
      merged.review_windows_days[key as ObservationType] = days;
    }
  }

  if (override.automation) {
    const incoming = override.automation;
    let start = cloneAutomationSettings(base.automation);
    if (incoming.preset === 'personal' || incoming.preset === 'conservative') {
      start = automationPreset(incoming.preset);
    }
    const categories = {} as Record<AutomationCategory, AutomationCategoryPolicy>;
    for (const category of AUTOMATION_CATEGORIES) {
      const current = start.categories[category];
      const patch = incoming.categories?.[category];
      categories[category] = {
        mode: patch?.mode ?? current.mode,
        min_confidence: patch?.min_confidence ?? current.min_confidence,
      };
    }
    let preset: AutomationPresetValue;
    if (incoming.preset === 'custom' || (mode === 'update' && incoming.categories && !incoming.preset)) {
      preset = 'custom';
    } else if (incoming.preset) {
      preset = incoming.preset;
    } else {
      preset = start.preset;
    }
    const version =
      mode === 'update'
        ? base.automation.version + 1
        : (incoming.version ?? start.version);
    merged.automation = {
      preset,
      enabled: incoming.enabled ?? start.enabled,
      version,
      allowed_scopes: incoming.allowed_scopes
        ? [...new Set(incoming.allowed_scopes)]
        : [...start.allowed_scopes],
      lease_seconds: incoming.lease_seconds ?? start.lease_seconds,
      max_claims: incoming.max_claims ?? start.max_claims,
      max_items_per_run: incoming.max_items_per_run ?? start.max_items_per_run,
      actor_key: incoming.actor_key ?? start.actor_key,
      categories,
    };
  }

  if (merged.context_default_budget_bytes > merged.context_max_budget_bytes) {
    invalidSettings('context_default_budget_bytes must not exceed context_max_budget_bytes.');
  }
  if (merged.assist_default_budget_bytes > merged.assist_max_budget_bytes) {
    invalidSettings('assist_default_budget_bytes must not exceed assist_max_budget_bytes.');
  }
  if (merged.max_title_bytes > merged.max_observation_bytes) {
    invalidSettings('max_title_bytes must not exceed max_observation_bytes.');
  }
  if (merged.skill_freshness_floor + merged.skill_freshness_weight > 1) {
    invalidSettings('skill_freshness_floor + skill_freshness_weight must not exceed 1.');
  }
  if (merged.observation_freshness_floor + merged.observation_freshness_weight > 1) {
    invalidSettings('observation_freshness_floor + observation_freshness_weight must not exceed 1.');
  }
  return merged;
}

export function resolveSettings(
  raw: string | object | null | undefined,
  workspaceKind?: WorkspaceKind,
): Settings {
  const parsed = parseRaw(raw);
  const base = cloneDefaults(workspaceKind);
  if (parsed === undefined) return base;
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    invalidSettings('Workspace settings must be a JSON object.');
  }
  const override = validateOverride(parsed);
  return applyOverride(base, override, 'stored');
}

export function mergeSettingsJson(
  existingJson: string | null | undefined,
  overrides: unknown,
  options: { workspaceKind?: WorkspaceKind } = {},
): { settings: Settings; json: string } {
  const base = resolveSettings(existingJson, options.workspaceKind);
  const override = validateOverride(overrides);
  const settings = applyOverride(base, override, 'update');
  return { settings, json: JSON.stringify(settings) };
}

export function summarizeAutomationSettings(automation: AutomationSettings): Record<string, unknown> {
  return {
    preset: automation.preset,
    enabled: automation.enabled,
    version: automation.version,
    allowed_scopes: [...automation.allowed_scopes],
    lease_seconds: automation.lease_seconds,
    max_claims: automation.max_claims,
    max_items_per_run: automation.max_items_per_run,
    actor_key: automation.actor_key,
    categories: cloneAutomationSettings(automation).categories,
  };
}

export function reviewWindowDays(
  settings: Settings,
  type: ObservationType,
): number | null {
  return settings.review_windows_days[type] ?? null;
}
