use crate::{
    flow::deliverables::{validate_filename, FileSpec},
    run::tasks,
};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::{
    io::Write,
    path::{Path, PathBuf},
};

const STORE_ERROR: &str = "无法读写本地订阅消息";

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub(crate) struct Output {
    pub(crate) artifact: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) files: Option<Vec<FileSpec>>,
    pub(crate) topic: String,
    pub(crate) verdict: String,
    // Applies to every CLI. Stored in the `claude_read_only` column, whose name cannot change.
    pub(crate) read_only: bool,
}

impl Output {
    pub(crate) fn with_defaults(mut self, ordinal: usize) -> Self {
        if let Some(first) = self.files.as_ref().and_then(|v| v.first()) {
            self.artifact = first.filename.clone();
        }
        if self.artifact.is_empty() {
            self.artifact = format!("step-{ordinal}.md");
        }
        if self.topic.is_empty() {
            self.topic = format!("step.{ordinal}.done");
        }
        if self.verdict.is_empty() {
            self.verdict = "STEP_DONE".into();
        }
        self
    }
}

pub(crate) fn validate_outputs(outputs: &[Output]) -> Result<(), &'static str> {
    let mut names = HashSet::new();
    let mut topics = HashSet::new();
    for out in outputs {
        if let Some(files) = &out.files {
            if files.is_empty() {
                return Err("请为每个订阅步骤至少选择一项交付内容");
            }
            let mut filenames = HashSet::new();
            for file in files {
                validate_filename(&file.filename)?;
                if !filenames.insert(file.filename.to_lowercase()) {
                    return Err("同一步骤的交付文件名不能重复");
                }
            }
        } else {
            validate_filename(&out.artifact)?;
            if !names.insert(out.artifact.to_lowercase()) {
                return Err("步骤的交付文档名称不能重复");
            }
        }
        if out.topic.is_empty()
            || out.topic.starts_with("flow.")
            || out.topic.len() > 128
            || !out
                .topic
                .chars()
                .all(|c| c.is_alphanumeric() || matches!(c, '.' | '-' | '_'))
        {
            return Err("完成消息只能包含字母、数字、点、短横线和下划线，flow. 前缀由系统保留");
        }
        if !topics.insert(&out.topic) {
            return Err("步骤的完成消息不能重复");
        }
        if out.verdict.is_empty()
            || out.verdict.trim() != out.verdict
            || out.verdict.len() > 128
            || out.verdict.chars().any(char::is_control)
        {
            return Err("成功标记必须为 128 字节以内的单行文本");
        }
    }
    Ok(())
}

pub(crate) struct Stage {
    pub(crate) output: Output,
    inputs: Vec<String>,
    feedback: Option<String>,
}

// Only the event publisher chooses a directory or a filename. CLI output is document content.
fn artifact_dir(db: &Path, run: &str) -> Result<PathBuf, &'static str> {
    let id = uuid::Uuid::parse_str(run).map_err(|_| "运行标识无效")?;
    Ok(db.with_file_name("flow-artifacts").join(id.to_string()))
}

impl Stage {
    pub(crate) fn input(
        &self,
        db: &Path,
        run: &str,
        workspace: &Path,
        instruction: &str,
    ) -> Result<(String, Option<tempfile::TempDir>), &'static str> {
        if self.inputs.is_empty() {
            return Ok((instruction.to_owned(), None));
        }
        let docs = tempfile::Builder::new()
            .prefix(".loom-handoff-")
            .tempdir_in(workspace)
            .map_err(|_| "无法准备工作区交接目录")?;
        let mut input = instruction.to_owned();
        if let Some(feedback) = &self.feedback {
            input.push_str("\n\n先修正本轮打回意见中列出的问题：\n");
            input.extend(feedback.chars().take(12000));
        }
        input.push_str("\n\n先读取以下工作区内的交接文档：");
        let dir = artifact_dir(db, run)?;
        let mut names = std::collections::HashMap::new();
        for file in &self.inputs {
            let name = Path::new(file)
                .file_name()
                .ok_or(STORE_ERROR)?
                .to_string_lossy()
                .to_lowercase();
            *names.entry(name).or_insert(0usize) += 1;
        }
        for filename in &self.inputs {
            let name = Path::new(filename).file_name().ok_or(STORE_ERROR)?;
            // Most inputs stay flat. Equal names from different producers keep their step directory.
            let copy = if names[&name.to_string_lossy().to_lowercase()] > 1 {
                docs.path().join(filename)
            } else {
                docs.path().join(name)
            };
            std::fs::create_dir_all(copy.parent().ok_or(STORE_ERROR)?).map_err(|_| STORE_ERROR)?;
            std::fs::copy(dir.join(filename), &copy).map_err(|_| "无法读取前置步骤的交接文档")?;
            input.push_str(&format!("\n{}", copy.display()));
        }
        Ok((input, Some(docs)))
    }

    pub(crate) fn save(&self, db: &Path, run: &str, text: &str) -> Result<PathBuf, &'static str> {
        const ERROR: &str = "无法保存步骤交接文档";
        let dir = artifact_dir(db, run)?;
        let path = dir.join(&self.output.artifact);
        let parent = path.parent().ok_or(ERROR)?;
        if let Some(files) = &self.output.files {
            let parts = delivery_parts(files, text, &self.output.verdict)?;
            let base = parent.parent().ok_or(ERROR)?;
            std::fs::create_dir_all(base).map_err(|_| ERROR)?;
            let temp = tempfile::tempdir_in(base).map_err(|_| ERROR)?;
            for (name, body) in &parts {
                std::fs::write(temp.path().join(name), body).map_err(|_| ERROR)?;
            }
            // A successful handoff becomes visible in one rename. A retried commit may reuse identical files.
            if std::fs::rename(temp.path(), parent).is_err() {
                let identical = std::fs::read_dir(parent)
                    .is_ok_and(|dir| dir.count() == parts.len())
                    && parts.iter().all(|(name, body)| {
                        std::fs::read(parent.join(name)).is_ok_and(|b| b == body.as_bytes())
                    });
                if !identical {
                    return Err(ERROR);
                }
            }
            return Ok(path);
        }
        std::fs::create_dir_all(parent).map_err(|_| ERROR)?;
        let mut temp = tempfile::NamedTempFile::new_in(parent).map_err(|_| ERROR)?;
        temp.write_all(text.as_bytes())
            .and_then(|_| temp.as_file().sync_all())
            .map_err(|_| ERROR)?;
        temp.persist_noclobber(&path).map_err(|_| ERROR)?;
        Ok(path)
    }

    pub(crate) fn publish(
        &self,
        tx: &Connection,
        run: &str,
        success: bool,
        file: Option<&Path>,
    ) -> Result<(), &'static str> {
        let topic = if success {
            self.output.topic.clone()
        } else {
            tx.execute(
                "UPDATE tasks SET status='cancelled',result='前置阶段未通过，订阅流程已停止' WHERE run_id=?1 AND status='pending'",
                [run],
            ).map_err(|_| STORE_ERROR)?;
            let stopped: bool = tx.query_row("SELECT EXISTS(SELECT 1 FROM subscription_events WHERE run_id=?1 AND topic='flow.stopped')",
                [run], |r| r.get(0)).map_err(|_| STORE_ERROR)?;
            if stopped {
                format!("flow.stopped.{}", self.output.topic)
            } else {
                "flow.stopped".into()
            }
        };
        tx.execute(
            "INSERT INTO subscription_events(run_id,topic,artifact) VALUES(?1,?2,?3)",
            params![run, topic, file.and_then(Path::to_str)],
        )
        .map_err(|_| STORE_ERROR)?;
        Ok(())
    }
}

// The model supplies content only. Paths always come from the validated run contract.
fn delivery_parts<'a>(
    files: &'a [FileSpec],
    text: &'a str,
    verdict: &str,
) -> Result<Vec<(&'a str, String)>, &'static str> {
    let first = files.first().ok_or(STORE_ERROR)?.filename.as_str();
    if !accepted(text, verdict) {
        return Ok(vec![(first, text.to_owned())]);
    }
    let body = text
        .trim_end()
        .rsplit_once('\n')
        .ok_or(STORE_ERROR)?
        .0
        .trim_end();
    if files.len() == 1 {
        return Ok(vec![(first, body.to_owned())]);
    }
    #[derive(Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Document {
        filename: String,
        body: String,
    }
    let reported: Vec<Document> =
        serde_json::from_str(body).map_err(|_| "交付格式无效：成功标记前须为约定的文件数组")?;
    let mut contents = std::collections::HashMap::new();
    for doc in reported {
        if doc.body.trim().is_empty() || contents.insert(doc.filename, doc.body).is_some() {
            return Err("交付文件正文为空或文件重复");
        }
    }
    if contents.len() != files.len() {
        return Err("交付文件数量与步骤选择不一致");
    }
    files
        .iter()
        .map(|spec| {
            contents
                .remove(&spec.filename)
                .map(|body| (spec.filename.as_str(), body))
                .ok_or("交付文件名与步骤选择不一致")
        })
        .collect()
}

fn filenames(conn: &Connection, run: &str, key: &str) -> rusqlite::Result<Vec<String>> {
    let mut q = conn.prepare_cached(
        "SELECT filename FROM step_delivery_files WHERE run_id=? AND step_key=? ORDER BY position",
    )?;
    let rows = q.query_map(params![run, key], |r| r.get(0))?;
    rows.collect()
}

pub(crate) fn accepted(text: &str, verdict: &str) -> bool {
    text.trim_end()
        .rsplit_once('\n')
        .is_some_and(|(body, marker)| !body.trim().is_empty() && marker.trim() == verdict)
}

pub(crate) fn is_subscribed(conn: &Connection, run: &str) -> Result<bool, &'static str> {
    conn.query_row("SELECT EXISTS(SELECT 1 FROM subscription_events WHERE run_id=?1 AND topic='flow.requested')",
        [run], |r| r.get(0)).map_err(|_| STORE_ERROR)
}

pub(crate) fn subscribed_stage(
    conn: &Connection,
    run: &str,
    key: &str,
) -> Result<Option<Stage>, &'static str> {
    if !is_subscribed(conn, run)? {
        return Ok(None);
    }
    let mut output = conn.query_row(
        "SELECT s.artifact,s.topic,s.verdict,s.claude_read_only FROM subscription_steps s JOIN subscription_inbox i USING(run_id,step_key)
         WHERE s.run_id=?1 AND s.step_key=?2", params![run,key],
        |r| Ok(Output {files:None,artifact:r.get(0)?, topic:r.get(1)?, verdict:r.get(2)?, read_only:r.get(3)?})
    ).map_err(|err| if err == rusqlite::Error::QueryReturnedNoRows { "此步骤尚未收到全部前置消息" } else { STORE_ERROR })?;
    let files = filenames(conn, run, key).map_err(|_| STORE_ERROR)?;
    if !files.is_empty() {
        output.files = Some(
            files
                .into_iter()
                .map(|filename| FileSpec {
                    id: None,
                    filename,
                    description: String::new(),
                })
                .collect(),
        );
    }
    let mut parents = conn.prepare(
        "WITH RECURSIVE ancestors(key) AS (
            SELECT needs FROM task_dependencies WHERE run_id=?1 AND step_key=?2
            UNION SELECT d.needs FROM task_dependencies d JOIN ancestors a ON d.step_key=a.key WHERE d.run_id=?1
         ) SELECT s.step_key,s.artifact,s.topic FROM ancestors a JOIN subscription_steps s ON s.run_id=?1 AND s.step_key=a.key
         JOIN tasks t USING(run_id,step_key) ORDER BY t.ordinal DESC"
    ).map_err(|_| STORE_ERROR)?;
    let rows = parents
        .query_map(params![run, key], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
            ))
        })
        .map_err(|_| STORE_ERROR)?;
    let origins = crate::flow::rework::origins(conn, run).map_err(|_| STORE_ERROR)?;
    let mut seen = HashSet::new();
    let mut inputs = Vec::new();
    for row in rows {
        let (parent, path, topic) = row.map_err(|_| STORE_ERROR)?;
        if !seen.insert(origins.get(&parent).unwrap_or(&parent).clone()) {
            continue;
        }
        let files = filenames(conn, run, &parent).map_err(|_| STORE_ERROR)?;
        if files.is_empty() || topic.starts_with("flow.return.") {
            inputs.push(path);
        } else {
            let base = Path::new(&path).parent().ok_or(STORE_ERROR)?;
            inputs.extend(
                files
                    .into_iter()
                    .map(|f| base.join(f).to_string_lossy().into_owned()),
            );
        }
    }
    let feedback = conn.query_row("SELECT t.result FROM task_dependencies d JOIN tasks t ON t.run_id=d.run_id AND t.step_key=d.needs
        JOIN subscription_events e ON e.run_id=t.run_id AND e.target_step=t.step_key AND e.topic GLOB 'flow.replaced.return.*'
        WHERE d.run_id=?1 AND d.step_key=?2 ORDER BY e.rowid DESC LIMIT 1",params![run,key],|r|r.get(0)).optional().map_err(|_| STORE_ERROR)?;
    Ok(Some(Stage {
        output,
        inputs,
        feedback,
    }))
}

#[derive(Serialize)]
pub struct Event {
    topic: String,
    artifact: Option<String>,
    artifacts: Vec<String>,
}

pub(crate) fn history(conn: &Connection, run: &str) -> rusqlite::Result<Vec<Event>> {
    let mut query = conn.prepare(
        "SELECT e.topic,e.artifact,s.step_key FROM subscription_events e
        LEFT JOIN subscription_steps s ON s.run_id=e.run_id AND s.topic=e.topic
        WHERE e.run_id=?1 AND e.topic NOT GLOB 'flow.replaced.*' ORDER BY e.rowid",
    )?;
    let events = query.query_map([run], |r| {
        let topic: String = r.get(0)?;
        let artifact: Option<String> = r.get(1)?;
        let mut artifacts = Vec::new();
        if let (Some(path), Some(key)) = (&artifact, r.get::<_, Option<String>>(2)?) {
            if !topic.starts_with("flow.return.") {
                if let Some(base) = Path::new(path).parent() {
                    for name in filenames(conn, run, &key)? {
                        artifacts.push(base.join(name).to_string_lossy().into_owned());
                    }
                }
            }
        }
        Ok(Event {
            topic,
            artifact,
            artifacts,
        })
    })?;
    events.collect()
}

pub(crate) fn write_contracts(
    tx: &Connection,
    run: &str,
    steps: &[tasks::Step],
    outputs: &[Output],
) -> Result<(), &'static str> {
    for (i, (step, out)) in steps.iter().zip(outputs).enumerate() {
        let artifact = if out.files.is_some() {
            format!("delivery-{}/{}", i + 1, out.artifact)
        } else {
            out.artifact.clone()
        };
        tx.execute("INSERT INTO subscription_steps(run_id,step_key,artifact,topic,verdict,claude_read_only) VALUES(?1,?2,?3,?4,?5,?6)",
            params![run,step.key,artifact,out.topic,out.verdict,out.read_only]).map_err(|_| STORE_ERROR)?;
        if let Some(files) = &out.files {
            for (pos, spec) in files.iter().enumerate() {
                tx.execute(
                    "INSERT INTO step_delivery_files VALUES(?,?,?,?)",
                    params![run, step.key, pos, spec.filename],
                )
                .map_err(|_| STORE_ERROR)?;
            }
        }
    }
    tx.execute(
        "INSERT INTO subscription_events(run_id,topic) VALUES(?1,'flow.requested')",
        [run],
    )
    .map_err(|_| STORE_ERROR)?;
    Ok(())
}

pub(crate) fn repeat_contract(
    conn: &Connection,
    run: &str,
    previous: &str,
    next: &str,
    ordinal: usize,
) -> rusqlite::Result<()> {
    let output = conn.query_row(
        "SELECT artifact,topic,verdict,claude_read_only FROM subscription_steps WHERE run_id=? AND step_key=?",
        params![run,previous], |r| Ok(Output {files:None,artifact:r.get(0)?,topic:r.get(1)?,verdict:r.get(2)?,read_only:r.get(3)?})
    ).optional()?;
    if let Some(out) = output {
        let filename = out.artifact.rsplit('/').next().unwrap_or(&out.artifact);
        let base_topic = out
            .topic
            .strip_prefix("flow.attempt.")
            .and_then(|s| s.split_once('.'))
            .map_or(out.topic.as_str(), |(_, s)| s);
        conn.execute("INSERT INTO subscription_steps(run_id,step_key,artifact,topic,verdict,claude_read_only) VALUES(?,?,?,?,?,?)",
            params![run,next,format!("attempt-{ordinal}/{filename}"),format!("flow.attempt.{ordinal}.{base_topic}"),out.verdict,out.read_only])?;
        conn.execute("INSERT INTO step_delivery_files SELECT run_id,?3,position,filename FROM step_delivery_files WHERE run_id=?1 AND step_key=?2",
            params![run,previous,next])?;
    }
    Ok(())
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use crate::{flow::templates, workspace::workspaces};
    use std::{fs, os::unix::fs::PermissionsExt, process::Command, time::Duration};

    #[tokio::test]
    async fn local_messages_handoff_files_and_stop_on_failed_tests() {
        // Run the fixture in its own process so parallel tests keep their real PATH.
        const FIXTURE: &str = "LOOM_TEST_SUBSCRIPTION_BIN";
        if std::env::var_os(FIXTURE).is_none() {
            let bin = tempfile::tempdir().unwrap();
            let scripts = [
                (
                    "claude",
                    r#"case "$*" in *"--tools Read,Glob,Grep"*) ;; *) exit 2 ;; esac
input=$(cat)
if echo "$input" | grep -q 'RUN_PEER_CHECK'; then
    grep -q 'created actual.txt' .loom-handoff-*/implementation.md
    if echo "$input" | grep -q MISSING_DELIVERY_FIXTURE; then
        printf '%s\n' '{"type":"result","subtype":"success","result":"[{\"filename\":\"peer.md\",\"body\":\"only one file\"}]\nPEER_OK"}'
        exit 0
    fi
    printf '%s\n' '{"type": "result", "subtype": "success", "result": "[{\"filename\": \"checklist.md\", \"body\": \"independent checklist\"}, {\"filename\": \"peer.md\", \"body\": \"peer inspected code\"}]\nPEER_OK"}'
elif test -f actual.txt; then
    grep -q 'fixture test passed' .loom-handoff-*/tests.md
    printf '%s\n' '{"type":"result","subtype":"success","result":"verified fixture\nACCEPTED"}'
elif test -e .loom-handoff-*/implementation.md; then
    grep -q 'spec missing' .loom-handoff-*/implementation.md
    printf '%s\n' '{"type":"result","subtype":"success","result":"task 1: create actual.txt with fixture value (revised spec)\nPLAN_READY"}'
else
    printf '%s\n' '{"type":"result","subtype":"success","result":"task 1: create actual.txt with fixture value\nPLAN_READY"}'
fi"#,
                ),
                (
                    "codex",
                    r#"input=$(cat)
echo "$input" | grep -q '/plan.md'
grep -q 'task 1: create actual.txt' .loom-handoff-*/plan.md
printf '%s\n' '{"type":"thread.started","thread_id":"c8a8ff09-b02c-4d88-b095-b2436720da9e"}'
case "$input" in *REPAIR_FIXTURE*)
    if ! grep -q 'revised spec' .loom-handoff-*/plan.md; then
        printf '%s\n' '{"type":"item.completed","item":{"type":"agent_message","text":"No acceptance criteria\nLOOM_RETURN: spec missing"}}' '{"type":"turn.completed"}'
        exit 0
    fi
    if test -e .loom-handoff-*/tests.md; then
        grep -q 'test failed' .loom-handoff-*/tests.md
        test -f actual.txt
        touch repaired.txt
    fi ;;
esac
echo fixture > actual.txt
printf '%s\n' '{"type":"item.completed","item":{"type":"agent_message","text":"created actual.txt\nIMPLEMENTED"}}' '{"type":"turn.completed"}'"#,
                ),
                (
                    "agy",
                    r#"grep -q 'fixture' actual.txt
grep -q 'created actual.txt' .loom-handoff-*/implementation.md
case "$*" in
    *FAIL_FIXTURE*) reply='test failed\nTESTS_FAILED' ;;
    *REPAIR_FIXTURE*) if test -f repaired.txt; then reply='fixture test passed\nTESTS_PASSED'; else reply='test failed\nTESTS_FAILED'; fi ;;
    *CUSTOM_FIXTURE*) grep -qx 'peer inspected code' .loom-handoff-*/peer.md; grep -qx 'independent checklist' .loom-handoff-*/checklist.md; reply='fixture test passed\nTESTS_PASSED' ;;
    *) reply='fixture test passed\nTESTS_PASSED' ;;
esac
printf '{"event":"result","result":{"status":"SUCCESS","structured_output":{"reply":"%s"}}}\n' "$reply""#,
                ),
            ];
            for (name, script) in scripts {
                let path = bin.path().join(name);
                fs::write(&path, format!("#!/bin/sh\nset -eu\n{script}\n")).unwrap();
                fs::set_permissions(path, fs::Permissions::from_mode(0o755)).unwrap();
            }
            let result = Command::new(std::env::current_exe().unwrap())
                .args([
                    "--exact",
                    // Derived from the module so the child still selects this test after a move.
                    &format!(
                        "{}::local_messages_handoff_files_and_stop_on_failed_tests",
                        module_path!().split_once("::").unwrap().1
                    ),
                    "--nocapture",
                ])
                .env(FIXTURE, bin.path())
                .env("PATH", format!("{}:/usr/bin:/bin", bin.path().display()))
                .env_remove("SHELL")
                .output()
                .unwrap();
            assert!(
                result.status.success(),
                "{}",
                String::from_utf8_lossy(&result.stderr)
            );
            return;
        }
        let bin = PathBuf::from(std::env::var_os(FIXTURE).unwrap());
        let env = crate::agent::env::EnvDiscovery::discover().await;
        for name in ["claude", "codex", "agy"] {
            assert_eq!(env.find(name).unwrap(), bin.join(name));
        }
        let tmp = tempfile::tempdir().unwrap();
        let repo = tmp.path().join("repo");
        fs::create_dir(&repo).unwrap();
        for args in [
            vec!["init", "-q"],
            vec![
                "-c",
                "user.name=Test",
                "-c",
                "user.email=test@localhost",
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
        let db = tmp.path().join("tasks.db");
        let store = tmp.path().join("trees");
        tasks::migrate(&db).unwrap();
        let mut conn = tasks::ready(&db).unwrap();
        let template = templates::built_in().unwrap();
        // Without return rules a failed test stops the flow at once; returns are exercised below.
        let plain = |template: &templates::Template| {
            let mut value = serde_json::to_value(template).unwrap();
            for step in value["steps"].as_array_mut().unwrap() {
                step.as_object_mut().unwrap().remove("on_return");
            }
            value
        };
        let queue = |conn: &mut Connection, request: &str, template: &serde_json::Value| {
            let id = uuid::Uuid::new_v4().to_string();
            let tx = conn.transaction().unwrap();
            tx.execute(
                "INSERT INTO runs(id,project,title) VALUES(?,?,?)",
                params![id, repo.to_str(), request],
            )
            .unwrap();
            tx.execute(
                "INSERT INTO run_queue(run_id,request,worker,template) VALUES(?,?,'codex',?)",
                params![id, request, template.to_string()],
            )
            .unwrap();
            tx.commit().unwrap();
            id
        };
        let pass = queue(&mut conn, "pass", &plain(&template));
        let fail = queue(&mut conn, "FAIL_FIXTURE", &plain(&template));
        let mut edited = serde_json::to_value(&template).unwrap();
        edited["steps"][2]["needs"] = serde_json::json!(["开发", "同行评审"]);
        edited["steps"].as_array_mut().unwrap().push(serde_json::json!({
            "key":"同行评审", "agent":"claude", "needs":["开发"], "prompt":"RUN_PEER_CHECK",
            "output":{"files":[{"filename":"peer.md"},{"filename":"checklist.md"}],"topic":"peer.approved","verdict":"PEER_OK","read_only":true}
        }));
        let path = tmp.path().join("flows/default.yaml");
        templates::write_saved(&path, &serde_json::from_value(edited).unwrap()).unwrap();
        let custom = templates::read_saved(&path).unwrap().unwrap();
        let review = queue(&mut conn, "CUSTOM_FIXTURE", &plain(&custom));
        let missing = queue(&mut conn, "MISSING_DELIVERY_FIXTURE", &plain(&custom));
        let listener = tokio::spawn(crate::run::run_queue::listen(db.clone(), store.clone()));
        tokio::time::timeout(Duration::from_secs(30), async {
            while ![&pass, &fail, &review, &missing].iter().all(|id| {
                crate::run::run_queue::status(&conn, id)
                    .unwrap()
                    .unwrap()
                    .stopped()
            }) {
                tokio::time::sleep(Duration::from_millis(60)).await;
            }
        })
        .await
        .unwrap();
        listener.abort();
        for (run, topics) in [
            (
                &pass,
                vec![
                    "flow.requested",
                    "plan.ready",
                    "code.ready",
                    "tests.passed",
                    "review.accepted",
                ],
            ),
            (
                &fail,
                vec!["flow.requested", "plan.ready", "code.ready", "flow.stopped"],
            ),
            (
                &review,
                vec![
                    "flow.requested",
                    "plan.ready",
                    "code.ready",
                    "peer.approved",
                    "tests.passed",
                    "review.accepted",
                ],
            ),
        ] {
            let events = history(&conn, run).unwrap();
            assert_eq!(
                events.iter().map(|e| e.topic.as_str()).collect::<Vec<_>>(),
                topics
            );
            assert!(events
                .iter()
                .skip(1)
                .all(|e| Path::new(e.artifact.as_ref().unwrap()).is_file()));
        }
        let delivered = history(&conn, &review)
            .unwrap()
            .into_iter()
            .find(|e| e.topic == "peer.approved")
            .unwrap();
        assert_eq!(delivered.artifacts.len(), 2);
        assert!(delivered
            .artifacts
            .iter()
            .all(|file| Path::new(file).is_file()));
        let incomplete = tasks::load_steps(&conn, &missing).unwrap();
        assert!(incomplete
            .iter()
            .any(|s| s.key == "同行评审" && s.state == "failed"));
        assert!(incomplete
            .iter()
            .any(|s| s.key == "测试" && s.state == "cancelled" && s.workspace.is_none()));
        assert!(!history(&conn, &missing)
            .unwrap()
            .iter()
            .any(|e| e.topic == "peer.approved"));
        let stopped = tasks::load_steps(&conn, &fail).unwrap();
        assert_eq!(stopped[2].state, "failed");
        assert_eq!(stopped[3].state, "cancelled");
        assert!(stopped[3].workspace.is_none());
        // Exercise the managed queue, real worktrees and subscription receipts with local CLI fixtures.
        let mut configured = serde_json::to_value(&template).unwrap();
        configured["steps"][1]["on_return"]["max_returns"] = 1.into();
        configured["steps"][2]["on_return"]["max_returns"] = 1.into();
        let listener = tokio::spawn(crate::run::run_queue::listen(db.clone(), store));
        for (request, expected, returns) in [
            ("REPAIR_FIXTURE", "succeeded", 2),
            ("FAIL_FIXTURE", "failed", 1),
        ] {
            let id = uuid::Uuid::new_v4().to_string();
            let tx = conn.transaction().unwrap();
            tx.execute(
                "INSERT INTO runs(id,project,title) VALUES(?,?,?)",
                params![id, repo.to_str(), request],
            )
            .unwrap();
            tx.execute(
                "INSERT INTO run_queue(run_id,request,worker,template) VALUES(?,?,'codex',?)",
                params![id, request, configured.to_string()],
            )
            .unwrap();
            tx.commit().unwrap();
            tokio::time::timeout(Duration::from_secs(20), async {
                while !crate::run::run_queue::status(&conn, &id)
                    .unwrap()
                    .unwrap()
                    .stopped()
                {
                    tokio::time::sleep(Duration::from_millis(60)).await;
                }
            })
            .await
            .unwrap();
            let steps = tasks::load_steps(&conn, &id).unwrap();
            assert_eq!(
                crate::run::run_queue::status(&conn, &id)
                    .unwrap()
                    .unwrap()
                    .phase,
                expected,
                "{:?}",
                steps
                    .iter()
                    .map(|t| (&t.key, &t.state, &t.result))
                    .collect::<Vec<_>>()
            );
            assert_eq!(
                steps.iter().filter(|t| t.state == "returned").count(),
                returns
            );
            let final_review = steps.iter().find(|t| t.key == "验收").unwrap();
            if expected == "failed" {
                assert_eq!(final_review.state, "cancelled");
                assert!(steps.iter().any(|s| s
                    .result
                    .as_deref()
                    .is_some_and(|r| r.contains("最大打回次数（1/1）"))));
            } else {
                assert_eq!(final_review.state, "succeeded");
            }
        }
        listener.abort();
        assert!(!repo.join("actual.txt").exists());
    }
}
