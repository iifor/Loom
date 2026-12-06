// Dynamic v2 orchestration execution engine:
// - `expand`: instant transactional DAG expansion from upstream PlanContract.items
// - `command`: isolated worktree shell step with `.loom/out/outcome.json` / exit-code routing
// - `human`: zero-polling persistence gate resumed by `resolve_human_step`
// - `agent` (v2): keep/reset code-base handling, objective diff injection, deterministic contract
//   validation with 1-shot validation retry, and multi-route rework/replan dispatch.

use crate::{
    agent::{controlled_cli, providers},
    flow::{
        contract::{
            self, CodeBaseChoice, ContractKind, Envelope, ImplContract, ImplFact, ImplStatus,
            PlanContract, PlanStatus, ReviewContract, ReviewFact, ReviewStatus,
        },
        expand::{self, StepExecutor},
        handoff,
        protocol::{FlowSpec, RouteAction},
        rework::{self, DynamicDecision},
    },
    run::{
        run_queue, tasks,
        trace::{self, Span},
        workers::{self, Job},
    },
    workspace::{
        review,
        workspaces::{self, git, output},
    },
};
use rusqlite::{params, Connection, OptionalExtension, Transaction, TransactionBehavior};
use std::{
    collections::{BTreeMap, HashSet},
    fs,
    path::{Path, PathBuf},
    process::Stdio,
    time::Duration,
};
use tokio::io::AsyncReadExt;

const STORE_ERROR: &str = "无法更新动态流程状态";
const DIFF_PROMPT_LIMIT: usize = 32 * 1024;
const CMD_OUTPUT_LIMIT: u64 = 256 * 1024;

pub(crate) fn is_dynamic_step(step_kind: &str, executor_json: &str, routes_json: &str) -> bool {
    if step_kind != "agent" {
        return true;
    }
    let has_routes = serde_json::from_str::<BTreeMap<String, RouteAction>>(routes_json)
        .is_ok_and(|m| !m.is_empty());
    let has_contract = serde_json::from_str::<StepExecutor>(executor_json)
        .is_ok_and(|e| e.contract.is_some() || e.item.is_some() || e.agent.is_some());
    has_routes || has_contract
}

/// Advances a ready `expand` step synchronously inside a single IMMEDIATE transaction.
pub(crate) fn run_expand(db: &Path, run: &str, key: &str) -> Result<(), &'static str> {
    let mut conn = tasks::ready(db)?;
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|_| STORE_ERROR)?;
    let ready: bool = tx
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM dispatchable_tasks WHERE run_id=?1 AND step_key=?2 AND step_kind='expand' AND dispatch_state='ready')",
            params![run, key],
            |r| r.get(0),
        )
        .map_err(|_| STORE_ERROR)?;
    if !ready {
        return Ok(());
    }
    match expand::expand_step(&tx, run, key) {
        Ok(summary) => {
            trace::keep(
                &tx,
                run,
                Span::schedule(
                    Some(key),
                    "动态展开",
                    true,
                    format!(
                        "展开 {} 个子任务：{}",
                        summary.item_count,
                        summary.step_keys.join("、")
                    ),
                ),
            );
        }
        Err(err) => {
            let _ = tx.execute(
                "UPDATE tasks SET status='running' WHERE run_id=?1 AND step_key=?2 AND status='pending'",
                params![run, key],
            );
            tx.execute(
                "UPDATE tasks SET status='failed',result=?3 WHERE run_id=?1 AND step_key=?2 AND status='running'",
                params![run, key, err],
            )
            .map_err(|_| STORE_ERROR)?;
            trace::keep(&tx, run, Span::schedule(Some(key), "动态展开失败", false, err));
        }
    }
    tx.commit().map_err(|_| STORE_ERROR)
}

/// Records a one-time notification trace span when a `human` step becomes ready to wait for review.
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

#[tauri::command]
pub async fn enqueue_dynamic_flow(
    app: tauri::AppHandle,
    directory: PathBuf,
    request: String,
    flow: Option<FlowSpec>,
) -> Result<String, String> {
    let project = workspaces::project_root(&directory)
        .await
        .map_err(str::to_owned)?;
    let db = tasks::path(&app.config().identifier).map_err(str::to_owned)?;
    let store = workspaces::store(&app).map_err(str::to_owned)?;
    let spec = match flow {
        Some(spec) => {
            spec.validate()?;
            spec
        }
        None => crate::flow::protocol::built_in_dynamic()?,
    };
    run_queue::insert_dynamic(&db, &store, &project, &request, &spec).await
}

fn prepare_loom_io(
    db: &Path,
    run: &str,
    key: &str,
    workspace: &Path,
    executor: &StepExecutor,
) -> Result<(PathBuf, PathBuf), &'static str> {
    let loom_dir = workspace.join(".loom");
    let in_dir = loom_dir.join("in");
    let out_dir = loom_dir.join("out");
    fs::create_dir_all(&in_dir).map_err(|_| "无法创建交接输入目录")?;
    fs::create_dir_all(&out_dir).map_err(|_| "无法创建交接输出目录")?;

    let conn = tasks::ready(db)?;
    let mut outputs = serde_json::Map::new();
    {
        let mut stmt = conn
            .prepare(
                "SELECT step_key,output_json FROM tasks
                 WHERE run_id=?1 AND output_json IS NOT NULL ORDER BY ordinal",
            )
            .map_err(|_| STORE_ERROR)?;
        let rows = stmt
            .query_map([run], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
            .map_err(|_| STORE_ERROR)?;
        for row in rows {
            let (k, raw) = row.map_err(|_| STORE_ERROR)?;
            if let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) {
                outputs.insert(k, val);
            }
        }
    }
    let ctx = serde_json::json!({
        "run_id": run,
        "step_key": key,
        "anchor": executor.anchor,
        "item": executor.item,
        "outputs": outputs,
    });
    let ctx_path = in_dir.join("context.json");
    fs::write(
        &ctx_path,
        serde_json::to_vec_pretty(&ctx).map_err(|_| STORE_ERROR)?,
    )
    .map_err(|_| "无法写入交接上下文文件")?;
    let out_path = out_dir.join("outcome.json");
    let _ = fs::remove_file(&out_path);
    Ok((ctx_path, out_path))
}

fn cleanup_loom_io(workspace: &Path) {
    let _ = fs::remove_dir_all(workspace.join(".loom"));
}

async fn setup_workspace(
    db: &Path,
    project: &Path,
    store: &Path,
    run: &str,
    key: &str,
    job: &Job,
) -> Result<(PathBuf, String), &'static str> {
    let id = job.id.to_string();
    let path = if job.restored && store.join(&id).exists() {
        workspaces::owned_at_store(project, store, &id).await?
    } else {
        workspaces::create_worker(project, store, job.id, run)
            .await?
            .path
    };
    let initialized = job.restored
        && git(&path)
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

    let reset_ref = job
        .code_base_ref
        .as_deref()
        .and_then(|s| s.strip_prefix("reset:").or_else(|| (s == "reset").then_some("")));

    let prompt = if let Some(target_ref) = reset_ref {
        if !initialized && !target_ref.is_empty() {
            let mut probe = git(&path);
            probe.args(["show-ref", "--verify", "--quiet", target_ref]);
            if probe.status().await.map_err(|_| STORE_ERROR)?.success() {
                let mut reset = git(&path);
                reset.args(["reset", "--hard", target_ref]);
                output(reset, "无法重置步骤代码基线").await?;
                let mut clean = git(&path);
                clean.args(["clean", "-fd"]);
                output(clean, "无法清理工作区未跟踪文件").await?;
            }
        }
        // Reset mode skips merging the rejected predecessor's dirty code while keeping text feedback.
        handoff::prepare(db, run, key, &path, &job.prompt, false).await?
    } else {
        handoff::prepare(db, run, key, &path, &job.prompt, !initialized).await?
    };

    if !initialized {
        review::record_base(&path, job.id).await?;
    }
    Ok((path, prompt))
}

async fn git_diff_between(
    workspace: &Path,
    base_ref: &str,
    include_working: bool,
) -> Result<(Vec<String>, String), &'static str> {
    let target = if include_working {
        handoff::index_tree(workspace, true).await?
    } else {
        "HEAD".to_owned()
    };
    let mut names_cmd = git(workspace);
    names_cmd.args([
        "diff",
        "--no-ext-diff",
        "--no-textconv",
        "--no-renames",
        "--name-only",
        "-z",
        base_ref,
        &target,
        "--",
    ]);
    let raw_names = output(names_cmd, "无法读取工作区改动文件列表").await?;
    let files: Vec<String> = raw_names
        .split(|&b| b == 0)
        .filter(|s| !s.is_empty())
        .map(|s| String::from_utf8_lossy(s).into_owned())
        .collect();

    let mut patch_cmd = git(workspace);
    patch_cmd.args([
        "diff",
        "--no-ext-diff",
        "--no-textconv",
        "--no-renames",
        base_ref,
        &target,
        "--",
    ]);
    let raw_patch = output(patch_cmd, "无法读取工作区代码差异").await?;
    let patch = String::from_utf8_lossy(&raw_patch).into_owned();
    Ok((files, patch))
}

async fn resolve_valid_base(workspace: &Path, preferred: Option<&str>, fallback: &str) -> String {
    if let Some(raw) = preferred {
        let candidate = raw.strip_prefix("reset:").unwrap_or(raw);
        if !candidate.is_empty() {
            let mut probe = git(workspace);
            probe.args(["show-ref", "--verify", "--quiet", candidate]);
            if probe.status().await.is_ok_and(|s| s.success()) {
                return candidate.to_owned();
            }
        }
    }
    fallback.to_owned()
}

fn upstream_impl_base_ref(conn: &Connection, run: &str, key: &str) -> Option<String> {
    let row: Option<(Option<String>, Option<String>)> = conn
        .query_row(
            "SELECT t.code_base_ref, w.workspace_id
             FROM task_dependencies d
             JOIN tasks t ON t.run_id=d.run_id AND t.step_key=d.needs
             LEFT JOIN worker_dispatches w ON w.run_id=t.run_id AND w.step_key=t.step_key
             WHERE d.run_id=?1 AND d.step_key=?2
             ORDER BY t.ordinal DESC LIMIT 1",
            params![run, key],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .ok()
        .flatten();
    let (code_base, ws) = row?;
    if let Some(base) = code_base {
        let trimmed = base.strip_prefix("reset:").unwrap_or(&base);
        if !trimmed.is_empty() {
            return Some(trimmed.to_owned());
        }
    }
    ws.map(|id| format!("refs/ifor-workbench/step-bases/{id}"))
}

fn contract_instruction(kind: ContractKind, out_path: &Path) -> String {
    let schema = contract::schema_json(kind);
    let mut text = format!(
        "\n\n交接输出要求：请将严格符合契约的 JSON 写入 {}（或作为最终回复的唯一 JSON 内容输出）。",
        out_path.display()
    );
    if let Some(s) = schema {
        text.push_str("\n必须严格满足以下 JSON Schema（禁止多余字段）：\n");
        text.push_str(s.trim());
    } else {
        text.push_str(
            "\nJSON 格式：{\"status\":\"PASS\",\"summary\":\"...\",\"feedback\":\"\",\"data\":{}}",
        );
    }
    text
}

struct ValidatedOutcome {
    canonical_json: String,
    status: String,
    summary: String,
    feedback: String,
    code_base_choice: CodeBaseChoice,
    warnings: Vec<String>,
}

fn validate_contract_output(
    kind: ContractKind,
    raw_reply: &str,
    outcome_file: &Path,
    workspace: &Path,
    executor: &StepExecutor,
    actual_changed_files: Vec<String>,
    diff_text: String,
) -> Result<ValidatedOutcome, String> {
    match kind {
        ContractKind::Plan => {
            let parsed: PlanContract = contract::extract_outcome(raw_reply, Some(outcome_file))?;
            let report = contract::validate_plan(&parsed, workspace);
            if !report.is_ok() {
                return Err(report.format_feedback());
            }
            let status = match parsed.status {
                PlanStatus::Ready => "READY",
                PlanStatus::NeedInput => "NEED_INPUT",
            };
            let summary = if parsed.status == PlanStatus::NeedInput {
                parsed.question.clone()
            } else {
                format!(
                    "{}（已拆解 {} 个子任务）",
                    parsed.goal_summary,
                    parsed.items.len()
                )
            };
            let feedback = parsed.question.clone();
            let canonical_json =
                serde_json::to_string(&parsed).map_err(|_| "无法序列化规划结果")?;
            Ok(ValidatedOutcome {
                canonical_json,
                status: status.to_owned(),
                summary,
                feedback,
                code_base_choice: CodeBaseChoice::Default,
                warnings: report.warnings,
            })
        }
        ContractKind::Impl => {
            let parsed: ImplContract = contract::extract_outcome(raw_reply, Some(outcome_file))?;
            let fact = ImplFact {
                actual_changed_files,
                diff_text,
                target_files: executor
                    .item
                    .as_ref()
                    .map(|i| i.target_files.clone())
                    .unwrap_or_default(),
                forbidden_paths: executor.forbidden_paths.clone(),
                strict_scope: executor.strict_scope,
            };
            let report = contract::validate_impl(&parsed, &fact);
            if !report.is_ok() {
                return Err(report.format_feedback());
            }
            let status = match parsed.status {
                ImplStatus::Done => "DONE",
                ImplStatus::Blocked => "BLOCKED",
                ImplStatus::NeedReplan => "NEED_REPLAN",
            };
            let summary = parsed.summary.clone();
            let feedback = if parsed.block_reason.trim().is_empty() {
                parsed.summary.clone()
            } else {
                parsed.block_reason.clone()
            };
            let canonical_json =
                serde_json::to_string(&parsed).map_err(|_| "无法序列化编码结果")?;
            Ok(ValidatedOutcome {
                canonical_json,
                status: status.to_owned(),
                summary,
                feedback,
                code_base_choice: CodeBaseChoice::Default,
                warnings: report.warnings,
            })
        }
        ContractKind::Review => {
            let parsed: ReviewContract = contract::extract_outcome(raw_reply, Some(outcome_file))?;
            let fact = ReviewFact {
                acceptance: executor
                    .item
                    .as_ref()
                    .map(|i| i.acceptance.clone())
                    .unwrap_or_default(),
                read_only: executor.read_only,
                actual_changed_files,
            };
            let report = contract::validate_review(&parsed, &fact);
            if !report.is_ok() {
                return Err(report.format_feedback());
            }
            let status = match parsed.status {
                ReviewStatus::Pass => "PASS",
                ReviewStatus::FixCode => "FIX_CODE",
                ReviewStatus::Replan => "REPLAN",
            };
            let summary = if parsed.feedback.trim().is_empty() {
                format!("验收结果：{status}（共核对 {} 项）", parsed.checks.len())
            } else {
                parsed.feedback.clone()
            };
            let feedback = parsed.feedback.clone();
            let code_base_choice = parsed.code_base;
            let canonical_json =
                serde_json::to_string(&parsed).map_err(|_| "无法序列化验收结果")?;
            Ok(ValidatedOutcome {
                canonical_json,
                status: status.to_owned(),
                summary,
                feedback,
                code_base_choice,
                warnings: report.warnings,
            })
        }
        ContractKind::Generic => {
            let parsed: Envelope = contract::extract_outcome(raw_reply, Some(outcome_file))?;
            let report = contract::validate_envelope(&parsed);
            if !report.is_ok() {
                return Err(report.format_feedback());
            }
            let canonical_json =
                serde_json::to_string(&parsed).map_err(|_| "无法序列化步骤结果")?;
            Ok(ValidatedOutcome {
                canonical_json,
                status: parsed.status,
                summary: parsed.summary,
                feedback: parsed.feedback,
                code_base_choice: CodeBaseChoice::Default,
                warnings: report.warnings,
            })
        }
    }
}

fn clone_for_clarification(
    tx: &Transaction<'_>,
    run: &str,
    key: &str,
    question: &str,
) -> Result<(), &'static str> {
    let steps = tasks::load_steps(tx, run).map_err(|_| STORE_ERROR)?;
    let Some(old) = steps.iter().find(|t| t.key == key) else {
        return Err(STORE_ERROR);
    };
    let mut names: HashSet<String> = steps.iter().map(|s| s.key.clone()).collect();
    let origins = rework::origins(tx, run).map_err(|_| STORE_ERROR)?;
    let base = origins.get(key).map(String::as_str).unwrap_or(key);
    let mut attempt = 2usize;
    let new_key = loop {
        let suffix = format!(" · 第 {attempt} 次");
        let end = base.floor_char_boundary((128 - suffix.len()).min(base.len()));
        let cand = format!("{}{suffix}", &base[..end]);
        if names.insert(cand.clone()) {
            break cand;
        }
        attempt += 1;
    };

    let (step_kind, executor_json, routes_json, parent_key, code_base_ref): (
        String,
        String,
        String,
        Option<String>,
        Option<String>,
    ) = tx
        .query_row(
            "SELECT step_kind,executor_json,routes_json,parent_key,code_base_ref FROM tasks WHERE run_id=?1 AND step_key=?2",
            params![run, key],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .map_err(|_| STORE_ERROR)?;
    let first: usize = tx
        .query_row(
            "SELECT COALESCE(MAX(ordinal)+1,0) FROM tasks WHERE run_id=?1",
            [run],
            |r| r.get(0),
        )
        .map_err(|_| STORE_ERROR)?;

    tx.execute(
        "INSERT INTO tasks(run_id,step_key,prompt,ordinal,agent,requires_approval,model,effort,step_kind,executor_json,routes_json,parent_key,code_base_ref)
         VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)",
        params![
            run,
            new_key,
            old.prompt,
            first,
            old.agent,
            old.requires_approval,
            old.model,
            old.effort,
            step_kind,
            executor_json,
            routes_json,
            parent_key,
            code_base_ref,
        ],
    )
    .map_err(|_| STORE_ERROR)?;
    tx.execute(
        "INSERT INTO task_dependencies(run_id,step_key,needs) VALUES(?1,?2,?3)",
        params![run, new_key, key],
    )
    .map_err(|_| STORE_ERROR)?;
    tx.execute(
        "INSERT INTO subscription_events(run_id,target_step,topic) VALUES(?1,?2,?3)",
        params![run, key, format!("flow.replaced.step.{new_key}")],
    )
    .map_err(|_| STORE_ERROR)?;
    tx.execute(
        "UPDATE task_dependencies SET needs=?3 WHERE run_id=?1 AND needs=?2
         AND step_key IN (SELECT step_key FROM tasks WHERE run_id=?1 AND status='pending' AND ordinal<?4)",
        params![run, key, new_key, first],
    )
    .map_err(|_| STORE_ERROR)?;
    tx.execute(
        "UPDATE tasks SET status='succeeded',result=?3 WHERE run_id=?1 AND step_key=?2 AND status='running'",
        params![run, key, format!("等待用户澄清：{question}")],
    )
    .map_err(|_| STORE_ERROR)?;
    tx.execute(
        "UPDATE run_queue SET phase='question',detail=?2 WHERE run_id=?1 AND phase='running'",
        params![run, question],
    )
    .map_err(|_| STORE_ERROR)?;
    trace::keep(
        tx,
        run,
        Span::schedule(Some(key), "等待用户澄清", true, question),
    );
    Ok(())
}

pub(crate) async fn perform_dynamic_agent(
    db: &Path,
    project: &Path,
    store: &Path,
    run: &str,
    key: &str,
    job: Job,
) -> Result<(), &'static str> {
    let executor: StepExecutor =
        serde_json::from_str(&job.executor_json).unwrap_or_default();
    let contract_kind = executor.contract.unwrap_or(ContractKind::Generic);
    let agent_name = executor
        .agent
        .clone()
        .unwrap_or_else(|| job.agent.clone());
    let limit = executor
        .timeout_seconds
        .map(Duration::from_secs)
        .unwrap_or(job.limit);

    let setup = setup_workspace(db, project, store, run, key, &job).await;
    let (path, mut base_prompt) = match setup {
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
    if job.restored {
        base_prompt.push_str("\n工作台曾在当前步骤暂停。先检查现有工作区和进度，再完成剩余工作。");
    }

    let step_base_ref = format!("refs/ifor-workbench/step-bases/{}", job.id);
    let effective_diff_base = resolve_valid_base(&path, job.code_base_ref.as_deref(), &step_base_ref).await;

    // For review steps, compute objective upstream diff once and inject it into `.loom/in/step.diff`.
    let review_diff_block = if contract_kind == ContractKind::Review {
        let upstream_base = tasks::ready(db)
            .ok()
            .and_then(|conn| upstream_impl_base_ref(&conn, run, key));
        if let Some(base_ref) = upstream_base {
            if let Ok((files, diff)) = git_diff_between(&path, &base_ref, false).await {
                let mut block = format!("\n\n客观代码改动文件（{} 个）：", files.len());
                for f in &files {
                    block.push_str(&format!("\n- {f}"));
                }
                let excerpt: String = diff.chars().take(DIFF_PROMPT_LIMIT).collect();
                if !excerpt.is_empty() {
                    block.push_str("\n\n客观代码 Diff 摘录：\n```diff\n");
                    block.push_str(&excerpt);
                    if diff.chars().count() > DIFF_PROMPT_LIMIT {
                        block.push_str("\n... (Diff 已截断，完整内容见 .loom/in/step.diff)");
                    }
                    block.push_str("\n```");
                }
                Some((diff, block))
            } else {
                None
            }
        } else {
            None
        }
    } else {
        None
    };

    let execute = |input: String| {
        let workspace = &path;
        let executor = &executor;
        let agent_name = &agent_name;
        let job = &job;
        let effective_diff_base = &effective_diff_base;
        let step_base_ref = &step_base_ref;
        let review_diff_block = &review_diff_block;
        async move {
            let mut extra_feedback: Option<String> = None;
            let schema_str = contract::schema_json(contract_kind);

            for attempt_idx in 0..=1 {
                let (_ctx_path, out_path) =
                    prepare_loom_io(db, run, key, workspace, executor)?;
                if let Some((full_diff, _)) = review_diff_block {
                    let _ = fs::write(workspace.join(".loom/in/step.diff"), full_diff);
                }

                let mut prompt = input.clone();
                if let Some((_, block)) = review_diff_block {
                    prompt.push_str(block);
                }
                prompt.push_str(&contract_instruction(contract_kind, &out_path));
                if let Some(ref fb) = extra_feedback {
                    prompt.push_str("\n\n");
                    prompt.push_str(fb);
                }

                let capture = std::sync::Mutex::default();
                let started = trace::now_ms();
                let turn = providers::worker_turn_with_schema(
                    agent_name,
                    workspace,
                    &prompt,
                    executor.read_only,
                    limit,
                    &job.tuning,
                    schema_str,
                    &capture,
                );
                let superseded = async {
                    let conn = tasks::ready(db)?;
                    loop {
                        tokio::time::sleep(Duration::from_secs(1)).await;
                        if !workers::still_running(&conn, run, key)? {
                            return Err("本轮已被新的步骤替代");
                        }
                    }
                };
                let reply = tokio::select! {
                    result = turn => result,
                    result = superseded => result,
                };
                let span_name = if attempt_idx == 0 {
                    "步骤执行"
                } else {
                    "步骤执行（校验纠偏）"
                };
                let span_res = reply.as_deref().map_err(|e| *e);
                trace::keep_at(
                    db,
                    run,
                    Span::model(
                        Some(key),
                        span_name,
                        agent_name,
                        Some(&job.tuning),
                        started,
                        capture.into_inner().unwrap_or_default(),
                        span_res,
                    ),
                );
                let reply = match reply {
                    Ok(text) => text,
                    Err(err) => {
                        cleanup_loom_io(workspace);
                        return Err(err);
                    }
                };

                // Read outcome file before cleaning `.loom/` so `.loom/` never enters git diff.
                let outcome_snapshot = out_path
                    .exists()
                    .then(|| fs::read(&out_path).ok())
                    .flatten();
                cleanup_loom_io(workspace);

                let diff_base = if contract_kind == ContractKind::Impl {
                    effective_diff_base.as_str()
                } else {
                    step_base_ref.as_str()
                };
                let (actual_changed_files, diff_text) =
                    git_diff_between(workspace, diff_base, true).await?;

                let temp_outcome = if let Some(bytes) = outcome_snapshot {
                    let dir = tempfile::tempdir().map_err(|_| STORE_ERROR)?;
                    let file = dir.path().join("outcome.json");
                    fs::write(&file, bytes).map_err(|_| STORE_ERROR)?;
                    Some((dir, file))
                } else {
                    None
                };
                let outcome_path = temp_outcome
                    .as_ref()
                    .map(|(_, f)| f.as_path())
                    .unwrap_or_else(|| Path::new(""));
                let validated = validate_contract_output(
                    contract_kind,
                    &reply,
                    outcome_path,
                    workspace,
                    executor,
                    actual_changed_files,
                    diff_text,
                );
                drop(temp_outcome);

                match validated {
                    Ok(outcome) => {
                        let commit = handoff::snapshot_commit(workspace).await?;
                        return Ok((outcome, commit));
                    }
                    Err(validation_err) if attempt_idx == 0 => {
                        trace::keep_at(
                            db,
                            run,
                            Span::schedule(Some(key), "交接校验重试", false, &validation_err),
                        );
                        extra_feedback = Some(validation_err);
                    }
                    Err(validation_err) => {
                        trace::keep_at(
                            db,
                            run,
                            Span::schedule(Some(key), "交接校验失败", false, &validation_err),
                        );
                        return Err("交接契约代码校验未通过（重试后仍失败），请查看追踪日志");
                    }
                }
            }
            Err("交接契约代码校验未通过")
        }
    };

    controlled_cli::run(
        db,
        run,
        &base_prompt,
        limit,
        execute,
        |tx, result| {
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
            let (outcome, commit) = match result {
                Ok(pair) => pair,
                Err(err) => {
                    fail_step(tx, run, key, err)?;
                    return Ok(());
                }
            };
            handoff::publish_snapshot(&path, job.id, &commit)?;
            tx.execute(
                "UPDATE tasks SET output_json=?3 WHERE run_id=?1 AND step_key=?2",
                params![run, key, outcome.canonical_json],
            )
            .map_err(|_| STORE_ERROR)?;

            let decision = rework::route_dynamic(
                tx,
                run,
                key,
                &outcome.status,
                &outcome.feedback,
                outcome.code_base_choice,
            )
            .map_err(|_| "无法执行动态路由")?;

            match decision {
                DynamicDecision::Next => {
                    let mut text = outcome.summary;
                    if !outcome.warnings.is_empty() {
                        text.push_str("\n\n[校验提示]");
                        for w in &outcome.warnings {
                            text.push_str(&format!("\n- {w}"));
                        }
                    }
                    tx.execute(
                        "UPDATE tasks SET status='succeeded',result=?3 WHERE run_id=?1 AND step_key=?2 AND status='running'",
                        params![run, key, text],
                    )
                    .map_err(|_| STORE_ERROR)?;
                    trace::keep(tx, run, Span::schedule(Some(key), "步骤成功", true, text));
                }
                DynamicDecision::WaitHumanReply => {
                    clone_for_clarification(tx, run, key, &outcome.feedback)?;
                }
                DynamicDecision::Returned { target, .. } => {
                    trace::keep(
                        tx,
                        run,
                        Span::schedule(
                            Some(key),
                            "打回上游",
                            false,
                            format!("打回「{target}」：{}", outcome.feedback),
                        ),
                    );
                }
                DynamicDecision::Stop(reason) => {
                    tx.execute(
                        "UPDATE tasks SET status='cancelled',result='流程打回已停止' WHERE run_id=?1 AND status='pending'",
                        [run],
                    )
                    .map_err(|_| STORE_ERROR)?;
                    fail_step(tx, run, key, &reason)?;
                }
            }
            Ok(())
        },
    )
    .await
}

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
            let superseded = async {
                let conn = tasks::ready(db)?;
                loop {
                    tokio::time::sleep(Duration::from_secs(1)).await;
                    if !workers::still_running(&conn, run, key)? {
                        return Err("本轮已被新的步骤替代");
                    }
                }
            };
            let res = tokio::select! {
                r = controlled_cli::timeout(limit, run_future) => r.map_err(|_| "本地命令执行超时")?,
                r = superseded => r,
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

fn fail_step(tx: &Connection, run: &str, key: &str, message: &str) -> Result<(), &'static str> {
    tx.execute(
        "UPDATE tasks SET status='failed',result=?3 WHERE run_id=?1 AND step_key=?2 AND status='running'",
        params![run, key, message],
    )
    .map_err(|_| STORE_ERROR)?;
    trace::keep(tx, run, Span::schedule(Some(key), "步骤失败", false, message));
    Ok(())
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use crate::flow::protocol;
    use std::{os::unix::fs::PermissionsExt, process::Command};

    #[tokio::test]
    async fn end_to_end_dynamic_team_workflow_with_fix_code_human_gates_and_release_command() {
        const FIXTURE: &str = "LOOM_TEST_DYNAMIC_BIN";
        if std::env::var_os(FIXTURE).is_none() {
            let bin = tempfile::tempdir().unwrap();
            let scripts = [
                (
                    "agy",
                    r#"cat <<'EOF'
{"event":"result","result":{"status":"SUCCESS","structured_output":{"status":"READY","goal_summary":"在仓库中新增 feature.txt 并验证内容","constraints":["只改 feature.txt"],"question":"","items":[{"id":"t1","title":"创建 feature.txt","spec":"写入 feature.txt 包含 DONE","target_files":[{"path":"feature.txt","mode":"create"}],"acceptance":["feature.txt 包含 DONE"],"verify_cmd":"","needs":[]}]}}}
EOF"#,
                ),
                (
                    "codex",
                    r#"input=$(cat)
printf '%s\n' '{"type":"thread.started","thread_id":"c8a8ff09-b02c-4d88-b095-b2436720da9e"}'
if echo "$input" | grep -q "缺少 DONE"; then
  printf 'DONE\n' > feature.txt
  cat <<'EOF' > .loom/out/outcome.json
{"status":"DONE","summary":"已修正 feature.txt 为 DONE","changed_files":["feature.txt"],"evidence":["cat feature.txt -> DONE"],"block_reason":""}
EOF
else
  printf 'WIP\n' > feature.txt
  cat <<'EOF' > .loom/out/outcome.json
{"status":"DONE","summary":"初版写入 feature.txt","changed_files":["feature.txt"],"evidence":["created feature.txt"],"block_reason":""}
EOF
fi
printf '%s\n' '{"type":"item.completed","item":{"type":"agent_message","text":"done"}}' '{"type":"turn.completed"}'"#,
                ),
                (
                    "claude",
                    r#"cat >/dev/null
if grep -q '^DONE$' feature.txt; then
  cat <<'EOF' > .loom/out/outcome.json
{"status":"PASS","checks":[{"criterion":"feature.txt 包含 DONE","passed":true,"evidence":"feature.txt 内容为 DONE"}],"feedback":"","code_base":"default"}
EOF
else
  cat <<'EOF' > .loom/out/outcome.json
{"status":"FIX_CODE","checks":[{"criterion":"feature.txt 包含 DONE","passed":false,"evidence":"当前内容为 WIP，缺少 DONE"}],"feedback":"feature.txt 缺少 DONE，请修正","code_base":"keep"}
EOF
fi
printf '%s\n' '{"type":"result","subtype":"success","result":"reviewed"}'"#,
                ),
            ];
            for (name, body) in scripts {
                let p = bin.path().join(name);
                fs::write(&p, format!("#!/bin/sh\nset -eu\n{body}\n")).unwrap();
                fs::set_permissions(&p, fs::Permissions::from_mode(0o755)).unwrap();
            }
            let out = Command::new(std::env::current_exe().unwrap())
                .args([
                    "--exact",
                    &format!(
                        "{}::end_to_end_dynamic_team_workflow_with_fix_code_human_gates_and_release_command",
                        module_path!().split_once("::").unwrap().1
                    ),
                    "--nocapture",
                ])
                .env(FIXTURE, bin.path())
                .env("PATH", format!("{}:/usr/bin:/bin", bin.path().display()))
                .env_remove("SHELL")
                .output()
                .unwrap();
            assert!(
                out.status.success(),
                "stdout:\n{}\nstderr:\n{}",
                String::from_utf8_lossy(&out.stdout),
                String::from_utf8_lossy(&out.stderr)
            );
            return;
        }

        let tmp = tempfile::tempdir().unwrap();
        let repo = tmp.path().join("repo");
        let store = tmp.path().join("trees");
        let db = tmp.path().join("tasks.db");
        let release_marker = tmp.path().join("released.txt");
        fs::create_dir(&repo).unwrap();
        for args in [
            vec!["init", "-q"],
            vec![
                "-c",
                "user.name=Test",
                "-c",
                "user.email=test@localhost",
                "-c",
                "commit.gpgsign=false",
                "commit",
                "--allow-empty",
                "-m",
                "base",
            ],
        ] {
            assert!(git(&repo).args(args).status().await.unwrap().success());
        }
        let repo = workspaces::project_root(&repo).await.unwrap();
        tasks::migrate(&db).unwrap();

        // Take built-in v2 dynamic team flow and append a downstream `command` release step.
        let mut spec = protocol::built_in_dynamic().unwrap();
        spec.steps.push(crate::flow::protocol::StepSpec {
            key: "执行发布".into(),
            kind: crate::flow::protocol::StepKind::Command,
            needs: vec!["人工总验收".into()],
            agent: None,
            model: None,
            effort: None,
            prompt: None,
            read_only: false,
            contract: None,
            strict_scope: false,
            run: Some(format!(
                "test -f feature.txt && grep -q '^DONE$' feature.txt && printf 'RELEASED' > '{}'",
                release_marker.display()
            )),
            timeout_seconds: Some(30),
            notify: vec![],
            from: None,
            mode: Default::default(),
            subflow: vec![],
            routes: BTreeMap::new(),
            requires_approval: false,
        });

        let run = run_queue::insert_dynamic(&db, &store, &repo, "新增 feature.txt", &spec)
            .await
            .unwrap();
        let listener = tokio::spawn(run_queue::listen(db.clone(), store.clone()));

        let wait_step_state = |target_key: &'static str, expected: &'static str| {
            let db = db.clone();
            let run = run.clone();
            async move {
                tokio::time::timeout(Duration::from_secs(20), async {
                    loop {
                        let conn = tasks::ready(&db).unwrap();
                        let steps = tasks::load_steps(&conn, &run).unwrap();
                        if steps
                            .iter()
                            .any(|s| s.key == target_key && s.state == expected)
                        {
                            return;
                        }
                        if run_queue::status(&conn, &run).unwrap().unwrap().stopped() {
                            panic!(
                                "run stopped early while waiting for {target_key}={expected}: {:?}",
                                steps
                                    .iter()
                                    .map(|s| (&s.key, &s.state, &s.result))
                                    .collect::<Vec<_>>()
                            );
                        }
                        tokio::time::sleep(Duration::from_millis(50)).await;
                    }
                })
                .await
                .unwrap();
            }
        };

        // 1. Wait for Agy to plan and pause at the human plan-confirmation gate.
        wait_step_state("确认拆解清单", "ready").await;
        resolve_human(
            &db,
            &repo,
            &run,
            "确认拆解清单",
            "APPROVE",
            "清单清晰，开始执行",
            serde_json::Value::Null,
        )
        .unwrap();

        // 2. Expect expand -> codex(WIP) -> claude(FIX_CODE) -> codex(DONE) -> claude(PASS) -> human final review.
        wait_step_state("人工总验收", "ready").await;
        let conn = tasks::ready(&db).unwrap();
        let mid_steps = tasks::load_steps(&conn, &run).unwrap();
        assert!(mid_steps
            .iter()
            .any(|s| s.key == "t1 / 子任务验收" && s.state == "returned"));
        assert!(mid_steps
            .iter()
            .any(|s| s.key == "t1 / 子任务验收 · 第 2 次" && s.state == "succeeded"));

        // 3. Human approves final review -> triggers command release step -> run succeeds.
        resolve_human(
            &db,
            &repo,
            &run,
            "人工总验收",
            "APPROVE",
            "总验收通过，放行发布",
            serde_json::Value::Null,
        )
        .unwrap();

        tokio::time::timeout(Duration::from_secs(20), async {
            loop {
                let conn = tasks::ready(&db).unwrap();
                if run_queue::status(&conn, &run).unwrap().unwrap().stopped() {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
        })
        .await
        .unwrap();
        listener.abort();

        let conn = tasks::ready(&db).unwrap();
        let status = run_queue::status(&conn, &run).unwrap().unwrap();
        assert_eq!(status.phase, "succeeded");
        assert_eq!(fs::read_to_string(&release_marker).unwrap(), "RELEASED");
        assert!(!repo.join("feature.txt").exists());
    }
}
