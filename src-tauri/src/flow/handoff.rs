use crate::{
    db,
    workspace::workspaces::{git, output},
};
use rusqlite::params;
use std::path::Path;
use uuid::Uuid;

const ERROR: &str = "无法保存工作区快照";
fn reference(id: Uuid) -> String {
    format!("refs/ifor-workbench/results/{id}")
}

fn author(cmd: &mut tokio::process::Command) {
    cmd.env("GIT_AUTHOR_NAME", "Loom")
        .env("GIT_COMMITTER_NAME", "Loom")
        .env("GIT_AUTHOR_EMAIL", "loom@localhost")
        .env("GIT_COMMITTER_EMAIL", "loom@localhost");
}

pub(crate) async fn index_tree(dir: &Path, working: bool) -> Result<String, &'static str> {
    let temp = tempfile::tempdir().map_err(|_| ERROR)?;
    let index = temp.path().join("index");
    let mut locate = git(dir);
    locate.args(["rev-parse", "--path-format=absolute", "--git-path", "index"]);
    let raw = output(locate, ERROR).await?;
    let source = std::str::from_utf8(&raw)
        .map_err(|_| ERROR)?
        .trim_end_matches(['\r', '\n']);
    std::fs::copy(source, &index).map_err(|_| ERROR)?;
    let staged = || {
        let mut cmd = git(dir);
        cmd.env("GIT_INDEX_FILE", &index);
        cmd
    };
    if working {
        let mut add = staged();
        add.args(["add", "-A", "--", "."]);
        output(add, ERROR).await?;
    }
    let mut write = staged();
    write.arg("write-tree");
    let tree = output(write, ERROR).await?;
    Ok(std::str::from_utf8(&tree)
        .map_err(|_| ERROR)?
        .trim()
        .to_owned())
}

pub(crate) async fn snapshot_commit(dir: &Path) -> Result<String, &'static str> {
    let tree = index_tree(dir, true).await?;
    let mut commit = git(dir);
    author(&mut commit);
    commit.args([
        "commit-tree",
        &tree,
        "-p",
        "HEAD",
        "-m",
        "Loom worker result",
    ]);
    let hash = output(commit, ERROR).await?;
    Ok(std::str::from_utf8(&hash)
        .map_err(|_| ERROR)?
        .trim()
        .to_owned())
}

pub(crate) fn publish_snapshot(dir: &Path, id: Uuid, hash: &str) -> Result<(), &'static str> {
    // Publish the private ref within the transaction accepting this attempt's revision.
    let result = git(dir)
        .into_std()
        .args([
            "-c",
            "core.hooksPath=",
            "update-ref",
            &reference(id),
            hash,
            "",
        ])
        .output()
        .map_err(|_| ERROR)?;
    result.status.success().then_some(()).ok_or(ERROR)
}

#[cfg(test)]
pub(crate) async fn snapshot(dir: &Path, id: Uuid) -> Result<(), &'static str> {
    publish_snapshot(dir, id, &snapshot_commit(dir).await?)
}

fn nearest_snapshot_workspaces(
    conn: &rusqlite::Connection,
    run: &str,
    key: &str,
) -> Result<Vec<String>, &'static str> {
    const READ: &str = "无法读取前置步骤产物";
    let mut visited = std::collections::HashSet::new();
    let mut frontier = vec![key.to_owned()];
    let mut found: Vec<(i64, String)> = Vec::new();
    let mut seen_ws = std::collections::HashSet::new();

    let mut stmt = conn
        .prepare(
            "SELECT d.needs,t.ordinal,w.workspace_id FROM task_dependencies d
             JOIN tasks t ON t.run_id=d.run_id AND t.step_key=d.needs
             LEFT JOIN worker_dispatches w ON w.run_id=t.run_id AND w.step_key=t.step_key
             WHERE d.run_id=?1 AND d.step_key=?2 ORDER BY t.ordinal",
        )
        .map_err(|_| READ)?;

    while let Some(cur) = frontier.pop() {
        let rows: Vec<(String, i64, Option<String>)> = stmt
            .query_map(params![run, cur], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .map_err(|_| READ)?
            .collect::<Result<_, _>>()
            .map_err(|_| READ)?;
        for (dep, ordinal, ws) in rows {
            if !visited.insert(dep.clone()) {
                continue;
            }
            if let Some(id) = ws {
                if seen_ws.insert(id.clone()) {
                    found.push((ordinal, id));
                }
            } else {
                // Transparent orchestrator step (e.g. `human` / `expand`) has no worktree;
                // continue walking upstream to inherit the nearest code snapshot(s).
                frontier.push(dep);
            }
        }
    }
    found.sort_by_key(|(ordinal, _)| *ordinal);
    Ok(found.into_iter().map(|(_, id)| id).collect())
}

pub(crate) async fn prepare(
    db: &Path,
    run: &str,
    key: &str,
    dir: &Path,
    prompt: &str,
    merge_files: bool,
) -> Result<String, &'static str> {
    const READ: &str = "无法读取前置步骤产物";
    let (previous, snapshot_ids) = {
        let conn = db::ready(db)?;
        let mut stmt = conn
            .prepare(
                "SELECT d.needs,t.result FROM task_dependencies d
          JOIN tasks t ON t.run_id=d.run_id AND t.step_key=d.needs
          WHERE d.run_id=?1 AND d.step_key=?2 ORDER BY t.ordinal",
            )
            .map_err(|_| READ)?;
        let rows = stmt
            .query_map(params![run, key], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?))
            })
            .map_err(|_| READ)?;
        let previous = rows.collect::<Result<Vec<_>, _>>().map_err(|_| READ)?;
        let snapshots = if merge_files {
            nearest_snapshot_workspaces(&conn, run, key)?
        } else {
            Vec::new()
        };
        (previous, snapshots)
    };
    for id in snapshot_ids {
        let uuid = Uuid::parse_str(&id).map_err(|_| READ)?;
        let result = reference(uuid);
        let mut probe = git(dir);
        probe.args(["show-ref", "--verify", "--quiet", &result]);
        if !probe.status().await.map_err(|_| READ)?.success() {
            return Err("前置步骤缺少结果快照，无法交接文件");
        }
        let mut merge = git(dir);
        author(&mut merge);
        merge.args([
            "-c",
            "commit.gpgsign=false",
            "merge",
            "--no-edit",
            "--no-stat",
            &result,
        ]);
        output(merge, "前置步骤的文件无法自动合并，请检查本步骤的工作区").await?;
    }
    let mut input = prompt.to_owned();
    for (name, text) in previous {
        input.push_str(&format!("\n\n前置步骤 {name} 的结果：\n"));
        if let Some(text) = text {
            input.extend(text.chars().take(12000));
        }
    }
    Ok(input)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::run::tasks;
    #[tokio::test]
    async fn conflicting_predecessors_stop_before_worker_launch() {
        let tmp = tempfile::tempdir().unwrap();
        let repo = tmp.path().join("repo");
        let trees = tmp.path().join("workspaces");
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
            assert!(git(&repo).args(args).status().await.unwrap().success());
        }
        let db = tmp.path().join("tasks.db");
        tasks::migrate(&db).unwrap();
        let mut conn = tasks::ready(&db).unwrap();
        let steps = vec![
            tasks::Step {
                requires_approval: false,
                agent: crate::agent::providers::default_agent(),
                model: None,
                effort: None,
                key: "one".into(),
                prompt: "one".into(),
                needs: vec![],
            },
            tasks::Step {
                requires_approval: false,
                agent: crate::agent::providers::default_agent(),
                model: None,
                effort: None,
                key: "two".into(),
                prompt: "two".into(),
                needs: vec![],
            },
            tasks::Step {
                requires_approval: false,
                agent: crate::agent::providers::default_agent(),
                model: None,
                effort: None,
                key: "review".into(),
                prompt: "review".into(),
                needs: vec!["one".into(), "two".into()],
            },
        ];
        let run = tasks::insert_run(&mut conn, repo.to_str().unwrap(), "conflict", &steps).unwrap();
        for step in &steps[..2] {
            let id = Uuid::new_v4();
            let workspace = crate::workspace::workspaces::create_named(&repo, &trees, id)
                .await
                .unwrap();
            std::fs::write(workspace.path.join("same.txt"), &step.key).unwrap();
            snapshot(&workspace.path, id).await.unwrap();
            conn.execute(
                "INSERT INTO worker_dispatches VALUES(?1,?2,?3)",
                params![run, step.key, id.to_string()],
            )
            .unwrap();
        }
        let child = crate::workspace::workspaces::create_named(&repo, &trees, Uuid::new_v4())
            .await
            .unwrap();
        assert!(prepare(&db, &run, "review", &child.path, "review", true)
            .await
            .is_err());
        assert!(!repo.join("same.txt").exists());
    }
}
