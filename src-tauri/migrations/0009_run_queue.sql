CREATE TABLE run_queue (
    sequence INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id TEXT NOT NULL UNIQUE REFERENCES runs(id),
    phase TEXT NOT NULL DEFAULT 'queued' CHECK(phase IN ('queued','planning','question','running','cancelling','cancelled','succeeded','failed')),
    paused INTEGER NOT NULL DEFAULT 0 CHECK(paused IN (0,1)),
    paused_workers TEXT NOT NULL DEFAULT '[]',
    request TEXT NOT NULL,
    worker TEXT NOT NULL,
    template TEXT,
    guidance TEXT NOT NULL DEFAULT '',
    revision INTEGER NOT NULL DEFAULT 0,
    detail TEXT NOT NULL DEFAULT ''
);
CREATE INDEX run_queue_active ON run_queue(sequence)
    WHERE phase NOT IN ('succeeded','failed','cancelled');
