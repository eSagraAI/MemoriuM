import { MEMORIUM_VERSION } from '@memorium/core';

export const OPENAPI_CONTRACT_NAME = 'memorium.openapi';
export const OPENAPI_CONTRACT_VERSION = 'openapi-v1';
export const OPENAPI_SPEC_VERSION = '3.1.0';
export const OPENAPI_PATH = 'docs/protocol/openapi-v1.json';

export type OpenApiTag =
  | 'health'
  | 'auth'
  | 'memory'
  | 'search'
  | 'sessions'
  | 'skills'
  | 'governance'
  | 'contexts'
  | 'decisions'
  | 'obsidian'
  | 'sync'
  | 'migration'
  | 'operations'
  | 'automation'
  | 'dashboard'
  | 'mcp-info';

type AuthMode = 'public' | 'bearer' | 'session' | 'bearer_or_session' | 'cookie';

interface OpenApiQueryParameter {
  name: string;
  type: 'string' | 'boolean' | 'integer';
  required?: boolean;
  description?: string;
}

interface OperationDescriptor {
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE' | 'PUT';
  path: string;
  tag: OpenApiTag;
  summary: string;
  auth: AuthMode;
  mutating: boolean;
  query?: readonly OpenApiQueryParameter[];
}

const OBSERVATION_QUERY: readonly OpenApiQueryParameter[] = [
  { name: 'project', type: 'string' },
  { name: 'all_projects', type: 'boolean' },
  { name: 'scopes', type: 'string', description: 'Comma-separated scopes.' },
  { name: 'type', type: 'string' },
  { name: 'statuses', type: 'string', description: 'Comma-separated statuses.' },
  { name: 'tag', type: 'string' },
  { name: 'freshness', type: 'string' },
  { name: 'pinned', type: 'boolean', description: 'Filter by native pinned state (true/false).' },
  { name: 'sort', type: 'string' },
  { name: 'limit', type: 'integer' },
  { name: 'offset', type: 'integer' },
];

/**
 * Declarative list of every REST `/api/v1` route (plus `/health`). The compatibility test
 * cross-checks this list against the routes actually registered by the Fastify server.
 */
export const OPENAPI_OPERATIONS: readonly OperationDescriptor[] = [
  { method: 'GET', path: '/health', tag: 'health', summary: 'Public health probe (no content).', auth: 'public', mutating: false },
  { method: 'POST', path: '/api/v1/auth/bootstrap', tag: 'auth', summary: 'Exchange a one-time bootstrap token for a UI session.', auth: 'public', mutating: false },
  { method: 'POST', path: '/api/v1/auth/login', tag: 'auth', summary: 'Create a UI session from an API token.', auth: 'public', mutating: false },
  { method: 'POST', path: '/api/v1/auth/logout', tag: 'auth', summary: 'Revoke the current UI session.', auth: 'cookie', mutating: true },
  { method: 'GET', path: '/api/v1/me', tag: 'auth', summary: 'Return the authenticated workspace/actor/role/scopes.', auth: 'bearer_or_session', mutating: false },
  { method: 'GET', path: '/api/v1/dashboard/overview', tag: 'dashboard', summary: 'Aggregate dashboard metrics, activity, queues and backup health (no content).', auth: 'bearer_or_session', mutating: false },
  { method: 'GET', path: '/api/v1/dashboard/observations', tag: 'dashboard', summary: 'Browse observations with filters, freshness and sort (role/scope aware).', auth: 'bearer_or_session', mutating: false, query: OBSERVATION_QUERY },
  { method: 'GET', path: '/api/v1/dashboard/sessions', tag: 'dashboard', summary: 'List sessions for the dashboard timeline.', auth: 'bearer_or_session', mutating: false },
  { method: 'GET', path: '/api/v1/dashboard/sessions/:id', tag: 'dashboard', summary: 'Session detail: summary, observations, handoffs and ledger events.', auth: 'bearer_or_session', mutating: false },
  { method: 'GET', path: '/api/v1/dashboard/prompts', tag: 'dashboard', summary: 'List stored prompts when workspace prompt policy allows it (owner/approver).', auth: 'bearer_or_session', mutating: false },
  { method: 'DELETE', path: '/api/v1/dashboard/prompts/:id', tag: 'dashboard', summary: 'Hard delete a stored prompt when prompt policy allows it (owner).', auth: 'bearer_or_session', mutating: true },
  { method: 'POST', path: '/api/v1/dashboard/backup', tag: 'dashboard', summary: 'Create an encrypted local backup using a passphrase in the request body (owner).', auth: 'bearer_or_session', mutating: true },
  { method: 'GET', path: '/api/v1/health', tag: 'health', summary: 'Authenticated health probe with backup/sync checks.', auth: 'bearer_or_session', mutating: false },
  { method: 'GET', path: '/api/v1/mcp-profile', tag: 'mcp-info', summary: 'Describe the MCP profile derived from the token/session.', auth: 'bearer_or_session', mutating: false },
  { method: 'POST', path: '/api/v1/observations', tag: 'memory', summary: 'Save an observation.', auth: 'bearer_or_session', mutating: true },
  { method: 'GET', path: '/api/v1/observations', tag: 'memory', summary: 'List observations with filters (including pinned), freshness and sort.', auth: 'bearer_or_session', mutating: false, query: OBSERVATION_QUERY },
  { method: 'GET', path: '/api/v1/observations/:id', tag: 'memory', summary: 'Get an observation by id (optional history).', auth: 'bearer_or_session', mutating: false },
  { method: 'PATCH', path: '/api/v1/observations/:id', tag: 'memory', summary: 'Update an observation with optimistic lock.', auth: 'bearer_or_session', mutating: true },
  { method: 'DELETE', path: '/api/v1/observations/:id', tag: 'memory', summary: 'Soft or hard delete an observation.', auth: 'bearer_or_session', mutating: true },
  { method: 'POST', path: '/api/v1/observations/:id/pin', tag: 'memory', summary: 'Pin or unpin an observation natively (idempotent, synced, sets pinned_at/pinned_by).', auth: 'bearer_or_session', mutating: true },
  { method: 'POST', path: '/api/v1/search', tag: 'search', summary: 'Lexical or hybrid search with no-match honesty.', auth: 'bearer_or_session', mutating: false },
  { method: 'POST', path: '/api/v1/assist', tag: 'search', summary: 'Budgeted assistance context (skills, handoffs, observations).', auth: 'bearer_or_session', mutating: false },
  { method: 'POST', path: '/api/v1/context', tag: 'memory', summary: 'Budgeted memory context.', auth: 'bearer_or_session', mutating: false },
  { method: 'GET', path: '/api/v1/timeline', tag: 'memory', summary: 'Timeline of observations for a project.', auth: 'bearer_or_session', mutating: false, query: [
    { name: 'project', type: 'string' },
    { name: 'all_projects', type: 'boolean' },
    { name: 'scopes', type: 'string' },
    { name: 'type', type: 'string' },
    { name: 'statuses', type: 'string' },
    { name: 'pinned', type: 'boolean', description: 'Filter by native pinned state (true/false).' },
    { name: 'since', type: 'string' },
    { name: 'until', type: 'string' },
    { name: 'limit', type: 'integer' },
    { name: 'offset', type: 'integer' },
  ] },
  { method: 'GET', path: '/api/v1/projects', tag: 'memory', summary: 'List projects (include_archived=true shows archived projects).', auth: 'bearer_or_session', mutating: false, query: [
    { name: 'include_archived', type: 'boolean', description: 'Include archived projects (hidden by default).' },
  ] },
  { method: 'GET', path: '/api/v1/projects/:id/aliases', tag: 'memory', summary: 'List aliases of a project (canonical name, alias or prj_ id).', auth: 'bearer_or_session', mutating: false },
  { method: 'POST', path: '/api/v1/projects/aliases', tag: 'memory', summary: 'Register a project alias.', auth: 'bearer_or_session', mutating: true },
  { method: 'DELETE', path: '/api/v1/projects/:id/aliases', tag: 'memory', summary: 'Remove a key alias from a project.', auth: 'bearer_or_session', mutating: true },
  { method: 'POST', path: '/api/v1/projects/:id/archive', tag: 'memory', summary: 'Archive a project (reversible via archived_at).', auth: 'bearer_or_session', mutating: true },
  { method: 'POST', path: '/api/v1/projects/:id/unarchive', tag: 'memory', summary: 'Unarchive a project.', auth: 'bearer_or_session', mutating: true },
  { method: 'PATCH', path: '/api/v1/projects/:id', tag: 'memory', summary: 'Rename a project canonical name (conflict-safe).', auth: 'bearer_or_session', mutating: true },
  { method: 'DELETE', path: '/api/v1/projects/:id', tag: 'memory', summary: 'Delete an empty project or purge a non-empty project with confirm=<canonical_name>&force=true (owner/approver).', auth: 'bearer_or_session', mutating: true, query: [
    { name: 'confirm', type: 'string', required: true, description: 'Exact project canonical name.' },
    { name: 'force', type: 'boolean', description: 'Explicit purge for non-empty projects.' },
    { name: 'purge', type: 'boolean', description: 'Alias of force.' },
  ] },
  { method: 'POST', path: '/api/v1/sessions/start', tag: 'sessions', summary: 'Start or resume a session.', auth: 'bearer_or_session', mutating: true },
  { method: 'POST', path: '/api/v1/sessions/end', tag: 'sessions', summary: 'End a session.', auth: 'bearer_or_session', mutating: true },
  { method: 'POST', path: '/api/v1/sessions/summary', tag: 'sessions', summary: 'Persist a structured session summary.', auth: 'bearer_or_session', mutating: true },
  { method: 'POST', path: '/api/v1/sessions/finalize', tag: 'sessions', summary: 'Atomic, idempotent session finalization.', auth: 'bearer_or_session', mutating: true },
  { method: 'POST', path: '/api/v1/skills', tag: 'skills', summary: 'Create a skill draft.', auth: 'bearer_or_session', mutating: true },
  { method: 'GET', path: '/api/v1/skills', tag: 'skills', summary: 'Search skills.', auth: 'bearer_or_session', mutating: false },
  { method: 'GET', path: '/api/v1/skills/tree', tag: 'skills', summary: 'Read-only skill tree by project/scope with life health, review candidates and recommended actions.', auth: 'bearer_or_session', mutating: false },
  { method: 'POST', path: '/api/v1/skills/import-md', tag: 'skills', summary: 'Import a portable SKILL.md as a draft skill (never auto-approved).', auth: 'bearer_or_session', mutating: true },
  { method: 'GET', path: '/api/v1/skills/:id', tag: 'skills', summary: 'Get a skill with freshness and outcomes.', auth: 'bearer_or_session', mutating: false },
  { method: 'GET', path: '/api/v1/skills/:id/export-md', tag: 'skills', summary: 'Export one permitted skill as redacted portable SKILL.md.', auth: 'bearer_or_session', mutating: false },
  { method: 'POST', path: '/api/v1/skills/:id/refresh', tag: 'skills', summary: 'Refresh only expired or selected skill blocks (new version; approved resets to draft).', auth: 'bearer_or_session', mutating: true },
  { method: 'PATCH', path: '/api/v1/skills/:id', tag: 'skills', summary: 'Update a skill (new version; approved resets to draft).', auth: 'bearer_or_session', mutating: true },
  { method: 'POST', path: '/api/v1/skills/:id/test', tag: 'skills', summary: 'Run deterministic skill structure/freshness/privacy test.', auth: 'bearer_or_session', mutating: false },
  { method: 'POST', path: '/api/v1/skills/:id/outcomes', tag: 'skills', summary: 'Report a skill outcome with provenance.', auth: 'bearer_or_session', mutating: true },
  { method: 'POST', path: '/api/v1/skills/:id/promote', tag: 'skills', summary: 'Approve or promote a skill through governance gates.', auth: 'bearer_or_session', mutating: true },
  { method: 'POST', path: '/api/v1/skills/:id/deprecate', tag: 'skills', summary: 'Deprecate or archive a skill without deleting it.', auth: 'bearer_or_session', mutating: true },
  { method: 'GET', path: '/api/v1/skills-candidates', tag: 'skills', summary: 'List skill candidates.', auth: 'bearer_or_session', mutating: false },
  { method: 'POST', path: '/api/v1/skills-candidates', tag: 'skills', summary: 'Offer or decide a skill candidate.', auth: 'bearer_or_session', mutating: true },
  { method: 'GET', path: '/api/v1/ledger', tag: 'operations', summary: 'Query the append-only ledger (IDs/hashes, no content; agent profile restricted to own non-private events).', auth: 'bearer_or_session', mutating: false },
  { method: 'GET', path: '/api/v1/stats', tag: 'operations', summary: 'Memory statistics.', auth: 'bearer_or_session', mutating: false },
  { method: 'GET', path: '/api/v1/value-receipt', tag: 'operations', summary: 'Local value receipt: estimated token savings, hit/no-match rates, skill usage and break-even with visible formulas and suppression.', auth: 'bearer_or_session', mutating: false },
  { method: 'GET', path: '/api/v1/export', tag: 'operations', summary: 'Export workspace data (private/prompts excluded by policy).', auth: 'bearer_or_session', mutating: false },
  { method: 'POST', path: '/api/v1/import', tag: 'operations', summary: 'Import a verified export payload.', auth: 'bearer_or_session', mutating: true },
  { method: 'GET', path: '/api/v1/sync/pull', tag: 'sync', summary: 'Pull server mutations since a sequence cursor.', auth: 'bearer_or_session', mutating: false },
  { method: 'POST', path: '/api/v1/sync/push', tag: 'sync', summary: 'Push idempotent sync mutations.', auth: 'bearer_or_session', mutating: true },
  { method: 'GET', path: '/api/v1/sync/status', tag: 'sync', summary: 'Sync status for the workspace.', auth: 'bearer_or_session', mutating: false },
  { method: 'GET', path: '/api/v1/sync/conflicts', tag: 'sync', summary: 'List sync conflicts.', auth: 'bearer_or_session', mutating: false },
  { method: 'POST', path: '/api/v1/sync/conflicts/:id/resolve', tag: 'sync', summary: 'Resolve a sync conflict.', auth: 'bearer_or_session', mutating: true },
  { method: 'GET', path: '/api/v1/sync/queue', tag: 'sync', summary: 'Inspect the offline queue.', auth: 'bearer_or_session', mutating: false },
  { method: 'GET', path: '/api/v1/migrations/batches', tag: 'migration', summary: 'List import/migration batches.', auth: 'bearer_or_session', mutating: false },
  { method: 'POST', path: '/api/v1/migrations/rollback', tag: 'migration', summary: 'Rollback an Engram migration batch.', auth: 'bearer_or_session', mutating: true },
  { method: 'GET', path: '/api/v1/repair/preview', tag: 'operations', summary: 'Preview safe repairs.', auth: 'bearer_or_session', mutating: false },
  { method: 'POST', path: '/api/v1/repair', tag: 'operations', summary: 'Apply safe repairs with explicit confirmation.', auth: 'bearer_or_session', mutating: true },
  { method: 'GET', path: '/api/v1/contexts', tag: 'contexts', summary: 'List project contexts.', auth: 'bearer_or_session', mutating: false },
  { method: 'GET', path: '/api/v1/contexts/current', tag: 'contexts', summary: 'Get the current project context.', auth: 'bearer_or_session', mutating: false },
  { method: 'POST', path: '/api/v1/contexts', tag: 'contexts', summary: 'Create or update a project context.', auth: 'bearer_or_session', mutating: true },
  { method: 'DELETE', path: '/api/v1/contexts/:id', tag: 'contexts', summary: 'Soft delete a project context.', auth: 'bearer_or_session', mutating: true },
  { method: 'GET', path: '/api/v1/decision-rules', tag: 'decisions', summary: 'List decision rules.', auth: 'bearer_or_session', mutating: false },
  { method: 'POST', path: '/api/v1/decision-rules', tag: 'decisions', summary: 'Create a decision rule draft.', auth: 'bearer_or_session', mutating: true },
  { method: 'PATCH', path: '/api/v1/decision-rules/:id', tag: 'decisions', summary: 'Update a decision rule.', auth: 'bearer_or_session', mutating: true },
  { method: 'POST', path: '/api/v1/decision-rules/:id/decide', tag: 'decisions', summary: 'Approve or deprecate a decision rule.', auth: 'bearer_or_session', mutating: true },
  { method: 'POST', path: '/api/v1/decisions/evaluate', tag: 'decisions', summary: 'Evaluate approved rules for a situation.', auth: 'bearer_or_session', mutating: false },
  { method: 'POST', path: '/api/v1/decisions/for', tag: 'decisions', summary: 'Router: rank approved non-private decision patterns for a situation with citations and supersessions (byte-budgeted).', auth: 'bearer_or_session', mutating: false },
  { method: 'GET', path: '/api/v1/decisions/journal', tag: 'decisions', summary: 'Decision journal (hash only).', auth: 'bearer_or_session', mutating: false },
  { method: 'GET', path: '/api/v1/conflicts', tag: 'decisions', summary: 'List relation conflicts.', auth: 'bearer_or_session', mutating: false },
  { method: 'POST', path: '/api/v1/relations/judge', tag: 'decisions', summary: 'Judge a relation candidate.', auth: 'bearer_or_session', mutating: true },
  { method: 'POST', path: '/api/v1/relations/compare', tag: 'decisions', summary: 'Compare two observations.', auth: 'bearer_or_session', mutating: true },
  { method: 'POST', path: '/api/v1/consolidate', tag: 'decisions', summary: 'Preview or confirm a consolidation plan.', auth: 'bearer_or_session', mutating: true },
  { method: 'GET', path: '/api/v1/embeddings/status', tag: 'operations', summary: 'Local embedding provider status.', auth: 'bearer_or_session', mutating: false },
  { method: 'POST', path: '/api/v1/embeddings/reindex', tag: 'operations', summary: 'Reindex local embeddings (opt-in provider).', auth: 'bearer_or_session', mutating: true },
  { method: 'POST', path: '/api/v1/obsidian/export', tag: 'obsidian', summary: 'Export the managed Obsidian mirror.', auth: 'bearer_or_session', mutating: true },
  { method: 'POST', path: '/api/v1/obsidian/index', tag: 'obsidian', summary: 'Index a vault in read-only mode.', auth: 'bearer_or_session', mutating: false },
  { method: 'POST', path: '/api/v1/obsidian/search', tag: 'obsidian', summary: 'Search indexed vault notes with citations.', auth: 'bearer_or_session', mutating: false },
  { method: 'POST', path: '/api/v1/obsidian/writeback', tag: 'obsidian', summary: 'Write back managed notes into review.', auth: 'bearer_or_session', mutating: true },
  { method: 'GET', path: '/api/v1/obsidian/status', tag: 'obsidian', summary: 'Obsidian mirror/index status.', auth: 'bearer_or_session', mutating: false },
  { method: 'GET', path: '/api/v1/reviews', tag: 'memory', summary: 'List observations due for review.', auth: 'bearer_or_session', mutating: false },
  { method: 'POST', path: '/api/v1/reviews', tag: 'memory', summary: 'Confirm, approve or archive observations.', auth: 'bearer_or_session', mutating: true },
  { method: 'GET', path: '/api/v1/approvals', tag: 'governance', summary: 'List approval requests.', auth: 'bearer_or_session', mutating: false },
  { method: 'POST', path: '/api/v1/approvals/:id/decide', tag: 'governance', summary: 'Approve or reject a request through gates.', auth: 'bearer_or_session', mutating: true },
  { method: 'GET', path: '/api/v1/privacy/reviews', tag: 'governance', summary: 'List privacy reviews with redacted previews.', auth: 'bearer_or_session', mutating: false },
  { method: 'POST', path: '/api/v1/privacy/reviews', tag: 'governance', summary: 'Scan and create a privacy review.', auth: 'bearer_or_session', mutating: true },
  { method: 'POST', path: '/api/v1/privacy/reviews/:id/decide', tag: 'governance', summary: 'Decide redact/keep/suppress on a privacy review.', auth: 'bearer_or_session', mutating: true },
  { method: 'POST', path: '/api/v1/privacy/forget-subject', tag: 'governance', summary: 'Purge subject data with hash-only audit.', auth: 'bearer_or_session', mutating: true },
  { method: 'GET', path: '/api/v1/audit', tag: 'governance', summary: 'List and verify the hash-chained audit log.', auth: 'bearer_or_session', mutating: false },
  { method: 'GET', path: '/api/v1/metrics/team', tag: 'governance', summary: 'Aggregated team metrics with k-anonymity suppression.', auth: 'bearer_or_session', mutating: false },
  { method: 'GET', path: '/api/v1/workspaces', tag: 'governance', summary: 'List workspaces visible to the token.', auth: 'bearer_or_session', mutating: false },
  { method: 'POST', path: '/api/v1/workspaces', tag: 'governance', summary: 'Create a workspace (local admin).', auth: 'bearer_or_session', mutating: true },
  { method: 'PATCH', path: '/api/v1/workspaces/settings', tag: 'governance', summary: 'Update workspace settings (owner).', auth: 'bearer_or_session', mutating: true },
  { method: 'POST', path: '/api/v1/workspaces/bootstrap-token', tag: 'governance', summary: 'Issue a one-time bootstrap token.', auth: 'bearer_or_session', mutating: true },
  { method: 'GET', path: '/api/v1/tokens', tag: 'governance', summary: 'List token metadata (never secrets).', auth: 'bearer_or_session', mutating: false },
  { method: 'POST', path: '/api/v1/tokens', tag: 'governance', summary: 'Create a scoped API token (secret shown once).', auth: 'bearer_or_session', mutating: true },
  { method: 'POST', path: '/api/v1/tokens/:id/revoke', tag: 'governance', summary: 'Revoke a token.', auth: 'bearer_or_session', mutating: true },
  { method: 'GET', path: '/api/v1/memberships', tag: 'governance', summary: 'List memberships.', auth: 'bearer_or_session', mutating: false },
  { method: 'POST', path: '/api/v1/memberships', tag: 'governance', summary: 'Add or update a membership.', auth: 'bearer_or_session', mutating: true },
  { method: 'DELETE', path: '/api/v1/memberships/:actorId', tag: 'governance', summary: 'Remove a membership (last owner protected).', auth: 'bearer_or_session', mutating: true },
  { method: 'GET', path: '/api/v1/automation/status', tag: 'automation', summary: 'Automation policy, visible work queue counts, active leases and recent audited decisions.', auth: 'bearer_or_session', mutating: false },
  { method: 'POST', path: '/api/v1/automation/run', tag: 'automation', summary: 'Run one deterministic automation pass permitted by the workspace policy (owner/approver).', auth: 'bearer_or_session', mutating: true },
  { method: 'GET', path: '/api/v1/work/inbox', tag: 'automation', summary: 'Unified, role/scope/project-filtered work inbox with policy, counts and leases.', auth: 'bearer_or_session', mutating: false },
  { method: 'GET', path: '/api/v1/work/items/:queue/:id', tag: 'automation', summary: 'Inspect one work item state, lease and decision history.', auth: 'bearer_or_session', mutating: false },
  { method: 'GET', path: '/api/v1/work/items/:queue/:id/context', tag: 'automation', summary: 'Read the redacted evidence, policy, lease and allowed actions needed to decide one work item (read-only).', auth: 'bearer_or_session', mutating: false },
  { method: 'POST', path: '/api/v1/work/items/:queue/:id/claim', tag: 'automation', summary: 'Claim or renew a temporary exclusive lease on a work item.', auth: 'bearer_or_session', mutating: true },
  { method: 'POST', path: '/api/v1/work/items/:queue/:id/release', tag: 'automation', summary: 'Release a held work lease with outcome released, needs_human or failed.', auth: 'bearer_or_session', mutating: true },
  { method: 'POST', path: '/api/v1/work/items/:queue/:id/resolve', tag: 'automation', summary: 'Resolve a leased work item with reason, evidence, confidence and idempotency.', auth: 'bearer_or_session', mutating: true },
];

function openApiPath(routePath: string): string {
  return routePath.replace(/:([A-Za-z0-9_]+)/g, '{$1}');
}

function securityFor(auth: AuthMode): Array<Record<string, string[]>> | undefined {
  if (auth === 'public') return undefined;
  if (auth === 'bearer') return [{ bearerAuth: [] }];
  if (auth === 'cookie') return [{ cookieAuth: [], csrfHeader: [] }];
  if (auth === 'session') return [{ cookieAuth: [] }];
  return [{ bearerAuth: [] }, { cookieAuth: [], csrfHeader: [] }];
}

function pathParameters(routePath: string): Array<Record<string, unknown>> {
  const names = [...routePath.matchAll(/:([A-Za-z0-9_]+)/g)].map((match) => match[1]);
  return names.map((name) => ({
    name,
    in: 'path',
    required: true,
    schema: { type: 'string' },
  }));
}

export function buildOpenApiSpec(): Record<string, unknown> {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const op of OPENAPI_OPERATIONS) {
    const path = openApiPath(op.path);
    const item = (paths[path] ??= {});
    const isHealth = op.path === '/health';
    const mutatingCode = op.path.endsWith('/bootstrap') || op.path.endsWith('/login') ? '200' : '200';
    const parameters = [
      ...pathParameters(op.path),
      ...(op.query ?? []).map((param) => ({
        name: param.name,
        in: 'query',
        required: param.required ?? false,
        ...(param.description ? { description: param.description } : {}),
        schema: { type: param.type },
      })),
    ];
    const operation: Record<string, unknown> = {
      operationId: `${op.method.toLowerCase()}_${op.path
        .replace(/^\/api\/v1\//, '')
        .replace(/^\//, '')
        .replace(/[:]/g, '')
        .replace(/[^A-Za-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')}`,
      tags: [op.tag],
      summary: op.summary,
      ...(securityFor(op.auth) ? { security: securityFor(op.auth) } : {}),
      ...(parameters.length > 0 ? { parameters } : {}),
    };
    const hasBody = op.method === 'POST' || op.method === 'PATCH' || op.method === 'PUT';
    if (hasBody) {
      operation.requestBody = {
        required: op.mutating || op.path.endsWith('/bootstrap') || op.path.endsWith('/login'),
        content: {
          'application/json': {
            schema: { type: 'object', additionalProperties: true },
          },
        },
      };
    }
    if (op.mutating && (op.auth === 'cookie' || op.auth === 'bearer_or_session')) {
      operation.parameters = [
        ...((operation.parameters as Array<Record<string, unknown>> | undefined) ?? []),
        {
          name: 'x-memorium-csrf',
          in: 'header',
          required: op.auth === 'cookie',
          description: 'Required when authenticating with the UI session cookie (double-submit).',
          schema: { type: 'string' },
        },
      ];
    }
    operation.responses = {
      [mutatingCode]: {
        description: 'Success envelope.',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } } },
      },
      '400': {
        description: 'Invalid argument / body.',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } },
      },
      ...(op.auth === 'public'
        ? {}
        : {
            '401': {
              description: 'Unauthenticated or revoked token.',
              content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } },
            },
            '403': {
              description: 'Forbidden by role, scope, CSRF or privacy policy.',
              content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } },
            },
          }),
      ...(isHealth
        ? {}
        : {
            '404': {
              description: 'Not found.',
              content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } },
            },
          }),
      ...(op.auth === 'public'
        ? {}
        : {
            '422': {
              description: 'Privacy/governance gate rejected the operation.',
              content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } },
            },
            '429': {
              description: 'Rate limited.',
              content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } },
            },
          }),
      '500': {
        description: 'Unexpected error (no stack traces or secrets).',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } },
      },
    };
    item[op.method.toLowerCase()] = operation;
  }
  return {
    contract: OPENAPI_CONTRACT_NAME,
    contract_version: OPENAPI_CONTRACT_VERSION,
    openapi: OPENAPI_SPEC_VERSION,
    info: {
      title: 'Memorium REST API',
      version: MEMORIUM_VERSION,
      description:
        'Contrato REST /api/v1 congelado para v1. Autenticación Bearer (mrm_...) o cookie de sesión + CSRF. El workspace se deriva del token/sesión; nunca del payload.',
      license: { name: 'MIT' },
    },
    servers: [{ url: 'http://127.0.0.1:8787', description: 'Default loopback bind' }],
    tags: [
      'health',
      'auth',
      'memory',
      'search',
      'sessions',
      'skills',
      'governance',
      'contexts',
      'decisions',
      'obsidian',
      'sync',
      'migration',
      'operations',
      'dashboard',
      'mcp-info',
    ].map((name) => ({ name })),
    paths,
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'mrm_<prefix>_<secret>',
        },
        cookieAuth: {
          type: 'apiKey',
          in: 'cookie',
          name: 'memorium_session',
        },
        csrfHeader: {
          type: 'apiKey',
          in: 'header',
          name: 'x-memorium-csrf',
        },
      },
      schemas: {
        SuccessEnvelope: {
          type: 'object',
          required: ['ok', 'data'],
          properties: {
            ok: { type: 'boolean', const: true },
            data: {},
            meta: { type: 'object', additionalProperties: true },
          },
        },
        ErrorEnvelope: {
          type: 'object',
          required: ['ok', 'error'],
          properties: {
            ok: { type: 'boolean', const: false },
            error: {
              type: 'object',
              required: ['code', 'message', 'remediation'],
              properties: {
                code: { type: 'string' },
                message: { type: 'string' },
                remediation: { type: 'string' },
                details: { type: 'object', additionalProperties: true },
              },
            },
          },
        },
      },
    },
  };
}

export function serializeOpenApiSpec(): string {
  return `${JSON.stringify(buildOpenApiSpec(), null, 2)}\n`;
}
