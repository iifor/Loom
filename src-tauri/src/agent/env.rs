use std::{
    ffi::OsString,
    path::{Path, PathBuf},
    sync::{LazyLock, Mutex},
    time::{Duration, Instant},
};
#[cfg(unix)]
use std::process::{Output, Stdio};
#[cfg(unix)]
use tokio::{io::AsyncReadExt, process::Command, time::timeout};

const CACHE_TTL: Duration = Duration::from_secs(60);
static ENV_CACHE: LazyLock<Mutex<Option<(Instant, EnvDiscovery)>>> =
    LazyLock::new(|| Mutex::new(None));

#[derive(Clone)]
pub(crate) struct EnvDiscovery {
    paths: Vec<PathBuf>,
}

impl EnvDiscovery {
    pub async fn discover() -> Self {
        Self::discover_inner(false).await
    }

    pub async fn refresh() -> Self {
        Self::discover_inner(true).await
    }

    async fn discover_inner(force: bool) -> Self {
        if !force {
            let guard = ENV_CACHE.lock().unwrap_or_else(|e| e.into_inner());
            if let Some((at, cached)) = guard.as_ref() {
                if at.elapsed() < CACHE_TTL {
                    return cached.clone();
                }
            }
        }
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
            #[cfg(windows)]
            paths.push(home.join("scoop").join("shims"));
        }
        #[cfg(windows)]
        {
            if let Some(roaming) = dirs::config_dir() {
                paths.push(roaming.join("npm"));
            }
            if let Some(local) = dirs::data_local_dir() {
                paths.push(local.join("pnpm"));
                paths.push(local.join("Microsoft").join("WinGet").join("Links"));
            }
        }
        let mut seen = std::collections::HashSet::new();
        paths.retain(|path| path.is_absolute() && seen.insert(dedup_key(path)));
        let discovered = Self { paths };
        *ENV_CACHE.lock().unwrap_or_else(|e| e.into_inner()) =
            Some((Instant::now(), discovered.clone()));
        discovered
    }

    pub fn path(&self) -> OsString {
        std::env::join_paths(&self.paths).unwrap_or_default()
    }

    pub fn find(&self, name: &str) -> Option<PathBuf> {
        #[cfg(windows)]
        let names: Vec<String> = {
            let pathext = fresh_var("PATHEXT").or_else(|| std::env::var("PATHEXT").ok());
            windows_extensions(pathext.as_deref())
                .into_iter()
                .map(|ext| format!("{name}{ext}"))
                .collect()
        };
        #[cfg(not(windows))]
        let names = [name.to_string()];
        self.paths
            .iter()
            .flat_map(|dir| names.iter().map(move |name| dir.join(name)))
            .find(|path| is_executable(path))
    }
}

fn dedup_key(path: &Path) -> OsString {
    #[cfg(windows)]
    {
        let raw = path.to_string_lossy();
        let trimmed = raw.trim_end_matches(['\\', '/']);
        let normalized = if trimmed.ends_with(':') {
            format!("{trimmed}\\")
        } else {
            trimmed.to_owned()
        };
        OsString::from(normalized.to_ascii_lowercase())
    }
    #[cfg(not(windows))]
    {
        path.as_os_str().to_os_string()
    }
}

#[cfg(any(windows, test))]
fn windows_extensions(pathext: Option<&str>) -> Vec<String> {
    const ALLOWED: [&str; 4] = [".COM", ".EXE", ".BAT", ".CMD"];
    const FALLBACK: [&str; 4] = [".EXE", ".CMD", ".BAT", ".COM"];
    let mut result = Vec::new();
    if let Some(raw) = pathext {
        for ext in raw.split(';').map(str::trim) {
            if ALLOWED.iter().any(|ok| ext.eq_ignore_ascii_case(ok))
                && !result
                    .iter()
                    .any(|seen: &String| seen.eq_ignore_ascii_case(ext))
            {
                result.push(ext.to_owned());
            }
        }
    }
    if result.is_empty() {
        FALLBACK.into_iter().map(str::to_owned).collect()
    } else {
        result
    }
}

pub(crate) fn fresh_var(name: &str) -> Option<String> {
    #[cfg(windows)]
    {
        if let Some(val) = win_reg::read_env_var(name) {
            return Some(val);
        }
    }
    std::env::var(name).ok()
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
    {
        metadata.is_file() && metadata.len() > 0
    }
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
    #[cfg(windows)]
    {
        win_reg::read_path()
    }
    #[cfg(not(any(unix, windows)))]
    None
}

#[cfg(windows)]
mod win_reg {
    use std::ffi::{OsStr, OsString};
    use std::os::windows::ffi::{OsStrExt, OsStringExt};
    use windows_sys::Win32::{
        Foundation::ERROR_SUCCESS,
        System::{
            Environment::ExpandEnvironmentStringsW,
            Registry::{
                RegGetValueW, HKEY, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, RRF_RT_REG_EXPAND_SZ,
                RRF_RT_REG_SZ,
            },
        },
    };

    const USER_ENV: &str = "Environment";
    const MACHINE_ENV: &str = r"SYSTEM\CurrentControlSet\Control\Session Manager\Environment";

    fn to_wide(s: &str) -> Vec<u16> {
        OsStr::new(s).encode_wide().chain(Some(0)).collect()
    }

    fn expand(raw: &OsStr) -> OsString {
        let wide: Vec<u16> = raw.encode_wide().chain(Some(0)).collect();
        let needed = unsafe { ExpandEnvironmentStringsW(wide.as_ptr(), std::ptr::null_mut(), 0) };
        if needed == 0 {
            return raw.to_os_string();
        }
        let mut buf = vec![0u16; needed as usize];
        let written = unsafe { ExpandEnvironmentStringsW(wide.as_ptr(), buf.as_mut_ptr(), needed) };
        if written == 0 || written > needed {
            return raw.to_os_string();
        }
        while buf.last() == Some(&0) {
            buf.pop();
        }
        OsString::from_wide(&buf)
    }

    fn reg_string(root: HKEY, subkey: &str, name: &str) -> Option<OsString> {
        let subkey_w = to_wide(subkey);
        let name_w = to_wide(name);
        let flags = RRF_RT_REG_SZ | RRF_RT_REG_EXPAND_SZ;
        let mut bytes: u32 = 0;
        let status = unsafe {
            RegGetValueW(
                root,
                subkey_w.as_ptr(),
                name_w.as_ptr(),
                flags,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                &mut bytes,
            )
        };
        if status != ERROR_SUCCESS || bytes == 0 {
            return None;
        }
        let mut buf = vec![0u16; (bytes as usize).div_ceil(2)];
        let status = unsafe {
            RegGetValueW(
                root,
                subkey_w.as_ptr(),
                name_w.as_ptr(),
                flags,
                std::ptr::null_mut(),
                buf.as_mut_ptr().cast(),
                &mut bytes,
            )
        };
        if status != ERROR_SUCCESS {
            return None;
        }
        let len = (bytes as usize) / 2;
        buf.truncate(len);
        while buf.last() == Some(&0) {
            buf.pop();
        }
        let val = OsString::from_wide(&buf);
        if val.is_empty() {
            return None;
        }
        if val.to_string_lossy().contains('%') {
            Some(expand(&val))
        } else {
            Some(val)
        }
    }

    pub(super) fn read_env_var(name: &str) -> Option<String> {
        reg_string(HKEY_CURRENT_USER, USER_ENV, name)
            .or_else(|| reg_string(HKEY_LOCAL_MACHINE, MACHINE_ENV, name))
            .and_then(|v| v.into_string().ok())
    }

    pub(super) fn read_path() -> Option<OsString> {
        let mut combined = Vec::new();
        if let Some(user) = reg_string(HKEY_CURRENT_USER, USER_ENV, "Path") {
            combined.extend(std::env::split_paths(&user));
        }
        if let Some(machine) = reg_string(HKEY_LOCAL_MACHINE, MACHINE_ENV, "Path") {
            combined.extend(std::env::split_paths(&machine));
        }
        if combined.is_empty() {
            None
        } else {
            std::env::join_paths(combined).ok()
        }
    }
}

#[cfg(unix)]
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


#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn windows_extensions_filters_non_executables_and_falls_back_when_empty() {
        assert_eq!(
            windows_extensions(Some(".COM;.EXE;.BAT;.CMD;.VBS;.JS;.MSC")),
            vec![".COM", ".EXE", ".BAT", ".CMD"]
        );
        assert_eq!(
            windows_extensions(Some("")),
            vec![".EXE", ".CMD", ".BAT", ".COM"]
        );
        assert_eq!(
            windows_extensions(Some(".JS;.VBS")),
            vec![".EXE", ".CMD", ".BAT", ".COM"]
        );
        assert_eq!(
            windows_extensions(None),
            vec![".EXE", ".CMD", ".BAT", ".COM"]
        );
    }

    #[cfg(windows)]
    #[test]
    fn windows_dedup_key_is_case_insensitive_and_ignores_trailing_slash() {
        assert_eq!(
            dedup_key(Path::new(r"C:\Users\Admin\npm\")),
            dedup_key(Path::new(r"c:\users\admin\npm"))
        );
        assert_eq!(dedup_key(Path::new(r"C:\")), dedup_key(Path::new(r"c:\")));
    }

    #[cfg(windows)]
    #[test]
    fn windows_is_executable_rejects_empty_placeholder_files() {
        let tmp = tempfile::tempdir().unwrap();
        let empty = tmp.path().join("fake.exe");
        let real = tmp.path().join("real.exe");
        std::fs::write(&empty, b"").unwrap();
        std::fs::write(&real, b"MZ").unwrap();
        assert!(!is_executable(&empty));
        assert!(is_executable(&real));
    }

    #[tokio::test]
    async fn refresh_replaces_cached_discovery() {
        *ENV_CACHE.lock().unwrap_or_else(|e| e.into_inner()) = Some((
            Instant::now(),
            EnvDiscovery {
                paths: vec![PathBuf::from(if cfg!(windows) {
                    r"C:\__loom_stale_cache_marker__"
                } else {
                    "/__loom_stale_cache_marker__"
                })],
            },
        ));
        let cached = EnvDiscovery::discover().await;
        assert_eq!(cached.paths.len(), 1);
        let refreshed = EnvDiscovery::refresh().await;
        assert!(!refreshed
            .paths
            .iter()
            .any(|p| p.to_string_lossy().contains("__loom_stale_cache_marker__")));
    }
}
