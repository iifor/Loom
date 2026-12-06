use crate::{run::tasks, run::workers};
use std::{
    fs::OpenOptions,
    path::{Path, PathBuf},
    time::Duration,
};
use tokio::task::JoinSet;
use uuid::Uuid;

const ERROR: &str = "无法读取流程运行状态";

fn candidates_with_kind(
    db: &Path,
    project: &Path,
    run: &str,
) -> Result<Vec<(String, String, String)>, &'static str> {
    let conn = tasks::ready(db)?;
    let mut stmt = conn
        .prepare(
            "SELECT t.step_key,t.dispatch_state,t.step_kind FROM dispatchable_tasks t JOIN runs r ON r.id=t.run_id LEFT JOIN run_queue q ON q.run_id=r.id
        WHERE r.project=?1 AND r.id=?2 AND t.step_kind<>'human' AND (t.dispatch_state='running' OR (t.dispatch_state='ready' AND (q.run_id IS NULL OR (q.phase='running' AND q.paused=0)) AND NOT EXISTS (SELECT 1 FROM flow_changes WHERE run_id=r.id AND status IN ('preparing','pending'))))
        ORDER BY CASE t.dispatch_state WHEN 'running' THEN 0 ELSE 1 END,t.ordinal",
        )
        .map_err(|_| ERROR)?;
    let rows = stmt
        .query_map(
            rusqlite::params![project.to_str().ok_or(ERROR)?, run],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .map_err(|_| ERROR)?;
    rows.collect::<Result<_, _>>().map_err(|_| ERROR)
}

#[cfg(test)]
pub(crate) fn candidates(
    db: &Path,
    project: &Path,
    run: &str,
) -> Result<Vec<(String, String)>, &'static str> {
    Ok(candidates_with_kind(db, project, run)?
        .into_iter()
        .map(|(k, s, _)| (k, s))
        .collect())
}

pub(crate) async fn drive(
    db: &Path,
    project: &Path,
    store: &Path,
    run: &str,
) -> Result<(), &'static str> {
    let id = Uuid::parse_str(run).map_err(|_| "运行标识无效")?;
    let locks = db.with_file_name("scheduler-leases");
    std::fs::create_dir_all(&locks).map_err(|_| ERROR)?;
    let lease = OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(locks.join(id.to_string()))
        .map_err(|_| ERROR)?;
    let mut jobs = JoinSet::new();
    loop {
        match lease.try_lock() {
            Ok(()) => {}
            Err(std::fs::TryLockError::WouldBlock) => return Ok(()),
            Err(_) => return Err(ERROR),
        }
        loop {
            let _ = crate::run::dynamic::notify_ready_humans(db, run);
            let entries = candidates_with_kind(db, project, run)?;
            let limit = crate::settings::read(&tasks::ready(db)?)?.parallel_workers;
            let mut active = entries
                .iter()
                .filter(|(_, state, _)| state == "running")
                .count();
            if entries.is_empty() && jobs.is_empty() {
                break;
            }
            let mut expanded = false;
            for (key, state, kind) in entries {
                if kind == "expand" && state == "ready" {
                    crate::run::dynamic::run_expand(db, run, &key)?;
                    expanded = true;
                    continue;
                }
                if state == "ready" && active >= limit {
                    continue;
                }
                if let Some(job) = workers::claim_step(db, project, run, &key, true)? {
                    let (db, project, store, run) = (
                        db.to_owned(),
                        project.to_owned(),
                        store.to_owned(),
                        run.to_owned(),
                    );
                    jobs.spawn(async move {
                        workers::perform(&db, &project, &store, &run, &key, job).await
                    });
                    active += 1;
                }
            }
            if expanded {
                continue;
            }
            // Other windows can approve a step or change the limit while this process owns the lease.
            tokio::select! {
                Some(result) = jobs.join_next() => result.map_err(|_| "worker 执行中断")??,
                _ = tokio::time::sleep(Duration::from_millis(800)) => {}
            }
        }
        lease.unlock().map_err(|_| ERROR)?;
        if candidates_with_kind(db, project, run)?.is_empty() {
            return Ok(());
        }
    }
}

pub(crate) fn launch(db: PathBuf, project: PathBuf, store: PathBuf, run: String) {
    tauri::async_runtime::spawn(async move {
        if let Err(message) = drive(&db, &project, &store, &run).await {
            eprintln!("流程中断：{message}");
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::workspace::workspaces;
    use rusqlite::params;

    #[tokio::test]
    #[ignore = "requires authenticated Codex model service"]
    async fn live_template_auto_hands_off_uncommitted_file() {
        let tmp = tempfile::tempdir().unwrap();
        let repo = tmp.path().join("repo");
        std::fs::create_dir(&repo).unwrap();
        for args in [
            vec!["init", "-q"],
            vec![
                "-c",
                "user.name=Test",
                "-c",
                "user.email=test@example.invalid",
                "-c",
                "commit.gpgsign=false",
                "commit",
                "--allow-empty",
                "-m",
                "base",
            ],
        ] {
            assert!(workspaces::git(&repo)
                .args(args)
                .status()
                .await
                .unwrap()
                .success());
        }
        let repo = workspaces::project_root(&repo).await.unwrap();
        let db = tmp.path().join("tasks.db");
        let store = tmp.path().join("trees");
        tasks::migrate(&db).unwrap();
        let token = Uuid::new_v4().to_string();
        let steps=[
            tasks::Step { requires_approval: false, agent:crate::agent::providers::default_agent(), model:None, effort:None, key:"prepare".into(),needs:vec![],prompt:format!("Write the exact string {token} to handoff.txt in your current directory. Leave it uncommitted. Reply only PREPARED and do not mention the string.")},
            tasks::Step { requires_approval: false, agent:crate::agent::providers::default_agent(), model:None, effort:None, key:"verify".into(),needs:vec!["prepare".into()],prompt:"Read handoff.txt from your current directory. Reply with its exact contents.".into()}
        ];
        let run = tasks::insert_run(
            &mut tasks::ready(&db).unwrap(),
            repo.to_str().unwrap(),
            "handoff",
            &steps,
        )
        .unwrap();
        tokio::time::timeout(Duration::from_secs(180), drive(&db, &repo, &store, &run))
            .await
            .unwrap()
            .unwrap();
        let conn = tasks::ready(&db).unwrap();
        let (state, text): (String, String) = conn
            .query_row(
                "SELECT status,result FROM tasks WHERE run_id=?1 AND step_key='verify'",
                params![run],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!(state, "succeeded", "{text}");
        assert!(text.contains(&token));
        assert!(!repo.join("handoff.txt").exists());
        assert_eq!(std::fs::read_dir(store).unwrap().count(), 2);
    }
}
