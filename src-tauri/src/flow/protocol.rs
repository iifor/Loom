// Version 2 dynamic orchestration protocol (agent / command / human / expand + multi-route).
// Wired into run_queue/scheduler/workers in subsequent integration steps.
#![allow(dead_code)]

use crate::{
    agent::providers,
    flow::contract::{CodeBaseChoice, ContractKind},
};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashMap, HashSet, VecDeque},
    path::{Component, Path},
};

const BUILT_IN_DYNAMIC: &str = include_str!("../../../templates/dynamic_team.yaml");
const BUILT_IN_ID: &str = "dynamic_team";
const MAX_FLOW_BYTES: u64 = 256 * 1024;
const MAX_STEPS: usize = 256;
const MAX_RETURNS: usize = 5;
const MAX_KEY_BYTES: usize = 128;
const MAX_TEXT_BYTES: usize = 24_000;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedFlow {
    pub id: String,
    pub built_in: bool,
    pub yaml: String,
    pub spec: FlowSpec,
}

fn validate_flow_id(id: &str) -> Result<(), String> {
    if id.is_empty()
        || id.len() > 64
        || !id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'))
    {
        return Err("流程标识只能包含字母、数字、短横线和下划线，且不超过 64 字节".into());
    }
    Ok(())
}

fn flows_dir(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    use tauri::Manager;
    Ok(app
        .path()
        .app_local_data_dir()
        .map_err(|_| "无法定位应用数据目录")?
        .join("flows")
        .join("v2"))
}

fn is_built_in_id(id: &str) -> bool {
    id == BUILT_IN_ID
}

pub fn list_in_dir(dir: &Path) -> Result<Vec<SavedFlow>, String> {
    let mut flows = vec![SavedFlow {
        id: BUILT_IN_ID.to_owned(),
        built_in: true,
        yaml: BUILT_IN_DYNAMIC.to_owned(),
        spec: built_in_dynamic()?,
    }];
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Ok(flows);
    };
    let mut custom = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|s| s.to_str()) != Some("yaml") {
            continue;
        }
        let Some(stem) = path.file_stem().and_then(|s| s.to_str()) else {
            continue;
        };
        if validate_flow_id(stem).is_err() {
            continue;
        }
        if let Ok(yaml) = std::fs::read_to_string(&path) {
            if let Ok(spec) = parse_v2(&yaml) {
                if let Some(slot) = flows.iter_mut().find(|f| f.id == stem) {
                    *slot = SavedFlow {
                        id: stem.to_owned(),
                        built_in: true,
                        yaml,
                        spec,
                    };
                } else {
                    custom.push(SavedFlow {
                        id: stem.to_owned(),
                        built_in: false,
                        yaml,
                        spec,
                    });
                }
            }
        }
    }
    custom.sort_by(|a, b| a.id.cmp(&b.id));
    flows.extend(custom);
    Ok(flows)
}

pub fn save_in_dir(dir: &Path, id: &str, yaml: &str) -> Result<SavedFlow, String> {
    use std::io::Write;
    validate_flow_id(id)?;
    if yaml.len() as u64 > MAX_FLOW_BYTES {
        return Err("动态流程配置超过 256 KiB 上限".into());
    }
    let spec = parse_v2(yaml)?;
    std::fs::create_dir_all(dir).map_err(|_| "无法创建动态流程目录")?;
    let target = dir.join(format!("{id}.yaml"));
    let mut temp = tempfile::NamedTempFile::new_in(dir).map_err(|_| "无法写入动态流程目录")?;
    temp.write_all(yaml.as_bytes())
        .map_err(|_| "写入动态流程文件失败")?;
    temp.persist(&target).map_err(|_| "保存动态流程文件失败")?;
    Ok(SavedFlow {
        id: id.to_owned(),
        built_in: is_built_in_id(id),
        yaml: yaml.to_owned(),
        spec,
    })
}

pub fn delete_in_dir(dir: &Path, id: &str) -> Result<(), String> {
    validate_flow_id(id)?;
    if is_built_in_id(id) {
        return Err("内置动态流程不可删除".into());
    }
    let target = dir.join(format!("{id}.yaml"));
    match std::fs::remove_file(&target) {
        Ok(()) => Ok(()),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(_) => Err("无法删除动态流程文件".into()),
    }
}

pub fn reset_in_dir(dir: &Path, id: &str) -> Result<SavedFlow, String> {
    validate_flow_id(id)?;
    if !is_built_in_id(id) {
        return Err("仅内置流程支持恢复默认".into());
    }
    let target = dir.join(format!("{id}.yaml"));
    if target.exists() {
        std::fs::remove_file(&target).map_err(|_| "无法移除已覆盖的流程文件")?;
    }
    list_in_dir(dir)?
        .into_iter()
        .find(|f| f.id == id)
        .ok_or_else(|| "找不到内置流程".into())
}

#[tauri::command]
pub fn list_dynamic_flows(app: tauri::AppHandle) -> Result<Vec<SavedFlow>, String> {
    list_in_dir(&flows_dir(&app)?)
}

#[tauri::command]
pub fn save_dynamic_flow(
    app: tauri::AppHandle,
    id: String,
    yaml: String,
) -> Result<SavedFlow, String> {
    save_in_dir(&flows_dir(&app)?, &id, &yaml)
}

#[tauri::command]
pub fn delete_dynamic_flow(app: tauri::AppHandle, id: String) -> Result<(), String> {
    delete_in_dir(&flows_dir(&app)?, &id)
}

#[tauri::command]
pub fn reset_dynamic_flow(app: tauri::AppHandle, id: String) -> Result<SavedFlow, String> {
    reset_in_dir(&flows_dir(&app)?, &id)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StepKind {
    Agent,
    Command,
    Human,
    Expand,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ExpandMode {
    #[default]
    Sequential,
    Dag,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
pub enum RouteAction {
    Next,
    WaitHumanReply,
    Stop,
    Return {
        target: String,
        max: usize,
        #[serde(default)]
        code_base: CodeBaseChoice,
    },
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct StepSpec {
    pub key: String,
    pub kind: StepKind,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub needs: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub effort: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prompt: Option<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub read_only: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub contract: Option<ContractKind>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub strict_scope: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub run: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub timeout_seconds: Option<u64>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub notify: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub from: Option<String>,
    #[serde(default)]
    pub mode: ExpandMode,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub subflow: Vec<StepSpec>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub routes: BTreeMap<String, RouteAction>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub requires_approval: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FlowSpec {
    pub version: u32,
    pub name: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub description: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub forbidden_paths: Vec<String>,
    pub steps: Vec<StepSpec>,
}

pub fn built_in_dynamic() -> Result<FlowSpec, String> {
    parse_v2(BUILT_IN_DYNAMIC)
}

pub fn parse_v2(yaml: &str) -> Result<FlowSpec, String> {
    let spec: FlowSpec = serde_yaml_ng::from_str(yaml).map_err(|err| match err.location() {
        Some(at) => format!("v2 流程格式无效，请检查第 {} 行第 {} 列", at.line(), at.column()),
        None => "v2 流程格式无效，请检查必填字段与缩进".to_owned(),
    })?;
    spec.validate()?;
    Ok(spec)
}

impl FlowSpec {
    pub fn validate(&self) -> Result<(), String> {
        if self.version != 2 {
            return Err("动态编排流程 version 必须为 2".into());
        }
        if self.name.trim().is_empty() || self.name.len() > 256 || self.name.contains('\0') {
            return Err("流程名称为空、过长或包含非法字符".into());
        }
        if self.description.len() > MAX_TEXT_BYTES || self.description.contains('\0') {
            return Err("流程说明过长或包含非法字符".into());
        }
        for path in &self.forbidden_paths {
            validate_rel_prefix(path)?;
        }
        validate_step_graph(&self.steps, None, &HashSet::new())
    }
}

fn validate_rel_prefix(raw: &str) -> Result<(), String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.contains('\0') {
        return Err("forbidden_paths 不允许包含空路径".into());
    }
    let normalized = trimmed.replace('\\', "/");
    let bytes = normalized.as_bytes();
    if normalized.starts_with('/')
        || (bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':')
    {
        return Err(format!("forbidden_paths 中的「{raw}」必须为相对路径"));
    }
    for comp in Path::new(&normalized).components() {
        if matches!(comp, Component::ParentDir | Component::RootDir | Component::Prefix(_)) {
            return Err(format!("forbidden_paths 中的「{raw}」不能越界"));
        }
    }
    Ok(())
}

fn validate_step_graph(
    steps: &[StepSpec],
    enclosing_expand: Option<&str>,
    outer_ancestors: &HashSet<String>,
) -> Result<(), String> {
    if steps.is_empty() || steps.len() > MAX_STEPS {
        return Err(format!("流程步骤数量必须在 1 到 {MAX_STEPS} 之间"));
    }

    let mut keys = HashSet::new();
    for step in steps {
        let key = step.key.trim();
        if key.is_empty()
            || key != step.key
            || key.len() > MAX_KEY_BYTES
            || key.chars().any(char::is_control)
        {
            return Err(format!("步骤标识「{}」无效", step.key));
        }
        if !keys.insert(step.key.as_str()) {
            return Err(format!("步骤标识「{}」重复", step.key));
        }
        if let Some(timeout) = step.timeout_seconds {
            if timeout == 0 || timeout > 24 * 3600 {
                return Err(format!("步骤「{}」的 timeout_seconds 必须在 1 到 86400 秒之间", step.key));
            }
        }
    }

    // Build dependency graph and check acyclicity via Kahn's topological sort.
    let mut in_degree: HashMap<&str, usize> = steps.iter().map(|s| (s.key.as_str(), 0)).collect();
    let mut children: HashMap<&str, Vec<&str>> = HashMap::new();
    let mut parents: HashMap<&str, Vec<&str>> = HashMap::new();

    for step in steps {
        let mut unique_deps = HashSet::new();
        for dep in &step.needs {
            if dep == &step.key {
                return Err(format!("步骤「{}」不能依赖自身", step.key));
            }
            if !keys.contains(dep.as_str()) {
                return Err(format!("步骤「{}」依赖的前置步骤「{dep}」不存在", step.key));
            }
            if !unique_deps.insert(dep.as_str()) {
                return Err(format!("步骤「{}」重复声明前置依赖「{dep}」", step.key));
            }
            *in_degree.get_mut(step.key.as_str()).unwrap() += 1;
            children.entry(dep.as_str()).or_default().push(step.key.as_str());
            parents.entry(step.key.as_str()).or_default().push(dep.as_str());
        }
    }

    let mut queue: VecDeque<&str> = in_degree
        .iter()
        .filter_map(|(&k, &deg)| (deg == 0).then_some(k))
        .collect();
    let mut visited = 0usize;
    while let Some(node) = queue.pop_front() {
        visited += 1;
        if let Some(nexts) = children.get(node) {
            for &next in nexts {
                let deg = in_degree.get_mut(next).unwrap();
                *deg -= 1;
                if *deg == 0 {
                    queue.push_back(next);
                }
            }
        }
    }
    if visited != steps.len() {
        return Err("步骤之间存在循环依赖".into());
    }

    for step in steps {
        let local_ancestors = collect_ancestors(step.key.as_str(), &parents);
        validate_step_fields(step, enclosing_expand, &local_ancestors, outer_ancestors)?;
    }
    Ok(())
}

fn collect_ancestors(start: &str, parents: &HashMap<&str, Vec<&str>>) -> HashSet<String> {
    let mut ancestors = HashSet::new();
    let mut stack: Vec<&str> = parents.get(start).cloned().unwrap_or_default();
    while let Some(cur) = stack.pop() {
        if ancestors.insert(cur.to_owned()) {
            if let Some(next_parents) = parents.get(cur) {
                stack.extend(next_parents.iter().copied());
            }
        }
    }
    ancestors
}

fn validate_step_fields(
    step: &StepSpec,
    enclosing_expand: Option<&str>,
    local_ancestors: &HashSet<String>,
    outer_ancestors: &HashSet<String>,
) -> Result<(), String> {
    let key = &step.key;
    match step.kind {
        StepKind::Agent => {
            let agent = step
                .agent
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| format!("agent 步骤「{key}」必须指定 agent"))?;
            if agent.len() > 64 || agent.chars().any(char::is_control) {
                return Err(format!("步骤「{key}」的 agent 标识无效"));
            }
            providers::Tuning::new(step.model.clone(), step.effort.clone())
                .map_err(|e| format!("步骤「{key}」模型调优参数无效：{e}"))?;
            let prompt = step
                .prompt
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| format!("agent 步骤「{key}」必须填写 prompt"))?;
            if prompt.len() > MAX_TEXT_BYTES || prompt.contains('\0') {
                return Err(format!("步骤「{key}」的 prompt 过长或包含非法字符"));
            }
            if step.run.is_some() || step.from.is_some() || !step.subflow.is_empty() {
                return Err(format!("agent 步骤「{key}」不能配置 run、from 或 subflow"));
            }
        }
        StepKind::Command => {
            let cmd = step
                .run
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| format!("command 步骤「{key}」必须指定 run 命令"))?;
            if cmd.len() > 4096 || cmd.contains('\0') {
                return Err(format!("command 步骤「{key}」的 run 命令无效或过长"));
            }
            if step.agent.is_some() || step.from.is_some() || !step.subflow.is_empty() {
                return Err(format!("command 步骤「{key}」不能配置 agent、from 或 subflow"));
            }
        }
        StepKind::Human => {
            if let Some(prompt) = &step.prompt {
                if prompt.len() > MAX_TEXT_BYTES || prompt.contains('\0') {
                    return Err(format!("human 步骤「{key}」的说明过长或包含非法字符"));
                }
            }
            for channel in &step.notify {
                let ch = channel.trim();
                if ch.is_empty() || ch.len() > 64 || ch.chars().any(char::is_control) {
                    return Err(format!("human 步骤「{key}」的通知通道「{channel}」无效"));
                }
            }
            if step.agent.is_some()
                || step.run.is_some()
                || step.from.is_some()
                || !step.subflow.is_empty()
            {
                return Err(format!("human 步骤「{key}」不能配置 agent、run、from 或 subflow"));
            }
        }
        StepKind::Expand => {
            if enclosing_expand.is_some() {
                return Err(format!("subflow 内不允许嵌套 expand 步骤「{key}」"));
            }
            let from = step
                .from
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| format!("expand 步骤「{key}」必须指定 from 数据源"))?;
            let source_step = from.split('.').next().unwrap_or_default();
            if !local_ancestors.contains(source_step) {
                return Err(format!(
                    "expand 步骤「{key}」的 from 数据源「{from}」必须引用上游祖先步骤"
                ));
            }
            if step.subflow.is_empty() {
                return Err(format!("expand 步骤「{key}」必须配置非空的 subflow"));
            }
            if step.agent.is_some() || step.run.is_some() {
                return Err(format!("expand 步骤「{key}」不能直接配置 agent 或 run"));
            }
            validate_step_graph(&step.subflow, Some(key.as_str()), local_ancestors)?;
        }
    }

    for (status, action) in &step.routes {
        let s = status.trim();
        if s.is_empty() || s != status || s.len() > 64 || s.chars().any(char::is_control) {
            return Err(format!("步骤「{key}」的路由状态「{status}」无效"));
        }
        if let RouteAction::Return { target, max, .. } = action {
            if *max > MAX_RETURNS {
                return Err(format!("步骤「{key}」的最大打回次数不能超过 {MAX_RETURNS}"));
            }
            let valid_target =
                local_ancestors.contains(target) || outer_ancestors.contains(target);
            if !valid_target {
                return Err(format!(
                    "步骤「{key}」路由「{status}」的打回目标「{target}」必须是上游祖先步骤"
                ));
            }
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn built_in_dynamic_team_template_parses_and_validates() {
        let spec = built_in_dynamic().unwrap();
        assert_eq!(spec.version, 2);
        assert_eq!(spec.steps.len(), 4);
        assert_eq!(spec.steps[0].agent.as_deref(), Some("antigravity"));
        assert_eq!(spec.steps[0].contract, Some(ContractKind::Plan));
        assert_eq!(spec.steps[1].kind, StepKind::Human);
        assert_eq!(spec.steps[2].kind, StepKind::Expand);
        assert_eq!(spec.steps[2].subflow.len(), 2);
        assert_eq!(spec.steps[2].subflow[0].agent.as_deref(), Some("codex"));
        assert_eq!(spec.steps[2].subflow[1].agent.as_deref(), Some("claude"));
        assert_eq!(spec.steps[3].kind, StepKind::Human);

        // Round-trip serialization preserves semantics.
        let yaml = serde_yaml_ng::to_string(&spec).unwrap();
        let reloaded = parse_v2(&yaml).unwrap();
        assert_eq!(reloaded, spec);
    }

    #[test]
    fn extensible_ticket_and_release_command_nodes_are_valid() {
        let yaml = r#"
version: 2
name: 工单到发布完整流
forbidden_paths: [src-tauri/migrations/]
steps:
  - key: 拉取工单
    kind: command
    run: "./scripts/fetch-ticket.sh"
  - key: 需求提炼
    kind: agent
    agent: custom-ticket-model
    needs: [拉取工单]
    prompt: "提炼工单需求"
  - key: 拆解规划
    kind: agent
    agent: antigravity
    needs: [需求提炼]
    contract: plan
    prompt: "拆解任务"
  - key: 子任务执行
    kind: expand
    needs: [拆解规划]
    from: 拆解规划.data.items
    subflow:
      - key: 编码
        kind: agent
        agent: codex
        contract: impl
        prompt: "编码"
      - key: 单测门禁
        kind: command
        needs: [编码]
        run: "cargo test"
        routes:
          FAIL: { action: return, target: 编码, max: 2 }
      - key: 验收
        kind: agent
        agent: claude
        needs: [单测门禁]
        contract: review
        prompt: "验收"
        routes:
          PASS: { action: next }
          FIX_CODE: { action: return, target: 编码, max: 2, code_base: keep }
          REPLAN: { action: return, target: 拆解规划, max: 1, code_base: reset }
  - key: 人工总验收
    kind: human
    needs: [子任务执行]
    notify: [desktop, webhook]
    routes:
      APPROVE: { action: next }
      REWORK: { action: return, target: 拆解规划, max: 2 }
  - key: 自动发布
    kind: command
    needs: [人工总验收]
    run: "./scripts/release.sh"
"#;
        let spec = parse_v2(yaml).unwrap();
        assert_eq!(spec.steps.len(), 6);
        assert_eq!(spec.steps[1].agent.as_deref(), Some("custom-ticket-model"));
    }

    #[test]
    fn invalid_v2_templates_are_rejected() {
        // Non-ancestor expand source
        let bad_from = BUILT_IN_DYNAMIC.replace("from: 拆解规划.data.items", "from: 人工总验收.data.items");
        assert!(parse_v2(&bad_from).unwrap_err().contains("上游祖先"));

        // Invalid return target (downstream step)
        let bad_return = BUILT_IN_DYNAMIC.replace("target: 编码", "target: 人工总验收");
        assert!(parse_v2(&bad_return).unwrap_err().contains("上游祖先"));

        // Exceeds max returns
        let bad_max = BUILT_IN_DYNAMIC.replace("max: 3", "max: 6");
        assert!(parse_v2(&bad_max).unwrap_err().contains("最大打回次数"));

        // Nested expand inside subflow
        let nested_expand = r#"
version: 2
name: 嵌套展开非法
steps:
  - key: 规划
    kind: agent
    agent: antigravity
    prompt: "plan"
  - key: 外层
    kind: expand
    needs: [规划]
    from: 规划.data.items
    subflow:
      - key: 内层
        kind: expand
        from: 规划.data.items
        subflow:
          - key: 执行
            kind: command
            run: "echo hi"
"#;
        assert!(parse_v2(nested_expand).unwrap_err().contains("不允许嵌套 expand"));

        // Cycle inside subflow
        let subflow_cycle = r#"
version: 2
name: 子流程环路
steps:
  - key: 规划
    kind: agent
    agent: antigravity
    prompt: "plan"
  - key: 执行
    kind: expand
    needs: [规划]
    from: 规划.data.items
    subflow:
      - key: a
        kind: command
        needs: [b]
        run: "echo a"
      - key: b
        kind: command
        needs: [a]
        run: "echo b"
"#;
        assert!(parse_v2(subflow_cycle).unwrap_err().contains("循环依赖"));
    }

    #[test]
    fn multi_flow_registry_lists_saves_and_protects_built_in() {
        let tmp = tempfile::tempdir().unwrap();
        let initial = list_in_dir(tmp.path()).unwrap();
        assert_eq!(initial.len(), 1);
        assert_eq!(initial[0].id, BUILT_IN_ID);
        assert!(initial[0].built_in);

        let custom_yaml = BUILT_IN_DYNAMIC.replace("智能拆解、逐项编码验收与人工总验收", "我的自定义流");
        let saved = save_in_dir(tmp.path(), "my_release_flow", &custom_yaml).unwrap();
        assert_eq!(saved.id, "my_release_flow");
        assert!(!saved.built_in);
        assert_eq!(saved.spec.name, "我的自定义流");

        let listed = list_in_dir(tmp.path()).unwrap();
        assert_eq!(listed.len(), 2);
        assert_eq!(listed[1].id, "my_release_flow");

        assert!(delete_in_dir(tmp.path(), BUILT_IN_ID).is_err());

        // Overriding a built-in flow and resetting restores the original built-in spec.
        let overridden = BUILT_IN_DYNAMIC.replace("人工总验收", "最终人工验收");
        let saved_dyn = save_in_dir(tmp.path(), BUILT_IN_ID, &overridden).unwrap();
        assert!(saved_dyn.spec.name.contains("最终人工验收"));
        let restored = reset_in_dir(tmp.path(), BUILT_IN_ID).unwrap();
        assert!(restored.spec.name.contains("人工总验收"));

        delete_in_dir(tmp.path(), "my_release_flow").unwrap();
        assert_eq!(list_in_dir(tmp.path()).unwrap().len(), 1);
    }
}
