//! How much of the user's Claude or ChatGPT (Codex) plan is left, for the status bar.
//!
//! The numbers come from the same place the agents' own usage screens get them, so they
//! match what `/usage` shows rather than being estimated from token counts:
//!   Claude Code: GET api.anthropic.com/api/oauth/usage with the sign-in Claude Code keeps in
//!                ~/.claude/.credentials.json (or CLAUDE_CONFIG_DIR). Sent only to Anthropic.
//!   Codex:       GET chatgpt.com/backend-api/wham/usage with the sign-in in ~/.codex/auth.json
//!                (or CODEX_HOME). Sent only to OpenAI. If that fails, the `rate_limits` Codex
//!                writes into its session logs after every reply are used instead.
//! Termium never refreshes either sign-in itself: refresh tokens rotate, and refreshing here
//! would sign the agent out. When a sign-in has expired, the agent refreshes it on its next run.

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::LazyLock;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PlanWindow {
    pub key: String,
    pub label: String,
    /// 0–100.
    pub used_percent: f64,
    /// Unix ms.
    pub resets_at: Option<u64>,
    pub window_minutes: Option<u64>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Extra {
    pub enabled: bool,
    pub used_percent: Option<f64>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct PlanUsage {
    pub provider: String,
    pub signed_in: bool,
    /// "Pro", "Max 20x", "Plus", …
    pub plan: Option<String>,
    pub windows: Vec<PlanWindow>,
    pub extra: Option<Extra>,
    /// "live" (the provider's usage API) or "log" (Codex session logs).
    pub source: String,
    /// When these numbers were true (unix ms).
    pub updated_at: u64,
    pub error: Option<String>,
    /// The provider asked not to be asked again before this (unix ms).
    #[serde(skip)]
    retry_at: Option<u64>,
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

fn http() -> ureq::Agent {
    ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(12)))
        // Refusals are read too: "too many requests" says when to ask again.
        .http_status_as_error(false)
        .user_agent(concat!("Termium/", env!("CARGO_PKG_VERSION")))
        .build()
        .into()
}

/// A usage check that gave no numbers: what to tell the user, and when to ask again (unix ms) if
/// the provider said.
struct Refused {
    text: String,
    retry_at: Option<u64>,
}

/// Ask a usage API, as JSON.
fn ask(provider: &str, url: &str, headers: &[(&str, &str)]) -> Result<serde_json::Value, Refused> {
    let mut req = http().get(url).header("Accept", "application/json");
    for (k, v) in headers {
        req = req.header(*k, *v);
    }
    let mut r = req.call().map_err(|e| Refused { text: format!("Couldn't reach {provider}: {e}"), retry_at: None })?;
    let status = r.status().as_u16();
    if (200..300).contains(&status) {
        let body = r.body_mut().read_to_string().unwrap_or_default();
        return serde_json::from_str(&body).map_err(|_| Refused { text: format!("{provider} sent a usage reply Termium couldn't read."), retry_at: None });
    }
    let after = r.headers().get("retry-after").and_then(|v| v.to_str().ok()).and_then(|v| v.trim().parse::<u64>().ok());
    Err(refusal(provider, status, after, now_ms()))
}

const MIN_BACKOFF_S: u64 = 120;
const MAX_BACKOFF_S: u64 = 30 * 60;

fn refusal(provider: &str, status: u16, retry_after_s: Option<u64>, now: u64) -> Refused {
    let wait = |s: u64| Some(now + s.clamp(MIN_BACKOFF_S, MAX_BACKOFF_S) * 1000);
    match status {
        401 | 403 => Refused { text: format!("{provider} sign-in has expired. Run {provider} once to refresh it."), retry_at: None },
        429 => Refused { text: format!("{provider} limits how often usage can be checked. Termium will ask again in a few minutes."), retry_at: wait(retry_after_s.unwrap_or(0)) },
        n => Refused { text: format!("{provider} usage check failed (HTTP {n})."), retry_at: if n >= 500 { wait(0) } else { None } },
    }
}

/// Seconds or milliseconds since the epoch, or an RFC 3339 time, as unix ms.
fn time_ms(v: &serde_json::Value) -> Option<u64> {
    if let Some(n) = v.as_f64() {
        if n <= 0.0 { return None; }
        return Some(if n < 1e12 { (n * 1000.0) as u64 } else { n as u64 });
    }
    parse_rfc3339_ms(v.as_str()?)
}

/// "2026-12-21T14:30:00.123456+00:00" → unix ms. Enough of RFC 3339 for API timestamps.
fn parse_rfc3339_ms(s: &str) -> Option<u64> {
    let b = s.as_bytes();
    let num = |r: std::ops::Range<usize>| s.get(r).and_then(|t| t.parse::<i64>().ok());
    let (y, mo, d) = (num(0..4)?, num(5..7)?, num(8..10)?);
    let (h, mi, se) = (num(11..13)?, num(14..16)?, num(17..19)?);
    if !(1..=12).contains(&mo) || !(1..=31).contains(&d) { return None; }
    let mut i = 19;
    let mut frac = 0i64;
    if b.get(i) == Some(&b'.') {
        i += 1;
        let start = i;
        while i < b.len() && b[i].is_ascii_digit() { i += 1; }
        let digits = &s[start..i];
        frac = format!("{:0<3}", &digits[..digits.len().min(3)]).parse().ok()?;
    }
    let offset = match b.get(i) {
        None | Some(b'Z') | Some(b'z') => 0,
        Some(&c @ (b'+' | b'-')) => {
            let sign = if c == b'+' { 1 } else { -1 };
            sign * (num(i + 1..i + 3)? * 3600 + num(i + 4..i + 6)? * 60)
        }
        _ => return None,
    };
    // Days since 1970-01-01 (Howard Hinnant's days_from_civil).
    let y2 = if mo <= 2 { y - 1 } else { y };
    let era = y2.div_euclid(400);
    let yoe = y2 - era * 400;
    let doy = (153 * ((mo + 9) % 12) + 2) / 5 + d - 1;
    let days = era * 146_097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719_468;
    u64::try_from((days * 86_400 + h * 3600 + mi * 60 + se - offset) * 1000 + frac).ok()
}

fn title(s: &str) -> String {
    let mut c = s.chars();
    c.next().map_or_else(String::new, |f| f.to_uppercase().collect::<String>() + c.as_str())
}

// ── Claude ──────────────────────────────────────────────────────────────────

/// Claude's own /usage labels, in its order.
const CLAUDE_WINDOWS: &[(&str, &str, u64)] = &[
    ("five_hour", "Current session", 300),
    ("seven_day", "Current week (all models)", 10_080),
    ("seven_day_opus", "Current week (Opus)", 10_080),
    ("seven_day_sonnet", "Current week (Sonnet)", 10_080),
];

fn claude_plan_name(subscription: Option<&str>, tier: Option<&str>) -> Option<String> {
    let sub = subscription?.to_lowercase();
    let tier = tier.unwrap_or_default().to_lowercase();
    Some(match sub.as_str() {
        "max" if tier.contains("20x") => "Max 20x".into(),
        "max" if tier.contains("5x") => "Max 5x".into(),
        _ => title(&sub),
    })
}

fn parse_claude(v: &serde_json::Value) -> (Vec<PlanWindow>, Option<Extra>) {
    let window = |key: &str, label: String, minutes: u64| {
        let w = &v[key];
        Some(PlanWindow {
            key: key.into(),
            label,
            used_percent: w["utilization"].as_f64()?.clamp(0.0, 100.0),
            resets_at: time_ms(&w["resets_at"]),
            window_minutes: Some(minutes),
        })
    };
    let mut windows: Vec<PlanWindow> = CLAUDE_WINDOWS.iter().filter_map(|(key, label, minutes)| window(key, (*label).into(), *minutes)).collect();
    // Weekly limits for models newer than this list: "seven_day_<model>". Apps connected to the
    // account have one too, which Claude Code doesn't count against.
    for key in v.as_object().into_iter().flat_map(|o| o.keys()) {
        let known = CLAUDE_WINDOWS.iter().any(|(k, ..)| k == key) || key == "seven_day_oauth_apps";
        if let (false, Some(name)) = (known, key.strip_prefix("seven_day_")) {
            windows.extend(window(key, format!("Current week ({})", title(&name.replace('_', " "))), 10_080));
        }
    }
    let e = &v["extra_usage"];
    let extra = e.is_object().then(|| Extra {
        enabled: e["is_enabled"].as_bool().unwrap_or(false),
        used_percent: e["utilization"].as_f64(),
    });
    (windows, extra)
}

fn claude() -> PlanUsage {
    let mut out = PlanUsage { provider: "claude".into(), source: "live".into(), ..Default::default() };
    let Some(file) = crate::agentusage::claude_home().map(|h| h.join(".credentials.json")) else { return out };
    let Some(creds) = fs::read_to_string(&file).ok().and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok()) else {
        out.error = Some("Not signed in to Claude Code.".into());
        return out;
    };
    let o = &creds["claudeAiOauth"];
    let Some(token) = o["accessToken"].as_str().filter(|t| !t.is_empty()) else {
        out.error = Some("Claude Code isn't signed in with a Claude plan.".into());
        return out;
    };
    out.signed_in = true;
    out.plan = claude_plan_name(o["subscriptionType"].as_str(), o["rateLimitTier"].as_str());
    if o["expiresAt"].as_u64().is_some_and(|t| t <= now_ms()) {
        out.error = Some("Claude Code's sign-in has expired. Run Claude Code once to refresh it.".into());
        return out;
    }
    match ask("Claude", "https://api.anthropic.com/api/oauth/usage", &[("Authorization", &format!("Bearer {token}")), ("anthropic-beta", "oauth-2025-04-20")]) {
        Ok(v) => {
            (out.windows, out.extra) = parse_claude(&v);
            out.updated_at = now_ms();
            if out.windows.is_empty() {
                out.error = Some("Claude didn't report any plan limits.".into());
            }
        }
        Err(e) => (out.error, out.retry_at) = (Some(e.text), e.retry_at),
    }
    out
}

// ── Codex ───────────────────────────────────────────────────────────────────

fn codex_home() -> Option<PathBuf> {
    match std::env::var_os("CODEX_HOME") {
        Some(d) if !d.is_empty() => Some(PathBuf::from(d)),
        _ => dirs::home_dir().map(|h| h.join(".codex")),
    }
}

fn codex_label(key: &str, minutes: Option<u64>) -> String {
    match minutes {
        Some(300) => "5-hour limit".into(),
        Some(10_080) => "Weekly limit".into(),
        Some(m) if m % 1440 == 0 => format!("{}-day limit", m / 1440),
        Some(m) if m % 60 == 0 => format!("{}-hour limit", m / 60),
        Some(m) => format!("{m}-minute limit"),
        None if key == "primary" => "Short-term limit".into(),
        None => "Weekly limit".into(),
    }
}

/// A window from the usage API (`primary_window`) or a session log (`primary`).
/// `at` is when the numbers were taken, for relative reset times.
fn codex_window(key: &str, w: &serde_json::Value, at: u64) -> Option<PlanWindow> {
    let used = w["used_percent"].as_f64()?;
    let minutes = w["window_minutes"].as_u64().or_else(|| w["limit_window_seconds"].as_u64().map(|s| s / 60));
    let resets_at = time_ms(&w["resets_at"]).or_else(|| time_ms(&w["reset_at"])).or_else(|| {
        w["reset_after_seconds"].as_f64().or_else(|| w["resets_in_seconds"].as_f64()).map(|s| at + (s * 1000.0) as u64)
    });
    Some(PlanWindow { key: key.into(), label: codex_label(key, minutes), used_percent: used.clamp(0.0, 100.0), resets_at, window_minutes: minutes })
}

fn parse_codex_live(v: &serde_json::Value, at: u64) -> (Option<String>, Vec<PlanWindow>) {
    let rl = &v["rate_limit"];
    let windows = [("primary", &rl["primary_window"]), ("secondary", &rl["secondary_window"])]
        .into_iter()
        .filter_map(|(k, w)| codex_window(k, w, at))
        .collect();
    (v["plan_type"].as_str().map(title), windows)
}

/// A window whose reset time has passed has started over: nothing of it is used.
fn roll_over(windows: &mut [PlanWindow], now: u64) {
    for w in windows {
        if w.resets_at.is_some_and(|t| t <= now) {
            w.used_percent = 0.0;
            w.resets_at = None; // the new window's reset isn't known until the agent's next reply
        }
    }
}

/// The latest `rate_limits` Codex wrote into a session log, and when.
fn codex_from_logs(home: &Path) -> Option<(Option<String>, Vec<PlanWindow>, u64)> {
    let root = home.join("sessions");
    let sorted = |p: &Path| -> Vec<PathBuf> {
        let mut v: Vec<PathBuf> = fs::read_dir(p).into_iter().flatten().flatten().map(|e| e.path()).collect();
        v.sort();
        v.reverse();
        v
    };
    // Newest day folders first; within a day, newest-written logs first.
    let mut files = vec![];
    'days: for year in sorted(&root) {
        for month in sorted(&year) {
            for day in sorted(&month) {
                files.extend(
                    sorted(&day)
                        .into_iter()
                        .filter(|f| is_codex_log(f))
                        .map(|f| (fs::metadata(&f).and_then(|m| m.modified()).ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64), f)),
                );
                if files.len() >= 8 { break 'days; }
            }
        }
    }
    files.sort_by_key(|f| std::cmp::Reverse(f.0));
    for (_, f) in files.into_iter().take(8) {
        if let Some(found) = codex_log_tail(&f) {
            return Some(found);
        }
    }
    None
}

/// Codex session logs: `rollout-*.jsonl`, or `rollout-*.jsonl.zst` in newer Codex versions.
pub(crate) fn is_codex_log(f: &Path) -> bool {
    let name = f.file_name().and_then(|n| n.to_str()).unwrap_or_default();
    name.ends_with(".jsonl") || name.ends_with(".jsonl.zst")
}

pub(crate) fn is_zst(f: &Path) -> bool {
    f.extension().is_some_and(|x| x == "zst")
}

/// The last megabyte or so of a session log, decompressed if it's zstd.
pub(crate) fn codex_log_text(file: &Path) -> Option<String> {
    const TAIL: u64 = 1024 * 1024;
    let mut f = fs::File::open(file).ok()?;
    if is_zst(file) {
        // A log is a run of zstd frames; the last may still be being written. Keep what decodes.
        let mut reader = std::io::BufReader::new(f);
        let mut out = Vec::new();
        while let Ok(mut frame) = ruzstd::decoding::StreamingDecoder::new(&mut reader) {
            let before = out.len();
            if frame.read_to_end(&mut out).is_err() || out.len() == before || out.len() > 64 * 1024 * 1024 {
                break;
            }
        }
        let start = out.len().saturating_sub(TAIL as usize);
        return Some(String::from_utf8_lossy(&out[start..]).into_owned());
    }
    let len = f.metadata().ok()?.len();
    f.seek(SeekFrom::Start(len.saturating_sub(TAIL))).ok()?;
    let mut buf = Vec::new();
    f.read_to_end(&mut buf).ok()?;
    Some(String::from_utf8_lossy(&buf).into_owned())
}

fn codex_log_tail(file: &Path) -> Option<(Option<String>, Vec<PlanWindow>, u64)> {
    let text = codex_log_text(file)?;
    for line in text.lines().rev().filter(|l| l.contains("\"rate_limits\"")) {
        let Ok(v) = serde_json::from_str::<serde_json::Value>(line) else { continue };
        let rl = &v["payload"]["rate_limits"];
        let at = time_ms(&v["timestamp"]).unwrap_or(0);
        let windows: Vec<PlanWindow> = [("primary", &rl["primary"]), ("secondary", &rl["secondary"])]
            .into_iter()
            .filter_map(|(k, w)| codex_window(k, w, at))
            .collect();
        if !windows.is_empty() {
            return Some((rl["plan_type"].as_str().map(title), windows, at));
        }
    }
    None
}

fn codex() -> PlanUsage {
    let mut out = PlanUsage { provider: "codex".into(), source: "live".into(), ..Default::default() };
    let Some(home) = codex_home() else { return out };
    let auth = fs::read_to_string(home.join("auth.json")).ok().and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok());
    let tokens = auth.as_ref().map(|a| &a["tokens"]);
    let token = tokens.and_then(|t| t["access_token"].as_str()).filter(|t| !t.is_empty());
    let account = tokens.and_then(|t| t["account_id"].as_str());
    let mut live_error = None;
    if let Some(token) = token {
        out.signed_in = true;
        let bearer = format!("Bearer {token}");
        let mut headers = vec![("Authorization", bearer.as_str())];
        if let Some(a) = account {
            headers.push(("ChatGPT-Account-Id", a));
        }
        match ask("Codex", "https://chatgpt.com/backend-api/wham/usage", &headers) {
            Ok(v) => {
                let at = now_ms();
                let (plan, windows) = parse_codex_live(&v, at);
                if !windows.is_empty() {
                    out.plan = plan;
                    out.windows = windows;
                    out.updated_at = at;
                    return out;
                }
                live_error = Some("ChatGPT sent a usage reply Termium couldn't read.".to_string());
            }
            Err(e) => (live_error, out.retry_at) = (Some(e.text), e.retry_at),
        }
    } else if auth.as_ref().is_some_and(|a| a["OPENAI_API_KEY"].as_str().is_some_and(|k| !k.is_empty())) {
        out.signed_in = true;
        out.error = Some("Codex is using an API key, which is billed per token and has no plan limit.".into());
        return out;
    }
    // Fall back to what Codex last wrote down.
    match codex_from_logs(&home) {
        Some((plan, mut windows, at)) => {
            out.signed_in = true;
            roll_over(&mut windows, now_ms());
            out.plan = plan;
            out.windows = windows;
            out.updated_at = at;
            out.source = "log".into();
            out.error = live_error.map(|e| format!("{e} Showing what Codex recorded after its last reply."));
        }
        None => {
            out.error = Some(live_error.unwrap_or_else(|| "Not signed in to Codex with a ChatGPT plan.".into()));
        }
    }
    out
}

// ── Cache ───────────────────────────────────────────────────────────────────

/// Last answer per provider, and the last answer that had numbers in it.
struct Cached {
    at: u64,
    usage: PlanUsage,
    good: Option<PlanUsage>,
}

static CACHE: LazyLock<Mutex<HashMap<String, Cached>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

/// The last real numbers, kept on disk (percentages and times only) so that starting Termium
/// while the provider refuses to answer still shows them, with their age. `account` ties them to
/// the sign-in they belong to.
#[derive(Serialize, Deserialize)]
struct Saved {
    account: String,
    usage: PlanUsage,
}

const SAVED_MAX_AGE_MS: u64 = 7 * 86_400_000;

fn saved_path(provider: &str) -> PathBuf {
    crate::system::config_dir().join(format!("plan-{provider}.json"))
}

fn load_saved(path: &Path, account: &str, now: u64) -> Option<PlanUsage> {
    let s: Saved = serde_json::from_str(&fs::read_to_string(path).ok()?).ok()?;
    (s.account == account && now.saturating_sub(s.usage.updated_at) < SAVED_MAX_AGE_MS).then_some(s.usage)
}

/// Drop what's known about a provider (its account was switched): the next ask goes to the API.
pub fn forget(provider: &str) {
    CACHE.lock().remove(provider);
    let _ = fs::remove_file(saved_path(provider));
}

/// The plan usage for "claude" or "codex". Asked at most every 45 s (15 s when `force`d,
/// e.g. the menu was opened), and not at all while the provider said to wait, so the usage
/// endpoints aren't hammered.
pub fn plan_usage(provider: &str, force: bool) -> Option<PlanUsage> {
    let min_age = if force { 15_000 } else { 45_000 };
    let first = {
        let cache = CACHE.lock();
        if let Some(c) = cache.get(provider) {
            let now = now_ms();
            if now.saturating_sub(c.at) < min_age || c.usage.retry_at.is_some_and(|t| now < t) {
                return Some(c.usage.clone());
            }
        }
        !cache.contains_key(provider)
    };
    let mut fresh = match provider {
        "claude" => claude(),
        "codex" => codex(),
        _ => return None,
    };
    // Only numbers from the provider itself are worth keeping: Codex's log is on disk already.
    let real = !fresh.windows.is_empty() && fresh.source == "live";
    let account = if real || (first && fresh.windows.is_empty()) { crate::accounts::fingerprint(provider) } else { None };
    if let (true, Some(account)) = (real, &account) {
        if let Ok(json) = serde_json::to_vec(&Saved { account: account.clone(), usage: fresh.clone() }) {
            let _ = crate::accounts::write_atomic(&saved_path(provider), &json);
        }
    }
    let mut cache = CACHE.lock();
    let prev_good = match cache.get(provider) {
        Some(c) => c.good.clone(),
        None => account.and_then(|a| load_saved(&saved_path(provider), &a, now_ms())),
    };
    let good = if fresh.windows.is_empty() { prev_good } else { Some(fresh.clone()) };
    // A failed check keeps showing the last real numbers, marked with their age and the error.
    if fresh.windows.is_empty() && fresh.signed_in {
        if let Some(g) = &good {
            let mut windows = g.windows.clone();
            roll_over(&mut windows, now_ms());
            fresh.windows = windows;
            fresh.extra = g.extra.clone();
            fresh.updated_at = g.updated_at;
            fresh.source = g.source.clone();
            if fresh.plan.is_none() { fresh.plan = g.plan.clone(); }
        }
    }
    cache.insert(provider.into(), Cached { at: now_ms(), usage: fresh.clone(), good });
    Some(fresh)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rfc3339() {
        assert_eq!(parse_rfc3339_ms("1970-01-01T00:00:00Z"), Some(0));
        assert_eq!(parse_rfc3339_ms("2026-12-21T14:30:00Z"), Some(1_797_863_400_000));
        assert_eq!(parse_rfc3339_ms("2026-12-21T14:30:00.123456+00:00"), Some(1_797_863_400_123));
        assert_eq!(parse_rfc3339_ms("2026-12-21T20:00:00+05:30"), Some(1_797_863_400_000));
        assert_eq!(parse_rfc3339_ms("2024-02-29T00:00:00Z"), Some(1_709_164_800_000));
        assert_eq!(parse_rfc3339_ms("nope"), None);
    }

    #[test]
    fn claude_reply() {
        let v: serde_json::Value = serde_json::from_str(r#"{
            "five_hour": {"utilization": 37.0, "resets_at": "2026-12-21T14:30:00.000000+00:00"},
            "seven_day": {"utilization": 12.5, "resets_at": "2026-12-25T09:00:00+00:00"},
            "seven_day_oauth_apps": null,
            "seven_day_opus": null,
            "seven_day_sonnet": {"utilization": 4, "resets_at": null},
            "extra_usage": {"is_enabled": false, "monthly_limit": null, "used_credits": null, "utilization": null}
        }"#).unwrap();
        let (w, extra) = parse_claude(&v);
        assert_eq!(w.len(), 3);
        assert_eq!((w[0].key.as_str(), w[0].used_percent, w[0].resets_at), ("five_hour", 37.0, Some(1_797_863_400_000)));
        assert_eq!(w[1].label, "Current week (all models)");
        assert_eq!((w[2].key.as_str(), w[2].used_percent, w[2].resets_at), ("seven_day_sonnet", 4.0, None));
        assert_eq!(extra, Some(Extra { enabled: false, used_percent: None }));
        assert_eq!(claude_plan_name(Some("max"), Some("default_claude_max_20x")).as_deref(), Some("Max 20x"));
        assert_eq!(claude_plan_name(Some("pro"), Some("default_claude_ai")).as_deref(), Some("Pro"));
    }

    #[test]
    fn claude_reply_with_newer_models() {
        let v: serde_json::Value = serde_json::from_str(r#"{
            "five_hour": {"utilization": 1, "resets_at": null},
            "seven_day_new_model": {"utilization": 55, "resets_at": "2026-12-25T09:00:00Z"},
            "seven_day_oauth_apps": {"utilization": 90, "resets_at": null},
            "something_else": {"utilization": 99}
        }"#).unwrap();
        let (w, _) = parse_claude(&v);
        assert_eq!(w.iter().map(|w| w.label.as_str()).collect::<Vec<_>>(), ["Current session", "Current week (New model)"]);
        assert_eq!(w[1].used_percent, 55.0);
    }

    #[test]
    fn refusals_say_when_to_ask_again() {
        let r = refusal("Claude", 429, Some(600), 1_000);
        assert_eq!(r.retry_at, Some(601_000));
        // No answer, or a silly one, still waits a sensible time.
        assert_eq!(refusal("Claude", 429, None, 0).retry_at, Some(MIN_BACKOFF_S * 1000));
        assert_eq!(refusal("Claude", 429, Some(9_999_999), 0).retry_at, Some(MAX_BACKOFF_S * 1000));
        // An expired sign-in works again as soon as the agent has refreshed it.
        assert_eq!(refusal("Claude", 401, None, 0).retry_at, None);
    }

    #[test]
    fn saved_numbers_belong_to_one_account() {
        let f = std::env::temp_dir().join(format!("termium-plan-saved-{}.json", std::process::id()));
        let usage = PlanUsage { provider: "claude".into(), signed_in: true, updated_at: 1_000_000, windows: vec![PlanWindow { key: "five_hour".into(), label: "Current session".into(), used_percent: 32.0, resets_at: Some(5), window_minutes: Some(300) }], ..Default::default() };
        fs::write(&f, serde_json::to_vec(&Saved { account: "a".into(), usage }).unwrap()).unwrap();
        assert_eq!(load_saved(&f, "a", 2_000_000).unwrap().windows[0].used_percent, 32.0);
        assert!(load_saved(&f, "b", 2_000_000).is_none(), "another account's numbers");
        assert!(load_saved(&f, "a", 1_000_000 + SAVED_MAX_AGE_MS).is_none(), "too old");
        let _ = fs::remove_file(&f);
    }

    #[test]
    fn codex_reply() {
        let v: serde_json::Value = serde_json::from_str(r#"{
            "plan_type": "plus",
            "rate_limit": {
                "allowed": true, "limit_reached": false,
                "primary_window": {"used_percent": 23, "limit_window_seconds": 18000, "reset_after_seconds": 3600, "reset_at": 1798295400},
                "secondary_window": {"used_percent": 61.5, "limit_window_seconds": 604800, "reset_after_seconds": 86400}
            }
        }"#).unwrap();
        let (plan, w) = parse_codex_live(&v, 1_000_000);
        assert_eq!(plan.as_deref(), Some("Plus"));
        assert_eq!((w[0].label.as_str(), w[0].used_percent, w[0].resets_at), ("5-hour limit", 23.0, Some(1_798_295_400_000)));
        assert_eq!((w[1].label.as_str(), w[1].used_percent, w[1].resets_at), ("Weekly limit", 61.5, Some(1_000_000 + 86_400_000)));
    }

    /// Manual check against this machine's Codex logs (no network):
    /// cargo test planusage::tests::real_codex_logs -- --ignored --nocapture
    #[test]
    #[ignore]
    fn real_codex_logs() {
        let home = codex_home().unwrap();
        let found = codex_from_logs(&home);
        println!("{found:#?}");
        assert!(found.is_some());
    }

    #[test]
    fn codex_log_and_rollover() {
        let dir = std::env::temp_dir().join(format!("termium-plan-{}", std::process::id()));
        let day = dir.join("sessions").join("2026").join("12").join("21");
        fs::create_dir_all(&day).unwrap();
        fs::write(day.join("rollout-a.jsonl"), concat!(
            r#"{"timestamp":"2026-12-21T10:00:00Z","type":"event_msg","payload":{"type":"token_count","rate_limits":{"primary":{"used_percent":9.0,"window_minutes":300,"resets_at":1798300000},"secondary":{"used_percent":40.0,"window_minutes":10080,"resets_in_seconds":7200}}}}"#, "\n",
            r#"{"timestamp":"2026-12-21T10:05:00Z","type":"event_msg","payload":{"type":"agent_message"}}"#, "\n",
        )).unwrap();
        let (_, mut w, at) = codex_from_logs(&dir).unwrap();
        assert_eq!(at, parse_rfc3339_ms("2026-12-21T10:00:00Z").unwrap());
        assert_eq!((w[0].used_percent, w[0].resets_at, w[0].window_minutes), (9.0, Some(1_798_300_000_000), Some(300)));
        assert_eq!(w[1].resets_at, Some(at + 7_200_000));
        roll_over(&mut w, 1_798_300_000_001);
        assert_eq!((w[0].used_percent, w[0].resets_at), (0.0, None));
        assert_eq!(w[1].used_percent, 0.0);
        let _ = fs::remove_dir_all(&dir);
    }
}
