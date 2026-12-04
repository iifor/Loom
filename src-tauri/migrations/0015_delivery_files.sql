CREATE TABLE deliverables (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, filename TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '', revision INTEGER NOT NULL, archived INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX deliverables_active_name ON deliverables(name) WHERE archived=0;
CREATE UNIQUE INDEX deliverables_active_filename ON deliverables(filename COLLATE NOCASE) WHERE archived=0;
INSERT INTO deliverables(id,name,filename,revision) VALUES
    ('plan','方案','plan.md',1),('implement','开发','implementation.md',1),
    ('test','测试','tests.md',1),('review','验收','acceptance.md',1),
    ('checklist','验收清单','checklist.md',1);

CREATE TABLE step_delivery_files (
    run_id TEXT NOT NULL, step_key TEXT NOT NULL, position INTEGER NOT NULL, filename TEXT NOT NULL,
    PRIMARY KEY(run_id,step_key,position),
    FOREIGN KEY(run_id,step_key) REFERENCES subscription_steps(run_id,step_key)
);
CREATE TABLE process_delivery_files (
    name TEXT PRIMARY KEY REFERENCES processes(name) ON DELETE CASCADE,
    selections TEXT NOT NULL
);
