-- Additive columns for v2 dynamic orchestration (step kinds, routing, structured outputs, subflow lineage, and rework code base tracking).
ALTER TABLE tasks ADD COLUMN step_kind TEXT NOT NULL DEFAULT 'agent'
    CHECK (step_kind IN ('agent', 'command', 'human', 'expand'));
ALTER TABLE tasks ADD COLUMN executor_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE tasks ADD COLUMN routes_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE tasks ADD COLUMN output_json TEXT;
ALTER TABLE tasks ADD COLUMN parent_key TEXT;
ALTER TABLE tasks ADD COLUMN code_base_ref TEXT;

CREATE INDEX tasks_by_parent ON tasks(run_id, parent_key) WHERE parent_key IS NOT NULL;
