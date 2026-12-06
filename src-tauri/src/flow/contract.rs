// Handoff contracts and deterministic code validators.
// Wired into scheduler/workers in subsequent integration steps.
#![allow(dead_code)]

use serde::{de::DeserializeOwned, Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet, VecDeque},
    fs,
    io::Read,
    path::{Component, Path},
};

const MAX_OUTCOME_BYTES: u64 = 512 * 1024;
const MAX_PLAN_ITEMS: usize = 32;
const MAX_ID_BYTES: usize = 64;
const MAX_TEXT_BYTES: usize = 24_000;

const PLAN_SCHEMA: &str = include_str!("schemas/plan.schema.json");
const IMPL_SCHEMA: &str = include_str!("schemas/impl.schema.json");
const REVIEW_SCHEMA: &str = include_str!("schemas/review.schema.json");

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ContractKind {
    Plan,
    Impl,
    Review,
    Generic,
}

pub fn schema_json(kind: ContractKind) -> Option<&'static str> {
    match kind {
        ContractKind::Plan => Some(PLAN_SCHEMA),
        ContractKind::Impl => Some(IMPL_SCHEMA),
        ContractKind::Review => Some(REVIEW_SCHEMA),
        ContractKind::Generic => None,
    }
}

/// Generic outer envelope for extensible nodes (e.g. command / human / custom steps).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Envelope {
    pub status: String,
    #[serde(default)]
    pub summary: String,
    #[serde(default)]
    pub feedback: String,
    #[serde(default)]
    pub data: serde_json::Value,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum PlanStatus {
    Ready,
    NeedInput,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FileMode {
    Modify,
    Create,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TargetFile {
    pub path: String,
    pub mode: FileMode,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PlanItem {
    pub id: String,
    pub title: String,
    pub spec: String,
    #[serde(default)]
    pub target_files: Vec<TargetFile>,
    pub acceptance: Vec<String>,
    #[serde(default)]
    pub verify_cmd: String,
    #[serde(default)]
    pub needs: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PlanContract {
    pub status: PlanStatus,
    #[serde(default)]
    pub goal_summary: String,
    #[serde(default)]
    pub constraints: Vec<String>,
    #[serde(default)]
    pub question: String,
    #[serde(default)]
    pub items: Vec<PlanItem>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum ImplStatus {
    Done,
    Blocked,
    NeedReplan,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ImplContract {
    pub status: ImplStatus,
    pub summary: String,
    #[serde(default)]
    pub changed_files: Vec<String>,
    #[serde(default)]
    pub evidence: Vec<String>,
    #[serde(default)]
    pub block_reason: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum ReviewStatus {
    Pass,
    FixCode,
    Replan,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum CodeBaseChoice {
    #[default]
    Default,
    Keep,
    Reset,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CodeBase {
    Keep,
    Reset,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CriterionCheck {
    pub criterion: String,
    pub passed: bool,
    pub evidence: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ReviewContract {
    pub status: ReviewStatus,
    #[serde(default)]
    pub checks: Vec<CriterionCheck>,
    #[serde(default)]
    pub feedback: String,
    #[serde(default)]
    pub code_base: CodeBaseChoice,
}

impl ReviewContract {
    pub fn effective_code_base(&self) -> CodeBase {
        match self.code_base {
            CodeBaseChoice::Keep => CodeBase::Keep,
            CodeBaseChoice::Reset => CodeBase::Reset,
            CodeBaseChoice::Default => match self.status {
                ReviewStatus::Replan => CodeBase::Reset,
                ReviewStatus::Pass | ReviewStatus::FixCode => CodeBase::Keep,
            },
        }
    }
}

/// Objective facts gathered by the orchestrator (never supplied by the model).
#[derive(Clone, Debug, Default)]
pub struct ImplFact {
    pub actual_changed_files: Vec<String>,
    pub diff_text: String,
    pub target_files: Vec<TargetFile>,
    pub forbidden_paths: Vec<String>,
    pub strict_scope: bool,
}

#[derive(Clone, Debug, Default)]
pub struct ReviewFact {
    pub acceptance: Vec<String>,
    pub read_only: bool,
    pub actual_changed_files: Vec<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ValidationReport {
    pub errors: Vec<String>,
    pub warnings: Vec<String>,
}

impl ValidationReport {
    pub fn is_ok(&self) -> bool {
        self.errors.is_empty()
    }

    pub fn format_feedback(&self) -> String {
        let mut lines = Vec::new();
        if !self.errors.is_empty() {
            lines.push("交接校验未通过，请修正以下问题：".to_owned());
            for err in &self.errors {
                lines.push(format!("- [错误] {err}"));
            }
        }
        for warn in &self.warnings {
            lines.push(format!("- [提示] {warn}"));
        }
        lines.join("\n")
    }
}

/// Extracts a typed contract from either the designated outcome file (preferred)
/// or the raw model reply (direct JSON or a single fenced ```json block).
pub fn extract_outcome<T: DeserializeOwned>(
    raw_reply: &str,
    outcome_file: Option<&Path>,
) -> Result<T, String> {
    if let Some(path) = outcome_file {
        if path.exists() {
            let file = fs::File::open(path).map_err(|_| "无法读取交接输出文件".to_owned())?;
            let mut bytes = Vec::new();
            file.take(MAX_OUTCOME_BYTES + 1)
                .read_to_end(&mut bytes)
                .map_err(|_| "读取交接输出文件失败".to_owned())?;
            if bytes.len() as u64 > MAX_OUTCOME_BYTES {
                return Err("交接输出文件超过 512 KiB 上限".into());
            }
            let text = std::str::from_utf8(&bytes)
                .map_err(|_| "交接输出文件不是有效的 UTF-8 文本".to_owned())?;
            return serde_json::from_str(text.trim())
                .map_err(|e| format!("交接输出文件 JSON 格式不符合契约：{e}"));
        }
    }
    let trimmed = raw_reply.trim();
    if trimmed.is_empty() {
        return Err("未提供交接输出内容".into());
    }
    if let Ok(parsed) = serde_json::from_str::<T>(trimmed) {
        return Ok(parsed);
    }
    if let Some(fenced) = strip_single_json_fence(trimmed) {
        return serde_json::from_str(fenced)
            .map_err(|e| format!("回复中的 JSON 代码块不符合契约：{e}"));
    }
    serde_json::from_str(trimmed).map_err(|e| format!("回复不是符合契约的有效 JSON：{e}"))
}

fn strip_single_json_fence(text: &str) -> Option<&str> {
    let rest = text
        .strip_prefix("```json")
        .or_else(|| text.strip_prefix("```JSON"))
        .or_else(|| text.strip_prefix("```"))?;
    let rest = rest.strip_prefix('\n').or_else(|| rest.strip_prefix("\r\n"))?;
    let body = rest.trim_end().strip_suffix("```")?;
    let body = body.trim();
    if body.contains("```") {
        return None;
    }
    Some(body)
}

pub fn validate_envelope(envelope: &Envelope) -> ValidationReport {
    let mut report = ValidationReport::default();
    let status = envelope.status.trim();
    if status.is_empty()
        || status.len() > MAX_ID_BYTES
        || status != envelope.status
        || status.chars().any(char::is_control)
    {
        report
            .errors
            .push("status 必须为 64 字节以内且不含控制字符的非空单行标识".into());
    }
    if envelope.summary.contains('\0') || envelope.summary.len() > MAX_TEXT_BYTES {
        report.errors.push("summary 无效或超过长度限制".into());
    }
    if envelope.feedback.contains('\0') || envelope.feedback.len() > MAX_TEXT_BYTES {
        report.errors.push("feedback 无效或超过长度限制".into());
    }
    report
}

fn normalize_rel_path(raw: &str) -> Result<String, &'static str> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.contains('\0') {
        return Err("路径为空或包含非法字符");
    }
    let normalized = trimmed.replace('\\', "/");
    let stripped = normalized.trim_start_matches("./");
    if stripped.is_empty() {
        return Err("路径不能指向仓库根目录本身");
    }
    // Reject absolute Unix paths and Windows drive prefixes (e.g. C:/...).
    let bytes = stripped.as_bytes();
    if stripped.starts_with('/') || (bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':') {
        return Err("路径必须为相对仓库根目录的相对路径");
    }
    let path = Path::new(stripped);
    for comp in path.components() {
        match comp {
            Component::Normal(_) => {}
            Component::ParentDir => return Err("路径不允许包含 .. 越界引用"),
            Component::RootDir | Component::Prefix(_) => return Err("路径必须为相对路径"),
            Component::CurDir => {}
        }
    }
    Ok(stripped.to_owned())
}

pub fn validate_plan(plan: &PlanContract, workspace_root: &Path) -> ValidationReport {
    let mut report = ValidationReport::default();

    if plan.goal_summary.contains('\0') || plan.goal_summary.len() > MAX_TEXT_BYTES {
        report.errors.push("goal_summary 无效或超过长度限制".into());
    }
    for (idx, c) in plan.constraints.iter().enumerate() {
        if c.trim().is_empty() || c.contains('\0') || c.len() > MAX_TEXT_BYTES {
            report
                .errors
                .push(format!("constraints[{}] 为空或超过长度限制", idx));
        }
    }

    match plan.status {
        PlanStatus::NeedInput => {
            if plan.question.trim().is_empty() || plan.question.contains('\0') {
                report
                    .errors
                    .push("status=NEED_INPUT 时必须提供非空的 question".into());
            }
            if !plan.items.is_empty() {
                report
                    .errors
                    .push("status=NEED_INPUT 时 items 必须为空".into());
            }
            return report;
        }
        PlanStatus::Ready => {
            if plan.goal_summary.trim().is_empty() {
                report
                    .errors
                    .push("status=READY 时必须提供 goal_summary 作为后续步骤的总目标锚点".into());
            }
            if !plan.question.trim().is_empty() {
                report
                    .warnings
                    .push("status=READY 时包含非空 question，将在执行中被忽略".into());
            }
            if plan.items.is_empty() || plan.items.len() > MAX_PLAN_ITEMS {
                report.errors.push(format!(
                    "status=READY 时子任务数量必须在 1 到 {MAX_PLAN_ITEMS} 之间（当前 {} 个）",
                    plan.items.len()
                ));
                return report;
            }
        }
    }

    let mut id_set = HashSet::new();
    for (idx, item) in plan.items.iter().enumerate() {
        let id = item.id.trim();
        if id.is_empty()
            || id != item.id
            || id.len() > MAX_ID_BYTES
            || id.chars().any(char::is_control)
        {
            report
                .errors
                .push(format!("items[{idx}].id 必须为 64 字节以内的有效单行标识"));
        } else if !id_set.insert(id.to_owned()) {
            report.errors.push(format!("子任务 id「{id}」重复"));
        }

        if item.title.trim().is_empty() || item.title.contains('\0') || item.title.len() > 256 {
            report
                .errors
                .push(format!("子任务「{}」的 title 为空或过长", item.id));
        }
        if item.spec.trim().is_empty()
            || item.spec.contains('\0')
            || item.spec.len() > MAX_TEXT_BYTES
        {
            report
                .errors
                .push(format!("子任务「{}」的 spec 为空或过长", item.id));
        }
        if item.verify_cmd.contains('\0') || item.verify_cmd.len() > 2048 {
            report
                .errors
                .push(format!("子任务「{}」的 verify_cmd 无效或过长", item.id));
        }
        if item.acceptance.is_empty() || item.acceptance.iter().any(|a| a.trim().is_empty()) {
            report.errors.push(format!(
                "子任务「{}」必须至少包含 1 条非空验收条件（acceptance）",
                item.id
            ));
        }

        for target in &item.target_files {
            match normalize_rel_path(&target.path) {
                Err(reason) => report.errors.push(format!(
                    "子任务「{}」目标路径「{}」无效：{reason}",
                    item.id, target.path
                )),
                Ok(rel) => {
                    let full = workspace_root.join(&rel);
                    match target.mode {
                        FileMode::Modify => {
                            if !full.exists() {
                                report.errors.push(format!(
                                    "子任务「{}」声明修改的文件「{rel}」在当前工作区不存在",
                                    item.id
                                ));
                            }
                        }
                        FileMode::Create => {
                            if full.exists() {
                                report.warnings.push(format!(
                                    "子任务「{}」声明新建的文件「{rel}」已存在",
                                    item.id
                                ));
                            }
                        }
                    }
                }
            }
        }
    }

    // Dependency validation + Kahn's topological sort for cycle detection.
    let mut in_degree: HashMap<&str, usize> = plan
        .items
        .iter()
        .map(|item| (item.id.as_str(), 0usize))
        .collect();
    let mut dependents: HashMap<&str, Vec<&str>> = HashMap::new();

    for item in &plan.items {
        let mut seen_deps = HashSet::new();
        for dep in &item.needs {
            if dep == &item.id {
                report
                    .errors
                    .push(format!("子任务「{}」不能依赖自身", item.id));
                continue;
            }
            if !id_set.contains(dep.as_str()) {
                report.errors.push(format!(
                    "子任务「{}」依赖的前置子任务「{dep}」不存在",
                    item.id
                ));
                continue;
            }
            if !seen_deps.insert(dep.as_str()) {
                report
                    .errors
                    .push(format!("子任务「{}」重复声明依赖「{dep}」", item.id));
                continue;
            }
            *in_degree.entry(item.id.as_str()).or_insert(0) += 1;
            dependents
                .entry(dep.as_str())
                .or_default()
                .push(item.id.as_str());
        }
    }

    if report.errors.is_empty() {
        let mut queue: VecDeque<&str> = in_degree
            .iter()
            .filter_map(|(&k, &deg)| (deg == 0).then_some(k))
            .collect();
        let mut visited = 0usize;
        while let Some(node) = queue.pop_front() {
            visited += 1;
            if let Some(children) = dependents.get(node) {
                for &child in children {
                    let deg = in_degree.get_mut(child).unwrap();
                    *deg -= 1;
                    if *deg == 0 {
                        queue.push_back(child);
                    }
                }
            }
        }
        if visited != plan.items.len() {
            report
                .errors
                .push("子任务依赖图中存在循环依赖（cycle）".into());
        }
    }

    report
}

fn path_matches_scope(actual: &str, scope: &str) -> bool {
    let actual = actual.trim().replace('\\', "/");
    let actual = actual.trim_start_matches("./");
    let scope = scope.trim().replace('\\', "/");
    let scope = scope.trim_start_matches("./");
    if scope.ends_with('/') {
        actual.starts_with(scope)
    } else {
        actual == scope || actual.starts_with(&format!("{scope}/"))
    }
}

fn scan_diff_hygiene(diff_text: &str, report: &mut ValidationReport) {
    let mut has_conflict_marker = false;
    let mut has_secret_pattern = false;

    for line in diff_text.lines() {
        // Inspect only added lines in unified diff (skip `+++ b/...` headers).
        let added = match line.strip_prefix('+') {
            Some(rest) if !rest.starts_with("++ ") && rest != "++" => rest,
            _ => continue,
        };
        let trimmed = added.trim_start();
        if trimmed.starts_with("<<<<<<<") || trimmed.starts_with(">>>>>>>") {
            has_conflict_marker = true;
        }
        if contains_secret_pattern(added) {
            has_secret_pattern = true;
        }
    }

    if has_conflict_marker {
        report
            .errors
            .push("代码改动中检测到残留的 Git 合并冲突标记（<<<<<<< / >>>>>>>）".into());
    }
    if has_secret_pattern {
        // Never echo matched secret values in validation messages.
        report
            .errors
            .push("代码改动中疑似包含明文私钥或常见 API 密钥前缀，已拦截交接".into());
    }
}

fn contains_secret_pattern(line: &str) -> bool {
    if line.contains("-----BEGIN ") && line.contains("PRIVATE KEY-----") {
        return true;
    }
    const PREFIXES: &[&str] = &["sk-ant-", "sk-proj-", "ghp_", "gho_", "github_pat_"];
    if PREFIXES.iter().any(|prefix| line.contains(prefix)) {
        return true;
    }
    // AWS access key ID pattern: AKIA followed by 16 uppercase alphanumeric chars.
    if let Some(pos) = line.find("AKIA") {
        let rest = &line[pos + 4..];
        if rest.len() >= 16
            && rest
                .as_bytes()
                .iter()
                .take(16)
                .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit())
        {
            return true;
        }
    }
    false
}

pub fn validate_impl(contract: &ImplContract, fact: &ImplFact) -> ValidationReport {
    let mut report = ValidationReport::default();

    if contract.summary.trim().is_empty()
        || contract.summary.contains('\0')
        || contract.summary.len() > MAX_TEXT_BYTES
    {
        report.errors.push("编码交接 summary 为空或超过长度限制".into());
    }

    match contract.status {
        ImplStatus::Done => {
            if fact.actual_changed_files.is_empty() {
                report
                    .errors
                    .push("模型声明 DONE，但工作区未检测到任何实际代码改动（git diff 为空）".into());
            }
        }
        ImplStatus::Blocked | ImplStatus::NeedReplan => {
            if contract.block_reason.trim().is_empty() {
                report
                    .errors
                    .push("状态为 BLOCKED 或 NEED_REPLAN 时必须填写 block_reason".into());
            }
        }
    }

    // Forbidden paths are always hard errors.
    for actual in &fact.actual_changed_files {
        if fact
            .forbidden_paths
            .iter()
            .any(|forbid| path_matches_scope(actual, forbid))
        {
            report
                .errors
                .push(format!("禁止修改受保护路径「{actual}」"));
        }
    }

    // Scope guard against declared target_files.
    if !fact.target_files.is_empty() {
        for actual in &fact.actual_changed_files {
            let in_scope = fact
                .target_files
                .iter()
                .any(|t| path_matches_scope(actual, &t.path));
            if !in_scope {
                let msg = format!("改动文件「{actual}」超出本子任务声明的目标范围（target_files）");
                if fact.strict_scope {
                    report.errors.push(msg);
                } else {
                    report.warnings.push(msg);
                }
            }
        }
    }

    // Reconcile model-reported changed_files against objective git diff.
    let actual_set: HashSet<String> = fact
        .actual_changed_files
        .iter()
        .map(|p| p.trim().replace('\\', "/").trim_start_matches("./").to_owned())
        .collect();
    let reported_set: HashSet<String> = contract
        .changed_files
        .iter()
        .map(|p| p.trim().replace('\\', "/").trim_start_matches("./").to_owned())
        .collect();

    let mut unreported: Vec<_> = actual_set.difference(&reported_set).cloned().collect();
    unreported.sort();
    if !unreported.is_empty() {
        report.warnings.push(format!(
            "以下实际改动文件未在 changed_files 中申报：{}",
            unreported.join(", ")
        ));
    }
    let mut phantom: Vec<_> = reported_set.difference(&actual_set).cloned().collect();
    phantom.sort();
    if !phantom.is_empty() {
        report.warnings.push(format!(
            "changed_files 中申报但实际未改动的文件：{}",
            phantom.join(", ")
        ));
    }

    scan_diff_hygiene(&fact.diff_text, &mut report);
    report
}

pub fn validate_review(contract: &ReviewContract, fact: &ReviewFact) -> ValidationReport {
    let mut report = ValidationReport::default();

    if fact.read_only && !fact.actual_changed_files.is_empty() {
        report.errors.push(format!(
            "只读验收步骤不得修改代码，但检测到 {} 个改动文件",
            fact.actual_changed_files.len()
        ));
    }

    let mut seen_criteria = HashSet::new();
    let mut any_failed = false;

    for (idx, check) in contract.checks.iter().enumerate() {
        let key = check.criterion.trim();
        if key.is_empty() {
            report
                .errors
                .push(format!("checks[{idx}].criterion 不能为空"));
        } else if !seen_criteria.insert(key.to_owned()) {
            report
                .warnings
                .push(format!("验收项「{key}」在 checks 中重复出现"));
        }
        if check.evidence.trim().is_empty() {
            report
                .errors
                .push(format!("验收项「{key}」缺少验证证据（evidence）"));
        }
        if !check.passed {
            any_failed = true;
        }
    }

    // Every required acceptance criterion must be explicitly checked.
    for expected in &fact.acceptance {
        let key = expected.trim();
        if !key.is_empty() && !seen_criteria.contains(key) {
            report
                .errors
                .push(format!("漏检验收条件：「{key}」未出现在 checks 中"));
        }
    }

    // Logical consistency between per-item checks and final verdict.
    if contract.status == ReviewStatus::Pass && any_failed {
        report
            .errors
            .push("存在未通过的验收项（passed=false），但 status 为 PASS，结论自相矛盾".into());
    }
    if contract.status != ReviewStatus::Pass && contract.feedback.trim().is_empty() {
        report
            .errors
            .push("验收未通过（FIX_CODE / REPLAN）时必须填写具体的 feedback 修改意见".into());
    }

    report
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bundled_schemas_are_valid_json() {
        for kind in [ContractKind::Plan, ContractKind::Impl, ContractKind::Review] {
            let raw = schema_json(kind).expect("schema exists");
            let parsed: serde_json::Value = serde_json::from_str(raw).unwrap();
            assert_eq!(parsed["type"], "object");
            assert_eq!(parsed["additionalProperties"], false);
        }
        assert!(schema_json(ContractKind::Generic).is_none());
    }

    #[test]
    fn extract_outcome_prefers_file_and_supports_fenced_fallback() {
        let tmp = tempfile::tempdir().unwrap();
        let file = tmp.path().join("outcome.json");
        fs::write(
            &file,
            r#"{"status":"DONE","summary":"from file","changed_files":["a.rs"],"evidence":[],"block_reason":""}"#,
        )
        .unwrap();
        let from_file: ImplContract = extract_outcome("not json", Some(&file)).unwrap();
        assert_eq!(from_file.summary, "from file");

        let fenced = "```json\n{\"status\":\"PASS\",\"checks\":[],\"feedback\":\"\",\"code_base\":\"default\"}\n```";
        let from_fence: ReviewContract = extract_outcome(fenced, None).unwrap();
        assert_eq!(from_fence.status, ReviewStatus::Pass);

        // Corrupt file must error rather than falling back silently.
        fs::write(&file, "{broken").unwrap();
        assert!(extract_outcome::<ImplContract>(fenced, Some(&file)).is_err());
    }

    #[test]
    fn validate_plan_accepts_valid_dag_and_catches_hallucinated_paths_and_cycles() {
        let tmp = tempfile::tempdir().unwrap();
        fs::create_dir_all(tmp.path().join("src")).unwrap();
        fs::write(tmp.path().join("src/lib.rs"), "").unwrap();

        let valid = PlanContract {
            status: PlanStatus::Ready,
            goal_summary: "为编排器增加契约校验".into(),
            constraints: vec!["不修改旧表结构".into()],
            question: String::new(),
            items: vec![
                PlanItem {
                    id: "t1".into(),
                    title: "新增契约模块".into(),
                    spec: "定义数据结构与校验函数".into(),
                    target_files: vec![
                        TargetFile {
                            path: "src/lib.rs".into(),
                            mode: FileMode::Modify,
                        },
                        TargetFile {
                            path: "src/contract.rs".into(),
                            mode: FileMode::Create,
                        },
                    ],
                    acceptance: vec!["单元测试全部通过".into()],
                    verify_cmd: "cargo test".into(),
                    needs: vec![],
                },
                PlanItem {
                    id: "t2".into(),
                    title: "接入调度器".into(),
                    spec: "调用契约校验".into(),
                    target_files: vec![TargetFile {
                        path: "src/lib.rs".into(),
                        mode: FileMode::Modify,
                    }],
                    acceptance: vec!["校验失败时拒绝交棒".into()],
                    verify_cmd: String::new(),
                    needs: vec!["t1".into()],
                },
            ],
        };
        let report = validate_plan(&valid, tmp.path());
        assert!(report.is_ok(), "{:?}", report.errors);

        // Hallucinated file + path traversal + cycle
        let mut bad = valid.clone();
        bad.items[0].target_files.push(TargetFile {
            path: "src/does_not_exist.rs".into(),
            mode: FileMode::Modify,
        });
        bad.items[0].target_files.push(TargetFile {
            path: "../escape.rs".into(),
            mode: FileMode::Create,
        });
        let report = validate_plan(&bad, tmp.path());
        assert!(!report.is_ok());
        assert!(report.errors.iter().any(|e| e.contains("不存在")));
        assert!(report.errors.iter().any(|e| e.contains("越界")));

        let mut cyclic = valid;
        cyclic.items[0].needs = vec!["t2".into()];
        let report = validate_plan(&cyclic, tmp.path());
        assert!(report.errors.iter().any(|e| e.contains("循环依赖")));
    }

    #[test]
    fn validate_plan_enforces_need_input_rules() {
        let tmp = tempfile::tempdir().unwrap();
        let need_input = PlanContract {
            status: PlanStatus::NeedInput,
            goal_summary: String::new(),
            constraints: vec![],
            question: "确认发布环境是 staging 还是 prod？".into(),
            items: vec![],
        };
        assert!(validate_plan(&need_input, tmp.path()).is_ok());

        let missing_q = PlanContract {
            question: String::new(),
            ..need_input
        };
        assert!(!validate_plan(&missing_q, tmp.path()).is_ok());
    }

    #[test]
    fn validate_impl_guards_empty_diff_scope_conflicts_and_secrets() {
        let done = ImplContract {
            status: ImplStatus::Done,
            summary: "完成实现".into(),
            changed_files: vec!["src/a.rs".into(), "src/phantom.rs".into()],
            evidence: vec!["cargo test ok".into()],
            block_reason: String::new(),
        };

        // Empty actual diff when claiming DONE -> error
        let report = validate_impl(&done, &ImplFact::default());
        assert!(report.errors.iter().any(|e| e.contains("git diff 为空")));

        // Out-of-scope + forbidden + unreported + conflict marker + secret
        let fact = ImplFact {
            actual_changed_files: vec![
                "src/a.rs".into(),
                "src/other.rs".into(),
                "migrations/0001.sql".into(),
            ],
            diff_text: "+<<<<<<< HEAD\n+let token = \"sk-ant-1234567890abcdef\";\n".into(),
            target_files: vec![TargetFile {
                path: "src/a.rs".into(),
                mode: FileMode::Modify,
            }],
            forbidden_paths: vec!["migrations/".into()],
            strict_scope: true,
        };
        let report = validate_impl(&done, &fact);
        assert!(report.errors.iter().any(|e| e.contains("受保护路径")));
        assert!(report.errors.iter().any(|e| e.contains("超出本子任务声明")));
        assert!(report.errors.iter().any(|e| e.contains("冲突标记")));
        assert!(report.errors.iter().any(|e| e.contains("密钥")));
        // Secret value itself must never be echoed back.
        assert!(!report.format_feedback().contains("sk-ant-1234567890abcdef"));
        assert!(report.warnings.iter().any(|w| w.contains("未在 changed_files 中申报")));
        assert!(report.warnings.iter().any(|w| w.contains("实际未改动")));
    }

    #[test]
    fn validate_review_enforces_coverage_consistency_and_read_only() {
        let fact = ReviewFact {
            acceptance: vec!["单元测试通过".into(), "不修改旧表".into()],
            read_only: true,
            actual_changed_files: vec![],
        };

        let ok = ReviewContract {
            status: ReviewStatus::Pass,
            checks: vec![
                CriterionCheck {
                    criterion: "单元测试通过".into(),
                    passed: true,
                    evidence: "cargo test 12 passed".into(),
                },
                CriterionCheck {
                    criterion: "不修改旧表".into(),
                    passed: true,
                    evidence: "git diff 无迁移改动".into(),
                },
            ],
            feedback: String::new(),
            code_base: CodeBaseChoice::Default,
        };
        assert!(validate_review(&ok, &fact).is_ok());

        // Missing criterion + contradictory PASS with passed=false
        let bad = ReviewContract {
            status: ReviewStatus::Pass,
            checks: vec![CriterionCheck {
                criterion: "单元测试通过".into(),
                passed: false,
                evidence: "test_cycle failed".into(),
            }],
            feedback: String::new(),
            code_base: CodeBaseChoice::Default,
        };
        let report = validate_review(&bad, &fact);
        assert!(report.errors.iter().any(|e| e.contains("漏检验收条件")));
        assert!(report.errors.iter().any(|e| e.contains("自相矛盾")));

        // Read-only violation + missing feedback on FIX_CODE
        let fix = ReviewContract {
            status: ReviewStatus::FixCode,
            checks: ok.checks.clone(),
            feedback: String::new(),
            code_base: CodeBaseChoice::Default,
        };
        assert_eq!(fix.effective_code_base(), CodeBase::Keep);
        let dirty_fact = ReviewFact {
            actual_changed_files: vec!["src/a.rs".into()],
            ..fact
        };
        let report = validate_review(&fix, &dirty_fact);
        assert!(report.errors.iter().any(|e| e.contains("只读验收步骤")));
        assert!(report.errors.iter().any(|e| e.contains("feedback")));

        // Default code_base for REPLAN is Reset, unless explicitly overridden.
        let replan = ReviewContract {
            status: ReviewStatus::Replan,
            checks: ok.checks,
            feedback: "模块拆分不合理".into(),
            code_base: CodeBaseChoice::Default,
        };
        assert_eq!(replan.effective_code_base(), CodeBase::Reset);
    }
}
