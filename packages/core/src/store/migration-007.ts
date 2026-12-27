export const MIGRATION_007_SQL = `
CREATE TABLE work_leases (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  queue TEXT NOT NULL,
  item_id TEXT NOT NULL,
  entity_type TEXT,
  entity_id TEXT,
  project_name TEXT,
  scope TEXT,
  holder_actor_id TEXT NOT NULL REFERENCES actors(id) ON DELETE CASCADE,
  holder_actor_key TEXT NOT NULL,
  lease_token_hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'completed', 'released', 'expired')),
  outcome TEXT,
  note TEXT,
  decision_id TEXT,
  claimed_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  ended_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

CREATE UNIQUE INDEX ux_work_leases_active
  ON work_leases(workspace_id, queue, item_id)
  WHERE status = 'active';
CREATE INDEX ix_work_leases_item
  ON work_leases(workspace_id, queue, item_id, claimed_at DESC);
CREATE INDEX ix_work_leases_holder
  ON work_leases(workspace_id, holder_actor_id, status);

CREATE TABLE automation_runs (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  trigger TEXT NOT NULL CHECK (trigger IN ('manual', 'cli', 'api', 'mcp', 'hook', 'server_timer', 'worker')),
  triggered_by_actor_id TEXT REFERENCES actors(id) ON DELETE SET NULL,
  actor_id TEXT REFERENCES actors(id) ON DELETE SET NULL,
  status TEXT NOT NULL CHECK (status IN ('running', 'completed', 'failed')),
  dry_run INTEGER NOT NULL DEFAULT 0 CHECK (dry_run IN (0, 1)),
  policy_version INTEGER NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  summary_json TEXT NOT NULL DEFAULT '{}',
  error TEXT
) STRICT;

CREATE INDEX ix_automation_runs_ws
  ON automation_runs(workspace_id, started_at DESC);

CREATE TABLE automation_decisions (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  queue TEXT NOT NULL,
  item_id TEXT NOT NULL,
  entity_type TEXT,
  entity_id TEXT,
  project_name TEXT,
  scope TEXT,
  item_signature TEXT NOT NULL,
  action TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('deterministic', 'agent', 'human')),
  actor_id TEXT REFERENCES actors(id) ON DELETE SET NULL,
  run_id TEXT REFERENCES automation_runs(id) ON DELETE SET NULL,
  lease_id TEXT REFERENCES work_leases(id) ON DELETE SET NULL,
  policy_category TEXT NOT NULL,
  policy_version INTEGER NOT NULL,
  rule_id TEXT NOT NULL,
  confidence REAL,
  reason TEXT,
  evidence_hash TEXT,
  evidence_json TEXT NOT NULL DEFAULT '{}',
  result_json TEXT NOT NULL DEFAULT '{}',
  dedupe_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (workspace_id, dedupe_key)
) STRICT;

CREATE INDEX ix_automation_decisions_item
  ON automation_decisions(workspace_id, queue, item_id, created_at DESC);
CREATE INDEX ix_automation_decisions_ws
  ON automation_decisions(workspace_id, created_at DESC);
`;
