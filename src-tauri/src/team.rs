//! Agent teams: the subagents (and in-process teammates) a Claude Code session starts.
//!
//! On Windows, Claude Code can't give each one a terminal of its own: its split-pane mode needs
//! tmux, which needs WSL. It runs them inside the main session instead. It does log each one:
//!   <claude>/projects/<folder>/<session>/subagents/agent-<id>.jsonl   (its conversation)
//!   <claude>/projects/<folder>/<session>/subagents/agent-<id>.meta.json (type, task, finished)
//! Termium reads those to show a tab per agent with what it's doing, read-only.
//!
//! Cost: nothing unless a Claude pane is working. Then one small folder listing every few
//! seconds (the project folder itself is listed at most every 10 s), and an open agent's log
//! is read incrementally, only the bytes added since the last read.

use crate::agentusage::{claude_folder_name, claude_home, latest_claude_log};
use parking_lot::Mutex;
use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::LazyLock;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

/// How long a running agent may go without writing before it counts as stalled.
const ACTIVE_MS: u64 = 30_000;
/// The project folder is re-listed at most this often (a new session after /clear shows up then).
const RESCAN: Duration = Duration::from_secs(10);
const MAX_AGENTS: usize = 24;
const MAX_READ: u64 = 1024 * 1024;

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TeamAgent {
    /// The part after "agent-" in its log's name.
    pub id: String,
    /// Its agent type ("general-purpose", "Explore", a custom agent's name…).
    pub kind: String,
    pub description: String,
    pub model: Option<String>,
    pub finished: bool,
    /// Not finished and wrote to its log in the last 30 s.
    pub active: bool,
    pub started: u64,
    pub modified: u64,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Team {
    /// The session's id (its log's file name): pass it back to `log`.
    pub session: String,
    pub agents: Vec<TeamAgent>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LogEntry {
    /// "prompt" (its task, or a message to it), "text" (what it said), "tool" (a tool call),
    /// "result" (what a tool returned).
    pub kind: &'static str,
    pub text: String,
    pub detail: Option<String>,
    pub error: bool,
    pub at: Option<String>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct LogChunk {
    pub entries: Vec<LogEntry>,
    /// Pass back as `from` for the next read.
    pub next: u64,
    /// The log's size: `next < size` means there's more to read now.
    pub size: u64,
    /// The log was rewritten: drop what was read before.
    pub reset: bool,
}

fn ms(t: std::io::Result<SystemTime>) -> u64 {
    t.ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64)
}

fn now_ms() -> u64 {
    ms(Ok(SystemTime::now()))
}

/// Ids come back from the page: only plain names, never a path.
fn safe_id(s: &str) -> bool {
    !s.is_empty() && s.len() <= 100 && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

static SESSIONS: LazyLock<Mutex<HashMap<(PathBuf, u64), (Instant, Option<PathBuf>)>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

fn session_log(project: &Path, since_ms: u64) -> Option<PathBuf> {
    let mut cache = SESSIONS.lock();
    let key = (project.to_path_buf(), since_ms);
    if let Some((at, log)) = cache.get(&key) {
        // No log yet (Claude Code only starts one with your first message): look again soon.
        let ttl = if log.is_some() { RESCAN } else { Duration::from_secs(2) };
        if at.elapsed() < ttl {
            return log.clone();
        }
    }
    let log = latest_claude_log(project, since_ms);
    cache.retain(|_, (at, _)| at.elapsed() < Duration::from_secs(120));
    cache.insert(key, (Instant::now(), log.clone()));
    log
}

#[derive(Clone)]
struct Meta {
    kind: String,
    description: String,
    model: Option<String>,
    finished: bool,
}

/// Meta files of finished agents never change again; running ones are re-read when touched.
static METAS: LazyLock<Mutex<HashMap<PathBuf, (u64, Meta)>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

fn read_meta(meta: &Path, log: &Path) -> Meta {
    let stamp = ms(fs::metadata(meta).and_then(|m| m.modified()));
    if let Some((s, m)) = METAS.lock().get(meta) {
        if *s == stamp {
            return m.clone();
        }
    }
    let v: serde_json::Value = fs::read_to_string(meta).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default();
    let str_of = |k: &str| v[k].as_str().map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
    let description = str_of("description").or_else(|| str_of("name")).or_else(|| first_prompt(log));
    let named = description.is_some();
    let m = Meta {
        kind: str_of("agentType").or_else(|| str_of("agentName")).unwrap_or_else(|| "agent".into()),
        description: one_line(description.as_deref().unwrap_or("Agent"), 120),
        model: str_of("model"),
        finished: v["finished"].as_bool().unwrap_or(false),
    };
    if !named {
        return m; // its first line isn't there yet: look again next time
    }
    let mut metas = METAS.lock();
    if metas.len() > 500 {
        metas.clear();
    }
    metas.insert(meta.to_path_buf(), (stamp, m.clone()));
    m
}

/// An agent without a meta file: name it after the start of its task (None until it's logged).
fn first_prompt(log: &Path) -> Option<String> {
    let mut buf = vec![0u8; 16 * 1024];
    let n = fs::File::open(log).and_then(|mut f| f.read(&mut buf)).unwrap_or(0);
    let text = String::from_utf8_lossy(&buf[..n]);
    text.lines()
        .filter_map(|l| serde_json::from_str::<serde_json::Value>(l).ok())
        .find_map(|v| v["message"]["content"].as_str().map(String::from))
}

fn one_line(s: &str, max: usize) -> String {
    let line = s.lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or("");
    clip(line, max)
}

fn clip(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        return s.to_string();
    }
    let mut out: String = s.chars().take(max.saturating_sub(1)).collect();
    out.push('…');
    out
}

pub fn team(cwd: &str, since_ms: u64) -> Option<Team> {
    team_in(&claude_home()?, cwd, since_ms)
}

fn team_in(claude: &Path, cwd: &str, since_ms: u64) -> Option<Team> {
    let project = claude.join("projects").join(claude_folder_name(cwd));
    let log = session_log(&project, since_ms)?;
    let session = log.file_stem()?.to_string_lossy().into_owned();
    let agents = list_agents(&project.join(&session).join("subagents"))?;
    Some(Team { session, agents })
}

/// The agents logged in a session's subagents folder, oldest first (None when there are none).
fn list_agents(dir: &Path) -> Option<Vec<TeamAgent>> {
    let now = now_ms();
    let mut agents = vec![];
    for e in fs::read_dir(dir).ok()?.flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        let Some(id) = name.strip_prefix("agent-").and_then(|n| n.strip_suffix(".jsonl")) else { continue };
        if !safe_id(id) {
            continue;
        }
        let Ok(md) = e.metadata() else { continue };
        let modified = ms(md.modified());
        let started = ms(md.created()).min(modified).max(1);
        let meta = read_meta(&dir.join(format!("agent-{id}.meta.json")), &e.path());
        agents.push(TeamAgent {
            id: id.to_string(),
            kind: meta.kind,
            description: meta.description,
            model: meta.model,
            active: !meta.finished && now.saturating_sub(modified) < ACTIVE_MS,
            finished: meta.finished,
            started,
            modified,
        });
    }
    if agents.is_empty() {
        return None;
    }
    agents.sort_by_key(|a| a.started);
    if agents.len() > MAX_AGENTS {
        agents.drain(..agents.len() - MAX_AGENTS);
    }
    Some(agents)
}

pub fn log(cwd: &str, session: &str, agent: &str, from: u64) -> Result<LogChunk, String> {
    let claude = claude_home().ok_or("No home folder")?;
    log_in(&claude, cwd, session, agent, from)
}

fn log_in(claude: &Path, cwd: &str, session: &str, agent: &str, from: u64) -> Result<LogChunk, String> {
    if !safe_id(session) || !safe_id(agent) {
        return Err("Not an agent of this session".into());
    }
    let file = claude.join("projects").join(claude_folder_name(cwd)).join(session).join("subagents").join(format!("agent-{agent}.jsonl"));
    read_log(&file, from)
}

fn read_log(file: &Path, from: u64) -> Result<LogChunk, String> {
    let mut f = fs::File::open(file).map_err(|_| "This agent's log is gone".to_string())?;
    let size = f.metadata().map_err(|e| e.to_string())?.len();
    let (from, reset) = if from > size { (0, true) } else { (from, false) };
    let want = (size - from).min(MAX_READ);
    let mut buf = Vec::with_capacity(want as usize);
    f.seek(SeekFrom::Start(from)).map_err(|e| e.to_string())?;
    f.take(want).read_to_end(&mut buf).map_err(|e| e.to_string())?;
    // Only whole lines: the agent may be mid-write. A single line longer than a whole read is
    // skipped rather than waited on forever.
    let end = match buf.iter().rposition(|&b| b == b'\n') {
        Some(i) => i + 1,
        None if want == MAX_READ => buf.len(),
        None => 0,
    };
    let mut entries = vec![];
    for line in String::from_utf8_lossy(&buf[..end]).lines() {
        parse_line(line, &mut entries);
    }
    Ok(LogChunk { entries, next: from + end as u64, size, reset })
}

/// The one-line gist of a tool call: the file, command, pattern or address it's about.
fn summarize(input: &serde_json::Value) -> Option<String> {
    for k in ["file_path", "notebook_path", "path", "command", "pattern", "url", "query", "description", "prompt", "skill", "subject", "message"] {
        if let Some(s) = input[k].as_str() {
            let s = one_line(s, 200);
            if !s.is_empty() {
                return Some(s);
            }
        }
    }
    input.as_object()?.values().find_map(|v| v.as_str()).map(|s| one_line(s, 200)).filter(|s| !s.is_empty())
}

fn block_text(v: &serde_json::Value) -> String {
    match v {
        serde_json::Value::String(s) => s.clone(),
        serde_json::Value::Array(items) => items.iter().filter_map(|b| b["text"].as_str()).collect::<Vec<_>>().join("\n"),
        _ => String::new(),
    }
}

fn parse_line(line: &str, out: &mut Vec<LogEntry>) {
    let Ok(v) = serde_json::from_str::<serde_json::Value>(line) else { return };
    let at = v["timestamp"].as_str().map(String::from);
    let content = &v["message"]["content"];
    let push = |out: &mut Vec<LogEntry>, kind, text: String, detail, error| {
        if !text.trim().is_empty() {
            out.push(LogEntry { kind, text, detail, error, at: at.clone() });
        }
    };
    match v["type"].as_str() {
        Some("user") => {
            if let Some(s) = content.as_str() {
                return push(out, "prompt", clip(s.trim(), 4000), None, false);
            }
            for b in content.as_array().into_iter().flatten() {
                match b["type"].as_str() {
                    Some("tool_result") => {
                        let text = block_text(&b["content"]);
                        let lines = text.lines().count();
                        let shown: Vec<&str> = text.lines().take(6).collect();
                        let more = if lines > 6 { Some(format!("{} more lines", lines - 6)) } else { None };
                        push(out, "result", clip(&shown.join("\n"), 600), more, b["is_error"].as_bool().unwrap_or(false));
                    }
                    Some("text") => push(out, "prompt", clip(b["text"].as_str().unwrap_or("").trim(), 4000), None, false),
                    _ => {}
                }
            }
        }
        Some("assistant") => {
            for b in content.as_array().into_iter().flatten() {
                match b["type"].as_str() {
                    Some("text") => push(out, "text", clip(b["text"].as_str().unwrap_or("").trim(), 6000), None, false),
                    Some("tool_use") => push(out, "tool", b["name"].as_str().unwrap_or("Tool").to_string(), summarize(&b["input"]), false),
                    _ => {}
                }
            }
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("termium-team-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        d
    }

    #[test]
    fn an_agent_seen_before_its_first_line_still_gets_its_name() {
        let d = scratch("early");
        fs::create_dir_all(&d).unwrap();
        let (meta, log) = (d.join("agent-a.meta.json"), d.join("agent-a.jsonl"));
        fs::write(&log, "").unwrap();
        assert_eq!(read_meta(&meta, &log).description, "Agent");
        fs::write(&log, "{\"message\":{\"content\":\"Fix the login page\"}}\n").unwrap();
        assert_eq!(read_meta(&meta, &log).description, "Fix the login page");
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn parses_an_agents_log() {
        let mut out = vec![];
        for l in [
            r#"{"type":"user","timestamp":"t1","message":{"role":"user","content":"Find the bug in parse()"}}"#,
            r#"{"type":"assistant","message":{"content":[{"type":"thinking","thinking":"hmm"},{"type":"text","text":"Looking."},{"type":"tool_use","name":"Read","input":{"file_path":"E:\\app\\src\\parse.ts"}}]}}"#,
            r#"{"type":"user","message":{"content":[{"type":"tool_result","content":[{"type":"text","text":"1\n2\n3\n4\n5\n6\n7\n8"}],"is_error":false}]}}"#,
            r#"{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Bash","input":{"command":"pnpm test\n--watch"}}]}}"#,
            r#"{"type":"user","message":{"content":[{"type":"tool_result","content":"boom","is_error":true}]}}"#,
            r#"{"type":"system","content":"ignored"}"#,
            "not json",
        ] {
            parse_line(l, &mut out);
        }
        let kinds: Vec<_> = out.iter().map(|e| e.kind).collect();
        assert_eq!(kinds, ["prompt", "text", "tool", "result", "tool", "result"]);
        assert_eq!(out[0].at.as_deref(), Some("t1"));
        assert_eq!(out[2].detail.as_deref(), Some(r"E:\app\src\parse.ts"));
        assert_eq!(out[3].text, "1\n2\n3\n4\n5\n6");
        assert_eq!(out[3].detail.as_deref(), Some("2 more lines"));
        assert_eq!(out[4].detail.as_deref(), Some("pnpm test"));
        assert!(out[5].error);
    }

    #[test]
    fn lists_a_sessions_agents_and_reads_logs_incrementally() {
        let claude = scratch("list");
        let project = claude.join("projects").join(claude_folder_name(r"E:\code\app"));
        let sub = project.join("sess-1").join("subagents");
        fs::create_dir_all(&sub).unwrap();
        fs::write(project.join("sess-1.jsonl"), "{}\n").unwrap();
        fs::write(sub.join("agent-a1.jsonl"), "{\"type\":\"user\",\"message\":{\"content\":\"Research the API\\nmore\"}}\n").unwrap();
        fs::write(sub.join("agent-b2.jsonl"), "").unwrap();
        fs::write(sub.join("agent-b2.meta.json"), r#"{"agentType":"Explore","description":"Map the repo","model":"claude-haiku-5-5","finished":true}"#).unwrap();
        fs::write(sub.join("agent-..evil.jsonl"), "").unwrap();
        fs::write(sub.join("notes.txt"), "").unwrap();

        let t = team_in(&claude, r"E:\code\app", 0).unwrap();
        assert_eq!(t.session, "sess-1");
        let mut ids: Vec<_> = t.agents.iter().map(|a| a.id.as_str()).collect();
        ids.sort();
        assert_eq!(ids, ["a1", "b2"]);
        let a1 = t.agents.iter().find(|a| a.id == "a1").unwrap();
        assert_eq!((a1.kind.as_str(), a1.description.as_str(), a1.finished, a1.active), ("agent", "Research the API", false, true));
        let b2 = t.agents.iter().find(|a| a.id == "b2").unwrap();
        assert_eq!((b2.kind.as_str(), b2.description.as_str(), b2.finished, b2.active), ("Explore", "Map the repo", true, false));

        // Incremental: a half-written line waits for its end.
        let log = sub.join("agent-b2.jsonl");
        fs::write(&log, "{\"type\":\"assistant\",\"message\":{\"content\":[{\"type\":\"text\",\"text\":\"one\"}]}}\n{\"type\":\"assis").unwrap();
        let c = log_in(&claude, r"E:\code\app", "sess-1", "b2", 0).unwrap();
        assert_eq!(c.entries.len(), 1);
        assert!(c.next < c.size);
        let c2 = log_in(&claude, r"E:\code\app", "sess-1", "b2", c.next).unwrap();
        assert!(c2.entries.is_empty());
        assert_eq!(c2.next, c.next);
        // Shorter than where we were: rewritten, start again.
        fs::write(&log, "{}\n").unwrap();
        assert!(log_in(&claude, r"E:\code\app", "sess-1", "b2", c.next).unwrap().reset);
        // Never outside the session's agents.
        assert!(log_in(&claude, r"E:\code\app", "..", "b2", 0).is_err());
        assert!(log_in(&claude, r"E:\code\app", "sess-1", r"..\..\x", 0).is_err());
        let _ = fs::remove_dir_all(&claude);
    }

    #[test]
    fn no_team_without_subagents() {
        let claude = scratch("none");
        let project = claude.join("projects").join(claude_folder_name(r"C:\x"));
        fs::create_dir_all(&project).unwrap();
        fs::write(project.join("s.jsonl"), "{}\n").unwrap();
        assert!(team_in(&claude, r"C:\x", 0).is_none());
        let _ = fs::remove_dir_all(&claude);
    }
}

#[cfg(test)]
mod real_logs {
    /// Every subagent log on this machine, read the way the tabs read them (read-only):
    /// cargo test team::real_logs -- --ignored --nocapture
    #[test]
    #[ignore]
    fn reads_every_real_subagent_log() {
        use std::time::Instant;
        let projects = super::claude_home().unwrap().join("projects");
        let (mut sessions, mut agents, mut entries, mut bytes) = (0, 0, 0, 0u64);
        let mut slowest = std::time::Duration::ZERO;
        let mut kinds = std::collections::BTreeMap::<&str, usize>::new();
        for project in std::fs::read_dir(&projects).unwrap().flatten() {
            for session in std::fs::read_dir(project.path()).into_iter().flatten().flatten() {
                let sub = session.path().join("subagents");
                if !sub.is_dir() {
                    continue;
                }
                let t = Instant::now();
                // Some hold only Claude Code's internal records (model-calls/): no tabs for those.
                let Some(list) = super::list_agents(&sub) else {
                    println!("no agents in {} (only {:?})", sub.display(), std::fs::read_dir(&sub).unwrap().flatten().map(|e| e.file_name()).collect::<Vec<_>>());
                    continue;
                };
                let listing = t.elapsed();
                sessions += 1;
                for a in &list {
                    assert!(!a.description.is_empty() && a.description != "Agent", "no description for {}", a.id);
                    let file = sub.join(format!("agent-{}.jsonl", a.id));
                    let t = Instant::now();
                    let mut from = 0;
                    let mut n = 0;
                    loop {
                        let c = super::read_log(&file, from).unwrap();
                        for e in &c.entries {
                            *kinds.entry(e.kind).or_default() += 1;
                        }
                        n += c.entries.len();
                        if c.next >= c.size || c.next == from {
                            bytes += c.size;
                            break;
                        }
                        from = c.next;
                    }
                    slowest = slowest.max(t.elapsed());
                    assert!(n > 0, "nothing read from {}", file.display());
                    entries += n;
                    agents += 1;
                }
                println!("{} agents listed in {listing:?}", list.len());
            }
        }
        println!("{sessions} sessions, {agents} agents, {entries} entries from {} KB; slowest full read {slowest:?}; {kinds:?}", bytes / 1024);
        assert!(agents > 0, "no subagent logs on this machine");
    }
}
