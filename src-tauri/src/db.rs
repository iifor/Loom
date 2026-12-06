use rusqlite::{Connection, OpenFlags, TransactionBehavior};
use std::{
    path::{Path, PathBuf},
    time::Duration,
};

#[cfg(test)]
pub(crate) const SCHEMA: &[&str] = &[
    include_str!("../migrations/0001_orchestration_tasks.sql"),
    include_str!("../migrations/0002_worker_dispatches.sql"),
    include_str!("../migrations/0003_flow_changes.sql"),
    include_str!("../migrations/0004_step_agent.sql"),
    include_str!("../migrations/0005_workbench_settings.sql"),
    include_str!("../migrations/0006_step_approvals.sql"),
    include_str!("../migrations/0007_subscription_events.sql"),
    include_str!("../migrations/0008_subscription_steps.sql"),
    include_str!("../migrations/0009_run_queue.sql"),
    include_str!("../migrations/0010_step_timeout.sql"),
    include_str!("../migrations/0011_run_deleted_at.sql"),
    include_str!("../migrations/0012_step_tuning.sql"),
    include_str!("../migrations/0013_processes.sql"),
    include_str!("../migrations/0014_trace_spans.sql"),
    include_str!("../migrations/0015_delivery_files.sql"),
    include_str!("../migrations/0016_dynamic_orchestration.sql"),
];
#[cfg(not(test))]
const SCHEMA: &[&str] = &[
    include_str!("../migrations/0001_orchestration_tasks.sql"),
    include_str!("../migrations/0002_worker_dispatches.sql"),
    include_str!("../migrations/0003_flow_changes.sql"),
    include_str!("../migrations/0004_step_agent.sql"),
    include_str!("../migrations/0005_workbench_settings.sql"),
    include_str!("../migrations/0006_step_approvals.sql"),
    include_str!("../migrations/0007_subscription_events.sql"),
    include_str!("../migrations/0008_subscription_steps.sql"),
    include_str!("../migrations/0009_run_queue.sql"),
    include_str!("../migrations/0010_step_timeout.sql"),
    include_str!("../migrations/0011_run_deleted_at.sql"),
    include_str!("../migrations/0012_step_tuning.sql"),
    include_str!("../migrations/0013_processes.sql"),
    include_str!("../migrations/0014_trace_spans.sql"),
    include_str!("../migrations/0015_delivery_files.sql"),
    include_str!("../migrations/0016_dynamic_orchestration.sql"),
];

pub(crate) const DB_ERROR: &str = "无法读写本地任务数据库";
const MIGRATE: &str = "请先在工作台目录执行 pnpm db:migrate 初始化或更新任务存储";

fn resolve_db_path(
    local_dir: Option<PathBuf>,
    roaming_dir: Option<PathBuf>,
    identifier: &str,
) -> Result<PathBuf, &'static str> {
    let preferred = local_dir
        .clone()
        .or_else(|| roaming_dir.clone())
        .ok_or("无法确定应用数据目录")?
        .join(identifier)
        .join("tasks.sqlite3");
    // Preserve existing Windows Roaming databases if the unified Local path has not been initialized yet.
    if !preferred.exists() {
        if let Some(roaming) = roaming_dir {
            let legacy = roaming.join(identifier).join("tasks.sqlite3");
            if legacy != preferred && legacy.exists() {
                return Ok(legacy);
            }
        }
    }
    Ok(preferred)
}

pub(crate) fn path(identifier: &str) -> Result<PathBuf, &'static str> {
    resolve_db_path(dirs::data_local_dir(), dirs::data_dir(), identifier)
}

fn log_db_err(op: &str, err: impl std::fmt::Display) {
    eprintln!("[loom::db] {op} failed: {err}");
}

pub(crate) fn connect(path: &Path, create: bool) -> Result<Connection, &'static str> {
    let mut flags = OpenFlags::SQLITE_OPEN_READ_WRITE;
    if create {
        flags |= OpenFlags::SQLITE_OPEN_CREATE;
    }
    let conn = Connection::open_with_flags(path, flags).map_err(|err| {
        if !path.exists() {
            MIGRATE
        } else {
            log_db_err("open", err);
            DB_ERROR
        }
    })?;
    conn.busy_timeout(Duration::from_secs(3)).map_err(|err| {
        log_db_err("busy_timeout", err);
        DB_ERROR
    })?;
    conn.pragma_update(None, "foreign_keys", true)
        .map_err(|err| {
            log_db_err("pragma foreign_keys", err);
            DB_ERROR
        })?;
    conn.pragma_update(None, "synchronous", "NORMAL")
        .map_err(|err| {
            log_db_err("pragma synchronous", err);
            DB_ERROR
        })?;
    Ok(conn)
}

pub(crate) fn migrate(path: &Path) -> Result<(), &'static str> {
    std::fs::create_dir_all(path.parent().ok_or(DB_ERROR)?).map_err(|err| {
        log_db_err("create_dir_all", err);
        DB_ERROR
    })?;
    let mut conn = connect(path, true)?;
    conn.pragma_update(None, "journal_mode", "WAL")
        .map_err(|err| {
            log_db_err("pragma journal_mode", err);
            DB_ERROR
        })?;
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|err| {
            log_db_err("migrate transaction", err);
            DB_ERROR
        })?;
    let version: usize = tx
        .pragma_query_value(None, "user_version", |row| row.get(0))
        .map_err(|err| {
            log_db_err("read user_version", err);
            DB_ERROR
        })?;
    if version > SCHEMA.len() {
        return Err("数据库版本高于当前应用版本");
    }
    for (index, sql) in SCHEMA.iter().enumerate().skip(version) {
        tx.execute_batch(sql).map_err(|err| {
            log_db_err(&format!("migration {:04}", index + 1), err);
            "任务存储迁移失败"
        })?;
        tx.pragma_update(None, "user_version", index + 1)
            .map_err(|err| {
                log_db_err("update user_version", err);
                DB_ERROR
            })?;
    }
    tx.commit().map_err(|err| {
        log_db_err("migrate commit", err);
        DB_ERROR
    })
}

pub(crate) fn ready(path: &Path) -> Result<Connection, &'static str> {
    let conn = connect(path, false)?;
    let version: usize = conn
        .pragma_query_value(None, "user_version", |row| row.get(0))
        .map_err(|err| {
            log_db_err("ready user_version", err);
            DB_ERROR
        })?;
    if version != SCHEMA.len() {
        return Err(MIGRATE);
    }
    Ok(conn)
}

pub(crate) async fn run_blocking<T, F>(f: F) -> Result<T, &'static str>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, &'static str> + Send + 'static,
{
    tokio::task::spawn_blocking(f).await.map_err(|err| {
        log_db_err("spawn_blocking join", err);
        DB_ERROR
    })?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prefers_local_data_dir_and_falls_back_to_existing_roaming_db() {
        let tmp = tempfile::tempdir().unwrap();
        let local = tmp.path().join("local");
        let roaming = tmp.path().join("roaming");
        let id = "com.ifor.workbench";

        // Fresh install uses unified local data dir.
        let fresh = resolve_db_path(Some(local.clone()), Some(roaming.clone()), id).unwrap();
        assert_eq!(fresh, local.join(id).join("tasks.sqlite3"));

        // Existing legacy roaming DB is preserved when local DB does not exist yet.
        let legacy = roaming.join(id).join("tasks.sqlite3");
        std::fs::create_dir_all(legacy.parent().unwrap()).unwrap();
        std::fs::write(&legacy, b"").unwrap();
        let kept = resolve_db_path(Some(local.clone()), Some(roaming.clone()), id).unwrap();
        assert_eq!(kept, legacy);

        // Once local DB exists, local path takes precedence.
        std::fs::create_dir_all(fresh.parent().unwrap()).unwrap();
        std::fs::write(&fresh, b"").unwrap();
        let unified = resolve_db_path(Some(local), Some(roaming), id).unwrap();
        assert_eq!(unified, fresh);
    }
}
