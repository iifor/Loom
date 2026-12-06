use crate::{flow::templates::Template, run::tasks};
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::Path;

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Rule {
    pub target: String,
    pub max_returns: usize,
    // A reply ending with this marker returns the step when its success marker is absent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub failure: Option<String>,
}

// A failure marker is one line that cannot be mistaken for a return request or the success marker.
pub(crate) fn valid_failure(failure: &str, verdict: Option<&str>) -> bool {
    !failure.is_empty()
        && failure.trim() == failure
        && failure.len() <= 128
        && !failure.chars().any(char::is_control)
        && !failure.starts_with("LOOM_RETURN:")
        && !failure.starts_with("IFOR_RETURN:")
        && verdict != Some(failure)
}

pub(crate) fn historical(state: &str) -> bool {
    matches!(state, "returned" | "superseded")
}

pub(crate) fn requested(text: &str, failed_verdict: bool, rule: &Rule) -> bool {
    let last = text.trim_end().lines().last().unwrap_or_default().trim();
    last.strip_prefix("LOOM_RETURN:")
        .or_else(|| last.strip_prefix("IFOR_RETURN:"))
        .is_some_and(|reason| !reason.trim().is_empty())
        || (failed_verdict && rule.failure.as_deref() == Some(last))
}

pub(crate) enum Decision {
    Unconfigured,
    Returned,
    Stop(String),
}

const REPLACED: &str = "flow.replaced.step.";
const RETURNED: &str = "flow.replaced.return.";

// Each replacement event points from the old attempt (target_step) to the new one (topic).
// Resolve identity from recorded edges, even if a user named a step like a generated attempt.
pub(crate) fn origins(conn: &Connection, run: &str) -> rusqlite::Result<HashMap<String, String>> {
    let mut stmt = conn.prepare("SELECT target_step,topic FROM subscription_events WHERE run_id=? AND topic GLOB 'flow.replaced.*' ORDER BY rowid")?;
    let mut result = HashMap::new();
    for row in stmt.query_map([run], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
    })? {
        let (old, topic) = row?;
        if let Some(new) = topic
            .strip_prefix(RETURNED)
            .or_else(|| topic.strip_prefix(REPLACED))
        {
            let original = result.get(&old).cloned().unwrap_or(old);
            result.insert(new.to_owned(), original);
        }
    }
    Ok(result)
}

// All graph changes and the return receipt commit together with the worker's result.
pub(crate) fn route(
    tx: &Transaction<'_>,
    run: &str,
    source: &str,
    report: &str,
    failed_verdict: bool,
    artifact: Option<&Path>,
) -> rusqlite::Result<Decision> {
    let template: Option<String> = tx
        .query_row(
            "SELECT template FROM run_queue WHERE run_id=?",
            [run],
            |r| r.get(0),
        )
        .optional()?
        .flatten();
    let Some(raw) = template else {
        return Ok(Decision::Unconfigured);
    };
    let template: Template =
        serde_json::from_str(&raw).map_err(|_| rusqlite::Error::InvalidQuery)?;
    let original = origins(tx, run)?;
    let logical = |key: &str| original.get(key).cloned().unwrap_or_else(|| key.to_owned());
    let name = logical(source);
    let Some(rule) = template
        .return_rule(&name)
        .filter(|rule| requested(report, failed_verdict, rule))
    else {
        return Ok(Decision::Unconfigured);
    };
    let steps = tasks::load_steps(tx, run)?;
    let active: Vec<_> = steps.iter().filter(|t| !historical(&t.state)).collect();
    let stop = |message: String| Ok(Decision::Stop(format!("{message}\n\n{report}")));
    let Some(target) = active.iter().find(|t| logical(&t.key) == rule.target) else {
        return stop("打回目标已从当前流程移除".into());
    };
    if active
        .iter()
        .any(|t| matches!(t.state.as_str(), "failed" | "cancelled"))
    {
        return stop("流程已有失败或取消的步骤，打回已停止".into());
    }
    let used = steps
        .iter()
        .filter(|s| s.state == "returned" && logical(&s.key) == name)
        .count();
    if used >= rule.max_returns {
        return stop(format!(
            "「{name}」已达到最大打回次数（{used}/{}），流程停止。",
            rule.max_returns
        ));
    }
    let mut affected = HashSet::from([target.key.clone()]);
    loop {
        let before = affected.len();
        for step in &active {
            if step.needs.iter().any(|k| affected.contains(k)) {
                affected.insert(step.key.clone());
            }
        }
        if affected.len() == before {
            break;
        }
    }
    if !affected.contains(source) || target.key == source {
        return stop("当前依赖关系已变更，打回目标必须是上游步骤".into());
    }
    let mut names: HashSet<_> = steps.iter().map(|s| s.key.clone()).collect();
    let mut replacements = HashMap::new();
    let mut copies = Vec::new();
    let first: usize = tx.query_row(
        "SELECT max(ordinal)+1 FROM tasks WHERE run_id=?",
        [run],
        |r| r.get(0),
    )?;
    for &step in active.iter().filter(|s| {
        affected.contains(&s.key) && matches!(s.state.as_str(), "running" | "succeeded")
    }) {
        let base = logical(&step.key);
        let next = next_key(&base, &mut names);
        replacements.insert(step.key.clone(), next.clone());
        copies.push((step, next));
    }
    let new_steps = copies
        .iter()
        .map(|(old, key)| {
            let mut needs: Vec<_> = old
                .needs
                .iter()
                .filter(|dep| active.iter().any(|s| &s.key == *dep))
                .map(|dep| replacements.get(dep).unwrap_or(dep).clone())
                .collect();
            if old.key == target.key {
                needs.push(source.to_owned());
            }
            tasks::Step {
                key: key.clone(),
                agent: old.agent.clone(),
                model: old.model.clone(),
                effort: old.effort.clone(),
                prompt: old.prompt.clone(),
                requires_approval: old.requires_approval,
                needs,
            }
        })
        .collect::<Vec<_>>();
    tasks::write_steps(tx, run, &new_steps, first).map_err(|_| rusqlite::Error::InvalidQuery)?;
    let topic = format!("flow.return.{name}.{}", used + 1);
    for (i, (old, new)) in copies.iter().enumerate() {
        let ordinal = first + i;
        crate::flow::subscription::repeat_contract(tx, run, &old.key, new, ordinal)?;
        let prefix = if old.key == source {
            RETURNED
        } else {
            REPLACED
        };
        tx.execute(
            "INSERT INTO subscription_events(run_id,target_step,topic) VALUES(?,?,?)",
            params![run, old.key, format!("{prefix}{new}")],
        )?;
        if old.state == "running" && old.key != source {
            tx.execute("UPDATE tasks SET status='cancelled',result='上游已打回，本轮已被替代' WHERE run_id=? AND step_key=?",params![run,old.key])?;
        }
        // Waiting consumers keep their identity, approval gate and original display order.
        tx.execute("UPDATE task_dependencies SET needs=?3 WHERE run_id=?1 AND needs=?2
            AND step_key IN (SELECT step_key FROM tasks WHERE run_id=?1 AND status='pending' AND ordinal<?4)",
            params![run,old.key,new,first])?;
        tx.execute(
            "UPDATE tasks SET approved=0 WHERE run_id=?1 AND status='pending'
            AND step_key IN (SELECT step_key FROM task_dependencies WHERE run_id=?1 AND needs=?2)",
            params![run, new],
        )?;
    }
    // The old attempt produced feedback. Its original success topic must never be delivered.
    tx.execute(
        "UPDATE subscription_steps SET topic=? WHERE run_id=? AND step_key=?",
        params![topic, run, source],
    )?;
    tx.execute(
        "INSERT INTO subscription_events(run_id,topic,artifact) VALUES(?,?,?)",
        params![run, topic, artifact.and_then(Path::to_str)],
    )?;
    tx.execute("UPDATE tasks SET status='succeeded',result=?3 WHERE run_id=?1 AND step_key=?2 AND status='running'",
        params![run,source,format!("打回「{}」 · {}/{}\n\n{report}",rule.target,used+1,rule.max_returns)])?;
    tx.execute("UPDATE flow_changes SET status='rejected',reason='步骤已打回，原提议对应的流程已变化' WHERE run_id=? AND status IN ('preparing','pending')", [run])?;
    Ok(Decision::Returned)
}

#[allow(dead_code)]
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum DynamicDecision {
    Next,
    WaitHumanReply,
    Returned {
        target: String,
        new_target_key: String,
        code_base: crate::flow::contract::CodeBase,
    },
    Stop(String),
}

#[allow(dead_code)]
struct DynamicMeta {
    step_kind: String,
    executor_json: String,
    routes_json: String,
    parent_key: Option<String>,
    code_base_ref: Option<String>,
}

/// Evaluates v2 `routes_json` for a completed step and atomically applies local rework (`FIX_CODE`)
/// or cross-expand replanning (`REPLAN`) while preserving all v2 metadata and `code_base_ref`.
#[allow(dead_code)]
pub(crate) fn route_dynamic(
    tx: &Transaction<'_>,
    run: &str,
    source: &str,
    status: &str,
    feedback: &str,
    code_base_override: crate::flow::contract::CodeBaseChoice,
) -> rusqlite::Result<DynamicDecision> {
    use crate::flow::{
        contract::{CodeBase, CodeBaseChoice},
        protocol::RouteAction,
    };
    use std::collections::BTreeMap;

    let routes_raw: String = tx.query_row(
        "SELECT routes_json FROM tasks WHERE run_id=?1 AND step_key=?2",
        params![run, source],
        |r| r.get(0),
    )?;
    let routes: BTreeMap<String, RouteAction> =
        serde_json::from_str(&routes_raw).map_err(|_| rusqlite::Error::InvalidQuery)?;
    let Some(action) = routes.get(status) else {
        return Ok(DynamicDecision::Next);
    };

    let (target_logical, max_returns, route_base) = match action {
        RouteAction::Next => return Ok(DynamicDecision::Next),
        RouteAction::WaitHumanReply => return Ok(DynamicDecision::WaitHumanReply),
        RouteAction::Stop => return Ok(DynamicDecision::Stop(feedback.to_owned())),
        RouteAction::Return {
            target,
            max,
            code_base,
        } => (target.clone(), *max, *code_base),
    };

    let original = origins(tx, run)?;
    let logical = |key: &str| original.get(key).cloned().unwrap_or_else(|| key.to_owned());
    let source_logical = logical(source);

    let steps = tasks::load_steps(tx, run)?;
    let active: Vec<_> = steps.iter().filter(|t| !historical(&t.state)).collect();
    let stop = |msg: String| Ok(DynamicDecision::Stop(format!("{msg}\n\n{feedback}")));

    let Some(target) = active.iter().find(|t| logical(&t.key) == target_logical) else {
        return stop("打回目标已从当前流程移除".into());
    };
    if active
        .iter()
        .any(|t| matches!(t.state.as_str(), "failed" | "cancelled"))
    {
        return stop("流程已有失败或取消的步骤，打回已停止".into());
    }

    let used = steps
        .iter()
        .filter(|s| s.state == "returned" && logical(&s.key) == source_logical)
        .count();
    if used >= max_returns {
        return stop(format!(
            "「{source_logical}」已达到最大打回次数（{used}/{max_returns}），流程停止。"
        ));
    }

    // Load v2 metadata for all steps in this run.
    let mut meta_map: HashMap<String, DynamicMeta> = HashMap::new();
    {
        let mut stmt = tx.prepare(
            "SELECT step_key,step_kind,executor_json,routes_json,parent_key,code_base_ref FROM tasks WHERE run_id=?1",
        )?;
        for row in stmt.query_map([run], |r| {
            Ok((
                r.get::<_, String>(0)?,
                DynamicMeta {
                    step_kind: r.get(1)?,
                    executor_json: r.get(2)?,
                    routes_json: r.get(3)?,
                    parent_key: r.get(4)?,
                    code_base_ref: r.get(5)?,
                },
            ))
        })? {
            let (k, m) = row?;
            meta_map.insert(k, m);
        }
    }

    // Compute reachable active subgraph starting from `target`.
    let mut affected = HashSet::from([target.key.clone()]);
    loop {
        let before = affected.len();
        for step in &active {
            if step.needs.iter().any(|k| affected.contains(k)) {
                affected.insert(step.key.clone());
            }
        }
        if affected.len() == before {
            break;
        }
    }
    if !affected.contains(source) || target.key == source {
        return stop("当前依赖关系已变更，打回目标必须是上游步骤".into());
    }

    // Identify expand nodes inside the affected subgraph; their old expanded children belong to the
    // obsolete plan and must be retired rather than cloned.
    let affected_expands: HashSet<String> = active
        .iter()
        .filter(|s| {
            affected.contains(&s.key)
                && meta_map
                    .get(&s.key)
                    .is_some_and(|m| m.step_kind == "expand")
        })
        .map(|s| s.key.clone())
        .collect();

    let is_obsolete_child = |key: &str| {
        meta_map
            .get(key)
            .and_then(|m| m.parent_key.as_deref())
            .is_some_and(|parent| affected_expands.contains(parent))
    };

    let effective_base = match code_base_override {
        CodeBaseChoice::Keep => CodeBase::Keep,
        CodeBaseChoice::Reset => CodeBase::Reset,
        CodeBaseChoice::Default => match route_base {
            CodeBaseChoice::Keep => CodeBase::Keep,
            CodeBaseChoice::Reset => CodeBase::Reset,
            CodeBaseChoice::Default => {
                if affected_expands.is_empty() {
                    CodeBase::Keep
                } else {
                    CodeBase::Reset
                }
            }
        },
    };

    // Determine the target's base ref marker (preserves cumulative subtask diff base on `keep`,
    // or signals worker to reset to the pre-subtask base on `reset`).
    let target_base_ref = {
        let existing_base = meta_map
            .get(&target.key)
            .and_then(|m| m.code_base_ref.clone())
            .or_else(|| {
                target
                    .workspace
                    .as_ref()
                    .map(|ws| format!("refs/ifor-workbench/step-bases/{ws}"))
            });
        match (effective_base, existing_base) {
            (CodeBase::Reset, Some(r)) => Some(format!("reset:{r}")),
            (CodeBase::Reset, None) => Some("reset".into()),
            (CodeBase::Keep, Some(r)) => Some(r.strip_prefix("reset:").unwrap_or(&r).to_owned()),
            (CodeBase::Keep, None) => None,
        }
    };

    let mut names: HashSet<_> = steps.iter().map(|s| s.key.clone()).collect();
    let mut replacements: HashMap<String, String> = HashMap::new();
    let mut copies: Vec<(&tasks::Task, String)> = Vec::new();
    let first: usize = tx.query_row(
        "SELECT max(ordinal)+1 FROM tasks WHERE run_id=?",
        [run],
        |r| r.get(0),
    )?;

    for &step in active.iter().filter(|s| {
        affected.contains(&s.key)
            && matches!(s.state.as_str(), "running" | "succeeded")
            && !is_obsolete_child(&s.key)
    }) {
        let base = logical(&step.key);
        let next = next_key(&base, &mut names);
        replacements.insert(step.key.clone(), next.clone());
        copies.push((step, next));
    }

    for (i, (old, new_key)) in copies.iter().enumerate() {
        let meta = &meta_map[&old.key];
        let mut needs: Vec<_> = old
            .needs
            .iter()
            .filter(|dep| active.iter().any(|s| &s.key == *dep))
            .map(|dep| replacements.get(dep).unwrap_or(dep).clone())
            .collect();
        if old.key == target.key {
            needs.push(source.to_owned());
        }
        let base_ref = if old.key == target.key {
            target_base_ref.clone()
        } else {
            meta.code_base_ref.clone()
        };
        tx.execute(
            "INSERT INTO tasks(run_id,step_key,prompt,ordinal,agent,requires_approval,model,effort,step_kind,executor_json,routes_json,parent_key,code_base_ref)
             VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)",
            params![
                run,
                new_key,
                old.prompt,
                first + i,
                old.agent,
                old.requires_approval,
                old.model,
                old.effort,
                meta.step_kind,
                meta.executor_json,
                meta.routes_json,
                meta.parent_key,
                base_ref,
            ],
        )?;
        for dep in needs {
            tx.execute(
                "INSERT OR IGNORE INTO task_dependencies(run_id,step_key,needs) VALUES(?1,?2,?3)",
                params![run, new_key, dep],
            )?;
        }
    }

    // Record lineage and rewire pending consumers for cloned steps.
    for (old, new_key) in &copies {
        let prefix = if old.key == source {
            RETURNED
        } else {
            REPLACED
        };
        tx.execute(
            "INSERT INTO subscription_events(run_id,target_step,topic) VALUES(?1,?2,?3)",
            params![run, old.key, format!("{prefix}{new_key}")],
        )?;
        if old.state == "running" && old.key != source {
            tx.execute(
                "UPDATE tasks SET status='cancelled',result='上游已打回，本轮已被替代' WHERE run_id=?1 AND step_key=?2",
                params![run, old.key],
            )?;
        }
        tx.execute(
            "UPDATE task_dependencies SET needs=?3 WHERE run_id=?1 AND needs=?2
             AND step_key IN (SELECT step_key FROM tasks WHERE run_id=?1 AND status='pending' AND ordinal<?4)",
            params![run, old.key, new_key, first],
        )?;
        tx.execute(
            "UPDATE tasks SET approved=0 WHERE run_id=?1 AND status='pending'
             AND step_key IN (SELECT step_key FROM task_dependencies WHERE run_id=?1 AND needs=?2)",
            params![run, new_key],
        )?;
    }

    // Retire obsolete children of any cloned `expand` step, and rewire top-level pending steps
    // (such as `人工总验收`) that depended on them onto the new cloned `expand` step.
    if !affected_expands.is_empty() {
        let obsolete_children: Vec<&tasks::Task> = active
            .iter()
            .copied()
            .filter(|s| is_obsolete_child(&s.key))
            .collect();
        for (idx, child) in obsolete_children.iter().enumerate() {
            let parent_expand = meta_map[&child.key].parent_key.as_deref().unwrap();
            let new_expand = &replacements[parent_expand];
            // Rewire any pre-existing non-obsolete pending downstream step depending on this old child.
            let consumers: Vec<String> = {
                let mut stmt = tx.prepare(
                    "SELECT d.step_key FROM task_dependencies d
                     JOIN tasks t ON t.run_id=d.run_id AND t.step_key=d.step_key
                     WHERE d.run_id=?1 AND d.needs=?2 AND t.status='pending'
                       AND t.ordinal<?4
                       AND (t.parent_key IS NULL OR t.parent_key<>?3)",
                )?;
                let rows =
                    stmt.query_map(params![run, child.key, parent_expand, first], |r| r.get(0))?;
                rows.collect::<Result<_, _>>()?
            };
            for consumer in consumers {
                tx.execute(
                    "DELETE FROM task_dependencies WHERE run_id=?1 AND step_key=?2 AND needs=?3",
                    params![run, consumer, child.key],
                )?;
                tx.execute(
                    "INSERT OR IGNORE INTO task_dependencies(run_id,step_key,needs) VALUES(?1,?2,?3)",
                    params![run, consumer, new_expand],
                )?;
            }
            if child.key == source {
                tx.execute(
                    "INSERT INTO subscription_events(run_id,target_step,topic) VALUES(?1,?2,?3)",
                    params![run, child.key, format!("{RETURNED}replan.{first}.{idx}")],
                )?;
            } else if matches!(child.state.as_str(), "running" | "succeeded") {
                tx.execute(
                    "INSERT INTO subscription_events(run_id,target_step,topic) VALUES(?1,?2,?3)",
                    params![run, child.key, format!("{REPLACED}replan.{first}.{idx}")],
                )?;
                if child.state == "running" {
                    tx.execute(
                        "UPDATE tasks SET status='cancelled',result='已触发重新规划，本轮已取消' WHERE run_id=?1 AND step_key=?2",
                        params![run, child.key],
                    )?;
                }
            } else {
                tx.execute(
                    "UPDATE tasks SET status='cancelled',result='已触发重新规划' WHERE run_id=?1 AND step_key=?2 AND status='pending'",
                    params![run, child.key],
                )?;
            }
        }
    }

    tx.execute(
        "UPDATE tasks SET status='succeeded',result=?3 WHERE run_id=?1 AND step_key=?2 AND status='running'",
        params![
            run,
            source,
            format!(
                "打回「{target_logical}」 · {}/{max_returns}\n\n{feedback}",
                used + 1
            )
        ],
    )?;

    let new_target_key = replacements[&target.key].clone();
    Ok(DynamicDecision::Returned {
        target: target_logical,
        new_target_key,
        code_base: effective_base,
    })
}

fn next_key(base: &str, names: &mut HashSet<String>) -> String {
    let mut attempt = 2;
    loop {
        let suffix = format!(" · 第 {attempt} 次");
        let end = base.floor_char_boundary((128 - suffix.len()).min(base.len()));
        let key = format!("{}{suffix}", &base[..end]);
        if names.insert(key.clone()) {
            return key;
        }
        attempt += 1;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parallel_return_rewires_join_and_preserves_approval_across_restart() {
        let dir = tempfile::tempdir().unwrap();
        let db = dir.path().join("tasks.db");
        tasks::migrate(&db).unwrap();
        let mut conn = tasks::ready(&db).unwrap();
        let template: Template = serde_json::from_value(serde_json::json!({
            "version":1,"name":"并行检查","steps":[
                {"key":"开发","prompt":"修改","requires_approval":true},
                {"key":"测试","prompt":"测试","needs":["开发"],"on_return":{"target":"开发","max_returns":1,"failure":"TESTS_FAILED"}},
                {"key":"复核","prompt":"复核","needs":["开发"]},
                {"key":"独立","prompt":"独立"},
                {"key":"验收","prompt":"验收","needs":["测试","复核","独立"]}
            ]
        })).unwrap();
        let run = tasks::insert_run(
            &mut conn,
            "repo",
            "run",
            &template.instantiate("需求").unwrap(),
        )
        .unwrap();
        conn.execute("INSERT INTO run_queue(run_id,phase,request,worker,template) VALUES(?,'running','需求','codex',?)",
            params![run,serde_json::to_string(&template).unwrap()]).unwrap();
        conn.execute("UPDATE tasks SET approved=1 WHERE step_key='开发'", [])
            .unwrap();
        conn.execute(
            "UPDATE tasks SET status='running' WHERE step_key IN ('开发','独立')",
            [],
        )
        .unwrap();
        conn.execute(
            "UPDATE tasks SET status='succeeded' WHERE status='running'",
            [],
        )
        .unwrap();
        conn.execute(
            "UPDATE tasks SET status='running' WHERE step_key IN ('复核','测试')",
            [],
        )
        .unwrap();
        let tx = conn.transaction().unwrap();
        assert!(matches!(
            route(&tx, &run, "测试", "IFOR_RETURN: 修正边界条件", false, None).unwrap(),
            Decision::Returned
        ));
        tx.commit().unwrap();
        drop(conn);
        let conn = tasks::ready(&db).unwrap();
        let steps = tasks::load_steps(&conn, &run).unwrap();
        let step = |key| steps.iter().find(|t| t.key == key).unwrap();
        assert_eq!(step("测试").state, "returned");
        assert_eq!(step("复核").state, "superseded");
        assert_eq!(step("独立").state, "succeeded");
        assert_eq!(step("开发 · 第 2 次").state, "awaiting_approval");
        assert_eq!(step("开发 · 第 2 次").needs, ["测试"]);
        assert_eq!(step("测试 · 第 2 次").needs, ["开发 · 第 2 次"]);
        assert_eq!(step("复核 · 第 2 次").needs, ["开发 · 第 2 次"]);
        assert_eq!(
            step("验收").needs,
            ["复核 · 第 2 次", "测试 · 第 2 次", "独立"]
        );
        let rule = template.return_rule("测试").unwrap();
        assert!(!requested("测试进程意外退出", true, rule));
        assert!(requested("断言失败\nTESTS_FAILED", true, rule));
        assert!(!requested("断言失败\nTESTS_FAILED", false, rule));
        assert!(!requested("断言失败\nREJECTED", true, rule));
    }

    #[test]
    fn dynamic_fix_code_rewires_next_subtask_preserves_tuning_and_keeps_code_base() {
        use crate::flow::{
            contract::{CodeBase, CodeBaseChoice, FileMode, PlanContract, PlanItem, PlanStatus, TargetFile},
            expand, protocol,
        };

        let dir = tempfile::tempdir().unwrap();
        let db = dir.path().join("tasks.db");
        tasks::migrate(&db).unwrap();
        let mut conn = tasks::ready(&db).unwrap();
        let mut spec = protocol::built_in_dynamic().unwrap();
        spec.steps[2].subflow[0].model = Some("gpt-5".into());
        spec.steps[2].subflow[0].effort = Some("high".into());

        let run = uuid::Uuid::new_v4().to_string();
        let tx = conn.transaction().unwrap();
        tx.execute("INSERT INTO runs(id,project,title) VALUES(?1,'repo','fix')", [&run]).unwrap();
        expand::write_flow_steps(&tx, &run, &spec, "需求", 0).unwrap();

        let plan = PlanContract {
            status: PlanStatus::Ready,
            goal_summary: "总目标".into(),
            constraints: vec![],
            question: String::new(),
            items: vec![
                PlanItem {
                    id: "t1".into(),
                    title: "第一步".into(),
                    spec: "改 a".into(),
                    target_files: vec![TargetFile { path: "a.rs".into(), mode: FileMode::Modify }],
                    acceptance: vec!["单测通过".into()],
                    verify_cmd: String::new(),
                    needs: vec![],
                },
                PlanItem {
                    id: "t2".into(),
                    title: "第二步".into(),
                    spec: "改 b".into(),
                    target_files: vec![TargetFile { path: "b.rs".into(), mode: FileMode::Modify }],
                    acceptance: vec!["集成通过".into()],
                    verify_cmd: String::new(),
                    needs: vec!["t1".into()],
                },
            ],
        };
        tx.execute("UPDATE tasks SET status='running' WHERE run_id=?1 AND step_key='拆解规划'", [&run]).unwrap();
        tx.execute("UPDATE tasks SET status='succeeded',output_json=?2 WHERE run_id=?1 AND step_key='拆解规划'", params![&run, serde_json::to_string(&plan).unwrap()]).unwrap();
        tx.execute("UPDATE tasks SET status='running' WHERE run_id=?1 AND step_key='确认拆解清单'", [&run]).unwrap();
        tx.execute("UPDATE tasks SET status='succeeded' WHERE run_id=?1 AND step_key='确认拆解清单'", [&run]).unwrap();
        expand::expand_step(&tx, &run, "子任务执行").unwrap();

        // Simulate t1 / 编码 succeeded, t1 / 子任务验收 running -> returns FIX_CODE
        tx.execute("UPDATE tasks SET status='running' WHERE run_id=?1 AND step_key='t1 / 编码'", [&run]).unwrap();
        tx.execute("INSERT INTO worker_dispatches(run_id,step_key,workspace_id) VALUES(?1,'t1 / 编码','ws-1')", [&run]).unwrap();
        tx.execute("UPDATE tasks SET status='succeeded' WHERE run_id=?1 AND step_key='t1 / 编码'", [&run]).unwrap();
        tx.execute("UPDATE tasks SET status='running' WHERE run_id=?1 AND step_key='t1 / 子任务验收'", [&run]).unwrap();

        let decision = route_dynamic(
            &tx,
            &run,
            "t1 / 子任务验收",
            "FIX_CODE",
            "缺少空指针检查",
            CodeBaseChoice::Default,
        )
        .unwrap();
        tx.commit().unwrap();

        assert_eq!(
            decision,
            DynamicDecision::Returned {
                target: "t1 / 编码".into(),
                new_target_key: "t1 / 编码 · 第 2 次".into(),
                code_base: CodeBase::Keep,
            }
        );

        let steps = tasks::load_steps(&conn, &run).unwrap();
        let step = |key| steps.iter().find(|t| t.key == key).unwrap();
        assert_eq!(step("t1 / 子任务验收").state, "returned");
        assert_eq!(step("t1 / 编码").state, "superseded");
        assert_eq!(step("t1 / 编码 · 第 2 次").state, "ready");
        assert_eq!(step("t1 / 编码 · 第 2 次").model.as_deref(), Some("gpt-5"));
        assert_eq!(step("t1 / 编码 · 第 2 次").effort.as_deref(), Some("high"));
        assert_eq!(step("t2 / 编码").state, "waiting");
        assert_eq!(step("t2 / 编码").needs, vec!["t1 / 子任务验收 · 第 2 次"]);

        let base_ref: Option<String> = conn
            .query_row(
                "SELECT code_base_ref FROM tasks WHERE run_id=?1 AND step_key='t1 / 编码 · 第 2 次'",
                [&run],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(base_ref.as_deref(), Some("refs/ifor-workbench/step-bases/ws-1"));
    }

    #[test]
    fn dynamic_replan_retires_old_expanded_children_and_rewires_final_human_review() {
        use crate::flow::{
            contract::{CodeBase, CodeBaseChoice, PlanContract, PlanItem, PlanStatus},
            expand, protocol,
        };

        let dir = tempfile::tempdir().unwrap();
        let db = dir.path().join("tasks.db");
        tasks::migrate(&db).unwrap();
        let mut conn = tasks::ready(&db).unwrap();
        let spec = protocol::built_in_dynamic().unwrap();

        let run = uuid::Uuid::new_v4().to_string();
        let tx = conn.transaction().unwrap();
        tx.execute("INSERT INTO runs(id,project,title) VALUES(?1,'repo','replan')", [&run]).unwrap();
        expand::write_flow_steps(&tx, &run, &spec, "需求", 0).unwrap();

        let plan = PlanContract {
            status: PlanStatus::Ready,
            goal_summary: "总目标".into(),
            constraints: vec![],
            question: String::new(),
            items: vec![
                PlanItem {
                    id: "t1".into(),
                    title: "第一步".into(),
                    spec: "改 a".into(),
                    target_files: vec![],
                    acceptance: vec!["通过".into()],
                    verify_cmd: String::new(),
                    needs: vec![],
                },
                PlanItem {
                    id: "t2".into(),
                    title: "第二步".into(),
                    spec: "改 b".into(),
                    target_files: vec![],
                    acceptance: vec!["通过".into()],
                    verify_cmd: String::new(),
                    needs: vec!["t1".into()],
                },
            ],
        };
        tx.execute("UPDATE tasks SET status='running' WHERE run_id=?1 AND step_key='拆解规划'", [&run]).unwrap();
        tx.execute("UPDATE tasks SET status='succeeded',output_json=?2 WHERE run_id=?1 AND step_key='拆解规划'", params![&run, serde_json::to_string(&plan).unwrap()]).unwrap();
        tx.execute("UPDATE tasks SET status='running' WHERE run_id=?1 AND step_key='确认拆解清单'", [&run]).unwrap();
        tx.execute("UPDATE tasks SET status='succeeded' WHERE run_id=?1 AND step_key='确认拆解清单'", [&run]).unwrap();
        expand::expand_step(&tx, &run, "子任务执行").unwrap();

        tx.execute("UPDATE tasks SET status='running' WHERE run_id=?1 AND step_key='t1 / 编码'", [&run]).unwrap();
        tx.execute("UPDATE tasks SET status='succeeded' WHERE run_id=?1 AND step_key='t1 / 编码'", [&run]).unwrap();
        tx.execute("UPDATE tasks SET status='running' WHERE run_id=?1 AND step_key='t1 / 子任务验收'", [&run]).unwrap();

        let decision = route_dynamic(
            &tx,
            &run,
            "t1 / 子任务验收",
            "REPLAN",
            "接口拆分错误，需要重新设计",
            CodeBaseChoice::Default,
        )
        .unwrap();
        tx.commit().unwrap();

        assert_eq!(
            decision,
            DynamicDecision::Returned {
                target: "拆解规划".into(),
                new_target_key: "拆解规划 · 第 2 次".into(),
                code_base: CodeBase::Reset,
            }
        );

        let steps = tasks::load_steps(&conn, &run).unwrap();
        let step = |key| steps.iter().find(|t| t.key == key).unwrap();
        assert_eq!(step("t1 / 子任务验收").state, "returned");
        assert_eq!(step("t1 / 编码").state, "superseded");
        assert_eq!(step("t2 / 编码").state, "cancelled");
        assert_eq!(step("t2 / 子任务验收").state, "cancelled");
        assert_eq!(step("拆解规划 · 第 2 次").state, "ready");
        assert_eq!(step("确认拆解清单 · 第 2 次").needs, vec!["拆解规划 · 第 2 次"]);
        assert_eq!(step("子任务执行 · 第 2 次").needs, vec!["确认拆解清单 · 第 2 次"]);
        assert_eq!(step("人工总验收").needs, vec!["子任务执行 · 第 2 次"]);
    }
}
