export const MIGRATION_003_SQL = `
CREATE TABLE skills (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  scope TEXT NOT NULL CHECK (scope IN ('private','project','team','global')),
  status TEXT NOT NULL CHECK (status IN ('draft','approved','deprecated','archived')),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  trigger_text TEXT NOT NULL,
  steps_json TEXT NOT NULL,
  checks_json TEXT NOT NULL,
  why_text TEXT NOT NULL,
  anti_patterns_json TEXT NOT NULL DEFAULT '[]',
  references_json TEXT NOT NULL DEFAULT '[]',
  tags_json TEXT NOT NULL DEFAULT '[]',
  language TEXT,
  author_id TEXT NOT NULL REFERENCES actors(id),
  approved_by TEXT REFERENCES actors(id),
  approved_at TEXT,
  promotion_state TEXT NOT NULL DEFAULT 'pending_approval',
  freshness_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
) STRICT;

CREATE UNIQUE INDEX ux_skills_slug ON skills(workspace_id, COALESCE(project_id, ''), slug)
  WHERE deleted_at IS NULL;
CREATE INDEX ix_skills_workspace_status ON skills(workspace_id, status, scope, project_id);
CREATE INDEX ix_skills_project ON skills(workspace_id, project_id, updated_at);
CREATE INDEX ix_skills_author ON skills(workspace_id, author_id, status);

CREATE TABLE skill_versions (
  skill_id TEXT NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
  version INTEGER NOT NULL CHECK (version >= 1),
  snapshot_json TEXT NOT NULL,
  changed_by TEXT,
  reason TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (skill_id, version)
) STRICT;

CREATE TABLE skill_outcomes (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  skill_id TEXT NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
  skill_version INTEGER NOT NULL CHECK (skill_version >= 1),
  session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
  actor_id TEXT NOT NULL REFERENCES actors(id),
  host TEXT,
  outcome TEXT NOT NULL CHECK (outcome IN ('helped','not_helped','stale','passed','failed')),
  source TEXT NOT NULL CHECK (source IN ('user_confirmed','agent_reported','inferred','ci')),
  evidence TEXT,
  weight REAL NOT NULL,
  created_at TEXT NOT NULL
) STRICT;

CREATE INDEX ix_skill_outcomes_skill ON skill_outcomes(workspace_id, skill_id, created_at);
CREATE INDEX ix_skill_outcomes_actor ON skill_outcomes(workspace_id, skill_id, actor_id, created_at);

CREATE TABLE skill_candidates (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  dedupe_key TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('offered','drafted','dismissed')),
  evidence_json TEXT NOT NULL DEFAULT '{}',
  offered_at TEXT NOT NULL,
  decided_at TEXT,
  UNIQUE (workspace_id, dedupe_key)
) STRICT;

CREATE INDEX ix_skill_candidates_status ON skill_candidates(workspace_id, status, offered_at);

CREATE VIRTUAL TABLE skills_fts USING fts5(
  name,
  summary,
  trigger_text,
  steps_json,
  checks_json,
  why_text,
  anti_patterns_json,
  references_json,
  tags_json,
  content='skills',
  content_rowid='rowid',
  tokenize='unicode61 remove_diacritics 2'
);

CREATE TRIGGER skills_ai AFTER INSERT ON skills BEGIN
  INSERT INTO skills_fts(rowid, name, summary, trigger_text, steps_json, checks_json, why_text, anti_patterns_json, references_json, tags_json)
  VALUES (NEW.rowid, NEW.name, NEW.summary, NEW.trigger_text, NEW.steps_json, NEW.checks_json, NEW.why_text, NEW.anti_patterns_json, NEW.references_json, NEW.tags_json);
END;

CREATE TRIGGER skills_ad AFTER DELETE ON skills BEGIN
  INSERT INTO skills_fts(skills_fts, rowid, name, summary, trigger_text, steps_json, checks_json, why_text, anti_patterns_json, references_json, tags_json)
  VALUES ('delete', OLD.rowid, OLD.name, OLD.summary, OLD.trigger_text, OLD.steps_json, OLD.checks_json, OLD.why_text, OLD.anti_patterns_json, OLD.references_json, OLD.tags_json);
END;

CREATE TRIGGER skills_au AFTER UPDATE OF name, summary, trigger_text, steps_json, checks_json, why_text, anti_patterns_json, references_json, tags_json ON skills BEGIN
  INSERT INTO skills_fts(skills_fts, rowid, name, summary, trigger_text, steps_json, checks_json, why_text, anti_patterns_json, references_json, tags_json)
  VALUES ('delete', OLD.rowid, OLD.name, OLD.summary, OLD.trigger_text, OLD.steps_json, OLD.checks_json, OLD.why_text, OLD.anti_patterns_json, OLD.references_json, OLD.tags_json);
  INSERT INTO skills_fts(rowid, name, summary, trigger_text, steps_json, checks_json, why_text, anti_patterns_json, references_json, tags_json)
  VALUES (NEW.rowid, NEW.name, NEW.summary, NEW.trigger_text, NEW.steps_json, NEW.checks_json, NEW.why_text, NEW.anti_patterns_json, NEW.references_json, NEW.tags_json);
END;
`;
