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
                model: None,
                effort: None,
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
}
