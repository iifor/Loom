use crate::{
    agent::controlled_cli,
    agent::providers,
    flow::subscription,
    flow::templates::Template,
    run::coordinator,
    run::scheduler,
    run::tasks,
    run::trace::{self, Span},
    workspace::workspaces,
};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::Serialize;
use std::{
    collections::HashMap,
    fs::OpenOptions,
    path::{Path, PathBuf},
    time::Duration,
};
use tokio::{sync::Notify, task::JoinHandle};
use uuid::Uuid;

const ERROR: &str = "无法更新本机任务队列";
const STALE: &str = "任务状态已变化，请刷新后重试";
static WAKE: Notify = Notify::const_new();

// Lets the queue react at once to a decision made outside it, such as approving a step.
pub(crate) fn wake() {
    WAKE.notify_one();
}

#[derive(Serialize)]
pub(crate) struct Status {
    pub(crate) phase: String,
    pub(crate) paused: bool,
    pub(crate) revision: i64,
    pub(crate) guidance: String,
    detail: String,
    sequence: i64,
    legacy_free: bool,
}
impl Status {
    pub(crate) fn stopped(&self) -> bool {
        matches!(
            self.phase.as_str(),
            "cancelling" | "cancelled" | "failed" | "succeeded"
        )
    }
}
pub(crate) fn status(conn: &Connection, id: &str) -> rusqlite::Result<Option<Status>> {
    conn.query_row(
        "SELECT phase,paused,revision,guidance,detail,sequence,template IS NULL FROM run_queue WHERE run_id=?1",
        [id],
        |r| {
            Ok(Status {
                phase: r.get(0)?,
                paused: r.get(1)?,
                revision: r.get(2)?,
                guidance: r.get(3)?,
                detail: r.get(4)?,
                sequence: r.get(5)?,
                legacy_free: r.get(6)?,
            })
        },
    )
    .optional()
}

async fn insert(
    db: &Path,
    store: &Path,
    project: &Path,
    request: &str,
    worker: &str,
    template: Option<&Template>,
) -> Result<String, String> {
    let request = request.trim();
    if request.is_empty() || request.len() > 20000 || request.contains('\0') {
        return Err("任务需求为空或超过 20000 字节".into());
    }
    if providers::command(worker).is_none() {
        return Err("该 Agent 尚无 worker 适配器".into());
    }
    if let Some(t) = template {
        t.instantiate(request)?;
    }
    let template = template
        .map(serde_json::to_string)
        .transpose()
        .map_err(|_| ERROR)?;
    let snapshot = workspaces::workspace_snapshot(project, store).await?;
    let id = Uuid::new_v4().to_string();
    let mut conn = tasks::ready(db)?;
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|_| ERROR)?;
    tx.execute(
        "INSERT INTO runs(id,project,title) VALUES(?1,?2,?3)",
        params![id, project.to_str().ok_or(ERROR)?, request],
    )
    .map_err(|_| ERROR)?;
    tx.execute(
        "INSERT INTO run_queue(run_id,request,worker,template) VALUES(?1,?2,?3,?4)",
        params![id, request, worker, template],
    )
    .map_err(|_| ERROR)?;
    // Pin the initiating worktree before the queued run becomes visible to a dispatcher.
    let reference = workspaces::run_base(&id);
    if let Some(hash) = &snapshot {
        let output = workspaces::git(project)
            .into_std()
            .args(["update-ref", &reference, hash, ""])
            .output()
            .map_err(|_| ERROR)?;
        if !output.status.success() {
            return Err("无法保存工作区流程基线".into());
        }
    }
    if tx.commit().is_err() {
        if let Some(hash) = &snapshot {
            let _ = workspaces::git(project)
                .into_std()
                .args(["update-ref", "-d", &reference, hash])
                .output();
        }
        return Err(ERROR.into());
    }
    WAKE.notify_one();
    Ok(id)
}

pub(crate) async fn insert_dynamic(
    db: &Path,
    store: &Path,
    project: &Path,
    request: &str,
    spec: &crate::flow::protocol::FlowSpec,
) -> Result<String, String> {
    let request = request.trim();
    if request.is_empty() || request.len() > 20000 || request.contains('\0') {
        return Err("任务需求为空或超过 20000 字节".into());
    }
    spec.validate()?;
    let template = serde_json::to_string(spec).map_err(|_| ERROR)?;
    let snapshot = workspaces::workspace_snapshot(project, store).await?;
    let id = Uuid::new_v4().to_string();
    let worker = spec
        .steps
        .iter()
        .find_map(|s| s.agent.as_deref().filter(|a| providers::command(a).is_some()))
        .unwrap_or("codex");
    let mut conn = tasks::ready(db)?;
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|_| ERROR)?;
    tx.execute(
        "INSERT INTO runs(id,project,title) VALUES(?1,?2,?3)",
        params![id, project.to_str().ok_or(ERROR)?, request],
    )
    .map_err(|_| ERROR)?;
    tx.execute(
        "INSERT INTO run_queue(run_id,request,worker,template) VALUES(?1,?2,?3,?4)",
        params![id, request, worker, template],
    )
    .map_err(|_| ERROR)?;
    let reference = workspaces::run_base(&id);
    if let Some(hash) = &snapshot {
        let output = workspaces::git(project)
            .into_std()
            .args(["update-ref", &reference, hash, ""])
            .output()
            .map_err(|_| ERROR)?;
        if !output.status.success() {
            return Err("无法保存工作区流程基线".into());
        }
    }
    if tx.commit().is_err() {
        if let Some(hash) = &snapshot {
            let _ = workspaces::git(project)
                .into_std()
                .args(["update-ref", "-d", &reference, hash])
                .output();
        }
        return Err(ERROR.into());
    }
    WAKE.notify_one();
    Ok(id)
}

pub(crate) async fn submit(
    app: &tauri::AppHandle,
    directory: PathBuf,
    request: String,
    worker: Option<String>,
    template: Option<Template>,
) -> Result<String, String> {
    let project = workspaces::project_root(&directory).await?;
    let db = tasks::path(&app.config().identifier)?;
    let worker = match worker {
        Some(w) => w,
        None => crate::settings::read(&tasks::ready(&db)?)?.default_worker,
    };
    insert(
        &db,
        &workspaces::store(app)?,
        &project,
        &request,
        &worker,
        template.as_ref(),
    )
    .await
}

#[tauri::command]
pub async fn enqueue_task(
    app: tauri::AppHandle,
    directory: PathBuf,
    request: String,
    worker: Option<String>,
    subscription: bool,
) -> Result<String, String> {
    if !subscription {
        return Ok(crate::session::sessions::new_free_chat(
            app, directory, worker, request, None, None, None, None,
        )
        .await?
        .id);
    }
    let template = crate::flow::templates::default_flow(&app)?;
    submit(&app, directory, request, worker, Some(template)).await
}

fn update(
    db: &Path,
    project: &Path,
    id: &str,
    action: &str,
    text: &str,
) -> Result<(), &'static str> {
    let mut conn = tasks::ready(db)?;
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|_| ERROR)?;
    let owned: bool = tx
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM runs WHERE id=? AND project=?)",
            params![id, project.to_str().ok_or(ERROR)?],
            |r| r.get(0),
        )
        .map_err(|_| ERROR)?;
    if !owned {
        return Err(STALE);
    }
    let state = status(&tx, id).map_err(|_| ERROR)?.ok_or(STALE)?;
    if state.stopped() {
        return Err(STALE);
    }
    match action {
        "pause" | "resume" => {
            let pause = action == "pause";
            if state.paused == pause {
                return Err(STALE);
            }
            tx.execute(
                "UPDATE run_queue SET paused=?2, paused_workers=CASE WHEN ?2 THEN
                    (SELECT json_group_array(d.workspace_id) FROM worker_dispatches d JOIN tasks t USING(run_id,step_key)
                     WHERE d.run_id=?1 AND t.status='running') ELSE paused_workers END WHERE run_id=?1",
                params![id, pause],
            )
            .map_err(|_| ERROR)?;
        }
        "cancel" => cancel(&tx, id)?,
        "guide" => {
            let text = text.trim();
            if text.is_empty()
                || text.contains('\0')
                || text.len() > 8000
                || state.guidance.len() + state.detail.len() + text.len() > 24000
            {
                return Err("引导内容无效或过长");
            }
            let message = if state.phase == "question" {
                format!("{}\n答复：{text}", state.detail)
            } else {
                text.to_owned()
            };
            tx.execute(
                "UPDATE run_queue SET guidance=trim(guidance || char(10) || ?2),revision=revision+1,
                 phase=CASE WHEN phase='question' AND EXISTS(SELECT 1 FROM tasks WHERE run_id=?1) THEN 'running'
                            WHEN phase='question' THEN 'planning'
                            ELSE phase END,
                 detail='' WHERE run_id=?1",
                params![id, message],
            )
            .map_err(|_| ERROR)?;
        }
        _ => return Err("不支持的任务控制操作"),
    }
    tx.commit().map_err(|_| ERROR)?;
    WAKE.notify_one();
    Ok(())
}

fn cancel(tx: &rusqlite::Transaction, id: &str) -> Result<(), &'static str> {
    tx.execute("UPDATE run_queue SET phase=CASE WHEN phase='queued' THEN 'cancelled' ELSE 'cancelling' END,paused=0,detail='' WHERE run_id=?1",[id]).map_err(|_|ERROR)?;
    tx.execute(
        "UPDATE tasks SET status='cancelled' WHERE run_id=?1 AND status='pending'",
        [id],
    )
    .map_err(|_| ERROR)?;
    tx.execute("UPDATE flow_changes SET status='rejected' WHERE run_id=?1 AND status IN ('preparing','pending')",[id]).map_err(|_|ERROR)?;
    Ok(())
}

// Removing a run only hides it from the list; its rows and workspaces stay for recovery.
// A run still in flight is cancelled in the same transaction so nothing new starts for it.
fn remove(db: &Path, project: &Path, id: &str) -> Result<(), &'static str> {
    let mut conn = tasks::ready(db)?;
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|_| ERROR)?;
    let owned: bool = tx
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM runs WHERE id=? AND project=? AND deleted_at IS NULL)",
            params![id, project.to_str().ok_or(ERROR)?],
            |r| r.get(0),
        )
        .map_err(|_| ERROR)?;
    if !owned {
        return Err(STALE);
    }
    if !status(&tx, id)
        .map_err(|_| ERROR)?
        .is_some_and(|state| state.stopped())
    {
        cancel(&tx, id)?;
    }
    tx.execute("UPDATE runs SET deleted_at=unixepoch() WHERE id=?1", [id])
        .map_err(|_| ERROR)?;
    tx.commit().map_err(|_| ERROR)?;
    wake();
    Ok(())
}

#[tauri::command]
pub async fn delete_task_run(
    app: tauri::AppHandle,
    directory: PathBuf,
    run: String,
) -> Result<(), &'static str> {
    let project = workspaces::project_root(&directory).await?;
    remove(&tasks::path(&app.config().identifier)?, &project, &run)
}

#[tauri::command]
pub async fn control_task(
    app: tauri::AppHandle,
    directory: PathBuf,
    run: String,
    action: String,
    text: Option<String>,
) -> Result<(), String> {
    let project = workspaces::project_root(&directory).await?;
    Ok(update(
        &tasks::path(&app.config().identifier)?,
        &project,
        &run,
        &action,
        text.as_deref().unwrap_or(""),
    )?)
}

struct Prepared {
    question: String,
    steps: Vec<tasks::Step>,
    outputs: Option<Vec<subscription::Output>>,
}
async fn prepare(db: &Path, project: &Path, id: &str) -> Result<(), &'static str> {
    let conn = tasks::ready(db)?;
    let (request, worker, template_raw): (String, String, Option<String>) = conn
        .query_row(
            "SELECT request,worker,template FROM run_queue WHERE run_id=?",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .map_err(|_| ERROR)?;
    let is_v2 = template_raw
        .as_deref()
        .and_then(|s| serde_json::from_str::<serde_json::Value>(s).ok())
        .is_some_and(|v| v.get("version").and_then(|n| n.as_u64()) == Some(2));
    if is_v2 {
        let spec: crate::flow::protocol::FlowSpec =
            serde_json::from_str(template_raw.as_deref().unwrap_or_default()).map_err(|_| ERROR)?;
        spec.validate().map_err(|_| "动态流程模板无效")?;
        let mut conn = tasks::ready(db)?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|_| ERROR)?;
        let changed = tx
            .execute(
                "UPDATE run_queue SET phase='running',detail='' WHERE run_id=?1 AND phase='planning'",
                [id],
            )
            .map_err(|_| ERROR)?;
        if changed == 1 {
            let keys: Vec<_> = spec.steps.iter().map(|s| s.key.as_str()).collect();
            trace::keep(
                &tx,
                id,
                Span::schedule(
                    None,
                    "开始运行",
                    true,
                    format!("按动态流程生成步骤：{}", keys.join("、")),
                ),
            );
            crate::flow::expand::write_flow_steps(&tx, id, &spec, &request, 0)
                .map_err(|_| "无法初始化动态流程步骤")?;
        }
        return tx.commit().map_err(|_| ERROR);
    }
    let template: Option<Template> = template_raw
        .map(|s| serde_json::from_str(&s))
        .transpose()
        .map_err(|_| ERROR)?;
    let template = template.as_ref();
    let worker = worker.as_str();
    let request = request.as_str();
    let operation = |input: String| async move {
        if let Some(t) = template {
            let steps = t
                .instantiate(request)
                .map_err(|_| "本次需求超过模板限制，或模板无效")?;
            providers::check_installed(&steps).await?;
            Ok(Prepared {
                question: String::new(),
                steps,
                outputs: t.subscription.then(|| t.outputs()),
            })
        } else {
            let capture = std::sync::Mutex::default();
            let started = trace::now_ms();
            let plan = coordinator::plan(db, project, &input, &[], worker, &capture).await;
            let capture = capture.into_inner().unwrap_or_default();
            let result = plan.as_ref().map(|_| "").map_err(|err| *err);
            trace::keep_at(
                db,
                id,
                Span::model(None, "规划步骤", "codex", None, started, capture, result),
            );
            let plan = plan?;
            let steps = if plan.question.trim().is_empty() {
                coordinator::steps_with_summary(plan.steps, request)?
            } else {
                Vec::new()
            };
            Ok(Prepared {
                question: plan.question,
                steps,
                outputs: None,
            })
        }
    };
    controlled_cli::run(db, id, request, Duration::from_secs(300), operation, |tx, result| {
        let plan = match result {
            Ok(plan) => plan,
            Err(err) => {
                trace::keep(tx, id, Span::schedule(None, "规划失败", false, err));
                tx.execute(
                    "UPDATE run_queue SET phase='failed',detail=? WHERE run_id=? AND phase='planning'",
                    params![err, id],
                ).map_err(|_| ERROR)?;
                return Ok(());
            }
        };
        let phase = if plan.steps.is_empty() { "question" } else { "running" };
        let changed = tx.execute(
            "UPDATE run_queue SET phase=?,detail=? WHERE run_id=? AND phase='planning'",
            params![phase, plan.question, id],
        ).map_err(|_| ERROR)?;
        if changed == 1 {
            let summary = if plan.steps.is_empty() {
                format!("需要用户答复：{}", plan.question)
            } else {
                let keys: Vec<_> = plan.steps.iter().map(|s| s.key.as_str()).collect();
                format!("{}步骤：{}", if template.is_some() { "按模板生成" } else { "" }, keys.join("、"))
            };
            trace::keep(tx, id, Span::schedule(None, "开始运行", true, summary));
            tasks::write_steps(tx, id, &plan.steps, 0)?;
            if let Some(outputs) = plan.outputs {
                subscription::write_contracts(tx, id, &plan.steps, &outputs)?;
            }
        }
        Ok(())
    }).await
}

fn settle(db: &Path, id: &str) -> Result<(), &'static str> {
    let mut conn = tasks::ready(db)?;
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|_| ERROR)?;
    let s = status(&tx, id).map_err(|_| ERROR)?.ok_or(ERROR)?;
    let mut steps = tasks::load_steps(&tx, id).map_err(|_| ERROR)?;
    steps.retain(|t| !crate::flow::rework::historical(&t.state));
    if steps.iter().any(|s| s.state == "running") {
        return Ok(());
    }
    let phase = if s.phase == "cancelling" {
        "cancelled"
    } else {
        if s.phase != "running"
            || s.paused
            || crate::run::proposals::held(&tx, id).map_err(|_| ERROR)?
            || steps
                .iter()
                .any(|t| matches!(t.state.as_str(), "ready" | "awaiting_approval"))
        {
            return Ok(());
        }
        if steps.iter().any(|t| t.state == "failed") {
            "failed"
        } else if steps.iter().any(|t| t.state != "succeeded") {
            "cancelled"
        } else {
            "succeeded"
        }
    };
    if phase == "failed" {
        tx.execute("UPDATE tasks SET status='cancelled',result='依赖步骤失败' WHERE run_id=? AND status='pending'", [id]).map_err(|_| ERROR)?;
    }
    tx.execute(
        "UPDATE run_queue SET phase=?2,paused=0,paused_workers='[]' WHERE run_id=?1",
        params![id, phase],
    )
    .map_err(|_| ERROR)?;
    trace::keep(
        &tx,
        id,
        Span::schedule(None, "运行结束", phase == "succeeded", phase),
    );
    tx.commit().map_err(|_| ERROR)
}

async fn drive_head(db: &Path, store: &Path, project: &Path, id: &str) -> Result<(), &'static str> {
    let locks = db.with_file_name("queue-leases");
    std::fs::create_dir_all(&locks).map_err(|_| ERROR)?;
    let lease = OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(locks.join(Uuid::parse_str(id).map_err(|_| ERROR)?.to_string()))
        .map_err(|_| ERROR)?;
    match lease.try_lock() {
        Ok(()) => {}
        Err(std::fs::TryLockError::WouldBlock) => return Ok(()),
        Err(_) => return Err(ERROR),
    }
    let conn = tasks::ready(db)?;
    conn.execute(
        "UPDATE run_queue SET phase='planning' WHERE run_id=? AND phase='queued' AND paused=0",
        [id],
    )
    .map_err(|_| ERROR)?;
    let s = status(&conn, id).map_err(|_| ERROR)?.ok_or(ERROR)?;
    if s.phase == "planning" && !s.paused {
        if let Err(err) = prepare(db, project, id).await {
            conn.execute("UPDATE run_queue SET phase='failed',detail=?2 WHERE run_id=?1 AND phase='planning' AND paused=0 AND revision=?3",params![id,err,s.revision]).map_err(|_|ERROR)?;
        }
    }
    let s = status(&conn, id).map_err(|_| ERROR)?.ok_or(ERROR)?;
    if matches!(s.phase.as_str(), "running" | "cancelling") {
        scheduler::drive(db, project, store, id).await?;
        settle(db, id)?;
    }
    Ok(())
}

fn heads(db: &Path) -> Result<Vec<(String, PathBuf)>, &'static str> {
    let conn = tasks::ready(db)?;
    let mut stmt = conn
        .prepare(
            "WITH active AS (
            SELECT q.run_id,r.project,q.phase,q.paused,
                   row_number() OVER(PARTITION BY r.project ORDER BY q.sequence) AS pos
            FROM run_queue q JOIN runs r ON r.id=q.run_id
            WHERE q.phase NOT IN ('failed','cancelled','succeeded')
         ) SELECT run_id,project FROM active WHERE pos=1 AND paused=0 AND phase<>'question'",
        )
        .map_err(|_| ERROR)?;
    let rows = stmt
        .query_map([], |r| {
            Ok((r.get(0)?, PathBuf::from(r.get::<_, String>(1)?)))
        })
        .map_err(|_| ERROR)?;
    rows.collect::<rusqlite::Result<_>>().map_err(|_| ERROR)
}

pub(crate) async fn listen(db: PathBuf, store: PathBuf) {
    let mut driving: HashMap<String, JoinHandle<()>> = HashMap::new();
    loop {
        driving.retain(|_, job| !job.is_finished());
        for (id, project) in heads(&db).unwrap_or_default() {
            if driving.contains_key(&id) {
                continue;
            }
            let (db, store, key) = (db.clone(), store.clone(), id.clone());
            driving.insert(
                id,
                tokio::spawn(async move {
                    if let Err(err) = drive_head(&db, &store, &project, &key).await {
                        eprintln!("队列任务调度失败：{err}");
                    }
                }),
            );
        }
        tokio::select! {_=WAKE.notified()=>{},_=tokio::time::sleep(Duration::from_millis(500))=>{}}
    }
}

#[tauri::command]
pub async fn queue_next_task(
    app: tauri::AppHandle,
    directory: PathBuf,
    run: String,
    request: String,
) -> Result<String, String> {
    let project = workspaces::project_root(&directory).await?;
    let db = tasks::path(&app.config().identifier)?;
    queue_after(&db, &workspaces::store(&app)?, &project, &run, &request).await
}

async fn queue_after(
    db: &Path,
    store: &Path,
    project: &Path,
    run: &str,
    request: &str,
) -> Result<String, String> {
    let (worker, template): (String, Option<String>) = tasks::ready(db)?
        .query_row(
            "SELECT q.worker,q.template FROM run_queue q JOIN runs r ON r.id=q.run_id
         WHERE r.project=? AND q.run_id=?",
            params![project.to_str().ok_or(ERROR)?, run],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .map_err(|_| STALE)?;
    let template = template.ok_or("请从新建任务开始自由对话")?;
    let template = serde_json::from_str(&template).map_err(|_| ERROR)?;
    insert(db, store, project, request, &worker, Some(&template)).await
}

#[cfg(all(test, any(target_os = "macos", target_os = "linux")))]
mod tests {
    use super::*;
    use std::{fs, os::unix::fs::PermissionsExt, process::Command};

    #[tokio::test]
    async fn workspace_runs_and_queued_followups_pin_their_own_files() {
        let tmp = tempfile::tempdir().unwrap();
        let repo = tmp.path().join("repo");
        let store = tmp.path().join("trees");
        let db = tmp.path().join("tasks.db");
        fs::create_dir(&repo).unwrap();
        for args in [
            vec!["init", "-q"],
            vec![
                "-c",
                "user.name=Loom",
                "-c",
                "user.email=fixture@localhost",
                "-c",
                "commit.gpgsign=false",
                "commit",
                "--allow-empty",
                "-qm",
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
        tasks::migrate(&db).unwrap();
        let ws = workspaces::create_named(&repo, &store, Uuid::new_v4())
            .await
            .unwrap();
        let source = ws.path.join("draft.txt");
        fs::write(&source, "first version").unwrap();
        let template = crate::flow::templates::built_in().unwrap();
        let first = insert(
            &db,
            &store,
            &ws.path,
            "test workspace",
            "codex",
            Some(&template),
        )
        .await
        .unwrap();
        fs::write(&source, "second version").unwrap();
        assert!(queue_after(&db, &store, &repo, &first, "wrong scope")
            .await
            .is_err());
        let second = queue_after(&db, &store, &ws.path, &first, "follow up")
            .await
            .unwrap();
        fs::write(&source, "later edits").unwrap();
        for (id, expected) in [(first, "first version"), (second, "second version")] {
            let worker = workspaces::create_worker(&ws.path, &store, Uuid::new_v4(), &id)
                .await
                .unwrap();
            assert_eq!(
                fs::read_to_string(worker.path.join("draft.txt")).unwrap(),
                expected
            );
        }
        assert_eq!(fs::read_to_string(source).unwrap(), "later edits");
        assert!(!repo.join("draft.txt").exists());
    }

    #[test]
    fn removing_a_run_hides_it_and_cancels_unfinished_work() {
        let tmp = tempfile::tempdir().unwrap();
        let db = tmp.path().join("tasks.db");
        let project = tmp.path().join("repo");
        tasks::migrate(&db).unwrap();
        let conn = tasks::ready(&db).unwrap();
        let root = project.to_str().unwrap();
        for (id, phase) in [("live", "running"), ("done", "succeeded")] {
            conn.execute(
                "INSERT INTO runs(id,project,title) VALUES(?1,?2,?1)",
                params![id, root],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO run_queue(run_id,phase,request,worker) VALUES(?1,?2,'r','codex')",
                params![id, phase],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO tasks(run_id,step_key,prompt,ordinal) VALUES(?1,'s','p',0)",
                [id],
            )
            .unwrap();
        }
        assert_eq!(remove(&db, &tmp.path().join("other"), "live"), Err(STALE));
        remove(&db, &project, "live").unwrap();
        remove(&db, &project, "done").unwrap();
        assert_eq!(remove(&db, &project, "done"), Err(STALE));
        let listed: i64 = conn
            .query_row(
                "SELECT count(*) FROM runs WHERE deleted_at IS NULL",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(listed, 0);
        let state = |id: &str| {
            conn.query_row(
            "SELECT q.phase, t.status FROM run_queue q JOIN tasks t USING(run_id) WHERE run_id=?1", [id],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))).unwrap()
        };
        assert_eq!(state("live"), ("cancelling".into(), "cancelled".into()));
        assert_eq!(state("done"), ("succeeded".into(), "pending".into()));
    }

    async fn wait_for(mut condition: impl FnMut() -> bool) {
        tokio::time::timeout(Duration::from_secs(12), async {
            while !condition() {
                tokio::time::sleep(Duration::from_millis(25)).await;
            }
        })
        .await
        .expect("timed out waiting for queue fixture");
    }

    #[tokio::test]
    async fn control_pipeline_and_release_independent_task() {
        const BIN: &str = "LOOM_QUEUE_TEST_BIN";
        let Ok(bin) = std::env::var(BIN) else {
            let bin = tempfile::tempdir().unwrap();
            let script = r#"#!/bin/sh
set -eu
root="$LOOM_QUEUE_TEST_BIN"
case "${0##*/}" in
  agy) input="$*"; stage=test ;;
  claude) input=$(cat); if test -f actual.txt; then stage=accept; else stage=plan; fi ;;
  codex) input=$(cat); stage=dev
    case "$*" in *--output-schema*)
      while test "$1" != "--output-last-message"; do shift; done
      answer="$2"; stage=planner ;;
    esac ;;
esac
case "$input" in *SECOND_TASK*) name=second ;; *FREE_TASK*) name=free ;; *) name=first ;; esac
prefix="$root/$name-$stage"
printf '%s\n' "$input" > "$prefix.input"
while test ! -f "$prefix.allow"; do printf x >> "$prefix.ticks"; sleep 0.025; done
case "$stage" in
  planner) printf '%s\n' '{"question":"需要哪个平台？","steps":[]}' > "$answer" ;;
  plan) printf '%s\n' '{"type":"result","subtype":"success","result":"plan document\nPLAN_READY"}' ;;
  dev) test -f .loom-handoff-*/plan.md
       echo done > actual.txt
       printf '%s\n' '{"type":"thread.started","thread_id":"c8a8ff09-b02c-4d88-b095-b2436720da9e"}' '{"type":"item.completed","item":{"type":"agent_message","text":"implementation\nIMPLEMENTED"}}' '{"type":"turn.completed"}' ;;
  test) test -f actual.txt; test -f .loom-handoff-*/implementation.md
        printf '%s\n' '{"event":"result","result":{"status":"SUCCESS","structured_output":{"reply":"tests passed\nTESTS_PASSED"}}}' ;;
  accept) test -f .loom-handoff-*/tests.md
          printf '%s\n' '{"type":"result","subtype":"success","result":"accepted\nACCEPTED"}' ;;
esac
"#;
            for name in ["claude", "codex", "agy"] {
                let file = bin.path().join(name);
                fs::write(&file, script).unwrap();
                fs::set_permissions(file, fs::Permissions::from_mode(0o755)).unwrap();
            }
            let result = Command::new(std::env::current_exe().unwrap())
                .args([
                    "--exact",
                    // Derived from the module so the child still selects this test after a move.
                    &format!(
                        "{}::control_pipeline_and_release_independent_task",
                        module_path!().split_once("::").unwrap().1
                    ),
                    "--nocapture",
                ])
                .env(BIN, bin.path())
                .env("PATH", format!("{}:/usr/bin:/bin", bin.path().display()))
                .env_remove("SHELL")
                .output()
                .unwrap();
            assert!(
                result.status.success(),
                "{}",
                String::from_utf8_lossy(&result.stderr)
            );
            return;
        };
        let bin = PathBuf::from(bin);
        let tmp = tempfile::tempdir().unwrap();
        let db = tmp.path().join("tasks.sqlite3");
        let store = tmp.path().join("trees");
        let repo = tmp.path().join("repo");
        fs::create_dir(&repo).unwrap();
        for args in [
            vec!["init", "-q"],
            vec![
                "-c",
                "user.name=Fixture",
                "-c",
                "user.email=fixture@localhost",
                "-c",
                "commit.gpgsign=false",
                "commit",
                "--allow-empty",
                "-qm",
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
        tasks::migrate(&db).unwrap();
        let template = crate::flow::templates::built_in().unwrap();
        let first = insert(&db, &store, &repo, "FIRST_TASK", "codex", Some(&template))
            .await
            .unwrap();
        let second = queue_after(&db, &store, &repo, &first, "SECOND_TASK")
            .await
            .unwrap();
        let free = insert(&db, &store, &repo, "FREE_TASK", "codex", None)
            .await
            .unwrap();
        assert!(queue_after(&db, &store, &repo, &free, "follow-up")
            .await
            .is_err());
        let state = |id: &str| status(&tasks::ready(&db).unwrap(), id).unwrap().unwrap();
        let action = |id: &str, verb: &str| update(&db, &repo, id, verb, "").unwrap();
        let start_head = || {
            let (db, store, repo, id) = (db.clone(), store.clone(), repo.clone(), first.clone());
            tokio::spawn(async move { drive_head(&db, &store, &repo, &id).await.unwrap() })
        };

        action(&first, "pause");
        assert!(heads(&db).unwrap().is_empty());
        assert_eq!(state(&second).phase, "queued");
        action(&first, "resume");
        let mut job = start_head();
        for stage in ["plan", "dev", "test", "accept"] {
            let ticks = bin.join(format!("first-{stage}.ticks"));
            let size = || fs::metadata(&ticks).map_or(0, |m| m.len());
            wait_for(|| size() > 0).await;
            action(&first, "pause");
            tokio::time::sleep(Duration::from_millis(320)).await;
            let frozen = size();
            tokio::time::sleep(Duration::from_millis(180)).await;
            assert_eq!(size(), frozen, "{stage} kept working after pause");
            assert_eq!(state(&second).phase, "queued");
            assert!(!bin.join("second-plan.input").exists());
            if stage == "dev" {
                update(&db, &repo, &first, "guide", "CURRENT_ONLY").unwrap();
            }
            if stage == "test" {
                // Simulate the dispatcher going away while a native worker is suspended.
                job.abort();
                let _ = job.await;
                assert!(state(&first).paused);
                job = start_head();
            }
            action(&first, "resume");
            wait_for(|| size() > frozen).await;
            if stage == "dev" {
                assert!(fs::read_to_string(bin.join("first-dev.input"))
                    .unwrap()
                    .contains("CURRENT_ONLY"));
            }
            fs::write(bin.join(format!("first-{stage}.allow")), "").unwrap();
        }
        job.await.unwrap();
        assert_eq!(state(&first).phase, "succeeded");
        assert_eq!(heads(&db).unwrap()[0].0, second);
        let listener = tokio::spawn(listen(db.clone(), store));
        let second_input = bin.join("second-plan.input");
        wait_for(|| second_input.exists()).await;
        assert!(!fs::read_to_string(&second_input)
            .unwrap()
            .contains("CURRENT_ONLY"));
        action(&second, "cancel");
        wait_for(|| state(&second).phase == "cancelled").await;
        assert!(tasks::load_steps(&tasks::ready(&db).unwrap(), &second)
            .unwrap()
            .iter()
            .all(|s| s.state == "cancelled"));
        let planner = bin.join("free-planner.ticks");
        wait_for(|| planner.exists()).await;
        action(&free, "pause");
        fs::write(bin.join("free-planner.allow"), "").unwrap();
        tokio::time::sleep(Duration::from_millis(250)).await;
        assert_eq!(state(&free).phase, "planning");
        action(&free, "resume");
        wait_for(|| state(&free).phase == "question").await;
        update(&db, &repo, &free, "guide", "macOS").unwrap();
        wait_for(|| {
            fs::read_to_string(bin.join("free-planner.input"))
                .unwrap_or_default()
                .contains("macOS")
        })
        .await;
        action(&free, "cancel");
        wait_for(|| state(&free).phase == "cancelled").await;
        listener.abort();
    }
}
