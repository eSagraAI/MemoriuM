export const MIGRATION_004_SQL = `
CREATE TABLE memberships (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  actor_id TEXT NOT NULL REFERENCES actors(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner','approver','member','reader','metrics')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, actor_id)
) STRICT;

CREATE INDEX ix_memberships_actor ON memberships(actor_id, workspace_id);

CREATE TABLE tokens (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  actor_id TEXT NOT NULL REFERENCES actors(id) ON DELETE CASCADE,
  label TEXT NOT NULL DEFAULT '',
  prefix TEXT NOT NULL,
  secret_hash TEXT NOT NULL,
  scopes_json TEXT NOT NULL DEFAULT '{}',
  expires_at TEXT,
  revoked_at TEXT,
  last_used_at TEXT,
  created_at TEXT NOT NULL
) STRICT;

CREATE UNIQUE INDEX ux_tokens_prefix ON tokens(prefix);
CREATE INDEX ix_tokens_workspace ON tokens(workspace_id, revoked_at);
CREATE INDEX ix_tokens_actor ON tokens(workspace_id, actor_id);

CREATE TABLE bootstrap_tokens (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  actor_id TEXT NOT NULL REFERENCES actors(id) ON DELETE CASCADE,
  prefix TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL
) STRICT;

CREATE UNIQUE INDEX ux_bootstrap_tokens_prefix ON bootstrap_tokens(prefix);
CREATE INDEX ix_bootstrap_tokens_workspace ON bootstrap_tokens(workspace_id, used_at);

CREATE TABLE ui_sessions (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  actor_id TEXT NOT NULL REFERENCES actors(id) ON DELETE CASCADE,
  session_hash TEXT NOT NULL UNIQUE,
  csrf_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL
) STRICT;

CREATE INDEX ix_ui_sessions_workspace ON ui_sessions(workspace_id, expires_at);

CREATE TABLE approval_requests (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('observation','skill')),
  entity_id TEXT NOT NULL,
  requested_by TEXT REFERENCES actors(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  payload_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','cancelled')),
  decided_by TEXT REFERENCES actors(id) ON DELETE SET NULL,
  decided_at TEXT,
  reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

CREATE INDEX ix_approval_requests_workspace ON approval_requests(workspace_id, status, created_at);
CREATE INDEX ix_approval_requests_entity ON approval_requests(workspace_id, entity_type, entity_id);

CREATE TABLE privacy_reviews (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  flags_json TEXT NOT NULL DEFAULT '{}',
  redacted_preview TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','redacted','kept','suppressed')),
  decided_by TEXT REFERENCES actors(id) ON DELETE SET NULL,
  decision_reason TEXT,
  created_at TEXT NOT NULL,
  decided_at TEXT
) STRICT;

CREATE INDEX ix_privacy_reviews_workspace ON privacy_reviews(workspace_id, status, created_at);
CREATE INDEX ix_privacy_reviews_entity ON privacy_reviews(workspace_id, entity_type, entity_id);

CREATE TABLE audit_log (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  actor_id TEXT,
  action TEXT NOT NULL,
  entity_type TEXT,
  entity_id TEXT,
  payload_json TEXT NOT NULL DEFAULT '{}',
  payload_hash TEXT NOT NULL,
  prev_hash TEXT NOT NULL,
  hash TEXT NOT NULL
) STRICT;

CREATE INDEX ix_audit_workspace_seq ON audit_log(workspace_id, seq);
`;
