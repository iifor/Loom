-- One row per model call or scheduling decision of a run, in the order they happened.
CREATE TABLE trace_spans (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id TEXT NOT NULL REFERENCES runs(id),
    step_key TEXT,
    kind TEXT NOT NULL CHECK(kind IN ('model','schedule')),
    name TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('ok','error')),
    started_at INTEGER NOT NULL,
    elapsed_ms INTEGER,
    agent TEXT,
    model TEXT,
    effort TEXT,
    input TEXT,
    output TEXT,
    input_tokens INTEGER,
    output_tokens INTEGER,
    log TEXT
);
CREATE INDEX trace_spans_run ON trace_spans(run_id, id);
