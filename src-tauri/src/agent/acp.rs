//! One conversation turn with a coding agent over the Agent Client Protocol (ACP), using the official SDK.
//! The agent streams its work as standard `session/update` notifications; this module folds them into
//! steps the UI can show, keeps the raw protocol traffic, and routes permission requests to the user.

use crate::agent::providers::Tuning;
use agent_client_protocol::schema::ProtocolVersion;
use agent_client_protocol::v1::schema::{
    CancelNotification, ContentBlock, InitializeRequest, LoadSessionRequest, NewSessionRequest,
    PermissionOptionKind, PromptRequest, RequestPermissionOutcome, RequestPermissionRequest,
    RequestPermissionResponse, ResumeSessionRequest, SelectedPermissionOutcome, SessionConfigKind,
    SessionConfigOption, SessionConfigOptionCategory, SessionConfigSelectOptions,
    SessionConfigValueId, SessionModeState, SessionNotification, SessionUpdate,
    SetSessionConfigOptionRequest, SetSessionModeRequest, StopReason, TextContent, ToolCallContent,
};
use agent_client_protocol::{
    AcpAgent, AcpAgentConfig, BoxFuture, Client, ConnectTo, LineDirection,
};
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tokio::sync::oneshot;

/// One visible piece of the agent's work, in the order it happened.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(tag = "type", rename_all = "camelCase")]
pub(crate) enum Step {
    Thought {
        text: String,
    },
    Message {
        text: String,
    },
    Tool {
        id: String,
        title: String,
        tool: String,
        status: String,
        detail: Option<String>,
    },
    Plan {
        items: Vec<PlanItem>,
    },
    Notice {
        text: String,
    },
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub(crate) struct PlanItem {
    pub(crate) text: String,
    pub(crate) status: String,
}

/// Steps collected so far; streamed chunks of the same kind extend the step before them.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub(crate) struct Progress {
    pub(crate) steps: Vec<Step>,
}

// Tool output shown inline is cut short; the full text stays in the raw log.
const DETAIL_LIMIT: usize = 4000;

fn tag<T: Serialize>(value: &T) -> String {
    serde_json::to_value(value)
        .ok()
        .and_then(|v| v.as_str().map(str::to_owned))
        .unwrap_or_default()
}

fn text_of(block: &ContentBlock) -> Option<&str> {
    match block {
        ContentBlock::Text(text) => Some(&text.text),
        _ => None,
    }
}

fn detail_of(content: &[ToolCallContent]) -> Option<String> {
    let text = content
        .iter()
        .filter_map(|item| match item {
            ToolCallContent::Content(c) => text_of(&c.content).map(str::to_owned),
            ToolCallContent::Diff(d) => Some(d.path.display().to_string()),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join("\n");
    (!text.is_empty()).then(|| text.chars().take(DETAIL_LIMIT).collect())
}

impl Progress {
    fn append(&mut self, thought: bool, chunk: &str) {
        match (self.steps.last_mut(), thought) {
            (Some(Step::Thought { text }), true) | (Some(Step::Message { text }), false) => {
                text.push_str(chunk)
            }
            _ if thought => self.steps.push(Step::Thought { text: chunk.into() }),
            _ => self.steps.push(Step::Message { text: chunk.into() }),
        }
    }

    pub(crate) fn note(&mut self, text: impl Into<String>) {
        self.steps.push(Step::Notice { text: text.into() });
    }

    fn apply(&mut self, update: &SessionUpdate) {
        match update {
            SessionUpdate::AgentMessageChunk(chunk) => {
                if let Some(text) = text_of(&chunk.content) {
                    self.append(false, text);
                }
            }
            SessionUpdate::AgentThoughtChunk(chunk) => {
                if let Some(text) = text_of(&chunk.content) {
                    self.append(true, text);
                }
            }
            SessionUpdate::ToolCall(call) => self.steps.push(Step::Tool {
                id: call.tool_call_id.to_string(),
                title: call.title.clone(),
                tool: tag(&call.kind),
                status: tag(&call.status),
                detail: detail_of(&call.content),
            }),
            SessionUpdate::ToolCallUpdate(update) => {
                let id = update.tool_call_id.to_string();
                let fields = &update.fields;
                if let Some(Step::Tool {
                    title,
                    tool,
                    status,
                    detail,
                    ..
                }) = self
                    .steps
                    .iter_mut()
                    .rev()
                    .find(|s| matches!(s, Step::Tool { id: i, .. } if *i == id))
                {
                    if let Some(t) = &fields.title {
                        title.clone_from(t);
                    }
                    if let Some(k) = &fields.kind {
                        *tool = tag(k);
                    }
                    if let Some(s) = &fields.status {
                        *status = tag(s);
                    }
                    if let Some(c) = &fields.content {
                        *detail = detail_of(c).or(detail.take());
                    }
                    // codex-acp streams a command's output through `_meta` to clients that run no terminals.
                    if let Some(meta) = &update.meta {
                        if let Some(data) = meta
                            .get("terminal_output_delta")
                            .and_then(|delta| delta["data"].as_str())
                        {
                            let text = detail.get_or_insert_with(String::new);
                            let room = DETAIL_LIMIT.saturating_sub(text.chars().count());
                            text.extend(data.chars().take(room));
                        }
                        if let Some(code) = meta
                            .get("terminal_exit")
                            .and_then(|exit| exit["exit_code"].as_i64())
                            .filter(|code| *code != 0)
                        {
                            let text = detail.get_or_insert_with(String::new);
                            if !text.is_empty() && !text.ends_with('\n') {
                                text.push('\n');
                            }
                            text.push_str(&format!("退出码 {code}"));
                        }
                    }
                }
            }
            SessionUpdate::Plan(plan) => {
                let items = plan
                    .entries
                    .iter()
                    .map(|e| PlanItem {
                        text: e.content.clone(),
                        status: tag(&e.status),
                    })
                    .collect();
                match self
                    .steps
                    .iter_mut()
                    .rev()
                    .find(|s| matches!(s, Step::Plan { .. }))
                {
                    Some(Step::Plan { items: old }) => *old = items,
                    _ => self.steps.push(Step::Plan { items }),
                }
            }
            _ => {}
        }
    }

    /// The reply is the message the agent ends on; everything before it is how it got there.
    pub(crate) fn split_reply(mut self) -> (Vec<Step>, String) {
        match self.steps.last() {
            Some(Step::Message { .. }) => match self.steps.pop() {
                Some(Step::Message { text }) => (self.steps, text),
                _ => unreachable!(),
            },
            _ => (self.steps, String::new()),
        }
    }
}

/// The protocol traffic of one turn, newest kept when it grows past the limit.
#[derive(Debug, Default)]
pub(crate) struct RawLog {
    lines: VecDeque<String>,
    bytes: usize,
    trimmed: bool,
}

pub(crate) const RAW_LIMIT: usize = 1024 * 1024;

impl RawLog {
    pub(crate) fn push(&mut self, direction: LineDirection, line: &str) {
        let mark = match direction {
            LineDirection::Stdin => "→ ",
            LineDirection::Stdout => "← ",
            LineDirection::Stderr => "! ",
        };
        let line = format!("{mark}{line}");
        self.bytes += line.len() + 1;
        self.lines.push_back(line);
        while self.bytes > RAW_LIMIT && self.lines.len() > 1 {
            if let Some(old) = self.lines.pop_front() {
                self.bytes -= old.len() + 1;
                self.trimmed = true;
            }
        }
    }

    pub(crate) fn text(&self) -> String {
        let mut out = String::new();
        if self.trimmed {
            out.push_str("[仅保留最后 1 MB]\n");
        }
        for line in &self.lines {
            out.push_str(line);
            out.push('\n');
        }
        out
    }
}

/// How to start an agent's ACP server.
pub(crate) struct Launch {
    pub(crate) program: PathBuf,
    pub(crate) args: Vec<String>,
    pub(crate) env: Vec<(String, String)>,
}

impl Launch {
    /// The real agent process; every line it sends or receives is copied into `raw`.
    pub(crate) fn transport(self, raw: Arc<Mutex<RawLog>>) -> AcpAgent {
        let config = AcpAgentConfig::new(self.program)
            .args(self.args)
            .envs(self.env);
        AcpAgent::new(config).with_debug(move |line, direction| {
            raw.lock().unwrap_or_else(|e| e.into_inner()).push(direction, line);
        })
    }
}

/// A permission request as the user sees it.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub(crate) struct PermissionAsk {
    pub(crate) title: String,
    pub(crate) tool: String,
    pub(crate) options: Vec<PermissionChoice>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub(crate) struct PermissionChoice {
    pub(crate) id: String,
    pub(crate) name: String,
    pub(crate) kind: String,
}

/// Resolves with the chosen option id, or `None` to decline.
pub(crate) type Asker =
    Arc<dyn Fn(PermissionAsk) -> BoxFuture<'static, Option<String>> + Send + Sync>;

/// What the session should run with: the first advertised mode among `modes`, plus model and effort.
pub(crate) struct Setup {
    pub(crate) modes: &'static [&'static str],
    pub(crate) tuning: Tuning,
}

/// What a turn cost, as the agent reported it.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TokenUsage {
    pub(crate) total: u64,
    pub(crate) input: u64,
    pub(crate) output: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) thought: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) cached_read: Option<u64>,
}

pub(crate) struct Turn {
    pub(crate) usage: Option<TokenUsage>,
    #[cfg_attr(not(test), allow(dead_code))]
    pub(crate) session_id: String,
}

fn normalize(text: &str) -> String {
    text.chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .collect::<String>()
        .to_ascii_lowercase()
}

// Levels are named differently across agents ("xhigh", "Extra", "extra_high").
fn same_level(wanted: &str, offered: &str) -> bool {
    let (w, o) = (normalize(wanted), normalize(offered));
    w == o || (w == "xhigh" && (o == "extra" || o == "extrahigh"))
}

fn values(option: &SessionConfigOption) -> Vec<(String, String)> {
    let SessionConfigKind::Select(select) = &option.kind else {
        return vec![];
    };
    let list: Vec<_> = match &select.options {
        SessionConfigSelectOptions::Ungrouped(list) => list.iter().collect(),
        SessionConfigSelectOptions::Grouped(groups) => {
            groups.iter().flat_map(|g| &g.options).collect()
        }
        _ => vec![],
    };
    list.into_iter()
        .map(|o| (o.value.to_string(), o.name.clone()))
        .collect()
}

fn find_option<'a>(
    options: &'a [SessionConfigOption],
    category: &SessionConfigOptionCategory,
    ids: &[&str],
) -> Option<&'a SessionConfigOption> {
    options
        .iter()
        .find(|o| o.category.as_ref() == Some(category))
        .or_else(|| {
            options
                .iter()
                .find(|o| ids.contains(&o.id.to_string().as_str()))
        })
}

/// Runs one prompt to completion. The session is created, or resumed when `resume` names one,
/// and `remember` learns its id before the prompt is sent so a failed turn can still be continued.
#[allow(clippy::too_many_arguments)]
pub(crate) async fn run_turn(
    transport: impl ConnectTo<Client> + 'static,
    cwd: PathBuf,
    prompt: String,
    resume: Option<String>,
    setup: Setup,
    progress: Arc<Mutex<Progress>>,
    ask: Asker,
    mut cancel: oneshot::Receiver<()>,
    remember: impl FnOnce(&str) -> Result<(), &'static str> + Send + 'static,
) -> Result<Turn, String> {
    // A loaded session replays its history as updates; only this turn's updates are recorded.
    let recording = Arc::new(AtomicBool::new(false));
    let notes = progress.clone();
    let live = recording.clone();
    Client
        .v1()
        .on_receive_notification(
            async move |notification: SessionNotification, _cx| {
                if live.load(Ordering::SeqCst) {
                    notes.lock().unwrap_or_else(|e| e.into_inner()).apply(&notification.update);
                }
                Ok(())
            },
            agent_client_protocol::on_receive_notification!(),
        )
        .on_receive_request(
            async move |request: RequestPermissionRequest, responder, cx| {
                let ask = ask.clone();
                // Waiting for the user must not hold the connection's dispatch loop.
                cx.spawn(async move {
                    let fields = &request.tool_call.fields;
                    let question = PermissionAsk {
                        title: fields
                            .title
                            .clone()
                            .unwrap_or_else(|| "Agent 请求执行操作".into()),
                        tool: fields.kind.as_ref().map(tag).unwrap_or_default(),
                        options: request
                            .options
                            .iter()
                            .map(|o| PermissionChoice {
                                id: o.option_id.to_string(),
                                name: o.name.clone(),
                                kind: tag(&o.kind),
                            })
                            .collect(),
                    };
                    let outcome = match ask(question).await {
                        Some(id)
                            if request
                                .options
                                .iter()
                                .any(|o| o.option_id.to_string() == id) =>
                        {
                            RequestPermissionOutcome::Selected(SelectedPermissionOutcome::new(id))
                        }
                        _ => match request
                            .options
                            .iter()
                            .find(|o| o.kind == PermissionOptionKind::RejectOnce)
                        {
                            Some(reject) => RequestPermissionOutcome::Selected(
                                SelectedPermissionOutcome::new(reject.option_id.clone()),
                            ),
                            None => RequestPermissionOutcome::Cancelled,
                        },
                    };
                    responder.respond(RequestPermissionResponse::new(outcome))
                })
            },
            agent_client_protocol::on_receive_request!(),
        )
        .connect_with(transport, async move |cx| {
            let init = cx
                .send_request(InitializeRequest::new(ProtocolVersion::V1))
                .block_task()
                .await?;
            let capabilities = init.agent_capabilities;
            // A session the agent no longer knows (cleared history, or one started before ACP) is
            // replaced by a new one rather than failing the turn; the notice says context was lost.
            let resumed = match resume.clone() {
                Some(id) if capabilities.session_capabilities.resume.is_some() => cx
                    .send_request(ResumeSessionRequest::new(id.clone(), cwd.clone()))
                    .block_task()
                    .await
                    .ok()
                    .map(|r| (id, r.modes, r.config_options)),
                Some(id) if capabilities.load_session => cx
                    .send_request(LoadSessionRequest::new(id.clone(), cwd.clone()))
                    .block_task()
                    .await
                    .ok()
                    .map(|r| (id, r.modes, r.config_options)),
                _ => None,
            };
            let (session_id, modes, options) = match resumed {
                Some(session) => session,
                None => {
                    if resume.is_some() {
                        progress
                            .lock()
                            .unwrap()
                            .note("无法续接之前的会话，已开始新会话，之前的上下文不在其中");
                    }
                    let r = cx
                        .send_request(NewSessionRequest::new(cwd.clone()))
                        .block_task()
                        .await?;
                    (r.session_id.to_string(), r.modes, r.config_options)
                }
            };
            remember(&session_id)
                .map_err(|e| agent_client_protocol::Error::internal_error().data(e))?;

            if let Some(SessionModeState {
                current_mode_id,
                available_modes,
                ..
            }) = modes
            {
                let wanted = setup.modes.iter().find_map(|w| {
                    available_modes
                        .iter()
                        .find(|m| normalize(&m.id.to_string()) == normalize(w))
                });
                match wanted {
                    Some(mode) if mode.id != current_mode_id => {
                        cx.send_request(SetSessionModeRequest::new(
                            session_id.clone(),
                            mode.id.clone(),
                        ))
                        .block_task()
                        .await?;
                    }
                    Some(_) => {}
                    None if !setup.modes.is_empty() => progress.lock().unwrap_or_else(|e| e.into_inner()).note(format!(
                        "Agent 没有提供所选的权限档位，沿用它当前的模式 {current_mode_id}"
                    )),
                    None => {}
                }
            }
            // The model is set first: it can change which effort levels the agent offers.
            let mut options = options.unwrap_or_default();
            for (category, ids, wanted, label) in [
                (
                    SessionConfigOptionCategory::Model,
                    &["model"][..],
                    setup.tuning.model.as_deref(),
                    "模型",
                ),
                (
                    SessionConfigOptionCategory::ThoughtLevel,
                    &["effort", "reasoning_effort", "thought_level"][..],
                    setup.tuning.effort.as_deref(),
                    "思考等级",
                ),
            ] {
                let Some(wanted) = wanted else { continue };
                let chosen = find_option(&options, &category, ids).and_then(|option| {
                    values(option)
                        .into_iter()
                        .find(|(id, name)| same_level(wanted, id) || same_level(wanted, name))
                        .map(|(value, _)| (option.id.clone(), value))
                });
                match chosen {
                    Some((config, value)) => {
                        let r = cx
                            .send_request(SetSessionConfigOptionRequest::new(
                                session_id.clone(),
                                config,
                                SessionConfigValueId::new(value),
                            ))
                            .block_task()
                            .await?;
                        options = r.config_options;
                    }
                    None => progress.lock().unwrap_or_else(|e| e.into_inner()).note(format!(
                        "Agent 不提供{label}「{wanted}」，本轮使用它的默认设置"
                    )),
                }
            }

            recording.store(true, Ordering::SeqCst);
            let request = PromptRequest::new(
                session_id.clone(),
                vec![ContentBlock::Text(TextContent::new(prompt))],
            );
            let reply = cx.send_request(request).block_task();
            tokio::pin!(reply);
            let response = tokio::select! {
                biased;
                response = &mut reply => response?,
                _ = &mut cancel => {
                    cx.send_notification(CancelNotification::new(session_id.clone()))?;
                    reply.await?
                }
            };
            let usage = response.usage.map(|u| TokenUsage {
                total: u.total_tokens,
                input: u.input_tokens,
                output: u.output_tokens,
                thought: u.thought_tokens,
                cached_read: u.cached_read_tokens,
            });
            Ok((session_id, response.stop_reason, usage))
        })
        .await
        .map_err(|error| format!("Agent 会话出错：{}", error.message))
        .and_then(|(session_id, stop, usage)| match stop {
            StopReason::Cancelled => Err("本轮已取消".into()),
            StopReason::Refusal => Err("Agent 拒绝执行本轮请求".into()),
            _ => Ok(Turn { session_id, usage }),
        })
}

/// An in-process ACP agent built with the SDK, shared by this module's and the session tests.
#[cfg(test)]
pub(crate) mod testing {
    use super::*;
    use agent_client_protocol::v1::schema::Content;
    use agent_client_protocol::v1::schema::{
        AgentCapabilities, ContentChunk, InitializeResponse, NewSessionResponse, PermissionOption,
        PromptResponse, ResumeSessionResponse, SessionCapabilities, SessionConfigSelectOption,
        SessionMode, SessionResumeCapabilities, SetSessionConfigOptionResponse,
        SetSessionModeResponse, ToolCall, ToolCallStatus, ToolCallUpdate, ToolCallUpdateFields,
        ToolKind, Usage,
    };
    use agent_client_protocol::{Agent, Responder, V1};

    pub(crate) fn select(
        id: &'static str,
        category: SessionConfigOptionCategory,
        values: &[&'static str],
    ) -> SessionConfigOption {
        let options: Vec<_> = values
            .iter()
            .map(|v| SessionConfigSelectOption::new(*v, *v))
            .collect();
        SessionConfigOption::select(id, id, values[0], options).category(category)
    }

    // It records the settings it receives, resumes only session "s-1", asks for one permission,
    // and streams a thought, a narration, a tool call and the final reply.
    pub(crate) fn fake_agent(calls: Arc<Mutex<Vec<String>>>) -> impl ConnectTo<Client> {
        let (set_mode, set_option, resumed) = (calls.clone(), calls.clone(), calls.clone());
        Agent
            .v1()
            .on_receive_request(
                async |request: InitializeRequest, responder, _cx| {
                    responder.respond(InitializeResponse::new(request.protocol_version).agent_capabilities(
                        AgentCapabilities::new().load_session(true).session_capabilities(SessionCapabilities::new().resume(SessionResumeCapabilities::new())),
                    ))
                },
                agent_client_protocol::on_receive_request!(),
            )
            .on_receive_request(
                async |_request: NewSessionRequest, responder, _cx| {
                    responder.respond(
                        NewSessionResponse::new("s-1")
                            .modes(SessionModeState::new("default", vec![SessionMode::new("default", "Default"), SessionMode::new("acceptEdits", "Accept edits")]))
                            .config_options(vec![
                                select("model", SessionConfigOptionCategory::Model, &["opus", "sonnet"]),
                                select("effort", SessionConfigOptionCategory::ThoughtLevel, &["low", "medium", "high", "Extra"]),
                            ]),
                    )
                },
                agent_client_protocol::on_receive_request!(),
            )
            .on_receive_request(
                async move |request: ResumeSessionRequest, responder: Responder<ResumeSessionResponse, V1>, _cx| {
                    resumed.lock().unwrap().push(format!("resume={}", request.session_id));
                    if request.session_id.to_string() == "s-1" {
                        responder.respond(ResumeSessionResponse::new())
                    } else {
                        responder.respond_with_error(agent_client_protocol::Error::invalid_params())
                    }
                },
                agent_client_protocol::on_receive_request!(),
            )
            .on_receive_request(
                async move |request: SetSessionModeRequest, responder, _cx| {
                    set_mode.lock().unwrap().push(format!("mode={}", request.mode_id));
                    responder.respond(SetSessionModeResponse::new())
                },
                agent_client_protocol::on_receive_request!(),
            )
            .on_receive_request(
                async move |request: SetSessionConfigOptionRequest, responder, _cx| {
                    set_option.lock().unwrap().push(format!("{}={}", request.config_id, serde_json::to_value(&request.value).unwrap()["value"].as_str().unwrap_or("?")));
                    responder.respond(SetSessionConfigOptionResponse::new(vec![
                        select("model", SessionConfigOptionCategory::Model, &["opus", "sonnet"]),
                        select("effort", SessionConfigOptionCategory::ThoughtLevel, &["low", "medium", "high", "Extra"]),
                    ]))
                },
                agent_client_protocol::on_receive_request!(),
            )
            .on_receive_request(
                async move |request: PromptRequest, responder: Responder<PromptResponse, V1>, cx: agent_client_protocol::v1::ConnectionTo<Client>| {
                    let session = request.session_id.clone();
                    let send = move |cx: &agent_client_protocol::v1::ConnectionTo<Client>, update| cx.send_notification(SessionNotification::new(session.clone(), update));
                    let say = |text: &str| ContentChunk::new(ContentBlock::Text(TextContent::new(text)));
                    send(&cx, SessionUpdate::AgentThoughtChunk(say("看一下")))?;
                    send(&cx, SessionUpdate::AgentThoughtChunk(say("状态")))?;
                    send(&cx, SessionUpdate::AgentMessageChunk(say("我先检查工作区。")))?;
                    send(&cx, SessionUpdate::ToolCall(ToolCall::new("t1", "git status").kind(ToolKind::Execute).status(ToolCallStatus::Pending)))?;
                    let worker = cx.clone();
                    cx.spawn(async move {
                        let permission = RequestPermissionRequest::new(
                            request.session_id.clone(),
                            ToolCallUpdate::new("t1", ToolCallUpdateFields::new().title("git status").kind(ToolKind::Execute)),
                            vec![
                                PermissionOption::new("allow", "Allow", PermissionOptionKind::AllowOnce),
                                PermissionOption::new("reject", "Reject", PermissionOptionKind::RejectOnce),
                            ],
                        );
                        let answer = worker.send_request(permission).block_task().await?;
                        let allowed = matches!(&answer.outcome, RequestPermissionOutcome::Selected(s) if s.option_id.to_string() == "allow");
                        let fields = ToolCallUpdateFields::new()
                            .status(if allowed { ToolCallStatus::Completed } else { ToolCallStatus::Failed })
                            .content(vec![ToolCallContent::Content(Content::new(ContentBlock::Text(TextContent::new("nothing to commit"))))]);
                        send(&worker, SessionUpdate::ToolCallUpdate(ToolCallUpdate::new("t1", fields)))?;
                        send(&worker, SessionUpdate::AgentMessageChunk(say("工作区")))?;
                        send(&worker, SessionUpdate::AgentMessageChunk(say("是干净的。")))?;
                        responder.respond(PromptResponse::new(StopReason::EndTurn).usage(Usage::new(100, 60, 40)))
                    })
                },
                agent_client_protocol::on_receive_request!(),
            )
    }

    pub(crate) fn allow_first(asked: Arc<Mutex<Vec<PermissionAsk>>>) -> Asker {
        Arc::new(move |question: PermissionAsk| {
            asked.lock().unwrap().push(question.clone());
            Box::pin(async move { question.options.first().map(|o| o.id.clone()) })
        })
    }
}

#[cfg(test)]
mod tests {
    use super::testing::{allow_first, fake_agent};
    use super::*;

    #[tokio::test]
    async fn a_turn_records_its_work_and_ends_on_the_reply() {
        let calls = Arc::new(Mutex::new(vec![]));
        let asked = Arc::new(Mutex::new(vec![]));
        let progress = Arc::new(Mutex::new(Progress::default()));
        let remembered = Arc::new(Mutex::new(String::new()));
        let keep = remembered.clone();
        let (_cancel, rx) = oneshot::channel();
        let setup = Setup {
            modes: &["acceptEdits"],
            tuning: Tuning::new(Some("sonnet".into()), Some("xhigh".into())).unwrap(),
        };
        let turn = run_turn(
            fake_agent(calls.clone()),
            "/tmp".into(),
            "看看状态".into(),
            None,
            setup,
            progress.clone(),
            allow_first(asked.clone()),
            rx,
            move |id| {
                *keep.lock().unwrap() = id.into();
                Ok(())
            },
        )
        .await
        .unwrap();
        assert_eq!(turn.session_id, "s-1");
        assert_eq!(*remembered.lock().unwrap(), "s-1");
        assert_eq!(
            *calls.lock().unwrap(),
            ["mode=acceptEdits", "model=sonnet", "effort=Extra"]
        );
        assert_eq!(asked.lock().unwrap()[0].title, "git status");
        let (steps, reply) = progress.lock().unwrap().clone().split_reply();
        assert_eq!(reply, "工作区是干净的。");
        assert_eq!(
            steps,
            vec![
                Step::Thought {
                    text: "看一下状态".into()
                },
                Step::Message {
                    text: "我先检查工作区。".into()
                },
                Step::Tool {
                    id: "t1".into(),
                    title: "git status".into(),
                    tool: "execute".into(),
                    status: "completed".into(),
                    detail: Some("nothing to commit".into())
                },
            ]
        );
    }

    #[tokio::test]
    async fn a_declined_permission_and_unavailable_settings_are_all_visible() {
        let progress = Arc::new(Mutex::new(Progress::default()));
        let (_cancel, rx) = oneshot::channel();
        let decline: Asker = Arc::new(|_| Box::pin(async { None }));
        let setup = Setup {
            modes: &["agent-full-access"],
            tuning: Tuning::new(Some("gpt-x".into()), None).unwrap(),
        };
        run_turn(
            fake_agent(Arc::new(Mutex::new(vec![]))),
            "/tmp".into(),
            "p".into(),
            None,
            setup,
            progress.clone(),
            decline,
            rx,
            |_| Ok(()),
        )
        .await
        .unwrap();
        let steps = progress.lock().unwrap().steps.clone();
        assert!(matches!(&steps[0], Step::Notice { text } if text.contains("权限档位")));
        assert!(matches!(&steps[1], Step::Notice { text } if text.contains("gpt-x")));
        assert!(steps
            .iter()
            .any(|s| matches!(s, Step::Tool { status, .. } if status == "failed")));
    }

    // Runs a real adapter from PATH, e.g. `ACP_LIVE=claude-agent-acp cargo test live_acp -- --ignored`.
    #[tokio::test]
    #[ignore = "requires an installed, signed-in ACP agent and uses its model quota"]
    async fn live_acp_turn() {
        let command = std::env::var("ACP_LIVE").unwrap_or_else(|_| "claude-agent-acp".into());
        let mut parts = command.split_whitespace();
        let env = crate::agent::env::EnvDiscovery::discover().await;
        let program = env.find(parts.next().unwrap()).expect("agent not on PATH");
        let launch = Launch {
            program,
            args: parts.map(str::to_owned).collect(),
            env: vec![("PATH".into(), env.path().to_string_lossy().into_owned())],
        };
        let raw = Arc::new(Mutex::new(RawLog::default()));
        let progress = Arc::new(Mutex::new(Progress::default()));
        let (_cancel, rx) = oneshot::channel();
        let decline: Asker = Arc::new(|_| Box::pin(async { None }));
        let cwd = tempfile::tempdir().unwrap();
        let setup = Setup {
            modes: &["acceptEdits", "accept-edits", "workspace-write"],
            tuning: Tuning::default(),
        };
        let result = tokio::time::timeout(
            std::time::Duration::from_secs(120),
            run_turn(
                launch.transport(raw.clone()),
                cwd.path().into(),
                "Reply with just the word OK. Do not use any tools.".into(),
                None,
                setup,
                progress.clone(),
                decline,
                rx,
                |_| Ok(()),
            ),
        )
        .await;
        let (steps, reply) = progress.lock().unwrap().clone().split_reply();
        eprintln!(
            "result: {:?}\nreply: {reply:?}\nsteps: {steps:?}",
            result
                .as_ref()
                .map(|r| r.as_ref().map(|t| t.session_id.clone()))
        );
        if result.as_ref().map_or(true, |r| r.is_err()) {
            eprintln!(
                "raw tail:\n{}",
                raw.lock()
                    .unwrap()
                    .text()
                    .lines()
                    .rev()
                    .take(15)
                    .collect::<Vec<_>>()
                    .join("\n")
            );
        }
        assert!(reply.to_uppercase().contains("OK"));
    }

    #[tokio::test]
    async fn a_known_session_resumes_and_an_unknown_one_starts_over() {
        for (id, expected) in [("s-1", "s-1"), ("gone", "s-1")] {
            let calls = Arc::new(Mutex::new(vec![]));
            let progress = Arc::new(Mutex::new(Progress::default()));
            let (_cancel, rx) = oneshot::channel();
            let setup = Setup {
                modes: &[],
                tuning: Tuning::default(),
            };
            let decline: Asker = Arc::new(|_| Box::pin(async { None }));
            let turn = run_turn(
                fake_agent(calls.clone()),
                "/tmp".into(),
                "p".into(),
                Some(id.into()),
                setup,
                progress.clone(),
                decline,
                rx,
                |_| Ok(()),
            )
            .await
            .unwrap();
            assert_eq!(turn.session_id, expected);
            assert_eq!(calls.lock().unwrap()[0], format!("resume={id}"));
            let restarted = matches!(&progress.lock().unwrap().steps[0], Step::Notice { text } if text.contains("无法续接"));
            assert_eq!(restarted, id == "gone");
        }
    }

    #[test]
    fn command_output_streamed_in_meta_becomes_the_tool_detail() {
        let mut progress = Progress::default();
        for update in [
            serde_json::json!({"sessionUpdate":"tool_call","toolCallId":"e1","kind":"execute","title":"git fetch","status":"in_progress",
                "content":[{"type":"terminal","terminalId":"e1"}]}),
            serde_json::json!({"sessionUpdate":"tool_call_update","toolCallId":"e1",
                "_meta":{"terminal_output_delta":{"data":"fatal: ","terminal_id":"e1"}}}),
            serde_json::json!({"sessionUpdate":"tool_call_update","toolCallId":"e1","status":"failed",
                "_meta":{"terminal_output_delta":{"data":"denied\n","terminal_id":"e1"},"terminal_exit":{"exit_code":128,"terminal_id":"e1"}}}),
        ] {
            progress.apply(&serde_json::from_value(update).unwrap());
        }
        assert!(
            matches!(&progress.steps[..], [Step::Tool { status, detail: Some(detail), .. }]
            if status == "failed" && detail == "fatal: denied\n退出码 128")
        );
    }

    #[test]
    fn the_raw_log_keeps_the_newest_megabyte() {
        let mut log = RawLog::default();
        let line = "x".repeat(1000);
        for _ in 0..2000 {
            log.push(LineDirection::Stdout, &line);
        }
        let text = log.text();
        assert!(text.starts_with("[仅保留最后 1 MB]"));
        assert!(text.len() <= RAW_LIMIT + 100);
    }
}
