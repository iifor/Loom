use crate::{agent::env::EnvDiscovery, run::trace::Capture, session::sessions};
use serde_json::Value;
use std::{ffi::OsStr, path::Path, process::Stdio, sync::Mutex, time::Duration};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    process::Command,
    sync::oneshot,
};
use uuid::Uuid;

pub(crate) fn default_agent() -> String {
    "codex".into()
}

// Every CLI that can run steps and conversations. Matching on this enum makes the compiler list
// each place a newly added CLI must be handled.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(crate) enum Agent {
    Codex,
    Claude,
    Antigravity,
}

impl Agent {
    pub(crate) fn parse(id: &str) -> Option<Self> {
        match id {
            "codex" => Some(Self::Codex),
            "claude" => Some(Self::Claude),
            "antigravity" => Some(Self::Antigravity),
            _ => None,
        }
    }

    fn command(self) -> &'static str {
        match self {
            Self::Codex => "codex",
            Self::Claude => "claude",
            Self::Antigravity => "agy",
        }
    }
}

pub(crate) fn command(agent: &str) -> Option<&'static str> {
    Agent::parse(agent).map(Agent::command)
}

pub(crate) const EFFORTS: [&str; 7] = ["minimal", "low", "medium", "high", "xhigh", "max", "ultra"];

// Model and reasoning effort chosen for one turn. Empty fields keep the CLI's own configuration.
// Values are checked before they reach a command line, so neither can carry quotes or flags.
#[derive(Clone, Debug, Default, PartialEq)]
pub(crate) struct Tuning {
    pub(crate) model: Option<String>,
    pub(crate) effort: Option<String>,
}

impl Tuning {
    pub(crate) fn new(model: Option<String>, effort: Option<String>) -> Result<Self, &'static str> {
        let model = model.map(|m| m.trim().to_owned()).filter(|m| !m.is_empty());
        let effort = effort.filter(|e| !e.is_empty());
        if model.as_deref().is_some_and(|m| {
            m.len() > 100
                || m.starts_with('-')
                || !m
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || "._:/-[]".contains(c))
        }) {
            return Err("模型名称无效");
        }
        if effort.as_deref().is_some_and(|e| !EFFORTS.contains(&e)) {
            return Err("思考等级无效");
        }
        Ok(Self { model, effort })
    }

    fn args(&self, agent: Agent) -> Vec<String> {
        let mut args = Vec::new();
        match agent {
            Agent::Codex => {
                if let Some(model) = &self.model {
                    args.extend(["-c".into(), format!("model=\"{model}\"")]);
                }
                if let Some(effort) = &self.effort {
                    args.extend(["-c".into(), format!("model_reasoning_effort=\"{effort}\"")]);
                }
            }
            Agent::Claude | Agent::Antigravity => {
                if let Some(model) = &self.model {
                    args.extend(["--model".into(), model.clone()]);
                }
                if let Some(effort) = &self.effort {
                    args.extend(["--effort".into(), effort.clone()]);
                }
            }
        }
        args
    }

    pub(crate) fn codex_args(&self) -> Vec<String> {
        self.args(Agent::Codex)
    }
}

pub(crate) async fn check_installed(steps: &[crate::run::tasks::Step]) -> Result<(), &'static str> {
    let env = EnvDiscovery::discover().await;
    for step in steps {
        let cmd = command(&step.agent).ok_or("所选 CLI 尚无 worker 适配器")?;
        env.find(cmd)
            .ok_or("步骤指定的 CLI 未安装，请重新检测并选择执行 Agent")?;
    }
    Ok(())
}

#[derive(Default)]
struct WorkerOutput {
    missing_summary: Option<Uuid>,
    verifying: bool,
    custom_schema: bool,
    response_step: Option<u64>,
    response_text: String,
}

impl WorkerOutput {
    fn final_text(&mut self, agent: Agent, record: &Value) -> Result<Option<String>, &'static str> {
        let text: &str = match agent {
            Agent::Claude if record["type"] == "result" => {
                if record["subtype"] != "success" || record["is_error"] == true {
                    let result = record["result"].as_str().unwrap_or_default();
                    if result.contains("400")
                        && (result.to_ascii_lowercase().contains("model")
                            || result.contains("模型"))
                    {
                        return Err(
                            "Claude 的模型服务返回 HTTP 400，请检查本机 CLI 配置的模型与服务端分组",
                        );
                    }
                    return Err("Claude 执行失败，请检查本机 CLI 的服务与登录状态");
                }
                record["result"].as_str().unwrap_or_default()
            }
            Agent::Antigravity if record["event"] == "step_update" => {
                let step = &record["step_update"];
                if step["step_type"]
                    .as_str()
                    .is_some_and(|kind| kind.eq_ignore_ascii_case("agent_response"))
                {
                    if let Some(index) = step["step_index"].as_u64() {
                        if self.response_step != Some(index) {
                            self.response_step = Some(index);
                            self.response_text.clear();
                        }
                        if let Some(delta) = step["text_delta"].as_str() {
                            if self.response_text.len() + delta.len() > 2 * 1024 * 1024 {
                                return Err("Agent 回复超过显示上限");
                            }
                            self.response_text.push_str(delta);
                        }
                    }
                }
                return Ok(None);
            }
            Agent::Antigravity if record["event"] == "result" => {
                let result = &record["result"];
                if !result["status"]
                    .as_str()
                    .is_some_and(|s| s.eq_ignore_ascii_case("success"))
                {
                    return Err("Antigravity 执行失败，请检查本机 CLI 的服务与登录状态");
                }
                let structured_reply = if self.custom_schema {
                    if result["structured_output"].is_object()
                        || result["structured_output"].is_array()
                    {
                        self.response_text =
                            serde_json::to_string(&result["structured_output"]).unwrap_or_default();
                        Some(self.response_text.as_str()).filter(|s| !s.trim().is_empty())
                    } else {
                        None
                    }
                } else {
                    result["structured_output"]["reply"]
                        .as_str()
                        .filter(|s| !s.trim().is_empty())
                };
                if self.verifying
                    && (result["structured_output"]["completed"].as_bool() != Some(true)
                        || structured_reply.is_none())
                {
                    return Err("Antigravity 未能核实本步结果，请检查保留的工作区");
                }
                let reply = structured_reply
                    .or_else(|| result["response"].as_str())
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or(&self.response_text);
                self.missing_summary = None;
                if reply.trim().is_empty() && !self.verifying {
                    if let Some(id) = result["conversation_id"]
                        .as_str()
                        .and_then(|s| Uuid::parse_str(s).ok())
                    {
                        self.missing_summary = Some(id);
                        return Ok(None);
                    }
                }
                reply
            }
            _ => return Ok(None),
        };
        Some(text)
            .filter(|s| !s.trim().is_empty() && s.len() <= 2 * 1024 * 1024)
            .map(|s| Some(s.to_owned()))
            .ok_or("Agent 未返回有效的最终回复")
    }
}

pub(crate) async fn worker_turn(
    agent: &str,
    directory: &Path,
    prompt: &str,
    read_only: bool,
    limit: Duration,
    tuning: &Tuning,
    capture: &Mutex<Capture>,
) -> Result<String, &'static str> {
    worker_turn_with_schema(agent, directory, prompt, read_only, limit, tuning, None, capture).await
}

pub(crate) async fn worker_turn_with_schema(
    agent: &str,
    directory: &Path,
    prompt: &str,
    read_only: bool,
    limit: Duration,
    tuning: &Tuning,
    output_schema: Option<&str>,
    capture: &Mutex<Capture>,
) -> Result<String, &'static str> {
    capture.lock().unwrap().input = prompt.to_owned();
    let env = EnvDiscovery::discover().await;
    let agent = Agent::parse(agent).ok_or("该 Agent 尚无 worker 适配器")?;
    let program = env
        .find(agent.command())
        .ok_or("未找到步骤指定的本机 CLI")?;
    if agent == Agent::Codex {
        let (_keep_open, rx) = oneshot::channel();
        let path = env.path();
        let turn = sessions::codex_exchange(
            &program,
            &path,
            directory,
            prompt,
            None,
            read_only,
            tuning,
            rx,
            |_| Ok(()),
            Some(capture),
        );
        return crate::agent::controlled_cli::timeout(limit, turn)
            .await
            .map_err(|_| "CLI 执行超时")?
            .map(|reply| reply.text);
    }
    let path = env.path();
    let execute = async {
        match external_turn(
            agent,
            &program,
            &path,
            directory,
            prompt,
            ExternalMode {
                read_only,
                verify: None,
                output_schema,
            },
            tuning,
            capture,
        )
        .await?
        {
            ExternalReply::Text(text) => Ok(text),
            ExternalReply::MissingSummary(id) => {
                let request = "Review the preceding turn in this conversation. Do not repeat the task or make changes. Use the observed tool results to determine whether the requested work was completed. Return completed=true only if those results establish success, and supply the final reply requested by the user, preserving any required exact wording. Otherwise return completed=false and explain what remains.";
                match external_turn(
                    agent,
                    &program,
                    &path,
                    directory,
                    request,
                    ExternalMode {
                        read_only,
                        verify: Some(id),
                        output_schema: None,
                    },
                    tuning,
                    capture,
                )
                .await?
                {
                    ExternalReply::Text(text) => Ok(text),
                    ExternalReply::MissingSummary(_) => Err("Antigravity 未提供可核实的最终回复"),
                }
            }
        }
    };
    crate::agent::controlled_cli::timeout(limit, execute)
        .await
        .map_err(|_| "CLI 执行超时")?
}

enum ExternalReply {
    Text(String),
    MissingSummary(Uuid),
}

struct ExternalMode<'a> {
    read_only: bool,
    verify: Option<Uuid>,
    output_schema: Option<&'a str>,
}

async fn external_turn(
    agent: Agent,
    program: &Path,
    path: &OsStr,
    directory: &Path,
    prompt: &str,
    mode: ExternalMode<'_>,
    tuning: &Tuning,
    capture: &Mutex<Capture>,
) -> Result<ExternalReply, &'static str> {
    let mut cmd = Command::new(program);
    cmd.args(tuning.args(agent));
    cmd.current_dir(directory)
        .env("PATH", path)
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    let ExternalMode {
        read_only,
        verify: resume,
        output_schema,
    } = mode;
    let verifying = resume.is_some();
    let custom_schema = output_schema.is_some() && !verifying;
    match agent {
        Agent::Claude => {
            cmd.args([
                "--print",
                "--output-format",
                "stream-json",
                "--verbose",
                "--permission-mode",
                if read_only { "plan" } else { "acceptEdits" },
            ])
            .stdin(Stdio::piped())
            .arg("--no-session-persistence");
            if read_only {
                cmd.args(["--tools", "Read,Glob,Grep"]);
            }
        }
        Agent::Antigravity => {
            if let Some(id) = resume {
                cmd.arg("--conversation").arg(id.to_string());
            }
            let schema = if verifying {
                r#"{"type":"object","properties":{"completed":{"type":"boolean"},"reply":{"type":"string","minLength":1}},"required":["completed","reply"],"additionalProperties":false}"#
            } else if let Some(custom) = output_schema {
                custom
            } else {
                r#"{"type":"object","properties":{"reply":{"type":"string","minLength":1}},"required":["reply"],"additionalProperties":false}"#
            };
            cmd.args([
                "--output-format",
                "stream-json",
                "--mode",
                if verifying || read_only {
                    "plan"
                } else {
                    "accept-edits"
                },
                "--sandbox",
                "--disable-slash-commands",
                "--json-schema",
                schema,
            ])
            .arg(format!("--print={prompt}"))
            .stdin(Stdio::null());
        }
        Agent::Codex => return Err("Codex 通过独立的会话通道执行"),
    }
    let (mut child, _group) =
        crate::agent::controlled_cli::spawn(&mut cmd).map_err(|_| "无法启动所选 Agent CLI")?;
    let mut stdout = BufReader::new(child.stdout.take().ok_or("无法建立输出管道")?);
    let input = child.stdin.take();
    let exchange = async {
        let send = async {
            if let Some(mut input) = input {
                input
                    .write_all(prompt.as_bytes())
                    .await
                    .map_err(|_| "无法发送需求")?;
            }
            Ok::<_, &'static str>(())
        };
        let read = async {
            let mut output = WorkerOutput {
                verifying,
                custom_schema,
                ..Default::default()
            };
            let mut reply = None;
            let mut line = Vec::new();
            loop {
                line.clear();
                let n = (&mut stdout)
                    .take(4 * 1024 * 1024)
                    .read_until(b'\n', &mut line)
                    .await
                    .map_err(|_| "读取 Agent 输出失败")?;
                if n == 0 {
                    break;
                }
                if n == 4 * 1024 * 1024 && !line.ends_with(b"\n") {
                    return Err("Agent 事件超过大小上限");
                }
                capture.lock().unwrap().observe(&line);
                if let Ok(record) = serde_json::from_slice::<Value>(&line) {
                    if let Some(text) = output.final_text(agent, &record)? {
                        reply = Some(text);
                    }
                }
            }
            if !child
                .wait()
                .await
                .map_err(|_| "无法获取 CLI 退出状态")?
                .success()
            {
                return Err("CLI 执行失败，请检查本机 CLI 的服务与登录状态");
            }
            if let Some(id) = output.missing_summary {
                return Ok(ExternalReply::MissingSummary(id));
            }
            reply.map(ExternalReply::Text).ok_or("CLI 未返回完成事件")
        };
        tokio::try_join!(send, read).map(|(_, reply)| reply)
    };
    exchange.await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn only_successful_terminal_events_return_worker_results() {
        let mut output = WorkerOutput::default();
        assert_eq!(
            output
                .final_text(
                    Agent::Claude,
                    &json!({"type":"result","subtype":"success","result":"ok"})
                )
                .unwrap()
                .as_deref(),
            Some("ok")
        );
        assert!(output
            .final_text(
                Agent::Claude,
                &json!({"type":"result","subtype":"success","is_error":true,"result":"failed"})
            )
            .is_err());
        assert_eq!(
            output
                .final_text(
                    Agent::Antigravity,
                    &json!({"event":"result","result":{"status":"SUCCESS","response":"ok"}})
                )
                .unwrap()
                .as_deref(),
            Some("ok")
        );
        assert!(output
            .final_text(
                Agent::Antigravity,
                &json!({"event":"result","result":{"status":"ERROR","response":"failed"}})
            )
            .is_err());
        assert!(output
            .final_text(Agent::Antigravity, &json!({"event":"step_update"}))
            .unwrap()
            .is_none());
    }
    #[test]
    fn agy_prefers_the_structured_reply_to_formatted_or_empty_text() {
        let mut output = WorkerOutput::default();
        for response in ["", "```json\n{\"reply\":\"WORKER_OK\"}\n```"] {
            let event = json!({"event":"result","result":{"status":"SUCCESS","response":response,"structured_output":{"reply":"WORKER_OK"}}});
            assert_eq!(
                output
                    .final_text(Agent::Antigravity, &event)
                    .unwrap()
                    .as_deref(),
                Some("WORKER_OK")
            );
        }
        let empty = json!({"event":"result","result":{"status":"SUCCESS","response":"","structured_output":{"reply":""}}});
        assert!(output.final_text(Agent::Antigravity, &empty).is_err());
    }
    #[test]
    fn empty_agy_success_can_only_be_recovered_from_its_own_confirmed_conversation() {
        let id = Uuid::new_v4();
        let empty = json!({"event":"result","result":{"conversation_id":id.to_string(),"status":"SUCCESS","response":""}});
        let mut output = WorkerOutput::default();
        assert!(output
            .final_text(Agent::Antigravity, &empty)
            .unwrap()
            .is_none());
        assert_eq!(output.missing_summary, Some(id));
        let mut recap = WorkerOutput {
            verifying: true,
            ..Default::default()
        };
        assert!(recap.final_text(Agent::Antigravity, &empty).is_err());
        let mut result = json!({"event":"result","result":{"status":"SUCCESS","structured_output":{"completed":false,"reply":"incomplete"}}});
        assert!(recap.final_text(Agent::Antigravity, &result).is_err());
        result["result"]["structured_output"] = json!({"completed":true,"reply":"verified"});
        assert_eq!(
            recap
                .final_text(Agent::Antigravity, &result)
                .unwrap()
                .as_deref(),
            Some("verified")
        );
        result["result"]["structured_output"]["reply"] = json!("");
        result["result"]["response"] = json!("formatted JSON");
        assert!(recap.final_text(Agent::Antigravity, &result).is_err());
    }
    #[test]
    fn agy_streamed_response_requires_a_success_event() {
        let mut output = WorkerOutput::default();
        for (index, text) in [(1, "working"), (2, "WORKER"), (2, "_OK")] {
            assert!(output.final_text(Agent::Antigravity, &json!({"event":"step_update","step_update":{"step_index":index,"step_type":"AGENT_RESPONSE","text_delta":text}})).unwrap().is_none());
        }
        assert_eq!(
            output
                .final_text(
                    Agent::Antigravity,
                    &json!({"event":"result","result":{"status":"SUCCESS","response":""}})
                )
                .unwrap()
                .as_deref(),
            Some("WORKER_OK")
        );
    }
}
