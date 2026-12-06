use crate::{
    agent::providers,
    flow::subscription,
    run::proposals,
    run::tasks,
    run::trace::{self, Span},
    workspace::workspaces,
};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use std::{
    fs::{File, OpenOptions},
    path::Path,
};

use uuid::Uuid;

const STORE_ERROR: &str = "无法记录 worker 派发状态";

pub(crate) struct Job {
    pub(crate) agent: String,
    pub(crate) tuning: providers::Tuning,
    pub(crate) id: Uuid,
    pub(crate) prompt: String,
    subscription: Option<subscription::Stage>,
    pub(crate) restored: bool,
    pub(crate) limit: std::time::Duration,
    pub(crate) step_kind: String,
    pub(crate) executor_json: String,
    pub(crate) routes_json: String,
    pub(crate) code_base_ref: Option<String>,
    _lease: File,
}

fn lease(db: &Path, id: Uuid) -> Result<File, &'static str> {
    let dir = db.with_file_name("worker-leases");
    std::fs::create_dir_all(&dir).map_err(|_| STORE_ERROR)?;
    OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(dir.join(id.to_string()))
        .map_err(|_| STORE_ERROR)
}

#[cfg(test)]
pub(crate) fn claim(
    db: &Path,
    project: &Path,
    run: &str,
    key: &str,
) -> Result<Option<Job>, &'static str> {
    claim_step(db, project, run, key, false)
}

pub(crate) fn claim_step(
    db: &Path,
    project: &Path,
    run: &str,
    key: &str,
    scheduled: bool,
) -> Result<Option<Job>, &'static str> {
    let mut conn = tasks::ready(db)?;
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|_| STORE_ERROR)?;
    let row = tx
        .query_row(
            "SELECT t.dispatch_state,t.prompt,d.workspace_id,t.agent,t.model,t.effort,
                    t.step_kind,t.executor_json,t.routes_json,t.code_base_ref
             FROM dispatchable_tasks t
             JOIN runs r ON r.id=t.run_id LEFT JOIN worker_dispatches d USING(run_id,step_key)
             WHERE r.project=?1 AND r.id=?2 AND t.step_key=?3",
            params![project.to_str().ok_or("仓库路径编码不受支持")?, run, key],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, Option<String>>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, Option<String>>(4)?,
                    r.get::<_, Option<String>>(5)?,
                    r.get::<_, String>(6)?,
                    r.get::<_, String>(7)?,
                    r.get::<_, String>(8)?,
                    r.get::<_, Option<String>>(9)?,
                ))
            },
        )
        .optional()
        .map_err(|_| STORE_ERROR)?;
    let Some((
        state,
        prompt,
        workspace,
        agent,
        model,
        effort,
        step_kind,
        executor_json,
        routes_json,
        code_base_ref,
    )) = row
    else {
        return if scheduled {
            Ok(None)
        } else {
            Err("当前项目中没有该任务")
        };
    };
    let control = crate::run::run_queue::status(&tx, run).map_err(|_| STORE_ERROR)?;
    if scheduled && state != "running" && state != "ready" {
        return Ok(None);
    }
    if state != "running"
        && control
            .as_ref()
            .is_some_and(|s| s.phase != "running" || s.paused)
    {
        return Ok(None);
    }
    let subscription = subscription::subscribed_stage(&tx, run, key)?;
    let limit = crate::settings::read(&tx)?.step_timeout();
    // Values were checked when the step was saved; a row that no longer passes runs with the CLI defaults.
    let tuning = providers::Tuning::new(model, effort).unwrap_or_default();
    if let Some(workspace) = workspace {
        if state == "running" {
            let id = Uuid::parse_str(&workspace).map_err(|_| STORE_ERROR)?;
            let lock = lease(db, id)?;
            match lock.try_lock() {
                Ok(()) if control.as_ref().is_some_and(|s| s.paused) => {}
                Ok(()) if take_paused_worker(&tx, run, &workspace)? => {
                    trace::keep(
                        &tx,
                        run,
                        Span::schedule(
                            Some(key),
                            "恢复派发",
                            true,
                            format!("{agent}，工作区 {workspace}"),
                        ),
                    );
                    tx.commit().map_err(|_| STORE_ERROR)?;
                    return Ok(Some(Job {
                        agent,
                        tuning,
                        id,
                        prompt,
                        subscription,
                        restored: true,
                        limit,
                        step_kind,
                        executor_json,
                        routes_json,
                        code_base_ref,
                        _lease: lock,
                    }));
                }
                Ok(()) => finish(
                    &tx,
                    run,
                    key,
                    Err("上次派发已中断，请检查保留的工作区"),
                    subscription.as_ref(),
                    None,
                )?,
                Err(std::fs::TryLockError::WouldBlock) => {}
                Err(_) => return Err(STORE_ERROR),
            }
        }
        tx.commit().map_err(|_| STORE_ERROR)?;
        return Ok(None);
    }
    if proposals::held(&tx, run).map_err(|_| STORE_ERROR)? {
        return Ok(None);
    }
    if state != "ready" {
        return if scheduled {
            Ok(None)
        } else {
            Err("只有就绪任务可以派发")
        };
    }
    let running: usize = tx
        .query_row(
            "SELECT count(*) FROM tasks WHERE run_id=?1 AND status='running'",
            [run],
            |r| r.get(0),
        )
        .map_err(|_| STORE_ERROR)?;
    if running >= crate::settings::read(&tx)?.parallel_workers {
        return if scheduled {
            Ok(None)
        } else {
            Err("该运行已达到并发上限，请等待正在执行的步骤完成")
        };
    }
    let id = Uuid::new_v4();
    let lock = lease(db, id)?;
    lock.try_lock().map_err(|_| STORE_ERROR)?;
    tx.execute(
        "INSERT INTO worker_dispatches(run_id,step_key,workspace_id) VALUES (?1,?2,?3)",
        params![run, key, id.to_string()],
    )
    .map_err(|_| STORE_ERROR)?;
    tx.execute(
        "UPDATE tasks SET status='running' WHERE run_id=?1 AND step_key=?2",
        params![run, key],
    )
    .map_err(|_| STORE_ERROR)?;
    let parallel = running + 1;
    trace::keep(
        &tx,
        run,
        Span::schedule(
            Some(key),
            "派发",
            true,
            format!("{agent}，工作区 {id}，本运行第 {parallel} 个并行步骤"),
        ),
    );
    tx.commit().map_err(|_| STORE_ERROR)?;
    Ok(Some(Job {
        agent,
        tuning,
        id,
        prompt,
        subscription,
        restored: false,
        limit,
        step_kind,
        executor_json,
        routes_json,
        code_base_ref,
        _lease: lock,
    }))
}

// Only reclaim an interrupted workspace recorded by an explicit pause.
fn take_paused_worker(conn: &Connection, run: &str, workspace: &str) -> Result<bool, &'static str> {
    let taken = conn
        .execute(
            "UPDATE run_queue SET paused_workers=(
             SELECT json_group_array(value) FROM json_each(paused_workers) WHERE value<>?2
         ) WHERE run_id=?1 AND phase='running' AND paused=0
             AND EXISTS(SELECT 1 FROM json_each(paused_workers) WHERE value=?2)",
            params![run, workspace],
        )
        .map_err(|_| STORE_ERROR)?;
    Ok(taken == 1)
}

fn finish(
    conn: &Connection,
    run: &str,
    key: &str,
    result: Result<&str, &str>,
    subscription: Option<&subscription::Stage>,
    artifact: Option<&Path>,
) -> Result<(), &'static str> {
    if !still_running(conn, run, key)? {
        return Ok(());
    }
    if crate::run::run_queue::status(conn, run)
        .map_err(|_| STORE_ERROR)?
        .is_some_and(|s| s.stopped())
    {
        conn.execute("UPDATE tasks SET status='cancelled',result='任务已取消' WHERE run_id=? AND step_key=? AND status='running'",params![run,key]).map_err(|_|STORE_ERROR)?;
        trace::keep(
            conn,
            run,
            Span::schedule(Some(key), "步骤取消", false, "运行已停止"),
        );
        return Ok(());
    }
    let (state, text) = match result {
        Ok(message) => ("succeeded", message),
        Err(message) => ("failed", message),
    };
    let changed = conn.execute("UPDATE tasks SET status=?1,result=?2 WHERE run_id=?3 AND step_key=?4 AND status='running'",
        params![state,text,run,key]).map_err(|_| STORE_ERROR)?;
    if changed != 1 {
        return Err(STORE_ERROR);
    }
    let name = if result.is_ok() {
        "步骤成功"
    } else {
        "步骤失败"
    };
    trace::keep(
        conn,
        run,
        Span::schedule(Some(key), name, result.is_ok(), text),
    );
    if let Some(stage) = subscription {
        stage.publish(conn, run, result.is_ok(), artifact)?;
    }
    Ok(())
}

#[derive(Debug, PartialEq)]
struct Judgement<'a> {
    failed_verdict: bool,
    outcome: Result<&'a str, &'a str>,
    change: Option<&'a str>,
}

// Reads a finished reply without touching storage. `verdict` is the success marker of a subscribed step.
fn judge<'a>(
    reply: Result<&'a str, &'a str>,
    verdict: Option<&str>,
    artifact: Result<(), &'a str>,
) -> Judgement<'a> {
    let failed_verdict = match (reply, verdict) {
        (Ok(text), Some(verdict)) => !subscription::accepted(text, verdict),
        _ => false,
    };
    let outcome = match (reply, artifact) {
        (_, Err(err)) => Err(err),
        (Ok(text), _) if failed_verdict => Err(text),
        (reply, _) => reply,
    };
    let change = reply
        .ok()
        .filter(|_| verdict.is_none())
        .and_then(|s| s.trim_end().lines().last())
        .and_then(|line| {
            line.strip_prefix("LOOM_CHANGE_REQUEST:")
                .or_else(|| line.strip_prefix("IFOR_CHANGE_REQUEST:"))
        })
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= 24000);
    Judgement {
        failed_verdict,
        outcome,
        change,
    }
}

pub(crate) fn still_running(conn: &Connection, run: &str, key: &str) -> Result<bool, &'static str> {
    conn.query_row(
        "SELECT status='running' FROM tasks WHERE run_id=? AND step_key=?",
        params![run, key],
        |r| r.get(0),
    )
    .map_err(|_| STORE_ERROR)
}

pub(crate) async fn perform(
    db: &Path,
    project: &Path,
    store: &Path,
    run: &str,
    key: &str,
    job: Job,
) -> Result<(), &'static str> {
    if job.step_kind == "command" {
        return crate::run::dynamic::perform_command(db, project, store, run, key, job).await;
    }
    if job.subscription.is_none()
        && crate::run::dynamic::is_dynamic_step(
            &job.step_kind,
            &job.executor_json,
            &job.routes_json,
        )
    {
        return crate::run::dynamic::perform_dynamic_agent(db, project, store, run, key, job).await;
    }
    let setup = async {
        let id = job.id.to_string();
        let path = if job.restored && store.join(&id).exists() {
            workspaces::owned_at_store(project, store, &id).await?
        } else {
            workspaces::create_worker(project, store, job.id, run)
                .await?
                .path
        };
        let initialized = job.restored
            && workspaces::git(&path)
                .args([
                    "show-ref",
                    "--verify",
                    "--quiet",
                    &format!("refs/ifor-workbench/step-bases/{id}"),
                ])
                .status()
                .await
                .map_err(|_| STORE_ERROR)?
                .success();
        let prompt =
            crate::flow::handoff::prepare(db, run, key, &path, &job.prompt, !initialized).await?;
        if !initialized {
            crate::workspace::review::record_base(&path, job.id).await?;
        }
        Ok::<_, &'static str>((path, prompt))
    }
    .await;
    let (path, base) = match setup {
        Ok(parts) => parts,
        Err(err) => {
            let mut conn = tasks::ready(db)?;
            let tx = conn
                .transaction_with_behavior(TransactionBehavior::Immediate)
                .map_err(|_| STORE_ERROR)?;
            finish(&tx, run, key, Err(err), job.subscription.as_ref(), None)?;
            return tx.commit().map_err(|_| STORE_ERROR);
        }
    };
    let instruction = if job.subscription.is_some() {
        job.prompt.clone()
    } else {
        format!("{base}\n若发现剩余流程必须调整，请在最终回复最后单列一行 LOOM_CHANGE_REQUEST: 并在同一行给出理由；正常完成时省略该行。")
    };
    let instruction = if job.restored {
        format!("{instruction}\n工作台曾在当前步骤暂停。先检查现有工作区和进度，再完成剩余工作。")
    } else {
        instruction
    };
    let execute = |input: String| {
        let workspace = &path;
        let job = &job;
        async move {
            let (prompt, docs) = match &job.subscription {
                Some(stage) => stage.input(db, run, workspace, &input)?,
                None => (input, None),
            };
            let read_only = job
                .subscription
                .as_ref()
                .is_some_and(|s| s.output.read_only);
            let capture = std::sync::Mutex::default();
            let started = trace::now_ms();
            let turn = providers::worker_turn(
                &job.agent,
                workspace,
                &prompt,
                read_only,
                job.limit,
                &job.tuning,
                &capture,
            );
            let superseded = async {
                let conn = tasks::ready(db)?;
                loop {
                    tokio::time::sleep(std::time::Duration::from_secs(1)).await;
                    if !still_running(&conn, run, key)? {
                        return Err("本轮已被新的步骤替代");
                    }
                }
            };
            let reply = tokio::select! { result = turn => result, result = superseded => result };
            let name = if job.restored {
                "步骤执行（恢复）"
            } else {
                "步骤执行"
            };
            let result = reply.as_deref().map_err(|err| *err);
            let span = Span::model(
                Some(key),
                name,
                &job.agent,
                Some(&job.tuning),
                started,
                capture.into_inner().unwrap_or_default(),
                result,
            );
            trace::keep_at(db, run, span);
            let reply = reply?;
            if let Some(docs) = docs {
                docs.close().map_err(|_| "无法清理交接工作副本")?;
            }
            let commit = crate::flow::handoff::snapshot_commit(workspace).await?;
            Ok((reply, commit))
        }
    };
    let change = crate::agent::controlled_cli::run(
        db,
        run,
        &instruction,
        job.limit,
        execute,
        |tx, result| {
            if !still_running(tx,run,key)? {return Ok(None);}
            let result = result.and_then(|(text, commit)| {
                crate::flow::handoff::publish_snapshot(&path, job.id, &commit)?;
                Ok(text)
            });
            let artifact = match (&job.subscription, &result) {
                (Some(stage), Ok(text)) => stage.save(db, run, text).map(Some),
                _ => Ok(None),
            };
            let file = artifact.as_ref().ok().and_then(|a| a.as_deref());
            let judgement = judge(
                result.as_deref().map_err(|err| *err),
                job.subscription.as_ref().map(|stage| stage.output.verdict.as_str()),
                artifact.as_ref().map(|_| ()).map_err(|err| *err),
            );
            if let (Ok(text), Ok(_)) = (&result,&artifact) {
                match crate::flow::rework::route(tx, run, key, text, judgement.failed_verdict, file).map_err(|_| "无法记录步骤打回")? {
                    crate::flow::rework::Decision::Returned => {
                        trace::keep(tx, run, Span::schedule(Some(key), "打回上游", false, text.as_str()));
                        return Ok(None);
                    }
                    crate::flow::rework::Decision::Stop(reason) => {
                        trace::keep(tx, run, Span::schedule(Some(key), "打回次数用尽", false, reason.as_str()));
                        tx.execute("UPDATE tasks SET status='cancelled',result='流程打回已停止' WHERE run_id=? AND status='pending'",[run]).map_err(|_|STORE_ERROR)?;
                        tx.execute("UPDATE run_queue SET detail=?2 WHERE run_id=?1",params![run,reason.lines().next()]).map_err(|_|STORE_ERROR)?;
                        finish(tx,run,key,Err(&reason),job.subscription.as_ref(),file)?;
                        return Ok(None);
                    }
                    crate::flow::rework::Decision::Unconfigured => {}
                }
            }
            finish(
                &tx,
                run,
                key,
                judgement.outcome,
                job.subscription.as_ref(),
                file,
            )?;
            let change = match judgement.change {
                Some(text) => {
                    proposals::begin(&tx, project, run, text)?.map(|id| (id, text.to_owned()))
                }
                None => None,
            };
            Ok(change)
        },
    )
    .await?;
    if let Some((id, request)) = change {
        let _ = proposals::evaluate(db, project, run, &id, &request).await;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_step_keeps_its_model_and_effort_until_it_is_dispatched() {
        let tmp = tempfile::tempdir().unwrap();
        let db = tmp.path().join("tasks.db");
        let project = tmp.path().join("repo");
        tasks::migrate(&db).unwrap();
        let mut step = tasks::Step {
            requires_approval: false,
            agent: "claude".into(),
            model: Some("opus".into()),
            effort: Some("extreme".into()),
            key: "a".into(),
            prompt: "p".into(),
            needs: vec![],
        };
        assert!(tasks::validate(std::slice::from_ref(&step)).is_err());
        step.effort = Some("high".into());
        let run = tasks::insert_run(
            &mut tasks::ready(&db).unwrap(),
            project.to_str().unwrap(),
            "t",
            &[step],
        )
        .unwrap();
        let job = claim_step(&db, &project, &run, "a", false)
            .unwrap()
            .unwrap();
        assert_eq!(
            job.tuning,
            providers::Tuning::new(Some("opus".into()), Some("high".into())).unwrap()
        );
        let listed = tasks::load_steps(&tasks::ready(&db).unwrap(), &run).unwrap();
        assert_eq!(
            (listed[0].model.as_deref(), listed[0].effort.as_deref()),
            (Some("opus"), Some("high"))
        );
    }
    use std::path::PathBuf;
    fn setup(tmp: &Path, project: &Path, prompt: &str) -> (PathBuf, String) {
        let db = tmp.join("tasks.db");
        tasks::migrate(&db).unwrap();
        let steps = [
            tasks::Step {
                requires_approval: false,
                agent: crate::agent::providers::default_agent(),
                model: None,
                effort: None,
                key: "a".into(),
                prompt: prompt.into(),
                needs: vec![],
            },
            tasks::Step {
                requires_approval: false,
                agent: crate::agent::providers::default_agent(),
                model: None,
                effort: None,
                key: "b".into(),
                prompt: "review".into(),
                needs: vec!["a".into()],
            },
        ];
        let run = tasks::insert_run(
            &mut tasks::ready(&db).unwrap(),
            project.to_str().unwrap(),
            "test",
            &steps,
        )
        .unwrap();
        (db, run)
    }
    #[test]
    fn judge_reads_success_markers_failures_and_change_requests() {
        let done = "已完成改动\nIMPLEMENTED";
        assert_eq!(
            judge(Ok(done), Some("IMPLEMENTED"), Ok(())),
            Judgement {
                failed_verdict: false,
                outcome: Ok(done),
                change: None
            }
        );
        let failed = "测试未通过\nTESTS_FAILED";
        assert_eq!(
            judge(Ok(failed), Some("TESTS_PASSED"), Ok(())),
            Judgement {
                failed_verdict: true,
                outcome: Err(failed),
                change: None
            }
        );
        // A marker without a report body is not a success.
        assert!(judge(Ok("TESTS_PASSED"), Some("TESTS_PASSED"), Ok(())).failed_verdict);
        assert_eq!(
            judge(Ok(done), Some("IMPLEMENTED"), Err("无法保存步骤交接文档")).outcome,
            Err("无法保存步骤交接文档")
        );
        assert_eq!(
            judge(Err("CLI 执行超时"), Some("IMPLEMENTED"), Ok(())),
            Judgement {
                failed_verdict: false,
                outcome: Err("CLI 执行超时"),
                change: None
            }
        );
        let request = "已完成\nLOOM_CHANGE_REQUEST:  需要增加回归测试 ";
        assert_eq!(
            judge(Ok(request), None, Ok(())).change,
            Some("需要增加回归测试")
        );
        assert_eq!(
            judge(Ok("IFOR_CHANGE_REQUEST: 旧流程"), None, Ok(())).change,
            Some("旧流程")
        );
        // Subscribed steps change their flow through returns, not proposals.
        assert_eq!(judge(Ok(request), Some("IMPLEMENTED"), Ok(())).change, None);
        assert_eq!(
            judge(Ok("完成\nLOOM_CHANGE_REQUEST:   "), None, Ok(())).change,
            None
        );
        let long = format!("完成\nLOOM_CHANGE_REQUEST:{}", "长".repeat(8001));
        assert_eq!(judge(Ok(&long), None, Ok(())).change, None);
    }

    #[test]
    fn only_one_dispatch_per_ready_task_and_recover_lost_owner() {
        let tmp = tempfile::tempdir().unwrap();
        let (db, run) = setup(tmp.path(), tmp.path(), "test");
        assert!(claim(&db, tmp.path(), &run, "b").is_err());
        let job = claim(&db, tmp.path(), &run, "a").unwrap().unwrap();
        assert!(claim(&db, tmp.path(), &run, "a").unwrap().is_none());
        drop(job);
        // A test spawning a child elsewhere in this process can hold the released lease until the child execs.
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(1);
        let state = loop {
            assert!(claim(&db, tmp.path(), &run, "a").unwrap().is_none());
            let state: String = tasks::ready(&db)
                .unwrap()
                .query_row("SELECT status FROM tasks WHERE step_key='a'", [], |r| {
                    r.get(0)
                })
                .unwrap();
            if state != "running" || std::time::Instant::now() >= deadline {
                break state;
            }
            std::thread::sleep(std::time::Duration::from_millis(10));
        };
        assert_eq!(state, "failed");
        let names: Vec<_> = trace::list(&tasks::ready(&db).unwrap(), &run)
            .unwrap()
            .into_iter()
            .map(|span| (span.step_key.unwrap(), span.name, span.status))
            .collect();
        assert_eq!(
            names,
            [
                ("a".into(), "派发".into(), "ok".into()),
                ("a".into(), "步骤失败".into(), "error".into())
            ]
        );
    }

    #[tokio::test]
    #[ignore = "requires authenticated Codex model service"]
    async fn live_worker_changes_only_its_checkout_and_settles_once() {
        live_worker("codex").await;
    }

    #[tokio::test]
    #[ignore = "requires authenticated Claude model service"]
    async fn live_worker_claude() {
        live_worker("claude").await;
    }

    #[tokio::test]
    #[ignore = "requires authenticated Antigravity model service"]
    async fn live_worker_antigravity() {
        live_worker("antigravity").await;
    }

    async fn live_worker(agent: &str) {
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
        let (db,run)=setup(tmp.path(),&repo,"Create proof.txt in your current working directory containing exactly PASS and a newline. Then reply WORKER_OK.");
        tasks::ready(&db)
            .unwrap()
            .execute(
                "UPDATE tasks SET agent=?1 WHERE run_id=?2 AND step_key='a'",
                params![agent, run],
            )
            .unwrap();
        let job = claim(&db, &repo, &run, "a").unwrap().unwrap();
        let store = tmp.path().join("worktrees");
        let file = store.join(job.id.to_string()).join("proof.txt");
        assert!(claim(&db, &repo, &run, "a").unwrap().is_none());
        tokio::time::timeout(
            std::time::Duration::from_secs(120),
            perform(&db, &repo, &store, &run, "a", job),
        )
        .await
        .unwrap()
        .unwrap();
        let conn = tasks::ready(&db).unwrap();
        let (state, text): (String, String) = conn
            .query_row(
                "SELECT state,result FROM task_states WHERE run_id=?1 AND step_key='a'",
                [&run],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!(state, "succeeded", "{text}");
        assert!(text.contains("WORKER_OK"));
        assert_eq!(std::fs::read_to_string(file).unwrap(), "PASS\n");
        assert!(!repo.join("proof.txt").exists());
        assert!(claim(&db, &repo, &run, "a").unwrap().is_none());
        assert!(claim(&db, &repo, &run, "b").unwrap().is_some());
    }
}
