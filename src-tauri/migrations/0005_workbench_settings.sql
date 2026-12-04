CREATE TABLE workbench_settings (
    id INTEGER PRIMARY KEY CHECK(id=1),
    revision INTEGER NOT NULL DEFAULT 0,
    default_worker TEXT NOT NULL DEFAULT 'codex' CHECK(default_worker IN ('codex','claude','antigravity')),
    parallel_workers INTEGER NOT NULL DEFAULT 4 CHECK(parallel_workers BETWEEN 1 AND 8)
);
INSERT INTO workbench_settings(id) VALUES(1);
