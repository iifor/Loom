use crate::{agent::providers, db};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Settings {
    revision: i64,
    pub(crate) default_worker: String,
    pub(crate) parallel_workers: usize,
    step_timeout_minutes: u64,
}

impl Settings {
    pub(crate) fn step_timeout(&self) -> std::time::Duration {
        std::time::Duration::from_secs(self.step_timeout_minutes * 60)
    }
}

pub(crate) fn read(conn: &Connection) -> Result<Settings, &'static str> {
    conn.query_row(
        "SELECT revision,default_worker,parallel_workers,step_timeout_minutes FROM workbench_settings WHERE id=1",
        [],
        |r| {
            Ok(Settings {
                revision: r.get(0)?,
                default_worker: r.get(1)?,
                parallel_workers: r.get(2)?,
                step_timeout_minutes: r.get(3)?,
            })
        },
    )
    .map_err(|_| "无法读取本机设置")
}

fn update(conn: &mut Connection, value: Settings) -> Result<Settings, &'static str> {
    if providers::command(&value.default_worker).is_none()
        || !(1..=8).contains(&value.parallel_workers)
    {
        return Err("请选择支持的 Agent，并将并发数设为 1 到 8");
    }
    if !(1..=240).contains(&value.step_timeout_minutes) {
        return Err("请将单步超时设为 1 到 240 分钟");
    }
    let tx = conn.transaction().map_err(|_| "无法保存本机设置")?;
    let changed = tx.execute("UPDATE workbench_settings SET revision=revision+1,default_worker=?1,parallel_workers=?2,step_timeout_minutes=?4 WHERE id=1 AND revision=?3",params![value.default_worker,value.parallel_workers,value.revision,value.step_timeout_minutes]).map_err(|_|"无法保存本机设置")?;
    if changed != 1 {
        return Err("设置已在其他窗口修改，请重新载入");
    }
    let result = read(&tx)?;
    tx.commit().map_err(|_| "无法保存本机设置")?;
    Ok(result)
}

#[tauri::command]
pub fn get_workbench_settings(app: tauri::AppHandle) -> Result<Settings, &'static str> {
    read(&db::ready(&db::path(&app.config().identifier)?)?)
}
#[tauri::command]
pub fn save_workbench_settings(
    app: tauri::AppHandle,
    value: Settings,
) -> Result<Settings, &'static str> {
    update(
        &mut db::ready(&db::path(&app.config().identifier)?)?,
        value,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::run::tasks;
    #[test]
    fn settings_survive_reopening_and_control_both_dispatch_paths() {
        let tmp = tempfile::tempdir().unwrap();
        let project = tmp.path();
        let db_path = project.join("tasks.db");
        db::migrate(&db_path).unwrap();
        let mut conn = db::ready(&db_path).unwrap();
        let mut value = read(&conn).unwrap();
        let stale = read(&conn).unwrap();
        value.parallel_workers = 1;
        value.default_worker = "claude".into();
        assert_eq!(value.step_timeout().as_secs(), 600);
        value.step_timeout_minutes = 45;
        update(&mut conn, value).unwrap();
        let mut invalid = read(&conn).unwrap();
        assert_eq!(invalid.step_timeout().as_secs(), 2700);
        invalid.step_timeout_minutes = 241;
        assert!(update(&mut conn, invalid).is_err());
        assert!(update(&mut conn, stale).is_err());
        assert_eq!(
            read(&db::ready(&db_path).unwrap()).unwrap().default_worker,
            "claude"
        );
        let steps: Vec<_> = ["a", "b"]
            .iter()
            .map(|key| tasks::Step {
                requires_approval: false,
                agent: "codex".into(),
                model: None,
                effort: None,
                key: key.to_string(),
                prompt: key.to_string(),
                needs: vec![],
            })
            .collect();
        let run = tasks::insert_run(&mut conn, project.to_str().unwrap(), "test", &steps).unwrap();
        let _a = crate::run::workers::claim(&db_path, project, &run, "a")
            .unwrap()
            .unwrap();
        assert!(
            crate::run::workers::claim_step(&db_path, project, &run, "b", true)
                .unwrap()
                .is_none()
        );
        assert!(crate::run::workers::claim(&db_path, project, &run, "b").is_err());
        let mut value = read(&conn).unwrap();
        value.parallel_workers = 2;
        update(&mut conn, value).unwrap();
        assert!(
            crate::run::workers::claim_step(&db_path, project, &run, "b", true)
                .unwrap()
                .is_some()
        );
    }
}
