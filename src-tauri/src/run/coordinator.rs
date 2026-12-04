use crate::{
    agent::env::EnvDiscovery,
    run::{tasks, trace::Capture},
};
#[cfg(test)]
use crate::{run::scheduler, workspace::workspaces};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet, io::Read, path::Path, process::Stdio, sync::Mutex, time::Duration,
};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    process::Command,
};

const SCHEMA: &str = include_str!("free-plan.schema.json");

#[derive(Deserialize, Serialize)]
pub struct Clarification {
    question: String,
    answer: String,
}

#[derive(Deserialize)]
pub(crate) struct Plan {
    pub(crate) question: String,
    pub(crate) steps: Vec<tasks::Step>,
}

#[cfg(test)]
enum Outcome {
    Question { question: String },
    Started { run: String },
}

pub(crate) async fn structured_reply(
    project: &Path,
    prompt: &str,
    schema: &str,
    capture: &Mutex<Capture>,
) -> Result<Vec<u8>, &'static str> {
    capture.lock().unwrap().input = prompt.to_owned();
    let env = EnvDiscovery::discover().await;
    let cli = env.find("codex").ok_or("未找到主 Agent 所需的 Codex CLI")?;
    let temp = tempfile::tempdir().map_err(|_| "无法创建主 Agent 临时目录")?;
    let shape = temp.path().join("schema.json");
    let answer = temp.path().join("answer.json");
    std::fs::write(&shape, schema).map_err(|_| "无法准备主 Agent 输出格式")?;
    let mut command = Command::new(cli);
    command
        .current_dir(project)
        .env("PATH", env.path())
        .args([
            "exec",
            "--json",
            "--sandbox",
            "read-only",
            "--ephemeral",
            "--output-schema",
        ])
        .arg(shape)
        .arg("--output-last-message")
        .arg(&answer)
        .args(["--", "-"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    let (mut child, _group) =
        crate::agent::controlled_cli::spawn(&mut command).map_err(|_| "无法启动主 Agent")?;
    let mut stdin = child.stdin.take().ok_or("无法发送主 Agent 指令")?;
    let stdout = child.stdout.take().ok_or("无法读取主 Agent 输出")?;
    let execute = async {
        stdin
            .write_all(prompt.as_bytes())
            .await
            .map_err(|_| "无法发送主 Agent 指令")?;
        drop(stdin);
        let mut lines = BufReader::new(stdout).split(b'\n');
        while let Some(line) = lines
            .next_segment()
            .await
            .map_err(|_| "读取主 Agent 输出失败")?
        {
            capture.lock().unwrap().observe(&line);
        }
        let exit = child
            .wait()
            .await
            .map_err(|_| "无法获取主 Agent 退出状态")?;
        if !exit.success() {
            return Err("主 Agent 未完成，请检查本机 Codex 配置及网络");
        }
        Ok(())
    };
    crate::agent::controlled_cli::timeout(Duration::from_secs(300), execute)
        .await
        .map_err(|_| "主 Agent 等待超时")??;
    let mut bytes = Vec::new();
    std::fs::File::open(answer)
        .map_err(|_| "主 Agent 未返回计划")?
        .take(512 * 1024 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "读取主 Agent 结果失败")?;
    if bytes.len() > 512 * 1024 {
        return Err("主 Agent 结果过长");
    }
    capture.lock().unwrap().output = String::from_utf8_lossy(&bytes).into_owned();
    Ok(bytes)
}

pub(crate) fn steps_with_summary(
    steps: Vec<tasks::Step>,
    request: &str,
) -> Result<Vec<tasks::Step>, &'static str> {
    tasks::validate(&steps)?;
    let parents: HashSet<_> = steps
        .iter()
        .flat_map(|s| s.needs.iter().map(String::as_str))
        .collect();
    let needs = steps
        .iter()
        .filter(|s| !parents.contains(s.key.as_str()))
        .map(|s| s.key.clone())
        .collect();
    let mut key = "汇总".to_string();
    while steps.iter().any(|s| s.key == key) {
        key.push('_');
    }
    let summary_agent = steps[0].agent.clone();
    let mut all = steps;
    let prompt = format!("依据已完成步骤的结果和工作区，简明汇总完成项、验证证据与未决事项。只报告结果，不编辑文件。原始需求：\n{request}");
    all.push(tasks::Step {
        requires_approval: false,
        agent: summary_agent,
        model: None,
        effort: None,
        key,
        prompt,
        needs,
    });
    tasks::validate(&all)?;
    Ok(all)
}

#[cfg(test)]
async fn prepare(
    db: &Path,
    project: &Path,
    request: &str,
    answers: &[Clarification],
    worker: &str,
) -> Result<Outcome, &'static str> {
    let plan = plan(db, project, request, answers, worker, &Mutex::default()).await?;
    accept_plan(db, project, request, plan)
}

pub(crate) async fn plan(
    db: &Path,
    project: &Path,
    request: &str,
    answers: &[Clarification],
    worker: &str,
    capture: &Mutex<Capture>,
) -> Result<Plan, &'static str> {
    if request.trim().is_empty()
        || request.len() > 48000
        || answers.len() > 32
        || answers.iter().any(|a| {
            a.question.trim().is_empty()
                || a.answer.trim().is_empty()
                || a.question.len() + a.answer.len() > 8000
        })
    {
        return Err("需求或澄清内容为空或过长");
    }
    if crate::agent::providers::command(worker).is_none() {
        return Err("该 Agent 尚无 worker 适配器");
    }
    drop(tasks::ready(db)?);
    let input = serde_json::json!({"request":request,"clarifications":answers});
    let prompt=format!("你是本机开发工作台的任务协调者。仅规划，不修改项目。按用户真实需求拆分为足够完成任务的少量步骤；每步 key 唯一，prompt 是给独立 worker 的完整指令，needs 只引用本次步骤。用户明确要求某步执行前确认时将该步 requires_approval 设为 true，其余为 false。能并行的步骤可无依赖；后续 worker 会收到前置结果和文件。如果必须由用户决定才可执行，输出一个明确的 question 并将 steps 留空；否则 question 为空。系统会自动追加结果汇总，不要重复。以下为需求及已答复的信息：\n{input}");
    let mut plan: Plan =
        serde_json::from_slice(&structured_reply(project, &prompt, SCHEMA, capture).await?)
            .map_err(|_| "主 Agent 未返回有效计划")?;
    for step in &mut plan.steps {
        step.agent = worker.to_owned();
    }
    crate::agent::providers::check_installed(&plan.steps).await?;
    if !plan.question.trim().is_empty() && (!plan.steps.is_empty() || plan.question.len() > 4000) {
        return Err("主 Agent 返回了不一致的澄清请求");
    }
    Ok(plan)
}

#[cfg(test)]
fn accept_plan(
    db: &Path,
    project: &Path,
    request: &str,
    plan: Plan,
) -> Result<Outcome, &'static str> {
    if !plan.question.trim().is_empty() {
        if !plan.steps.is_empty() || plan.question.len() > 4000 {
            return Err("主 Agent 返回了不一致的澄清请求");
        }
        return Ok(Outcome::Question {
            question: plan.question,
        });
    }
    let steps = steps_with_summary(plan.steps, request)?;
    let run = tasks::insert_run(
        &mut tasks::ready(db)?,
        project.to_str().ok_or("仓库路径编码不受支持")?,
        request,
        &steps,
    )?;
    Ok(Outcome::Started { run })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn clarification_does_not_enqueue_workers() {
        let dir = tempfile::tempdir().unwrap();
        let db = dir.path().join("tasks.db");
        tasks::migrate(&db).unwrap();
        let plan = Plan {
            question: "需要哪种输出格式？".into(),
            steps: vec![],
        };
        assert!(matches!(
            accept_plan(&db, dir.path(), "导出结果", plan),
            Ok(Outcome::Question { question }) if question == "需要哪种输出格式？"
        ));
        let conn = tasks::ready(&db).unwrap();
        let count: usize = conn
            .query_row("SELECT count(*) FROM runs", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, 0);
    }

    #[test]
    fn summary_joins_all_terminal_steps_once() {
        let step = |key: &str, needs: &[&str]| tasks::Step {
            requires_approval: false,
            agent: crate::agent::providers::default_agent(),
            model: None,
            effort: None,
            key: key.into(),
            prompt: "work".into(),
            needs: needs.iter().map(|s| s.to_string()).collect(),
        };
        let steps = steps_with_summary(
            vec![step("a", &[]), step("b", &["a"]), step("汇总", &[])],
            "test",
        )
        .unwrap();
        let last = steps.last().unwrap();
        assert_eq!(last.key, "汇总_");
        assert_eq!(last.needs, ["b", "汇总"]);
    }

    #[tokio::test]
    #[ignore = "requires authenticated Codex model service"]
    async fn live_natural_language_creates_and_executes_plan() {
        let tmp = tempfile::tempdir().unwrap();
        let repo = tmp.path().join("repo");
        std::fs::create_dir(&repo).unwrap();
        for args in [
            vec!["init", "-q"],
            vec![
                "-c",
                "user.name=Test",
                "-c",
                "user.email=test@example.invalid",
                "-c",
                "commit.gpgsign=false",
                "commit",
                "--allow-empty",
                "-m",
                "base",
            ],
        ] {
            assert!(workspaces::git(&repo)
                .args(args)
                .status()
                .await
                .unwrap()
                .success());
        }
        let repo = workspaces::project_root(&repo).await.unwrap();
        let db = tmp.path().join("tasks.db");
        let store = tmp.path().join("trees");
        tasks::migrate(&db).unwrap();
        let outcome = prepare(
            &db,
            &repo,
            "用一个开发步骤在独立工作区创建 hello.txt，内容为 LOCAL_OK。",
            &[],
            "codex",
        )
        .await
        .unwrap();
        let Outcome::Started { run } = outcome else {
            panic!("unexpected clarification")
        };
        scheduler::drive(&db, &repo, &store, &run).await.unwrap();
        let conn = tasks::ready(&db).unwrap();
        let (num, done): (usize, usize) = conn
            .query_row(
                "SELECT count(*),sum(status='succeeded') FROM tasks WHERE run_id=?1",
                [&run],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap();
        assert!(num >= 2);
        assert_eq!(done, num);
        assert!(std::fs::read_dir(store)
            .unwrap()
            .flatten()
            .any(
                |entry| std::fs::read_to_string(entry.path().join("hello.txt"))
                    .is_ok_and(|s| s.trim() == "LOCAL_OK")
            ));
        assert!(!repo.join("hello.txt").exists());
    }
}
