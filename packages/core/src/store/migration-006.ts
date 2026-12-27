export const MIGRATION_006_SQL = `
CREATE TABLE node_identity (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  node_id TEXT NOT NULL,
  created_at TEXT NOT NULL
) STRICT;

CREATE TABLE sync_mutations (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  server_seq INTEGER NOT NULL,
  mutation_id TEXT NOT NULL,
  origin_node TEXT NOT NULL,
  entity TEXT NOT NULL CHECK (entity IN ('observation','skill','project_context','decision_rule','relation','prompt')),
  entity_id TEXT NOT NULL,
  op TEXT NOT NULL CHECK (op IN ('upsert','delete','hard_delete','restore')),
  payload_json TEXT NOT NULL DEFAULT '{}',
  base_revision INTEGER,
  result_revision INTEGER,
  client_ts TEXT NOT NULL,
  accepted_at TEXT NOT NULL,
  actor_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('applied','duplicate','conflict','rejected')),
  conflict_id TEXT,
  UNIQUE (workspace_id, mutation_id)
) STRICT;

CREATE UNIQUE INDEX ux_sync_mutations_ws_server_seq ON sync_mutations(workspace_id, server_seq);
CREATE INDEX ix_sync_mutations_entity ON sync_mutations(workspace_id, entity, entity_id, server_seq);
CREATE INDEX ix_sync_mutations_status ON sync_mutations(workspace_id, status, server_seq);

CREATE TABLE sync_tombstones (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  entity TEXT NOT NULL CHECK (entity IN ('observation','skill','project_context','decision_rule','relation','prompt')),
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

CREATE INDEX ix_sync_tombstones_ws ON sync_tombstones(workspace_id, entity, deleted_at);

CREATE TABLE sync_conflicts (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  entity TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  mutation_id TEXT,
  op TEXT NOT NULL DEFAULT 'upsert',
  kind TEXT NOT NULL CHECK (kind IN ('base_revision_stale','content_collision','identity_collision','delete_update_conflict','hard_delete_terminal','skill_approved_conflict','privacy_blocked','invalid_payload')),
  local_revision INTEGER,
  incoming_revision INTEGER,
  local_payload_json TEXT NOT NULL DEFAULT '{}',
  incoming_payload_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved_keep_local','resolved_take_remote','resolved_merged','dismissed')),
  resolution_json TEXT NOT NULL DEFAULT '{}',
  resolved_by TEXT,
  resolved_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

CREATE INDEX ix_sync_conflicts_ws_status ON sync_conflicts(workspace_id, status, created_at);
CREATE INDEX ix_sync_conflicts_entity ON sync_conflicts(workspace_id, entity, entity_id);

CREATE TABLE sync_targets (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  target_key TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('git','server')),
  location TEXT NOT NULL DEFAULT '',
  cursor_seq INTEGER NOT NULL DEFAULT 0,
  last_pull_at TEXT,
  last_push_at TEXT,
  status_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, target_key)
) STRICT;

CREATE TABLE sync_chunks (
  chunk_id TEXT PRIMARY KEY,
  schema_version INTEGER NOT NULL,
  origin_node TEXT NOT NULL,
  seq INTEGER NOT NULL,
  content_hash TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  manifest_entry_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
) STRICT;

CREATE TABLE sync_chunk_targets (
  target_key TEXT NOT NULL,
  chunk_id TEXT NOT NULL REFERENCES sync_chunks(chunk_id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('applied','duplicate','conflict','rejected')),
  applied_at TEXT NOT NULL,
  result_json TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY (target_key, chunk_id)
) STRICT;

CREATE INDEX ix_sync_chunk_targets_ws ON sync_chunk_targets(workspace_id, seq, status);

CREATE TABLE sync_offline_queue (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  target_key TEXT NOT NULL,
  entity TEXT NOT NULL CHECK (entity IN ('observation','skill','project_context','decision_rule','relation','prompt')),
  entity_id TEXT NOT NULL,
  op TEXT NOT NULL CHECK (op IN ('upsert','delete','hard_delete','restore')),
  payload_json TEXT NOT NULL DEFAULT '{}',
  base_revision INTEGER,
  client_ts TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','retry','synced','conflict','failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_retry_at TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

CREATE INDEX ix_sync_offline_queue_pending ON sync_offline_queue(workspace_id, target_key, status, entity, seq);

CREATE TABLE import_batches (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('memorium_export','memorium_export_v1','sync_chunk','engram')),
  legacy_source TEXT,
  source_version TEXT,
  checksum TEXT,
  shadow INTEGER NOT NULL DEFAULT 0 CHECK (shadow IN (0,1)),
  status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('pending','completed','failed','rolled_back')),
  counts_json TEXT NOT NULL DEFAULT '{}',
  report_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  completed_at TEXT,
  rolled_back_at TEXT
) STRICT;

CREATE INDEX ix_import_batches_ws ON import_batches(workspace_id, created_at);

CREATE TABLE import_batch_items (
  batch_id TEXT NOT NULL REFERENCES import_batches(id) ON DELETE CASCADE,
  entity TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('inserted','updated')),
  previous_json TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (batch_id, entity, entity_id)
) STRICT;
`;
