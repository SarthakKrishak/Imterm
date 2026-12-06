//! Clipboard, git, editor, file and settings helpers.

use crate::profiles::{find_in_path, hidden};
use parking_lot::{Condvar, Mutex};
use serde::Serialize;
use std::collections::HashMap;
use std::path::{Component, Path, PathBuf};
use std::process::Command;
use std::sync::LazyLock;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

fn now_ms() -> u128 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0)
}

// ── Clipboard ──────────────────────────────────────────────────────────────

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ClipboardContent {
    pub text: Option<String>,
    pub image_path: Option<String>,
}

pub fn clipboard_read() -> Result<ClipboardContent, String> {
    let mut cb = arboard::Clipboard::new().map_err(|e| e.to_string())?;
    if let Ok(t) = cb.get_text() {
        if !t.is_empty() {
            return Ok(ClipboardContent { text: Some(t), image_path: None });
        }
    }
    if let Ok(img) = cb.get_image() {
        let dir = std::env::temp_dir().join("termium");
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        prune_old_pastes(&dir);
        let path = dir.join(format!("paste-{}.png", now_ms()));
        let buf = image::RgbaImage::from_raw(img.width as u32, img.height as u32, img.bytes.into_owned())
            .ok_or("clipboard image had an unexpected size")?;
        buf.save(&path).map_err(|e| e.to_string())?;
        return Ok(ClipboardContent { text: None, image_path: Some(path.to_string_lossy().into_owned()) });
    }
    Ok(ClipboardContent::default())
}

/// Pasted screenshots are kept a week (an agent may re-read one when it resumes), then removed.
fn prune_old_pastes(dir: &Path) {
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    let max_age = Duration::from_secs(7 * 24 * 3600);
    for e in rd.flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        if !(name.starts_with("paste-") && name.ends_with(".png")) {
            continue;
        }
        let old = e.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).is_some_and(|age| age > max_age);
        if old {
            let _ = std::fs::remove_file(e.path());
        }
    }
}

pub fn clipboard_write(text: &str) -> Result<(), String> {
    let mut cb = arboard::Clipboard::new().map_err(|e| e.to_string())?;
    cb.set_text(text.to_string()).map_err(|e| e.to_string())
}

// ── Git ────────────────────────────────────────────────────────────────────

/// Base command for every git call Termium makes on its own.
/// * `--no-optional-locks`: background polling must never hold `index.lock` while an agent commits.
/// * `core.fsmonitor=false`: a repo's own config must not make Termium start a program just
///   because the folder was opened as a space (a known attack on tools that poll `git status`).
fn git_cmd(dir: &str) -> Command {
    let mut c = Command::new("git");
    c.args(["--no-optional-locks", "-c", "core.fsmonitor=false", "-C"]).arg(dir);
    c
}

fn git(dir: &str, args: &[&str]) -> Result<String, String> {
    let out = hidden(git_cmd(dir).args(args)).output().map_err(|e| format!("git not available: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitInfo {
    pub is_repo: bool,
    pub root: Option<String>,
    pub branch: Option<String>,
    pub changed: usize,
}

/// Polled every few seconds for every space, so it costs two git processes, not three.
pub fn git_info(path: &str) -> GitInfo {
    let Ok(root) = git(path, &["rev-parse", "--show-toplevel"]) else {
        return GitInfo { is_repo: false, root: None, branch: None, changed: 0 };
    };
    let (branch, changed) = git(path, &["status", "--porcelain=v1", "--branch"]).map(|s| parse_status_branch(&s)).unwrap_or((None, 0));
    GitInfo { is_repo: true, root: Some(root.trim().replace('/', "\\")), branch, changed }
}

/// `git status --porcelain --branch`: the `## …` header names the branch and every other
/// line is one changed path. Handles `main...origin/main [ahead 1]`, unborn branches
/// (`No commits yet on main`, or `Initial commit on main` on older git) and `HEAD (no branch)`.
fn parse_status_branch(s: &str) -> (Option<String>, usize) {
    let mut branch = None;
    let mut changed = 0;
    for l in s.lines() {
        if let Some(h) = l.strip_prefix("## ") {
            let h = h.strip_prefix("No commits yet on ").or_else(|| h.strip_prefix("Initial commit on ")).unwrap_or(h);
            let name = if h.starts_with("HEAD (") { "HEAD" } else { h.split("...").next().unwrap_or(h).split(' ').next().unwrap_or(h) };
            if !name.is_empty() {
                branch = Some(name.to_string());
            }
        } else if !l.is_empty() {
            changed += 1;
        }
    }
    (branch, changed)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangedFile {
    pub path: String,
    pub status: String,
    pub added: Option<u32>,
    pub removed: Option<u32>,
}

pub fn git_changes(path: &str) -> Result<Vec<ChangedFile>, String> {
    let status = git(path, &["status", "--porcelain=v1", "-z", "-uall"])?;
    // -z: paths come out verbatim (no C-quoting of non-ASCII names), matching `status -z`.
    let nums = git(path, &["diff", "HEAD", "--numstat", "-z", "--no-ext-diff", "--no-textconv"]).map(|s| parse_numstat_z(&s)).unwrap_or_default();
    let mut out = vec![];
    let mut entries = status.split('\0').filter(|e| !e.is_empty());
    while let Some(e) = entries.next() {
        if e.len() < 4 {
            continue;
        }
        let code = e[..2].to_string();
        let file = e[3..].to_string();
        if code.starts_with('R') || code.starts_with('C') {
            entries.next(); // skip the original name
        }
        let (added, removed) = nums.get(&file).cloned().unwrap_or((None, None));
        out.push(ChangedFile { path: file, status: code.trim().to_string(), added, removed });
    }
    Ok(out)
}

/// `added\tremoved\tpath\0`, or for renames and copies `added\tremoved\t\0old\0new\0`.
/// Keyed by the (new) path. Binary files report `-`, which becomes None.
fn parse_numstat_z(s: &str) -> HashMap<String, (Option<u32>, Option<u32>)> {
    let mut nums = HashMap::new();
    let mut it = s.split('\0');
    while let Some(rec) = it.next() {
        if rec.is_empty() {
            continue;
        }
        let mut f = rec.splitn(3, '\t');
        let a = f.next().and_then(|v| v.trim().parse().ok());
        let r = f.next().and_then(|v| v.parse().ok());
        let mut file = f.next().unwrap_or("").to_string();
        if file.is_empty() {
            let _old = it.next();
            file = it.next().unwrap_or("").to_string();
        }
        if !file.is_empty() {
            nums.insert(file, (a, r));
        }
    }
    nums
}

/// A repo-relative path from the UI must stay inside the repo: no drive, no root, no `..`.
fn repo_relative(file: &str) -> Result<&Path, String> {
    let rel = Path::new(file);
    let ok = !file.is_empty() && !rel.has_root() && rel.components().all(|c| matches!(c, Component::Normal(_) | Component::CurDir));
    if ok {
        Ok(rel)
    } else {
        Err("invalid path".into())
    }
}

/// Paths from `git status --porcelain` are relative to the repo root, not to the space
/// folder (which can be a subfolder of the repo), so the diff runs from the root.
pub fn git_diff(path: &str, file: &str, untracked: bool) -> Result<String, String> {
    let rel = repo_relative(file)?;
    let root = git(path, &["rev-parse", "--show-toplevel"])?.trim().to_string();
    if untracked {
        let full = Path::new(&root).join(rel);
        let meta = std::fs::symlink_metadata(&full).map_err(|e| e.to_string())?;
        if !meta.is_file() {
            return Ok("(not a regular file)".into());
        }
        if meta.len() > 2 * 1024 * 1024 {
            return Ok("(file too large to preview)".into());
        }
        let content = std::fs::read(&full).map_err(|e| e.to_string())?;
        if content.contains(&0) {
            return Ok("(binary file)".into());
        }
        let text = String::from_utf8_lossy(&content);
        let mut s = format!("+++ b/{file} (new file)\n");
        for l in text.lines() {
            s.push('+');
            s.push_str(l);
            s.push('\n');
        }
        return Ok(s);
    }
    let diff = |extra: &[&str]| {
        let mut args = vec!["diff", "--no-ext-diff", "--no-textconv"];
        args.extend_from_slice(extra);
        args.extend_from_slice(&["--", file]);
        git(&root, &args)
    };
    diff(&["HEAD"]).or_else(|_| diff(&[]))
}

/// Branch names go straight into `git worktree add`: refuse anything git would read as an
/// option or expand (`-x`, `@{-1}`), then let git itself validate the rest.
fn check_branch(root: &str, branch: &str) -> Result<(), String> {
    let bad = branch.is_empty() || branch.len() > 200 || branch.starts_with('-') || branch.contains("@{") || branch.chars().any(|c| c.is_control());
    if bad || git(root, &["check-ref-format", "--branch", branch]).is_err() {
        return Err(format!("“{branch}” isn't a valid branch name"));
    }
    Ok(())
}

pub fn git_worktree_add(repo: &str, branch: &str) -> Result<String, String> {
    let root = git(repo, &["rev-parse", "--show-toplevel"])?.trim().replace('/', "\\");
    check_branch(&root, branch)?;
    let root_path = PathBuf::from(&root);
    let name = root_path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| "repo".into());
    let safe: String = branch.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.' { c } else { '-' }).collect();
    let parent = root_path.parent().unwrap_or(&root_path);
    let dir = parent.join(format!("{name}.worktrees")).join(&safe);
    let dir_s = dir.to_string_lossy().into_owned();
    let exists = git(&root, &["rev-parse", "--verify", "--quiet", &format!("refs/heads/{branch}")]).is_ok();
    if exists {
        git(&root, &["worktree", "add", &dir_s, branch])?;
    } else {
        git(&root, &["worktree", "add", "-b", branch, &dir_s])?;
    }
    Ok(dir_s)
}

// ── Checkpoints ────────────────────────────────────────────────────────────
// A checkpoint is a commit of the whole working tree (tracked + untracked, honouring
// .gitignore) built with a temporary index, so your staging area is never touched,
// stored under refs/termium/checkpoints/<ms>. It doesn't appear in `git log` or on any branch.

fn git_env(dir: &str, args: &[&str], env: &[(&str, &str)]) -> Result<String, String> {
    let mut c = git_cmd(dir);
    c.args(args);
    for (k, v) in env {
        c.env(k, v);
    }
    let out = hidden(&mut c).output().map_err(|e| format!("git not available: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

/// Object ids from the UI are passed to git as revisions: only plain hex is accepted, so a
/// value like `--output=<file>` can never be read as an option.
fn check_sha(sha: &str) -> Result<(), String> {
    if (7..=64).contains(&sha.len()) && sha.chars().all(|c| c.is_ascii_hexdigit()) {
        Ok(())
    } else {
        Err("invalid checkpoint".into())
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Checkpoint {
    pub id: String,
    pub sha: String,
    pub label: String,
    pub at: u64,
}

/// Returns None when the working tree is identical to the last checkpoint/HEAD and `force` is false.
pub fn checkpoint_create(path: &str, label: &str, force: bool) -> Result<Option<Checkpoint>, String> {
    let root = git(path, &["rev-parse", "--show-toplevel"])?.trim().to_string();
    let head = git(&root, &["rev-parse", "--verify", "--quiet", "HEAD"]).ok().map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
    let ms = now_ms();
    // Unique per call: two checkpoints in the same millisecond must not share an index file.
    static SEQ: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    let seq = SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let index = std::env::temp_dir().join(format!("termium-ckpt-{}-{ms}-{seq}.idx", std::process::id()));
    let index_s = index.to_string_lossy().into_owned();
    let env = [("GIT_INDEX_FILE", index_s.as_str())];
    let result = (|| {
        if let Some(h) = &head {
            git_env(&root, &["read-tree", h], &env)?;
        }
        git_env(&root, &["add", "-A", "--", "."], &env)?;
        let tree = git_env(&root, &["write-tree"], &env)?;
        if !force {
            let base = git(&root, &["for-each-ref", "--sort=-refname", "--count=1", "--format=%(objectname)", "refs/termium/checkpoints", "refs/imterm/checkpoints"])
                .ok()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .or_else(|| head.clone());
            if let Some(b) = base {
                if git(&root, &["rev-parse", &format!("{b}^{{tree}}")]).map(|t| t.trim() == tree).unwrap_or(false) {
                    return Ok(None);
                }
            }
        }
        let msg = format!("Termium checkpoint: {}", if label.trim().is_empty() { "Manual" } else { label.trim() });
        let ident = [
            ("GIT_AUTHOR_NAME", "Termium"),
            ("GIT_AUTHOR_EMAIL", "checkpoints@termium.local"),
            ("GIT_COMMITTER_NAME", "Termium"),
            ("GIT_COMMITTER_EMAIL", "checkpoints@termium.local"),
        ];
        let mut args: Vec<&str> = vec!["commit-tree", &tree, "-m", &msg];
        if let Some(h) = &head {
            args.push("-p");
            args.push(h);
        }
        let sha = git_env(&root, &args, &ident)?;
        let id = format!("refs/termium/checkpoints/{ms}");
        git(&root, &["update-ref", &id, &sha])?;
        Ok(Some(Checkpoint { id, sha, label: msg.trim_start_matches("Termium checkpoint: ").to_string(), at: ms as u64 }))
    })();
    let _ = std::fs::remove_file(&index);
    result
}

pub fn checkpoint_list(path: &str) -> Result<Vec<Checkpoint>, String> {
    let out = git(path, &["for-each-ref", "--sort=-refname", "--format=%(refname)%09%(objectname)%09%(contents:subject)", "refs/termium/checkpoints", "refs/imterm/checkpoints"])?;
    Ok(out
        .lines()
        .filter_map(|l| {
            let mut it = l.split('\t');
            let id = it.next()?.to_string();
            let sha = it.next()?.to_string();
            let label = it.next().unwrap_or("").trim_start_matches("Termium checkpoint: ").trim_start_matches("Imterm checkpoint: ").to_string();
            let at = id.rsplit('/').next()?.parse().ok()?;
            Some(Checkpoint { id, sha, label, at })
        })
        .collect::<Vec<_>>())
        .map(|mut v| {
            v.sort_by_key(|c| std::cmp::Reverse(c.at));
            v
        })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreResult {
    pub safety: Option<Checkpoint>,
    pub kept_new_files: Vec<String>,
}

/// Restores every file in the checkpoint. A safety checkpoint of the current state is
/// taken first, so a restore can itself be undone. Files created after the checkpoint are kept.
pub fn checkpoint_restore(path: &str, sha: &str) -> Result<RestoreResult, String> {
    check_sha(sha)?;
    let root = git(path, &["rev-parse", "--show-toplevel"])?.trim().to_string();
    let safety = checkpoint_create(&root, "Before restore", false)?;
    git(&root, &["restore", &format!("--source={sha}"), "--worktree", "--", ":/"])?;
    let in_ckpt: std::collections::HashSet<String> = git(&root, &["ls-tree", "-r", "--name-only", sha])?.lines().map(String::from).collect();
    let untracked = git(&root, &["ls-files", "--others", "--exclude-standard"]).unwrap_or_default();
    let kept_new_files = untracked.lines().filter(|f| !in_ckpt.contains(*f)).map(String::from).collect();
    Ok(RestoreResult { safety, kept_new_files })
}

pub fn checkpoint_delete(path: &str, id: &str) -> Result<(), String> {
    // refs/imterm/…: checkpoints made before the rename to Termium.
    let ok = id
        .strip_prefix("refs/termium/checkpoints/")
        .or_else(|| id.strip_prefix("refs/imterm/checkpoints/"))
        .is_some_and(|n| !n.is_empty() && n.chars().all(|c| c.is_ascii_digit()));
    if !ok {
        return Err("invalid checkpoint".into());
    }
    git(path, &["update-ref", "-d", id]).map(|_| ())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CheckpointStat {
    pub files: usize,
    pub added: u32,
    pub removed: u32,
}

/// What changed between a checkpoint and the current working tree.
pub fn checkpoint_stat(path: &str, sha: &str) -> Result<CheckpointStat, String> {
    check_sha(sha)?;
    let out = git(path, &["diff", "--numstat", "--no-ext-diff", "--no-textconv", sha])?;
    let mut s = CheckpointStat { files: 0, added: 0, removed: 0 };
    for l in out.lines() {
        let mut it = l.split('\t');
        s.files += 1;
        s.added += it.next().and_then(|v| v.parse().ok()).unwrap_or(0);
        s.removed += it.next().and_then(|v| v.parse().ok()).unwrap_or(0);
    }
    Ok(s)
}

// ── Opening things ─────────────────────────────────────────────────────────

/// `explorer.exe <path>` *runs* a program or script when given one, so only folders go here.
pub fn open_folder(path: &str) -> Result<(), String> {
    if path.contains('"') || !Path::new(path).is_dir() {
        return Err("That folder doesn't exist.".into());
    }
    let mut c = Command::new("explorer.exe");
    #[cfg(windows)]
    c.raw_arg(format!("\"{path}\""));
    hidden(&mut c).spawn().map(|_| ()).map_err(|e| e.to_string())
}

/// Select a file in an Explorer window without opening (and so without running) it.
fn reveal_in_explorer(file: &str) -> Result<(), String> {
    if file.contains('"') {
        return Err("invalid path".into());
    }
    let mut c = Command::new("explorer.exe");
    #[cfg(windows)]
    c.raw_arg(format!("/select,\"{file}\""));
    hidden(&mut c).spawn().map(|_| ()).map_err(|e| e.to_string())
}

pub fn open_in_editor(editor: Option<String>, file: &str, line: Option<u32>, col: Option<u32>) -> Result<(), String> {
    // File links come from terminal output, which any program can write: never let one
    // become an editor option, and never hand one to Windows' default "open" action.
    if file.starts_with('-') || !Path::new(file).exists() {
        return Err(format!("File not found: {file}"));
    }
    let editor = editor.filter(|e| !e.is_empty()).or_else(crate::profiles::detect_editor);
    if let Some(ed) = editor {
        let ed_path = if Path::new(&ed).is_file() { PathBuf::from(&ed) } else { find_in_path(&ed).unwrap_or_else(|| PathBuf::from(&ed)) };
        let target = match (line, col) {
            (Some(l), Some(c)) => format!("{file}:{l}:{c}"),
            (Some(l), None) => format!("{file}:{l}"),
            _ => file.to_string(),
        };
        let lower = ed_path.to_string_lossy().to_lowercase();
        let mut cmd = Command::new(&ed_path);
        if lower.contains("zed") {
            cmd.arg(&target);
        } else {
            cmd.arg("-g").arg(&target);
        }
        return hidden(&mut cmd).spawn().map(|_| ()).map_err(|e| e.to_string());
    }
    // No editor: show it in Explorer. Opening it with its default app could run it
    // (.exe, .bat, .ps1, .py, .js, .lnk… are all "opened" by executing them).
    if Path::new(file).is_dir() {
        open_folder(file)
    } else {
        reveal_in_explorer(file)
    }
}

/// Uncommitted changes of the repo at `path`, checked for things that look like credentials.
pub fn secret_scan(path: &str) -> Result<Vec<crate::secretscan::Finding>, String> {
    crate::secretscan::scan_repo(|args| git(path, args))
}

// ── Diagnostics ────────────────────────────────────────────────────────────

/// Facts for Settings → Help → Diagnostics that the UI can't see for itself.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Diagnostics {
    /// `git --version` without the prefix, e.g. "2.47.1.windows.1"; None when git isn't on PATH.
    pub git: Option<String>,
    /// The newer ConPTY (conpty.dll + OpenConsole.exe) ships next to termium.exe.
    pub conpty_bundled: bool,
    pub webview: Option<String>,
    pub config_dir: String,
    pub config_writable: bool,
}

pub fn diagnostics() -> Diagnostics {
    let git = hidden(Command::new("git").arg("--version"))
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().trim_start_matches("git version ").to_string());
    let exe_dir = std::env::current_exe().ok().and_then(|p| p.parent().map(Path::to_path_buf));
    let conpty_bundled = exe_dir.is_some_and(|d| d.join("conpty.dll").is_file() && d.join("OpenConsole.exe").is_file());
    let dir = config_dir();
    let probe = dir.join(".write-test");
    let config_writable = std::fs::write(&probe, b"ok").is_ok() && std::fs::remove_file(&probe).is_ok();
    Diagnostics {
        git,
        conpty_bundled,
        webview: tauri::webview_version().ok(),
        config_dir: dir.to_string_lossy().into_owned(),
        config_writable,
    }
}

// ── Settings / session storage ─────────────────────────────────────────────

/// `TERMIUM_PROFILE=<name>` runs an isolated instance (own settings/session, no single-instance lock).
/// Used for automated UI tests so they never touch your real window or data.
pub fn profile() -> Option<String> {
    std::env::var("TERMIUM_PROFILE").ok().filter(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'))
}

/// Window size and position live under the app identifier, which changed with the rename
/// (dev.imterm.app → dev.termium.app): bring the saved state over once, before the plugin reads it.
pub fn migrate_window_state() {
    let Some(base) = dirs::config_dir() else { return };
    let file = ".window-state.json";
    let new = base.join("dev.termium.app");
    let old = base.join("dev.imterm.app").join(file);
    if old.is_file() && !new.join(file).exists() {
        let _ = std::fs::create_dir_all(&new);
        let _ = std::fs::copy(&old, new.join(file));
    }
}

fn copy_dir(from: &Path, to: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(to)?;
    for e in std::fs::read_dir(from)?.flatten() {
        let p = e.path();
        let dest = to.join(e.file_name());
        if p.is_dir() {
            // WebView2's own caches are rebuilt; everything else is copied.
            if e.file_name() != "WebView2" {
                copy_dir(&p, &dest)?;
            }
        } else {
            std::fs::copy(&p, &dest)?;
        }
    }
    Ok(())
}

pub fn config_dir() -> PathBuf {
    static DIR: LazyLock<PathBuf> = LazyLock::new(|| {
        let name = match profile() {
            Some(p) => format!("Termium-{p}"),
            None => "Termium".to_string(),
        };
        let base = dirs::config_dir().unwrap_or_else(std::env::temp_dir);
        let d = base.join(&name);
        // Termium was called Imterm: the first start after the rename brings settings, spaces,
        // the session and clipboard history over (copied, so an old copy still works).
        let old = base.join(name.replacen("Termium", "Imterm", 1));
        if !d.exists() && old.is_dir() {
            let _ = copy_dir(&old, &d);
        }
        let _ = std::fs::create_dir_all(&d);
        d
    });
    DIR.clone()
}

fn store_key(name: &str) -> Result<&'static str, String> {
    match name {
        "settings" => Ok("settings"),
        "session" => Ok("session"),
        "clipboard" => Ok("clipboard"),
        "snippets" => Ok("snippets"),
        _ => Err("invalid store name".into()),
    }
}

/// Saves are queued here and written by one background thread, so the UI thread never waits
/// on the disk (the clipboard history can be megabytes), saves of a store stay in order and
/// a burst of saves collapses into one write.
struct Persist {
    pending: Mutex<HashMap<&'static str, serde_json::Value>>,
    cv: Condvar,
    /// Held for the whole of a write so `flush` can wait for one that's in progress.
    io: Mutex<()>,
}

static PERSIST: LazyLock<Persist> = LazyLock::new(|| {
    std::thread::Builder::new()
        .name("persist".into())
        .spawn(|| loop {
            let mut g = PERSIST.pending.lock();
            while g.is_empty() {
                PERSIST.cv.wait(&mut g);
            }
            let io = PERSIST.io.lock();
            let batch: Vec<_> = g.drain().collect();
            drop(g);
            for (k, v) in batch {
                let _ = write_store(k, &v);
            }
            drop(io);
        })
        .ok();
    Persist { pending: Mutex::new(HashMap::new()), cv: Condvar::new(), io: Mutex::new(()) }
});

fn write_store(key: &str, value: &serde_json::Value) -> Result<(), String> {
    use std::io::Write;
    let p = config_dir().join(format!("{key}.json"));
    let tmp = p.with_extension("json.tmp");
    // settings.json is meant to be readable by people; the rest stays compact.
    let s = if key == "settings" { serde_json::to_vec_pretty(value) } else { serde_json::to_vec(value) }.map_err(|e| e.to_string())?;
    let mut f = std::fs::File::create(&tmp).map_err(|e| e.to_string())?;
    f.write_all(&s).map_err(|e| e.to_string())?;
    // On disk before the rename, so a crash or power cut leaves the old file or the new one.
    f.sync_all().map_err(|e| e.to_string())?;
    drop(f);
    std::fs::rename(&tmp, &p).map_err(|e| e.to_string())
}

/// Write everything still queued. Called on exit.
pub fn flush_stores() {
    let _io = PERSIST.io.lock();
    let batch: Vec<_> = PERSIST.pending.lock().drain().collect();
    for (k, v) in batch {
        let _ = write_store(k, &v);
    }
}

/// A store file's JSON. Editors such as Windows PowerShell 5.1 and older Notepad save UTF-8 with
/// a byte-order mark, which isn't valid JSON: it's skipped rather than the file treated as damaged.
fn parse_store(s: &str) -> Option<serde_json::Value> {
    serde_json::from_str(s.strip_prefix('\u{feff}').unwrap_or(s)).ok()
}

pub fn load_json(name: &str) -> Result<Option<serde_json::Value>, String> {
    let key = store_key(name)?;
    if let Some(v) = PERSIST.pending.lock().get(key) {
        return Ok(Some(v.clone()));
    }
    let _io = PERSIST.io.lock();
    let p = config_dir().join(format!("{key}.json"));
    match std::fs::read_to_string(&p) {
        Ok(s) => match parse_store(&s) {
            Some(v) => Ok(Some(v)),
            None => {
                // Don't let the defaults silently overwrite a damaged file: keep a copy.
                let _ = std::fs::copy(&p, p.with_extension(format!("corrupt-{}.json", now_ms())));
                Ok(None)
            }
        },
        Err(_) => Ok(None),
    }
}

pub fn save_json(name: &str, value: serde_json::Value) -> Result<(), String> {
    let key = store_key(name)?;
    PERSIST.pending.lock().insert(key, value);
    PERSIST.cv.notify_one();
    Ok(())
}

/// Windows build number (22000+ = Windows 11 → Mica available).
pub fn os_build() -> u32 {
    let Ok(out) = hidden(Command::new("cmd.exe").args(["/c", "ver"])).output() else { return 0 };
    let s = String::from_utf8_lossy(&out.stdout);
    // "Microsoft Windows [Version 10.0.22631.4602]"
    s.split("10.0.").nth(1).and_then(|r| r.split(['.', ']']).next()).and_then(|b| b.parse().ok()).unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settings_with_a_byte_order_mark_load() {
        assert_eq!(parse_store("\u{feff}{\"onboarded\": true}").unwrap()["onboarded"], true);
        assert_eq!(parse_store("{\"onboarded\": true}").unwrap()["onboarded"], true);
        assert!(parse_store("{not json").is_none());
    }

    #[test]
    fn checkpoints_list_and_delete() {
        // A repo with two checkpoints.
        let dir = std::env::temp_dir().join(format!("termium-ckpt-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.to_str().unwrap();
        let run = |args: &[&str]| {
            let ok = std::process::Command::new("git").args(["-c", "user.name=t", "-c", "user.email=t@t", "-C", p]).args(args).output().unwrap().status.success();
            assert!(ok, "git {args:?}");
        };
        run(&["init", "-q"]);
        std::fs::write(dir.join("a.txt"), "a").unwrap();
        run(&["add", "."]);
        run(&["commit", "-q", "-m", "Termium checkpoint: Before Codex"]);
        run(&["update-ref", "refs/termium/checkpoints/1000", "HEAD"]);
        run(&["update-ref", "refs/termium/checkpoints/2000", "HEAD"]);

        let list = checkpoint_list(p).unwrap();
        assert_eq!(list.iter().map(|c| c.id.as_str()).collect::<Vec<_>>(), ["refs/termium/checkpoints/2000", "refs/termium/checkpoints/1000"]);
        assert_eq!(list[1].label, "Before Codex");
        checkpoint_delete(p, "refs/termium/checkpoints/1000").unwrap();
        assert_eq!(checkpoint_list(p).unwrap().len(), 1);

        // Anything else is still refused.
        assert!(checkpoint_delete(p, "refs/heads/main").is_err());
        assert!(checkpoint_delete(p, "refs/termium/checkpoints/abc").is_err());
        assert!(checkpoint_delete(p, "refs/other/checkpoints/1000").is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn status_branch_header() {
        assert_eq!(parse_status_branch("## main...origin/main [ahead 1]\n M a.txt\n?? b.txt\n"), (Some("main".into()), 2));
        assert_eq!(parse_status_branch("## feat/x\n"), (Some("feat/x".into()), 0));
        assert_eq!(parse_status_branch("## No commits yet on main\n?? a\n"), (Some("main".into()), 1));
        assert_eq!(parse_status_branch("## Initial commit on dev\n"), (Some("dev".into()), 0));
        assert_eq!(parse_status_branch("## HEAD (no branch)\n M x\n"), (Some("HEAD".into()), 1));
    }

    #[test]
    fn numstat_z() {
        let n = parse_numstat_z("3\t1\tsrc/a.rs\0-\t-\timg.png\x002\t0\t\0old name.txt\0new name.txt\0");
        assert_eq!(n.get("src/a.rs"), Some(&(Some(3), Some(1))));
        assert_eq!(n.get("img.png"), Some(&(None, None)));
        assert_eq!(n.get("new name.txt"), Some(&(Some(2), Some(0))));
        assert!(!n.contains_key("old name.txt"));
    }

    #[test]
    fn rejects_unsafe_ui_input() {
        assert!(check_sha("--output=C:\\x").is_err());
        assert!(check_sha("abc").is_err());
        assert!(check_sha("0123456789abcdef0123456789abcdef01234567").is_ok());
        assert!(repo_relative("src/a.rs").is_ok());
        assert!(repo_relative("..\\..\\Windows\\win.ini").is_err());
        assert!(repo_relative("a/../../b").is_err());
        assert!(repo_relative("C:\\Windows\\win.ini").is_err());
        assert!(repo_relative("\\\\server\\share\\x").is_err());
        assert!(repo_relative("").is_err());
        assert!(checkpoint_delete(".", "refs/heads/main").is_err());
        assert!(checkpoint_delete(".", "refs/termium/checkpoints/../../heads/main").is_err());
        assert!(open_in_editor(None, "--install-extension=evil", None, None).is_err());
    }

    #[test]
    fn branch_names() {
        let root = env!("CARGO_MANIFEST_DIR");
        assert!(check_branch(root, "fix/pricing-copy").is_ok());
        for bad in ["-b", "--force", "@{-1}", "a..b", "has space", "x\ny", ""] {
            assert!(check_branch(root, bad).is_err(), "{bad:?} should be rejected");
        }
    }
}
