export const PROFILE_NAMES = ['core', 'agent', 'admin'] as const;
export type ProfileName = (typeof PROFILE_NAMES)[number];

export const TOOL_NAMES = [
  'memory_assist',
  'memory_search',
  'memory_get',
  'memory_timeline',
  'memory_context',
  'memory_save',
  'memory_update',
  'memory_review',
  'memory_delete',
  'memory_session_start',
  'memory_session_end',
  'memory_session_summary',
  'memory_session_finalize',
  'memory_current_project',
  'memory_list_projects',
  'memory_stats',
  'memory_doctor',
  'memory_save_prompt',
  'memory_export',
  'memory_import',
  'memory_ledger',
  'skill_create',
  'skill_update',
  'skill_get',
  'skill_search',
  'skill_test',
  'skill_report_outcome',
  'skill_candidates',
  'skill_promote',
  'skill_deprecate',
  'skill_tree',
  'skill_refresh',
  'skill_export_md',
  'skill_import_md',
  'project_context_get',
  'project_context_save',
  'decision_evaluate',
  'memory_judge',
  'memory_compare',
  'memory_consolidate',
  'obsidian_export',
  'obsidian_index',
  'embeddings_status',
  'embeddings_reindex',
  'approval_list',
  'approval_decide',
  'privacy_review',
  'memory_forget_subject',
  'memory_health',
  'audit_log',
  'team_metrics',
  'workspace_create',
  'workspace_list',
  'workspace_update_settings',
  'workspace_bootstrap_token',
  'token_create',
  'token_list',
  'token_revoke',
  'membership_add',
  'membership_list',
  'membership_remove',
  'work_inbox',
  'work_inspect',
  'work_claim',
  'work_release',
  'work_resolve',
  'work_status',
  'work_automation_run',
] as const;
export type ToolName = (typeof TOOL_NAMES)[number];

/** Perfiles: core <= 8; agent añade contextos/decisiones/judge/bandeja de trabajo; admin añade consolidate/obsidian/embeddings/gobernanza. */
export const PROFILE_TOOLS: Record<ProfileName, readonly ToolName[]> = {
  core: [
    'memory_assist',
    'memory_search',
    'memory_get',
    'memory_context',
    'memory_save',
    'memory_session_finalize',
    'skill_create',
    'skill_report_outcome',
  ],
  agent: [
    'memory_assist',
    'memory_search',
    'memory_get',
    'memory_context',
    'memory_save',
    'memory_session_finalize',
    'memory_timeline',
    'memory_update',
    'memory_review',
    'memory_session_start',
    'memory_session_end',
    'memory_session_summary',
    'memory_current_project',
    'memory_list_projects',
    'memory_stats',
    'memory_doctor',
    'memory_save_prompt',
    'skill_create',
    'skill_update',
    'skill_get',
    'skill_search',
    'skill_test',
    'skill_report_outcome',
    'skill_candidates',
    'skill_promote',
    'skill_deprecate',
    'skill_tree',
    'skill_refresh',
    'skill_export_md',
    'skill_import_md',
    'project_context_get',
    'project_context_save',
    'decision_evaluate',
    'memory_judge',
    'memory_compare',
    'work_inbox',
    'work_inspect',
    'work_claim',
    'work_release',
    'work_resolve',
    'work_status',
    'work_automation_run',
  ],
  admin: [...TOOL_NAMES],
};

export const DEFAULT_PROFILE: ProfileName = 'agent';

export function isProfileName(value: string): value is ProfileName {
  return (PROFILE_NAMES as readonly string[]).includes(value);
}

export function resolveProfile(
  raw: string | undefined,
  env: Record<string, string | undefined> = process.env,
): ProfileName {
  const candidate = (raw ?? env.MEMORIUM_PROFILE ?? DEFAULT_PROFILE).trim();
  if (isProfileName(candidate)) return candidate;
  throw new Error(
    `Invalid MCP profile "${candidate}". Use one of: ${PROFILE_NAMES.join(', ')}.`,
  );
}

export function profileHasTool(profile: ProfileName, tool: string): boolean {
  return (PROFILE_TOOLS[profile] as readonly string[]).includes(tool);
}
