use rusqlite::{params, Connection, OpenFlags, TransactionBehavior};
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    time::Duration,
};
#[cfg(test)]
use uuid::Uuid;

const SCHEMA: &[&str] = &[
    include_str!("../../migrations/0001_orchestration_tasks.sql"),
    include_str!("../../migrations/0002_worker_dispatches.sql"),
    include_str!("../../migrations/0003_flow_changes.sql"),
    include_str!("../../migrations/0004_step_agent.sql"),
    include_str!("../../migrations/0005_workbench_settings.sql"),
    include_str!("../../migrations/0006_step_approvals.sql"),
    include_str!("../../migrations/0007_subscription_events.sql"),
    include_str!("../../migrations/0008_subscription_steps.sql"),
    include_str!("../../migrations/0009_run_queue.sql"),
    include_str!("../../migrations/0010_step_timeout.sql"),
    include_str!("../../migrations/0011_run_deleted_at.sql"),
    include_str!("../../migrations/0012_step_tuning.sql"),
    include_str!("../../migrations/0013_processes.sql"),
    include_str!("../../migrations/0014_trace_spans.sql"),
    include_str!("../../migrations/0015_delivery_files.sql"),
    include_str!("../../migrations/0016_dynamic_orchestration.sql"),
];
const DB_ERROR: &str = "无法读写本地任务数据库";
const MIGRATE: &str = "请先在工作台目录执行 pnpm db:migrate 初始化或更新任务存储";

pub(crate) fn path(identifier: &str) -> Result<PathBuf, &'static str> {
    let dir = dirs::data_dir().ok_or("无法确定应用数据目录")?;
    Ok(dir.join(identifier).join("tasks.sqlite3"))
}

fn connect(path: &Path, create: bool) -> Result<Connection, &'static str> {
    let mut flags = OpenFlags::SQLITE_OPEN_READ_WRITE;
    if create {
        flags |= OpenFlags::SQLITE_OPEN_CREATE;
    }
    let conn = Connection::open_with_flags(path, flags).map_err(|_| {
        if !path.exists() {
            MIGRATE
        } else {
            DB_ERROR
        }
    })?;
    conn.busy_timeout(Duration::from_secs(3))
        .map_err(|_| DB_ERROR)?;
    conn.pragma_update(None, "foreign_keys", true)
        .map_err(|_| DB_ERROR)?;
    conn.pragma_update(None, "synchronous", "NORMAL")
        .map_err(|_| DB_ERROR)?;
    Ok(conn)
}

pub(crate) fn migrate(path: &Path) -> Result<(), &'static str> {
    std::fs::create_dir_all(path.parent().ok_or(DB_ERROR)?).map_err(|_| DB_ERROR)?;
    let mut conn = connect(path, true)?;
    conn.pragma_update(None, "journal_mode", "WAL")
        .map_err(|_| DB_ERROR)?;
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|_| DB_ERROR)?;
    let version: usize = tx
        .pragma_query_value(None, "user_version", |row| row.get(0))
        .map_err(|_| DB_ERROR)?;
    if version > SCHEMA.len() {
        return Err("数据库版本高于当前应用版本");
    }
    for (index, sql) in SCHEMA.iter().enumerate().skip(version) {
        tx.execute_batch(sql).map_err(|_| "任务存储迁移失败")?;
        tx.pragma_update(None, "user_version", index + 1)
            .map_err(|_| DB_ERROR)?;
    }
    tx.commit().map_err(|_| DB_ERROR)
}

pub(crate) fn ready(path: &Path) -> Result<Connection, &'static str> {
    let conn = connect(path, false)?;
    let version: usize = conn
        .pragma_query_value(None, "user_version", |row| row.get(0))
        .map_err(|_| DB_ERROR)?;
    if version != SCHEMA.len() {
        return Err(MIGRATE);
    }
    Ok(conn)
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Step {
    #[serde(default)]
    pub requires_approval: bool,
    #[serde(default = "crate::agent::providers::default_agent")]
    pub agent: String,
    // Empty keeps the CLI's own configured model and effort.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub effort: Option<String>,
    pub key: String,
    pub prompt: String,
    #[serde(default)]
    pub needs: Vec<String>,
}

pub(crate) fn validate(steps: &[Step]) -> Result<(), &'static str> {
    for step in steps {
        crate::agent::providers::Tuning::new(step.model.clone(), step.effort.clone())?;
    }
    if steps.is_empty() || steps.len() > 256 {
        return Err("每次运行需要 1 到 256 个步骤");
    }
    let keys: HashSet<_> = steps.iter().map(|s| s.key.as_str()).collect();
    if keys.len() != steps.len() {
        return Err("步骤标识重复");
    }
    for step in steps {
        if step.key.trim().is_empty()
            || step.key.len() > 128
            || step.prompt.trim().is_empty()
            || step.prompt.len() > 24_000
        {
            return Err("步骤标识或指令无效");
        }
        if crate::agent::providers::command(&step.agent).is_none() {
            return Err("该 Agent 尚无 worker 适配器");
        }
        let mut unique = HashSet::new();
        if !step
            .needs
            .iter()
            .all(|dep| keys.contains(dep.as_str()) && unique.insert(dep))
        {
            return Err("前置步骤不存在或重复");
        }
    }
    let mut resolved = HashSet::new();
    while resolved.len() < steps.len() {
        let previous = resolved.len();
        for step in steps {
            if step.needs.iter().all(|dep| resolved.contains(dep.as_str())) {
                resolved.insert(step.key.as_str());
            }
        }
        if resolved.len() == previous {
            return Err("步骤之间存在循环依赖");
        }
    }
    Ok(())
}

#[cfg(test)]
pub(crate) fn insert_run(
    conn: &mut Connection,
    project: &str,
    title: &str,
    steps: &[Step],
) -> Result<String, &'static str> {
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|_| DB_ERROR)?;
    let id = write_run(&tx, project, title, steps)?;
    tx.commit().map_err(|_| DB_ERROR)?;
    Ok(id)
}

#[cfg(test)]
pub(crate) fn write_run(
    tx: &rusqlite::Transaction<'_>,
    project: &str,
    title: &str,
    steps: &[Step],
) -> Result<String, &'static str> {
    validate(steps)?;
    if title.trim().is_empty() || title.len() > 24_000 {
        return Err("运行名称无效");
    }
    let id = Uuid::new_v4().to_string();
    tx.execute(
        "INSERT INTO runs(id,project,title) VALUES (?1,?2,?3)",
        params![id, project, title],
    )
    .map_err(|_| DB_ERROR)?;
    write_steps(tx, &id, steps, 0)?;
    Ok(id)
}

pub(crate) fn write_steps(
    tx: &Connection,
    id: &str,
    steps: &[Step],
    first: usize,
) -> Result<(), &'static str> {
    for (pos, step) in steps.iter().enumerate() {
        tx.execute(
            "INSERT INTO tasks(run_id,step_key,prompt,ordinal,agent,requires_approval,model,effort) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
            params![id, step.key, step.prompt, first + pos, step.agent, step.requires_approval, step.model, step.effort],
        )
        .map_err(|_| DB_ERROR)?;
    }
    for step in steps {
        for dep in &step.needs {
            tx.execute(
                "INSERT INTO task_dependencies(run_id,step_key,needs) VALUES (?1,?2,?3)",
                params![id, step.key, dep],
            )
            .map_err(|_| DB_ERROR)?;
        }
    }
    Ok(())
}

#[derive(Serialize)]
pub struct Run {
    id: String,
    title: String,
    created_at: i64,
    planned_steps: Vec<String>,
    planned_agents: HashMap<String, String>,
    delivery_files: HashMap<String, Vec<String>>,
    control: Option<crate::run::run_queue::Status>,
    tasks: Vec<Task>,
    change: Option<crate::run::proposals::Change>,
    events: Vec<crate::flow::subscription::Event>,
}
#[derive(Serialize)]
pub struct Task {
    dispatch_order: Option<i64>,
    original_step: Option<String>,
    pub(crate) requires_approval: bool,
    pub(crate) agent: String,
    pub(crate) model: Option<String>,
    pub(crate) effort: Option<String>,
    pub(crate) key: String,
    pub(crate) state: String,
    pub(crate) prompt: String,
    pub(crate) needs: Vec<String>,
    pub(crate) result: Option<String>,
    pub(crate) workspace: Option<String>,
    pub(crate) step_kind: String,
    pub(crate) parent_key: Option<String>,
    pub(crate) output_json: Option<String>,
    pub(crate) routes: Vec<String>,
}

fn load(conn: &mut Connection, project: &str) -> rusqlite::Result<Vec<Run>> {
    let tx = conn.transaction()?;
    let mut stmt = tx.prepare(
        "SELECT id, title, created_at FROM runs WHERE project=?1 AND deleted_at IS NULL ORDER BY created_at DESC, rowid DESC",
    )?;
    let mut runs = stmt
        .query_map([project], |r| {
            Ok(Run {
                id: r.get(0)?,
                title: r.get(1)?,
                created_at: r.get(2)?,
                control: None,
                tasks: vec![],
                planned_steps: vec![],
                planned_agents: HashMap::new(),
                delivery_files: HashMap::new(),
                change: None,
                events: vec![],
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    let mut plan = tx.prepare(
        "SELECT json_extract(step.value,'$.key'),json_extract(step.value,'$.agent') FROM run_queue q,
         json_each(CASE WHEN json_valid(q.template) THEN q.template END,'$.steps') step
         WHERE q.run_id=?1 ORDER BY step.key",
    )?;
    let mut files = tx.prepare(
        "SELECT s.step_key,coalesce(f.filename,s.artifact) FROM subscription_steps s
         LEFT JOIN step_delivery_files f USING(run_id,step_key)
         WHERE s.run_id=?1 ORDER BY s.step_key,f.position",
    )?;
    for run in &mut runs {
        let mut planned = plan.query([&run.id])?;
        while let Some(row) = planned.next()? {
            let key: String = row.get(0)?;
            let agent = row
                .get::<_, Option<String>>(1)?
                .unwrap_or_else(crate::agent::providers::default_agent);
            run.planned_agents.insert(key.clone(), agent);
            run.planned_steps.push(key);
        }
        let mut rows = files.query([&run.id])?;
        while let Some(row) = rows.next()? {
            let path: String = row.get(1)?;
            run.delivery_files
                .entry(row.get(0)?)
                .or_default()
                .push(path.rsplit('/').next().unwrap_or(&path).to_owned());
        }
        run.control = crate::run::run_queue::status(&tx, &run.id)?;
        run.tasks = load_steps(&tx, &run.id)?;
        if run
            .tasks
            .iter()
            .any(|t| crate::flow::rework::historical(&t.state))
        {
            let origins = crate::flow::rework::origins(&tx, &run.id)?;
            let positions: std::collections::HashMap<_, _> = run
                .tasks
                .iter()
                .enumerate()
                .map(|(i, t)| (t.key.clone(), i))
                .collect();
            for task in &mut run.tasks {
                task.original_step = origins.get(&task.key).cloned();
            }
            run.tasks.sort_by_key(|t| {
                if crate::flow::rework::historical(&t.state) {
                    positions[&t.key]
                } else {
                    positions[origins.get(&t.key).unwrap_or(&t.key)]
                }
            });
        }
        run.change = crate::run::proposals::latest(&tx, &run.id)?;
        run.events = crate::flow::subscription::history(&tx, &run.id)?;
    }
    Ok(runs)
}

pub(crate) fn load_steps(conn: &Connection, run: &str) -> rusqlite::Result<Vec<Task>> {
    let mut output = Vec::new();
    let mut tasks = conn.prepare(
        "SELECT t.step_key,CASE WHEN e.topic GLOB 'flow.replaced.return.*' THEN 'returned'
            WHEN e.topic IS NOT NULL THEN 'superseded' ELSE t.dispatch_state END,
            t.prompt,t.result,d.workspace_id,t.agent,t.requires_approval,t.model,t.effort,d.rowid,
            t.step_kind,t.parent_key,t.output_json,t.routes_json FROM dispatchable_tasks t
         LEFT JOIN worker_dispatches d USING(run_id,step_key)
         LEFT JOIN subscription_events e ON e.run_id=t.run_id AND e.target_step=t.step_key AND e.topic GLOB 'flow.replaced.*'
         WHERE t.run_id=?1 ORDER BY t.ordinal",
    )?;
    let mut deps = conn.prepare(
        "SELECT needs FROM task_dependencies WHERE run_id=?1 AND step_key=?2 ORDER BY needs",
    )?;
    for row in tasks.query_map([run], |r| {
        let routes_raw: String = r.get(13)?;
        let routes = serde_json::from_str::<serde_json::Map<String, serde_json::Value>>(&routes_raw)
            .map(|m| m.into_iter().map(|(k, _)| k).collect())
            .unwrap_or_default();
        Ok(Task {
            key: r.get(0)?,
            state: r.get(1)?,
            prompt: r.get(2)?,
            needs: vec![],
            result: r.get(3)?,
            workspace: r.get(4)?,
            agent: r.get(5)?,
            requires_approval: r.get(6)?,
            model: r.get(7)?,
            effort: r.get(8)?,
            dispatch_order: r.get(9)?,
            original_step: None,
            step_kind: r.get(10)?,
            parent_key: r.get(11)?,
            output_json: r.get(12)?,
            routes,
        })
    })? {
        let mut task = row?;
        task.needs = deps
            .query_map(params![run, task.key], |r| r.get(0))?
            .collect::<Result<_, _>>()?;
        output.push(task);
    }
    Ok(output)
}

fn decide(
    conn: &mut Connection,
    project: &str,
    run: &str,
    key: &str,
    allow: bool,
) -> Result<(), &'static str> {
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|_| DB_ERROR)?;
    let ready:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM dispatchable_tasks t JOIN runs r ON r.id=t.run_id WHERE r.project=?1 AND r.id=?2 AND t.step_key=?3 AND t.dispatch_state='awaiting_approval')",params![project,run,key],|r|r.get(0)).map_err(|_|DB_ERROR)?;
    if !ready
        || crate::run::proposals::held(&tx, run).map_err(|_| DB_ERROR)?
        || crate::run::run_queue::status(&tx, run)
            .map_err(|_| DB_ERROR)?
            .is_some_and(|s| s.paused || s.phase != "running")
    {
        return Err("步骤状态已变化，请刷新后确认");
    }
    if allow {
        tx.execute(
            "UPDATE tasks SET approved=1 WHERE run_id=?1 AND step_key=?2",
            params![run, key],
        )
        .map_err(|_| DB_ERROR)?;
    } else {
        tx.execute("WITH RECURSIVE stopped(key) AS (SELECT ?2 UNION SELECT d.step_key FROM task_dependencies d JOIN stopped ON d.needs=stopped.key WHERE d.run_id=?1) UPDATE tasks SET status='cancelled',result='步骤未获放行，或依赖的步骤已取消' WHERE run_id=?1 AND status='pending' AND step_key IN (SELECT key FROM stopped)",params![run,key]).map_err(|_|DB_ERROR)?;
    }
    let (name, note) = if allow {
        ("放行", "用户放行")
    } else {
        ("拒绝放行", "用户拒绝，该步骤及其下游已取消")
    };
    crate::run::trace::keep(
        &tx,
        run,
        crate::run::trace::Span::schedule(Some(key), name, allow, note),
    );
    tx.commit().map_err(|_| DB_ERROR)
}

#[tauri::command]
pub async fn decide_step(
    app: tauri::AppHandle,
    directory: PathBuf,
    run: String,
    key: String,
    allow: bool,
) -> Result<(), &'static str> {
    let root = crate::workspace::workspaces::project_root(&directory).await?;
    let db = path(&app.config().identifier)?;
    decide(
        &mut ready(&db)?,
        root.to_str().ok_or(DB_ERROR)?,
        &run,
        &key,
        allow,
    )?;
    crate::run::run_queue::wake();
    Ok(())
}

#[tauri::command]
pub async fn list_task_runs(
    app: tauri::AppHandle,
    directory: PathBuf,
) -> Result<Vec<Run>, &'static str> {
    let root = crate::workspace::workspaces::project_root(&directory).await?;
    load(
        &mut ready(&path(&app.config().identifier)?)?,
        root.to_str().ok_or("仓库路径编码不受支持")?,
    )
    .map_err(|_| DB_ERROR)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn step(key: &str, needs: &[&str]) -> Step {
        Step {
            requires_approval: false,
            agent: crate::agent::providers::default_agent(),
            model: None,
            effort: None,
            key: key.into(),
            prompt: format!("do {key}"),
            needs: needs.iter().map(|s| s.to_string()).collect(),
        }
    }
    #[test]
    fn sidebar_reads_the_queued_plan_and_each_dispatched_attempt() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("tasks.db");
        migrate(&path).unwrap();
        let mut conn = ready(&path).unwrap();
        conn.execute(
            "INSERT INTO runs(id,project,title) VALUES('r','repo','检查')",
            [],
        )
        .unwrap();
        let template = crate::flow::templates::built_in().unwrap();
        conn.execute(
            "INSERT INTO run_queue(run_id,request,worker,template) VALUES('r','检查','codex',?)",
            [serde_json::to_string(&template).unwrap()],
        )
        .unwrap();
        let queued = load(&mut conn, "repo").unwrap().pop().unwrap();
        assert_eq!(queued.planned_steps, ["方案", "开发", "测试", "验收"]);
        assert_eq!(queued.planned_agents["方案"], "claude");
        assert!(queued.tasks.is_empty());

        let steps = template.instantiate("检查").unwrap();
        let tx = conn.transaction().unwrap();
        write_steps(&tx, "r", &steps, 0).unwrap();
        crate::flow::subscription::write_contracts(&tx, "r", &steps, &template.outputs()).unwrap();
        for key in ["方案", "开发", "测试"] {
            tx.execute("INSERT INTO worker_dispatches VALUES('r',?1,?1)", [key])
                .unwrap();
            tx.execute(
                "UPDATE tasks SET status='running' WHERE run_id='r' AND step_key=?",
                [key],
            )
            .unwrap();
            if key != "测试" {
                tx.execute(
                    "UPDATE tasks SET status='succeeded' WHERE run_id='r' AND step_key=?",
                    [key],
                )
                .unwrap();
            }
        }
        crate::flow::rework::route(&tx, "r", "测试", "LOOM_RETURN: 请修订", true, None).unwrap();
        tx.commit().unwrap();
        let run = load(&mut conn, "repo").unwrap().pop().unwrap();
        assert_eq!(run.planned_steps, queued.planned_steps);
        let by_key = |key| run.tasks.iter().find(|t| t.key == key).unwrap();
        assert!(by_key("开发").dispatch_order.unwrap() < by_key("测试").dispatch_order.unwrap());
        assert_eq!(by_key("测试").state, "returned");
        assert_eq!(
            by_key("开发 · 第 2 次").original_step.as_deref(),
            Some("开发")
        );
        assert_eq!(run.delivery_files["测试 · 第 2 次"], ["tests.md"]);
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn approval_fills_a_spare_slot_while_an_unrelated_worker_is_busy() {
        use std::{fs, os::unix::fs::PermissionsExt};
        let temp = tempfile::tempdir().unwrap();
        let project = temp.path().join("repo");
        fs::create_dir(&project).unwrap();
        let git = |args: &[&str]| {
            assert!(std::process::Command::new("git")
                .args(args)
                .current_dir(&project)
                .output()
                .unwrap()
                .status
                .success());
        };
        git(&["init", "-q"]);
        git(&[
            "-c",
            "user.name=Test",
            "-c",
            "user.email=test@example.invalid",
            "-c",
            "core.hooksPath=/dev/null",
            "-c",
            "commit.gpgsign=false",
            "commit",
            "--allow-empty",
            "-qm",
            "base",
        ]);
        let hooks = project.join(".git/hooks");
        fs::create_dir_all(&hooks).unwrap();
        git(&["config", "core.hooksPath", hooks.to_str().unwrap()]);
        let hook = hooks.join("post-checkout");
        // Keep the first checkout busy. Both hooks exit before either agent is started.
        fs::write(
            &hook,
            r#"#!/bin/sh
common=$(git rev-parse --path-format=absolute --git-common-dir) || exit 1
if mkdir "$common/entered" 2>/dev/null; then
  i=0
  while test ! -f "$common/release" && test "$i" -lt 100; do
    sleep 0.1
    i=$((i + 1))
  done
fi
exit 1
"#,
        )
        .unwrap();
        fs::set_permissions(&hook, fs::Permissions::from_mode(0o755)).unwrap();
        let path = temp.path().join("tasks.db");
        let store = temp.path().join("trees");
        migrate(&path).unwrap();
        let mut db = ready(&path).unwrap();
        let gated = Step {
            requires_approval: true,
            ..step("review", &[])
        };
        let run = insert_run(
            &mut db,
            project.to_str().unwrap(),
            "parallel",
            &[step("first", &[]), gated],
        )
        .unwrap();
        let run_flow = crate::run::scheduler::drive(&path, &project, &store, &run);
        let approve = async {
            let tick = Duration::from_millis(40);
            tokio::time::timeout(Duration::from_secs(4), async {
                while !project.join(".git/entered").exists() {
                    tokio::time::sleep(tick).await;
                }
            })
            .await
            .unwrap();
            decide(&mut db, project.to_str().unwrap(), &run, "review", true).unwrap();
            let dispatched = tokio::time::timeout(Duration::from_secs(4), async {
                while load_steps(&db, &run).unwrap()[1].state == "ready" {
                    tokio::time::sleep(tick).await;
                }
            })
            .await;
            fs::write(project.join(".git/release"), "").unwrap();
            dispatched.unwrap();
        };
        let (result, ()) = tokio::join!(run_flow, approve);
        result.unwrap();
        assert!(load_steps(&db, &run)
            .unwrap()
            .iter()
            .all(|t| t.state == "failed"));
    }
    #[test]
    fn only_a_confirmed_ready_step_can_run_and_reject_cancels_its_dependents() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("task.db");
        migrate(&path).unwrap();
        let root = dir.path().to_str().unwrap();
        let mut db = ready(&path).unwrap();
        let mut a = step("a", &[]);
        a.requires_approval = true;
        let steps = [a, step("b", &["a"]), step("c", &[])];
        let run = insert_run(&mut db, root, "one", &steps).unwrap();
        assert_eq!(load_steps(&db, &run).unwrap()[0].state, "awaiting_approval");
        assert!(
            crate::run::workers::claim_step(&path, dir.path(), &run, "a", true)
                .unwrap()
                .is_none()
        );
        assert!(crate::run::workers::claim(&path, dir.path(), &run, "a").is_err());
        assert!(decide(&mut db, "wrong", &run, "a", true).is_err());
        decide(&mut db, root, &run, "a", true).unwrap();
        assert!(crate::run::workers::claim(&path, dir.path(), &run, "a")
            .unwrap()
            .is_some());
        let other = insert_run(&mut db, root, "two", &steps).unwrap();
        decide(&mut db, root, &other, "a", false).unwrap();
        let tasks = load_steps(&db, &other).unwrap();
        assert_eq!(tasks[1].state, "cancelled");
        assert_eq!(tasks[2].state, "ready");
    }

    #[test]
    fn explicitly_migrates_old_runs_with_the_original_codex_worker() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("tasks.db");
        let db = connect(&path, true).unwrap();
        for schema in &SCHEMA[..2] {
            db.execute_batch(schema).unwrap();
        }
        db.execute_batch("PRAGMA user_version=2; INSERT INTO runs(id,project,title) VALUES ('old','repo','first'); INSERT INTO tasks(run_id,step_key,prompt,ordinal) VALUES ('old','step','original',0);").unwrap();
        drop(db);
        assert!(ready(&path).is_err());
        migrate(&path).unwrap();
        migrate(&path).unwrap();
        let runs = load(&mut ready(&path).unwrap(), "repo").unwrap();
        assert_eq!(runs[0].tasks[0].agent, "codex");
        assert_eq!(runs[0].tasks[0].prompt, "original");
        assert!(runs[0].change.is_none());
    }

    #[test]
    fn subscription_join_waits_for_both_messages_and_manual_approval() {
        use crate::flow::subscription::{subscribed_stage, write_contracts, Output};
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("tasks.db");
        migrate(&path).unwrap();
        let mut db = ready(&path).unwrap();
        let mut join = step("join", &["a", "b"]);
        join.requires_approval = true;
        let steps = [join, step("b", &[]), step("a", &[]), step("unrelated", &[])];
        let outputs: Vec<_> = (1..=steps.len())
            .map(|i| Output::default().with_defaults(i))
            .collect();
        let tx = db.transaction().unwrap();
        let run = write_run(&tx, dir.path().to_str().unwrap(), "join branches", &steps).unwrap();
        write_contracts(&tx, &run, &steps, &outputs).unwrap();
        tx.commit().unwrap();
        for key in ["a", "b"] {
            assert!(subscribed_stage(&db, &run, "join").is_err());
            let job = crate::run::workers::claim(&path, dir.path(), &run, key)
                .unwrap()
                .unwrap();
            let parent = subscribed_stage(&db, &run, key).unwrap().unwrap();
            let file = parent.save(&path, &run, key).unwrap();
            let tx = db.transaction().unwrap();
            tx.execute(
                "UPDATE tasks SET status='succeeded' WHERE run_id=?1 AND step_key=?2",
                params![run, key],
            )
            .unwrap();
            parent.publish(&tx, &run, true, Some(&file)).unwrap();
            tx.commit().unwrap();
            drop(job);
        }
        assert!(crate::run::workers::claim(&path, dir.path(), &run, "join").is_err());
        decide(&mut db, dir.path().to_str().unwrap(), &run, "join", true).unwrap();
        let _job = crate::run::workers::claim(&path, dir.path(), &run, "join")
            .unwrap()
            .unwrap();
        let stage = subscribed_stage(&db, &run, "join").unwrap().unwrap();
        let (_, files) = stage.input(&path, &run, dir.path(), "read").unwrap();
        let files = files.unwrap();
        assert_eq!(
            std::fs::read_to_string(files.path().join("step-2.md")).unwrap(),
            "b"
        );
        assert_eq!(
            std::fs::read_to_string(files.path().join("step-3.md")).unwrap(),
            "a"
        );
        assert_eq!(std::fs::read_dir(files.path()).unwrap().count(), 2);
    }

    #[test]
    fn migration_resumes_a_v7_subscription_from_its_existing_receipts() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("tasks.db");
        let conn = connect(&path, true).unwrap();
        for sql in &SCHEMA[..7] {
            conn.execute_batch(sql).unwrap();
        }
        conn.pragma_update(None, "user_version", 7).unwrap();
        // Rows are written in the v7 shape; today's insert code targets the latest schema.
        let run = "legacy".to_string();
        conn.execute_batch(
            "INSERT INTO runs(id,project,title) VALUES('legacy','repo','legacy');
             INSERT INTO tasks(run_id,step_key,prompt,ordinal) VALUES('legacy','方案','do 方案',0),('legacy','开发','do 开发',1);
             INSERT INTO task_dependencies(run_id,step_key,needs) VALUES('legacy','开发','方案');",
        )
        .unwrap();
        conn.execute("INSERT INTO subscription_events(run_id,topic,target_step) VALUES(?1,'flow.requested','方案'),(?1,'plan.ready','开发')",[&run]).unwrap();
        conn.execute(
            "UPDATE tasks SET status='running' WHERE run_id=?1 AND step_key='方案'",
            [&run],
        )
        .unwrap();
        conn.execute(
            "UPDATE tasks SET status='succeeded' WHERE run_id=?1 AND step_key='方案'",
            [&run],
        )
        .unwrap();
        drop(conn);
        migrate(&path).unwrap();
        let conn = ready(&path).unwrap();
        let dev = crate::flow::subscription::subscribed_stage(&conn, &run, "开发")
            .unwrap()
            .unwrap();
        assert_eq!(dev.output.artifact, "implementation.md");
        let keys: String = conn.query_row(
            "SELECT group_concat(i.step_key) FROM subscription_inbox i JOIN dispatchable_tasks t USING(run_id,step_key) WHERE i.run_id=?1 AND t.dispatch_state='ready'",[run],|r|r.get(0)
        ).unwrap();
        assert_eq!(keys, "开发");
    }

    #[test]
    fn durable_dependencies_enforce_order_and_isolate_runs() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("tasks.db");
        assert!(ready(&path).is_err());
        assert!(!path.exists());
        migrate(&path).unwrap();
        let mut db = ready(&path).unwrap();
        let steps = [step("review", &["implement"]), step("implement", &[])];
        let id = insert_run(&mut db, "repo", "first", &steps).unwrap();
        insert_run(&mut db, "repo", "second", &steps).unwrap();
        assert!(insert_run(
            &mut db,
            "repo",
            "invalid",
            &[step("a", &["b"]), step("b", &["a"])]
        )
        .is_err());
        let transition = |key, state| {
            db.execute(
                "UPDATE tasks SET status=?1 WHERE run_id=?2 AND step_key=?3",
                params![state, id, key],
            )
        };
        assert!(transition("review", "running").is_err());
        transition("implement", "running").unwrap();
        transition("implement", "succeeded").unwrap();
        drop(db);
        migrate(&path).unwrap();
        let mut db = ready(&path).unwrap();
        let runs = load(&mut db, "repo").unwrap();
        assert_eq!(runs.len(), 2);
        assert_eq!(runs[0].tasks[0].state, "waiting");
        assert_eq!(runs[1].tasks[0].state, "ready");
        assert_eq!(runs[1].tasks[0].needs, ["implement"]);
        assert!(load(&mut db, "other").unwrap().is_empty());
    }

    #[test]
    fn migration_enables_wal_and_dynamic_columns() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("tasks.db");
        migrate(&path).unwrap();
        let mut db = ready(&path).unwrap();
        let mode: String = db
            .pragma_query_value(None, "journal_mode", |r| r.get(0))
            .unwrap();
        assert_eq!(mode.to_ascii_lowercase(), "wal");

        let id = insert_run(&mut db, "repo", "dynamic", &[step("plan", &[])]).unwrap();
        let (kind, exec, routes, output, parent, base): (
            String,
            String,
            String,
            Option<String>,
            Option<String>,
            Option<String>,
        ) = db
            .query_row(
                "SELECT step_kind,executor_json,routes_json,output_json,parent_key,code_base_ref FROM tasks WHERE run_id=?1 AND step_key='plan'",
                [&id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)),
            )
            .unwrap();
        assert_eq!(kind, "agent");
        assert_eq!(exec, "{}");
        assert_eq!(routes, "{}");
        assert!(output.is_none());
        assert!(parent.is_none());
        assert!(base.is_none());

        assert!(db
            .execute(
                "UPDATE tasks SET step_kind='invalid' WHERE run_id=?1 AND step_key='plan'",
                [&id],
            )
            .is_err());
        db.execute(
            "UPDATE tasks SET step_kind='human',parent_key='root',code_base_ref='refs/ifor-workbench/step-bases/1' WHERE run_id=?1 AND step_key='plan'",
            [&id],
        )
        .unwrap();
    }
}
