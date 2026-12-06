use crate::workspace::workspaces;
use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::{Read, Write},
    path::{Component, Path, PathBuf},
};

const LIMIT: usize = 2 * 1024 * 1024;
const INVALID: &str = "路径必须位于当前工作区，且不能指向 Git 元数据或符号链接";

pub(crate) fn relative(root: &Path, path: &Path) -> Result<PathBuf, &'static str> {
    let mut target = root.to_owned();
    for part in path.components() {
        let Component::Normal(name) = part else {
            return Err(INVALID);
        };
        if name.eq_ignore_ascii_case(".git") {
            return Err(INVALID);
        }
        target.push(name);
        match target.symlink_metadata() {
            Ok(meta) if meta.file_type().is_symlink() => return Err(INVALID),
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(INVALID),
            _ => {}
        }
    }
    Ok(target)
}

#[derive(Serialize)]
pub struct Entry {
    name: String,
    directory: bool,
}
// Honours .gitignore, .git/info/exclude and the global excludes file the way git itself does.
fn list(directory: &Path) -> Result<Vec<Entry>, &'static str> {
    let mut entries = Vec::new();
    let walk = ignore::WalkBuilder::new(directory)
        .max_depth(Some(1))
        .hidden(false)
        .filter_entry(|item| !item.file_name().eq_ignore_ascii_case(".git"))
        .build();
    for item in walk.skip(1) {
        let item = item.map_err(|_| "文件列表读取失败")?;
        let Some(kind) = item.file_type() else {
            continue;
        };
        if !kind.is_file() && !kind.is_dir() {
            continue;
        }
        if let Some(name) = item.file_name().to_str() {
            entries.push(Entry {
                name: name.to_owned(),
                directory: kind.is_dir(),
            });
        }
    }
    Ok(entries)
}
#[tauri::command]
pub async fn list_files(
    app: tauri::AppHandle,
    directory: PathBuf,
    workspace: Option<String>,
    path: PathBuf,
) -> Result<Vec<Entry>, &'static str> {
    let root = workspaces::tool_root(&app, &directory, workspace.as_deref()).await?;
    let folder = relative(&root, &path)?;
    if !folder.is_dir() {
        return Err("目录无法读取");
    }
    list(&folder)
}
fn read_open(file: &mut fs::File, meta: &fs::Metadata) -> Result<String, &'static str> {
    if !meta.is_file() || meta.len() > LIMIT as u64 {
        return Err("编辑器支持 2 MiB 以内的普通文本文件");
    }
    let mut text = String::new();
    Read::by_ref(file)
        .take(LIMIT as u64 + 1)
        .read_to_string(&mut text)
        .map_err(|_| "文件不是可读的 UTF-8 文本")?;
    if text.len() > LIMIT || text.contains('\0') {
        return Err("文件超过编辑上限或包含二进制内容");
    }
    Ok(text)
}
fn read(path: &Path) -> Result<String, &'static str> {
    let meta = path.symlink_metadata().map_err(|_| "文件无法读取")?;
    if !meta.is_file() || meta.len() > LIMIT as u64 {
        return Err("编辑器支持 2 MiB 以内的普通文本文件");
    }
    let mut file = fs::File::open(path).map_err(|_| "文件无法读取")?;
    read_open(&mut file, &meta)
}
#[tauri::command]
pub async fn read_file(
    app: tauri::AppHandle,
    directory: PathBuf,
    workspace: Option<String>,
    path: PathBuf,
) -> Result<String, &'static str> {
    let root = workspaces::tool_root(&app, &directory, workspace.as_deref()).await?;
    read(&relative(&root, &path)?)
}
fn write(
    root: &Path,
    name: &Path,
    content: &str,
    expected: Option<&str>,
) -> Result<(), &'static str> {
    if content.len() > LIMIT || content.contains('\0') {
        return Err("文件超过编辑上限或包含二进制内容");
    }
    let path = relative(root, name)?;
    if path == root {
        return Err(INVALID);
    }
    let mut temp = tempfile::NamedTempFile::new_in(path.parent().ok_or(INVALID)?)
        .map_err(|_| "目录无法写入")?;
    temp.write_all(content.as_bytes())
        .map_err(|_| "文件写入失败")?;
    if let Some(expected) = expected {
        let mut lock = fs::OpenOptions::new()
            .read(true)
            .write(true)
            .open(&path)
            .map_err(|_| "原文件已移动或无法写入")?;
        lock.lock().map_err(|_| "文件正在使用")?;
        let meta = lock.metadata().map_err(|_| "无法读取文件权限")?;
        if read_open(&mut lock, &meta)? != expected {
            return Err("文件已在磁盘上修改，请重新载入或另存为");
        }
        temp.as_file()
            .set_permissions(meta.permissions())
            .map_err(|_| "无法保留文件权限")?;
        // Windows refuses replacing a file while an open handle holds it.
        #[cfg(windows)]
        drop(lock);
        temp.persist(path).map_err(|_| "保存文件失败")?;
    } else {
        temp.persist_noclobber(path)
            .map_err(|_| "文件已存在或无法创建")?;
    }
    Ok(())
}
#[tauri::command]
pub async fn save_file(
    app: tauri::AppHandle,
    directory: PathBuf,
    workspace: Option<String>,
    path: PathBuf,
    content: String,
    expected: Option<String>,
) -> Result<(), &'static str> {
    let root = workspaces::tool_root(&app, &directory, workspace.as_deref()).await?;
    write(&root, &path, &content, expected.as_deref())
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum FileAction {
    CreateDirectory,
    Move { destination: PathBuf },
    Remove,
}
#[tauri::command]
pub async fn change_file(
    app: tauri::AppHandle,
    directory: PathBuf,
    workspace: Option<String>,
    path: PathBuf,
    action: FileAction,
) -> Result<(), &'static str> {
    let root = workspaces::tool_root(&app, &directory, workspace.as_deref()).await?;
    let path = relative(&root, &path)?;
    if path == root {
        return Err(INVALID);
    }
    match action {
        FileAction::CreateDirectory => fs::create_dir(path).map_err(|_| "目录已存在或无法创建"),
        FileAction::Move { destination } => {
            let dst = relative(&root, &destination)?;
            if dst == root || dst.try_exists().map_err(|_| INVALID)? {
                return Err("目标已存在");
            }
            #[cfg(any(target_os = "macos", target_os = "linux"))]
            {
                use rustix::fs::{renameat_with, RenameFlags, CWD};
                renameat_with(CWD, &path, CWD, dst, RenameFlags::NOREPLACE)
                    .map_err(|_| "无法移动到目标路径")
            }
            #[cfg(not(any(target_os = "macos", target_os = "linux")))]
            {
                fs::rename(path, dst).map_err(|_| "无法移动到目标路径")
            }
        }
        FileAction::Remove => {
            if path.is_dir() {
                fs::remove_dir(path).map_err(|_| "仅可移除空目录")
            } else {
                fs::remove_file(path).map_err(|_| "无法移除文件")
            }
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn lists_one_level_without_git_metadata_or_ignored_entries() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        fs::create_dir(root.join(".git")).unwrap();
        fs::write(root.join(".gitignore"), "/build\n*.log\n").unwrap();
        fs::create_dir_all(root.join("build")).unwrap();
        fs::create_dir_all(root.join("src/nested")).unwrap();
        fs::write(
            root.join("src/build"),
            "kept: only the root build is ignored",
        )
        .unwrap();
        fs::write(root.join("src/debug.log"), "").unwrap();
        fs::write(root.join("README.md"), "").unwrap();
        let names = |dir: &Path| {
            let mut names: Vec<_> = list(dir)
                .unwrap()
                .into_iter()
                .map(|e| (e.name, e.directory))
                .collect();
            names.sort();
            names
        };
        assert_eq!(
            names(root),
            [
                (".gitignore".into(), false),
                ("README.md".into(), false),
                ("src".into(), true)
            ]
        );
        assert_eq!(
            names(&root.join("src")),
            [("build".into(), false), ("nested".into(), true)]
        );
    }
    #[test]
    fn saves_only_the_selected_worktree_and_preserves_concurrent_changes() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        let file = Path::new("hello.txt");
        write(root, file, "hello", None).unwrap();
        assert!(write(root, file, "new", None).is_err());
        fs::write(root.join(file), "external").unwrap();
        assert!(write(root, file, "mine", Some("hello")).is_err());
        assert_eq!(read(&root.join(file)).unwrap(), "external");
        write(root, file, "saved", Some("external")).unwrap();
        assert!(relative(root, Path::new("../other")).is_err());
        assert!(relative(root, Path::new(".git/config")).is_err());
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(root.parent().unwrap(), root.join("escape")).unwrap();
            assert!(relative(root, Path::new("escape/x")).is_err());
        }
    }
}
