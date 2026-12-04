use std::{
    ffi::OsString,
    path::{Path, PathBuf},
    process::{Output, Stdio},
    time::Duration,
};
use tokio::{io::AsyncReadExt, process::Command, time::timeout};

pub(crate) struct EnvDiscovery {
    paths: Vec<PathBuf>,
}

impl EnvDiscovery {
    pub async fn discover() -> Self {
        let mut paths = Vec::new();
        if let Some(path) = login_path().await {
            paths.extend(std::env::split_paths(&path));
        }
        if let Some(path) = std::env::var_os("PATH") {
            paths.extend(std::env::split_paths(&path));
        }
        #[cfg(unix)]
        paths
            .extend(["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"].map(PathBuf::from));
        if let Some(home) = dirs::home_dir() {
            paths.extend([".local/bin", ".cargo/bin", ".npm-global/bin"].map(|dir| home.join(dir)));
        }
        let mut seen = std::collections::HashSet::new();
        paths.retain(|path| path.is_absolute() && seen.insert(path.clone()));
        Self { paths }
    }

    pub fn path(&self) -> OsString {
        std::env::join_paths(&self.paths).unwrap_or_default()
    }

    pub fn find(&self, name: &str) -> Option<PathBuf> {
        #[cfg(windows)]
        let names: Vec<String> = std::env::var("PATHEXT")
            .unwrap_or_else(|_| ".COM;.EXE;.BAT;.CMD".to_string())
            .split(';')
            .filter(|ext| ext.starts_with('.'))
            .map(|ext| format!("{name}{ext}"))
            .collect();
        #[cfg(not(windows))]
        let names = [name.to_string()];
        self.paths
            .iter()
            .flat_map(|dir| names.iter().map(move |name| dir.join(name)))
            .find(|path| is_executable(path))
    }
}

pub(crate) fn is_executable(path: &Path) -> bool {
    let Ok(metadata) = path.metadata() else {
        return false;
    };
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        metadata.is_file() && metadata.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    metadata.is_file()
}

async fn login_path() -> Option<OsString> {
    #[cfg(unix)]
    {
        let shell = PathBuf::from(std::env::var_os("SHELL")?);
        if !shell.is_absolute() || !is_executable(&shell) {
            return None;
        }
        let mut command = Command::new(shell);
        const MARKER: &str = "__LOOM_CLI_PATH__";
        command.args(["-lc", "printf '\\n__LOOM_CLI_PATH__%s\\n' \"$PATH\""]);
        let output = capture(command, 2).await?;
        if !output.status.success() {
            return None;
        }
        return String::from_utf8_lossy(&output.stdout)
            .lines()
            .rev()
            .find_map(|line| line.strip_prefix(MARKER).map(OsString::from));
    }
    #[cfg(not(unix))]
    None
}

async fn capture(mut command: Command, seconds: u64) -> Option<Output> {
    command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    let mut child = command.spawn().ok()?;
    let mut stdout = child.stdout.take()?.take(256 * 1024);
    let mut stderr = child.stderr.take()?.take(64 * 1024);
    let mut out = Vec::new();
    let mut err = Vec::new();
    let result = timeout(Duration::from_secs(seconds), async {
        tokio::try_join!(
            child.wait(),
            stdout.read_to_end(&mut out),
            stderr.read_to_end(&mut err)
        )
    })
    .await;
    match result {
        Ok(Ok((status, _, _))) => Some(Output {
            status,
            stdout: out,
            stderr: err,
        }),
        _ => {
            let _ = child.kill().await;
            None
        }
    }
}
