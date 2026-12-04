use crate::workspace::workspaces;
use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use std::{
    collections::HashMap,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};
use tauri::{ipc::Channel, State};
use uuid::Uuid;

#[derive(Clone, Default)]
pub struct Terminals(Arc<Mutex<HashMap<String, Arc<Mutex<Pty>>>>>);
struct Pty {
    master: Box<dyn MasterPty + Send>,
    input: Box<dyn Write + Send>,
    killer: Box<dyn ChildKiller + Send + Sync>,
}
impl Drop for Pty {
    fn drop(&mut self) {
        let _ = self.killer.kill();
    }
}
#[derive(Serialize)]
#[serde(tag = "kind", content = "value", rename_all = "lowercase")]
pub enum Output {
    Data(Vec<u8>),
    Exit(Option<u32>),
}

fn size(cols: u16, rows: u16) -> Result<PtySize, &'static str> {
    if !(1..=1000).contains(&cols) || !(1..=1000).contains(&rows) {
        return Err("终端尺寸无效");
    }
    Ok(PtySize {
        cols,
        rows,
        pixel_width: 0,
        pixel_height: 0,
    })
}
impl Terminals {
    fn start(
        &self,
        directory: &Path,
        mut cmd: CommandBuilder,
        dimensions: PtySize,
        send: impl Fn(Output) -> bool + Send + 'static,
    ) -> Result<String, &'static str> {
        let pair = native_pty_system()
            .openpty(dimensions)
            .map_err(|_| "无法创建本机终端")?;
        let mut reader = pair.master.try_clone_reader().map_err(|_| "无法读取终端")?;
        let input = pair.master.take_writer().map_err(|_| "无法写入终端")?;
        cmd.cwd(directory);
        cmd.env("TERM", "xterm-256color");
        let mut child = pair
            .slave
            .spawn_command(cmd)
            .map_err(|_| "无法启动本机 Shell")?;
        drop(pair.slave);
        let id = Uuid::new_v4().to_string();
        let pty = Pty {
            master: pair.master,
            input,
            killer: child.clone_killer(),
        };
        self.0
            .lock()
            .map_err(|_| "终端状态不可用")?
            .insert(id.clone(), Arc::new(Mutex::new(pty)));
        let sessions = self.clone();
        let thread_id = id.clone();
        std::thread::spawn(move || {
            let mut buf = [0u8; 8192];
            loop {
                match reader.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => {
                        if !send(Output::Data(buf[..n].to_vec())) {
                            break;
                        }
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                    Err(_) => break,
                }
            }
            sessions.close(&thread_id);
            let code = child.wait().ok().map(|s| s.exit_code());
            send(Output::Exit(code));
        });
        Ok(id)
    }
    fn session(&self, id: &str) -> Result<Arc<Mutex<Pty>>, &'static str> {
        self.0
            .lock()
            .map_err(|_| "终端状态不可用")?
            .get(id)
            .cloned()
            .ok_or("终端已关闭")
    }
    fn close(&self, id: &str) {
        if let Ok(mut items) = self.0.lock() {
            items.remove(id);
        }
    }
    pub(crate) fn close_all(&self) {
        if let Ok(mut items) = self.0.lock() {
            items.clear();
        }
    }
}
#[tauri::command]
pub async fn open_terminal(
    app: tauri::AppHandle,
    terms: State<'_, Terminals>,
    directory: PathBuf,
    workspace: Option<String>,
    cols: u16,
    rows: u16,
    output: Channel<Output>,
) -> Result<String, &'static str> {
    let root = workspaces::tool_root(&app, &directory, workspace.as_deref()).await?;
    let env = crate::agent::env::EnvDiscovery::discover().await;
    let mut cmd = CommandBuilder::new_default_prog();
    cmd.env("PATH", env.path());
    let terms = terms.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        terms.start(&root, cmd, size(cols, rows)?, move |event| {
            output.send(event).is_ok()
        })
    })
    .await
    .map_err(|_| "终端启动中断")?
}
#[tauri::command]
pub async fn write_terminal(
    terms: State<'_, Terminals>,
    id: String,
    data: String,
) -> Result<(), &'static str> {
    let session = terms.session(&id)?;
    tauri::async_runtime::spawn_blocking(move || {
        session
            .lock()
            .map_err(|_| "终端状态不可用")?
            .input
            .write_all(data.as_bytes())
            .map_err(|_| "终端写入失败")
    })
    .await
    .map_err(|_| "终端输入中断")?
}
#[tauri::command]
pub fn resize_terminal(
    terms: State<Terminals>,
    id: String,
    cols: u16,
    rows: u16,
) -> Result<(), &'static str> {
    terms
        .session(&id)?
        .lock()
        .map_err(|_| "终端状态不可用")?
        .master
        .resize(size(cols, rows)?)
        .map_err(|_| "终端调整尺寸失败")
}
#[tauri::command]
pub fn close_terminal(terms: State<Terminals>, id: String) {
    terms.close(&id);
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    #[test]
    fn interactive_shell_writes_in_selected_directory_and_exits() {
        let tmp = tempfile::tempdir().unwrap();
        let terms = Terminals::default();
        let (tx, rx) = std::sync::mpsc::channel();
        let id = terms
            .start(
                tmp.path(),
                CommandBuilder::new("/bin/sh"),
                size(80, 24).unwrap(),
                move |e| tx.send(e).is_ok(),
            )
            .unwrap();
        terms
            .session(&id)
            .unwrap()
            .lock()
            .unwrap()
            .input
            .write_all(b"printf terminal-ok > proof; cat proof; exit 0\n")
            .unwrap();
        let mut out = vec![];
        loop {
            match rx.recv_timeout(std::time::Duration::from_secs(5)).unwrap() {
                Output::Data(bytes) => out.extend(bytes),
                Output::Exit(code) => {
                    assert_eq!(code, Some(0));
                    break;
                }
            }
        }
        assert_eq!(
            std::fs::read_to_string(tmp.path().join("proof")).unwrap(),
            "terminal-ok"
        );
        assert!(String::from_utf8_lossy(&out).contains("terminal-ok"));
        assert!(terms.session(&id).is_err());
    }
}
