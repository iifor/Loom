ALTER TABLE tasks ADD COLUMN requires_approval INTEGER NOT NULL DEFAULT 0 CHECK(requires_approval IN (0,1));
ALTER TABLE tasks ADD COLUMN approved INTEGER NOT NULL DEFAULT 0 CHECK(approved IN (0,1));

CREATE VIEW dispatchable_tasks AS SELECT t.*,
    CASE WHEN t.state='ready' AND t.requires_approval AND NOT t.approved
        THEN 'awaiting_approval' ELSE t.state END AS dispatch_state
FROM task_states t;

CREATE TRIGGER enforce_step_approval BEFORE UPDATE OF status ON tasks
WHEN NEW.status='running' AND NEW.requires_approval AND NOT NEW.approved
BEGIN SELECT RAISE(ABORT, 'approval required'); END;
