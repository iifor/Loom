use crate::run::tasks;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};

const ERROR: &str = "无法读写本机交付内容库";

#[derive(Clone, Serialize, Deserialize)]
pub struct FileSpec {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    pub filename: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub description: String,
}

#[derive(Serialize, Deserialize)]
pub struct Deliverable {
    pub id: String,
    pub name: String,
    pub filename: String,
    pub description: String,
    pub revision: u64,
    pub archived: bool,
}

pub(super) fn validate_filename(name: &str) -> Result<(), &'static str> {
    let stem = name
        .strip_suffix(".md")
        .ok_or("交付文档名称必须以 .md 结尾")?;
    let first = stem
        .split('.')
        .next()
        .unwrap_or_default()
        .trim_end()
        .to_ascii_uppercase();
    let device = first
        .strip_prefix("COM")
        .or_else(|| first.strip_prefix("LPT"));
    let reserved = matches!(first.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || device.is_some_and(|suffix| suffix.len() == 1 && suffix.as_bytes()[0].is_ascii_digit());
    if stem.is_empty()
        || reserved
        || name.len() > 255
        || stem.chars().any(|c| {
            c.is_control() || matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|')
        })
    {
        return Err("交付文档必须是有效的 Markdown 文件名，只填文件名即可");
    }
    Ok(())
}

fn list(conn: &Connection) -> Result<Vec<Deliverable>, &'static str> {
    let mut q = conn.prepare("SELECT id,name,filename,description,revision,archived FROM deliverables ORDER BY rowid").map_err(|_| ERROR)?;
    let rows = q
        .query_map([], |r| {
            Ok(Deliverable {
                id: r.get(0)?,
                name: r.get(1)?,
                filename: r.get(2)?,
                description: r.get(3)?,
                revision: r.get(4)?,
                archived: r.get(5)?,
            })
        })
        .map_err(|_| ERROR)?;
    rows.collect::<Result<_, _>>().map_err(|_| ERROR)
}

fn open(app: &tauri::AppHandle) -> Result<Connection, &'static str> {
    tasks::ready(&tasks::path(&app.config().identifier)?)
}

#[tauri::command]
pub fn list_deliverables(app: tauri::AppHandle) -> Result<Vec<Deliverable>, &'static str> {
    list(&open(&app)?)
}

#[tauri::command]
pub fn save_deliverable(
    app: tauri::AppHandle,
    item: Deliverable,
) -> Result<Vec<Deliverable>, &'static str> {
    let mut db = open(&app)?;
    let tx = db
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|_| ERROR)?;
    validate_filename(&item.filename)?;
    let name = item.name.trim();
    if name.is_empty() || name.len() > 128 || name.chars().any(char::is_control) {
        return Err("名称须为 128 字节以内的单行文本");
    }
    if item.description.len() > 8000 || item.description.contains('\0') {
        return Err("内容要求须为 8000 字节以内的有效文本");
    }
    let items = list(&tx)?;
    if !item.archived
        && items.iter().any(|i| {
            !i.archived
                && i.id != item.id
                && (i.name == name || i.filename.to_lowercase() == item.filename.to_lowercase())
        })
    {
        return Err("名称或文件名已存在");
    }
    if item.revision == 0 && uuid::Uuid::parse_str(&item.id).is_ok() && !item.archived {
        tx.execute(
            "INSERT INTO deliverables(id,name,filename,description,revision) VALUES(?,?,?,?,1)",
            params![item.id, name, item.filename, item.description],
        )
        .map_err(|_| ERROR)?;
    } else {
        let changed = tx.execute("UPDATE deliverables SET name=?,filename=?,description=?,archived=?,revision=revision+1 WHERE id=? AND revision=? AND archived=0",
            params![name,item.filename,item.description,item.archived,item.id,item.revision]).map_err(|_| ERROR)?;
        if changed != 1 {
            return Err("交付项已变更，请重新打开");
        }
    }
    let updated = list(&tx)?;
    tx.commit().map_err(|_| ERROR)?;
    Ok(updated)
}
