//! Claude Code skills: the ones installed, and adding popular ones in a click.
//!
//! Installed skills are read from where Claude Code looks for them:
//!   <claude>/skills/<name>/SKILL.md                  yours, for every project
//!   <claude>/skills/synced/<bucket>/<name>/SKILL.md  synced from claude.ai (read-only here)
//!   <plugin install>/skills/<name>/SKILL.md          from installed plugins
//!   <project>/.claude/skills/<name>/SKILL.md         one project's
//! Finding skills uses skills.sh's public search (the same index `npx skills` uses). Adding one
//! copies its folder from its GitHub repo into <claude>/skills/<name>, files only (no links, no
//! submodules), inside size limits, and never outside that folder. Removing one moves it to the
//! Recycle Bin.

use crate::agentusage::claude_home;
use parking_lot::Mutex;
use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::LazyLock;
use std::time::{Duration, Instant};

const SEARCH: &str = "https://skills.sh/api/search";
const MAX_FILES: usize = 300;
const MAX_BYTES: u64 = 20 * 1024 * 1024;
/// A repo's file list is kept this long, so looking at a skill and then adding it costs one
/// GitHub API call, not two (anonymous callers get 60 an hour).
const TREE_TTL: Duration = Duration::from_secs(600);
/// Termium's note in a skill it added: where it came from.
const ORIGIN: &str = ".termium-origin.json";

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct InstalledSkill {
    pub name: String,
    pub description: String,
    /// "personal", "claude.ai", "plugin" or "project".
    pub scope: &'static str,
    pub plugin: Option<String>,
    pub path: String,
    /// Yours (personal): Termium can remove it.
    pub removable: bool,
    /// "owner/repo" when Termium added it.
    pub origin: Option<String>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct FoundSkill {
    pub id: String,
    pub source: String,
    pub skill_id: String,
    pub name: String,
    pub installs: u64,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    pub commit: String,
    pub name: String,
    pub description: String,
    pub source: String,
    pub skill_id: String,
    /// The skill's folder inside its repo, and a link to it.
    pub repo_path: String,
    pub url: String,
    pub files: usize,
    pub bytes: u64,
    /// It carries scripts or programs (not just instructions).
    pub has_scripts: bool,
    /// SKILL.md, for reading before adding (cut at 40 KB).
    pub content: String,
    /// Already in <claude>/skills under this name.
    pub installed: bool,
}

fn agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(20)))
        .user_agent(concat!("Termium/", env!("CARGO_PKG_VERSION")))
        .http_status_as_error(false)
        .build()
        .into()
}

fn skills_dir() -> Result<PathBuf, String> {
    Ok(claude_home().ok_or("Couldn't find your home folder")?.join("skills"))
}

// ── Reading SKILL.md ────────────────────────────────────────────────────────

/// `name` and `description` from SKILL.md's YAML front matter (plain, quoted, or folded with
/// `>` / `|` onto the following indented lines).
pub fn front_matter(text: &str) -> (Option<String>, Option<String>) {
    let text = text.trim_start_matches('\u{feff}');
    let mut lines = text.lines();
    if lines.next().map(str::trim) != Some("---") {
        return (None, None);
    }
    let body: Vec<&str> = lines.take_while(|l| l.trim() != "---").collect();
    let field = |key: &str| -> Option<String> {
        let at = body.iter().position(|l| l.strip_prefix(key).is_some_and(|r| r.starts_with(':')))?;
        let raw = body[at][key.len() + 1..].trim();
        let value = if raw.is_empty() || raw.starts_with('>') || raw.starts_with('|') {
            body[at + 1..].iter().take_while(|l| l.is_empty() || l.starts_with(' ') || l.starts_with('\t')).map(|l| l.trim()).collect::<Vec<_>>().join(" ")
        } else {
            raw.to_string()
        };
        let v = value.trim();
        let v = v.strip_prefix('"').and_then(|s| s.strip_suffix('"')).or_else(|| v.strip_prefix('\'').and_then(|s| s.strip_suffix('\''))).unwrap_or(v);
        let v = v.replace("\\\"", "\"").trim().to_string();
        (!v.is_empty()).then_some(v)
    };
    (field("name"), field("description"))
}

fn read_skill(dir: &Path, scope: &'static str, plugin: Option<String>) -> Option<InstalledSkill> {
    // The front matter is at the top: read the start, not a long SKILL.md whole.
    let mut head = vec![0u8; 32 * 1024];
    let n = std::io::Read::read(&mut fs::File::open(dir.join("SKILL.md")).ok()?, &mut head).ok()?;
    let text = String::from_utf8_lossy(&head[..n]);
    let (name, description) = front_matter(&text);
    let folder = dir.file_name()?.to_string_lossy().into_owned();
    let origin = fs::read_to_string(dir.join(ORIGIN)).ok().and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok()).and_then(|v| v["source"].as_str().map(String::from));
    Some(InstalledSkill {
        name: name.unwrap_or(folder),
        description: description.unwrap_or_default(),
        scope,
        plugin,
        path: dir.to_string_lossy().into_owned(),
        removable: scope == "personal",
        origin,
    })
}

fn skill_dirs(root: &Path) -> Vec<PathBuf> {
    let mut v: Vec<PathBuf> = fs::read_dir(root)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| !e.file_name().to_string_lossy().starts_with('.'))
        .map(|e| e.path())
        // Follows links: `npx skills` and hand-made setups link skill folders in from elsewhere
        // (a symlink or junction is not a plain folder, but its SKILL.md is still a file).
        .filter(|p| p.join("SKILL.md").is_file())
        .collect();
    v.sort();
    v
}

pub fn list(project: Option<&str>) -> Vec<InstalledSkill> {
    let Some(claude) = claude_home() else { return vec![] };
    list_in(&claude, project)
}

fn list_in(claude: &Path, project: Option<&str>) -> Vec<InstalledSkill> {
    let mut out = vec![];
    let root = claude.join("skills");
    out.extend(skill_dirs(&root).iter().filter(|d| d.file_name().is_some_and(|n| n != "synced")).filter_map(|d| read_skill(d, "personal", None)));
    for bucket in fs::read_dir(root.join("synced")).into_iter().flatten().flatten() {
        if bucket.file_name().to_string_lossy().starts_with('.') {
            continue;
        }
        out.extend(skill_dirs(&bucket.path()).iter().filter_map(|d| read_skill(d, "claude.ai", None)));
    }
    // Plugins: the ones Claude Code lists as installed, at the version it installed.
    let installed: serde_json::Value = fs::read_to_string(claude.join("plugins").join("installed_plugins.json")).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default();
    if let Some(plugins) = installed["plugins"].as_object() {
        for (key, installs) in plugins {
            let name = key.split('@').next().unwrap_or(key).to_string();
            let Some(path) = installs.as_array().and_then(|a| a.first()).and_then(|i| i["installPath"].as_str()) else { continue };
            out.extend(skill_dirs(&Path::new(path).join("skills")).iter().filter_map(|d| read_skill(d, "plugin", Some(name.clone()))));
        }
    }
    if let Some(p) = project.filter(|p| !p.is_empty()) {
        let dir = Path::new(p).join(".claude").join("skills");
        if dir != root {
            out.extend(skill_dirs(&dir).iter().filter_map(|d| read_skill(d, "project", None)));
        }
    }
    out
}

// ── Noticing changes ────────────────────────────────────────────────────────
//
// Skills appear without Termium: you copy a folder in, Claude Code writes one (skill-creator),
// `/plugin install` or `npx skills add` runs. Windows change notifications (ReadDirectoryChangesW
// through `notify`) report those, so nothing is polled: no CPU while nothing changes. Only the
// skill folders and the plugin list are watched, never the busy session logs next to them.
// Changes are batched for 250 ms and sent as one `skills-changed` event.

use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use tauri::{AppHandle, Emitter};

struct SkillWatch {
    project: Option<PathBuf>,
    watcher: RecommendedWatcher,
    watched: Vec<PathBuf>,
}

/// What to watch: each skills folder, or the nearest folder that exists so its creation is seen.
fn watch_targets(claude: &Path, project: Option<&Path>) -> Vec<(PathBuf, RecursiveMode)> {
    let mut v = vec![];
    let skills = claude.join("skills");
    if skills.is_dir() {
        v.push((skills, RecursiveMode::Recursive));
    }
    if claude.is_dir() {
        v.push((claude.to_path_buf(), RecursiveMode::NonRecursive));
    }
    let plugins = claude.join("plugins");
    if plugins.is_dir() {
        v.push((plugins, RecursiveMode::NonRecursive));
    }
    if let Some(p) = project {
        let dot = p.join(".claude");
        let s = dot.join("skills");
        if s.is_dir() {
            v.push((s, RecursiveMode::Recursive));
        } else if dot.is_dir() {
            v.push((dot, RecursiveMode::NonRecursive));
        } else if p.is_dir() {
            v.push((p.to_path_buf(), RecursiveMode::NonRecursive));
        }
    }
    v
}

/// A change that can add, remove or rename a skill.
fn relevant(kind: &notify::EventKind, path: &Path, claude: &Path, project: Option<&Path>) -> bool {
    use notify::event::{EventKind, ModifyKind};
    let skills = claude.join("skills");
    // Windows also reports a folder as modified when something in it changes. That something is
    // reported by its own name, and may be nothing to do with skills.
    let touched = matches!(kind, EventKind::Modify(k) if !matches!(k, ModifyKind::Name(_)));
    let plugins = claude.join("plugins");
    if touched && (path == skills || path == plugins || project.is_some_and(|p| path == p.join(".claude") || path == p.join(".claude").join("skills"))) {
        return false;
    }
    if path.starts_with(&skills) {
        // Termium's own half-downloaded skill: only its final move counts.
        return !path.components().any(|c| c.as_os_str().to_string_lossy().starts_with(".termium-add-"));
    }
    // The plugins folder itself: once it's there, the list inside it can be watched.
    if path == plugins || path.file_name().is_some_and(|n| n == "installed_plugins.json") {
        return true;
    }
    project.is_some_and(|p| {
        let dot = p.join(".claude");
        path == dot || path.starts_with(dot.join("skills"))
    })
}

fn arm(w: &mut SkillWatch, claude: &Path) {
    let want = watch_targets(claude, w.project.as_deref());
    for old in std::mem::take(&mut w.watched) {
        let _ = w.watcher.unwatch(&old);
    }
    for (p, mode) in want {
        if w.watcher.watch(&p, mode).is_ok() {
            w.watched.push(p);
        }
    }
}

/// Watch your skills (and `project`'s), replacing an earlier watch. Cheap to call again: the
/// watch is only rebuilt when the project changes.
pub fn watch(app: AppHandle, project: Option<String>) -> Result<(), String> {
    let claude = claude_home().ok_or("No home folder")?;
    let project = project.filter(|p| !p.is_empty()).map(PathBuf::from);
    let mut slot = WATCH.lock();
    if let Some(w) = slot.as_ref() {
        let mut w = w.lock();
        if w.project != project {
            w.project = project;
            arm(&mut w, &claude);
        }
        return Ok(());
    }
    *slot = Some(start_watch(claude, project, move || { let _ = app.emit("skills-changed", ()); })?);
    Ok(())
}

static WATCH: LazyLock<Mutex<Option<std::sync::Arc<Mutex<SkillWatch>>>>> = LazyLock::new(|| Mutex::new(None));

fn start_watch(claude: PathBuf, project: Option<PathBuf>, changed: impl Fn() + Send + 'static) -> Result<std::sync::Arc<Mutex<SkillWatch>>, String> {
    let (tx, rx) = std::sync::mpsc::channel::<notify::Result<notify::Event>>();
    let watcher = notify::recommended_watcher(tx).map_err(|e| e.to_string())?;
    let mut w = SkillWatch { project, watcher, watched: vec![] };
    arm(&mut w, &claude);
    let w = std::sync::Arc::new(Mutex::new(w));
    let weak = std::sync::Arc::downgrade(&w);
    std::thread::Builder::new()
        .name("skills-watch".into())
        .spawn(move || {
            // Ends when the watcher is dropped: its sender closes the channel.
            while let Ok(first) = rx.recv() {
                let mut events = vec![first];
                // Batch: a skill arrives as a folder plus its files, all at once.
                let start = Instant::now();
                while events.len() < 512 && start.elapsed() < Duration::from_secs(1) {
                    let Ok(e) = rx.recv_timeout(Duration::from_millis(250)) else { break };
                    events.push(e);
                }
                let Some(w) = weak.upgrade() else { break };
                let project = w.lock().project.clone();
                let hit = events.iter().flatten().any(|e| e.paths.iter().any(|p| relevant(&e.kind, p, &claude, project.as_deref())));
                if hit {
                    // A skills folder may have just been created: watch inside it from now on.
                    let mut g = w.lock();
                    if watch_targets(&claude, g.project.as_deref()).into_iter().map(|t| t.0).collect::<Vec<_>>() != g.watched {
                        arm(&mut g, &claude);
                    }
                    drop(g);
                    changed();
                }
            }
        })
        .map_err(|e| e.to_string())?;
    Ok(w)
}

// ── Finding ─────────────────────────────────────────────────────────────────

pub fn search(q: &str) -> Result<Vec<FoundSkill>, String> {
    let q = q.trim();
    if q.chars().count() < 2 {
        return Ok(vec![]);
    }
    let mut r = agent().get(SEARCH).query("q", q).query("limit", "40").call().map_err(|e| format!("Couldn't reach skills.sh: {e}"))?;
    if !r.status().is_success() {
        return Err(format!("skills.sh answered {}", r.status()));
    }
    let v: serde_json::Value = serde_json::from_str(&r.body_mut().read_to_string().map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    Ok(v["skills"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|s| !s["isDuplicate"].as_bool().unwrap_or(false))
        .filter_map(|s| {
            Some(FoundSkill {
                id: s["id"].as_str()?.to_string(),
                source: s["source"].as_str()?.to_string(),
                skill_id: s["skillId"].as_str()?.to_string(),
                name: s["name"].as_str().unwrap_or_else(|| s["skillId"].as_str().unwrap_or("")).to_string(),
                installs: s["installs"].as_u64().unwrap_or(0),
            })
        })
        .collect())
}

// ── Fetching from GitHub ────────────────────────────────────────────────────

#[derive(Clone)]
struct TreeFile {
    path: String,
    size: u64,
}

#[derive(Clone)]
struct Repo {
    commit: String,
    files: Vec<TreeFile>,
}

static TREES: LazyLock<Mutex<HashMap<String, (Instant, Repo)>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

fn valid_source(source: &str) -> bool {
    let mut parts = source.split('/');
    let ok = |s: Option<&str>| s.is_some_and(|s| !s.is_empty() && s != "." && s != ".." && s.len() <= 100 && s.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c)));
    ok(parts.next()) && ok(parts.next()) && parts.next().is_none()
}

fn github_error(status: u16, what: &str) -> String {
    match status {
        403 | 429 => "GitHub's limit for anonymous downloads is used up for now. Try again in an hour.".into(),
        404 => format!("{what} isn't on GitHub (or isn't public)."),
        s => format!("GitHub answered {s} for {what}."),
    }
}

fn repo(source: &str) -> Result<Repo, String> {
    if !valid_source(source) {
        return Err("This skill isn't hosted on GitHub, so Termium can't add it. Open it on skills.sh to see how.".into());
    }
    if let Some((at, r)) = TREES.lock().get(source) {
        if at.elapsed() < TREE_TTL {
            return Ok(r.clone());
        }
    }
    let a = agent();
    let mut r = a.get(format!("https://api.github.com/repos/{source}/commits/HEAD")).header("Accept", "application/vnd.github.sha").call().map_err(|e| format!("Couldn't reach GitHub: {e}"))?;
    if !r.status().is_success() {
        return Err(github_error(r.status().as_u16(), source));
    }
    let commit = r.body_mut().read_to_string().map_err(|e| e.to_string())?.trim().to_string();
    if commit.len() != 40 || !commit.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("GitHub sent something unexpected.".into());
    }
    let mut r = a.get(format!("https://api.github.com/repos/{source}/git/trees/{commit}?recursive=1")).header("Accept", "application/vnd.github+json").call().map_err(|e| format!("Couldn't reach GitHub: {e}"))?;
    if !r.status().is_success() {
        return Err(github_error(r.status().as_u16(), source));
    }
    let body = r.body_mut().with_config().limit(50 * 1024 * 1024).read_to_string().map_err(|e| e.to_string())?;
    let v: serde_json::Value = serde_json::from_str(&body).map_err(|e| e.to_string())?;
    // Plain files only: no symlinks (120000) and no submodules (commits).
    let files = v["tree"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|e| e["type"] == "blob" && e["mode"] != "120000")
        .filter_map(|e| Some(TreeFile { path: e["path"].as_str()?.to_string(), size: e["size"].as_u64().unwrap_or(0) }))
        .collect();
    let repo = Repo { commit, files };
    let mut t = TREES.lock();
    t.retain(|_, (at, _)| at.elapsed() < TREE_TTL);
    t.insert(source.to_string(), (Instant::now(), repo.clone()));
    Ok(repo)
}

fn encode_path(p: &str) -> String {
    p.split('/')
        .map(|seg| {
            seg.bytes()
                .map(|b| if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") })
                .collect::<String>()
        })
        .collect::<Vec<_>>()
        .join("/")
}

fn raw(source: &str, commit: &str, path: &str, limit: u64) -> Result<Vec<u8>, String> {
    let mut r = agent().get(format!("https://raw.githubusercontent.com/{source}/{commit}/{}", encode_path(path))).call().map_err(|e| format!("Couldn't download {path}: {e}"))?;
    if !r.status().is_success() {
        return Err(format!("Couldn't download {path} ({}).", r.status()));
    }
    r.body_mut().with_config().limit(limit).read_to_vec().map_err(|e| format!("Couldn't download {path}: {e}"))
}

/// The folder in the repo that holds this skill: its SKILL.md's folder is named after it, or
/// its SKILL.md says that name. Folders under skills/ win when several match.
fn locate(source: &str, repo: &Repo, skill_id: &str) -> Result<String, String> {
    let dirs: Vec<&str> = repo.files.iter().filter_map(|f| if f.path == "SKILL.md" { Some("") } else { f.path.strip_suffix("/SKILL.md") }).collect();
    let base = |d: &str| d.rsplit('/').next().unwrap_or(d).to_string();
    let rank = |d: &&str| (!d.starts_with("skills/") && !d.contains("/skills/"), d.matches('/').count());
    let mut named: Vec<&str> = dirs.iter().copied().filter(|d| base(d).eq_ignore_ascii_case(skill_id) || (d.is_empty() && source.rsplit('/').next().is_some_and(|r| r.eq_ignore_ascii_case(skill_id)))).collect();
    named.sort_by_key(rank);
    if let Some(d) = named.first() {
        return Ok(d.to_string());
    }
    // Look inside: the folder may be named differently from the skill.
    let mut candidates = dirs.clone();
    candidates.sort_by_key(rank);
    candidates.truncate(40);
    // Read them in parallel; the best-ranked match wins.
    let names: Vec<Mutex<Option<String>>> = candidates.iter().map(|_| Mutex::new(None)).collect();
    let next = std::sync::atomic::AtomicUsize::new(0);
    std::thread::scope(|s| {
        for _ in 0..candidates.len().min(8) {
            s.spawn(|| loop {
                let i = next.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                let Some(d) = candidates.get(i) else { break };
                let md = if d.is_empty() { "SKILL.md".to_string() } else { format!("{d}/SKILL.md") };
                if let Ok(b) = raw(source, &repo.commit, &md, 256 * 1024) {
                    *names[i].lock() = front_matter(&String::from_utf8_lossy(&b)).0;
                }
            });
        }
    });
    candidates
        .iter()
        .zip(names)
        .find(|(_, n)| n.lock().as_deref().is_some_and(|n| n.eq_ignore_ascii_case(skill_id)))
        .map(|(d, _)| d.to_string())
        .ok_or_else(|| format!("Couldn't find the skill \"{skill_id}\" in {source}."))
}

fn files_under<'a>(repo: &'a Repo, dir: &str) -> Vec<&'a TreeFile> {
    repo.files.iter().filter(|f| if dir.is_empty() { true } else { f.path.starts_with(&format!("{dir}/")) }).collect()
}

fn relative<'a>(dir: &str, path: &'a str) -> &'a str {
    if dir.is_empty() { path } else { &path[dir.len() + 1..] }
}

/// A folder name Claude Code will accept: lowercase letters, digits and dashes.
fn folder_name(name: &str) -> String {
    let mut s: String = name.trim().to_lowercase().chars().map(|c| if c.is_ascii_alphanumeric() || c == '_' { c } else { '-' }).collect();
    while s.contains("--") {
        s = s.replace("--", "-");
    }
    s.trim_matches('-').chars().take(64).collect()
}

fn is_script(path: &str) -> bool {
    let ext = path.rsplit('.').next().unwrap_or("").to_lowercase();
    ["py", "js", "mjs", "cjs", "ts", "sh", "bash", "ps1", "psm1", "bat", "cmd", "exe", "dll", "rb", "pl", "php", "jar", "vbs"].contains(&ext.as_str())
}

pub fn preview(source: &str, skill_id: &str) -> Result<Preview, String> {
    let repo = repo(source)?;
    let dir = locate(source, &repo, skill_id)?;
    let files = files_under(&repo, &dir);
    let md = if dir.is_empty() { "SKILL.md".to_string() } else { format!("{dir}/SKILL.md") };
    let bytes = raw(source, &repo.commit, &md, 1024 * 1024)?;
    let text = String::from_utf8_lossy(&bytes).into_owned();
    let (name, description) = front_matter(&text);
    let name = name.unwrap_or_else(|| skill_id.to_string());
    let installed = skills_dir().map(|d| d.join(folder_name(&name)).join("SKILL.md").is_file()).unwrap_or(false);
    let content: String = text.chars().take(40_000).collect();
    Ok(Preview {
        commit: repo.commit.clone(),
        description: description.unwrap_or_default(),
        source: source.to_string(),
        skill_id: skill_id.to_string(),
        url: format!("https://github.com/{source}/tree/{}/{}", repo.commit, encode_path(&dir)),
        repo_path: if dir.is_empty() { "/".into() } else { dir.clone() },
        files: files.len(),
        bytes: files.iter().map(|f| f.size).sum(),
        has_scripts: files.iter().any(|f| is_script(&f.path)),
        content,
        installed,
        name,
    })
}

/// Only normal path parts: nothing that climbs out of the skill's folder or names a drive.
fn safe_relative(rel: &str) -> Option<PathBuf> {
    let p = Path::new(rel);
    if rel.is_empty() || rel.contains('\\') || rel.contains(':') {
        return None;
    }
    let mut out = PathBuf::new();
    for c in p.components() {
        match c {
            Component::Normal(s) => {
                let name = s.to_str()?;
                let stem = name.split('.').next()?.trim_end().to_ascii_uppercase();
                if name.ends_with(['.', ' ']) || name.contains(['<', '>', '"', '|', '?', '*'])
                    || matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
                    || (stem.len() == 4 && (stem.starts_with("COM") || stem.starts_with("LPT")) && stem.as_bytes()[3].is_ascii_digit())
                { return None; }
                out.push(s);
            }
            _ => return None,
        }
    }
    Some(out)
}

pub fn install(source: &str, skill_id: &str, commit: &str) -> Result<InstalledSkill, String> {
    let root = skills_dir()?;
    install_into(&root, source, skill_id, commit)
}

fn install_into(root: &Path, source: &str, skill_id: &str, commit: &str) -> Result<InstalledSkill, String> {
    let repo = repo(source)?;
    if repo.commit != commit {
        return Err("This skill changed since preview. Open it again to review the new version.".into());
    }
    let dir = locate(source, &repo, skill_id)?;
    let files = files_under(&repo, &dir);
    if files.len() > MAX_FILES {
        return Err(format!("This skill has {} files; Termium adds skills of up to {MAX_FILES}.", files.len()));
    }
    let total: u64 = files.iter().map(|f| f.size).sum();
    if total > MAX_BYTES {
        return Err(format!("This skill is {} MB; Termium adds skills of up to {} MB.", total / 1024 / 1024, MAX_BYTES / 1024 / 1024));
    }
    let md = if dir.is_empty() { "SKILL.md".to_string() } else { format!("{dir}/SKILL.md") };
    let skill_md = raw(source, &repo.commit, &md, 1024 * 1024)?;
    let name = front_matter(&String::from_utf8_lossy(&skill_md)).0.unwrap_or_else(|| skill_id.to_string());
    let folder = folder_name(&name);
    if folder.is_empty() || folder == "synced" || safe_relative(&folder).is_none() {
        return Err("This skill's name can't be used as a folder name.".into());
    }
    let target = root.join(&folder);
    if target.exists() {
        return Err(format!("You already have a skill called \"{folder}\"."));
    }
    fs::create_dir_all(root).map_err(|e| e.to_string())?;
    // Download into a hidden folder first, so a failed download never leaves half a skill.
    let mut salt = [0u8; 16];
    getrandom::fill(&mut salt).map_err(|e| e.to_string())?;
    let staging = root.join(format!(".termium-add-{:032x}", u128::from_le_bytes(salt)));
    fs::create_dir(&staging).map_err(|e| e.to_string())?;
    let result = (|| -> Result<(), String> {
        let wanted: Vec<(&TreeFile, PathBuf)> = files
            .iter()
            .map(|f| safe_relative(relative(&dir, &f.path)).map(|path| (*f, path)).ok_or("Unsupported skill file path"))
            .collect::<Result<Vec<_>, _>>()?.into_iter()
            // A repo-root skill brings the whole repo: leave out its git and CI folders.
            .filter(|(_, rel)| !(dir.is_empty() && rel.components().next().is_some_and(|c| c.as_os_str().to_string_lossy().starts_with('.'))))
            .collect();
        let mut names = std::collections::HashSet::new();
        for (_, rel) in &wanted {
            let name = rel.to_string_lossy().to_lowercase();
            if name == ORIGIN.to_lowercase() || !names.insert(name) {
                return Err("Conflicting skill file names on Windows.".into());
            }
        }
        // Several downloads at once: a skill is often a dozen small files, and each one is a
        // round trip to GitHub.
        let next = std::sync::atomic::AtomicUsize::new(0);
        let failed: Mutex<Option<String>> = Mutex::new(None);
        std::thread::scope(|s| {
            for _ in 0..wanted.len().min(8) {
                s.spawn(|| loop {
                    let i = next.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                    if i >= wanted.len() || failed.lock().is_some() {
                        break;
                    }
                    let (f, rel) = &wanted[i];
                    let got = if f.path == md { Ok(skill_md.clone()) } else { raw(source, &repo.commit, &f.path, MAX_BYTES) };
                    let dest = staging.join(rel);
                    let done = got.and_then(|data| {
                        if let Some(parent) = dest.parent() {
                            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
                        }
                        use std::io::Write;
                        fs::OpenOptions::new().create_new(true).write(true).open(&dest)
                            .and_then(|mut file| file.write_all(&data)).map_err(|e| e.to_string())
                    });
                    if let Err(e) = done {
                        failed.lock().get_or_insert(e);
                    }
                });
            }
        });
        if let Some(e) = failed.into_inner() {
            return Err(e);
        }
        let origin = serde_json::json!({ "source": source, "skillId": skill_id, "commit": repo.commit, "path": dir, "addedBy": "Termium" });
        fs::write(staging.join(ORIGIN), serde_json::to_vec_pretty(&origin).unwrap_or_default()).map_err(|e| e.to_string())?;
        if !staging.join("SKILL.md").is_file() {
            return Err("The download didn't include SKILL.md.".into());
        }
        if target.exists() {
            return Err("A skill with this name was added during download.".into());
        }
        fs::rename(&staging, &target).map_err(|e| format!("Couldn't put the skill in place: {e}"))
    })();
    if let Err(e) = result {
        let _ = fs::remove_dir_all(&staging);
        return Err(e);
    }
    read_skill(&target, "personal", None).ok_or_else(|| "The skill was added but couldn't be read back.".into())
}

pub fn remove(path: &str) -> Result<(), String> {
    let root = skills_dir()?;
    let p = Path::new(path);
    // Only one of your own skills: a folder directly in <claude>/skills that holds a SKILL.md.
    let inside = p.parent().is_some_and(|parent| same_path(parent, &root));
    let name = p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    if !inside || name.starts_with('.') || name.eq_ignore_ascii_case("synced") || !p.join("SKILL.md").is_file() {
        return Err("Termium only removes skills you added yourself.".into());
    }
    recycle(p)
}

fn same_path(a: &Path, b: &Path) -> bool {
    let n = |p: &Path| p.to_string_lossy().replace('/', "\\").trim_end_matches('\\').to_lowercase();
    n(a) == n(b)
}

/// Move a folder to the Recycle Bin, so removing a skill can be undone.
fn recycle(p: &Path) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::UI::Shell::{SHFileOperationW, FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_NOERRORUI, FOF_SILENT, FO_DELETE, SHFILEOPSTRUCTW};
    let mut from: Vec<u16> = p.as_os_str().encode_wide().collect();
    from.extend([0, 0]); // a list of paths, ended by an empty one
    let mut op = SHFILEOPSTRUCTW {
        hwnd: std::ptr::null_mut(),
        wFunc: FO_DELETE,
        pFrom: from.as_ptr(),
        pTo: std::ptr::null(),
        fFlags: (FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_NOERRORUI | FOF_SILENT) as u16,
        fAnyOperationsAborted: 0,
        hNameMappings: std::ptr::null_mut(),
        lpszProgressTitle: std::ptr::null(),
    };
    // SAFETY: `op` points at a double-NUL-terminated path list that outlives the call.
    let r = unsafe { SHFileOperationW(&mut op) };
    if r != 0 || op.fAnyOperationsAborted != 0 {
        return Err(format!("Couldn't move it to the Recycle Bin (error {r})."));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_front_matter() {
        assert_eq!(front_matter("---\nname: pdf\ndescription: Work with PDFs.\n---\n# x"), (Some("pdf".into()), Some("Work with PDFs.".into())));
        assert_eq!(front_matter("---\nname: \"x-y\"\ndescription: 'Quoted: yes'\n---"), (Some("x-y".into()), Some("Quoted: yes".into())));
        assert_eq!(front_matter("---\nname: a\ndescription: >\n  Folded over\n  two lines.\nlicense: MIT\n---"), (Some("a".into()), Some("Folded over two lines.".into())));
        assert_eq!(front_matter("\u{feff}---\r\nname: crlf\r\n---\r\n"), (Some("crlf".into()), None));
        assert_eq!(front_matter("# no front matter"), (None, None));
        // `name` must be its own key, not a prefix of another one.
        assert_eq!(front_matter("---\nnamespace: z\nname: real\n---").0.as_deref(), Some("real"));
    }

    #[test]
    fn names_and_paths_stay_safe() {
        assert!(valid_source("anthropics/skills"));
        assert!(!valid_source("open.feishu.cn"));
        assert!(!valid_source("../etc"));
        assert!(!valid_source("a/b/c"));
        assert!(!valid_source("a/.."));
        assert_eq!(folder_name("Frontend Design!"), "frontend-design");
        assert_eq!(folder_name("../../x"), "x");
        assert!(safe_relative("scripts/run.py").is_some());
        assert!(safe_relative("../x").is_none());
        assert!(safe_relative("tools/NUL.txt").is_none());
        assert!(safe_relative("folder./cmd").is_none());
        assert!(safe_relative("a/../../x").is_none());
        assert!(safe_relative("C:/x").is_none());
        assert!(safe_relative("a\\..\\x").is_none());
        assert!(safe_relative("/abs").is_none());
        assert_eq!(encode_path("skills/my skill/SKILL.md"), "skills/my%20skill/SKILL.md");
    }

    #[test]
    fn finds_the_skill_folder_by_name() {
        let r = Repo { commit: "0".repeat(40), files: ["README.md", "skills/pdf/SKILL.md", "skills/pdf/scripts/a.py", "old/pdf/SKILL.md", "skills/docx/SKILL.md"].iter().map(|p| TreeFile { path: p.to_string(), size: 1 }).collect() };
        assert_eq!(locate("anthropics/skills", &r, "pdf").unwrap(), "skills/pdf");
        assert_eq!(locate("anthropics/skills", &r, "DOCX").unwrap(), "skills/docx");
        assert_eq!(files_under(&r, "skills/pdf").len(), 2);
        assert_eq!(relative("skills/pdf", "skills/pdf/scripts/a.py"), "scripts/a.py");
        let root = Repo { commit: "0".repeat(40), files: vec![TreeFile { path: "SKILL.md".into(), size: 1 }] };
        assert_eq!(locate("someone/grill-me", &root, "grill-me").unwrap(), "");
    }

    fn scratch(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("termium-skills-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    fn skill(dir: &Path, name: &str) {
        fs::create_dir_all(dir).unwrap();
        fs::write(dir.join("SKILL.md"), format!("---\nname: {name}\ndescription: d\n---\n")).unwrap();
    }

    #[test]
    fn lists_skills_linked_in_from_elsewhere() {
        // `npx skills add` and hand-made setups link a skill's folder into ~/.claude/skills.
        let root = scratch("linked");
        let claude = root.join("claude");
        skill(&root.join("store").join("linked-one"), "linked-one");
        fs::create_dir_all(claude.join("skills")).unwrap();
        let ok = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(claude.join("skills").join("linked-one"))
            .arg(root.join("store").join("linked-one"))
            .output()
            .unwrap()
            .status
            .success();
        assert!(ok, "couldn't make a junction");
        let names: Vec<String> = list_in(&claude, None).into_iter().map(|s| s.name).collect();
        assert_eq!(names, ["linked-one"]);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn notices_skills_added_from_outside_and_ignores_session_logs() {
        let root = scratch("watch");
        let claude = root.join("claude");
        let project = root.join("proj");
        fs::create_dir_all(claude.join("skills")).unwrap();
        fs::create_dir_all(claude.join("projects").join("x")).unwrap();
        fs::create_dir_all(&project).unwrap();
        let (tx, rx) = std::sync::mpsc::channel();
        let _w = start_watch(claude.clone(), Some(project.clone()), move || { let _ = tx.send(()); }).unwrap();
        let wait = || rx.recv_timeout(Duration::from_secs(3)).is_ok();
        let quiet = || rx.recv_timeout(Duration::from_millis(900)).is_err();

        // Claude Code writing its logs and history: nothing.
        fs::write(claude.join("history.jsonl"), "{}\n").unwrap();
        fs::write(claude.join("projects").join("x").join("s.jsonl"), "{}\n").unwrap();
        fs::write(project.join("notes.txt"), "x").unwrap();
        assert!(quiet(), "a log write counted as a skill change");

        // A new personal skill, made by hand or by Claude: noticed.
        skill(&claude.join("skills").join("handmade"), "handmade");
        assert!(wait(), "missed a new personal skill");
        // Edited: noticed (its name or description may have changed).
        fs::write(claude.join("skills").join("handmade").join("SKILL.md"), "---\nname: renamed\n---\n").unwrap();
        assert!(wait(), "missed an edited skill");
        // Termium's own half-finished download: not yet.
        fs::create_dir_all(claude.join("skills").join(".termium-add-x-1")).unwrap();
        fs::write(claude.join("skills").join(".termium-add-x-1").join("SKILL.md"), "x").unwrap();
        assert!(quiet(), "a half-downloaded skill counted");

        // A project that had no .claude folder gets a skill: noticed, and found.
        skill(&project.join(".claude").join("skills").join("local"), "local");
        assert!(wait(), "missed a new project skill");
        std::thread::sleep(Duration::from_millis(300));
        let names: Vec<String> = list_in(&claude, Some(&project.to_string_lossy())).into_iter().map(|s| s.name).collect();
        assert!(names.contains(&"local".to_string()) && names.contains(&"renamed".to_string()), "{names:?}");
        // …and from then on it's watched inside, too.
        skill(&project.join(".claude").join("skills").join("second"), "second");
        assert!(wait(), "missed a second project skill");

        // A plugin installed with /plugin.
        fs::create_dir_all(claude.join("plugins")).unwrap();
        std::thread::sleep(Duration::from_millis(400));
        let _ = rx.try_recv();
        fs::write(claude.join("plugins").join("installed_plugins.json"), "{}").unwrap();
        assert!(wait(), "missed a plugin install");

        // Removed.
        fs::remove_dir_all(claude.join("skills").join("handmade")).unwrap();
        assert!(wait(), "missed a removed skill");
        drop(_w);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn lists_installed_skills_by_where_they_live() {
        let claude = std::env::temp_dir().join(format!("termium-skills-{}", std::process::id()));
        let _ = fs::remove_dir_all(&claude);
        let mk = |dir: PathBuf, md: &str| { fs::create_dir_all(&dir).unwrap(); fs::write(dir.join("SKILL.md"), md).unwrap(); };
        mk(claude.join("skills").join("mine"), "---\nname: mine\ndescription: Mine.\n---");
        mk(claude.join("skills").join(".trash").join("gone"), "---\nname: gone\n---");
        fs::create_dir_all(claude.join("skills").join("no-skill-md")).unwrap();
        mk(claude.join("skills").join("synced").join("bucket1").join("pdf"), "---\nname: pdf\n---");
        let plugin = claude.join("plugins").join("cache").join("p1");
        mk(plugin.join("skills").join("tdd"), "---\nname: tdd\n---");
        fs::write(claude.join("plugins").join("installed_plugins.json"), serde_json::json!({ "version": 2, "plugins": { "superpowers@market": [{ "installPath": plugin }] } }).to_string()).unwrap();
        let project = claude.join("proj");
        mk(project.join(".claude").join("skills").join("local"), "no front matter");
        let got: Vec<(String, &str, Option<String>, bool)> = list_in(&claude, Some(&project.to_string_lossy())).into_iter().map(|s| (s.name, s.scope, s.plugin, s.removable)).collect();
        assert_eq!(got, vec![
            ("mine".into(), "personal", None, true),
            ("pdf".into(), "claude.ai", None, false),
            ("tdd".into(), "plugin", Some("superpowers".into()), false),
            ("local".into(), "project", None, false),
        ]);
        let _ = fs::remove_dir_all(&claude);
    }
}

#[cfg(test)]
mod live {
    /// Against the real services: cargo test skills::live -- --ignored --nocapture
    #[test]
    #[ignore]
    fn search_preview_and_install() {
        let found = super::search("pdf").unwrap();
        println!("search: {:?}", found.iter().take(3).collect::<Vec<_>>());
        assert!(found.iter().any(|s| s.source == "anthropics/skills" && s.skill_id == "pdf"));
        let p = super::preview("anthropics/skills", "pdf").unwrap();
        println!("preview: {} — {} files, {} bytes, scripts {}, at {}", p.name, p.files, p.bytes, p.has_scripts, p.repo_path);
        assert_eq!(p.repo_path, "skills/pdf");
        let root = std::path::PathBuf::from(std::env::var("TERMIUM_SKILLS_TEST_DIR").expect("set TERMIUM_SKILLS_TEST_DIR to a scratch folder"));
        let s = super::install_into(&root, "anthropics/skills", "pdf", &p.commit).unwrap();
        println!("installed: {} at {}", s.name, s.path);
        assert!(root.join("pdf").join("SKILL.md").is_file());
        assert!(super::install_into(&root, "anthropics/skills", "pdf", &p.commit).is_err());
    }
}
