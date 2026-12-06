use super::STORE_ERROR;
use crate::{
    flow::{
        contract::{self, CodeBaseChoice, Envelope},
        rework::{self, DynamicDecision},
    },
    run::{
        run_queue, tasks,
        trace::{self, Span},
    },
    workspace::workspaces,
};
use rusqlite::{params, TransactionBehavior};
use std::path::{Path, PathBuf};

pub(crate) fn notify_ready_humans(db: &Path, run: &str) -> Result<(), &'static str> {
    let mut conn = tasks::ready(db)?;
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|_| STORE_ERROR)?;
    let humans: Vec<(String, String)> = {
        let mut stmt = tx
            .prepare(
                "SELECT step_key,prompt FROM dispatchable_tasks
                 WHERE run_id=?1 AND step_kind='human' AND dispatch_state IN ('ready','awaiting_approval')",
            )
            .map_err(|_| STORE_ERROR)?;
        let rows = stmt
            .query_map([run], |r| Ok((r.get(0)?, r.get(1)?)))
            .map_err(|_| STORE_ERROR)?;
        rows.collect::<Result<_, _>>().map_err(|_| STORE_ERROR)?
    };
    for (key, prompt) in humans {
        let already: bool = tx
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM trace_spans WHERE run_id=?1 AND step_key=?2 AND name='等待人工接管')",
                params![run, key],
                |r| r.get(0),
            )
            .map_err(|_| STORE_ERROR)?;
        if !already {
            trace::keep(
                &tx,
                run,
                Span::schedule(Some(&key), "等待人工接管", true, prompt),
            );
        }
    }
    tx.commit().map_err(|_| STORE_ERROR)
}

/// Submits a human decision (`APPROVE` / `REWORK` / custom route status) for a ready `human` step,
/// optionally carrying modified structured `data` (such as an edited plan item list).
pub(crate) fn resolve_human(
    db: &Path,
    project: &Path,
    run: &str,
    key: &str,
    status: &str,
    feedback: &str,
    data: serde_json::Value,
) -> Result<(), String> {
    let envelope = Envelope {
        status: status.trim().to_owned(),
        summary: if feedback.trim().is_empty() {
            format!("人工决策：{}", status.trim())
        } else {
            feedback.trim().to_owned()
        },
        feedback: feedback.trim().to_owned(),
        data,
    };
    let report = contract::validate_envelope(&envelope);
    if !report.is_ok() {
        return Err(report.format_feedback());
    }

    let mut conn = tasks::ready(db).map_err(str::to_owned)?;
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|_| STORE_ERROR.to_owned())?;
    let ready: bool = tx
        .query_row(
            "SELECT EXISTS(
                SELECT 1 FROM dispatchable_tasks t JOIN runs r ON r.id=t.run_id
                WHERE r.project=?1 AND r.id=?2 AND t.step_key=?3
                  AND t.step_kind='human' AND t.dispatch_state IN ('ready','awaiting_approval')
             )",
            params![
                project.to_str().ok_or(STORE_ERROR)?,
                run,
                key
            ],
            |r| r.get(0),
        )
        .map_err(|_| STORE_ERROR.to_owned())?;
    if !ready
        || run_queue::status(&tx, run)
            .map_err(|_| STORE_ERROR)?
            .is_some_and(|s| s.paused || s.phase != "running")
    {
        return Err("人工节点状态已变化，请刷新后重试".into());
    }

    let output_json = serde_json::to_string(&envelope).map_err(|_| STORE_ERROR)?;
    tx.execute(
        "UPDATE tasks SET approved=1,output_json=?3 WHERE run_id=?1 AND step_key=?2",
        params![run, key, output_json],
    )
    .map_err(|_| STORE_ERROR)?;
    tx.execute(
        "UPDATE tasks SET status='running' WHERE run_id=?1 AND step_key=?2 AND status='pending'",
        params![run, key],
    )
    .map_err(|_| STORE_ERROR)?;

    let decision = rework::route_dynamic(
        &tx,
        run,
        key,
        &envelope.status,
        &envelope.feedback,
        CodeBaseChoice::Default,
    )
    .map_err(|_| "无法执行人工决策路由".to_owned())?;

    match decision {
        DynamicDecision::Next => {
            tx.execute(
                "UPDATE tasks SET status='succeeded',result=?3 WHERE run_id=?1 AND step_key=?2 AND status='running'",
                params![run, key, envelope.summary],
            )
            .map_err(|_| STORE_ERROR)?;
            trace::keep(
                &tx,
                run,
                Span::schedule(Some(key), "人工决策通过", true, envelope.summary),
            );
        }
        DynamicDecision::Returned { target, .. } => {
            trace::keep(
                &tx,
                run,
                Span::schedule(
                    Some(key),
                    "人工打回",
                    false,
                    format!("打回「{target}」：{}", envelope.feedback),
                ),
            );
        }
        DynamicDecision::Stop(reason) => {
            tx.execute(
                "UPDATE tasks SET status='cancelled',result='人工决策终止流程' WHERE run_id=?1 AND status='pending'",
                [run],
            )
            .map_err(|_| STORE_ERROR)?;
            tx.execute(
                "UPDATE tasks SET status='failed',result=?3 WHERE run_id=?1 AND step_key=?2 AND status='running'",
                params![run, key, reason],
            )
            .map_err(|_| STORE_ERROR)?;
            trace::keep(&tx, run, Span::schedule(Some(key), "人工终止", false, reason));
        }
        DynamicDecision::WaitHumanReply => {
            return Err("human 节点不支持 wait_human_reply 路由".into());
        }
    }

    tx.commit().map_err(|_| STORE_ERROR)?;
    run_queue::wake();
    Ok(())
}

#[tauri::command]
pub async fn resolve_human_step(
    app: tauri::AppHandle,
    directory: PathBuf,
    run: String,
    step_key: String,
    status: String,
    feedback: Option<String>,
    data: Option<serde_json::Value>,
) -> Result<(), String> {
    let project = workspaces::project_root(&directory)
        .await
        .map_err(str::to_owned)?;
    let db = tasks::path(&app.config().identifier).map_err(str::to_owned)?;
    resolve_human(
        &db,
        &project,
        &run,
        &step_key,
        &status,
        feedback.as_deref().unwrap_or(""),
        data.unwrap_or(serde_json::Value::Null),
    )
}
