export const MIGRATION_005_SQL = `
ALTER TABLE relations ADD COLUMN judgment_id TEXT;
ALTER TABLE relations ADD COLUMN detection_source TEXT;
ALTER TABLE relations ADD COLUMN score REAL;

CREATE INDEX ix_relations_judgment ON relations(workspace_id, judgment_id);

CREATE TABLE approval_requests_v5 (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('observation','skill','project_context','decision_rule')),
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

INSERT INTO approval_requests_v5
  (id, workspace_id, entity_type, entity_id, requested_by, action, payload_json, status, decided_by, decided_at, reason, created_at, updated_at)
SELECT id, workspace_id, entity_type, entity_id, requested_by, action, payload_json, status, decided_by, decided_at, reason, created_at, updated_at
FROM approval_requests;

DROP TABLE approval_requests;
ALTER TABLE approval_requests_v5 RENAME TO approval_requests;

CREATE INDEX ix_approval_requests_workspace ON approval_requests(workspace_id, status, created_at);
CREATE INDEX ix_approval_requests_entity ON approval_requests(workspace_id, entity_type, entity_id);

CREATE TABLE project_contexts (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  goals_json TEXT NOT NULL DEFAULT '[]',
  conventions_json TEXT NOT NULL DEFAULT '[]',
  constraints_json TEXT NOT NULL DEFAULT '[]',
  references_json TEXT NOT NULL DEFAULT '[]',
  scope TEXT NOT NULL DEFAULT 'project' CHECK (scope IN ('private','project','team','global')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','archived')),
  author_id TEXT NOT NULL REFERENCES actors(id),
  approved_by TEXT REFERENCES actors(id),
  approved_at TEXT,
  updated_by TEXT REFERENCES actors(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
) STRICT;

CREATE UNIQUE INDEX ux_project_contexts_live
  ON project_contexts(workspace_id, COALESCE(project_id, ''), scope)
  WHERE deleted_at IS NULL;
CREATE INDEX ix_project_contexts_project ON project_contexts(workspace_id, project_id, status);

CREATE TABLE project_context_versions (
  context_id TEXT NOT NULL REFERENCES project_contexts(id) ON DELETE CASCADE,
  version INTEGER NOT NULL CHECK (version >= 1),
  snapshot_json TEXT NOT NULL,
  changed_by TEXT REFERENCES actors(id) ON DELETE SET NULL,
  reason TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (context_id, version)
) STRICT;

CREATE TABLE decision_rules (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  if_text TEXT NOT NULL,
  if_tags_json TEXT NOT NULL DEFAULT '[]',
  then_text TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('apply','ask','refresh')),
  priority INTEGER NOT NULL DEFAULT 0,
  skill_id TEXT REFERENCES skills(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','deprecated')),
  author_id TEXT NOT NULL REFERENCES actors(id),
  approved_by TEXT REFERENCES actors(id),
  approved_at TEXT,
  reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
) STRICT;

CREATE INDEX ix_decision_rules_lookup ON decision_rules(workspace_id, project_id, status, priority);
CREATE INDEX ix_decision_rules_skill ON decision_rules(workspace_id, skill_id);

CREATE TABLE decision_journal (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  rule_id TEXT REFERENCES decision_rules(id) ON DELETE SET NULL,
  situation_hash TEXT NOT NULL,
  branch TEXT NOT NULL,
  outcome TEXT NOT NULL,
  session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
  actor_id TEXT NOT NULL REFERENCES actors(id),
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
) STRICT;

CREATE INDEX ix_decision_journal_ws ON decision_journal(workspace_id, created_at);
CREATE INDEX ix_decision_journal_rule ON decision_journal(workspace_id, rule_id, created_at);

CREATE TABLE observation_embeddings (
  observation_id TEXT NOT NULL REFERENCES observations(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  model TEXT NOT NULL,
  dimensions INTEGER NOT NULL CHECK (dimensions >= 1),
  vector BLOB NOT NULL,
  content_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (observation_id, model)
) STRICT;

CREATE INDEX ix_observation_embeddings_ws_model ON observation_embeddings(workspace_id, model);

CREATE TABLE memory_consolidations (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  source_observation_id TEXT NOT NULL,
  target_observation_id TEXT NOT NULL,
  plan_json TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('planned','completed','failed_uncertain','cancelled')),
  owner_source TEXT NOT NULL,
  owner_target TEXT NOT NULL,
  source_revision INTEGER NOT NULL,
  target_revision INTEGER NOT NULL,
  actor_id TEXT NOT NULL REFERENCES actors(id),
  created_at TEXT NOT NULL,
  confirmed_at TEXT,
  completed_at TEXT
) STRICT;

CREATE INDEX ix_memory_consolidations_ws ON memory_consolidations(workspace_id, created_at);
CREATE INDEX ix_memory_consolidations_fingerprint ON memory_consolidations(workspace_id, fingerprint);

CREATE TABLE vault_index_entries (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  mtime_ms INTEGER NOT NULL,
  size_bytes INTEGER NOT NULL,
  frontmatter_json TEXT NOT NULL DEFAULT '{}',
  headings_json TEXT NOT NULL DEFAULT '[]',
  wikilinks_json TEXT NOT NULL DEFAULT '[]',
  content_text TEXT NOT NULL DEFAULT '',
  indexed_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, path)
) STRICT;

CREATE INDEX ix_vault_index_entries_hash ON vault_index_entries(workspace_id, content_hash);

CREATE TABLE vault_index_state (
  workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  root_hash TEXT NOT NULL,
  last_scan_at TEXT NOT NULL,
  entry_count INTEGER NOT NULL DEFAULT 0,
  excluded_count INTEGER NOT NULL DEFAULT 0,
  skipped_count INTEGER NOT NULL DEFAULT 0
) STRICT;

CREATE TABLE vault_writebacks (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  note_path TEXT NOT NULL,
  observation_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending_review','unchanged','applied')),
  payload_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  processed_at TEXT
) STRICT;

CREATE INDEX ix_vault_writebacks_ws ON vault_writebacks(workspace_id, status, created_at);
`;
