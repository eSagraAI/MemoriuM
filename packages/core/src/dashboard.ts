import type { SQLInputValue } from 'node:sqlite';
import type { BackupHealth } from './backup.js';
import type { Settings } from './config.js';
import { MEMORIUM_VERSION } from './export-import.js';
import { computeSkillFreshness, parseFreshnessJson } from './judgment.js';
import type { MemoryRepository } from './repository.js';
import type {
  ObservationStatus,
  ObservationType,
  Role,
  Scope,
  SkillStatus,
  WorkspaceKind,
} from './types.js';

/**
 * Dashboard agregado (lectura): métricas reales del workspace calculadas sobre SQLite,
 * respetando scopes visibles, allowlist de proyectos y rol del llamante.
 * No incluye contenido de observaciones ni prompts; los enlaces/eventos recientes se
 * filtran para no exponer entidades fuera de la visibilidad del token.
 */
export interface DashboardOverviewContext {
  repo: MemoryRepository;
  workspace: { id: string; slug: string; name: string; kind: WorkspaceKind | string };
  settings: Settings;
  nowIso: string;
  days: number;
  projectId: string | null;
  projectLabel: string | null;
  projectMissing: boolean;
  scopes: Scope[] | null;
  allowedProjectIds: string[] | null;
  actorId: string;
  localDevice: boolean;
  canGovernance: boolean;
  role: Role | null;
  backup: BackupHealth | null;
}

export interface DashboardActivityPoint {
  date: string;
  saves: number;
  updates: number;
  searches: number;
  no_matches: number;
  assists: number;
  reviews: number;
  outcomes: number;
  sessions: number;
  other: number;
  total: number;
}

export interface DashboardActivityWindow {
  saves: number;
  updates: number;
  searches: number;
  no_matches: number;
  assists: number;
  reviews: number;
  outcomes: number;
  sessions: number;
  total: number;
}

export interface DashboardProjectStat {
  id: string;
  project: string;
  archived: boolean;
  total: number;
  approved: number;
  draft: number;
  archived_observations: number;
  needs_review: number;
  pinned: number;
  last_updated_at: string | null;
}

export interface DashboardOverviewResult {
  generated_at: string;
  version: string;
  schema_version: number;
  workspace: { id: string; slug: string; name: string; kind: string };
  role: Role | null;
  local_device_mode: boolean;
  project: { filter: string | null; label: string; missing: boolean; all_projects: boolean };
  days: number;
  totals: {
    observations: number;
    approved: number;
    draft: number;
    archived: number;
    needs_review: number;
    pinned: number;
    projects: number;
    sessions: number;
    active_sessions: number;
    ended_sessions: number;
    finalized_sessions: number;
    skills: number;
    approved_skills: number;
    draft_skills: number;
    deprecated_skills: number;
    archived_skills: number;
    skills_needs_refresh: number;
    relations: number;
    pending_relations: number;
    conflicts: number;
    conflicts_pending: number;
    supersedes: number;
  };
  observations: {
    by_type: Array<{ type: ObservationType; count: number }>;
    by_scope: Array<{ scope: Scope; count: number }>;
    by_status: Array<{ status: ObservationStatus; count: number }>;
  };
  projects: DashboardProjectStat[];
  top_tags: Array<{ tag: string; count: number }>;
  activity: {
    series: DashboardActivityPoint[];
    windows: {
      last_24h: DashboardActivityWindow;
      last_7d: DashboardActivityWindow;
      last_30d: DashboardActivityWindow;
    };
  };
  queues: {
    review_due: number;
    review_drafts: number;
    approvals_pending: number | null;
    privacy_pending: number | null;
    sync_conflicts_open: number | null;
    sync_queue_pending: number | null;
    sync_queue_failed: number | null;
    prompts: number | null;
    prompts_policy: { allowed: boolean; reason: string | null };
  };
  weak_topics: Array<{ reason: string; count: number }>;
  recent_events: Array<{
    id: string;
    ts: string;
    event_type: string;
    entity_type: string | null;
    entity_id: string | null;
    project_id: string | null;
    session_id: string | null;
  }>;
  backup: BackupHealth | null;
}

type ActivityCategory =
  | 'saves'
  | 'updates'
  | 'searches'
  | 'no_matches'
  | 'assists'
  | 'reviews'
  | 'outcomes'
  | 'sessions';

function activityCategory(eventType: string): ActivityCategory | null {
  switch (eventType) {
    case 'save':
      return 'saves';
    case 'update':
    case 'delete':
    case 'pin':
      return 'updates';
    case 'search':
      return 'searches';
    case 'no_match':
      return 'no_matches';
    case 'assist':
    case 'context':
      return 'assists';
    case 'review':
      return 'reviews';
    case 'skill_outcome':
      return 'outcomes';
    case 'session_start':
    case 'session_end':
    case 'session_summary':
    case 'session_finalize':
      return 'sessions';
    default:
      return null;
  }
}

function emptyWindow(): DashboardActivityWindow {
  return {
    saves: 0,
    updates: 0,
    searches: 0,
    no_matches: 0,
    assists: 0,
    reviews: 0,
    outcomes: 0,
    sessions: 0,
    total: 0,
  };
}

function emptyPoint(date: string): DashboardActivityPoint {
  return {
    date,
    saves: 0,
    updates: 0,
    searches: 0,
    no_matches: 0,
    assists: 0,
    reviews: 0,
    outcomes: 0,
    sessions: 0,
    other: 0,
    total: 0,
  };
}

function count(value: unknown): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function textOrNull(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}

function parseObject(raw: unknown): Record<string, unknown> {
  if (typeof raw !== 'string' || raw.length === 0) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return {};
  } catch {
    return {};
  }
}

export function buildDashboardOverview(ctx: DashboardOverviewContext): DashboardOverviewResult {
  const db = ctx.repo.database();
  const { workspace, nowIso, days } = ctx;
  const schemaRow = db.get('SELECT MAX(version) AS version FROM schema_migrations');
  const schemaVersion = count(schemaRow?.version);

  const baseClauses = ['o.workspace_id = ?', 'o.deleted_at IS NULL'];
  const baseParams: SQLInputValue[] = [workspace.id];
  if (ctx.projectId) {
    baseClauses.push('o.project_id = ?');
    baseParams.push(ctx.projectId);
  } else if (ctx.allowedProjectIds !== null) {
    if (ctx.allowedProjectIds.length === 0) {
      baseClauses.push('1 = 0');
    } else {
      baseClauses.push(`o.project_id IN (${ctx.allowedProjectIds.map(() => '?').join(', ')})`);
      baseParams.push(...ctx.allowedProjectIds);
    }
  }
  if (ctx.scopes !== null) {
    if (ctx.scopes.length === 0) {
      baseClauses.push('1 = 0');
    } else {
      baseClauses.push(`o.scope IN (${ctx.scopes.map(() => '?').join(', ')})`);
      baseParams.push(...ctx.scopes);
    }
  }
  const baseWhere = baseClauses.join(' AND ');

  const projectStats = new Map<string, DashboardProjectStat>();
  const typeCounts = new Map<ObservationType, number>();
  const scopeCounts = new Map<Scope, number>();
  const statusCounts = new Map<ObservationStatus, number>();
  let totalObservations = 0;
  let pinned = 0;
  let needsReview = 0;

  if (!ctx.projectMissing) {
    const rows = db.all(
      `SELECT o.project_id AS project_id, o.type AS type, o.scope AS scope, o.status AS status,
              COUNT(*) AS count,
              SUM(CASE WHEN o.review_after IS NOT NULL AND o.review_after <= ? THEN 1 ELSE 0 END) AS due,
              SUM(CASE WHEN o.pinned_local = 1 THEN 1 ELSE 0 END) AS pinned_count,
              MAX(o.updated_at) AS last_updated
       FROM observations o
       WHERE ${baseWhere}
       GROUP BY o.project_id, o.type, o.scope, o.status`,
      nowIso,
      ...baseParams,
    );
    for (const row of rows) {
      const projectId = String(row.project_id);
      const type = String(row.type) as ObservationType;
      const scope = String(row.scope) as Scope;
      const status = String(row.status) as ObservationStatus;
      const n = count(row.count);
      const due = count(row.due);
      const pinnedCount = count(row.pinned_count);
      const lastUpdated = textOrNull(row.last_updated);
      totalObservations += n;
      pinned += pinnedCount;
      typeCounts.set(type, (typeCounts.get(type) ?? 0) + n);
      scopeCounts.set(scope, (scopeCounts.get(scope) ?? 0) + n);
      statusCounts.set(status, (statusCounts.get(status) ?? 0) + n);
      if (status === 'approved') needsReview += due;
      const stat = projectStats.get(projectId) ?? {
        id: projectId,
        project: projectId,
        archived: false,
        total: 0,
        approved: 0,
        draft: 0,
        archived_observations: 0,
        needs_review: 0,
        pinned: 0,
        last_updated_at: null,
      };
      stat.total += n;
      stat.pinned += pinnedCount;
      if (status === 'approved') {
        stat.approved += n;
        stat.needs_review += due;
      } else if (status === 'draft') {
        stat.draft += n;
      } else if (status === 'archived') {
        stat.archived_observations += n;
      }
      if (lastUpdated && (!stat.last_updated_at || lastUpdated > stat.last_updated_at)) {
        stat.last_updated_at = lastUpdated;
      }
      projectStats.set(projectId, stat);
    }
  }

  const projectRows = db.all(
    'SELECT id, canonical_name, archived_at FROM projects WHERE workspace_id = ? ORDER BY canonical_name ASC',
    workspace.id,
  );
  const projects: DashboardProjectStat[] = [];
  if (!ctx.projectMissing) {
    for (const row of projectRows) {
      const id = String(row.id);
      if (ctx.projectId && id !== ctx.projectId) continue;
      if (ctx.allowedProjectIds !== null && !ctx.allowedProjectIds.includes(id)) continue;
      const stat = projectStats.get(id) ?? {
        id,
        project: String(row.canonical_name),
        archived: row.archived_at !== null && row.archived_at !== undefined,
        total: 0,
        approved: 0,
        draft: 0,
        archived_observations: 0,
        needs_review: 0,
        pinned: 0,
        last_updated_at: null,
      };
      stat.project = String(row.canonical_name);
      stat.archived = row.archived_at !== null && row.archived_at !== undefined;
      projects.push(stat);
    }
    projects.sort((a, b) => b.total - a.total || a.project.localeCompare(b.project));
  }

  const tagRows = ctx.projectMissing
    ? []
    : db.all(
        `SELECT ot.tag AS tag, COUNT(*) AS count
         FROM observation_tags ot
         JOIN observations o ON o.id = ot.observation_id
         WHERE ${baseWhere}
         GROUP BY ot.tag
         ORDER BY count DESC, ot.tag ASC
         LIMIT 12`,
        ...baseParams,
      );
  const topTags = tagRows.map((row) => ({ tag: String(row.tag), count: count(row.count) }));

  // Actividad: eventos del ledger agrupados por día UTC + ventanas móviles.
  const nowMs = Date.parse(nowIso);
  const dayKeys: string[] = [];
  for (let i = days - 1; i >= 0; i -= 1) {
    dayKeys.push(new Date(nowMs - i * 86_400_000).toISOString().slice(0, 10));
  }
  const firstDay = dayKeys[0] ?? nowIso.slice(0, 10);
  const sinceIso = `${firstDay}T00:00:00.000Z`;
  const ledgerClauses = ['workspace_id = ?', 'ts >= ?', 'ts <= ?'];
  const ledgerParams: SQLInputValue[] = [workspace.id, sinceIso, nowIso];
  if (ctx.projectId) {
    ledgerClauses.push('project_id = ?');
    ledgerParams.push(ctx.projectId);
  } else if (ctx.allowedProjectIds !== null) {
    if (ctx.allowedProjectIds.length === 0) {
      ledgerClauses.push('1 = 0');
    } else {
      ledgerClauses.push(`project_id IN (${ctx.allowedProjectIds.map(() => '?').join(', ')})`);
      ledgerParams.push(...ctx.allowedProjectIds);
    }
  }
  const ledgerWhere = ledgerClauses.join(' AND ');
  const activityRows = ctx.projectMissing
    ? []
    : db.all(
        `SELECT substr(ts, 1, 10) AS day, event_type AS event_type, COUNT(*) AS count
         FROM ledger_events
         WHERE ${ledgerWhere}
         GROUP BY substr(ts, 1, 10), event_type`,
        ...ledgerParams,
      );
  const seriesByDay = new Map<string, DashboardActivityPoint>();
  for (const date of dayKeys) seriesByDay.set(date, emptyPoint(date));
  for (const row of activityRows) {
    const day = String(row.day);
    const point = seriesByDay.get(day);
    if (!point) continue;
    const eventType = String(row.event_type);
    const n = count(row.count);
    point.total += n;
    const category = activityCategory(eventType);
    if (category) point[category] += n;
    else point.other += n;
  }
  const activitySeries = dayKeys.map((date) => seriesByDay.get(date) ?? emptyPoint(date));

  const windowCounts = (cutoffIso: string): DashboardActivityWindow => {
    const win = emptyWindow();
    if (ctx.projectMissing) return win;
    const params: SQLInputValue[] = [workspace.id, cutoffIso, nowIso];
    const clauses = ['workspace_id = ?', 'ts >= ?', 'ts <= ?'];
    if (ctx.projectId) {
      clauses.push('project_id = ?');
      params.push(ctx.projectId);
    } else if (ctx.allowedProjectIds !== null) {
      if (ctx.allowedProjectIds.length === 0) clauses.push('1 = 0');
      else {
        clauses.push(`project_id IN (${ctx.allowedProjectIds.map(() => '?').join(', ')})`);
        params.push(...ctx.allowedProjectIds);
      }
    }
    const rows = db.all(
      `SELECT event_type AS event_type, COUNT(*) AS count FROM ledger_events
       WHERE ${clauses.join(' AND ')} GROUP BY event_type`,
      ...params,
    );
    for (const row of rows) {
      const n = count(row.count);
      win.total += n;
      const category = activityCategory(String(row.event_type));
      if (category) win[category] += n;
    }
    return win;
  };

  // Sesiones.
  const sessionClauses = ['workspace_id = ?'];
  const sessionParams: SQLInputValue[] = [workspace.id];
  if (ctx.projectId) {
    sessionClauses.push('project_id = ?');
    sessionParams.push(ctx.projectId);
  } else if (ctx.allowedProjectIds !== null) {
    if (ctx.allowedProjectIds.length === 0) sessionClauses.push('1 = 0');
    else {
      sessionClauses.push(`project_id IN (${ctx.allowedProjectIds.map(() => '?').join(', ')})`);
      sessionParams.push(...ctx.allowedProjectIds);
    }
  }
  let activeSessions = 0;
  let endedSessions = 0;
  let finalizedCount = 0;
  if (!ctx.projectMissing) {
    const sessionRows = db.all(
      `SELECT status AS status, COUNT(*) AS count FROM sessions WHERE ${sessionClauses.join(' AND ')} GROUP BY status`,
      ...sessionParams,
    );
    for (const row of sessionRows) {
      if (String(row.status) === 'active') activeSessions += count(row.count);
      else if (String(row.status) === 'ended') endedSessions += count(row.count);
    }
    const finalizedClauses = ['sf.workspace_id = ?'];
    const finalizedParams: SQLInputValue[] = [workspace.id];
    if (ctx.projectId) {
      finalizedClauses.push(
        'EXISTS (SELECT 1 FROM sessions s WHERE s.id = sf.session_id AND s.project_id = ?)',
      );
      finalizedParams.push(ctx.projectId);
    } else if (ctx.allowedProjectIds !== null) {
      if (ctx.allowedProjectIds.length === 0) {
        finalizedClauses.push('1 = 0');
      } else {
        finalizedClauses.push(
          `EXISTS (SELECT 1 FROM sessions s WHERE s.id = sf.session_id AND s.project_id IN (${ctx.allowedProjectIds.map(() => '?').join(', ')}))`,
        );
        finalizedParams.push(...ctx.allowedProjectIds);
      }
    }
    const finalizedRow = db.get(
      `SELECT COUNT(*) AS count FROM session_finalizations sf WHERE ${finalizedClauses.join(' AND ')}`,
      ...finalizedParams,
    );
    finalizedCount = count(finalizedRow?.count);
  }

  // Skills visibles.
  const skillRows = ctx.projectMissing
    ? []
    : ctx.repo.listSkills(workspace.id).filter((row) => {
        if (row.deleted_at !== null) return false;
        if (row.status === 'draft' && row.author_id !== ctx.actorId) return false;
        if (ctx.scopes !== null && !ctx.scopes.includes(row.scope)) return false;
        if (ctx.projectId) {
          if (row.project_id !== null && row.project_id !== ctx.projectId) return false;
        } else if (ctx.allowedProjectIds !== null) {
          if (row.project_id !== null && !ctx.allowedProjectIds.includes(row.project_id)) return false;
        }
        return true;
      });
  const skillStatus = new Map<SkillStatus, number>();
  let skillsNeedsRefresh = 0;
  for (const row of skillRows) {
    skillStatus.set(row.status, (skillStatus.get(row.status) ?? 0) + 1);
    if (row.status === 'approved') {
      const freshness = computeSkillFreshness(
        parseFreshnessJson(row.freshness_json),
        row.created_at,
        nowIso,
        ctx.settings,
      );
      if (freshness.needs_refresh) skillsNeedsRefresh += 1;
    }
  }

  // Relaciones entre observaciones visibles.
  let relationRows: Array<Record<string, unknown>> = [];
  if (!ctx.projectMissing) {
    relationRows = db.all(
      `WITH visible AS (SELECT o.id AS id FROM observations o WHERE ${baseWhere})
       SELECT r.relation AS relation, r.status AS status, COUNT(*) AS count
       FROM relations r
       WHERE r.workspace_id = ?
         AND r.source_observation_id IN (SELECT id FROM visible)
         AND r.target_observation_id IN (SELECT id FROM visible)
       GROUP BY r.relation, r.status`,
      ...baseParams,
      workspace.id,
    );
  }
  let relationsTotal = 0;
  let pendingRelations = 0;
  let conflicts = 0;
  let conflictsPending = 0;
  let supersedes = 0;
  for (const row of relationRows) {
    const n = count(row.count);
    relationsTotal += n;
    const relation = String(row.relation);
    const status = String(row.status);
    if (status === 'pending') pendingRelations += n;
    if (relation === 'conflicts_with') {
      conflicts += n;
      if (status === 'pending') conflictsPending += n;
    }
    if (relation === 'supersedes') supersedes += n;
  }

  // Colas de gobernanza (solo owner/approver o sesión local; el resto recibe null).
  const promptsPolicyAllowed = ctx.localDevice || ctx.settings.shared_transport_allow_prompts;
  const promptsPolicy = {
    allowed: promptsPolicyAllowed,
    reason: promptsPolicyAllowed ? null : 'shared_transport_allow_prompts=false',
  };
  let approvalsPending: number | null = null;
  let privacyPending: number | null = null;
  let syncConflictsOpen: number | null = null;
  let syncQueuePending: number | null = null;
  let syncQueueFailed: number | null = null;
  let promptsCount: number | null = null;
  if (ctx.canGovernance) {
    approvalsPending = count(
      db.get(
        "SELECT COUNT(*) AS count FROM approval_requests WHERE workspace_id = ? AND status = 'pending'",
        workspace.id,
      )?.count,
    );
    privacyPending = count(
      db.get(
        "SELECT COUNT(*) AS count FROM privacy_reviews WHERE workspace_id = ? AND status = 'pending'",
        workspace.id,
      )?.count,
    );
    syncConflictsOpen = count(
      db.get(
        "SELECT COUNT(*) AS count FROM sync_conflicts WHERE workspace_id = ? AND status = 'open'",
        workspace.id,
      )?.count,
    );
    syncQueuePending = count(
      db.get(
        "SELECT COUNT(*) AS count FROM sync_offline_queue WHERE workspace_id = ? AND status IN ('pending', 'retry')",
        workspace.id,
      )?.count,
    );
    syncQueueFailed = count(
      db.get(
        "SELECT COUNT(*) AS count FROM sync_offline_queue WHERE workspace_id = ? AND status = 'failed'",
        workspace.id,
      )?.count,
    );
  }
  if (promptsPolicyAllowed && ctx.canGovernance) {
    if (ctx.projectMissing) {
      promptsCount = 0;
    } else if (ctx.projectId) {
      promptsCount = count(
        db.get(
          'SELECT COUNT(*) AS count FROM prompts WHERE workspace_id = ? AND deleted_at IS NULL AND project_id = ?',
          workspace.id,
          ctx.projectId,
        )?.count,
      );
    } else if (ctx.allowedProjectIds !== null) {
      if (ctx.allowedProjectIds.length === 0) {
        promptsCount = 0;
      } else {
        promptsCount = count(
          db.get(
            `SELECT COUNT(*) AS count FROM prompts WHERE workspace_id = ? AND deleted_at IS NULL AND project_id IN (${ctx.allowedProjectIds.map(() => '?').join(', ')})`,
            workspace.id,
            ...ctx.allowedProjectIds,
          )?.count,
        );
      }
    } else {
      promptsCount = count(
        db.get(
          'SELECT COUNT(*) AS count FROM prompts WHERE workspace_id = ? AND deleted_at IS NULL',
          workspace.id,
        )?.count,
      );
    }
  }

  // Temas débiles (no_match), sin contenido.
  const weakClauses = ["workspace_id = ?", "event_type = 'no_match'"];
  const weakParams: SQLInputValue[] = [workspace.id];
  if (ctx.projectId) {
    weakClauses.push('project_id = ?');
    weakParams.push(ctx.projectId);
  } else if (ctx.allowedProjectIds !== null) {
    if (ctx.allowedProjectIds.length === 0) weakClauses.push('1 = 0');
    else {
      weakClauses.push(`project_id IN (${ctx.allowedProjectIds.map(() => '?').join(', ')})`);
      weakParams.push(...ctx.allowedProjectIds);
    }
  }
  const weakRows = ctx.projectMissing
    ? []
    : db.all(
        `SELECT metadata_json FROM ledger_events WHERE ${weakClauses.join(' AND ')} ORDER BY ts DESC LIMIT 300`,
        ...weakParams,
      );
  const weakMap = new Map<string, number>();
  for (const row of weakRows) {
    const metadata = parseObject(row.metadata_json);
    const reason = typeof metadata.reason === 'string' ? metadata.reason : 'unknown';
    weakMap.set(reason, (weakMap.get(reason) ?? 0) + 1);
  }
  const weakTopics = [...weakMap.entries()]
    .map(([reason, n]) => ({ reason, count: n }))
    .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason))
    .slice(0, 8);

  // Eventos recientes visibles (sin contenido; filtra entidades fuera de scope/allowlist).
  const recentEvents: DashboardOverviewResult['recent_events'] = [];
  if (!ctx.projectMissing) {
    const candidates = ctx.repo.listLedgerEvents(workspace.id, 80);
    for (const row of candidates) {
      if (recentEvents.length >= 10) break;
      if (ctx.projectId && row.project_id !== ctx.projectId) continue;
      if (
        ctx.allowedProjectIds !== null &&
        (row.project_id === null || !ctx.allowedProjectIds.includes(row.project_id))
      ) {
        continue;
      }
      if (row.entity_type === 'observation' && row.entity_id) {
        const obs = ctx.repo.getObservation(workspace.id, row.entity_id);
        if (!obs || obs.deleted_at !== null) continue;
        if (ctx.projectId && obs.project_id !== ctx.projectId) continue;
        if (ctx.scopes !== null && !ctx.scopes.includes(obs.scope)) continue;
      } else if (row.entity_type === 'skill' && row.entity_id) {
        const skill = ctx.repo.getSkill(workspace.id, row.entity_id);
        if (!skill || skill.deleted_at !== null) continue;
        if (ctx.scopes !== null && !ctx.scopes.includes(skill.scope)) continue;
      }
      recentEvents.push({
        id: row.id,
        ts: row.ts,
        event_type: row.event_type,
        entity_type: row.entity_type,
        entity_id: row.entity_id,
        project_id: row.project_id,
        session_id: row.session_id,
      });
    }
  }

  const projectLabel = ctx.projectLabel ?? (ctx.projectId ? ctx.projectId : 'todos los proyectos');
  return {
    generated_at: nowIso,
    version: MEMORIUM_VERSION,
    schema_version: schemaVersion,
    workspace: {
      id: workspace.id,
      slug: workspace.slug,
      name: workspace.name,
      kind: String(workspace.kind),
    },
    role: ctx.role,
    local_device_mode: ctx.localDevice,
    project: {
      filter: ctx.projectLabel ?? (ctx.projectId ? projectLabel : null),
      label: projectLabel,
      missing: ctx.projectMissing,
      all_projects: ctx.projectId === null && ctx.projectLabel === null,
    },
    days,
    totals: {
      observations: totalObservations,
      approved: statusCounts.get('approved') ?? 0,
      draft: statusCounts.get('draft') ?? 0,
      archived: statusCounts.get('archived') ?? 0,
      needs_review: needsReview,
      pinned,
      projects: projects.length,
      sessions: activeSessions + endedSessions,
      active_sessions: activeSessions,
      ended_sessions: endedSessions,
      finalized_sessions: finalizedCount,
      skills: skillRows.length,
      approved_skills: skillStatus.get('approved') ?? 0,
      draft_skills: skillStatus.get('draft') ?? 0,
      deprecated_skills: skillStatus.get('deprecated') ?? 0,
      archived_skills: skillStatus.get('archived') ?? 0,
      skills_needs_refresh: skillsNeedsRefresh,
      relations: relationsTotal,
      pending_relations: pendingRelations,
      conflicts,
      conflicts_pending: conflictsPending,
      supersedes,
    },
    observations: {
      by_type: [...typeCounts.entries()]
        .map(([type, n]) => ({ type, count: n }))
        .sort((a, b) => b.count - a.count || a.type.localeCompare(b.type)),
      by_scope: [...scopeCounts.entries()]
        .map(([scope, n]) => ({ scope, count: n }))
        .sort((a, b) => b.count - a.count || a.scope.localeCompare(b.scope)),
      by_status: [...statusCounts.entries()]
        .map(([status, n]) => ({ status, count: n }))
        .sort((a, b) => b.count - a.count || a.status.localeCompare(b.status)),
    },
    projects,
    top_tags: topTags,
    activity: {
      series: activitySeries,
      windows: {
        last_24h: windowCounts(new Date(nowMs - 86_400_000).toISOString()),
        last_7d: windowCounts(new Date(nowMs - 7 * 86_400_000).toISOString()),
        last_30d: windowCounts(new Date(nowMs - 30 * 86_400_000).toISOString()),
      },
    },
    queues: {
      review_due: needsReview,
      review_drafts: statusCounts.get('draft') ?? 0,
      approvals_pending: approvalsPending,
      privacy_pending: privacyPending,
      sync_conflicts_open: syncConflictsOpen,
      sync_queue_pending: syncQueuePending,
      sync_queue_failed: syncQueueFailed,
      prompts: promptsCount,
      prompts_policy: promptsPolicy,
    },
    weak_topics: weakTopics,
    recent_events: recentEvents,
    backup: ctx.backup,
  };
}
