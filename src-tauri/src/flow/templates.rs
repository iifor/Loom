use crate::{
    flow::{
        deliverables,
        instructions::{self, Instruction},
        subscription,
    },
    run::tasks,
};
use serde::{Deserialize, Serialize};
use std::{
    io::Write,
    path::{Path, PathBuf},
};
use tauri::{AppHandle, Manager};

const BUILT_IN: &str = include_str!("../../../templates/subscription.yaml");
const MAX_BYTES: u64 = 256 * 1024;

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Template {
    version: u32,
    name: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub(crate) subscription: bool,
    steps: Vec<TemplateStep>,
}

#[derive(Serialize, Deserialize)]
#[serde(untagged, deny_unknown_fields)]
enum InstructionSource {
    Library(String),
    Inline { text: String },
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct TemplateStep {
    #[serde(flatten)]
    step: tasks::Step,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    instructions: Vec<InstructionSource>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    output: Option<subscription::Output>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    on_return: Option<crate::flow::rework::Rule>,
    // Keeps the process marker while this step has no return edge.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pending_failure: Option<String>,
}

impl Template {
    pub(super) fn instruction_library(&self) -> Result<Vec<Instruction>, String> {
        self.steps
            .iter()
            .map(|s| {
                let [InstructionSource::Library(id)] = s.instructions.as_slice() else {
                    return Err("内置流程缺少指令标识".into());
                };
                Ok(Instruction {
                    id: id.clone(),
                    name: s.step.key.clone(),
                    body: s.step.prompt.clone(),
                    revision: 1,
                    archived: false,
                })
            })
            .collect()
    }

    fn resolve(&mut self, library: &[Instruction]) -> Result<(), String> {
        for item in &mut self.steps {
            if item.instructions.is_empty() {
                continue;
            }
            let mut texts = Vec::new();
            for source in &item.instructions {
                let text = match source {
                    InstructionSource::Library(id) => library
                        .iter()
                        .find(|i| i.id == *id)
                        .ok_or_else(|| {
                            format!("步骤「{}」引用的指令不存在，请重新选择", item.step.key)
                        })?
                        .body
                        .as_str(),
                    InstructionSource::Inline { text } => text,
                };
                texts.push(text);
            }
            item.step.prompt = texts.join("\n\n");
        }
        self.validate()
    }

    fn resolve_files(&mut self, app: &AppHandle) -> Result<(), String> {
        if !self.subscription
            || !self
                .steps
                .iter()
                .any(|s| s.output.as_ref().and_then(|o| o.files.as_ref()).is_some())
        {
            return Ok(());
        }
        let library = deliverables::list_deliverables(app.clone())?;
        for step in &mut self.steps {
            if let Some(files) = step.output.as_mut().and_then(|out| out.files.as_mut()) {
                for spec in files {
                    if let Some(id) = &spec.id {
                        let item = library
                            .iter()
                            .find(|d| d.id == *id)
                            .ok_or("交付内容不存在，请重新选择")?;
                        spec.filename = item.filename.clone();
                        spec.description = item.description.clone();
                    }
                }
            }
        }
        self.validate()
    }

    fn validate(&self) -> Result<(), String> {
        if self.version != 1 {
            return Err("模板 version 必须为 1".into());
        }
        if self.name.trim().is_empty() || self.name.len() > 256 {
            return Err("模板名称为空或过长".into());
        }
        tasks::validate(
            &self
                .steps
                .iter()
                .map(|item| item.step.clone())
                .collect::<Vec<_>>(),
        )?;
        if self.subscription {
            subscription::validate_outputs(&self.outputs())?;
        }
        for item in &self.steps {
            let failure = item
                .on_return
                .as_ref()
                .and_then(|rule| rule.failure.as_ref())
                .or(item.pending_failure.as_ref());
            if let Some(failure) = failure {
                let verdict = self.subscription.then(|| {
                    item.output
                        .clone()
                        .unwrap_or_default()
                        .with_defaults(1)
                        .verdict
                });
                if !crate::flow::rework::valid_failure(failure, verdict.as_deref()) {
                    return Err(format!(
                        "「{}」的失败标记必须是 128 字节以内的单行文本，且不能与成功标记相同",
                        item.step.key
                    ));
                }
            }
            if let Some(rule) = &item.on_return {
                if rule.max_returns > 5 {
                    return Err("每个步骤的最大打回次数为 0 至 5 次".into());
                }
                let mut ancestors = std::collections::HashSet::new();
                let mut pending = item.step.needs.clone();
                while let Some(key) = pending.pop() {
                    if ancestors.insert(key.clone()) {
                        if let Some(parent) = self.steps.iter().find(|s| s.step.key == key) {
                            pending.extend(parent.step.needs.iter().cloned());
                        }
                    }
                }
                if !ancestors.contains(&rule.target) {
                    return Err(format!(
                        "「{}」的打回目标必须是它依赖的上游步骤",
                        item.step.key
                    ));
                }
            }
        }
        Ok(())
    }

    pub(crate) fn return_rule(&self, key: &str) -> Option<&crate::flow::rework::Rule> {
        self.steps
            .iter()
            .find(|s| s.step.key == key)?
            .on_return
            .as_ref()
    }

    pub(crate) fn step_keys(&self) -> impl Iterator<Item = &str> {
        self.steps.iter().map(|s| s.step.key.as_str())
    }

    pub(crate) fn outputs(&self) -> Vec<subscription::Output> {
        self.steps
            .iter()
            .enumerate()
            .map(|(i, item)| item.output.clone().unwrap_or_default().with_defaults(i + 1))
            .collect()
    }

    pub(crate) fn instantiate(&self, request: &str) -> Result<Vec<tasks::Step>, String> {
        self.validate()?;
        let request = request.trim();
        if request.is_empty() || request.contains('\0') {
            return Err("请输入有效的本次需求".into());
        }
        let mut steps: Vec<_> = self.steps.iter().map(|item| item.step.clone()).collect();
        for (i, step) in steps.iter_mut().enumerate() {
            step.prompt = format!(
                "本次需求\n{request}\n\n本步任务\n{}{}",
                step.prompt,
                self.protocol(i)
            );
        }
        tasks::validate(&steps)?;
        Ok(steps)
    }

    // Generate the response contract from the same ordered files used by the publisher.
    fn protocol(&self, i: usize) -> String {
        let mut text = String::new();
        if self.subscription {
            let output = self.steps[i]
                .output
                .clone()
                .unwrap_or_default()
                .with_defaults(i + 1);
            if let Some(files) = &output.files {
                text.push_str("\n本步交付文件：");
                for file in files {
                    text.push_str(&format!("\n- {} {}", file.filename, file.description));
                }
                if files.len() > 1 {
                    text.push_str("\n成功时只输出一个 JSON 数组，每份文件一个对象，filename 填上述文件名，body 填该文件完整的 Markdown 正文。不要代码围栏。各文件必须齐全且正文非空。");
                } else {
                    text.push_str("\n输出该文件的 Markdown 正文。");
                }
            } else {
                text.push_str("\n输出 Markdown 正文。");
            }
            text.push_str(&format!(
                "仅当本步任务成功时将 {} 单独写在最后一行。",
                output.verdict
            ));
        }
        if let Some(rule) = &self.steps[i].on_return {
            text.push_str(&format!("\n如需「{}」修正，请写出具体问题、证据和预期修改，最后单列 LOOM_RETURN: 原因。环境或工具故障请直接报告。", rule.target));
            if let Some(failure) = rule.failure.as_ref().filter(|_| self.subscription) {
                text.push_str(&format!("\n未通过时将 {failure} 单独写在最后一行。"));
            }
        }
        text
    }
}

fn parse(text: &str) -> Result<Template, String> {
    let template: Template =
        serde_yaml_ng::from_str(text).map_err(|error| match error.location() {
            Some(at) => format!(
                "模板格式无效，请检查第 {} 行第 {} 列",
                at.line(),
                at.column()
            ),
            None => "模板格式无效，请检查必填字段与缩进".to_string(),
        })?;
    template.validate()?;
    Ok(template)
}

#[tauri::command]
pub fn preview_protocol(template: Template) -> Vec<String> {
    (0..template.steps.len())
        .map(|i| template.protocol(i).trim_start().to_owned())
        .collect()
}

/// The flow bundled with the app: what tasks run until the user saves their own, and what a reset brings back.
pub(crate) fn built_in() -> Result<Template, String> {
    parse(BUILT_IN)
}

fn saved_file(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_local_data_dir()
        .map_err(|_| "无法定位应用数据目录")?;
    Ok(dir.join("flows").join("default.yaml"))
}

pub(crate) fn read_saved(file: &Path) -> Result<Option<Template>, String> {
    match std::fs::read_to_string(file) {
        Ok(text) => parse(&text)
            .map(Some)
            .map_err(|error| format!("已保存的默认流程无效，可在流程编排中恢复内置流程：{error}")),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(_) => Err("无法读取已保存的默认流程".into()),
    }
}

// Replaced in one rename, so a crash mid-save leaves the previous flow intact.
pub(crate) fn write_saved(file: &Path, template: &Template) -> Result<(), String> {
    template.validate()?;
    let yaml = serde_yaml_ng::to_string(template).map_err(|_| "无法生成 YAML")?;
    if yaml.len() as u64 > MAX_BYTES {
        return Err("流程超过 256 KiB".into());
    }
    let dir = file.parent().ok_or("流程目录无效")?;
    std::fs::create_dir_all(dir).map_err(|_| "无法创建流程目录")?;
    let mut temp = tempfile::NamedTempFile::new_in(dir).map_err(|_| "无法写入流程目录")?;
    temp.write_all(yaml.as_bytes())
        .map_err(|_| "流程写入失败")?;
    temp.persist(file).map_err(|_| "无法保存流程")?;
    Ok(())
}

/// The flow new tasks run: the user's saved one, otherwise the built-in one.
pub(crate) fn default_flow(app: &AppHandle) -> Result<Template, String> {
    let mut template = match read_saved(&saved_file(app)?)? {
        Some(template) => template,
        None => built_in()?,
    };
    if template.steps.iter().any(|s| !s.instructions.is_empty()) {
        template.resolve(&instructions::list_instructions(app.clone())?)?;
        // The queue owns the resolved text, including on resume and rerun.
        for step in &mut template.steps {
            step.instructions.clear();
        }
    }
    template.resolve_files(app)?;
    Ok(template)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DefaultFlow {
    template: Template,
    custom: bool,
    // The editor offers the built-in steps as ready-made processes, whatever flow is saved.
    built_in: Template,
}

#[tauri::command]
pub fn load_default_flow(app: AppHandle) -> Result<DefaultFlow, String> {
    let saved = read_saved(&saved_file(&app)?)?;
    Ok(DefaultFlow {
        custom: saved.is_some(),
        template: match saved {
            Some(template) => template,
            None => built_in()?,
        },
        built_in: built_in()?,
    })
}

#[tauri::command]
pub fn save_default_flow(app: AppHandle, mut template: Template) -> Result<(), String> {
    if template.steps.iter().any(|s| !s.instructions.is_empty()) {
        template.resolve(&instructions::list_instructions(app.clone())?)?;
    }
    template.resolve_files(&app)?;
    write_saved(&saved_file(&app)?, &template)
}

#[tauri::command]
pub fn reset_default_flow(app: AppHandle) -> Result<Template, String> {
    match std::fs::remove_file(saved_file(&app)?) {
        Ok(()) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(_) => return Err("无法恢复内置流程".into()),
    }
    built_in()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_saved_flow_replaces_the_built_in_one_until_it_is_removed() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("flows/default.yaml");
        assert!(read_saved(&file).unwrap().is_none());
        let mut flow = built_in().unwrap();
        flow.name = "我的流程".into();
        flow.steps[0].step.prompt = "只读需求".into();
        write_saved(&file, &flow).unwrap();
        let saved = read_saved(&file).unwrap().unwrap();
        assert_eq!(saved.name, "我的流程");
        assert_eq!(saved.steps[0].step.prompt, "只读需求");
        // An invalid edit is refused and the saved flow stays as it was.
        flow.steps[0].step.needs = vec!["验收".into()];
        assert!(write_saved(&file, &flow).is_err());
        assert_eq!(
            read_saved(&file).unwrap().unwrap().steps[0].step.prompt,
            "只读需求"
        );
        std::fs::write(&file, "version: 1\nsteps: [").unwrap();
        assert!(read_saved(&file).err().unwrap().contains("恢复内置流程"));
    }

    #[test]
    fn editing_the_flow_does_not_change_runs_already_started() {
        let dir = tempfile::tempdir().unwrap();
        let db_file = dir.path().join("tasks.db");
        tasks::migrate(&db_file).unwrap();
        let mut db = tasks::ready(&db_file).unwrap();
        let original = built_in().unwrap();
        let run = tasks::insert_run(
            &mut db,
            "repo",
            "first",
            &original.instantiate("需求甲").unwrap(),
        )
        .unwrap();
        let edited = parse(&BUILT_IN.replace("阅读需求及代码", "检查目录")).unwrap();
        let later = tasks::insert_run(
            &mut db,
            "repo",
            "second",
            &edited.instantiate("需求乙").unwrap(),
        )
        .unwrap();
        let read = |id: &str| {
            db.query_row(
                "SELECT prompt FROM tasks WHERE run_id=? AND step_key='方案'",
                [id],
                |row| row.get::<_, String>(0),
            )
            .unwrap()
        };
        assert!(read(&run).contains("需求甲") && read(&run).contains("阅读需求及代码"));
        assert!(read(&later).contains("需求乙") && read(&later).contains("检查目录"));
    }

    #[test]
    fn selected_instructions_resolve_in_order_and_preserve_legacy_text() {
        let mut flow = built_in().unwrap();
        let mut library = flow.instruction_library().unwrap();
        let mut legacy = serde_json::to_value(&flow).unwrap();
        legacy["steps"][0]
            .as_object_mut()
            .unwrap()
            .remove("instructions");
        legacy["steps"][0]["prompt"] = "旧指令".into();
        let mut old: Template = serde_json::from_value(legacy).unwrap();
        old.resolve(&library).unwrap();
        assert_eq!(old.steps[0].step.prompt, "旧指令");

        library[1].body = "修改后的开发指令".into();
        library[1].archived = true;
        flow.steps[0].instructions = vec![
            InstructionSource::Library(library[1].id.clone()),
            InstructionSource::Inline {
                text: "旧指令".into(),
            },
            InstructionSource::Library(library[0].id.clone()),
        ];
        flow.resolve(&library).unwrap();
        let steps = flow.instantiate("本次需求").unwrap();
        let body = format!(
            "修改后的开发指令\n\n旧指令\n\n{}\n本步交付文件",
            library[0].body
        );
        assert!(steps[0].prompt.contains(&body));
        flow.steps[0].instructions = vec![InstructionSource::Library("missing".into())];
        assert!(flow.resolve(&library).is_err());
    }

    #[test]
    fn process_failure_survives_template_round_trip_without_a_return_target() {
        let mut flow = built_in().unwrap();
        flow.steps[0].pending_failure = Some("PLAN_FAILED".into());
        let reloaded = parse(&serde_yaml_ng::to_string(&flow).unwrap()).unwrap();
        assert_eq!(
            reloaded.steps[0].pending_failure.as_deref(),
            Some("PLAN_FAILED")
        );
        assert!(reloaded.return_rule("方案").is_none());
        assert!(!reloaded.protocol(0).contains("PLAN_FAILED"));
    }

    #[test]
    fn invalid_templates_are_rejected_before_start() {
        assert!(parse("version: 1\nname: broken\nsteps: [")
            .err()
            .unwrap()
            .contains("行"));
        for (from, to) in [
            ("needs: [方案]", "needs: [不存在]"),
            ("needs: [方案]", "needs: [验收]"),
            ("agent: codex", "agent: codex\n    misspelled_field: true"),
            ("plan.md", "../plan.md"),
            (
                "filename: plan.md}",
                "filename: plan.md}, {filename: PLAN.md}",
            ),
            ("code.ready", "plan.ready"),
            ("code.ready", "flow.requested"),
            ("target: 开发", "target: 验收"),
            ("target: 开发", "target: 测试"),
            ("max_returns: 2", "max_returns: 6"),
            ("max_returns: 2", "max_returns: -1"),
        ] {
            assert!(
                parse(&BUILT_IN.replacen(from, to, 1)).is_err(),
                "{from} → {to}"
            );
        }
    }
}
