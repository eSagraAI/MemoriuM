export const MIGRATION_008_SQL = `
ALTER TABLE observations ADD COLUMN pinned_at TEXT;
ALTER TABLE observations ADD COLUMN pinned_by TEXT;

CREATE TABLE sync_tombstones_v8 (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  entity TEXT NOT NULL CHECK (entity IN ('observation','skill','project_context','decision_rule','relation','prompt','project')),
  entity_id TEXT NOT NULL,
  origin_node TEXT NOT NULL,
  deleted_at TEXT NOT NULL,
  hard_delete INTEGER NOT NULL DEFAULT 0 CHECK (hard_delete IN (0,1)),
  revision INTEGER,
  server_seq INTEGER NOT NULL DEFAULT 0,
  mutation_id TEXT,
  payload_json TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, entity, entity_id)
) STRICT;

INSERT INTO sync_tombstones_v8 (
  workspace_id, entity, entity_id, origin_node, deleted_at, hard_delete,
  revision, server_seq, mutation_id, payload_json, updated_at
)
SELECT
  workspace_id, entity, entity_id, origin_node, deleted_at, hard_delete,
  revision, server_seq, mutation_id, payload_json, updated_at
FROM sync_tombstones;

DROP TABLE sync_tombstones;
ALTER TABLE sync_tombstones_v8 RENAME TO sync_tombstones;

CREATE INDEX ix_sync_tombstones_ws ON sync_tombstones(workspace_id, entity, deleted_at);

CREATE TRIGGER projects_ad_requires_empty BEFORE DELETE ON projects
WHEN EXISTS (SELECT 1 FROM observations WHERE project_id = OLD.id)
  OR EXISTS (SELECT 1 FROM skills WHERE project_id = OLD.id)
  OR EXISTS (SELECT 1 FROM project_contexts WHERE project_id = OLD.id)
  OR EXISTS (SELECT 1 FROM decision_rules WHERE project_id = OLD.id)
BEGIN
  SELECT RAISE(ABORT, 'project_not_empty');
END;
`;
