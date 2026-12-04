use crate::agent::{env::EnvDiscovery, providers};
use serde::Serialize;
use serde_json::Value;
use std::time::Duration;
use tokio::process::Command;

#[derive(Serialize, Debug, PartialEq)]
pub struct ModelOption {
    id: String,
    name: String,
    // Levels this model accepts; empty means the CLI's own list applies.
    efforts: Vec<String>,
    #[serde(rename = "defaultEffort")]
    default_effort: Option<String>,
}

#[derive(Serialize)]
pub struct AgentModels {
    models: Vec<ModelOption>,
    efforts: Vec<String>,
}

// Claude and Antigravity document the same effort flag values; Codex reports them per model.
const CLI_EFFORTS: [&str; 5] = ["low", "medium", "high", "xhigh", "max"];

fn option(id: &str, name: &str) -> ModelOption {
    ModelOption {
        id: id.into(),
        name: name.into(),
        efforts: vec![],
        default_effort: None,
    }
}

// `codex debug models` prints `{"models": [...]}`, the catalog the Codex picker uses; hidden entries stay hidden here too.
fn parse_codex(json: &str) -> Option<Vec<ModelOption>> {
    let value: Value = serde_json::from_str(json).ok()?;
    let list = value.get("models").unwrap_or(&value).as_array()?;
    Some(
        list.iter()
            .filter(|m| m["visibility"].as_str() != Some("hide"))
            .filter_map(|m| {
                let id = m["slug"].as_str()?;
                let efforts = m["supported_reasoning_levels"]
                    .as_array()
                    .map(|levels| {
                        levels
                            .iter()
                            .filter_map(|l| l["effort"].as_str().or_else(|| l.as_str()))
                            .filter(|e| providers::EFFORTS.contains(e))
                            .map(str::to_owned)
                            .collect()
                    })
                    .unwrap_or_default();
                Some(ModelOption {
                    id: id.into(),
                    name: m["display_name"].as_str().unwrap_or(id).into(),
                    efforts,
                    default_effort: m["default_reasoning_level"].as_str().map(str::to_owned),
                })
            })
            .collect(),
    )
}

// `agy models` prints one `id<TAB>name` row per model after a progress line.
fn parse_agy(text: &str) -> Vec<ModelOption> {
    text.lines()
        .filter_map(|line| line.split_once('\t'))
        .map(|(id, name)| option(id.trim(), name.trim()))
        .filter(|m| !m.id.is_empty())
        .collect()
}

async fn run(program: &std::path::Path, path: &std::ffi::OsStr, args: &[&str]) -> Option<String> {
    let output = tokio::time::timeout(
        Duration::from_secs(30),
        Command::new(program)
            .args(args)
            .env("PATH", path)
            .kill_on_drop(true)
            .output(),
    )
    .await
    .ok()?
    .ok()?;
    output
        .status
        .success()
        .then(|| String::from_utf8_lossy(&output.stdout).into_owned())
}

#[tauri::command]
pub async fn list_agent_models(agent: String) -> Result<AgentModels, &'static str> {
    let efforts = CLI_EFFORTS.iter().map(|e| e.to_string()).collect();
    let models = match agent.as_str() {
        // Claude has no listing command; its help documents these aliases for the latest models.
        "claude" => vec![option("opus", "Opus"), option("sonnet", "Sonnet")],
        "codex" | "antigravity" => {
            let env = EnvDiscovery::discover().await;
            let program = env
                .find(providers::command(&agent).ok_or("未知的 Agent")?)
                .ok_or("未找到该 Agent 的本机 CLI")?;
            let path = env.path();
            if agent == "codex" {
                let json = run(&program, &path, &["debug", "models"])
                    .await
                    .ok_or("无法读取 Codex 模型列表")?;
                parse_codex(&json).ok_or("Codex 模型列表格式无法识别")?
            } else {
                parse_agy(
                    &run(&program, &path, &["models"])
                        .await
                        .ok_or("无法读取 Antigravity 模型列表")?,
                )
            }
        }
        _ => return Err("未知的 Agent"),
    };
    Ok(AgentModels { models, efforts })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn codex_catalog_keeps_listed_models_and_their_effort_levels() {
        // The shape `codex debug models` prints: an object wrapping the model array.
        let json = r#"{"models":[
            {"slug":"gpt-a","display_name":"GPT A","visibility":"list","default_reasoning_level":"medium",
             "supported_reasoning_levels":[{"effort":"low","description":"Fast"},{"effort":"medium"},{"effort":"bogus"}]},
            {"slug":"gpt-hidden","display_name":"Hidden","visibility":"hide"},
            {"display_name":"no slug"}
        ]}"#;
        let expected = vec![ModelOption {
            id: "gpt-a".into(),
            name: "GPT A".into(),
            efforts: vec!["low".into(), "medium".into()],
            default_effort: Some("medium".into()),
        }];
        assert_eq!(parse_codex(json).unwrap(), expected);
        let bare = json
            .trim_start_matches(r#"{"models":"#)
            .trim_end_matches('}');
        assert_eq!(parse_codex(bare).unwrap(), expected);
        assert!(parse_codex("not json").is_none());
        assert!(parse_codex(r#"{"other":1}"#).is_none());
    }

    #[tokio::test]
    #[ignore = "requires a locally installed Codex CLI"]
    async fn parses_the_installed_codex_catalog() {
        let env = EnvDiscovery::discover().await;
        let codex = env.find("codex").unwrap();
        let json = run(&codex, &env.path(), &["debug", "models"])
            .await
            .unwrap();
        let models = parse_codex(&json).expect("catalog shape changed");
        assert!(!models.is_empty());
        assert!(models.iter().all(|m| !m.efforts.is_empty()));
    }

    #[test]
    fn agy_listing_skips_the_progress_line() {
        let text = "Fetching available models...\ngem-a\tGem A (High)\n\t\ngem-b\tGem B\n";
        assert_eq!(
            parse_agy(text),
            vec![option("gem-a", "Gem A (High)"), option("gem-b", "Gem B")]
        );
    }

    #[test]
    fn tuning_rejects_values_that_could_reach_the_command_line_as_flags() {
        assert!(providers::Tuning::new(Some("--dangerously".into()), None).is_err());
        assert!(providers::Tuning::new(Some("a\"b".into()), None).is_err());
        assert!(providers::Tuning::new(None, Some("extreme".into())).is_err());
        let ok =
            providers::Tuning::new(Some(" claude-opus-5-5 ".into()), Some("high".into())).unwrap();
        assert_eq!(ok.model.as_deref(), Some("claude-opus-5-5"));
        assert_eq!(
            ok.codex_args(),
            [
                "-c",
                "model=\"claude-opus-5-5\"",
                "-c",
                "model_reasoning_effort=\"high\""
            ]
        );
    }
}
