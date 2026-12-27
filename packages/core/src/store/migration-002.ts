export const MIGRATION_002_SQL = `
ALTER TABLE sessions ADD COLUMN parent_session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL;
ALTER TABLE sessions ADD COLUMN root_session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL;

CREATE INDEX ix_sessions_resume ON sessions(workspace_id, project_id, started_at DESC);

CREATE TABLE session_finalizations (
  session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  summary_observation_id TEXT NOT NULL REFERENCES observations(id),
  summary_mutation_id TEXT NOT NULL,
  summary_hash TEXT NOT NULL,
  finalized_at TEXT NOT NULL,
  summary_json TEXT NOT NULL DEFAULT '{}'
) STRICT;

CREATE INDEX ix_session_finalizations_workspace ON session_finalizations(workspace_id, finalized_at);

CREATE TABLE idempotency_records (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  op TEXT NOT NULL,
  client_request_id TEXT NOT NULL,
  result_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, op, client_request_id)
) STRICT;
`;
