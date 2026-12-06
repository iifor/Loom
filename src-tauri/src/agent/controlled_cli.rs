// Each attempt owns its process group. Manual workspace conversations keep their own lifecycle.
use crate::{db, run::run_queue};
use std::{
    future::Future,
    path::Path,
    sync::{
        atomic::{AtomicU32, Ordering},
        Arc,
    },
    time::{Duration, Instant},
};
use tokio::process::{Child, Command};

tokio::task_local! { static GROUP: Arc<AtomicU32>; }
#[cfg(any(target_os = "macos", target_os = "linux"))]
static LIVE: std::sync::LazyLock<std::sync::Mutex<Option<std::collections::HashSet<u32>>>> =
    std::sync::LazyLock::new(|| std::sync::Mutex::new(Some(std::collections::HashSet::new())));

#[cfg(windows)]
mod win_job {
    use std::{
        collections::HashMap,
        ffi::c_void,
        mem::{size_of, zeroed},
        ptr::null_mut,
        sync::{LazyLock, Mutex},
    };
    use windows_sys::Win32::{
        Foundation::{CloseHandle, HANDLE},
        System::JobObjects::{
            AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
            SetInformationJobObject, TerminateJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
            JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
        },
    };

    pub(super) struct Job(HANDLE);
    // Win32 job object handles are process-global kernel handles safe to transfer across threads.
    unsafe impl Send for Job {}

    impl Job {
        pub(super) fn create() -> std::io::Result<Self> {
            unsafe {
                let handle = CreateJobObjectW(null_mut(), null_mut());
                if handle.is_null() {
                    return Err(std::io::Error::last_os_error());
                }
                let job = Self(handle);
                let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = zeroed();
                info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                let ok = SetInformationJobObject(
                    job.0,
                    JobObjectExtendedLimitInformation,
                    (&raw const info).cast::<c_void>(),
                    size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
                );
                if ok == 0 {
                    return Err(std::io::Error::last_os_error());
                }
                Ok(job)
            }
        }

        pub(super) fn assign(&self, process: HANDLE) -> std::io::Result<()> {
            unsafe {
                if AssignProcessToJobObject(self.0, process) == 0 {
                    return Err(std::io::Error::last_os_error());
                }
                Ok(())
            }
        }

        pub(super) fn terminate(self) {
            unsafe {
                let _ = TerminateJobObject(self.0, 1);
            }
        }
    }

    impl Drop for Job {
        fn drop(&mut self) {
            unsafe {
                let _ = CloseHandle(self.0);
            }
        }
    }

    pub(super) static LIVE: LazyLock<Mutex<Option<HashMap<u32, Job>>>> =
        LazyLock::new(|| Mutex::new(Some(HashMap::new())));
}

pub(crate) fn shutdown() {
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    if let Some(groups) = LIVE.lock().unwrap().take() {
        for pid in groups {
            let _ = signal(pid, rustix::process::Signal::KILL);
        }
    }
    #[cfg(windows)]
    if let Some(jobs) = win_job::LIVE
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .take()
    {
        for job in jobs.into_values() {
            job.terminate();
        }
    }
}
pub(crate) struct GroupGuard(Option<Arc<AtomicU32>>);

#[cfg(any(target_os = "macos", target_os = "linux"))]
fn signal(pid: u32, sig: rustix::process::Signal) -> Result<(), &'static str> {
    if let Some(pid) = rustix::process::Pid::from_raw(pid as i32) {
        match rustix::process::kill_process_group(pid, sig) {
            Ok(()) | Err(rustix::io::Errno::SRCH) => {}
            Err(_) => return Err("无法控制当前 Agent 进程组"),
        }
    }
    Ok(())
}
impl Drop for GroupGuard {
    fn drop(&mut self) {
        if let Some(group) = &self.0 {
            let pid = group.swap(0, Ordering::SeqCst);
            #[cfg(any(target_os = "macos", target_os = "linux"))]
            if LIVE
                .lock()
                .unwrap()
                .as_mut()
                .is_some_and(|live| live.remove(&pid))
            {
                let _ = signal(pid, rustix::process::Signal::KILL);
            }
            #[cfg(windows)]
            if pid != 0 {
                if let Some(job) = win_job::LIVE
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .as_mut()
                    .and_then(|live| live.remove(&pid))
                {
                    job.terminate();
                }
            }
            #[cfg(not(any(target_os = "macos", target_os = "linux", windows)))]
            let _ = pid;
        }
    }
}
pub(crate) fn spawn(cmd: &mut Command) -> std::io::Result<(Child, GroupGuard)> {
    let group = GROUP.try_with(Arc::clone).ok();
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    let mut registry = if group.is_some() {
        let guard = LIVE.lock().unwrap();
        if guard.is_none() {
            return Err(std::io::Error::other("工作台正在退出"));
        }
        cmd.process_group(0);
        Some(guard)
    } else {
        None
    };
    #[cfg(windows)]
    let mut win_state = if group.is_some() {
        let guard = win_job::LIVE.lock().unwrap_or_else(|e| e.into_inner());
        if guard.is_none() {
            return Err(std::io::Error::other("工作台正在退出"));
        }
        let job = win_job::Job::create()?;
        Some((guard, job))
    } else {
        None
    };
    let child = cmd.spawn()?;
    if let Some(group) = &group {
        let pid = child.id().unwrap_or(0);
        group.store(pid, Ordering::SeqCst);
        #[cfg(any(target_os = "macos", target_os = "linux"))]
        if let Some(groups) = registry.as_mut().and_then(|guard| guard.as_mut()) {
            groups.insert(pid);
        }
        #[cfg(windows)]
        if let Some((mut guard, job)) = win_state.take() {
            if let Some(handle) = child.raw_handle() {
                let _ = job.assign(handle);
            }
            if pid != 0 {
                if let Some(jobs) = guard.as_mut() {
                    jobs.insert(pid, job);
                }
            }
        }
    }
    Ok((child, GroupGuard(group)))
}

pub(crate) async fn timeout<F: Future>(limit: Duration, operation: F) -> Result<F::Output, ()> {
    if GROUP.try_with(|_| ()).is_ok() {
        Ok(operation.await)
    } else {
        tokio::time::timeout(limit, operation).await.map_err(|_| ())
    }
}

async fn attempt<T, F, Fut>(
    db: &Path,
    id: &str,
    prompt: &str,
    limit: Duration,
    operation: F,
) -> Result<(i64, Result<T, &'static str>), &'static str>
where
    F: Fn(String) -> Fut,
    Fut: Future<Output = Result<T, &'static str>>,
{
    let conn = db::ready(db)?;
    let read = move || run_queue::status(&conn, id).map_err(|_| "无法读取任务控制状态");
    let Some(mut state) = read()? else {
        return Ok((0, operation(prompt.to_owned()).await));
    };
    let fallback = Duration::from_secs(2);
    let mut runs_rx = crate::events::subscribe_runs();
    'attempt: loop {
        if state.stopped() {
            return Err("任务已取消");
        }
        if state.paused {
            tokio::select! {
                _ = runs_rx.changed() => {}
                _ = tokio::time::sleep(fallback) => {}
            }
            state = read()?.ok_or("任务状态缺失")?;
            continue;
        }
        let version = state.revision;
        let input = if state.guidance.is_empty() {
            prompt.to_owned()
        } else {
            format!("{prompt}\n\n用户对当前任务的补充（后续指令优先）：\n{}\n先核对已有文件和进度，仅完成剩余工作，避免重复已执行的操作。",state.guidance)
        };
        let group = Arc::new(AtomicU32::new(0));
        let attempt = GROUP.scope(group.clone(), operation(input));
        tokio::pin!(attempt);
        let mut budget = limit;
        loop {
            let started = Instant::now();
            let result = tokio::select! {
                result = &mut attempt => Some(result),
                _ = runs_rx.changed() => None,
                _ = tokio::time::sleep(fallback.min(budget)) => None,
            };
            budget = budget.saturating_sub(started.elapsed());
            state = read()?.ok_or("任务状态缺失")?;
            if state.stopped() {
                return Err("任务已取消");
            }
            if state.revision != version {
                continue 'attempt;
            }
            if state.paused {
                #[cfg(any(target_os = "macos", target_os = "linux"))]
                {
                    use rustix::process::Signal;
                    let pid = group.load(Ordering::SeqCst);
                    signal(pid, Signal::STOP)?;
                    while state.paused {
                        tokio::select! {
                            _ = runs_rx.changed() => {}
                            _ = tokio::time::sleep(fallback) => {}
                        }
                        state = read()?.ok_or("任务状态缺失")?;
                        if state.stopped() {
                            return Err("任务已取消");
                        }
                        if state.revision != version {
                            continue 'attempt;
                        }
                    }
                    signal(pid, Signal::CONT)?;
                }
                #[cfg(not(any(target_os = "macos", target_os = "linux")))]
                {
                    continue 'attempt;
                }
            }
            if let Some(result) = result {
                return Ok((version, result));
            }
            if budget.is_zero() {
                return Ok((version, Err("Agent 等待超时")));
            }
        }
    }
}

pub(crate) async fn run<T, O, F, Fut>(
    db: &Path,
    id: &str,
    prompt: &str,
    limit: Duration,
    operation: F,
    record: impl FnOnce(&rusqlite::Transaction<'_>, Result<T, &'static str>) -> Result<O, &'static str>,
) -> Result<O, &'static str>
where
    F: Fn(String) -> Fut,
    Fut: Future<Output = Result<T, &'static str>>,
{
    const ERROR: &str = "无法提交任务步骤结果";
    let mut runs_rx = crate::events::subscribe_runs();
    'retry: loop {
        let (revision, result) = match attempt(db, id, prompt, limit, &operation).await {
            Ok((revision, value)) => (Some(revision), value),
            Err(err) => (None, Err(err)),
        };
        loop {
            {
                let mut conn = db::ready(db)?;
                let tx = conn
                    .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
                    .map_err(|_| ERROR)?;
                let state = run_queue::status(&tx, id).map_err(|_| ERROR)?;
                if state
                    .as_ref()
                    .is_some_and(|s| !s.stopped() && revision.is_some_and(|r| r != s.revision))
                {
                    continue 'retry;
                }
                if !state.as_ref().is_some_and(|s| s.paused) {
                    let result = if state.is_some_and(|s| s.stopped()) {
                        Err("任务已取消")
                    } else {
                        result
                    };
                    let recorded = record(&tx, result)?;
                    tx.commit().map_err(|_| ERROR)?;
                    crate::events::emit_runs_changed(Some(id));
                    return Ok(recorded);
                }
            }
            // Hold a completed reply during a pause, without rerunning the CLI.
            tokio::select! {
                _ = runs_rx.changed() => {}
                _ = tokio::time::sleep(Duration::from_secs(2)) => {}
            }
        }
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[tokio::test]
    async fn dropping_group_guard_terminates_windows_job_process() {
        let group = Arc::new(AtomicU32::new(0));
        let (mut child, guard) = GROUP
            .scope(group, async {
                let mut cmd = Command::new("cmd");
                cmd.args(["/C", "ping -n 30 127.0.0.1 >nul"]);
                spawn(&mut cmd)
            })
            .await
            .unwrap();

        assert!(child.try_wait().unwrap().is_none());
        drop(guard);

        let status = tokio::time::timeout(Duration::from_secs(3), child.wait())
            .await
            .expect("process should exit promptly after Job termination")
            .unwrap();
        assert!(!status.success());
    }
}
