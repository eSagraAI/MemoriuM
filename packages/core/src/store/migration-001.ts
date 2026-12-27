export const MIGRATION_001_SQL = `
CREATE TABLE workspaces (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('personal','team','org')),
  settings_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

CREATE TABLE actors (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('user','agent','service')),
  display_name TEXT NOT NULL,
  actor_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (workspace_id, actor_key)
) STRICT;

CREATE TABLE projects (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  canonical_name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  archived_at TEXT,
  UNIQUE (workspace_id, canonical_name)
) STRICT;

CREATE TABLE project_aliases (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('key','cwd','git_remote')),
  alias TEXT NOT NULL,
  alias_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (project_id, kind, alias_hash),
  UNIQUE (workspace_id, kind, alias_hash)
) STRICT;

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  host TEXT,
  agent TEXT,
  directory TEXT,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  summary_observation_id TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','ended')),
  runtime_lease_expires_at TEXT
) STRICT;

CREATE TABLE observations (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
  type TEXT NOT NULL CHECK (type IN ('decision','architecture','bugfix','discovery','pattern','config','preference','learning','policy','session_summary','handoff')),
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  norm_hash TEXT NOT NULL,
  topic_key TEXT,
  scope TEXT NOT NULL CHECK (scope IN ('private','project','team','global')),
  status TEXT NOT NULL CHECK (status IN ('draft','approved','archived')),
  author_id TEXT NOT NULL REFERENCES actors(id),
  origin TEXT NOT NULL CHECK (origin IN ('user','agent','tool','web','import')),
  language TEXT,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  revision_count INTEGER NOT NULL DEFAULT 1 CHECK (revision_count >= 1),
  duplicate_count INTEGER NOT NULL DEFAULT 0 CHECK (duplicate_count >= 0),
  last_seen_at TEXT NOT NULL,
  pinned_local INTEGER NOT NULL DEFAULT 0 CHECK (pinned_local IN (0,1)),
  review_after TEXT,
  last_confirmed_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  tags TEXT NOT NULL DEFAULT '',
  truncation_json TEXT NOT NULL DEFAULT '{}'
) STRICT;

CREATE TABLE observation_versions (
  observation_id TEXT NOT NULL REFERENCES observations(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  changed_by TEXT,
  change_reason TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (observation_id, revision)
) STRICT;

CREATE TABLE tags (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, name)
) STRICT;

CREATE TABLE observation_tags (
  observation_id TEXT NOT NULL REFERENCES observations(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  tag TEXT NOT NULL,
  PRIMARY KEY (observation_id, tag),
  FOREIGN KEY (workspace_id, tag) REFERENCES tags(workspace_id, name) ON DELETE CASCADE
) STRICT;

CREATE TABLE relations (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  source_observation_id TEXT NOT NULL REFERENCES observations(id) ON DELETE CASCADE,
  target_observation_id TEXT NOT NULL REFERENCES observations(id) ON DELETE CASCADE,
  relation TEXT NOT NULL CHECK (relation IN ('related','compatible','scoped','conflicts_with','supersedes','not_conflict')),
  status TEXT NOT NULL CHECK (status IN ('pending','judged')),
  confidence REAL,
  reason TEXT,
  evidence TEXT,
  marked_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

CREATE TABLE prompts (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
  content TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  inbox_key TEXT,
  created_at TEXT NOT NULL,
  deleted_at TEXT
) STRICT;

CREATE TABLE ledger_events (
  id TEXT PRIMARY KEY,
  ts TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  project_id TEXT,
  session_id TEXT,
  actor_id TEXT,
  host TEXT,
  event_type TEXT NOT NULL,
  entity_type TEXT,
  entity_id TEXT,
  query_hash TEXT,
  trigger TEXT,
  latency_ms INTEGER,
  tokens_estimate INTEGER,
  metadata_json TEXT NOT NULL DEFAULT '{}'
) STRICT;

CREATE INDEX ix_observations_workspace_project ON observations(workspace_id, project_id, deleted_at, status);
CREATE INDEX ix_observations_workspace_updated ON observations(workspace_id, updated_at);
CREATE INDEX ix_observations_workspace_scope ON observations(workspace_id, scope, status);
CREATE INDEX ix_observations_norm_hash ON observations(workspace_id, project_id, scope, type, title, norm_hash, last_seen_at);
CREATE INDEX ix_observations_review ON observations(workspace_id, review_after);
CREATE UNIQUE INDEX ux_observations_topic_key ON observations(workspace_id, project_id, scope, topic_key)
  WHERE topic_key IS NOT NULL AND deleted_at IS NULL;

CREATE INDEX ix_versions_observation ON observation_versions(observation_id, revision DESC);
CREATE INDEX ix_observation_tags_workspace ON observation_tags(workspace_id, observation_id);
CREATE INDEX ix_projects_workspace ON projects(workspace_id, canonical_name);
CREATE INDEX ix_sessions_workspace ON sessions(workspace_id, started_at);
CREATE INDEX ix_relations_source ON relations(workspace_id, source_observation_id);
CREATE INDEX ix_relations_target ON relations(workspace_id, target_observation_id);
CREATE INDEX ix_prompts_workspace ON prompts(workspace_id, created_at);
CREATE UNIQUE INDEX ux_prompts_inbox ON prompts(workspace_id, inbox_key)
  WHERE inbox_key IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX ix_ledger_workspace_ts ON ledger_events(workspace_id, ts);
CREATE INDEX ix_ledger_event_type ON ledger_events(workspace_id, event_type, ts);

CREATE VIRTUAL TABLE observation_fts USING fts5(
  title,
  content,
  type,
  topic_key,
  tags,
  content='observations',
  content_rowid='rowid',
  tokenize='unicode61 remove_diacritics 2'
);

CREATE TRIGGER observations_ai AFTER INSERT ON observations BEGIN
  INSERT INTO observation_fts(rowid, title, content, type, topic_key, tags)
  VALUES (NEW.rowid, NEW.title, NEW.content, NEW.type, NEW.topic_key, NEW.tags);
END;

CREATE TRIGGER observations_ad AFTER DELETE ON observations BEGIN
  INSERT INTO observation_fts(observation_fts, rowid, title, content, type, topic_key, tags)
  VALUES ('delete', OLD.rowid, OLD.title, OLD.content, OLD.type, OLD.topic_key, OLD.tags);
END;

CREATE TRIGGER observations_au AFTER UPDATE OF title, content, type, topic_key, tags ON observations BEGIN
  INSERT INTO observation_fts(observation_fts, rowid, title, content, type, topic_key, tags)
  VALUES ('delete', OLD.rowid, OLD.title, OLD.content, OLD.type, OLD.topic_key, OLD.tags);
  INSERT INTO observation_fts(rowid, title, content, type, topic_key, tags)
  VALUES (NEW.rowid, NEW.title, NEW.content, NEW.type, NEW.topic_key, NEW.tags);
END;
`;
