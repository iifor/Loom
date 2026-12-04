CREATE TABLE flow_changes (
    id TEXT PRIMARY KEY NOT NULL,
    run_id TEXT NOT NULL REFERENCES runs(id),
    request TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('preparing','pending','accepted','rejected','failed','unchanged')),
    reason TEXT NOT NULL DEFAULT '',
    steps_json TEXT NOT NULL DEFAULT '[]'
);
CREATE UNIQUE INDEX one_open_flow_change ON flow_changes(run_id) WHERE status IN ('preparing','pending');
CREATE INDEX flow_changes_by_run ON flow_changes(run_id);
