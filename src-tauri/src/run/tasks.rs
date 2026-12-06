use crate::db::DB_ERROR;
#[cfg(test)]
pub(crate) use crate::db::migrate;
pub(crate) use crate::db::{path, ready};
use rusqlite::{params, Connection, TransactionBehavior};
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    path::PathBuf,
};
#[cfg(test)]
use uuid::Uuid;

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

fn parse_routes(routes_raw: &str) -> Vec<String> {
    serde_json::from_str::<serde_json::Map<String, serde_json::Value>>(routes_raw)
        .map(|m| m.into_iter().map(|(k, _)| k).collect())
        .unwrap_or_default()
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
                events: vec![],
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    if runs.is_empty() {
        return Ok(runs);
    }
    let index_by_id: HashMap<String, usize> = runs
        .iter()
        .enumerate()
        .map(|(i, run)| (run.id.clone(), i))
        .collect();

    // Batch-load planned steps for all active runs in one query.
    {
        let mut plan = tx.prepare(
            "SELECT q.run_id, json_extract(step.value,'$.key'), json_extract(step.value,'$.agent')
             FROM runs r
             JOIN run_queue q ON q.run_id=r.id
             JOIN json_each(CASE WHEN json_valid(q.template) THEN q.template END,'$.steps') step
             WHERE r.project=?1 AND r.deleted_at IS NULL
             ORDER BY q.run_id, step.key",
        )?;
        let mut planned = plan.query([project])?;
        while let Some(row) = planned.next()? {
            let run_id: String = row.get(0)?;
            if let Some(&idx) = index_by_id.get(&run_id) {
                let key: String = row.get(1)?;
                let agent = row
                    .get::<_, Option<String>>(2)?
                    .unwrap_or_else(crate::agent::providers::default_agent);
                runs[idx].planned_agents.insert(key.clone(), agent);
                runs[idx].planned_steps.push(key);
            }
        }
    }

    // Batch-load delivery files for all runs in one query.
    {
        let mut files = tx.prepare(
            "SELECT s.run_id, s.step_key, coalesce(f.filename,s.artifact)
             FROM runs r
             JOIN subscription_steps s ON s.run_id=r.id
             LEFT JOIN step_delivery_files f USING(run_id,step_key)
             WHERE r.project=?1 AND r.deleted_at IS NULL
             ORDER BY s.run_id, s.step_key, f.position",
        )?;
        let mut rows = files.query([project])?;
        while let Some(row) = rows.next()? {
            let run_id: String = row.get(0)?;
            if let Some(&idx) = index_by_id.get(&run_id) {
                let path: String = row.get(2)?;
                runs[idx]
                    .delivery_files
                    .entry(row.get(1)?)
                    .or_default()
                    .push(path.rsplit('/').next().unwrap_or(&path).to_owned());
            }
        }
    }

    // Batch-load all task dependencies across runs in one query.
    let mut deps_map: HashMap<(String, String), Vec<String>> = HashMap::new();
    {
        let mut deps = tx.prepare(
            "SELECT d.run_id, d.step_key, d.needs
             FROM runs r
             JOIN task_dependencies d ON d.run_id=r.id
             WHERE r.project=?1 AND r.deleted_at IS NULL
             ORDER BY d.run_id, d.step_key, d.needs",
        )?;
        let mut rows = deps.query([project])?;
        while let Some(row) = rows.next()? {
            deps_map
                .entry((row.get(0)?, row.get(1)?))
                .or_default()
                .push(row.get(2)?);
        }
    }

    // Batch-load all tasks across runs in one query.
    {
        let mut tasks = tx.prepare(
            "SELECT t.run_id, t.step_key,
                CASE WHEN e.topic GLOB 'flow.replaced.return.*' THEN 'returned'
                     WHEN e.topic IS NOT NULL THEN 'superseded'
                     ELSE t.dispatch_state END,
                t.prompt, t.result, d.workspace_id, t.agent, t.requires_approval,
                t.model, t.effort, d.rowid, t.step_kind, t.parent_key, t.output_json, t.routes_json
             FROM runs r
             JOIN dispatchable_tasks t ON t.run_id=r.id
             LEFT JOIN worker_dispatches d USING(run_id,step_key)
             LEFT JOIN subscription_events e ON e.run_id=t.run_id AND e.target_step=t.step_key AND e.topic GLOB 'flow.replaced.*'
             WHERE r.project=?1 AND r.deleted_at IS NULL
             ORDER BY t.run_id, t.ordinal",
        )?;
        let mut rows = tasks.query([project])?;
        while let Some(r) = rows.next()? {
            let run_id: String = r.get(0)?;
            if let Some(&idx) = index_by_id.get(&run_id) {
                let key: String = r.get(1)?;
                let routes_raw: String = r.get(14)?;
                let needs = deps_map.remove(&(run_id, key.clone())).unwrap_or_default();
                runs[idx].tasks.push(Task {
                    key,
                    state: r.get(2)?,
                    prompt: r.get(3)?,
                    needs,
                    result: r.get(4)?,
                    workspace: r.get(5)?,
                    agent: r.get(6)?,
                    requires_approval: r.get(7)?,
                    model: r.get(8)?,
                    effort: r.get(9)?,
                    dispatch_order: r.get(10)?,
                    original_step: None,
                    step_kind: r.get(11)?,
                    parent_key: r.get(12)?,
                    output_json: r.get(13)?,
                    routes: parse_routes(&routes_raw),
                });
            }
        }
    }

    for run in &mut runs {
        run.control = crate::run::run_queue::status(&tx, &run.id)?;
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
        run.events = crate::flow::subscription::history(&tx, &run.id)?;
    }
    Ok(runs)
}

pub(crate) fn load_steps(conn: &Connection, run: &str) -> rusqlite::Result<Vec<Task>> {
    let mut deps_map: HashMap<String, Vec<String>> = HashMap::new();
    {
        let mut deps = conn.prepare(
            "SELECT step_key, needs FROM task_dependencies WHERE run_id=?1 ORDER BY step_key, needs",
        )?;
        let mut rows = deps.query([run])?;
        while let Some(row) = rows.next()? {
            deps_map
                .entry(row.get(0)?)
                .or_default()
                .push(row.get(1)?);
        }
    }
    let mut tasks = conn.prepare(
        "SELECT t.step_key,CASE WHEN e.topic GLOB 'flow.replaced.return.*' THEN 'returned'
            WHEN e.topic IS NOT NULL THEN 'superseded' ELSE t.dispatch_state END,
            t.prompt,t.result,d.workspace_id,t.agent,t.requires_approval,t.model,t.effort,d.rowid,
            t.step_kind,t.parent_key,t.output_json,t.routes_json FROM dispatchable_tasks t
         LEFT JOIN worker_dispatches d USING(run_id,step_key)
         LEFT JOIN subscription_events e ON e.run_id=t.run_id AND e.target_step=t.step_key AND e.topic GLOB 'flow.replaced.*'
         WHERE t.run_id=?1 ORDER BY t.ordinal",
    )?;
    let result = tasks
        .query_map([run], |r| {
            let key: String = r.get(0)?;
            let routes_raw: String = r.get(13)?;
            let needs = deps_map.remove(&key).unwrap_or_default();
            Ok(Task {
                key,
                state: r.get(1)?,
                prompt: r.get(2)?,
                needs,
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
                routes: parse_routes(&routes_raw),
            })
        })?
        .collect();
    result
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
    let project = root.to_str().ok_or("仓库路径编码不受支持")?.to_owned();
    let db_path = path(&app.config().identifier)?;
    crate::db::run_blocking(move || load(&mut ready(&db_path)?, &project).map_err(|_| DB_ERROR))
        .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{connect, SCHEMA};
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
        let spec = crate::flow::protocol::parse_v2(
            r#"
version: 2
name: 测试流程
steps:
  - key: 方案
    kind: agent
    agent: claude
    read_only: true
    prompt: 出方案
  - key: 开发
    kind: agent
    agent: codex
    needs: [方案]
    prompt: 写代码
  - key: 测试
    kind: agent
    agent: antigravity
    needs: [开发]
    prompt: 跑测试
    routes:
      TESTS_PASSED: { action: next }
      TESTS_FAILED: { action: return, target: 开发, max: 2, code_base: keep }
  - key: 验收
    kind: agent
    agent: claude
    needs: [测试]
    read_only: true
    prompt: 做验收
"#,
        )
        .unwrap();
        conn.execute(
            "INSERT INTO run_queue(run_id,request,worker,template) VALUES('r','检查','codex',?)",
            [serde_json::to_string(&spec).unwrap()],
        )
        .unwrap();
        let queued = load(&mut conn, "repo").unwrap().pop().unwrap();
        assert_eq!(queued.planned_steps, ["方案", "开发", "测试", "验收"]);
        assert_eq!(queued.planned_agents["方案"], "claude");
        assert!(queued.tasks.is_empty());

        let tx = conn.transaction().unwrap();
        crate::flow::expand::write_flow_steps(&tx, "r", &spec, "检查", 0).unwrap();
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
        crate::flow::rework::route_dynamic(
            &tx,
            "r",
            "测试",
            "TESTS_FAILED",
            "请修订",
            crate::flow::contract::CodeBaseChoice::Keep,
        )
        .unwrap();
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
