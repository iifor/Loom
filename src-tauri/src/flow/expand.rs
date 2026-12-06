// Dynamic subflow expansion and v2 FlowSpec persistence onto the SQLite task DAG.
// Wired into run_queue/workers in the subsequent executor integration step.
#![allow(dead_code)]

use crate::{
    agent::providers,
    flow::{
        contract::{ContractKind, PlanContract, PlanItem},
        protocol::{ExpandMode, FlowSpec, RouteAction, StepKind, StepSpec},
        rework,
    },
};
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet, VecDeque};

const STORE_ERROR: &str = "无法写入或展开动态流程步骤";

/// Immutable root anchor injected into every expanded subtask prompt to prevent context drift.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct PlanAnchor {
    pub goal_summary: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub constraints: Vec<String>,
}

/// Authoritative per-step execution config persisted in `tasks.executor_json`.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct StepExecutor {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent: Option<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub read_only: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub contract: Option<ContractKind>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub strict_scope: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub run: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub timeout_seconds: Option<u64>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub notify: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub from: Option<String>,
    #[serde(default)]
    pub mode: ExpandMode,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub subflow: Vec<StepSpec>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub forbidden_paths: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub anchor: Option<PlanAnchor>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub item: Option<PlanItem>,
}

impl StepExecutor {
    pub fn from_spec(spec: &StepSpec, forbidden_paths: &[String]) -> Self {
        Self {
            agent: spec.agent.clone(),
            read_only: spec.read_only,
            contract: spec.contract,
            strict_scope: spec.strict_scope,
            run: spec.run.clone(),
            timeout_seconds: spec.timeout_seconds,
            notify: spec.notify.clone(),
            from: spec.from.clone(),
            mode: spec.mode,
            subflow: spec.subflow.clone(),
            forbidden_paths: forbidden_paths.to_vec(),
            anchor: None,
            item: None,
        }
    }
}

pub fn step_kind_str(kind: StepKind) -> &'static str {
    match kind {
        StepKind::Agent => "agent",
        StepKind::Command => "command",
        StepKind::Human => "human",
        StepKind::Expand => "expand",
    }
}

fn legacy_agent_column(spec: &StepSpec) -> String {
    if spec.kind == StepKind::Agent {
        if let Some(agent) = spec.agent.as_deref() {
            if providers::command(agent).is_some() {
                return agent.to_owned();
            }
        }
    }
    providers::default_agent()
}

fn render_top_level_prompt(spec: &StepSpec, request: &str) -> String {
    let body = spec
        .prompt
        .as_deref()
        .or(spec.run.as_deref())
        .unwrap_or(&spec.key);
    if request.trim().is_empty() {
        body.to_owned()
    } else {
        format!("本次需求\n{}\n\n本步任务\n{}", request.trim(), body)
    }
}

/// Projects minimal, drift-resistant context for a single expanded subtask step.
pub fn render_subtask_prompt(
    anchor: &PlanAnchor,
    item: &PlanItem,
    sub: &StepSpec,
) -> String {
    let mut out = String::new();
    if !anchor.goal_summary.trim().is_empty() {
        out.push_str("总目标锚点（不可偏离）\n");
        out.push_str(anchor.goal_summary.trim());
        out.push_str("\n\n");
    }
    if !anchor.constraints.is_empty() {
        out.push_str("全局约束\n");
        for c in &anchor.constraints {
            out.push_str(&format!("- {}\n", c.trim()));
        }
        out.push('\n');
    }
    out.push_str(&format!("当前子任务 [{}]：{}\n", item.id, item.title));
    out.push_str("子任务说明\n");
    out.push_str(item.spec.trim());
    out.push('\n');
    if !item.target_files.is_empty() {
        out.push_str("\n目标文件范围\n");
        for tf in &item.target_files {
            let mode = match tf.mode {
                crate::flow::contract::FileMode::Modify => "修改",
                crate::flow::contract::FileMode::Create => "新建",
            };
            out.push_str(&format!("- [{mode}] {}\n", tf.path));
        }
    }
    if !item.acceptance.is_empty() {
        out.push_str("\n验收条件（逐条核对）\n");
        for (idx, acc) in item.acceptance.iter().enumerate() {
            out.push_str(&format!("{}. {}\n", idx + 1, acc.trim()));
        }
    }
    if !item.verify_cmd.trim().is_empty() {
        out.push_str(&format!("\n建议验证命令：{}\n", item.verify_cmd.trim()));
    }
    let instruction = sub
        .prompt
        .as_deref()
        .or(sub.run.as_deref())
        .unwrap_or(&sub.key);
    out.push_str(&format!("\n本步角色指令（{}）\n{}", sub.key, instruction.trim()));
    out
}

/// Persists a validated v2 `FlowSpec`'s top-level steps into `tasks` and `task_dependencies`.
pub fn write_flow_steps(
    tx: &Connection,
    run: &str,
    spec: &FlowSpec,
    request: &str,
    first_ordinal: usize,
) -> Result<(), String> {
    spec.validate()?;
    for (idx, step) in spec.steps.iter().enumerate() {
        let executor = StepExecutor::from_spec(step, &spec.forbidden_paths);
        let executor_json = serde_json::to_string(&executor).map_err(|_| STORE_ERROR)?;
        let routes_json = serde_json::to_string(&step.routes).map_err(|_| STORE_ERROR)?;
        let prompt = render_top_level_prompt(step, request);
        let legacy_agent = legacy_agent_column(step);
        tx.execute(
            "INSERT INTO tasks(run_id,step_key,prompt,ordinal,agent,requires_approval,model,effort,step_kind,executor_json,routes_json)
             VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)",
            params![
                run,
                step.key,
                prompt,
                first_ordinal + idx,
                legacy_agent,
                step.requires_approval,
                step.model,
                step.effort,
                step_kind_str(step.kind),
                executor_json,
                routes_json,
            ],
        )
        .map_err(|_| STORE_ERROR)?;
    }
    for step in &spec.steps {
        for dep in &step.needs {
            tx.execute(
                "INSERT INTO task_dependencies(run_id,step_key,needs) VALUES(?1,?2,?3)",
                params![run, step.key, dep],
            )
            .map_err(|_| STORE_ERROR)?;
        }
    }
    Ok(())
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ExpansionSummary {
    pub item_count: usize,
    pub step_keys: Vec<String>,
    pub terminal_keys: Vec<String>,
}

/// Dynamically expands a ready/running `expand` step into concrete subtask steps in `tasks`,
/// rewires downstream pending dependents onto the expansion's terminal steps, and marks the
/// `expand` step itself as `succeeded` within the same transaction.
pub fn expand_step(
    tx: &Transaction<'_>,
    run: &str,
    expand_key: &str,
) -> Result<ExpansionSummary, String> {
    let (step_kind, status, executor_raw): (String, String, String) = tx
        .query_row(
            "SELECT step_kind,status,executor_json FROM tasks WHERE run_id=?1 AND step_key=?2",
            params![run, expand_key],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .map_err(|_| "未找到要展开的步骤".to_owned())?;
    if step_kind != "expand" {
        return Err("仅 expand 类型步骤支持动态展开".into());
    }
    if !matches!(status.as_str(), "pending" | "running") {
        return Err("该展开步骤已结束，不能重复展开".into());
    }
    let executor: StepExecutor =
        serde_json::from_str(&executor_raw).map_err(|_| "无法解析 expand 执行配置")?;
    let from = executor
        .from
        .as_deref()
        .ok_or("expand 步骤缺少 from 数据源")?;
    if executor.subflow.is_empty() {
        return Err("expand 步骤缺少 subflow 定义".into());
    }

    let (anchor, items) = load_plan_items(tx, run, expand_key, from)?;
    if items.is_empty() {
        return Err("上游拆解结果中不包含任何子任务（items 为空）".into());
    }
    let ordered_items = topo_order_items(&items)?;

    let mut existing_keys: HashSet<String> = {
        let mut stmt = tx
            .prepare("SELECT step_key FROM tasks WHERE run_id=?1")
            .map_err(|_| STORE_ERROR)?;
        let rows = stmt
            .query_map([run], |r| r.get(0))
            .map_err(|_| STORE_ERROR)?;
        rows.collect::<Result<_, _>>().map_err(|_| STORE_ERROR)?
    };
    let mut next_ordinal: usize = tx
        .query_row(
            "SELECT COALESCE(MAX(ordinal)+1,0) FROM tasks WHERE run_id=?1",
            [run],
            |r| r.get(0),
        )
        .map_err(|_| STORE_ERROR)?;

    let sub_keys: HashSet<&str> = executor.subflow.iter().map(|s| s.key.as_str()).collect();
    let sub_entry_keys: Vec<&str> = executor
        .subflow
        .iter()
        .filter(|s| s.needs.is_empty())
        .map(|s| s.key.as_str())
        .collect();
    let sub_parents: HashSet<&str> = executor
        .subflow
        .iter()
        .flat_map(|s| s.needs.iter().map(String::as_str))
        .collect();
    let sub_terminal_keys: Vec<&str> = executor
        .subflow
        .iter()
        .filter(|s| !sub_parents.contains(s.key.as_str()))
        .map(|s| s.key.as_str())
        .collect();

    let mut all_created_keys = Vec::new();
    let mut item_terminals: HashMap<String, Vec<String>> = HashMap::new();
    let mut prev_terminals: Vec<String> = vec![expand_key.to_owned()];

    for item in &ordered_items {
        let mut local_key_map: HashMap<&str, String> = HashMap::new();
        for sub in &executor.subflow {
            let concrete = unique_subtask_key(&item.id, &sub.key, &mut existing_keys);
            local_key_map.insert(sub.key.as_str(), concrete);
        }

        // Insert concrete subtask rows.
        for sub in &executor.subflow {
            let concrete_key = &local_key_map[sub.key.as_str()];
            let mut sub_exec = StepExecutor::from_spec(sub, &executor.forbidden_paths);
            sub_exec.anchor = Some(anchor.clone());
            sub_exec.item = Some(item.clone());
            let sub_exec_json = serde_json::to_string(&sub_exec).map_err(|_| STORE_ERROR)?;
            let rewritten_routes = rewrite_subflow_routes(&sub.routes, &sub_keys, &local_key_map);
            let routes_json =
                serde_json::to_string(&rewritten_routes).map_err(|_| STORE_ERROR)?;
            let prompt = render_subtask_prompt(&anchor, item, sub);
            let legacy_agent = legacy_agent_column(sub);

            tx.execute(
                "INSERT INTO tasks(run_id,step_key,prompt,ordinal,agent,requires_approval,model,effort,step_kind,executor_json,routes_json,parent_key)
                 VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12)",
                params![
                    run,
                    concrete_key,
                    prompt,
                    next_ordinal,
                    legacy_agent,
                    sub.requires_approval,
                    sub.model,
                    sub.effort,
                    step_kind_str(sub.kind),
                    sub_exec_json,
                    routes_json,
                    expand_key,
                ],
            )
            .map_err(|_| STORE_ERROR)?;
            next_ordinal += 1;
            all_created_keys.push(concrete_key.clone());
        }

        // Determine upstream dependencies for this item's entry sub-steps.
        let entry_deps: Vec<String> = match executor.mode {
            ExpandMode::Sequential => prev_terminals.clone(),
            ExpandMode::Dag => {
                if item.needs.is_empty() {
                    vec![expand_key.to_owned()]
                } else {
                    let mut deps = Vec::new();
                    for dep_id in &item.needs {
                        if let Some(terms) = item_terminals.get(dep_id) {
                            deps.extend(terms.iter().cloned());
                        }
                    }
                    if deps.is_empty() {
                        vec![expand_key.to_owned()]
                    } else {
                        deps
                    }
                }
            }
        };

        for sub in &executor.subflow {
            let concrete_key = &local_key_map[sub.key.as_str()];
            let mut deps = Vec::new();
            if sub_entry_keys.contains(&sub.key.as_str()) {
                deps.extend(entry_deps.iter().cloned());
            } else {
                for local_dep in &sub.needs {
                    deps.push(local_key_map[local_dep.as_str()].clone());
                }
            }
            for dep in deps {
                tx.execute(
                    "INSERT OR IGNORE INTO task_dependencies(run_id,step_key,needs) VALUES(?1,?2,?3)",
                    params![run, concrete_key, dep],
                )
                .map_err(|_| STORE_ERROR)?;
            }
        }

        let current_terminals: Vec<String> = sub_terminal_keys
            .iter()
            .map(|k| local_key_map[k].clone())
            .collect();
        prev_terminals = current_terminals.clone();
        item_terminals.insert(item.id.clone(), current_terminals);
    }

    // Final terminal keys that downstream consumers (e.g. 人工总验收) must wait on.
    let final_terminals: Vec<String> = match executor.mode {
        ExpandMode::Sequential => prev_terminals,
        ExpandMode::Dag => {
            let referenced: HashSet<&str> = ordered_items
                .iter()
                .flat_map(|i| i.needs.iter().map(String::as_str))
                .collect();
            let mut sinks = Vec::new();
            for item in &ordered_items {
                if !referenced.contains(item.id.as_str()) {
                    if let Some(terms) = item_terminals.get(&item.id) {
                        sinks.extend(terms.iter().cloned());
                    }
                }
            }
            sinks
        }
    };

    // Rewire any pending downstream steps that depended on `expand_key` to wait on `final_terminals`.
    let consumers: Vec<String> = {
        let mut stmt = tx
            .prepare(
                "SELECT d.step_key FROM task_dependencies d
                 JOIN tasks t ON t.run_id=d.run_id AND t.step_key=d.step_key
                 WHERE d.run_id=?1 AND d.needs=?2 AND t.status='pending'
                   AND (t.parent_key IS NULL OR t.parent_key<>?2)",
            )
            .map_err(|_| STORE_ERROR)?;
        let rows = stmt
            .query_map(params![run, expand_key], |r| r.get(0))
            .map_err(|_| STORE_ERROR)?;
        rows.collect::<Result<_, _>>().map_err(|_| STORE_ERROR)?
    };
    for consumer in &consumers {
        tx.execute(
            "DELETE FROM task_dependencies WHERE run_id=?1 AND step_key=?2 AND needs=?3",
            params![run, consumer, expand_key],
        )
        .map_err(|_| STORE_ERROR)?;
        for term in &final_terminals {
            tx.execute(
                "INSERT OR IGNORE INTO task_dependencies(run_id,step_key,needs) VALUES(?1,?2,?3)",
                params![run, consumer, term],
            )
            .map_err(|_| STORE_ERROR)?;
        }
    }

    // Transition the expand step to succeeded (valid via pending->running->succeeded trigger).
    let summary_text = format!(
        "已展开 {} 个子任务，共 {} 个执行步骤",
        ordered_items.len(),
        all_created_keys.len()
    );
    if status == "pending" {
        tx.execute(
            "UPDATE tasks SET status='running' WHERE run_id=?1 AND step_key=?2",
            params![run, expand_key],
        )
        .map_err(|_| "展开步骤尚未就绪，无法展开")?;
    }
    tx.execute(
        "UPDATE tasks SET status='succeeded',result=?3 WHERE run_id=?1 AND step_key=?2",
        params![run, expand_key, summary_text],
    )
    .map_err(|_| STORE_ERROR)?;

    Ok(ExpansionSummary {
        item_count: ordered_items.len(),
        step_keys: all_created_keys,
        terminal_keys: final_terminals,
    })
}

fn rewrite_subflow_routes(
    routes: &BTreeMap<String, RouteAction>,
    sub_keys: &HashSet<&str>,
    local_key_map: &HashMap<&str, String>,
) -> BTreeMap<String, RouteAction> {
    routes
        .iter()
        .map(|(status, action)| {
            let rewritten = match action {
                RouteAction::Return {
                    target,
                    max,
                    code_base,
                } if sub_keys.contains(target.as_str()) => RouteAction::Return {
                    target: local_key_map[target.as_str()].clone(),
                    max: *max,
                    code_base: *code_base,
                },
                other => other.clone(),
            };
            (status.clone(), rewritten)
        })
        .collect()
}

fn unique_subtask_key(item_id: &str, sub_key: &str, existing: &mut HashSet<String>) -> String {
    let base = format!("{item_id} / {sub_key}");
    let base_end = base.floor_char_boundary(128.min(base.len()));
    let candidate = base[..base_end].to_owned();
    if existing.insert(candidate.clone()) {
        return candidate;
    }
    let mut n = 2usize;
    loop {
        let suffix = format!(" ({n})");
        let end = base.floor_char_boundary((128 - suffix.len()).min(base.len()));
        let key = format!("{}{suffix}", &base[..end]);
        if existing.insert(key.clone()) {
            return key;
        }
        n += 1;
    }
}

fn load_plan_items(
    tx: &Connection,
    run: &str,
    expand_key: &str,
    from: &str,
) -> Result<(PlanAnchor, Vec<PlanItem>), String> {
    let source_logical = from.split('.').next().unwrap_or_default();
    let origins = rework::origins(tx, run).map_err(|_| STORE_ERROR)?;

    // Check if an intervening human step (direct dependency of expand_key) overrode the plan.
    let mut direct_deps = tx
        .prepare(
            "SELECT t.step_key,t.step_kind,t.output_json FROM task_dependencies d
             JOIN tasks t ON t.run_id=d.run_id AND t.step_key=d.needs
             WHERE d.run_id=?1 AND d.step_key=?2 ORDER BY t.ordinal DESC",
        )
        .map_err(|_| STORE_ERROR)?;
    let dep_rows: Vec<(String, String, Option<String>)> = direct_deps
        .query_map(params![run, expand_key], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?))
        })
        .map_err(|_| STORE_ERROR)?
        .collect::<Result<_, _>>()
        .map_err(|_| STORE_ERROR)?;

    for (_key, kind, output) in dep_rows {
        if kind == "human" {
            if let Some(raw) = output {
                if let Some(parsed) = try_extract_plan(&raw) {
                    return Ok(parsed);
                }
            }
        }
    }

    // Otherwise resolve the latest succeeded attempt of the referenced `from` logical step.
    let mut stmt = tx
        .prepare(
            "SELECT step_key,output_json FROM tasks
             WHERE run_id=?1 AND status='succeeded' AND output_json IS NOT NULL
             ORDER BY ordinal DESC",
        )
        .map_err(|_| STORE_ERROR)?;
    let rows: Vec<(String, String)> = stmt
        .query_map([run], |r| Ok((r.get(0)?, r.get(1)?)))
        .map_err(|_| STORE_ERROR)?
        .collect::<Result<_, _>>()
        .map_err(|_| STORE_ERROR)?;

    for (key, raw) in rows {
        let logical = origins.get(&key).map(String::as_str).unwrap_or(&key);
        if logical == source_logical {
            return try_extract_plan(&raw).ok_or_else(|| {
                format!("步骤「{key}」的 output_json 不包含可展开的子任务清单")
            });
        }
    }

    let _exists: Option<String> = tx
        .query_row(
            "SELECT step_key FROM tasks WHERE run_id=?1 AND step_key=?2",
            params![run, source_logical],
            |r| r.get(0),
        )
        .optional()
        .map_err(|_| STORE_ERROR)?;
    Err(format!("未找到上游步骤「{source_logical}」的规划输出"))
}

fn try_extract_plan(raw: &str) -> Option<(PlanAnchor, Vec<PlanItem>)> {
    if let Ok(plan) = serde_json::from_str::<PlanContract>(raw) {
        if !plan.items.is_empty() {
            return Some((
                PlanAnchor {
                    goal_summary: plan.goal_summary,
                    constraints: plan.constraints,
                },
                plan.items,
            ));
        }
    }
    let val: serde_json::Value = serde_json::from_str(raw).ok()?;
    let data = val.get("data").unwrap_or(&val);
    let items_val = data.get("items")?;
    let items: Vec<PlanItem> = serde_json::from_value(items_val.clone()).ok()?;
    if items.is_empty() {
        return None;
    }
    let goal_summary = data
        .get("goal_summary")
        .and_then(|v| v.as_str())
        .or_else(|| val.get("summary").and_then(|v| v.as_str()))
        .unwrap_or_default()
        .to_owned();
    let constraints = data
        .get("constraints")
        .and_then(|v| serde_json::from_value::<Vec<String>>(v.clone()).ok())
        .unwrap_or_default();
    Some((
        PlanAnchor {
            goal_summary,
            constraints,
        },
        items,
    ))
}

fn topo_order_items(items: &[PlanItem]) -> Result<Vec<PlanItem>, String> {
    let by_id: HashMap<&str, usize> = items
        .iter()
        .enumerate()
        .map(|(i, item)| (item.id.as_str(), i))
        .collect();
    let mut in_degree = vec![0usize; items.len()];
    let mut children: Vec<Vec<usize>> = vec![Vec::new(); items.len()];

    for (idx, item) in items.iter().enumerate() {
        for dep in &item.needs {
            let &dep_idx = by_id
                .get(dep.as_str())
                .ok_or_else(|| format!("子任务「{}」依赖的「{dep}」不存在", item.id))?;
            in_degree[idx] += 1;
            children[dep_idx].push(idx);
        }
    }

    let mut queue: VecDeque<usize> = in_degree
        .iter()
        .enumerate()
        .filter_map(|(i, &d)| (d == 0).then_some(i))
        .collect();
    let mut ordered = Vec::with_capacity(items.len());
    while let Some(i) = queue.pop_front() {
        ordered.push(items[i].clone());
        for &child in &children[i] {
            in_degree[child] -= 1;
            if in_degree[child] == 0 {
                queue.push_back(child);
            }
        }
    }
    if ordered.len() != items.len() {
        return Err("子任务列表存在循环依赖，无法展开".into());
    }
    Ok(ordered)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        flow::{
            contract::{FileMode, PlanStatus, TargetFile},
            protocol,
        },
        run::tasks,
    };

    fn sample_plan() -> PlanContract {
        PlanContract {
            status: PlanStatus::Ready,
            goal_summary: "为工作流引擎新增支付回调支持".into(),
            constraints: vec!["不修改旧表结构".into()],
            question: String::new(),
            items: vec![
                PlanItem {
                    id: "t2".into(),
                    title: "实现回调处理".into(),
                    spec: "在 handler 中校验签名并更新状态".into(),
                    target_files: vec![TargetFile {
                        path: "src/handler.rs".into(),
                        mode: FileMode::Modify,
                    }],
                    acceptance: vec!["验签失败返回 401".into()],
                    verify_cmd: "cargo test handler".into(),
                    needs: vec!["t1".into()],
                },
                PlanItem {
                    id: "t1".into(),
                    title: "定义回调数据结构".into(),
                    spec: "新增回调结构体与序列化".into(),
                    target_files: vec![TargetFile {
                        path: "src/types.rs".into(),
                        mode: FileMode::Create,
                    }],
                    acceptance: vec!["反序列化单元测试通过".into()],
                    verify_cmd: String::new(),
                    needs: vec![],
                },
            ],
        }
    }

    #[test]
    fn sequential_expand_orders_by_deps_projects_context_and_rewires_final_human_gate() {
        let dir = tempfile::tempdir().unwrap();
        let db = dir.path().join("tasks.db");
        tasks::migrate(&db).unwrap();
        let mut conn = tasks::ready(&db).unwrap();
        let spec = protocol::built_in_dynamic().unwrap();

        let run = uuid::Uuid::new_v4().to_string();
        let tx = conn.transaction().unwrap();
        tx.execute(
            "INSERT INTO runs(id,project,title) VALUES(?1,'repo','test')",
            [&run],
        )
        .unwrap();
        write_flow_steps(&tx, &run, &spec, "实现支付回调", 0).unwrap();

        // Simulate 拆解规划 & 确认拆解清单 completing.
        let plan_json = serde_json::to_string(&sample_plan()).unwrap();
        tx.execute(
            "UPDATE tasks SET status='running' WHERE run_id=?1 AND step_key='拆解规划'",
            [&run],
        )
        .unwrap();
        tx.execute(
            "UPDATE tasks SET status='succeeded',output_json=?2 WHERE run_id=?1 AND step_key='拆解规划'",
            params![&run, plan_json],
        )
        .unwrap();
        tx.execute(
            "UPDATE tasks SET status='running' WHERE run_id=?1 AND step_key='确认拆解清单'",
            [&run],
        )
        .unwrap();
        tx.execute(
            "UPDATE tasks SET status='succeeded' WHERE run_id=?1 AND step_key='确认拆解清单'",
            [&run],
        )
        .unwrap();

        let summary = expand_step(&tx, &run, "子任务执行").unwrap();
        tx.commit().unwrap();

        assert_eq!(summary.item_count, 2);
        // t1 must come before t2 because t2 needs t1, even though t2 appeared first in array.
        assert_eq!(
            summary.step_keys,
            vec!["t1 / 编码", "t1 / 子任务验收", "t2 / 编码", "t2 / 子任务验收"]
        );
        assert_eq!(summary.terminal_keys, vec!["t2 / 子任务验收"]);

        let loaded = tasks::load_steps(&conn, &run).unwrap();
        let step = |key: &str| loaded.iter().find(|s| s.key == key).unwrap();

        assert_eq!(step("子任务执行").state, "succeeded");
        assert_eq!(step("t1 / 编码").state, "ready");
        assert_eq!(step("t1 / 编码").agent, "codex");
        assert!(step("t1 / 编码").prompt.contains("总目标锚点"));
        assert!(step("t1 / 编码").prompt.contains("定义回调数据结构"));
        assert!(!step("t1 / 编码").prompt.contains("实现回调处理"));

        assert_eq!(step("t1 / 子任务验收").needs, vec!["t1 / 编码"]);
        assert_eq!(step("t1 / 子任务验收").agent, "claude");
        assert_eq!(step("t2 / 编码").needs, vec!["t1 / 子任务验收"]);
        assert_eq!(step("t2 / 子任务验收").needs, vec!["t2 / 编码"]);
        // Downstream human review must now wait on the last expanded review step.
        assert_eq!(step("人工总验收").needs, vec!["t2 / 子任务验收"]);

        // Subflow routes should map local `编码` -> `t1 / 编码`, while outer `拆解规划` stays global.
        let routes_raw: String = conn
            .query_row(
                "SELECT routes_json FROM tasks WHERE run_id=?1 AND step_key='t1 / 子任务验收'",
                [&run],
                |r| r.get(0),
            )
            .unwrap();
        let routes: BTreeMap<String, RouteAction> = serde_json::from_str(&routes_raw).unwrap();
        assert_eq!(
            routes.get("FIX_CODE"),
            Some(&RouteAction::Return {
                target: "t1 / 编码".into(),
                max: 2,
                code_base: crate::flow::contract::CodeBaseChoice::Keep,
            })
        );
        assert_eq!(
            routes.get("REPLAN"),
            Some(&RouteAction::Return {
                target: "拆解规划".into(),
                max: 1,
                code_base: crate::flow::contract::CodeBaseChoice::Reset,
            })
        );
    }

    #[test]
    fn human_confirmation_can_override_plan_items_before_expand() {
        let dir = tempfile::tempdir().unwrap();
        let db = dir.path().join("tasks.db");
        tasks::migrate(&db).unwrap();
        let mut conn = tasks::ready(&db).unwrap();
        let spec = protocol::built_in_dynamic().unwrap();

        let run = uuid::Uuid::new_v4().to_string();
        let tx = conn.transaction().unwrap();
        tx.execute(
            "INSERT INTO runs(id,project,title) VALUES(?1,'repo','human-override')",
            [&run],
        )
        .unwrap();
        write_flow_steps(&tx, &run, &spec, "需求", 0).unwrap();

        let original_json = serde_json::to_string(&sample_plan()).unwrap();
        let edited_plan = PlanContract {
            items: vec![sample_plan().items[1].clone()],
            ..sample_plan()
        };
        let human_override = serde_json::json!({
            "status": "APPROVE",
            "summary": "人工精简为 1 个子任务",
            "feedback": "",
            "data": edited_plan
        })
        .to_string();

        tx.execute(
            "UPDATE tasks SET status='running' WHERE run_id=?1 AND step_key='拆解规划'",
            [&run],
        )
        .unwrap();
        tx.execute(
            "UPDATE tasks SET status='succeeded',output_json=?2 WHERE run_id=?1 AND step_key='拆解规划'",
            params![&run, original_json],
        )
        .unwrap();
        tx.execute(
            "UPDATE tasks SET status='running' WHERE run_id=?1 AND step_key='确认拆解清单'",
            [&run],
        )
        .unwrap();
        tx.execute(
            "UPDATE tasks SET status='succeeded',output_json=?2 WHERE run_id=?1 AND step_key='确认拆解清单'",
            params![&run, human_override],
        )
        .unwrap();

        let summary = expand_step(&tx, &run, "子任务执行").unwrap();
        tx.commit().unwrap();

        assert_eq!(summary.item_count, 1);
        assert_eq!(summary.step_keys, vec!["t1 / 编码", "t1 / 子任务验收"]);
    }

    #[test]
    fn dag_mode_expand_runs_independent_items_in_parallel_and_joins_sinks() {
        let dir = tempfile::tempdir().unwrap();
        let db = dir.path().join("tasks.db");
        tasks::migrate(&db).unwrap();
        let mut conn = tasks::ready(&db).unwrap();
        let mut spec = protocol::built_in_dynamic().unwrap();
        spec.steps[2].mode = ExpandMode::Dag;

        let run = uuid::Uuid::new_v4().to_string();
        let tx = conn.transaction().unwrap();
        tx.execute(
            "INSERT INTO runs(id,project,title) VALUES(?1,'repo','dag')",
            [&run],
        )
        .unwrap();
        write_flow_steps(&tx, &run, &spec, "并行任务", 0).unwrap();

        let mut plan = sample_plan();
        plan.items[0].needs.clear(); // t1 and t2 are independent
        let plan_json = serde_json::to_string(&plan).unwrap();

        tx.execute(
            "UPDATE tasks SET status='running' WHERE run_id=?1 AND step_key='拆解规划'",
            [&run],
        )
        .unwrap();
        tx.execute(
            "UPDATE tasks SET status='succeeded',output_json=?2 WHERE run_id=?1 AND step_key='拆解规划'",
            params![&run, plan_json],
        )
        .unwrap();
        tx.execute(
            "UPDATE tasks SET status='running' WHERE run_id=?1 AND step_key='确认拆解清单'",
            [&run],
        )
        .unwrap();
        tx.execute(
            "UPDATE tasks SET status='succeeded' WHERE run_id=?1 AND step_key='确认拆解清单'",
            [&run],
        )
        .unwrap();

        let summary = expand_step(&tx, &run, "子任务执行").unwrap();
        tx.commit().unwrap();

        let loaded = tasks::load_steps(&conn, &run).unwrap();
        let step = |key: &str| loaded.iter().find(|s| s.key == key).unwrap();

        assert_eq!(step("t1 / 编码").state, "ready");
        assert_eq!(step("t2 / 编码").state, "ready");
        assert_eq!(
            step("人工总验收").needs,
            vec!["t1 / 子任务验收", "t2 / 子任务验收"]
        );
        assert_eq!(summary.terminal_keys.len(), 2);
    }
}
