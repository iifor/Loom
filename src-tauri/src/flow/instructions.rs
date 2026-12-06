use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::{ErrorKind, Write},
    path::{Path, PathBuf},
};
use tauri::{AppHandle, Manager};

#[derive(Clone, Serialize, Deserialize)]
pub struct Instruction {
    pub id: String,
    pub name: String,
    pub body: String,
    pub revision: u64,
    #[serde(default)]
    pub archived: bool,
}

fn file(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_local_data_dir()
        .map_err(|_| "无法定位应用数据目录")?
        .join("flows")
        .join("instructions.json"))
}

fn built_in_instructions() -> Result<Vec<Instruction>, String> {
    Ok(vec![
        Instruction {
            id: "builtin-plan".into(),
            name: "方案规划".into(),
            body: "阅读需求及代码，提炼目标、边界与可验证验收条件，拆解为清晰的子任务清单。".into(),
            revision: 1,
            archived: false,
        },
        Instruction {
            id: "builtin-implement".into(),
            name: "编码实现".into(),
            body: "严格按照方案与目标文件范围修改代码，运行相关自测并汇报改动摘要与验证证据。".into(),
            revision: 1,
            archived: false,
        },
        Instruction {
            id: "builtin-review".into(),
            name: "代码验收".into(),
            body: "对照验收条件、代码 Diff 与验证证据逐项审查，明确指出缺陷或确认通过。".into(),
            revision: 1,
            archived: false,
        },
    ])
}

fn read(path: &Path) -> Result<Vec<Instruction>, String> {
    match fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(|_| "指令库格式无效".into()),
        Err(e) if e.kind() == ErrorKind::NotFound => built_in_instructions(),
        Err(_) => Err("无法读取本机指令库".into()),
    }
}

#[tauri::command]
pub fn list_instructions(app: AppHandle) -> Result<Vec<Instruction>, String> {
    read(&file(&app)?)
}

fn save(path: &Path, mut item: Instruction) -> Result<Vec<Instruction>, String> {
    item.name = item.name.trim().into();
    if item.name.is_empty() || item.name.len() > 128 || item.name.chars().any(char::is_control) {
        return Err("指令名称须为 128 字节以内的单行文本".into());
    }
    if item.body.trim().is_empty() || item.body.len() > 24_000 || item.body.contains('\0') {
        return Err("指令正文不能为空，且须在 24000 字节以内".into());
    }
    let dir = path.parent().ok_or("指令库路径无效")?;
    fs::create_dir_all(dir).map_err(|_| "无法创建指令目录")?;
    // Serialize read-modify-write across desktop instances; readers always see an entire revision.
    let lock = fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(dir.join("instructions.lock"))
        .map_err(|_| "无法打开指令库")?;
    lock.lock().map_err(|_| "无法锁定指令库")?;
    let mut items = read(path)?;
    if !item.archived
        && items
            .iter()
            .any(|i| !i.archived && i.id != item.id && i.name == item.name)
    {
        return Err("指令名称已存在".into());
    }
    match items.iter_mut().find(|i| i.id == item.id) {
        Some(old) if old.revision == item.revision && !old.archived => {
            item.revision += 1;
            *old = item;
        }
        None if item.revision == 0 && uuid::Uuid::parse_str(&item.id).is_ok() && !item.archived => {
            item.revision = 1;
            items.push(item);
        }
        _ => return Err("指令已变更，请返回列表后重新打开".into()),
    }
    let mut tmp = tempfile::NamedTempFile::new_in(dir).map_err(|_| "无法写入指令目录")?;
    serde_json::to_writer(&mut tmp, &items).map_err(|_| "指令库写入失败")?;
    tmp.flush().map_err(|_| "指令库写入失败")?;
    tmp.persist(path).map_err(|_| "无法保存指令库")?;
    Ok(items)
}

#[tauri::command]
pub fn save_instruction(
    app: AppHandle,
    instruction: Instruction,
) -> Result<Vec<Instruction>, String> {
    save(&file(&app)?, instruction)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn edits_survive_reopening_and_stale_writes_cannot_restore_an_archived_item() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("instructions.json");
        let mut item = read(&file).unwrap().remove(0);
        let old = item.clone();
        item.body = "# 改动".into();
        let mut updated = save(&file, item).unwrap().remove(0);
        assert_eq!(read(&file).unwrap()[0].body, "# 改动");
        updated.archived = true;
        assert!(save(&file, updated).unwrap()[0].archived);
        assert!(save(&file, old).is_err());
    }
}
