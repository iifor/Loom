use serde::Serialize;
use std::sync::{
    atomic::{AtomicU64, Ordering},
    LazyLock, OnceLock,
};
use tauri::Emitter;
use tokio::sync::watch;

pub(crate) const RUNS_CHANGED_EVENT: &str = "loom://runs-changed";
pub(crate) const SESSION_CHANGED_EVENT: &str = "loom://session-changed";
pub(crate) const WORKSPACES_CHANGED_EVENT: &str = "loom://workspaces-changed";

static APP: OnceLock<tauri::AppHandle> = OnceLock::new();
static RUNS_SEQ: AtomicU64 = AtomicU64::new(0);
static RUNS_TX: LazyLock<watch::Sender<u64>> = LazyLock::new(|| watch::channel(0).0);

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct RunsChangedPayload<'a> {
    run_id: Option<&'a str>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SessionChangedPayload<'a> {
    workspace: &'a str,
    running: bool,
}

pub(crate) fn init(app: tauri::AppHandle) {
    let _ = APP.set(app);
}

pub(crate) fn subscribe_runs() -> watch::Receiver<u64> {
    RUNS_TX.subscribe()
}

pub(crate) fn emit_runs_changed(run_id: Option<&str>) {
    let seq = RUNS_SEQ.fetch_add(1, Ordering::SeqCst) + 1;
    let _ = RUNS_TX.send(seq);
    if let Some(app) = APP.get() {
        let _ = app.emit(RUNS_CHANGED_EVENT, RunsChangedPayload { run_id });
    }
}

pub(crate) fn emit_session_changed(workspace: &str, running: bool) {
    if let Some(app) = APP.get() {
        let _ = app.emit(
            SESSION_CHANGED_EVENT,
            SessionChangedPayload { workspace, running },
        );
    }
}

pub(crate) fn emit_workspaces_changed() {
    if let Some(app) = APP.get() {
        let _ = app.emit(WORKSPACES_CHANGED_EVENT, ());
    }
}
