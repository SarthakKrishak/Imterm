//! Token counts for agent sessions, read from the logs the agents keep on disk:
//!   Claude Code: ~/.claude/projects/<folder>/<session>.jsonl, a `message.usage` per reply.
//!   Codex:       ~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl (newer versions: .jsonl.zst),
//!                `token_count` events (cumulative) that also carry the plan's usage and reset time.
//! Logs grow to megabytes, so Claude logs are read incrementally (only bytes added since the
//! last call) and Codex logs only from their tail.

use parking_lot::Mutex;
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::LazyLock;
use std::time::UNIX_EPOCH;

#[derive(Serialize, Default, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AgentUsage {
    /// Tokens processed in this conversation: input (cached or not) plus output.
    pub tokens: u64,
    pub output: u64,
    /// Codex only: how much of the plan's current window is used, and when it resets (ms).
    pub plan_percent: Option<f64>,
    pub plan_resets_at: Option<u64>,
}

/// Logs written to before this moment (minus a little slack) belong to another session.
const SLACK_MS: u64 = 5_000;

fn modified_ms(p: &Path) -> u64 {
    fs::metadata(p).and_then(|m| m.modified()).ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64)
}

fn same_folder(a: &str, b: &str) -> bool {
    let n = |s: &str| s.replace('/', "\\").trim_end_matches('\\').to_lowercase();
    n(a) == n(b)
}

// ── Claude Code ─────────────────────────────────────────────────────────────

/// Claude Code names a project's folder after its path with every other character as '-':
/// E:\Production_Projects\Terry → E--Production-Projects-Terry.
pub fn claude_project_dir(home: &Path, cwd: &str) -> PathBuf {
    home.join(".claude").join("projects").join(claude_folder_name(cwd))
}

pub fn claude_folder_name(cwd: &str) -> String {
    cwd.trim_end_matches(['\\', '/']).chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect()
}

/// Claude Code's own folder: ~/.claude, or wherever CLAUDE_CONFIG_DIR points.
pub fn claude_home() -> Option<PathBuf> {
    match std::env::var_os("CLAUDE_CONFIG_DIR") {
        Some(d) if !d.is_empty() => Some(PathBuf::from(d)),
        _ => dirs::home_dir().map(|h| h.join(".claude")),
    }
}

/// The newest conversation log in a Claude project folder written to since `since_ms`.
pub fn latest_claude_log(dir: &Path, since_ms: u64) -> Option<PathBuf> {
    fs::read_dir(dir)
        .ok()?
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|x| x == "jsonl"))
        .map(|p| (modified_ms(&p), p))
        .filter(|(m, _)| *m + SLACK_MS >= since_ms)
        .max_by_key(|(m, _)| *m)
        .map(|(_, p)| p)
}

#[derive(Default)]
struct Tally {
    offset: u64,
    usage: AgentUsage,
    seen: HashSet<String>,
}

static CLAUDE: LazyLock<Mutex<HashMap<PathBuf, Tally>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

/// Add the replies in `chunk` (complete JSONL lines) to the tally. Each reply can be logged more
/// than once (one entry per content block), so replies are counted once by message id.
fn tally_claude(t: &mut Tally, chunk: &str) {
    for line in chunk.lines() {
        if !line.contains("\"usage\"") {
            continue;
        }
        let Ok(v) = serde_json::from_str::<serde_json::Value>(line) else { continue };
        let msg = &v["message"];
        let u = &msg["usage"];
        if u.is_null() {
            continue;
        }
        let id = msg["id"].as_str().or_else(|| v["requestId"].as_str()).unwrap_or_default().to_string();
        if !id.is_empty() && !t.seen.insert(id) {
            continue;
        }
        let n = |k: &str| u[k].as_u64().unwrap_or(0);
        let output = n("output_tokens");
        t.usage.tokens += n("input_tokens") + n("cache_creation_input_tokens") + n("cache_read_input_tokens") + output;
        t.usage.output += output;
    }
}

pub fn claude(home: &Path, cwd: &str, since_ms: u64) -> Option<AgentUsage> {
    let dir = std::env::var_os("CLAUDE_CONFIG_DIR").filter(|v| !v.is_empty())
        .map(|v| PathBuf::from(v).join("projects").join(claude_folder_name(cwd)))
        .unwrap_or_else(|| claude_project_dir(home, cwd));
    let file = latest_claude_log(&dir, since_ms)?;
    let mut cache = CLAUDE.lock();
    if cache.len() >= 128 && !cache.contains_key(&file) { cache.clear(); }
    let t = cache.entry(file.clone()).or_default();
    let len = fs::metadata(&file).ok()?.len();
    if len < t.offset {
        *t = Tally::default(); // rewritten: count again
    }
    if len > t.offset {
        let mut f = fs::File::open(&file).ok()?;
        f.seek(SeekFrom::Start(t.offset)).ok()?;
        let mut buf = Vec::with_capacity((len - t.offset) as usize);
        f.take(len - t.offset).read_to_end(&mut buf).ok()?;
        // Only whole lines: the agent may be mid-write.
        let end = buf.iter().rposition(|&b| b == b'\n').map_or(0, |i| i + 1);
        tally_claude(t, &String::from_utf8_lossy(&buf[..end]));
        t.offset += end as u64;
    }
    Some(t.usage.clone())
}

// ── Codex ───────────────────────────────────────────────────────────────────

fn codex_cwd(file: &Path) -> Option<String> {
    let f = fs::File::open(file).ok()?;
    let mut buf = Vec::new();
    // Read or decompress just the start: the first line describes the session.
    if crate::planusage::is_zst(file) {
        let frame = ruzstd::decoding::StreamingDecoder::new(std::io::BufReader::new(f)).ok()?;
        let _ = frame.take(64 * 1024).read_to_end(&mut buf);
    } else {
        f.take(64 * 1024).read_to_end(&mut buf).ok()?;
    }
    let first = String::from_utf8_lossy(&buf);
    let line = first.lines().next()?;
    let v: serde_json::Value = serde_json::from_str(line).ok()?;
    v["payload"]["cwd"].as_str().map(String::from)
}

/// The last `token_count` event in some lines of a rollout log.
fn last_token_count(text: &str) -> Option<serde_json::Value> {
    text.lines()
        .rev()
        .filter(|l| l.contains("\"token_count\""))
        .filter_map(|l| serde_json::from_str::<serde_json::Value>(l).ok())
        .find(|v| v["payload"]["info"]["total_token_usage"].is_object())
}

/// The compressed log read last: its size and time then, and what it said. Compressed logs have no
/// tail to read, only a whole to decompress, so an unchanged one isn't read again.
type ZstRead = (PathBuf, u64, u64, Option<AgentUsage>);
static ZST: Mutex<Vec<ZstRead>> = Mutex::new(Vec::new());

fn codex_zst_usage(file: &Path) -> Option<AgentUsage> {
    let (len, at) = (fs::metadata(file).ok()?.len(), modified_ms(file));
    if let Some(hit) = ZST.lock().iter().find(|r| r.0 == file && r.1 == len && r.2 == at) {
        return hit.3.clone();
    }
    let usage = crate::planusage::codex_log_text(file)
        .and_then(|t| last_token_count(&t))
        .and_then(|v| codex_event_usage(&v));
    let mut seen = ZST.lock();
    seen.retain(|r| r.0 != file);
    if seen.len() >= 16 {
        seen.remove(0);
    }
    seen.push((file.to_path_buf(), len, at, usage.clone()));
    usage
}

/// The last `token_count` event in a rollout log (read from its tail).
fn codex_tail_usage(file: &Path) -> Option<AgentUsage> {
    if crate::planusage::is_zst(file) {
        return codex_zst_usage(file);
    }
    let mut f = fs::File::open(file).ok()?;
    let len = f.metadata().ok()?.len();
    let mut end = len;
    let mut carry = Vec::new();
    let v = loop {
        if end == 0 { return None; }
        let start = end.saturating_sub(512 * 1024);
        f.seek(SeekFrom::Start(start)).ok()?;
        let mut buf = vec![0; (end - start) as usize];
        f.read_exact(&mut buf).ok()?;
        buf.append(&mut carry);
        let split = if start == 0 { 0 } else { buf.iter().position(|b| *b == b'\n').unwrap_or(buf.len()) };
        if let Some(event) = last_token_count(&String::from_utf8_lossy(&buf[split..])) { break event; }
        buf.truncate(split.min(512 * 1024));
        carry = buf;
        end = start;
    };
    codex_event_usage(&v)
}

fn codex_event_usage(v: &serde_json::Value) -> Option<AgentUsage> {
    let p = &v["payload"];
    let total = &p["info"]["total_token_usage"];
    let primary = &p["rate_limits"]["primary"];
    Some(AgentUsage {
        tokens: total["total_tokens"].as_u64().unwrap_or(0),
        output: total["output_tokens"].as_u64().unwrap_or(0),
        plan_percent: primary["used_percent"].as_f64(),
        plan_resets_at: primary["resets_at"].as_u64().map(|s| s * 1000),
    })
}

pub fn codex(home: &Path, cwd: &str, since_ms: u64) -> Option<AgentUsage> {
    let root = std::env::var_os("CODEX_HOME").filter(|v| !v.is_empty()).map(PathBuf::from)
        .unwrap_or_else(|| home.join(".codex")).join("sessions");
    codex_in(&root, cwd, since_ms)
}

fn codex_in(root: &Path, cwd: &str, since_ms: u64) -> Option<AgentUsage> {
    // Rollouts live in the folder of the day the session began. A continued one keeps growing
    // there, which doesn't change the folder's own time, so every log's time is checked.
    let mut candidates = vec![];
    for year in fs::read_dir(root).ok()?.flatten().map(|e| e.path()) {
        for month in fs::read_dir(&year).into_iter().flatten().flatten().map(|e| e.path()) {
            for day in fs::read_dir(&month).into_iter().flatten().flatten().map(|e| e.path()) {
                for f in fs::read_dir(&day).into_iter().flatten().flatten().map(|e| e.path()) {
                    let m = modified_ms(&f);
                    if crate::planusage::is_codex_log(&f) && m + SLACK_MS >= since_ms {
                        candidates.push((m, f));
                    }
                }
            }
        }
    }
    candidates.sort_by(|a, b| b.0.cmp(&a.0));
    let file = candidates.into_iter().map(|(_, f)| f).find(|f| codex_cwd(f).is_some_and(|c| same_folder(&c, cwd)))?;
    codex_tail_usage(&file)
}

pub fn usage(agent: &str, cwd: &str, since_ms: u64) -> Option<AgentUsage> {
    let home = dirs::home_dir()?;
    match agent {
        "claude" => claude(&home, cwd, since_ms),
        "codex" => codex(&home, cwd, since_ms),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn claude_folder_names() {
        let home = Path::new(r"C:\Users\x");
        assert!(claude_project_dir(home, r"E:\Production_Projects\Terry").ends_with("E--Production-Projects-Terry"));
        assert!(claude_project_dir(home, r"C:\code\my app\").ends_with("C--code-my-app"));
    }

    #[test]
    fn claude_replies_count_once() {
        let mut t = Tally::default();
        let reply = r#"{"type":"assistant","message":{"id":"msg_1","usage":{"input_tokens":2,"cache_creation_input_tokens":100,"cache_read_input_tokens":1000,"output_tokens":50}}}"#;
        tally_claude(&mut t, &format!("{reply}\n{reply}\n{{\"type\":\"user\",\"message\":{{\"content\":\"hi\"}}}}\n"));
        assert_eq!(t.usage.tokens, 1152);
        assert_eq!(t.usage.output, 50);
        let next = r#"{"type":"assistant","message":{"id":"msg_2","usage":{"input_tokens":1,"output_tokens":9}}}"#;
        tally_claude(&mut t, next);
        assert_eq!(t.usage.tokens, 1162);
    }

    #[test]
    fn codex_session_continued_from_an_older_day() {
        // `codex resume` appends to the session's own log, in the folder of the day it began.
        // Appending doesn't change that folder's own time.
        let home = std::env::temp_dir().join(format!("termium-codex-old-{}", std::process::id()));
        let day = home.join(".codex/sessions/2026/01/02");
        fs::create_dir_all(&day).unwrap();
        let f = day.join("rollout-old.jsonl");
        fs::write(&f, concat!(
            r#"{"type":"session_meta","payload":{"cwd":"E:/code/app"}}"#, "\n",
            r#"{"type":"event_msg","payload":{"type":"token_count","info":{"total_token_usage":{"total_tokens":100,"output_tokens":10}}}}"#, "\n",
        )).unwrap();
        let later = std::time::SystemTime::now() + std::time::Duration::from_secs(3600);
        fs::OpenOptions::new().append(true).open(&f).unwrap().set_modified(later).unwrap();
        let since = later.duration_since(UNIX_EPOCH).unwrap().as_millis() as u64;
        assert_eq!(codex_in(&home.join(".codex/sessions"), "E:/code/app", since).map(|u| u.tokens), Some(100));
        let _ = fs::remove_dir_all(&home);
    }

    #[test]
    fn codex_last_token_count_and_plan() {
        let dir = std::env::temp_dir().join(format!("termium-codex-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let f = dir.join("rollout-test.jsonl");
        fs::write(&f, concat!(
            r#"{"type":"session_meta","payload":{"cwd":"E:\\code\\app"}}"#, "\n",
            r#"{"type":"event_msg","payload":{"type":"token_count","info":{"total_token_usage":{"total_tokens":100,"output_tokens":10}},"rate_limits":{"primary":{"used_percent":3.0,"resets_at":1700000000}}}}"#, "\n",
            r#"{"type":"event_msg","payload":{"type":"token_count","info":{"total_token_usage":{"total_tokens":250,"output_tokens":30}},"rate_limits":{"primary":{"used_percent":14.0,"resets_at":1796760546}}}}"#, "\n",
        )).unwrap();
        assert_eq!(codex_cwd(&f).as_deref(), Some(r"E:\code\app"));
        use std::io::Write;
        fs::OpenOptions::new().append(true).open(&f).unwrap().write_all(&vec![b'x'; 600_000]).unwrap();
        let u = codex_tail_usage(&f).unwrap();
        assert_eq!((u.tokens, u.output, u.plan_percent, u.plan_resets_at), (250, 30, Some(14.0), Some(1_796_760_546_000)));
        assert!(same_folder(r"E:\code\app\", "e:/code/app"));

        // Newer Codex versions compress the log, one zstd frame per flush.
        let z = dir.join("rollout-test.jsonl.zst");
        let frame = |s: &str| ruzstd::encoding::compress_to_vec(s.as_bytes(), ruzstd::encoding::CompressionLevel::Fastest);
        let line = |total: u32| format!(r#"{{"type":"event_msg","payload":{{"type":"token_count","info":{{"total_token_usage":{{"total_tokens":{total},"output_tokens":7}}}}}}}}"#) + "\n";
        let mut bytes = frame(concat!(r#"{"type":"session_meta","payload":{"cwd":"E:\\code\\app"}}"#, "\n"));
        bytes.extend(frame(&line(40)));
        fs::write(&z, &bytes).unwrap();
        assert_eq!(codex_cwd(&z).as_deref(), Some(r"E:\code\app"));
        assert_eq!(codex_tail_usage(&z).unwrap().tokens, 40);
        bytes.extend(frame(&line(90)));
        fs::write(&z, &bytes).unwrap();
        assert_eq!(codex_tail_usage(&z).unwrap().tokens, 90, "a log that grew is read again");
        let _ = fs::remove_dir_all(&dir);
    }
}

#[cfg(test)]
mod real_logs {
    /// Manual check against this machine's logs: cargo test agentusage::real_logs -- --ignored --nocapture
    #[test]
    #[ignore]
    fn read_real_logs() {
        let t = std::time::Instant::now();
        let c = super::usage("claude", r"E:\Production_Projects\Terry", 0);
        println!("claude first read: {c:?} in {:?}", t.elapsed());
        let t = std::time::Instant::now();
        let c2 = super::usage("claude", r"E:\Production_Projects\Terry", 0);
        println!("claude second read (incremental): {c2:?} in {:?}", t.elapsed());
        let cwd = std::env::var("CODEX_CWD").unwrap_or_default();
        let t = std::time::Instant::now();
        println!("codex for {cwd:?}: {:?} in {:?}", super::usage("codex", &cwd, 0), t.elapsed());
    }
}
