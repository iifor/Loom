CREATE TABLE worker_dispatches (
    run_id TEXT NOT NULL,
    step_key TEXT NOT NULL,
    workspace_id TEXT NOT NULL UNIQUE,
    PRIMARY KEY (run_id,step_key),
    FOREIGN KEY (run_id,step_key) REFERENCES tasks(run_id,step_key)
);
