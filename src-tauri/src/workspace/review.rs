use crate::{
    flow::handoff,
    workspace::workspaces::{git, output, owned_workspace},
};
use serde::{Deserialize, Serialize};
use std::{
    ffi::OsString,
    path::{Path, PathBuf},
    process::Stdio,
};
use tokio::io::AsyncReadExt;
use uuid::Uuid;

const ERROR: &str = "无法读取工作区改动";
const PATCH_LIMIT: u64 = 1024 * 1024;

pub(crate) async fn record_base(dir: &Path, id: Uuid) -> Result<(), &'static str> {
    let mut cmd = git(dir);
    cmd.args([
        "update-ref",
        &format!("refs/ifor-workbench/step-bases/{id}"),
        "HEAD",
        "",
    ]);
    output(cmd, "无法记录步骤审查基线").await?;
    Ok(())
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Scope {
    Working,
    Staged,
}

#[derive(Serialize)]
pub struct FileChange {
    path: String,
    raw: Vec<u8>,
    additions: Option<u64>,
    deletions: Option<u64>,
}
#[derive(Serialize)]
pub struct Review {
    base: String,
    target: String,
    files: Vec<FileChange>,
    inherited_base: bool,
}
#[derive(Serialize)]
pub struct Patch {
    text: String,
    truncated: bool,
}

async fn collect(dir: &Path, id: Uuid, scope: Scope) -> Result<Review, &'static str> {
    let mut probe = git(dir);
    let step_ref = format!("refs/ifor-workbench/step-bases/{id}");
    probe.args(["show-ref", "--verify", "--quiet", &step_ref]);
    let inherited_base = !probe.status().await.map_err(|_| ERROR)?.success();
    let base_ref = if inherited_base {
        format!("refs/ifor-workbench/bases/{id}")
    } else {
        step_ref
    };
    let mut resolve = git(dir);
    resolve.args(["rev-parse", "--verify", &base_ref]);
    let base = String::from_utf8(output(resolve, ERROR).await?)
        .map_err(|_| ERROR)?
        .trim()
        .to_owned();
    let target = handoff::index_tree(dir, matches!(scope, Scope::Working)).await?;
    let mut cmd = git(dir);
    cmd.args([
        "diff",
        "--no-ext-diff",
        "--no-textconv",
        "--no-renames",
        "--numstat",
        "-z",
        &base,
        &target,
        "--",
    ]);
    let bytes = output(cmd, ERROR).await?;
    let mut files = Vec::new();
    for record in bytes.split(|&b| b == 0).filter(|r| !r.is_empty()) {
        let mut fields = record.splitn(3, |&b| b == b'\t');
        let count = |s: Option<&[u8]>| s.and_then(|x| std::str::from_utf8(x).ok()?.parse().ok());
        let additions = count(fields.next());
        let deletions = count(fields.next());
        let raw = fields.next().ok_or(ERROR)?.to_vec();
        files.push(FileChange {
            path: String::from_utf8_lossy(&raw).into_owned(),
            raw,
            additions,
            deletions,
        });
    }
    Ok(Review {
        base,
        target,
        files,
        inherited_base,
    })
}

async fn patch(dir: &Path, base: &str, target: &str, raw: Vec<u8>) -> Result<Patch, &'static str> {
    for hash in [base, target] {
        if !matches!(hash.len(), 40 | 64) || !hash.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err("无效的审查版本");
        }
    }
    if raw.is_empty() || raw.contains(&0) {
        return Err("无效的文件路径");
    }
    #[cfg(unix)]
    let path = {
        use std::os::unix::ffi::OsStringExt;
        OsString::from_vec(raw)
    };
    #[cfg(not(unix))]
    let path = OsString::from(String::from_utf8(raw).map_err(|_| ERROR)?);
    let mut cmd = git(dir);
    cmd.args([
        "--literal-pathspecs",
        "diff",
        "--no-ext-diff",
        "--no-textconv",
        "--no-color",
        "--no-renames",
        base,
        target,
        "--",
    ])
    .arg(path);
    let mut child = cmd
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| ERROR)?;
    let mut data = Vec::new();
    child
        .stdout
        .take()
        .ok_or(ERROR)?
        .take(PATCH_LIMIT + 1)
        .read_to_end(&mut data)
        .await
        .map_err(|_| ERROR)?;
    let truncated = data.len() as u64 > PATCH_LIMIT;
    if truncated {
        data.truncate(PATCH_LIMIT as usize);
        let _ = child.kill().await;
    } else if !child.wait().await.map_err(|_| ERROR)?.success() {
        return Err(ERROR);
    }
    Ok(Patch {
        text: String::from_utf8_lossy(&data).into_owned(),
        truncated,
    })
}

#[tauri::command]
pub async fn review_files(
    app: tauri::AppHandle,
    directory: PathBuf,
    workspace: String,
    scope: Scope,
) -> Result<Review, &'static str> {
    let dir = owned_workspace(&app, &directory, &workspace).await?;
    collect(&dir, Uuid::parse_str(&workspace).map_err(|_| ERROR)?, scope).await
}

#[tauri::command]
pub async fn review_patch(
    app: tauri::AppHandle,
    directory: PathBuf,
    workspace: String,
    base: String,
    target: String,
    raw: Vec<u8>,
) -> Result<Patch, &'static str> {
    let dir = owned_workspace(&app, &directory, &workspace).await?;
    patch(&dir, &base, &target, raw).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::workspace::workspaces;

    async fn run(dir: &Path, args: &[&str]) -> Vec<u8> {
        let mut cmd = git(dir);
        cmd.args(args);
        output(cmd, "git fixture").await.unwrap()
    }

    #[tokio::test]
    async fn preview_distinguishes_staged_working_and_committed_changes() {
        let tmp = tempfile::tempdir().unwrap();
        let repo = tmp.path().join("repo");
        std::fs::create_dir(&repo).unwrap();
        run(&repo, &["init", "-q"]).await;
        let commit = [
            "-c",
            "user.name=Test",
            "-c",
            "user.email=test@example.invalid",
            "-c",
            "commit.gpgsign=false",
            "commit",
            "--allow-empty",
            "-qm",
            "fixture",
        ];
        run(&repo, &commit).await;
        let id = Uuid::new_v4();
        let dir = workspaces::create_named(&repo, &tmp.path().join("trees"), id)
            .await
            .unwrap()
            .path;
        assert!(
            collect(&dir, id, Scope::Working)
                .await
                .unwrap()
                .inherited_base
        );
        std::fs::write(dir.join("inherited"), "previous").unwrap();
        run(&dir, &["add", "inherited"]).await;
        run(&dir, &commit).await;
        record_base(&dir, id).await.unwrap();
        std::fs::write(dir.join("committed"), "done").unwrap();
        run(&dir, &["add", "committed"]).await;
        run(&dir, &commit).await;
        let name = "file [1].txt";
        std::fs::write(dir.join(name), "staged\n").unwrap();
        run(&dir, &["add", name]).await;
        std::fs::write(dir.join(name), "working\n").unwrap();
        std::fs::write(dir.join("binary"), [0, 1, 2, 0]).unwrap();
        std::fs::write(dir.join("untracked"), "new").unwrap();
        let actual_index = run(
            &dir,
            &["rev-parse", "--path-format=absolute", "--git-path", "index"],
        )
        .await;
        let index = Path::new(std::str::from_utf8(&actual_index).unwrap().trim());
        let before = std::fs::read(index).unwrap();
        let working = collect(&dir, id, Scope::Working).await.unwrap();
        let staged = collect(&dir, id, Scope::Staged).await.unwrap();
        assert!(!working.inherited_base);
        assert_eq!(
            working
                .files
                .iter()
                .map(|f| f.path.as_str())
                .collect::<Vec<_>>(),
            ["binary", "committed", name, "untracked"]
        );
        assert_eq!(
            staged
                .files
                .iter()
                .map(|f| f.path.as_str())
                .collect::<Vec<_>>(),
            ["committed", name]
        );
        assert_eq!(working.files[0].additions, None);
        for (snapshot, line) in [(working, "+working"), (staged, "+staged")] {
            let shown = patch(
                &dir,
                &snapshot.base,
                &snapshot.target,
                name.as_bytes().to_vec(),
            )
            .await
            .unwrap();
            assert!(shown.text.lines().any(|s| s == line));
            assert!(!shown.truncated);
        }
        assert_eq!(before, std::fs::read(index).unwrap());
        assert_eq!(
            std::fs::read_to_string(dir.join(name)).unwrap(),
            "working\n"
        );
    }
}
