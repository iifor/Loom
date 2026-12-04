CREATE TABLE subscription_events (
    run_id TEXT NOT NULL REFERENCES runs(id),
    topic TEXT NOT NULL,
    target_step TEXT,
    artifact TEXT,
    PRIMARY KEY (run_id, topic),
    UNIQUE (run_id, target_step),
    FOREIGN KEY (run_id, target_step) REFERENCES tasks(run_id, step_key)
);
