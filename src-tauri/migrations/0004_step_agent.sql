ALTER TABLE tasks ADD COLUMN agent TEXT NOT NULL DEFAULT 'codex'
    CHECK (agent IN ('codex', 'claude', 'antigravity'));
