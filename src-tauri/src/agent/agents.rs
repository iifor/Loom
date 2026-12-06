use crate::agent::env::EnvDiscovery;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

#[derive(Deserialize)]
struct Agent {
    id: String,
    name: String,
    commands: Vec<String>,
    requires: Vec<String>,
    unsupported: Vec<String>,
}

#[derive(Serialize)]
pub struct InstalledAgent {
    worker: bool,
    session: bool,
    #[serde(rename = "configuredModel")]
    configured_model: Option<String>,
    id: String,
    name: String,
    path: PathBuf,
}

fn json_settings(path: &Path) -> serde_json::Value {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|raw| serde_json::from_str(raw.trim_start_matches('\u{feff}')).ok())
        .unwrap_or_default()
}

fn model_name(value: &str) -> Option<String> {
    let name = value.trim();
    (!name.is_empty() && name.len() <= 256 && !name.chars().any(char::is_control))
        .then(|| name.to_owned())
}

fn configured_model(
    agent: &str,
    home: &Path,
    env: impl Fn(&str) -> Option<String>,
) -> Option<String> {
    match agent {
        "claude" => {
            let dir = env("CLAUDE_CONFIG_DIR")
                .map(PathBuf::from)
                .unwrap_or_else(|| home.join(".claude"));
            let settings = json_settings(&dir.join("settings.json"));
            let configured_env = |key: &str| {
                env(key)
                    .as_deref()
                    .and_then(model_name)
                    .or_else(|| settings["env"][key].as_str().and_then(model_name))
            };
            configured_env("ANTHROPIC_MODEL")
                .or_else(|| settings["model"].as_str().and_then(model_name))
                .or_else(|| configured_env("ANTHROPIC_DEFAULT_MODEL"))
        }
        "codex" => {
            let dir = env("CODEX_HOME")
                .map(PathBuf::from)
                .unwrap_or_else(|| home.join(".codex"));
            let config = std::fs::read_to_string(dir.join("config.toml")).ok()?;
            let parsed = config
                .trim_start_matches('\u{feff}')
                .parse::<toml::Value>()
                .ok()?;
            let profile_model = parsed
                .get("profile")
                .and_then(toml::Value::as_str)
                .and_then(|name| parsed.get("profiles")?.get(name)?.get("model")?.as_str())
                .and_then(model_name);
            profile_model.or_else(|| parsed.get("model")?.as_str().and_then(model_name))
        }
        "antigravity" => json_settings(&home.join(".gemini/antigravity-cli/settings.json"))
            ["model"]
            .as_str()
            .and_then(model_name),
        _ => None,
    }
}

fn detect(
    catalog: Vec<Agent>,
    runtime: &str,
    find: impl Fn(&str) -> Option<PathBuf>,
) -> Vec<InstalledAgent> {
    let home = dirs::home_dir();
    catalog
        .into_iter()
        .filter_map(|agent| {
            if agent.unsupported.iter().any(|os| os == runtime)
                || !agent.requires.iter().all(|cmd| find(cmd).is_some())
            {
                return None;
            }
            let path = agent.commands.iter().find_map(|cmd| find(cmd))?;
            Some(InstalledAgent {
                configured_model: home.as_deref().and_then(|dir| {
                    configured_model(&agent.id, dir, crate::agent::env::fresh_var)
                }),
                worker: crate::agent::providers::command(&agent.id).is_some(),
                session: crate::agent::providers::command(&agent.id).is_some(),
                id: agent.id,
                name: agent.name,
                path,
            })
        })
        .collect()
}

#[tauri::command]
pub async fn detect_agents(force: Option<bool>) -> Result<Vec<InstalledAgent>, &'static str> {
    let catalog = serde_json::from_str(include_str!("catalog.json"))
        .map_err(|_| "无法读取内置 Agent 清单")?;
    let env = if force.unwrap_or(false) {
        EnvDiscovery::refresh().await
    } else {
        EnvDiscovery::discover().await
    };
    let runtime = if cfg!(windows) {
        "win32"
    } else if cfg!(target_os = "linux") && std::env::var_os("WSL_DISTRO_NAME").is_some() {
        "wsl"
    } else {
        std::env::consts::OS
    };
    Ok(detect(catalog, runtime, |cmd| env.find(cmd)))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ids(runtime: &str, commands: &[&str]) -> Vec<String> {
        let catalog = serde_json::from_str(include_str!("catalog.json")).unwrap();
        detect(catalog, runtime, |cmd| {
            commands.contains(&cmd).then(|| PathBuf::from(cmd))
        })
        .into_iter()
        .map(|agent| agent.id)
        .collect()
    }

    #[test]
    fn catalog_respects_aliases_and_prerequisites() {
        assert_eq!(ids("linux", &["cbc", "dst"]), ["codebuddy"]);
        assert_eq!(ids("linux", &["dst", "dsh"]), ["dsh"]);
        assert!(ids("linux", &[]).is_empty());
    }

    #[test]
    fn preview_uses_the_configured_model_for_each_cli() {
        let tmp = tempfile::tempdir().unwrap();
        let home = tmp.path();
        let settings = [
            (
                ".claude/settings.json",
                r#"{"model":"sonnet","env":{"ANTHROPIC_MODEL":"custom-sonnet"}}"#,
            ),
            (
                "codex-home/config.toml",
                "model = 'dev-model'\n[profiles.other]\nmodel = 'other'",
            ),
            (
                ".gemini/antigravity-cli/settings.json",
                r#"{"model":"Gemini Pro (High)"}"#,
            ),
        ];
        for (filename, contents) in settings {
            let path = home.join(filename);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, contents).unwrap();
        }
        let env = |key: &str| {
            (key == "CODEX_HOME").then(|| home.join("codex-home").to_str().unwrap().to_owned())
        };
        assert_eq!(
            configured_model("codex", home, env).as_deref(),
            Some("dev-model")
        );
        assert_eq!(
            configured_model("claude", home, env).as_deref(),
            Some("custom-sonnet")
        );
        assert_eq!(
            configured_model("antigravity", home, env).as_deref(),
            Some("Gemini Pro (High)")
        );
        std::fs::write(home.join(".claude/settings.json"), "{}").unwrap();
        assert_eq!(configured_model("claude", home, env), None);
        assert_eq!(configured_model("codex", home, |_| None), None);

        // UTF-8 BOM and active Codex profile should be parsed cleanly.
        std::fs::write(
            home.join("codex-home/config.toml"),
            "\u{feff}profile = 'work'\nmodel = 'fallback'\n[profiles.work]\nmodel = 'profile-model'\n",
        )
        .unwrap();
        assert_eq!(
            configured_model("codex", home, env).as_deref(),
            Some("profile-model")
        );
        std::fs::write(
            home.join(".claude/settings.json"),
            "\u{feff}{\"model\":\"bom-sonnet\"}",
        )
        .unwrap();
        assert_eq!(
            configured_model("claude", home, env).as_deref(),
            Some("bom-sonnet")
        );
    }
}
