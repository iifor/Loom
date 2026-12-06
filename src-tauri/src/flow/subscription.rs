use rusqlite::Connection;
use serde::Serialize;

#[derive(Serialize)]
pub struct Event {
    pub topic: String,
    pub artifact: Option<String>,
    pub artifacts: Vec<String>,
}

pub(crate) fn history(conn: &Connection, run: &str) -> rusqlite::Result<Vec<Event>> {
    let mut stmt = conn.prepare(
        "SELECT topic,artifact FROM subscription_events WHERE run_id=?1 ORDER BY rowid",
    )?;
    let rows = stmt.query_map([run], |r| {
        let artifact: Option<String> = r.get(1)?;
        let artifacts = artifact
            .as_deref()
            .map(|raw| {
                serde_json::from_str::<Vec<String>>(raw)
                    .unwrap_or_else(|_| vec![raw.to_owned()])
            })
            .unwrap_or_default();
        Ok(Event {
            topic: r.get(0)?,
            artifact,
            artifacts,
        })
    })?;
    rows.collect()
}
