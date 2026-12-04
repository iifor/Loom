ALTER TABLE workbench_settings ADD COLUMN step_timeout_minutes INTEGER NOT NULL DEFAULT 10 CHECK(step_timeout_minutes BETWEEN 1 AND 240);
