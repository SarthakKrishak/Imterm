//! Local models through Ollama: is it installed, is it running, which models it has, and how to
//! point an agent at one. Everything goes to Ollama's API on this PC (127.0.0.1:11434); nothing
//! leaves the machine.
//!
//! Claude Code talks to Ollama's Anthropic-compatible API, Codex uses its built-in `--oss` mode,
//! and OpenCode gets an inline provider config, as in Ollama's integration docs
//! (docs.ollama.com/integrations).

use serde::Serialize;
use std::time::Duration;

const API: &str = "http://127.0.0.1:11434";

fn agent(secs: u64) -> ureq::Agent {
    ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(secs)))
        .user_agent(concat!("Termium/", env!("CARGO_PKG_VERSION")))
        .build()
        .into()
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct LocalModel {
    pub name: String,
    pub size: u64,
    pub family: Option<String>,
    pub params: Option<String>,
    pub quant: Option<String>,
    pub modified: Option<String>,
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub installed: bool,
    pub path: Option<String>,
    pub running: bool,
    pub version: Option<String>,
    pub models: Vec<LocalModel>,
}

pub fn exe() -> Option<std::path::PathBuf> {
    crate::profiles::find_in_path("ollama").or_else(|| {
        let p = std::path::PathBuf::from(crate::winenv::expand(r"%LOCALAPPDATA%\Programs\Ollama\ollama.exe"));
        p.is_file().then_some(p)
    })
}

fn get_json(path: &str) -> Option<serde_json::Value> {
    let mut r = agent(2).get(format!("{API}{path}")).call().ok()?;
    let body = r.body_mut().with_config().limit(8 * 1024 * 1024).read_to_string().ok()?;
    serde_json::from_str(&body).ok()
}

pub fn status() -> Status {
    let path = exe();
    let mut st = Status { installed: path.is_some(), path: path.map(|p| p.to_string_lossy().into_owned()), ..Default::default() };
    let Some(v) = get_json("/api/version") else { return st };
    st.running = true;
    // Running means installed, even when the command isn't on PATH yet.
    st.installed = true;
    st.version = v["version"].as_str().map(String::from);
    if let Some(tags) = get_json("/api/tags") {
        st.models = tags["models"]
            .as_array()
            .map(|a| {
                a.iter()
                    .filter_map(|m| {
                        let d = &m["details"];
                        Some(LocalModel {
                            name: m["name"].as_str()?.to_string(),
                            size: m["size"].as_u64().unwrap_or(0),
                            family: d["family"].as_str().map(String::from),
                            params: d["parameter_size"].as_str().map(String::from),
                            quant: d["quantization_level"].as_str().map(String::from),
                            modified: m["modified_at"].as_str().map(String::from),
                        })
                    })
                    .collect()
            })
            .unwrap_or_default();
        st.models.sort_by(|a, b| a.name.cmp(&b.name));
    }
    st
}

/// Start Ollama's background server if it's installed but not running.
pub fn start() -> Result<(), String> {
    let exe = exe().ok_or("Ollama isn't installed.")?;
    // The tray app starts the server and keeps it running; fall back to `ollama serve`.
    let app = exe.with_file_name("ollama app.exe");
    let mut cmd = if app.is_file() {
        std::process::Command::new(app)
    } else {
        let mut c = std::process::Command::new(&exe);
        c.arg("serve");
        c
    };
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        const DETACHED_PROCESS: u32 = 0x0000_0008;
        cmd.creation_flags(CREATE_NO_WINDOW | DETACHED_PROCESS);
    }
    cmd.spawn().map_err(|e| format!("Couldn't start Ollama: {e}"))?;
    Ok(())
}

pub fn valid_model(m: &str) -> bool {
    !m.is_empty() && m.len() < 200 && m.chars().all(|c| c.is_ascii_alphanumeric() || "/-_.:".contains(c))
}

/// Environment and extra arguments that run `agent_id` on the local model `model`.
pub fn launch_overrides(agent_id: &str, model: &str) -> Result<Option<(Vec<(String, String)>, String)>, String> {
    let m = model.trim();
    if !valid_model(m) {
        return Err("Pick a local model first (Settings → Models → Local models).".into());
    }
    if get_json("/api/version").is_none() {
        return Err("Ollama isn't running. Start it from Settings → Models → Local models.".into());
    }
    Ok(match agent_id {
        "claude" => Some((
            vec![
                ("ANTHROPIC_BASE_URL".into(), API.into()),
                ("ANTHROPIC_AUTH_TOKEN".into(), "ollama".into()),
                ("ANTHROPIC_API_KEY".into(), String::new()),
                ("ANTHROPIC_MODEL".into(), m.into()),
                ("ANTHROPIC_DEFAULT_SONNET_MODEL".into(), m.into()),
                ("ANTHROPIC_DEFAULT_OPUS_MODEL".into(), m.into()),
                ("ANTHROPIC_DEFAULT_HAIKU_MODEL".into(), m.into()),
            ],
            String::new(),
        )),
        "codex" => Some((vec![], format!("--oss -m {m}"))),
        "opencode" => {
            let cfg = serde_json::json!({
                "provider": { "ollama": {
                    "npm": "@ai-sdk/openai-compatible",
                    "name": "Ollama (local)",
                    "options": { "baseURL": format!("{API}/v1") },
                    "models": { m: { "name": m } }
                } },
                "model": format!("ollama/{m}")
            });
            Some((vec![("OPENCODE_CONFIG_CONTENT".into(), cfg.to_string())], String::new()))
        }
        _ => None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn model_names_are_checked() {
        assert!(valid_model("qwen3-coder:30b"));
        assert!(valid_model("hf.co/org/model:Q4_K_M"));
        assert!(!valid_model("x; rm -rf"));
        assert!(!valid_model(""));
    }
}
