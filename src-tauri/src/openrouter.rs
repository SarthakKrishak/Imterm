//! OpenRouter: validate the user's key, show credit usage, list models.
//! The key is read from Credential Manager here and only ever sent to openrouter.ai.

use serde::Serialize;
use std::time::Duration;

const API: &str = "https://openrouter.ai/api/v1";
pub const SECRET: &str = "openrouter";

fn agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(15)))
        .user_agent(concat!("Termium/", env!("CARGO_PKG_VERSION")))
        .build()
        .into()
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct KeyStatus {
    pub configured: bool,
    pub valid: bool,
    pub hint: Option<String>,
    pub label: Option<String>,
    pub usage: Option<f64>,
    pub limit: Option<f64>,
    pub is_free_tier: Option<bool>,
    pub error: Option<String>,
}

pub fn status() -> KeyStatus {
    let Some(key) = crate::secrets::get(SECRET) else {
        return KeyStatus::default();
    };
    let hint = crate::secrets::hint(SECRET);
    let res = agent().get(format!("{API}/key")).header("Authorization", format!("Bearer {key}")).call();
    match res {
        Ok(mut r) => {
            let body = r.body_mut().read_to_string().unwrap_or_default();
            let v: serde_json::Value = serde_json::from_str(&body).unwrap_or_default();
            let d = &v["data"];
            KeyStatus {
                configured: true,
                valid: true,
                hint,
                label: d["label"].as_str().map(String::from),
                usage: d["usage"].as_f64(),
                limit: d["limit"].as_f64(),
                is_free_tier: d["is_free_tier"].as_bool(),
                error: None,
            }
        }
        Err(ureq::Error::StatusCode(401)) | Err(ureq::Error::StatusCode(403)) => KeyStatus {
            configured: true,
            hint,
            error: Some("OpenRouter rejected this key.".into()),
            ..Default::default()
        },
        Err(e) => KeyStatus {
            configured: true,
            hint,
            error: Some(format!("Couldn't reach OpenRouter: {e}")),
            ..Default::default()
        },
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Model {
    pub id: String,
    pub name: String,
    pub context: Option<u64>,
    /// USD per million input / output tokens
    pub prompt_price: Option<f64>,
    pub completion_price: Option<f64>,
}

pub fn models() -> Result<Vec<Model>, String> {
    let mut r = agent().get(format!("{API}/models")).call().map_err(|e| format!("Couldn't load models: {e}"))?;
    let body = r.body_mut().with_config().limit(32 * 1024 * 1024).read_to_string().map_err(|e| e.to_string())?;
    let v: serde_json::Value = serde_json::from_str(&body).map_err(|e| e.to_string())?;
    let per_m = |x: &serde_json::Value| x.as_str().and_then(|s| s.parse::<f64>().ok()).map(|p| p * 1_000_000.0);
    let mut out: Vec<Model> = v["data"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|m| {
                    Some(Model {
                        id: m["id"].as_str()?.to_string(),
                        name: m["name"].as_str().unwrap_or("").to_string(),
                        context: m["context_length"].as_u64(),
                        prompt_price: per_m(&m["pricing"]["prompt"]),
                        completion_price: per_m(&m["pricing"]["completion"]),
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    out.sort_by(|a, b| a.id.cmp(&b.id));
    Ok(out)
}

/// Env vars + extra CLI args that route an agent through OpenRouter.
/// Returns None for agents that can't use OpenRouter.
pub fn launch_overrides(agent_id: &str, model: &str) -> Result<Option<(Vec<(String, String)>, String)>, String> {
    let key = crate::secrets::get(SECRET).ok_or("Add your OpenRouter key in Settings → Models first.")?;
    let m = model.trim();
    // Model slugs are like "anthropic/claude-sonnet-4.5"; keep them shell-safe.
    if m.is_empty() || !m.chars().all(|c| c.is_ascii_alphanumeric() || "/-_.:".contains(c)) {
        return Err("Pick a valid OpenRouter model first.".into());
    }
    Ok(match agent_id {
        // https://openrouter.ai/docs/guides/coding-agents/claude-code-integration
        "claude" => Some((
            vec![
                ("ANTHROPIC_BASE_URL".into(), "https://openrouter.ai/api".into()),
                ("ANTHROPIC_AUTH_TOKEN".into(), key),
                ("ANTHROPIC_API_KEY".into(), String::new()),
                ("ANTHROPIC_MODEL".into(), m.into()),
                ("ANTHROPIC_DEFAULT_SONNET_MODEL".into(), m.into()),
                ("ANTHROPIC_DEFAULT_OPUS_MODEL".into(), m.into()),
                ("ANTHROPIC_DEFAULT_HAIKU_MODEL".into(), m.into()),
            ],
            String::new(),
        )),
        // https://openrouter.ai/docs/guides/coding-agents/codex-cli  (values that aren't valid
        // TOML are taken as strings by `codex -c`, so no inner quotes are needed)
        "codex" => Some((
            vec![("OPENROUTER_API_KEY".into(), key)],
            format!(
                "-c model_provider=openrouter -c model_providers.openrouter.name=OpenRouter -c model_providers.openrouter.base_url=https://openrouter.ai/api/v1 -c model_providers.openrouter.env_key=OPENROUTER_API_KEY -c model_providers.openrouter.wire_api=responses -m {m}"
            ),
        )),
        // https://openrouter.ai/docs/cookbook/coding-agents/opencode-integration
        "opencode" => Some((vec![("OPENROUTER_API_KEY".into(), key)], format!("-m openrouter/{m}"))),
        _ => None,
    })
}
