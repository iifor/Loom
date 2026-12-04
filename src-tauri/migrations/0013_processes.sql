CREATE TABLE processes (
    name TEXT PRIMARY KEY,
    prompt TEXT NOT NULL,
    artifact TEXT NOT NULL,
    topic TEXT NOT NULL,
    verdict TEXT NOT NULL,
    failure TEXT,
    read_only INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);
