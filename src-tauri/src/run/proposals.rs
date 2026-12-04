use crate::{
    run::coordinator,
    run::scheduler,
    run::tasks,
    run::trace::{self, Span},
    workspace::workspaces,
};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use uuid::Uuid;

const ERROR: &str = "无法读写流程变更记录";
const CLOSED: &str = "提议状态已变化，请刷新";
const SCHEMA: &str = include_str!("proposal.schema.json");

#[derive(Serialize)]
pub(crate) struct Change {
    id: String,
    status: String,
    request: String,
    reason: String,
    steps: Vec<tasks::Step>,
}

pub(crate) fn latest(conn: &Connection, run: &str) -> rusqlite::Result<Option<Change>> {
    conn.query_row("SELECT id,status,request,reason,steps_json FROM flow_changes WHERE run_id=?1 ORDER BY rowid DESC LIMIT 1", [run], |r| {
        let raw: String = r.get(4)?;
        let steps = serde_json::from_str(&raw).map_err(|error| rusqlite::Error::FromSqlConversionFailure(4, rusqlite::types::Type::Text, Box::new(error)))?;
        Ok(Change { id: r.get(0)?, status: r.get(1)?, request: r.get(2)?, reason: r.get(3)?, steps })
    }).optional()
}

pub(crate) fn held(conn: &Connection, run: &str) -> rusqlite::Result<bool> {
    conn.query_row("SELECT EXISTS(SELECT 1 FROM flow_changes WHERE run_id=?1 AND status IN ('preparing','pending'))", [run], |r| r.get(0))
}

// Call under the same write transaction as the worker's final status.
pub(crate) fn begin(
    conn: &Connection,
    project: &Path,
    run: &str,
    request: &str,
) -> Result<Option<String>, &'static str> {
    let id = Uuid::new_v4().to_string();
    let n = conn.execute(
        "INSERT INTO flow_changes(id,run_id,request,status)
         SELECT ?1,r.id,?2,'preparing' FROM runs r WHERE r.id=?3 AND r.project=?4
         AND NOT EXISTS (SELECT 1 FROM run_queue WHERE run_id=r.id AND (phase<>'running' OR paused=1))
         AND NOT EXISTS (SELECT 1 FROM subscription_events WHERE run_id=r.id AND topic='flow.requested')
         AND EXISTS (SELECT 1 FROM tasks WHERE run_id=r.id AND status='pending')
         AND NOT EXISTS (SELECT 1 FROM flow_changes WHERE run_id=r.id AND status IN ('preparing','pending'))",
        params![id, request, run, project.to_str().ok_or(ERROR)?]).map_err(|_| ERROR)?;
    Ok((n == 1).then_some(id))
}

#[derive(Deserialize)]
struct Draft {
    reason: String,
    change: bool,
    steps: Vec<tasks::Step>,
}

fn validate_change(
    conn: &Connection,
    run: &str,
    steps: &[tasks::Step],
) -> Result<(), &'static str> {
    let mut all: Vec<_> = tasks::load_steps(conn, run)
        .map_err(|_| ERROR)?
        .into_iter()
        .filter(|t| !matches!(t.state.as_str(), "waiting" | "ready" | "awaiting_approval"))
        .map(|t| tasks::Step {
            requires_approval: t.requires_approval,
            agent: t.agent,
            model: None,
            effort: None,
            key: t.key,
            prompt: t.prompt,
            needs: t.needs,
        })
        .collect();
    all.extend_from_slice(steps);
    tasks::validate(&all)
}

fn publish(tx: &Connection, run: &str, id: &str, draft: Draft) -> Result<(), &'static str> {
    if draft.reason.trim().is_empty() || draft.reason.len() > 24_000 {
        return Err("主 Agent 返回的理由无效");
    }
    let status = if draft.change {
        validate_change(&tx, run, &draft.steps)?;
        "pending"
    } else {
        "unchanged"
    };
    let steps = serde_json::to_string(&draft.steps).map_err(|_| ERROR)?;
    let n = tx.execute("UPDATE flow_changes SET status=?1,reason=?2,steps_json=?3 WHERE run_id=?4 AND id=?5 AND status='preparing'", params![status,draft.reason,steps,run,id]).map_err(|_| ERROR)?;
    if n != 1 {
        return Err(CLOSED);
    }
    Ok(())
}

pub(crate) async fn evaluate(
    db: &Path,
    project: &Path,
    run: &str,
    id: &str,
    request: &str,
) -> Result<(), &'static str> {
    let result = async {
        let mut tasks = tasks::load_steps(&tasks::ready(db)?, run).map_err(|_| ERROR)?;
        for task in &mut tasks {
            if let Some(result) = &mut task.result {
                *result = result.chars().take(2000).collect();
            }
        }
        let context = serde_json::to_string(&tasks).map_err(|_| ERROR)?;
        let prompt = format!("你负责本次本机任务的流程。根据建议评估是否需要调整。change=false 表示维持原流程。需要调整时说明具体理由，并返回调整后的全部未启动步骤（含无需变更的未启动步骤）。只可修改 ready、awaiting_approval 和 waiting 的步骤；其他步骤只可引用作依赖。保留需求、原有收尾步骤和已有步骤的 agent 分工与 requires_approval 标记，新步骤沿用流程已用的 agent。用户确认后才会执行。\n建议：{request}\n当前流程：{context}");
        crate::agent::controlled_cli::run(db, run, &prompt, std::time::Duration::from_secs(300),
            |input| async move {
                let capture = std::sync::Mutex::default();
                let started = trace::now_ms();
                let reply = coordinator::structured_reply(project, &input, SCHEMA, &capture).await;
                let capture = capture.into_inner().unwrap_or_default();
                let result = reply.as_ref().map(|_| "").map_err(|err| *err);
                trace::keep_at(db, run, Span::model(None, "评估流程变更", "codex", None, started, capture, result));
                reply
            },
            |tx, reply| {
                let draft = serde_json::from_slice(&reply?).map_err(|_| "无法解析主 Agent 的变更提议")?;
                publish(tx, run, id, draft)
            }).await
    }.await;
    if let Err(message) = result {
        tasks::ready(db)?.execute("UPDATE flow_changes SET status='failed',reason=?1 WHERE id=?2 AND run_id=?3 AND status='preparing'", params![message,id,run]).map_err(|_| ERROR)?;
    }
    result
}

fn decide(
    db: &Path,
    project: &Path,
    run: &str,
    id: &str,
    accept: bool,
) -> Result<(), &'static str> {
    let mut conn = tasks::ready(db)?;
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|_| ERROR)?;
    let owns: bool = tx
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM runs WHERE id=?1 AND project=?2)",
            params![run, project.to_str().ok_or(ERROR)?],
            |r| r.get(0),
        )
        .map_err(|_| ERROR)?;
    let change = latest(&tx, run)
        .map_err(|_| ERROR)?
        .filter(|c| owns && c.id == id)
        .ok_or(CLOSED)?;
    if change.status != "pending" && (accept || change.status != "preparing") {
        return Err(CLOSED);
    }
    if accept {
        validate_change(&tx, run, &change.steps)?;
        tx.execute("DELETE FROM task_dependencies WHERE run_id=?1 AND step_key IN (SELECT step_key FROM tasks WHERE run_id=?1 AND status='pending')",[run]).map_err(|_| ERROR)?;
        tx.execute(
            "DELETE FROM tasks WHERE run_id=?1 AND status='pending'",
            [run],
        )
        .map_err(|_| ERROR)?;
        let ordinal = tx
            .query_row(
                "SELECT COALESCE(MAX(ordinal)+1,0) FROM tasks WHERE run_id=?1",
                [run],
                |r| r.get(0),
            )
            .map_err(|_| ERROR)?;
        tasks::write_steps(&tx, run, &change.steps, ordinal)?;
    }
    tx.execute(
        "UPDATE flow_changes SET status=?1 WHERE id=?2",
        params![if accept { "accepted" } else { "rejected" }, id],
    )
    .map_err(|_| ERROR)?;
    let (name, note) = if accept {
        let keys: Vec<_> = change.steps.iter().map(|s| s.key.as_str()).collect();
        (
            "接受流程变更",
            format!(
                "{}\n替换后的未启动步骤：{}",
                change.request,
                keys.join("、")
            ),
        )
    } else {
        ("拒绝流程变更", change.request.clone())
    };
    trace::keep(&tx, run, Span::schedule(None, name, accept, note));
    tx.commit().map_err(|_| ERROR)
}

#[tauri::command]
pub async fn request_change(
    app: tauri::AppHandle,
    directory: PathBuf,
    run: String,
    request: String,
) -> Result<(), &'static str> {
    if request.trim().is_empty() || request.len() > 24000 {
        return Err("请输入变更意图，最多 24 KB");
    }
    let project = workspaces::project_root(&directory).await?;
    let db = tasks::path(&app.config().identifier)?;
    let store = workspaces::store(&app)?;
    let id = begin(&tasks::ready(&db)?, &project, &run, &request)?
        .ok_or("已有待处理提议，或本次运行没有未开始的步骤")?;
    tauri::async_runtime::spawn(async move {
        if evaluate(&db, &project, &run, &id, &request).await.is_ok() {
            scheduler::launch(db, project, store, run);
        }
    });
    Ok(())
}

#[tauri::command]
pub async fn resolve_change(
    app: tauri::AppHandle,
    directory: PathBuf,
    run: String,
    id: String,
    accept: bool,
) -> Result<(), &'static str> {
    let project = workspaces::project_root(&directory).await?;
    let db = tasks::path(&app.config().identifier)?;
    let store = workspaces::store(&app)?;
    decide(&db, &project, &run, &id, accept)?;
    scheduler::launch(db, project, store, run);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::run::workers;

    fn step(key: &str, needs: &[&str]) -> tasks::Step {
        tasks::Step {
            requires_approval: false,
            agent: crate::agent::providers::default_agent(),
            model: None,
            effort: None,
            key: key.into(),
            prompt: key.into(),
            needs: needs.iter().map(|v| v.to_string()).collect(),
        }
    }

    #[tokio::test]
    #[ignore = "requires authenticated Codex model service"]
    async fn live_change_requires_confirmation() {
        let tmp = tempfile::tempdir().unwrap();
        let project = tmp.path();
        assert!(workspaces::git(project)
            .args(["init", "-q"])
            .status()
            .await
            .unwrap()
            .success());
        let db = project.join("state.db");
        tasks::migrate(&db).unwrap();
        let mut conn = tasks::ready(&db).unwrap();
        let run = tasks::insert_run(
            &mut conn,
            project.to_str().unwrap(),
            "write and review",
            &[step("write", &[]), step("review", &["write"])],
        )
        .unwrap();
        let request = "请插入必要步骤 key=verify，依赖 write，让 review 依赖 verify，保留其他步骤和原始标识。";
        let id = begin(&conn, project, &run, request).unwrap().unwrap();
        evaluate(&db, project, &run, &id, request).await.unwrap();
        assert_eq!(latest(&conn, &run).unwrap().unwrap().status, "pending");
        assert_eq!(tasks::load_steps(&conn, &run).unwrap().len(), 2);
        decide(&db, project, &run, &id, true).unwrap();
        let steps = tasks::load_steps(&conn, &run).unwrap();
        assert_eq!(
            steps.iter().find(|s| s.key == "verify").unwrap().needs,
            ["write"]
        );
        assert_eq!(
            steps.iter().find(|s| s.key == "review").unwrap().needs,
            ["verify"]
        );
    }
    #[test]
    fn approval_is_atomic_scoped_and_blocks_both_dispatch_paths() {
        let tmp = tempfile::tempdir().unwrap();
        let project = tmp.path();
        let db = project.join("test.sqlite3");
        tasks::migrate(&db).unwrap();
        let mut conn = tasks::ready(&db).unwrap();
        let original = [step("a", &[]), step("b", &["a"]), step("parallel", &[])];
        let create = |conn: &mut Connection| {
            tasks::insert_run(conn, project.to_str().unwrap(), "copy", &original).unwrap()
        };
        let run = create(&mut conn);
        let other = create(&mut conn);
        let _running = workers::claim(&db, project, &run, "a").unwrap().unwrap();
        let id = begin(&conn, project, &run, "insert review")
            .unwrap()
            .unwrap();
        assert!(begin(&conn, project, &run, "duplicate").unwrap().is_none());
        assert!(workers::claim(&db, project, &run, "parallel")
            .unwrap()
            .is_none());
        assert_eq!(
            scheduler::candidates(&db, project, &run).unwrap(),
            vec![("a".to_owned(), "running".to_owned())]
        );
        let publish_steps = |steps| {
            publish(
                &conn,
                &run,
                &id,
                Draft {
                    change: true,
                    reason: "review".into(),
                    steps,
                },
            )
        };
        assert!(publish_steps(vec![step("a", &[])]).is_err());
        assert!(publish_steps(vec![step("loop", &["loop"])]).is_err());
        publish_steps(vec![step("check", &["a"]), step("b", &["check"])]).unwrap();
        assert!(decide(&db, &project.join("elsewhere"), &run, &id, true).is_err());
        assert!(decide(&db, project, &other, &id, true).is_err());
        assert!(workers::claim(&db, project, &run, "parallel")
            .unwrap()
            .is_none());
        conn.execute(
            "UPDATE tasks SET status='succeeded', result='done' WHERE run_id=?1 AND step_key='a'",
            [&run],
        )
        .unwrap();
        decide(&db, project, &run, &id, true).unwrap();
        assert!(decide(&db, project, &run, &id, true).is_err());
        let tasks = tasks::load_steps(&conn, &run).unwrap();
        assert_eq!(tasks[0].result.as_deref(), Some("done"));
        assert_eq!(tasks[1].key, "check");
        assert_eq!(tasks[2].needs, ["check"]);
        assert_eq!(tasks::load_steps(&conn, &other).unwrap()[2].key, "parallel");

        let id = begin(&conn, project, &other, "cancel").unwrap().unwrap();
        decide(&db, project, &other, &id, false).unwrap();
        assert!(publish(
            &conn,
            &other,
            &id,
            Draft {
                change: false,
                reason: "late".into(),
                steps: vec![]
            }
        )
        .is_err());
        assert!(workers::claim(&db, project, &other, "parallel")
            .unwrap()
            .is_some());
        assert_eq!(latest(&conn, &other).unwrap().unwrap().status, "rejected");
    }
}
