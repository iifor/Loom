use serde::Serialize;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};
use tokio::process::Command;
use uuid::Uuid;

#[derive(Serialize)]
pub struct Workspace {
    pub(crate) id: String,
    pub(crate) path: PathBuf,
    pub(crate) chat: Option<crate::session::sessions::ChatInfo>,
    #[serde(rename = "conversationDeleted")]
    pub(crate) conversation_deleted: bool,
    pub(crate) running: bool,
}

#[derive(Serialize)]
pub struct Project {
    root: PathBuf,
    workspaces: Vec<Workspace>,
}

pub(crate) fn git(project: &Path) -> Command {
    let mut command = Command::new("git");
    command
        .current_dir(project)
        .env("LC_ALL", "C")
        .env("GIT_TERMINAL_PROMPT", "0")
        .kill_on_drop(true);
    for key in [
        "GIT_DIR",
        "GIT_WORK_TREE",
        "GIT_COMMON_DIR",
        "GIT_INDEX_FILE",
        "GIT_OBJECT_DIRECTORY",
        "GIT_ALTERNATE_OBJECT_DIRECTORIES",
        "GIT_PREFIX",
        "GIT_LITERAL_PATHSPECS",
        "GIT_GLOB_PATHSPECS",
        "GIT_NOGLOB_PATHSPECS",
        "GIT_ICASE_PATHSPECS",
    ] {
        command.env_remove(key);
    }
    command
}

pub(crate) async fn output(
    mut command: Command,
    error: &'static str,
) -> Result<Vec<u8>, &'static str> {
    let out = command.output().await.map_err(|_| error)?;
    out.status.success().then_some(out.stdout).ok_or(error)
}

async fn git_read(dir: &Path, args: &[&str], error: &'static str) -> Result<Vec<u8>, &'static str> {
    let mut cmd = git(dir);
    cmd.args(args);
    output(cmd, error).await
}

pub(crate) async fn project_root(dir: &Path) -> Result<PathBuf, &'static str> {
    if !dir.is_absolute() {
        return Err("请选择本地仓库的绝对路径");
    }
    let bytes = git_read(
        dir,
        &["rev-parse", "--show-toplevel"],
        "所选目录不是可用的 Git 工作区",
    )
    .await?;
    let text = std::str::from_utf8(&bytes).map_err(|_| "工作区路径编码不受支持")?;
    Path::new(text.trim_end_matches(['\r', '\n']))
        .canonicalize()
        .map_err(|_| "无法读取仓库目录")
}

pub(crate) fn store(app: &AppHandle) -> Result<PathBuf, &'static str> {
    Ok(app
        .path()
        .app_local_data_dir()
        .map_err(|_| "无法定位应用数据目录")?
        .join("worktrees"))
}

async fn inspect(dir: &Path, store: &Path) -> Result<Project, &'static str> {
    let root = project_root(dir).await?;
    let data = git_read(
        &root,
        &["worktree", "list", "--porcelain", "-z"],
        "无法读取 Git 工作区列表",
    )
    .await?;
    let storage = store.canonicalize().ok();
    let mut workspaces = Vec::new();
    for field in data.split(|&byte| byte == 0) {
        let Some(raw) = field.strip_prefix(b"worktree ") else {
            continue;
        };
        let Ok(text) = std::str::from_utf8(raw) else {
            continue;
        };
        let path = PathBuf::from(text);
        let Some(storage) = storage.as_deref() else {
            continue;
        };
        if path.parent() != Some(storage) || !path.is_dir() {
            continue;
        }
        let Some(id) = path
            .file_name()
            .and_then(|n| n.to_str())
            .and_then(|n| Uuid::parse_str(n).ok())
        else {
            continue;
        };
        workspaces.push(Workspace {
            id: id.to_string(),
            path,
            chat: None,
            conversation_deleted: false,
            running: false,
        });
    }
    Ok(Project { root, workspaces })
}

pub(crate) async fn tool_root(
    app: &AppHandle,
    directory: &Path,
    workspace: Option<&str>,
) -> Result<PathBuf, &'static str> {
    match workspace {
        Some(id) => crate::session::sessions::conversation_root(app, directory, id).await,
        None => project_root(directory).await,
    }
}

pub(crate) async fn owned_workspace(
    app: &AppHandle,
    project: &Path,
    id: &str,
) -> Result<PathBuf, &'static str> {
    owned_at_store(project, &store(app)?, id).await
}

pub(crate) async fn owned_at_store(
    project: &Path,
    store: &Path,
    id: &str,
) -> Result<PathBuf, &'static str> {
    inspect(project, store)
        .await?
        .workspaces
        .into_iter()
        .find(|workspace| workspace.id == id)
        .map(|workspace| workspace.path)
        .ok_or("找不到属于当前项目的工作区")
}

async fn create(dir: &Path, store: &Path) -> Result<Workspace, &'static str> {
    create_named(dir, store, Uuid::new_v4()).await
}

pub(crate) async fn create_named(
    dir: &Path,
    store: &Path,
    workspace_id: Uuid,
) -> Result<Workspace, &'static str> {
    create_at_revision(dir, store, workspace_id, "HEAD").await
}

pub(crate) fn run_base(run: &str) -> String {
    format!("refs/ifor-workbench/run-bases/{run}")
}

pub(crate) async fn workspace_snapshot(
    project: &Path,
    store: &Path,
) -> Result<Option<String>, &'static str> {
    let Some(storage) = store.canonicalize().ok() else {
        return Ok(None);
    };
    if project.parent() == Some(&storage)
        && project
            .file_name()
            .and_then(|s| s.to_str())
            .is_some_and(|s| Uuid::parse_str(s).is_ok())
    {
        return crate::flow::handoff::snapshot_commit(project)
            .await
            .map(Some);
    }
    Ok(None)
}

pub(crate) async fn create_worker(
    project: &Path,
    store: &Path,
    id: Uuid,
    run: &str,
) -> Result<Workspace, &'static str> {
    let reference = run_base(run);
    let status = git(project)
        .args(["show-ref", "--verify", "--quiet", &reference])
        .status()
        .await
        .map_err(|_| "无法读取流程基线")?;
    let revision = match status.code() {
        Some(0) => reference.as_str(),
        Some(1) => "HEAD",
        _ => return Err("无法读取流程基线"),
    };
    create_at_revision(project, store, id, revision).await
}

async fn create_at_revision(
    dir: &Path,
    store: &Path,
    workspace_id: Uuid,
    revision: &str,
) -> Result<Workspace, &'static str> {
    let root = project_root(dir).await?;
    let head = git_read(
        &root,
        &["rev-parse", "--verify", &format!("{revision}^{{commit}}")],
        "仓库需要至少一个提交",
    )
    .await?;
    let base = std::str::from_utf8(&head)
        .map_err(|_| "无法读取基准提交")?
        .trim_end();
    std::fs::create_dir_all(store).map_err(|_| "无法创建工作区存储目录")?;
    let storage = store.canonicalize().map_err(|_| "无法定位工作区存储目录")?;
    if storage.starts_with(&root) {
        return Err("工作区存储目录位于所选仓库内，请选择其他仓库");
    }
    let id = workspace_id.to_string();
    let path = storage.join(&id);
    let base_ref = format!("refs/ifor-workbench/bases/{id}");
    git_read(
        &root,
        &["update-ref", &base_ref, base, ""],
        "无法记录任务基准提交",
    )
    .await?;
    let mut add = git(&root);
    add.args(["worktree", "add", "--detach"])
        .arg(&path)
        .arg(base);
    if let Err(error) = output(add, "无法创建独立 Git 工作区").await {
        git_read(
            &root,
            &["update-ref", "-d", &base_ref, base],
            "无法撤销基准引用",
        )
        .await?;
        return Err(error);
    }
    Ok(Workspace {
        id,
        path,
        chat: None,
        conversation_deleted: false,
        running: false,
    })
}

#[tauri::command]
pub async fn project_workspaces(
    app: AppHandle,
    directory: PathBuf,
) -> Result<Project, &'static str> {
    let mut project = inspect(&directory, &store(&app)?).await?;
    for workspace in &mut project.workspaces {
        (
            workspace.chat,
            workspace.conversation_deleted,
            workspace.running,
        ) = crate::session::sessions::sidebar_info(&app, &workspace.id)?;
    }
    project
        .workspaces
        .extend(crate::session::sessions::project_chats(
            &app,
            &project.root,
        )?);
    Ok(project)
}

#[tauri::command]
pub async fn new_workspace(app: AppHandle, directory: PathBuf) -> Result<Workspace, &'static str> {
    let ws = create(&directory, &store(&app)?).await?;
    crate::events::emit_workspaces_changed();
    Ok(ws)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn linked_checkout_is_isolated_and_discoverable() {
        let tmp = tempfile::tempdir().unwrap();
        let repo = tmp.path().join("仓库 with spaces");
        let store = tmp.path().join("workspaces");
        std::fs::create_dir(&repo).unwrap();
        git_read(&repo, &["init", "-q"], "init").await.unwrap();
        assert!(create(&repo, &store).await.is_err());
        git_read(
            &repo,
            &[
                "-c",
                "user.name=Test",
                "-c",
                "user.email=test@example.invalid",
                "-c",
                "commit.gpgsign=false",
                "commit",
                "--allow-empty",
                "-m",
                "base",
            ],
            "commit",
        )
        .await
        .unwrap();
        let workspace = create(&repo, &store).await.unwrap();
        std::fs::write(workspace.path.join("result.txt"), "done").unwrap();
        assert!(!repo.join("result.txt").exists());
        assert_eq!(
            inspect(&repo, &store).await.unwrap().workspaces[0].id,
            workspace.id
        );
        let base = format!("refs/ifor-workbench/bases/{}", workspace.id);
        assert_eq!(
            git_read(&repo, &["rev-parse", &base], "base")
                .await
                .unwrap(),
            git_read(&repo, &["rev-parse", "HEAD"], "head")
                .await
                .unwrap()
        );
    }
}
