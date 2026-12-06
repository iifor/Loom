use crate::{
    agent::acp::{self, Launch, PermissionAsk, Progress, RawLog, Setup, Step},
    agent::env::EnvDiscovery,
    agent::providers,
    workspace::workspaces::{self, owned_workspace, Workspace},
};
use agent_client_protocol::{Client, DynConnectTo};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    ffi::OsStr,
    fs::{self, File, OpenOptions},
    path::{Path, PathBuf},
    process::Stdio,
    sync::{Arc, Mutex},
};
use tauri::{AppHandle, Manager, State};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    process::Command,
    sync::oneshot,
};
use uuid::Uuid;

#[derive(Clone, Serialize, Deserialize)]
pub struct Message {
    role: String,
    text: String,
    // Unix seconds, used to place messages among flow runs.
    at: u64,
    // For a reply: how the agent got there, how long it took, and its full-output log file.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    steps: Vec<Step>,
    #[serde(default, rename = "elapsedMs", skip_serializing_if = "Option::is_none")]
    elapsed_ms: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    log: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    usage: Option<acp::TokenUsage>,
}

impl Message {
    fn now(role: &str, text: String) -> Self {
        let at = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| d.as_secs());
        Self {
            role: role.into(),
            text,
            at,
            steps: vec![],
            elapsed_ms: None,
            log: None,
            usage: None,
        }
    }
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

/// The turn in progress as the UI polls it: steps so far, when it started, and any question waiting for the user.
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveView {
    started_at: u64,
    steps: Vec<Step>,
    permission: Option<PermissionAsk>,
}

// Shared with the turn task while it runs; never written to disk.
struct Live {
    started: u64,
    progress: Arc<Mutex<Progress>>,
    raw: Arc<Mutex<RawLog>>,
    permission: Option<(PermissionAsk, oneshot::Sender<Option<String>>)>,
}

#[derive(Clone, Default, Serialize, Deserialize)]
pub struct SessionView {
    #[serde(default)]
    agent: Option<String>,
    messages: Vec<Message>,
    running: bool,
    error: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    live: Option<LiveView>,
}

#[derive(Clone, Serialize, Deserialize)]
pub(crate) struct ChatInfo {
    agent: String,
    title: String,
}

#[derive(Default, Serialize, Deserialize)]
struct Session {
    chat: Option<ChatInfo>,
    #[serde(default)]
    deleted: bool,
    native_id: Option<String>,
    #[serde(skip)]
    cancel: Option<oneshot::Sender<()>>,
    #[serde(skip)]
    live: Option<Live>,
    view: SessionView,
}

#[derive(Default, Clone)]
pub struct Sessions(Arc<Mutex<HashMap<String, Session>>>);

const STORE_ERROR: &str = "无法读写本地 CLI 会话";

fn session_store(app: &AppHandle) -> Result<PathBuf, &'static str> {
    Ok(app
        .path()
        .app_local_data_dir()
        .map_err(|_| STORE_ERROR)?
        .join("chat-sessions"))
}

// Root chats share a checkout, so their IDs identify both the project bucket and the transcript.
fn project_key(root: &Path) -> String {
    format!("{:x}", Sha256::digest(root.to_string_lossy().as_bytes()))
}

fn project_chat_id(workspace: &str) -> Result<Option<(&str, Uuid)>, &'static str> {
    let Some(rest) = workspace.strip_prefix("project.") else {
        return Ok(None);
    };
    let (key, id) = rest.split_once('.').ok_or("会话标识无效")?;
    if key.len() != 64 || !key.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("会话标识无效");
    }
    Ok(Some((
        key,
        Uuid::parse_str(id).map_err(|_| "会话标识无效")?,
    )))
}

fn transcript_path(store: &Path, workspace: &str) -> Result<PathBuf, &'static str> {
    if let Some((key, id)) = project_chat_id(workspace)? {
        return Ok(store.join("projects").join(key).join(format!("{id}.json")));
    }
    let id = Uuid::parse_str(workspace).map_err(|_| "工作区标识无效")?;
    Ok(store.join(format!("{id}.json")))
}

fn chat_file(app: &AppHandle, workspace: &str) -> Result<PathBuf, &'static str> {
    transcript_path(&session_store(app)?, workspace)
}

fn project_chat_ids(store: &Path, root: &Path) -> Result<Vec<String>, &'static str> {
    let key = project_key(root);
    let entries = match fs::read_dir(store.join("projects").join(&key)) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(vec![]),
        Err(_) => return Err(STORE_ERROR),
    };
    let mut ids = Vec::new();
    for entry in entries {
        let path = entry.map_err(|_| STORE_ERROR)?.path();
        if path.extension() == Some(OsStr::new("json")) {
            if let Some(id) = path
                .file_stem()
                .and_then(OsStr::to_str)
                .and_then(|s| Uuid::parse_str(s).ok())
            {
                ids.push(format!("project.{key}.{id}"));
            }
        }
    }
    Ok(ids)
}

pub(crate) fn project_chats(app: &AppHandle, root: &Path) -> Result<Vec<Workspace>, &'static str> {
    let mut chats = Vec::new();
    for id in project_chat_ids(&session_store(app)?, root)? {
        let (chat, deleted, running) = sidebar_info(app, &id)?;
        if chat.is_some() && !deleted {
            chats.push(Workspace {
                id,
                path: root.to_owned(),
                chat,
                running,
                conversation_deleted: false,
            });
        }
    }
    Ok(chats)
}

pub(crate) async fn conversation_root(
    app: &AppHandle,
    directory: &Path,
    workspace: &str,
) -> Result<PathBuf, &'static str> {
    let Some((key, _)) = project_chat_id(workspace)? else {
        return owned_workspace(app, directory, workspace).await;
    };
    let root = workspaces::project_root(directory).await?;
    if key != project_key(&root) || sidebar_info(app, workspace)?.0.is_none() {
        return Err("找不到属于当前项目的会话");
    }
    Ok(root)
}

fn read_record<T: serde::de::DeserializeOwned>(path: &Path) -> Result<Option<T>, &'static str> {
    match File::open(path) {
        Ok(file) => serde_json::from_reader(std::io::BufReader::new(file))
            .map(Some)
            .map_err(|_| STORE_ERROR),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(_) => Err(STORE_ERROR),
    }
}

// Returns the chat, whether it was deleted, and whether a reply is in progress.
// A turn lives in `Sessions` until it settles, so a restart never reports a stale reply.
pub(crate) fn sidebar_info(
    app: &AppHandle,
    workspace: &str,
) -> Result<(Option<ChatInfo>, bool, bool), &'static str> {
    #[derive(Default, Deserialize)]
    struct Header {
        chat: Option<ChatInfo>,
        #[serde(default)]
        deleted: bool,
    }
    let header = read_record::<Header>(&chat_file(app, workspace)?)?.unwrap_or_default();
    let running = app
        .state::<Sessions>()
        .0
        .lock()
        .unwrap()
        .get(workspace)
        .is_some_and(|session| session.view.running);
    Ok((header.chat, header.deleted, running))
}

fn save(path: &Path, session: &Session) -> Result<(), &'static str> {
    let mut tmp = tempfile::NamedTempFile::new_in(path.parent().ok_or(STORE_ERROR)?)
        .map_err(|_| STORE_ERROR)?;
    serde_json::to_writer(tmp.as_file_mut(), session).map_err(|_| STORE_ERROR)?;
    tmp.as_file().sync_all().map_err(|_| STORE_ERROR)?;
    tmp.persist(path).map_err(|_| STORE_ERROR)?;
    Ok(())
}

fn lock_file(path: &Path) -> Result<File, &'static str> {
    OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(path.with_extension("lock"))
        .map_err(|_| STORE_ERROR)
}

fn delete_conversation(
    file: &Path,
    workspace: &str,
    sessions: &Sessions,
) -> Result<(), &'static str> {
    fs::create_dir_all(file.parent().ok_or(STORE_ERROR)?).map_err(|_| STORE_ERROR)?;
    let lease = lock_file(file)?;
    lease
        .try_lock()
        .map_err(|_| "对话正在使用，请等回复结束或停止回复后重试")?;
    let mut entries = sessions.0.lock().unwrap_or_else(|e| e.into_inner());
    // Retain only the deletion marker so rediscovering the Git worktree won't restore its sidebar row.
    save(
        file,
        &Session {
            deleted: true,
            ..Default::default()
        },
    )?;
    entries.remove(workspace);
    let _ = fs::remove_dir_all(logs_dir(file));
    Ok(())
}

// Each reply's full output sits next to the transcript, one file per turn.
fn logs_dir(file: &Path) -> PathBuf {
    file.with_extension("")
}

fn write_log(file: &Path, started: u64, raw: &RawLog) -> Option<String> {
    let name = format!("turn-{started}.log");
    let dir = logs_dir(file);
    fs::create_dir_all(&dir).ok()?;
    fs::write(dir.join(&name), raw.text()).ok()?;
    Some(name)
}

#[tauri::command]
pub async fn delete_workspace_conversation(
    app: AppHandle,
    directory: PathBuf,
    workspace: String,
) -> Result<Workspace, &'static str> {
    let path = conversation_root(&app, &directory, &workspace).await?;
    delete_conversation(
        &chat_file(&app, &workspace)?,
        &workspace,
        &app.state::<Sessions>(),
    )?;
    Ok(Workspace {
        id: workspace,
        path,
        chat: None,
        conversation_deleted: true,
        running: false,
    })
}

#[tauri::command]
pub fn session_view(
    app: AppHandle,
    workspace: String,
    sessions: State<Sessions>,
) -> Result<SessionView, &'static str> {
    if let Some(session) = sessions.0.lock().unwrap_or_else(|e| e.into_inner()).get(&workspace) {
        let mut view = session.view.clone();
        view.live = session.live.as_ref().map(|live| LiveView {
            started_at: live.started,
            steps: live.progress.lock().unwrap_or_else(|e| e.into_inner()).steps.clone(),
            permission: live
                .permission
                .as_ref()
                .map(|(question, _)| question.clone()),
        });
        return Ok(view);
    }
    let path = chat_file(&app, &workspace)?;
    let Some(mut saved) = read_record::<Session>(&path)? else {
        return Ok(SessionView::default());
    };
    if saved.view.running {
        let lease = lock_file(&path)?;
        if lease.try_lock().is_ok() {
            // The previous writer may have finished between the first read and the lock.
            saved = read_record(&path)?.ok_or(STORE_ERROR)?;
            if saved.view.running {
                saved.view.running = false;
                saved.view.error = Some("上次执行已中断。".into());
                save(&path, &saved)?;
            }
        }
    }
    if saved.view.agent.is_none() {
        saved.view.agent = saved.chat.map(|info| info.agent);
    }
    Ok(saved.view)
}

#[tauri::command]
pub fn cancel_turn(workspace: String, sessions: State<Sessions>) {
    if let Some(session) = sessions.0.lock().unwrap_or_else(|e| e.into_inner()).get_mut(&workspace) {
        if let Some(cancel) = session.cancel.take() {
            let _ = cancel.send(());
        }
        // A question still waiting for the user is declined so the agent can stop.
        if let Some((_, answer)) = session
            .live
            .as_mut()
            .and_then(|live| live.permission.take())
        {
            let _ = answer.send(None);
        }
    }
}

fn answer(
    sessions: &Sessions,
    workspace: &str,
    option: Option<String>,
) -> Result<(), &'static str> {
    let (_, sender) = sessions
        .0
        .lock()
        .unwrap()
        .get_mut(workspace)
        .and_then(|session| session.live.as_mut())
        .and_then(|live| live.permission.take())
        .ok_or("没有等待确认的请求")?;
    let _ = sender.send(option);
    Ok(())
}

/// Answers the agent's pending permission request; `None` declines it.
#[tauri::command]
pub fn answer_permission(
    workspace: String,
    option: Option<String>,
    sessions: State<Sessions>,
) -> Result<(), &'static str> {
    answer(&sessions, &workspace, option)
}

/// The full output of a reply: the running turn's when `log` is absent, otherwise a saved turn's.
#[tauri::command]
pub fn turn_log(
    app: AppHandle,
    workspace: String,
    log: Option<String>,
    sessions: State<Sessions>,
) -> Result<String, &'static str> {
    let Some(name) = log else {
        return sessions
            .0
            .lock()
            .unwrap()
            .get(&workspace)
            .and_then(|session| session.live.as_ref())
            .map(|live| live.raw.lock().unwrap_or_else(|e| e.into_inner()).text())
            .ok_or("当前没有进行中的回复");
    };
    let valid = name
        .strip_prefix("turn-")
        .and_then(|rest| rest.strip_suffix(".log"))
        .is_some_and(|ms| !ms.is_empty() && ms.chars().all(|c| c.is_ascii_digit()));
    if !valid {
        return Err("输出记录名称无效");
    }
    fs::read_to_string(logs_dir(&chat_file(&app, &workspace)?).join(name))
        .map_err(|_| "找不到这一轮的完整输出")
}

#[derive(Default)]
pub(crate) struct Reply {
    native_id: Option<String>,
    pub(crate) text: String,
    complete: bool,
}

impl Reply {
    fn record(&mut self, bytes: &[u8]) -> Result<(), &'static str> {
        let Ok(record) = serde_json::from_slice::<Value>(bytes) else {
            return Ok(());
        };
        match record["type"].as_str() {
            Some("thread.started") => {
                if let Some(id) = record["thread_id"]
                    .as_str()
                    .filter(|id| uuid::Uuid::parse_str(id).is_ok())
                {
                    self.native_id = Some(id.to_owned());
                }
            }
            Some("item.completed") if record["item"]["type"] == "agent_message" => {
                if let Some(text) = record["item"]["text"].as_str() {
                    if self.text.len() + text.len() > 2 * 1024 * 1024 {
                        return Err("Agent 回复超过显示上限");
                    }
                    if !self.text.is_empty() {
                        self.text.push('\n');
                    }
                    self.text.push_str(text);
                }
            }
            Some("turn.completed") => self.complete = true,
            Some("turn.failed") => return Err("Agent 执行失败，请检查 CLI 登录状态和模型连接"),
            _ => {}
        }
        Ok(())
    }
}

#[cfg(test)]
#[cfg(all(test, unix))]
pub(crate) async fn codex_turn(
    program: &Path,
    search_path: &OsStr,
    directory: &Path,
    prompt: &str,
    resume: Option<&str>,
    read_only: bool,
    tuning: &providers::Tuning,
    cancel: oneshot::Receiver<()>,
) -> Result<Reply, &'static str> {
    codex_exchange(
        program,
        search_path,
        directory,
        prompt,
        resume,
        read_only,
        tuning,
        cancel,
        |_| Ok(()),
        None,
    )
    .await
}

pub(crate) async fn codex_exchange(
    program: &Path,
    search_path: &OsStr,
    directory: &Path,
    prompt: &str,
    resume: Option<&str>,
    read_only: bool,
    tuning: &providers::Tuning,
    mut cancel: oneshot::Receiver<()>,
    mut remember: impl FnMut(Uuid) -> Result<(), &'static str>,
    capture: Option<&Mutex<crate::run::trace::Capture>>,
) -> Result<Reply, &'static str> {
    let sandbox = if read_only {
        "read-only"
    } else {
        "workspace-write"
    };
    let mut cmd = Command::new(program);
    cmd.current_dir(directory)
        .env("PATH", search_path)
        .arg("exec");
    if let Some(id) = resume {
        let mode = format!("sandbox_mode=\"{sandbox}\"");
        cmd.args(["resume", "--json", "-c", &mode])
            .args(tuning.codex_args())
            .args(["--", id, "-"]);
    } else {
        cmd.args(["--json", "--sandbox", sandbox])
            .args(tuning.codex_args())
            .args(["--", "-"]);
    }
    cmd.stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    let (mut child, _group) =
        crate::agent::controlled_cli::spawn(&mut cmd).map_err(|_| "无法启动 Codex CLI")?;
    let mut stdin = child.stdin.take().ok_or("无法建立输入管道")?;
    let mut stdout = BufReader::new(child.stdout.take().ok_or("无法建立输出管道")?);
    let read_turn = async {
        stdin
            .write_all(prompt.as_bytes())
            .await
            .map_err(|_| "无法发送需求")?;
        drop(stdin);
        let mut reply = Reply::default();
        let mut native_id = resume.map(str::to_owned);
        let mut line = Vec::new();
        loop {
            line.clear();
            let count = (&mut stdout)
                .take(4 * 1024 * 1024)
                .read_until(b'\n', &mut line)
                .await
                .map_err(|_| "读取 Agent 输出失败")?;
            if count == 0 {
                break;
            }
            if count == 4 * 1024 * 1024 && !line.ends_with(b"\n") {
                return Err("Agent 事件超过大小上限");
            }
            if let Some(capture) = capture {
                capture.lock().unwrap_or_else(|e| e.into_inner()).observe(&line);
            }
            reply.record(&line)?;
            if let Some(id) = &reply.native_id {
                if let Some(expected) = &native_id {
                    if expected != id {
                        return Err("CLI 返回了其他会话的标识");
                    }
                } else {
                    remember(Uuid::parse_str(id).map_err(|_| "CLI 会话标识无效")?)?;
                    native_id = Some(id.clone());
                }
            }
        }
        let status = child.wait().await.map_err(|_| "无法获取 CLI 退出状态")?;
        if !status.success() || !reply.complete {
            return Err("CLI 未完成本轮，请检查本机 Codex 配置及网络");
        }
        if resume.is_none() && reply.native_id.is_none() {
            return Err("CLI 未返回可续接的会话标识");
        }
        Ok(reply)
    };
    let result = tokio::select! {
        biased;
        _ = &mut cancel => Err("本轮已取消"),
        result = read_turn => result,
    };
    if result.is_err() {
        let _ = child.kill().await;
    }
    result
}

fn validate_prompt(prompt: &str) -> Result<(), &'static str> {
    if prompt.trim().is_empty() || prompt.len() > 24000 || prompt.contains('\0') {
        return Err("请输入有效需求，最多 24 KB");
    }
    Ok(())
}

type Connect = Box<dyn FnOnce(Arc<Mutex<RawLog>>) -> DynConnectTo<Client> + Send>;

/// How much the agent may do without asking, chosen with each message.
#[derive(Clone, Copy)]
enum Permission {
    Ask,
    Auto,
    Full,
}

impl Permission {
    fn parse(value: Option<&str>) -> Result<Self, &'static str> {
        match value.unwrap_or("auto") {
            "ask" => Ok(Self::Ask),
            "auto" => Ok(Self::Auto),
            "full" => Ok(Self::Full),
            _ => Err("权限档位无效"),
        }
    }
}

// Every CLI is driven through its ACP server, in the session mode that matches the chosen level.
fn acp_launch(
    env: &EnvDiscovery,
    agent: &str,
    permission: Permission,
) -> Result<(Connect, &'static [&'static str]), String> {
    type Modes = [&'static [&'static str]; 3];
    let (command, args, levels, install): (&str, &[&str], Modes, &str) = match agent {
        "claude" => (
            "claude-agent-acp",
            &[],
            [&["default"], &["auto"], &["bypassPermissions"]],
            "npm i -g @agentclientprotocol/claude-agent-acp",
        ),
        "codex" => (
            "codex-acp",
            &[],
            [&["read-only"], &["agent"], &["agent-full-access"]],
            "npm i -g @agentclientprotocol/codex-acp",
        ),
        "antigravity" => (
            "agy",
            &["acp"],
            [&["default"], &["auto"], &[]],
            "安装并登录 Antigravity CLI",
        ),
        _ => return Err("所选 CLI 尚不支持会话".into()),
    };
    let modes = levels[permission as usize];
    if modes.is_empty() {
        return Err("Antigravity 不支持完全访问，请换一个权限档位".into());
    }
    let program = env
        .find(command)
        .ok_or_else(|| format!("未找到 {command}，请先在终端运行：{install}"))?;
    let mut vars = vec![("PATH".to_owned(), env.path().to_string_lossy().into_owned())];
    if agent == "codex" {
        vars.push(("INITIAL_AGENT_MODE".into(), modes[0].into()));
    }
    let launch = Launch {
        program,
        args: args.iter().map(|a| a.to_string()).collect(),
        env: vars,
    };
    Ok((
        Box::new(move |raw| DynConnectTo::new(launch.transport(raw))),
        modes,
    ))
}

#[tauri::command]
pub async fn new_free_chat(
    app: AppHandle,
    directory: PathBuf,
    worker: Option<String>,
    prompt: String,
    model: Option<String>,
    effort: Option<String>,
    permission: Option<String>,
    independent_worktree: Option<bool>,
) -> Result<Workspace, String> {
    validate_prompt(&prompt)?;
    let permission = Permission::parse(permission.as_deref())?;
    let tuning = providers::Tuning::new(model, effort)?;
    let worker = match worker {
        Some(agent) => agent,
        None => {
            let db = crate::db::path(&app.config().identifier)?;
            crate::settings::read(&crate::db::ready(&db)?)?.default_worker
        }
    };
    let (connect, modes) = acp_launch(&EnvDiscovery::discover().await, &worker, permission)?;
    let id = Uuid::new_v4();
    let root = workspaces::project_root(&directory).await?;
    let isolated = independent_worktree.unwrap_or(true);
    let session_id = if isolated {
        id.to_string()
    } else {
        format!("project.{}.{id}", project_key(&root))
    };
    let file = chat_file(&app, &session_id)?;
    fs::create_dir_all(file.parent().ok_or(STORE_ERROR)?).map_err(|_| STORE_ERROR)?;
    let chat = ChatInfo {
        agent: worker,
        title: prompt
            .trim()
            .lines()
            .next()
            .unwrap_or("")
            .chars()
            .take(100)
            .collect(),
    };
    let mut workspace = if isolated {
        workspaces::create_named(&root, &workspaces::store(&app)?, id).await?
    } else {
        Workspace {
            id: session_id,
            path: root,
            chat: None,
            conversation_deleted: false,
            running: false,
        }
    };
    launch(
        app.state::<Sessions>().inner().clone(),
        &workspace.id,
        workspace.path.clone(),
        connect,
        modes,
        prompt,
        file,
        &chat.agent,
        tuning,
        Some(chat.clone()),
    )?;
    workspace.chat = Some(chat);
    workspace.running = true;
    Ok(workspace)
}

#[tauri::command]
pub async fn send_turn(
    app: AppHandle,
    directory: PathBuf,
    workspace: String,
    prompt: String,
    worker: Option<String>,
    model: Option<String>,
    effort: Option<String>,
    permission: Option<String>,
) -> Result<(), String> {
    validate_prompt(&prompt)?;
    let permission = Permission::parse(permission.as_deref())?;
    let tuning = providers::Tuning::new(model, effort)?;
    let cwd = conversation_root(&app, &directory, &workspace).await?;
    let file = chat_file(&app, &workspace)?;
    let view = session_view(app.clone(), workspace.clone(), app.state::<Sessions>())?;
    let agent = match view.agent.or(worker) {
        Some(agent) => agent,
        None => {
            let db = crate::db::path(&app.config().identifier)?;
            crate::settings::read(&crate::db::ready(&db)?)?.default_worker
        }
    };
    let (connect, modes) = acp_launch(&EnvDiscovery::discover().await, &agent, permission)?;
    fs::create_dir_all(file.parent().ok_or(STORE_ERROR)?).map_err(|_| STORE_ERROR)?;
    Ok(launch(
        app.state::<Sessions>().inner().clone(),
        &workspace,
        cwd,
        connect,
        modes,
        prompt,
        file,
        &agent,
        tuning,
        None,
    )?)
}

#[allow(clippy::too_many_arguments)]
fn launch(
    sessions: Sessions,
    workspace: &str,
    cwd: PathBuf,
    connect: Connect,
    modes: &'static [&'static str],
    prompt: String,
    file: PathBuf,
    agent: &str,
    tuning: providers::Tuning,
    new_chat: Option<ChatInfo>,
) -> Result<(), &'static str> {
    const BUSY: &str = "当前会话正在回复";
    let (sender, receiver) = oneshot::channel();
    let lease = lock_file(&file)?;
    lease.try_lock().map_err(|_| BUSY)?;
    let progress = Arc::new(Mutex::new(Progress::default()));
    let raw = Arc::new(Mutex::new(RawLog::default()));
    let started = now_ms();
    let native_id = {
        let mut entries = sessions.0.lock().unwrap_or_else(|e| e.into_inner());
        if entries.get(workspace).is_some_and(|s| s.view.running) {
            return Err(BUSY);
        }
        let mut session = read_record::<Session>(&file)?.unwrap_or_else(|| Session {
            chat: new_chat,
            ..Default::default()
        });
        if session.deleted && project_chat_id(workspace)?.is_some() {
            return Err("会话已删除");
        }
        let bound = session
            .chat
            .as_ref()
            .map(|chat| chat.agent.as_str())
            .or(session.view.agent.as_deref());
        if bound.is_some_and(|bound| bound != agent) {
            return Err("会话 Agent 已变更，请刷新后重试");
        }
        session.deleted = false;
        session.view.agent = Some(agent.to_owned());
        session
            .view
            .messages
            .push(Message::now("user", prompt.clone()));
        session.view.running = true;
        session.view.error = None;
        session.cancel = Some(sender);
        session.live = Some(Live {
            started,
            progress: progress.clone(),
            raw: raw.clone(),
            permission: None,
        });
        save(&file, &session)?;
        let binding = session.native_id.clone();
        entries.insert(workspace.to_string(), session);
        binding
    };
    let workspace = workspace.to_string();
    crate::events::emit_session_changed(&workspace, true);
    tauri::async_runtime::spawn(async move {
        let remember = {
            let (sessions, workspace, file) = (sessions.clone(), workspace.clone(), file.clone());
            move |id: &str| {
                let mut entries = sessions.0.lock().unwrap_or_else(|e| e.into_inner());
                let session = entries.get_mut(&workspace).ok_or(STORE_ERROR)?;
                session.native_id = Some(id.to_owned());
                save(&file, session)
            }
        };
        // A permission request parks here until the user answers it in the conversation.
        let ask: acp::Asker = {
            let (sessions, workspace) = (sessions.clone(), workspace.clone());
            Arc::new(move |question| {
                let (sessions, workspace) = (sessions.clone(), workspace.clone());
                Box::pin(async move {
                    let (sender, answer) = oneshot::channel();
                    match sessions
                        .0
                        .lock()
                        .unwrap()
                        .get_mut(&workspace)
                        .and_then(|s| s.live.as_mut())
                    {
                        Some(live) => live.permission = Some((question, sender)),
                        None => return None,
                    }
                    crate::events::emit_session_changed(&workspace, true);
                    answer.await.ok().flatten()
                })
            })
        };
        let setup = Setup { modes, tuning };
        let result = acp::run_turn(
            connect(raw.clone()),
            cwd,
            prompt,
            native_id,
            setup,
            progress.clone(),
            ask,
            receiver,
            remember,
        )
        .await;
        let elapsed = now_ms().saturating_sub(started);
        let (steps, reply) = progress
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
            .split_reply();
        let log = write_log(
            &file,
            started,
            &raw.lock().unwrap_or_else(|e| e.into_inner()),
        );
        let mut entries = sessions.0.lock().unwrap_or_else(|e| e.into_inner());
        let session = entries.get_mut(&workspace).expect("active session");
        session.cancel = None;
        session.live = None;
        session.view.running = false;
        let mut message = Message::now("assistant", reply);
        message.steps = steps;
        message.elapsed_ms = Some(elapsed);
        message.log = log;
        match result {
            Ok(turn) => {
                message.usage = turn.usage;
                if message.text.is_empty() {
                    message.text = "本轮已结束，Agent 未返回文本。".into();
                }
                session.view.messages.push(message);
            }
            // Work done before the failure stays visible next to the error.
            Err(error) => {
                if !message.steps.is_empty() || !message.text.is_empty() {
                    session.view.messages.push(message);
                }
                session.view.error = Some(error);
            }
        }
        match save(&file, session) {
            Ok(()) => {
                entries.remove(&workspace);
            }
            Err(error) => session.view.error = Some(error.into()),
        }
        drop(entries);
        drop(lease);
        crate::events::emit_session_changed(&workspace, false);
    });
    Ok(())
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    #[test]
    fn project_conversations_are_discoverable_separately_from_worktrees() {
        let tmp = tempfile::tempdir().unwrap();
        let store = tmp.path();
        let project = store.join("demo");
        let other = store.join("another/demo");
        let key = project_key(&project);
        let mut expected = Vec::new();
        for title in ["first", "second"] {
            let id = format!("project.{key}.{}", Uuid::new_v4());
            let file = transcript_path(store, &id).unwrap();
            fs::create_dir_all(file.parent().unwrap()).unwrap();
            save(
                &file,
                &Session {
                    chat: Some(ChatInfo {
                        title: title.into(),
                        agent: "codex".into(),
                    }),
                    ..Default::default()
                },
            )
            .unwrap();
            assert_eq!(
                read_record::<Session>(&file)
                    .unwrap()
                    .unwrap()
                    .chat
                    .unwrap()
                    .title,
                title
            );
            expected.push(id);
        }
        let mut found = project_chat_ids(store, &project).unwrap();
        found.sort();
        expected.sort();
        assert_eq!(found, expected);
        assert!(project_chat_ids(store, &other).unwrap().is_empty());
        let legacy = Uuid::new_v4();
        assert_eq!(
            transcript_path(store, &legacy.to_string()).unwrap(),
            store.join(format!("{legacy}.json"))
        );
        assert!(transcript_path(store, "project.../invalid").is_err());
    }

    #[test]
    fn deleting_a_conversation_erases_history_and_respects_the_active_turn_lock() {
        // A test spawning a child elsewhere in this process can hold a released lock until the child execs,
        // so each relock after a release retries briefly.
        let tmp = tempfile::tempdir().unwrap();
        let file = tmp.path().join("sessions/chat.json");
        let sessions = Sessions::default();
        delete_conversation(&file, "chat", &sessions).unwrap();
        assert!(read_record::<Session>(&file).unwrap().unwrap().deleted);

        // An existing installation may have a transcript without the deletion flag.
        let old = br#"{"chat":{"agent":"codex","title":"subject"},"native_id":"old-id","view":{"messages":[{"role":"user","text":"old message","at":1}],"running":false,"error":null}}"#;
        fs::write(&file, old).unwrap();
        let cached: Session = read_record(&file).unwrap().unwrap();
        assert!(!cached.deleted);
        sessions.0.lock().unwrap().insert("chat".into(), cached);
        let active = lock_file(&file).unwrap();
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(1);
        while let Err(err) = active.try_lock() {
            assert!(std::time::Instant::now() < deadline, "{err}");
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        assert!(delete_conversation(&file, "chat", &sessions).is_err());
        assert_eq!(fs::read(&file).unwrap(), old);
        assert!(sessions.0.lock().unwrap().contains_key("chat"));
        drop(active);

        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(1);
        while let Err(err) = delete_conversation(&file, "chat", &sessions) {
            assert!(std::time::Instant::now() < deadline, "{err}");
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        let deleted: Session = read_record(&file).unwrap().unwrap();
        assert!(deleted.deleted && deleted.chat.is_none() && deleted.native_id.is_none());
        assert!(deleted.view.messages.is_empty() && deleted.view.agent.is_none());
        assert!(!sessions.0.lock().unwrap().contains_key("chat"));
    }

    #[tokio::test]
    async fn a_chat_turn_waits_for_permission_keeps_its_work_and_resumes() {
        let tmp = tempfile::tempdir().unwrap();
        let file = tmp.path().join("chat.json");
        save(
            &file,
            &Session {
                chat: Some(ChatInfo {
                    agent: "codex".into(),
                    title: "first".into(),
                }),
                ..Default::default()
            },
        )
        .unwrap();
        let sessions = Sessions::default();
        let calls = Arc::new(Mutex::new(Vec::new()));
        let send = |prompt: &str, agent: &str| {
            let calls = calls.clone();
            let connect: Connect =
                Box::new(move |_| DynConnectTo::new(acp::testing::fake_agent(calls)));
            let tuning = providers::Tuning::default();
            launch(
                sessions.clone(),
                "ws",
                tmp.path().into(),
                connect,
                &["acceptEdits"],
                prompt.into(),
                file.clone(),
                agent,
                tuning,
                None,
            )
        };
        async fn until<T>(mut check: impl FnMut() -> Option<T>) -> T {
            tokio::time::timeout(std::time::Duration::from_secs(5), async {
                loop {
                    if let Some(found) = check() {
                        return found;
                    }
                    tokio::time::sleep(std::time::Duration::from_millis(10)).await;
                }
            })
            .await
            .expect("turn did not reach the expected state")
        }
        let finished = || {
            read_record::<Session>(&file)
                .unwrap()
                .filter(|s| !s.view.running)
        };

        assert_eq!(
            send("first", "claude"),
            Err("会话 Agent 已变更，请刷新后重试")
        );
        send("first", "codex").unwrap();
        // The question and the work before it are visible while the turn waits.
        let (question, steps) = until(|| {
            let entries = sessions.0.lock().unwrap();
            let live = entries.get("ws")?.live.as_ref()?;
            let (question, _) = live.permission.as_ref()?;
            let steps = live.progress.lock().unwrap().steps.clone();
            Some((question.clone(), steps))
        })
        .await;
        assert_eq!(question.title, "git status");
        assert!(matches!(&steps[0], Step::Thought { text } if text == "看一下状态"));
        assert_eq!(send("overlap", "codex"), Err("当前会话正在回复"));
        answer(&sessions, "ws", Some(question.options[0].id.clone())).unwrap();

        let first = until(finished).await;
        assert_eq!(first.view.error, None);
        assert_eq!(first.native_id.as_deref(), Some("s-1"));
        let reply = first.view.messages.last().unwrap();
        assert_eq!(reply.text, "工作区是干净的。");
        assert!(reply
            .steps
            .iter()
            .any(|step| matches!(step, Step::Tool { status, .. } if status == "completed")));
        assert!(reply.elapsed_ms.is_some());
        assert_eq!(reply.usage.as_ref().map(|u| u.total), Some(100));
        assert!(logs_dir(&file).join(reply.log.as_ref().unwrap()).exists());
        assert!(answer(&sessions, "ws", None).is_err());

        send("second", "codex").unwrap();
        until(|| {
            sessions
                .0
                .lock()
                .unwrap()
                .get("ws")?
                .live
                .as_ref()?
                .permission
                .is_some()
                .then_some(())
        })
        .await;
        answer(&sessions, "ws", None).unwrap();
        let second = until(finished).await;
        assert!(calls.lock().unwrap().contains(&"resume=s-1".to_string()));
        assert_eq!(
            second
                .view
                .messages
                .iter()
                .map(|m| m.role.as_str())
                .collect::<Vec<_>>(),
            ["user", "assistant", "user", "assistant"]
        );
    }

    #[tokio::test]
    #[ignore = "requires a locally authenticated Codex CLI and its model service"]
    async fn live_codex_reply_in_empty_repository() {
        let tmp = tempfile::tempdir().unwrap();
        let init = Command::new("git")
            .current_dir(tmp.path())
            .args(["init", "-q"])
            .status()
            .await
            .unwrap();
        assert!(init.success());
        let env = EnvDiscovery::discover().await;
        let codex = env.find("codex").unwrap();
        let (_tx, rx) = oneshot::channel();
        let reply = tokio::time::timeout(
            std::time::Duration::from_secs(90),
            codex_turn(
                &codex,
                &env.path(),
                tmp.path(),
                "Reply with just WORKBENCH_OK without using tools.",
                None,
                false,
                &providers::Tuning::default(),
                rx,
            ),
        )
        .await
        .expect("model timed out")
        .expect("live Codex invocation failed");
        assert_eq!(reply.text.trim(), "WORKBENCH_OK");
    }

    #[tokio::test]
    async fn process_turns_use_workspace_resume_and_cancellation() {
        let tmp = tempfile::tempdir().unwrap();
        let script = tmp.path().join("fake-provider");
        std::fs::write(
            &script,
            r#"#!/bin/sh
read -r prompt || :
case "$prompt" in
    cancel) exec sleep 60 ;;
    fail) exit 9 ;;
esac
touch session-ran
case "$*" in *"--sandbox read-only"*) touch read-only-ran ;; esac
if [ "$2" = resume ]; then
    test "$7" = 00000000-0000-4000-8000-000000000000 || exit 7
fi
echo '{"type":"thread.started","thread_id":"00000000-0000-4000-8000-000000000000"}'
echo '{"type":"item.completed","item":{"type":"agent_message","text":"reply"}}'
echo '{"type":"turn.completed"}'
"#,
        )
        .unwrap();
        std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
        let path = OsStr::new("/usr/bin:/bin");
        let (_tx, rx) = oneshot::channel();
        let first = codex_turn(
            &script,
            path,
            tmp.path(),
            "start",
            None,
            false,
            &providers::Tuning::default(),
            rx,
        )
        .await
        .unwrap();
        assert!(tmp.path().join("session-ran").exists());
        assert!(!tmp.path().join("read-only-ran").exists());
        let (_tx, rx) = oneshot::channel();
        codex_turn(
            &script,
            path,
            tmp.path(),
            "inspect",
            None,
            true,
            &providers::Tuning::default(),
            rx,
        )
        .await
        .unwrap();
        assert!(tmp.path().join("read-only-ran").exists());
        assert_eq!(first.text, "reply");
        let (_tx, rx) = oneshot::channel();
        assert!(codex_turn(
            &script,
            path,
            tmp.path(),
            "continue",
            first.native_id.as_deref(),
            false,
            &providers::Tuning::default(),
            rx
        )
        .await
        .is_ok());
        let (_tx, rx) = oneshot::channel();
        assert!(codex_turn(
            &script,
            path,
            tmp.path(),
            "fail",
            None,
            false,
            &providers::Tuning::default(),
            rx
        )
        .await
        .is_err());
        let (tx, rx) = oneshot::channel();
        let tuning = providers::Tuning::default();
        let turn = codex_turn(
            &script,
            path,
            tmp.path(),
            "cancel",
            None,
            false,
            &tuning,
            rx,
        );
        let (_, result) = tokio::join!(
            async {
                tokio::time::sleep(std::time::Duration::from_millis(60)).await;
                tx.send(()).unwrap();
            },
            turn
        );
        assert_eq!(result.err(), Some("本轮已取消"));
    }
}
