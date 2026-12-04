use crate::{
    flow::{rework, subscription::Output, templates},
    run::tasks,
};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};

const STORE_ERROR: &str = "无法读写本机工序库";

// A saved step setup. Steps copy it when chosen, so later edits never reach existing flows.
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Process {
    name: String,
    prompt: String,
    #[serde(default)]
    output: Output,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    failure: Option<String>,
}

fn validate(process: &Process) -> Result<(), String> {
    let name = process.name.trim();
    if name.is_empty()
        || name != process.name
        || name.len() > 128
        || name.chars().any(char::is_control)
    {
        return Err("工序名称必须是 128 字节以内的单行文本".into());
    }
    if templates::built_in()?.step_keys().any(|key| key == name) {
        return Err(format!("「{name}」是内置工序，请换一个名称"));
    }
    if process.prompt.trim().is_empty() || process.prompt.contains('\0') {
        return Err("请填写工序的步骤指令".into());
    }
    let output = process.output.clone().with_defaults(1);
    crate::flow::subscription::validate_outputs(std::slice::from_ref(&output))?;
    if let Some(failure) = &process.failure {
        if !rework::valid_failure(failure, Some(&output.verdict)) {
            return Err("失败标记必须是 128 字节以内的单行文本，且不能与成功标记相同".into());
        }
    }
    Ok(())
}

fn list(conn: &Connection) -> Result<Vec<Process>, &'static str> {
    let mut stmt = conn
        .prepare("SELECT p.name,p.prompt,p.artifact,p.topic,p.verdict,p.read_only,p.failure,f.selections FROM processes p LEFT JOIN process_delivery_files f ON f.name=p.name ORDER BY p.name")
        .map_err(|_| STORE_ERROR)?;
    let rows = stmt
        .query_map([], |r| {
            Ok(Process {
                name: r.get(0)?,
                prompt: r.get(1)?,
                output: Output {
                    artifact: r.get(2)?,
                    files: r
                        .get::<_, Option<String>>(7)?
                        .map(|raw| {
                            serde_json::from_str(&raw).map_err(|_| rusqlite::Error::InvalidQuery)
                        })
                        .transpose()?,
                    topic: r.get(3)?,
                    verdict: r.get(4)?,
                    read_only: r.get(5)?,
                },
                failure: r.get(6)?,
            })
        })
        .map_err(|_| STORE_ERROR)?;
    rows.collect::<Result<_, _>>().map_err(|_| STORE_ERROR)
}

fn save(conn: &Connection, process: &Process) -> Result<(), String> {
    validate(process)?;
    let out = &process.output;
    let tx = conn.unchecked_transaction().map_err(|_| STORE_ERROR)?;
    tx.execute(
        "INSERT INTO processes(name,prompt,artifact,topic,verdict,failure,read_only,updated_at)
         VALUES(?1,?2,?3,?4,?5,?6,?7,unixepoch())
         ON CONFLICT(name) DO UPDATE SET prompt=excluded.prompt,artifact=excluded.artifact,topic=excluded.topic,
           verdict=excluded.verdict,failure=excluded.failure,read_only=excluded.read_only,updated_at=excluded.updated_at",
        params![process.name, process.prompt, out.artifact, out.topic, out.verdict, process.failure, out.read_only],
    )
    .map_err(|_| STORE_ERROR)?;
    if let Some(files) = &out.files {
        tx.execute("INSERT INTO process_delivery_files VALUES(?,?) ON CONFLICT(name) DO UPDATE SET selections=excluded.selections",
            params![process.name,serde_json::to_string(files).map_err(|_|STORE_ERROR)?]).map_err(|_|STORE_ERROR)?;
    } else {
        tx.execute(
            "DELETE FROM process_delivery_files WHERE name=?",
            [&process.name],
        )
        .map_err(|_| STORE_ERROR)?;
    }
    tx.commit().map_err(|_| STORE_ERROR)?;
    Ok(())
}

fn open(app: &tauri::AppHandle) -> Result<Connection, &'static str> {
    tasks::ready(&tasks::path(&app.config().identifier)?)
}

#[tauri::command]
pub fn list_processes(app: tauri::AppHandle) -> Result<Vec<Process>, &'static str> {
    list(&open(&app)?)
}

#[tauri::command]
pub fn save_process(app: tauri::AppHandle, process: Process) -> Result<Vec<Process>, String> {
    let conn = open(&app)?;
    save(&conn, &process)?;
    Ok(list(&conn)?)
}

#[tauri::command]
pub fn delete_process(app: tauri::AppHandle, name: String) -> Result<Vec<Process>, &'static str> {
    let conn = open(&app)?;
    conn.execute("DELETE FROM processes WHERE name=?", [name])
        .map_err(|_| STORE_ERROR)?;
    list(&conn)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn process(name: &str, verdict: &str, failure: Option<&str>) -> Process {
        serde_json::from_value(serde_json::json!({
            "name": name, "prompt": "审查安全问题",
            "output": {"artifact": "security.md", "verdict": verdict, "read_only": true},
            "failure": failure,
        }))
        .unwrap()
    }

    #[test]
    fn saved_processes_overwrite_by_name_and_reject_invalid_contracts() {
        let tmp = tempfile::tempdir().unwrap();
        let db = tmp.path().join("tasks.db");
        tasks::migrate(&db).unwrap();
        let conn = tasks::ready(&db).unwrap();
        save(&conn, &process("安全审查", "SAFE", None)).unwrap();
        let mut updated = process("安全审查", "SECURE", Some("UNSAFE"));
        updated.output.files = Some(
            serde_json::from_value(serde_json::json!([
                {"id":"review", "filename":"review.md"}, {"filename":"checklist.md"}
            ]))
            .unwrap(),
        );
        save(&conn, &updated).unwrap();
        let saved = list(&conn).unwrap();
        assert_eq!(saved.len(), 1);
        assert_eq!(saved[0].output.verdict, "SECURE");
        assert_eq!(saved[0].failure.as_deref(), Some("UNSAFE"));
        assert!(saved[0].output.read_only);
        let files = saved[0].output.files.as_ref().unwrap();
        assert_eq!(files.len(), 2);
        assert_eq!(files[0].id.as_deref(), Some("review"));
        assert_eq!(files[0].filename, "review.md");
        assert_eq!(files[1].filename, "checklist.md");
        assert!(save(&conn, &process("方案", "OK", None)).is_err());
        assert!(save(&conn, &process("审查", "SAME", Some("SAME"))).is_err());
        assert!(save(&conn, &process(" 审查", "OK", None)).is_err());
        conn.execute("DELETE FROM processes WHERE name=?", ["安全审查"])
            .unwrap();
        assert!(list(&conn).unwrap().is_empty());
    }
}
