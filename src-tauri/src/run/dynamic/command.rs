use super::{
    cleanup_loom_io, clone_for_clarification, fail_step, prepare_loom_io, setup_workspace,
    CMD_OUTPUT_LIMIT, STORE_ERROR,
};
use crate::{
    agent::controlled_cli,
    flow::{
        contract::{self, CodeBaseChoice, Envelope},
        expand::StepExecutor,
        handoff,
        protocol::RouteAction,
        rework::{self, DynamicDecision},
    },
    run::{
        run_queue, tasks,
        trace::{self, Span},
        workers::{self, Job},
    },
};
use rusqlite::{params, TransactionBehavior};
use std::{collections::BTreeMap, path::Path, process::Stdio, time::Duration};
use tokio::io::AsyncReadExt;

pub(crate) async fn perform_command(
    db: &Path,
    project: &Path,
    store: &Path,
    run: &str,
    key: &str,
    job: Job,
) -> Result<(), &'static str> {
    let executor: StepExecutor =
        serde_json::from_str(&job.executor_json).unwrap_or_default();
    let Some(cmd_line) = executor.run.clone().filter(|s| !s.trim().is_empty()) else {
        let mut conn = tasks::ready(db)?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|_| STORE_ERROR)?;
        fail_step(&tx, run, key, "command 步骤缺少 run 命令")?;
        return tx.commit().map_err(|_| STORE_ERROR);
    };
    let limit = executor
        .timeout_seconds
        .map(Duration::from_secs)
        .unwrap_or(job.limit);

    let setup = setup_workspace(db, project, store, run, key, &job).await;
    let (path, _prompt) = match setup {
        Ok(parts) => parts,
        Err(err) => {
            let mut conn = tasks::ready(db)?;
            let tx = conn
                .transaction_with_behavior(TransactionBehavior::Immediate)
                .map_err(|_| STORE_ERROR)?;
            fail_step(&tx, run, key, err)?;
            return tx.commit().map_err(|_| STORE_ERROR);
        }
    };

    let execute = |_input: String| {
        let workspace = &path;
        let executor = &executor;
        let cmd_line = &cmd_line;
        async move {
            let (ctx_path, out_path) = prepare_loom_io(db, run, key, workspace, executor)?;
            let mut command = if cfg!(target_os = "windows") {
                let mut c = tokio::process::Command::new("cmd");
                c.args(["/C", cmd_line]);
                c
            } else {
                let mut c = tokio::process::Command::new("sh");
                c.args(["-c", cmd_line]);
                c
            };
            command
                .current_dir(workspace)
                .env("LOOM_RUN_ID", run)
                .env("LOOM_STEP_KEY", key)
                .env("LOOM_CONTEXT_FILE", &ctx_path)
                .env("LOOM_OUT_FILE", &out_path)
                .stdin(Stdio::null())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped())
                .kill_on_drop(true);

            let (mut child, _group) =
                controlled_cli::spawn(&mut command).map_err(|_| "无法启动本地命令")?;
            let stdout = child.stdout.take().ok_or("无法读取命令输出")?;
            let stderr = child.stderr.take().ok_or("无法读取命令错误输出")?;

            let run_future = async {
                let mut out_buf = Vec::new();
                let mut err_buf = Vec::new();
                let mut out_take = stdout.take(CMD_OUTPUT_LIMIT);
                let mut err_take = stderr.take(CMD_OUTPUT_LIMIT);
                let _ = tokio::join!(
                    out_take.read_to_end(&mut out_buf),
                    err_take.read_to_end(&mut err_buf)
                );
                let exit = child.wait().await.map_err(|_| "无法获取命令退出码")?;
                Ok::<_, &'static str>((
                    exit.success(),
                    String::from_utf8_lossy(&out_buf).into_owned(),
                    String::from_utf8_lossy(&err_buf).into_owned(),
                ))
            };
            let res = tokio::select! {
                r = controlled_cli::timeout(limit, run_future) => r.map_err(|_| "本地命令执行超时")?,
                r = workers::wait_superseded(db, run, key) => r,
            };
            let (exit_ok, stdout_text, stderr_text) = match res {
                Ok(v) => v,
                Err(e) => {
                    cleanup_loom_io(workspace);
                    return Err(e);
                }
            };

            let envelope = if out_path.exists() {
                let parsed: Envelope = contract::extract_outcome("", Some(&out_path))
                    .map_err(|_| "command 节点输出的 outcome.json 格式无效")?;
                let report = contract::validate_envelope(&parsed);
                if !report.is_ok() {
                    cleanup_loom_io(workspace);
                    return Err("command 节点输出的 outcome.json 校验未通过");
                }
                parsed
            } else {
                let combined = if stderr_text.trim().is_empty() {
                    stdout_text.trim().to_owned()
                } else if stdout_text.trim().is_empty() {
                    stderr_text.trim().to_owned()
                } else {
                    format!("{}\n{}", stdout_text.trim(), stderr_text.trim())
                };
                let clipped: String = combined.chars().take(12_000).collect();
                Envelope {
                    status: if exit_ok { "PASS" } else { "FAIL" }.to_owned(),
                    summary: if clipped.is_empty() {
                        if exit_ok { "命令执行成功" } else { "命令执行失败" }.to_owned()
                    } else {
                        clipped.clone()
                    },
                    feedback: if exit_ok { String::new() } else { clipped },
                    data: serde_json::Value::Null,
                }
            };
            cleanup_loom_io(workspace);
            let commit = handoff::snapshot_commit(workspace).await?;
            Ok((exit_ok, envelope, commit))
        }
    };

    controlled_cli::run(db, run, &cmd_line, limit, execute, |tx, result| {
        if !workers::still_running(tx, run, key)? {
            return Ok(());
        }
        if run_queue::status(tx, run)
            .map_err(|_| STORE_ERROR)?
            .is_some_and(|s| s.stopped())
        {
            tx.execute(
                "UPDATE tasks SET status='cancelled',result='任务已取消' WHERE run_id=?1 AND step_key=?2 AND status='running'",
                params![run, key],
            )
            .map_err(|_| STORE_ERROR)?;
            return Ok(());
        }
        let (exit_ok, envelope, commit) = match result {
            Ok(v) => v,
            Err(err) => {
                fail_step(tx, run, key, err)?;
                return Ok(());
            }
        };
        handoff::publish_snapshot(&path, job.id, &commit)?;
        let out_json = serde_json::to_string(&envelope).map_err(|_| STORE_ERROR)?;
        tx.execute(
            "UPDATE tasks SET output_json=?3 WHERE run_id=?1 AND step_key=?2",
            params![run, key, out_json],
        )
        .map_err(|_| STORE_ERROR)?;

        let routes: BTreeMap<String, RouteAction> =
            serde_json::from_str(&job.routes_json).unwrap_or_default();
        let explicitly_routed = routes.contains_key(&envelope.status);

        let decision = rework::route_dynamic(
            tx,
            run,
            key,
            &envelope.status,
            &envelope.feedback,
            CodeBaseChoice::Default,
        )
        .map_err(|_| "无法执行命令节点路由")?;

        match decision {
            DynamicDecision::Next => {
                if !exit_ok && !explicitly_routed {
                    fail_step(tx, run, key, &envelope.summary)?;
                } else {
                    tx.execute(
                        "UPDATE tasks SET status='succeeded',result=?3 WHERE run_id=?1 AND step_key=?2 AND status='running'",
                        params![run, key, envelope.summary],
                    )
                    .map_err(|_| STORE_ERROR)?;
                    trace::keep(
                        tx,
                        run,
                        Span::schedule(Some(key), "命令步骤成功", true, envelope.summary),
                    );
                }
            }
            DynamicDecision::Returned { target, .. } => {
                trace::keep(
                    tx,
                    run,
                    Span::schedule(
                        Some(key),
                        "命令打回上游",
                        false,
                        format!("打回「{target}」：{}", envelope.feedback),
                    ),
                );
            }
            DynamicDecision::Stop(reason) => {
                tx.execute(
                    "UPDATE tasks SET status='cancelled',result='流程已停止' WHERE run_id=?1 AND status='pending'",
                    [run],
                )
                .map_err(|_| STORE_ERROR)?;
                fail_step(tx, run, key, &reason)?;
            }
            DynamicDecision::WaitHumanReply => {
                clone_for_clarification(tx, run, key, &envelope.feedback)?;
            }
        }
        Ok(())
    })
    .await
}
