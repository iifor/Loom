CREATE TABLE runs (
    id TEXT PRIMARY KEY NOT NULL,
    project TEXT NOT NULL,
    title TEXT NOT NULL,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX runs_by_project ON runs(project, created_at DESC);

CREATE TABLE tasks (
    run_id TEXT NOT NULL REFERENCES runs(id),
    step_key TEXT NOT NULL,
    prompt TEXT NOT NULL,
    ordinal INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','running','succeeded','failed','cancelled')),
    result TEXT,
    PRIMARY KEY(run_id, step_key),
    UNIQUE(run_id, ordinal)
);

CREATE TABLE task_dependencies (
    run_id TEXT NOT NULL,
    step_key TEXT NOT NULL,
    needs TEXT NOT NULL,
    PRIMARY KEY(run_id, step_key, needs),
    CHECK(step_key <> needs),
    FOREIGN KEY(run_id, step_key) REFERENCES tasks(run_id, step_key),
    FOREIGN KEY(run_id, needs) REFERENCES tasks(run_id, step_key)
);

CREATE VIEW task_states AS
SELECT t.*, CASE WHEN t.status <> 'pending' THEN t.status
    WHEN EXISTS (
        SELECT 1 FROM task_dependencies d
        JOIN tasks p ON p.run_id=d.run_id AND p.step_key=d.needs
        WHERE d.run_id=t.run_id AND d.step_key=t.step_key AND p.status <> 'succeeded'
    ) THEN 'waiting' ELSE 'ready' END AS state
FROM tasks t;

CREATE TRIGGER task_transition BEFORE UPDATE OF status ON tasks
WHEN NEW.status <> OLD.status AND NOT (
    (OLD.status = 'pending' AND NEW.status = 'running' AND EXISTS (
        SELECT 1 FROM task_states WHERE run_id=OLD.run_id AND step_key=OLD.step_key AND state='ready'
    )) OR
    (OLD.status = 'running' AND NEW.status IN ('succeeded','failed','cancelled')) OR
    (OLD.status = 'pending' AND NEW.status = 'cancelled')
)
BEGIN SELECT RAISE(ABORT, 'invalid task transition'); END;
