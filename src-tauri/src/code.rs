//! The Code view's backend: list a space's files, read and save them, and watch for changes.
//!
//! Costs nothing while the view is closed. While it's open, one watcher follows the open space
//! with Windows change notifications (ReadDirectoryChangesW through `notify`): no polling, no
//! CPU while nothing changes. Changes are batched for 120 ms and sent as one `code-changed`
//! event. Paths under `.git` and anything the space's .gitignore files ignore are left out,
//! so a build writing thousands of files into `target/` or `node_modules/` sends nothing.
//!
//! Every path from the UI is relative to the space root and must stay inside it.

use ignore::gitignore::{Gitignore, GitignoreBuilder};
use ignore::WalkBuilder;
use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use parking_lot::Mutex;
use serde::Serialize;
use std::collections::HashMap;
use std::path::{Component, Path, PathBuf};
use std::sync::mpsc;
use std::time::{Duration, Instant, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};

/// Files larger than this open as "too large" instead of being loaded.
const MAX_READ: u64 = 5 * 1024 * 1024;
/// Quick open lists at most this many files.
const MAX_FILES: usize = 60_000;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirEntry {
    pub name: String,
    pub path: String,
    pub dir: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileText {
    /// None when the file is binary or too large to open.
    pub text: Option<String>,
    pub size: u64,
    /// Last write time in ms since the epoch: saving checks it hasn't changed since.
    pub mtime: u64,
    pub binary: bool,
    /// Text in another encoding (Windows-1252, UTF-16…): not opened, because saving it back as
    /// UTF-8 would change every non-ASCII character in the file.
    pub not_utf8: bool,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Change {
    pub path: String,
    /// "write", "create" or "remove"
    pub kind: &'static str,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ChangeBatch {
    root: String,
    changes: Vec<Change>,
}

/// `rel` resolved under `root`, refusing anything that climbs out of it.
fn resolve(root: &str, rel: &str) -> Result<PathBuf, String> {
    let rel = Path::new(rel);
    if rel.is_absolute() || rel.components().any(|c| matches!(c, Component::ParentDir | Component::Prefix(_) | Component::RootDir)) {
        return Err("That path is outside this space.".into());
    }
    Ok(Path::new(root).join(rel))
}

fn rel_of(root: &Path, p: &Path) -> Option<String> {
    let r = p.strip_prefix(root).ok()?;
    let s = r.to_string_lossy().replace('\\', "/");
    (!s.is_empty()).then_some(s)
}

fn mtime(p: &Path) -> u64 {
    std::fs::metadata(p).and_then(|m| m.modified()).ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn walker(root: &Path) -> WalkBuilder {
    let mut w = WalkBuilder::new(root);
    // Dotfiles such as .github or .env.example are part of the project: show them, but never .git.
    w.hidden(false).git_ignore(true).git_global(false).git_exclude(true).require_git(false).parents(false);
    w.filter_entry(|e| e.file_name() != ".git");
    w
}

/// One folder's children, folders first, as the tree expands.
pub fn list_dir(root: &str, rel: &str) -> Result<Vec<DirEntry>, String> {
    let rootp = Path::new(root);
    let dir = if rel.is_empty() { rootp.to_path_buf() } else { resolve(root, rel)? };
    let mut out: Vec<DirEntry> = walker(&dir)
        .max_depth(Some(1))
        .build()
        .filter_map(Result::ok)
        .filter(|e| e.depth() == 1)
        .filter_map(|e| {
            Some(DirEntry {
                name: e.file_name().to_string_lossy().into_owned(),
                path: rel_of(rootp, e.path())?,
                dir: e.file_type().is_some_and(|t| t.is_dir()),
            })
        })
        .collect();
    out.sort_by(|a, b| b.dir.cmp(&a.dir).then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase())));
    Ok(out)
}

/// Every file in the space (gitignore respected), for quick open.
pub fn list_files(root: &str) -> Vec<String> {
    let rootp = Path::new(root);
    walker(rootp)
        .build()
        .filter_map(Result::ok)
        .filter(|e| e.file_type().is_some_and(|t| t.is_file()))
        .filter_map(|e| rel_of(rootp, e.path()))
        .take(MAX_FILES)
        .collect()
}

pub fn read(root: &str, rel: &str) -> Result<FileText, String> {
    let p = resolve(root, rel)?;
    let meta = std::fs::metadata(&p).map_err(|e| format!("Couldn't open {rel}: {e}"))?;
    let size = meta.len();
    let mt = mtime(&p);
    if size > MAX_READ {
        return Ok(FileText { text: None, size, mtime: mt, binary: false, not_utf8: false });
    }
    let bytes = std::fs::read(&p).map_err(|e| format!("Couldn't read {rel}: {e}"))?;
    if bytes.iter().take(8000).any(|&b| b == 0) {
        return Ok(FileText { text: None, size, mtime: mt, binary: true, not_utf8: false });
    }
    match String::from_utf8(bytes) {
        Ok(text) => Ok(FileText { text: Some(text), size, mtime: mt, binary: false, not_utf8: false }),
        Err(_) => Ok(FileText { text: None, size, mtime: mt, binary: false, not_utf8: true }),
    }
}

/// Save `text`, unless the file changed on disk since it was read at `expected` (an agent wrote
/// it meanwhile): then nothing is written and the UI offers to reload or overwrite.
pub fn write(root: &str, rel: &str, text: &str, expected: Option<u64>) -> Result<u64, String> {
    let p = resolve(root, rel)?;
    if let Some(exp) = expected {
        let now = mtime(&p);
        if now != 0 && now != exp {
            return Err("changed-on-disk".into());
        }
    }
    // Written next to the file, then moved over it: a crash or a full disk mid-save leaves the
    // old file, never a truncated one.
    let name = p.file_name().ok_or("That path is outside this space.")?.to_string_lossy().into_owned();
    // If the file can't be replaced (another program holds it open), it's written in place.
    let tmp = p.with_file_name(format!(".{name}{SAVE_SUFFIX}"));
    let atomic = std::fs::write(&tmp, text).and_then(|_| std::fs::rename(&tmp, &p));
    if atomic.is_err() {
        let _ = std::fs::remove_file(&tmp);
        std::fs::write(&p, text).map_err(|e| format!("Couldn't save {rel}: {e}"))?;
    }
    Ok(mtime(&p))
}

/// Ending of the temporary file a save writes first (left out of the change stream).
const SAVE_SUFFIX: &str = ".termium-save";

// ── Watching ───────────────────────────────────────────────────────────────

struct Watch {
    root: String,
    _watcher: RecommendedWatcher,
}

static WATCH: Mutex<Option<Watch>> = Mutex::new(None);

/// The space's .gitignore files (root and one level down covers almost every repo), to drop
/// build output from the change stream.
fn ignore_rules(root: &Path) -> Gitignore {
    let mut b = GitignoreBuilder::new(root);
    let _ = b.add(root.join(".gitignore"));
    if let Ok(rd) = std::fs::read_dir(root) {
        for e in rd.flatten() {
            let gi = e.path().join(".gitignore");
            if gi.is_file() {
                let _ = b.add(gi);
            }
        }
    }
    b.build().unwrap_or_else(|_| Gitignore::empty())
}

fn skipped(rules: &Gitignore, root: &Path, p: &Path) -> bool {
    let Ok(rel) = p.strip_prefix(root) else { return true };
    if rel.components().any(|c| c.as_os_str() == ".git") {
        return true;
    }
    if p.file_name().is_some_and(|n| n.to_string_lossy().ends_with(SAVE_SUFFIX)) {
        return true;
    }
    rules.matched_path_or_any_parents(rel, p.is_dir()).is_ignore()
}

/// Watch `root` (replacing any earlier watch). Changes arrive as `code-changed` events.
pub fn watch(app: AppHandle, root: String) -> Result<(), String> {
    let mut slot = WATCH.lock();
    if slot.as_ref().is_some_and(|w| w.root == root) {
        return Ok(());
    }
    *slot = None; // stops the previous watcher and its thread
    let rootp = PathBuf::from(&root);
    let rules = ignore_rules(&rootp);
    let (tx, rx) = mpsc::channel::<notify::Result<Event>>();
    let mut watcher = notify::recommended_watcher(tx).map_err(|e| format!("Couldn't watch {root}: {e}"))?;
    watcher.watch(&rootp, RecursiveMode::Recursive).map_err(|e| format!("Couldn't watch {root}: {e}"))?;
    let r = root.clone();
    std::thread::spawn(move || {
        // Ends when the watcher is dropped (its sender closes the channel).
        let mut pending: HashMap<String, &'static str> = HashMap::new();
        let mut first: Option<Instant> = None;
        loop {
            let timeout = first.map(|t| Duration::from_millis(120).saturating_sub(t.elapsed())).unwrap_or(Duration::from_secs(3600));
            match rx.recv_timeout(timeout) {
                Ok(Ok(ev)) => {
                    let kind = match ev.kind {
                        EventKind::Create(_) => "create",
                        EventKind::Remove(_) => "remove",
                        EventKind::Modify(_) => "write",
                        _ => continue,
                    };
                    for p in &ev.paths {
                        if skipped(&rules, &rootp, p) || p.is_dir() {
                            continue;
                        }
                        if let Some(rel) = rel_of(&rootp, p) {
                            // A create followed by writes is still a new file.
                            let k = pending.get(&rel).copied();
                            pending.insert(rel, if k == Some("create") && kind == "write" { "create" } else { kind });
                        }
                    }
                    if !pending.is_empty() && first.is_none() {
                        first = Some(Instant::now());
                    }
                }
                Ok(Err(_)) => {}
                Err(mpsc::RecvTimeoutError::Timeout) => {
                    if !pending.is_empty() {
                        let changes = pending.drain().map(|(path, kind)| Change { path, kind }).collect();
                        let _ = app.emit("code-changed", ChangeBatch { root: r.clone(), changes });
                    }
                    first = None;
                }
                Err(mpsc::RecvTimeoutError::Disconnected) => break,
            }
        }
    });
    *slot = Some(Watch { root, _watcher: watcher });
    Ok(())
}

pub fn unwatch() {
    *WATCH.lock() = None;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths_stay_inside_the_space() {
        assert!(resolve(r"C:\proj", "src/main.rs").is_ok());
        assert!(resolve(r"C:\proj", "../secret.txt").is_err());
        assert!(resolve(r"C:\proj", r"C:\Windows\win.ini").is_err());
        assert!(resolve(r"C:\proj", "src/../../x").is_err());
    }

    #[test]
    fn reads_lists_and_refuses_stale_saves() {
        let dir = std::env::temp_dir().join(format!("termium-code-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("src")).unwrap();
        std::fs::write(dir.join(".gitignore"), "target/\n").unwrap();
        std::fs::create_dir_all(dir.join("target")).unwrap();
        std::fs::write(dir.join("target/out.bin"), [0u8, 1, 2]).unwrap();
        std::fs::write(dir.join("src/a.ts"), "let a = 1;\n").unwrap();
        let root = dir.to_string_lossy().into_owned();

        let top = list_dir(&root, "").unwrap();
        assert!(top.iter().any(|e| e.name == "src" && e.dir));
        assert!(!top.iter().any(|e| e.name == "target"), "gitignored folders are hidden");
        assert_eq!(list_files(&root).iter().filter(|f| f.ends_with("a.ts")).count(), 1);

        let f = read(&root, "src/a.ts").unwrap();
        assert_eq!(f.text.as_deref(), Some("let a = 1;\n"));
        assert!(write(&root, "src/a.ts", "let a = 2;\n", Some(f.mtime.wrapping_sub(5000))).is_err());
        assert!(write(&root, "src/a.ts", "let a = 2;\n", Some(f.mtime)).is_ok());
        assert_eq!(std::fs::read_to_string(dir.join("src/a.ts")).unwrap(), "let a = 2;\n");
        assert!(!dir.join("src/.a.ts.termium-save").exists(), "the temporary file is gone");

        // Text in another encoding isn't opened: saving it as UTF-8 would rewrite its characters.
        std::fs::write(dir.join("latin1.txt"), b"caf\xe9\r\n").unwrap();
        let l = read(&root, "latin1.txt").unwrap();
        assert!(l.text.is_none() && l.not_utf8 && !l.binary);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
