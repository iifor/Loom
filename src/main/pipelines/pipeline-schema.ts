// The pipelines file (pipelines.sqlite, next to bot-items.sqlite): forward-only migrations.
import type SyncDatabase from '../sqlite/sync-database'
import {
  migrateSqliteSchema,
  type SqliteMigration,
  type SqliteSchemaAccess
} from '../sqlite/sqlite-schema-write-floor'

const PIPELINE_MIGRATIONS: readonly SqliteMigration[] = [
  {
    raisesWriteFloor: true,
    sql: `
  CREATE TABLE pipelines (
    id TEXT PRIMARY KEY,
    config TEXT NOT NULL,
    paused INTEGER NOT NULL DEFAULT 0,
    -- Schedule times at or before this were handled; a restart never replays them.
    scheduled_through INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    deleted_at INTEGER
  );
  CREATE TABLE cycles (
    id TEXT PRIMARY KEY,
    pipeline_id TEXT NOT NULL,
    number INTEGER NOT NULL,
    -- The configuration as the round began: later edits only reach the next round.
    config TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('collecting','discussing','confirming','failed','done')),
    outcome TEXT,
    note TEXT,
    failure TEXT,
    waiting_count INTEGER NOT NULL DEFAULT 0,
    group_id TEXT,
    thread_id TEXT,
    request_message_id TEXT,
    repairs INTEGER NOT NULL DEFAULT 0,
    started_at INTEGER NOT NULL,
    ended_at INTEGER,
    UNIQUE(pipeline_id, number)
  );
  CREATE UNIQUE INDEX idx_cycles_one_open ON cycles(pipeline_id) WHERE status <> 'done';
  CREATE TABLE materials (
    pipeline_id TEXT NOT NULL,
    item_id TEXT NOT NULL,
    content TEXT NOT NULL,
    -- Null while it waits for a round; once discussed it is never discussed again.
    cycle_id TEXT,
    number INTEGER,
    collected_at INTEGER NOT NULL,
    PRIMARY KEY (pipeline_id, item_id)
  );
  CREATE UNIQUE INDEX idx_materials_cycle ON materials(cycle_id, number) WHERE cycle_id IS NOT NULL;
  CREATE TABLE briefs (
    uid TEXT PRIMARY KEY,
    pipeline_id TEXT NOT NULL,
    number INTEGER NOT NULL,
    version INTEGER NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('pending','candidate','confirmed','dropped')),
    cycle_id TEXT NOT NULL,
    position INTEGER NOT NULL,
    UNIQUE(pipeline_id, number)
  );
  CREATE INDEX idx_briefs_cycle ON briefs(cycle_id, position);
  CREATE TABLE brief_versions (
    uid TEXT NOT NULL,
    version INTEGER NOT NULL,
    cycle_id TEXT NOT NULL,
    content TEXT NOT NULL,
    evidence TEXT NOT NULL,
    depends_on TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (uid, version)
  );
  CREATE TABLE approvals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cycle_id TEXT NOT NULL,
    decision TEXT NOT NULL CHECK(decision IN ('confirm','send_back','skip','cancel')),
    briefs TEXT NOT NULL,
    comment TEXT,
    decided_by TEXT NOT NULL,
    decided_at INTEGER NOT NULL
  );
  CREATE TRIGGER approvals_no_update BEFORE UPDATE ON approvals
    BEGIN SELECT RAISE(ABORT, 'approvals are append-only'); END;
  CREATE TRIGGER approvals_no_delete BEFORE DELETE ON approvals
    BEGIN SELECT RAISE(ABORT, 'approvals are append-only'); END;
  CREATE TRIGGER brief_versions_no_update BEFORE UPDATE ON brief_versions
    BEGIN SELECT RAISE(ABORT, 'brief versions never change'); END;
  CREATE TABLE capability_trust (
    capability_id TEXT NOT NULL,
    hash TEXT NOT NULL,
    trusted_at INTEGER NOT NULL,
    PRIMARY KEY (capability_id, hash)
  );`
  },
  {
    raisesWriteFloor: true,
    sql: `
  -- Why work on a confirmed brief stopped; \`returned\` asks for a round of its own.
  ALTER TABLE briefs ADD COLUMN return_note TEXT;
  ALTER TABLE briefs ADD COLUMN returned INTEGER NOT NULL DEFAULT 0;
  CREATE TABLE deliveries (
    id TEXT PRIMARY KEY,
    pipeline_id TEXT NOT NULL,
    brief_uid TEXT NOT NULL,
    brief_version INTEGER NOT NULL,
    status TEXT NOT NULL CHECK(status IN
      ('queued','working','confirming','failed','accepted','returned','dropped')),
    attempt INTEGER NOT NULL DEFAULT 0,
    -- What the next attempt is told, from whoever put it back in the queue.
    next_comment TEXT,
    -- The settings of the latest attempt.
    config TEXT,
    workspace TEXT,
    folder TEXT,
    session_id TEXT,
    request_id TEXT,
    request_text TEXT,
    requested_at INTEGER,
    nudges INTEGER NOT NULL DEFAULT 0,
    repairs INTEGER NOT NULL DEFAULT 0,
    deadline_at INTEGER,
    -- The last look at running work; time Loom was away does not count against the deadline.
    seen_at INTEGER,
    created_at INTEGER NOT NULL,
    ended_at INTEGER,
    UNIQUE(brief_uid, brief_version)
  );
  CREATE UNIQUE INDEX idx_deliveries_one_working ON deliveries(pipeline_id) WHERE status = 'working';
  CREATE TABLE delivery_attempts (
    delivery_id TEXT NOT NULL,
    number INTEGER NOT NULL,
    comment TEXT,
    started_at INTEGER NOT NULL,
    ended_at INTEGER,
    result TEXT,
    failure TEXT,
    PRIMARY KEY (delivery_id, number)
  );
  CREATE TABLE delivery_decisions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    delivery_id TEXT NOT NULL,
    attempt INTEGER NOT NULL,
    decision TEXT NOT NULL CHECK(decision IN ('accept','send_back','discuss','drop','retry')),
    digest TEXT,
    comment TEXT,
    decided_by TEXT NOT NULL,
    decided_at INTEGER NOT NULL
  );
  CREATE TRIGGER delivery_decisions_no_update BEFORE UPDATE ON delivery_decisions
    BEGIN SELECT RAISE(ABORT, 'delivery decisions are append-only'); END;
  CREATE TRIGGER delivery_decisions_no_delete BEFORE DELETE ON delivery_decisions
    BEGIN SELECT RAISE(ABORT, 'delivery decisions are append-only'); END;`
  },
  {
    raisesWriteFloor: true,
    sql: `
  CREATE TABLE releases (
    id TEXT PRIMARY KEY,
    pipeline_id TEXT NOT NULL,
    delivery_id TEXT NOT NULL,
    attempt INTEGER NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('checking','ready','blocked','releasing','verifying',
      'released','rolling_back','rolled_back','failed','stuck','canceled')),
    -- The settings the checks ran with; a release uses these and no later ones.
    config TEXT NOT NULL,
    -- Whose live version this becomes, and the commit it puts there; null outside Git.
    project_id TEXT,
    commit_id TEXT,
    deploy_hash TEXT,
    check_summary TEXT,
    risks TEXT NOT NULL DEFAULT '[]',
    digest TEXT,
    -- What the deploy script reported, with what its rollback needs.
    deployed TEXT,
    verdict TEXT,
    failure TEXT,
    session_id TEXT,
    request_id TEXT,
    request_text TEXT,
    requested_at INTEGER,
    nudges INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    released_at INTEGER,
    ended_at INTEGER
  );
  CREATE INDEX idx_releases_delivery ON releases(delivery_id);
  CREATE UNIQUE INDEX idx_releases_one_live ON releases(pipeline_id)
    WHERE status IN ('releasing','verifying','rolling_back');
  CREATE TABLE release_decisions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    release_id TEXT NOT NULL,
    decision TEXT NOT NULL CHECK(decision IN ('release','rollback','keep','again')),
    digest TEXT,
    -- The risks the owner was shown and allowed.
    risks TEXT,
    decided_by TEXT NOT NULL,
    decided_at INTEGER NOT NULL
  );
  CREATE TRIGGER release_decisions_no_update BEFORE UPDATE ON release_decisions
    BEGIN SELECT RAISE(ABORT, 'release decisions are append-only'); END;
  CREATE TRIGGER release_decisions_no_delete BEFORE DELETE ON release_decisions
    BEGIN SELECT RAISE(ABORT, 'release decisions are append-only'); END;`
  },
  {
    raisesWriteFloor: true,
    sql: `
  -- What the deploy script said was live when this was checked.
  ALTER TABLE releases ADD COLUMN live TEXT;
  -- What it made ready; \`preview_open\` until whatever that left running is cleared away.
  ALTER TABLE releases ADD COLUMN prepared TEXT;
  ALTER TABLE releases ADD COLUMN preview_open INTEGER NOT NULL DEFAULT 0;
  -- The preview compared with what was live.
  ALTER TABLE releases ADD COLUMN before TEXT;
  -- When the current look began, and what the first look after release found, while it is repeated.
  ALTER TABLE releases ADD COLUMN look_since INTEGER;
  ALTER TABLE releases ADD COLUMN first_look TEXT;`
  }
]

export function migratePipelines(db: SyncDatabase): SqliteSchemaAccess {
  return migrateSqliteSchema(db, PIPELINE_MIGRATIONS)
}
