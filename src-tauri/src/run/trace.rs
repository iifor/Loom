//! What a run did, kept for tuning: every model call with its input and output, and every scheduling decision.

use crate::agent::{
    acp::{RawLog, TokenUsage},
    providers::Tuning,
};
use agent_client_protocol::LineDirection;
use rusqlite::{params, Connection};
use serde::Serialize;
use serde_json::Value;
use std::path::{Path, PathBuf};

const TRACE_ERROR: &str = "无法读写运行追踪";

/// One model call (`kind` = "model") or scheduling decision (`kind` = "schedule").
/// `started_at` is Unix milliseconds; `log` is the CLI's JSON event stream, newest 1 MB kept.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Span {
    pub(crate) step_key: Option<String>,
    pub(crate) kind: String,
    pub(crate) name: String,
    pub(crate) status: String,
    pub(crate) started_at: u64,
    pub(crate) elapsed_ms: Option<u64>,
    pub(crate) agent: Option<String>,
    pub(crate) model: Option<String>,
    pub(crate) effort: Option<String>,
    pub(crate) input: Option<String>,
    pub(crate) output: Option<String>,
    pub(crate) input_tokens: Option<u64>,
    pub(crate) output_tokens: Option<u64>,
    pub(crate) log: Option<String>,
}

pub(crate) fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

/// What one model call was sent and streamed back, filled in by the CLI adapter while it runs.
/// Whatever arrived before a timeout or failure stays here.
#[derive(Debug, Default)]
pub(crate) struct Capture {
    pub(crate) input: String,
    pub(crate) output: String,
    raw: RawLog,
    usage: Option<TokenUsage>,
}

impl Capture {
    /// Keeps one line of the CLI's JSON event stream and adds up any token usage it reports.
    pub(crate) fn observe(&mut self, line: &[u8]) {
        let text = String::from_utf8_lossy(line);
        let text = text.trim_end();
        if text.is_empty() {
            return;
        }
        self.raw.push(LineDirection::Stdout, text);
        let Some(add) = serde_json::from_str::<Value>(text)
            .ok()
            .and_then(|record| usage_of(&record))
        else {
            return;
        };
        let sum = self.usage.get_or_insert(TokenUsage {
            total: 0,
            input: 0,
            output: 0,
            thought: None,
            cached_read: None,
        });
        sum.input += add.input;
        sum.output += add.output;
        sum.total = sum.input + sum.output;
        if let Some(cached) = add.cached_read {
            *sum.cached_read.get_or_insert(0) += cached;
        }
    }
}

// Codex reports usage on `turn.completed`, Claude on its `result` event, where cached input is counted
// apart from `input_tokens`. Antigravity's stream carries no usage that has been checked.
fn usage_of(record: &Value) -> Option<TokenUsage> {
    let usage = match record["type"].as_str()? {
        "turn.completed" | "result" => &record["usage"],
        _ => return None,
    };
    let count = |field: &str| usage[field].as_u64().unwrap_or(0);
    let output = usage["output_tokens"].as_u64()?;
    let (input, cached) = if record["type"] == "result" {
        let cached = count("cache_read_input_tokens");
        (
            count("input_tokens") + count("cache_creation_input_tokens") + cached,
            cached,
        )
    } else {
        (count("input_tokens"), count("cached_input_tokens"))
    };
    Some(TokenUsage {
        total: input + output,
        input,
        output,
        thought: None,
        cached_read: Some(cached),
    })
}

impl Span {
    pub(crate) fn model(
        step_key: Option<&str>,
        name: &str,
        agent: &str,
        tuning: Option<&Tuning>,
        started_at: u64,
        capture: Capture,
        result: Result<&str, &str>,
    ) -> Self {
        let (status, output) = match result {
            Ok(reply) if capture.output.is_empty() => ("ok", reply.to_owned()),
            Ok(_) => ("ok", capture.output),
            Err(err) => ("error", err.to_owned()),
        };
        let raw = capture.raw.text();
        Self {
            step_key: step_key.map(str::to_owned),
            kind: "model".into(),
            name: name.into(),
            status: status.into(),
            started_at,
            elapsed_ms: Some(now_ms().saturating_sub(started_at)),
            agent: Some(agent.into()),
            model: tuning.and_then(|t| t.model.clone()),
            effort: tuning.and_then(|t| t.effort.clone()),
            input: Some(capture.input),
            output: Some(output),
            input_tokens: capture.usage.as_ref().map(|u| u.input),
            output_tokens: capture.usage.as_ref().map(|u| u.output),
            log: (!raw.is_empty()).then_some(raw),
        }
    }

    pub(crate) fn schedule(
        step_key: Option<&str>,
        name: &str,
        ok: bool,
        output: impl Into<String>,
    ) -> Self {
        Self {
            step_key: step_key.map(str::to_owned),
            kind: "schedule".into(),
            name: name.into(),
            status: if ok { "ok" } else { "error" }.into(),
            started_at: now_ms(),
            output: Some(output.into()),
            ..Default::default()
        }
    }
}

/// Records a span on an open connection or transaction. The trace is for later analysis,
/// so a failed write never changes how the run goes.
pub(crate) fn keep(conn: &Connection, run: &str, span: Span) {
    let _ = record(conn, run, &span);
}

pub(crate) fn keep_at(db: &Path, run: &str, span: Span) {
    if let Ok(conn) = crate::run::tasks::ready(db) {
        keep(&conn, run, span);
    }
}

pub(crate) fn record(conn: &Connection, run: &str, span: &Span) -> Result<(), &'static str> {
    conn.execute(
        "INSERT INTO trace_spans (run_id,step_key,kind,name,status,started_at,elapsed_ms,agent,model,effort,input,output,input_tokens,output_tokens,log)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15)",
        params![
            run,
            span.step_key,
            span.kind,
            span.name,
            span.status,
            span.started_at,
            span.elapsed_ms,
            span.agent,
            span.model,
            span.effort,
            span.input,
            span.output,
            span.input_tokens,
            span.output_tokens,
            span.log,
        ],
    )
    .map(|_| ())
    .map_err(|_| TRACE_ERROR)
}

pub(crate) fn list(conn: &Connection, run: &str) -> Result<Vec<Span>, &'static str> {
    let mut query = conn
        .prepare(
            "SELECT step_key,kind,name,status,started_at,elapsed_ms,agent,model,effort,input,output,input_tokens,output_tokens,log
             FROM trace_spans WHERE run_id=?1 ORDER BY id",
        )
        .map_err(|_| TRACE_ERROR)?;
    let spans = query
        .query_map([run], |r| {
            Ok(Span {
                step_key: r.get(0)?,
                kind: r.get(1)?,
                name: r.get(2)?,
                status: r.get(3)?,
                started_at: r.get(4)?,
                elapsed_ms: r.get(5)?,
                agent: r.get(6)?,
                model: r.get(7)?,
                effort: r.get(8)?,
                input: r.get(9)?,
                output: r.get(10)?,
                input_tokens: r.get(11)?,
                output_tokens: r.get(12)?,
                log: r.get(13)?,
            })
        })
        .map_err(|_| TRACE_ERROR)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|_| TRACE_ERROR)?;
    Ok(spans)
}

#[tauri::command]
pub async fn run_trace(app: tauri::AppHandle, run: String) -> Result<Vec<Span>, &'static str> {
    let db: PathBuf = crate::run::tasks::path(&app.config().identifier)?;
    list(&crate::run::tasks::ready(&db)?, &run)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::run::tasks;

    #[test]
    fn a_run_lists_its_own_spans_in_the_order_they_were_recorded() {
        let tmp = tempfile::tempdir().unwrap();
        let db = tmp.path().join("tasks.db");
        tasks::migrate(&db).unwrap();
        let conn = tasks::ready(&db).unwrap();
        for run in ["a", "b"] {
            conn.execute(
                "INSERT INTO runs (id,project,title) VALUES (?1,'p','t')",
                [run],
            )
            .unwrap();
        }
        let claim = Span {
            step_key: Some("plan".into()),
            kind: "schedule".into(),
            name: "claim".into(),
            status: "ok".into(),
            started_at: 1,
            ..Default::default()
        };
        let call = Span {
            step_key: Some("plan".into()),
            kind: "model".into(),
            name: "worker_turn".into(),
            status: "error".into(),
            started_at: 2,
            elapsed_ms: Some(1500),
            agent: Some("claude".into()),
            input: Some("prompt".into()),
            output: Some("CLI 执行超时".into()),
            input_tokens: Some(10),
            output_tokens: Some(3),
            log: Some("plan-2.jsonl".into()),
            ..Default::default()
        };
        record(&conn, "a", &claim).unwrap();
        record(&conn, "a", &call).unwrap();
        record(&conn, "b", &claim).unwrap();
        assert_eq!(list(&conn, "a").unwrap(), [claim.clone(), call]);
        assert_eq!(list(&conn, "b").unwrap(), [claim.clone()]);
        assert!(record(&conn, "missing", &claim).is_err());
        let unknown = Span {
            kind: "other".into(),
            ..claim
        };
        assert!(record(&conn, "a", &unknown).is_err());
    }

    #[test]
    fn usage_adds_up_across_codex_and_claude_events_and_the_log_keeps_every_line() {
        let mut capture = Capture::default();
        capture.observe(br#"{"type":"turn.completed","usage":{"input_tokens":100,"cached_input_tokens":40,"output_tokens":7}}"#);
        capture.observe(b"not json\n");
        capture.observe(br#"{"type":"result","subtype":"success","usage":{"input_tokens":5,"cache_creation_input_tokens":10,"cache_read_input_tokens":20,"output_tokens":3}}"#);
        let usage = capture.usage.clone().unwrap();
        assert_eq!((usage.input, usage.output, usage.total), (135, 10, 145));
        assert_eq!(usage.cached_read, Some(60));
        capture.input = "prompt".into();
        let span = Span::model(
            Some("dev"),
            "步骤执行",
            "codex",
            None,
            now_ms(),
            capture,
            Err("CLI 执行超时"),
        );
        assert_eq!(span.status, "error");
        assert_eq!(span.output.as_deref(), Some("CLI 执行超时"));
        assert_eq!(
            (span.input_tokens, span.output_tokens),
            (Some(135), Some(10))
        );
        assert_eq!(span.log.unwrap().lines().count(), 3);
    }
}
