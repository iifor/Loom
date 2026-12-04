CREATE TABLE subscription_steps (
    run_id TEXT NOT NULL,
    step_key TEXT NOT NULL,
    artifact TEXT NOT NULL COLLATE NOCASE,
    topic TEXT NOT NULL,
    verdict TEXT NOT NULL,
    claude_read_only INTEGER NOT NULL,
    PRIMARY KEY (run_id, step_key),
    UNIQUE (run_id, artifact),
    UNIQUE (run_id, topic),
    FOREIGN KEY (run_id, step_key) REFERENCES tasks(run_id, step_key)
);

-- Version 7 stored these four delivery contracts in the executable.
WITH old_steps(step_key,artifact,topic,verdict,ro) AS (VALUES
    ('方案','plan.md','plan.ready','PLAN_READY',1),
    ('开发','implementation.md','code.ready','IMPLEMENTED',0),
    ('测试','tests.md','tests.passed','TESTS_PASSED',0),
    ('验收','acceptance.md','review.accepted','ACCEPTED',1)
)
INSERT INTO subscription_steps
SELECT t.run_id,t.step_key,o.artifact,o.topic,o.verdict,o.ro
FROM tasks t JOIN old_steps o USING(step_key)
JOIN subscription_events e ON e.run_id=t.run_id AND e.topic='flow.requested';

CREATE VIEW subscription_inbox AS
SELECT s.run_id,s.step_key FROM subscription_steps s
JOIN subscription_events start ON start.run_id=s.run_id AND start.topic='flow.requested'
WHERE NOT EXISTS (
    SELECT 1 FROM task_dependencies d
    JOIN subscription_steps parent ON parent.run_id=d.run_id AND parent.step_key=d.needs
    LEFT JOIN subscription_events receipt ON receipt.run_id=parent.run_id AND receipt.topic=parent.topic
    WHERE d.run_id=s.run_id AND d.step_key=s.step_key AND receipt.run_id IS NULL
);
