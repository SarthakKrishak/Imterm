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
use ignore::Match;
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

pub fn local_path(path: &str) -> Result<(), String> {
    if path.replace('/', "\\").starts_with("\\\\") || path.contains('\0') {
        return Err("Network and device paths are not supported here.".into());
    }
    Ok(())
}

// Pin each descendant directory while opening or replacing a file. Windows
// refuses to rename a pinned directory because FILE_SHARE_DELETE is omitted.
pub fn pin_parents(root: &str, rel: &str) -> Result<Vec<std::fs::File>, String> {
    use std::os::windows::fs::{MetadataExt, OpenOptionsExt};
    use windows_sys::Win32::Storage::FileSystem::{
        FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT, FILE_SHARE_READ, FILE_SHARE_WRITE,
    };
    let path = resolve(root, rel)?;
    let mut pinned = Vec::new();
    let mut dir = PathBuf::from(root);
    if let Some(parent) = path.strip_prefix(root).ok().and_then(Path::parent) {
        for part in parent.components() {
            dir.push(part);
            let handle = std::fs::OpenOptions::new().read(true).access_mode(0)
                .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE)
                .custom_flags(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT)
                .open(&dir).map_err(|e| e.to_string())?;
            if handle.metadata().map_err(|e| e.to_string())?.file_attributes() & 0x400 != 0 {
                return Err("A folder was replaced with a link.".into());
            }
            pinned.push(handle);
        }
    }
    Ok(pinned)
}

/// Relative paths must remain inside the selected space.
pub fn resolve(root: &str, rel: &str) -> Result<PathBuf, String> {
    local_path(root)?;
    if rel.contains(':') { return Err("Invalid file name.".into()); }
    let rel = Path::new(rel);
    if rel.is_absolute() || rel.components().any(|c| matches!(c, Component::ParentDir | Component::Prefix(_) | Component::RootDir)) {
        return Err("That path is outside this space.".into());
    }
    let mut path = PathBuf::from(root);
    for part in rel.components() {
        if let Component::Normal(name) = part {
            path.push(name);
            match std::fs::symlink_metadata(&path) {
                Ok(meta) => {
                    use std::os::windows::fs::MetadataExt;
                    if meta.file_attributes() & 0x400 != 0 {
                        return Err("Links and junctions are outside the editor's file policy.".into());
                    }
                }
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(e) => return Err(e.to_string()),
            }
        }
    }
    Ok(path)
}

fn rel_of(root: &Path, p: &Path) -> Option<String> {
    let r = p.strip_prefix(root).ok()?;
    let s = r.to_string_lossy().replace('\\', "/");
    (!s.is_empty()).then_some(s)
}

fn modified(meta: &std::fs::Metadata) -> u64 {
    // Microseconds since epoch still fit exactly in a JavaScript number.
    meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_micros() as u64).unwrap_or(0)
}

fn mtime(p: &Path) -> u64 {
    std::fs::metadata(p).map(|m| modified(&m)).unwrap_or(0)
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
    let dir = resolve(root, rel)?;
    // The walk starts at this folder, so ignore files above it are applied here.
    let rules = ignore_rules(rootp);
    let mut out: Vec<DirEntry> = walker(&dir)
        .max_depth(Some(1))
        .build()
        .filter_map(Result::ok)
        .filter(|e| e.depth() == 1)
        .filter(|e| e.path().strip_prefix(rootp).is_ok_and(|r| !rules.ignored(r, e.file_type().is_some_and(|t| t.is_dir()))))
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
    if local_path(root).is_err() { return vec![]; }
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
    use std::os::windows::fs::{MetadataExt, OpenOptionsExt};
    use windows_sys::Win32::Storage::FileSystem::FILE_FLAG_OPEN_REPARSE_POINT;
    use std::io::Read;
    let _parents = pin_parents(root, rel)?;
    let file = std::fs::OpenOptions::new().read(true).custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
        .open(&p).map_err(|e| format!("Couldn't open {rel}: {e}"))?;
    let meta = file.metadata().map_err(|e| e.to_string())?;
    if !meta.is_file() || meta.file_attributes() & 0x400 != 0 {
        return Err("Expected a regular file.".into());
    }
    let size = meta.len();
    let mt = modified(&meta);
    if size > MAX_READ {
        return Ok(FileText { text: None, size, mtime: mt, binary: false, not_utf8: false });
    }
    let mut bytes = Vec::with_capacity(size as usize);
    file.take(MAX_READ + 1).read_to_end(&mut bytes).map_err(|e| format!("Couldn't read {rel}: {e}"))?;
    if bytes.len() as u64 != size || mt != mtime(&p) { return Err("File changed while reading. Try again.".into()); }
    if bytes.iter().take(8000).any(|&b| b == 0) {
        return Ok(FileText { text: None, size, mtime: mt, binary: true, not_utf8: false });
    }
    match String::from_utf8(bytes) {
        Ok(text) => Ok(FileText { text: Some(text), size, mtime: mt, binary: false, not_utf8: false }),
        Err(_) => Ok(FileText { text: None, size, mtime: mt, binary: false, not_utf8: true }),
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HeadText {
    /// "tracked": `text` is the file as of the last commit. "new": not in the last commit
    /// (every line is new). "none": not a git repository, ignored, binary or too large: no marks.
    pub status: &'static str,
    pub text: Option<String>,
}

/// A file as it was in the last commit, for the Code view's change marks. One `git show`
/// per call; the view asks once per file it opens and again after git changes.
pub fn head_text(root: &str, rel: &str) -> Result<HeadText, String> {
    let none = HeadText { status: "none", text: None };
    resolve(root, rel)?;
    let Ok(inside) = crate::system::git(root, &["rev-parse", "--is-inside-work-tree"]) else { return Ok(none) };
    if inside.trim() != "true" {
        return Ok(none);
    }
    // `HEAD:./path` is relative to the folder git runs in (the space, maybe below the repo root).
    match crate::system::git(root, &["show", &format!("HEAD:./{}", rel.replace('\\', "/"))]) {
        Ok(text) => {
            if text.len() as u64 > MAX_READ || text.contains('\0') {
                return Ok(none);
            }
            Ok(HeadText { status: "tracked", text: Some(text) })
        }
        Err(_) => {
            // Not in the last commit: new, unless git ignores it (build output and the like).
            if crate::system::git(root, &["check-ignore", "-q", "--", rel]).is_ok() {
                return Ok(none);
            }
            Ok(HeadText { status: "new", text: None })
        }
    }
}

/// Save `text`, unless the file changed on disk since it was read at `expected` (an agent wrote
/// it meanwhile): then nothing is written and the UI offers to reload or overwrite.
pub fn write(root: &str, rel: &str, text: &str, expected: Option<u64>) -> Result<u64, String> {
    use std::io::Write;
    static SAVE_LOCK: parking_lot::Mutex<()> = parking_lot::Mutex::new(());
    let _guard = SAVE_LOCK.lock();
    let _parents = pin_parents(root, rel)?;
    let p = resolve(root, rel)?;
    let check = || {
        resolve(root, rel)?;
        if let Some(exp) = expected {
            if exp == 0 || mtime(&p) != exp { return Err(String::from("changed-on-disk")); }
        }
        Ok(())
    };
    check()?;
    let mut salt = [0u8; 16];
    getrandom::fill(&mut salt).map_err(|e| e.to_string())?;
    let tmp = p.with_file_name(format!(".{:032x}{SAVE_SUFFIX}", u128::from_le_bytes(salt)));
    let mut f = std::fs::OpenOptions::new().write(true).create_new(true).open(&tmp).map_err(|e| e.to_string())?;
    let saved = (|| {
        let result = f.write_all(text.as_bytes()).and_then(|_| f.sync_all());
        drop(f);
        result.map_err(|e| e.to_string())?;
        check()?;
        std::fs::rename(&tmp, &p).map_err(|e| format!("Couldn't replace {rel}: {e}"))
    })();
    if saved.is_err() { let _ = std::fs::remove_file(&tmp); }
    saved?;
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

/// The space's .gitignore files, to drop build output from the change stream. Each one covers
/// its own folder only, and is read the first time something in that folder is asked about:
/// folders inside an ignored folder are never looked at.
struct IgnoreRules {
    root: PathBuf,
    /// By folder, relative to the root ("" is the root). None: no ignore file there.
    files: Mutex<HashMap<PathBuf, Option<Gitignore>>>,
}

fn ignore_rules(root: &Path) -> IgnoreRules {
    IgnoreRules { root: root.to_path_buf(), files: Mutex::new(HashMap::new()) }
}

impl IgnoreRules {
    /// `rel` is relative to the root. As in git, an ignored folder hides everything in it, and
    /// the ignore file closest to a path has the last word on it.
    fn ignored(&self, rel: &Path, is_dir: bool) -> bool {
        let mut files = self.files.lock();
        let parts: Vec<_> = rel.ancestors().filter(|a| !a.as_os_str().is_empty()).collect();
        for (up, part) in parts.iter().enumerate().rev() {
            for dir in part.ancestors().skip(1) {
                let rules = files.entry(dir.to_path_buf()).or_insert_with(|| {
                    let folder = self.root.join(dir);
                    let file = folder.join(".gitignore");
                    if !file.is_file() {
                        return None;
                    }
                    let mut b = GitignoreBuilder::new(folder);
                    let _ = b.add(file);
                    b.build().ok()
                });
                let Some(rules) = rules else { continue };
                match rules.matched(self.root.join(part), up > 0 || is_dir) {
                    Match::Ignore(_) => return true,
                    Match::Whitelist(_) => break,
                    Match::None => {}
                }
            }
        }
        false
    }

    /// An ignore file was added, edited or removed: read it again when it's next needed.
    fn forget(&self, rel: &Path) {
        if let Some(dir) = rel.parent() {
            self.files.lock().remove(dir);
        }
    }
}

fn skipped(rules: &IgnoreRules, root: &Path, p: &Path) -> bool {
    let Ok(rel) = p.strip_prefix(root) else { return true };
    if rel.components().any(|c| c.as_os_str() == ".git") {
        return true;
    }
    if p.file_name().is_some_and(|n| n.to_string_lossy().ends_with(SAVE_SUFFIX)) {
        return true;
    }
    if rel.file_name().is_some_and(|n| n == ".gitignore") {
        rules.forget(rel);
    }
    rules.ignored(rel, p.is_dir())
}

/// Watch `root` (replacing any earlier watch). Changes arrive as `code-changed` events.
pub fn watch(app: AppHandle, root: String) -> Result<(), String> {
    local_path(&root)?;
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
            match if timeout.is_zero() { Err(mpsc::RecvTimeoutError::Timeout) } else { rx.recv_timeout(timeout) } {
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
    fn failed_replacement_keeps_the_original() {
        use std::os::windows::fs::OpenOptionsExt;
        use windows_sys::Win32::Storage::FileSystem::{FILE_SHARE_READ, FILE_SHARE_WRITE};
        let dir = std::env::temp_dir().join(format!("termium-replace-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("document.txt");
        std::fs::write(&path, b"original").unwrap();
        let held = std::fs::OpenOptions::new().read(true).share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE).open(&path).unwrap();
        let result = write(dir.to_str().unwrap(), "document.txt", "changed", Some(mtime(&path)));
        assert!(result.is_err());
        assert_eq!(std::fs::read(&path).unwrap(), b"original");
        drop(held);
        std::fs::remove_file(&path).unwrap();
        std::fs::remove_dir(&dir).unwrap();
    }

    #[test]
    fn missing_target_is_a_conflict() {
        let dir = std::env::temp_dir();
        let rel = format!("termium-deleted-{}.txt", std::process::id());
        assert_eq!(write(dir.to_str().unwrap(), &rel, "data", Some(123)).unwrap_err(), "changed-on-disk");
        assert!(!dir.join(rel).exists());
        assert!(local_path(r"\\server\share").is_err());
        assert!(local_path("//server/share").is_err());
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

    #[test]
    fn an_ignore_file_only_covers_its_own_folder() {
        // Tools drop a .gitignore of just "*" in their own folder (.venv, .pytest_cache). That
        // must not hide the rest of the space from the Code view.
        let dir = std::env::temp_dir().join(format!("termium-ignore-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        for d in [".venv/lib", "src", "packages/web/.next", "packages/web/dist"] {
            std::fs::create_dir_all(dir.join(d)).unwrap();
        }
        std::fs::write(dir.join(".gitignore"), "dist/\n").unwrap();
        std::fs::write(dir.join(".venv/.gitignore"), "*\n").unwrap();
        std::fs::write(dir.join("packages/web/.gitignore"), "/.next/\n").unwrap();
        std::fs::write(dir.join("packages/web/page.ts"), "x").unwrap();
        let rules = ignore_rules(&dir);
        let hidden = |p: &str| skipped(&rules, &dir, &dir.join(p));
        assert!(!hidden("src/main.rs"), "a tool's own ignore file hid the whole space");
        assert!(hidden(".venv/lib/x.py"));
        assert!(hidden("packages/web/dist/app.js"));
        assert!(hidden("packages/web/.next/page.js"), "an ignore file deeper in the space counts too");
        assert!(!hidden("packages/web/page.ts"));

        // The tree, one folder at a time, shows what quick open shows.
        let root = dir.to_string_lossy().into_owned();
        let names: Vec<String> = list_dir(&root, "packages/web").unwrap().into_iter().map(|e| e.name).collect();
        assert_eq!(names, [".gitignore", "page.ts"]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn head_text_for_change_marks() {
        use std::process::Command;
        let dir = std::env::temp_dir().join(format!("termium-head-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("app")).unwrap();
        let g = |args: &[&str]| assert!(Command::new("git").args(["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false"]).args(args).current_dir(&dir).output().unwrap().status.success());
        g(&["init", "-q", "-b", "main"]);
        std::fs::write(dir.join("app").join("a.ts"), "one\ntwo\n").unwrap();
        std::fs::write(dir.join(".gitignore"), "*.log\n").unwrap();
        g(&["add", "."]);
        g(&["commit", "-q", "-m", "x"]);
        std::fs::write(dir.join("app").join("a.ts"), "one\nTWO\n").unwrap();
        std::fs::write(dir.join("app").join("new.ts"), "x\n").unwrap();
        std::fs::write(dir.join("app").join("out.log"), "x\n").unwrap();
        // The space is a subfolder of the repository.
        let root = dir.join("app").to_string_lossy().into_owned();
        let h = head_text(&root, "a.ts").unwrap();
        assert_eq!((h.status, h.text.as_deref().map(|t| t.replace("\r\n", "\n"))), ("tracked", Some("one\ntwo\n".to_string())));
        assert_eq!(head_text(&root, "new.ts").unwrap().status, "new");
        assert_eq!(head_text(&root, "out.log").unwrap().status, "none");
        assert!(head_text(&root, "../escape.ts").is_err());
        let plain = std::env::temp_dir().join(format!("termium-nogit-{}", std::process::id()));
        std::fs::create_dir_all(&plain).unwrap();
        std::fs::write(plain.join("f.txt"), "x").unwrap();
        assert_eq!(head_text(&plain.to_string_lossy(), "f.txt").unwrap().status, "none");
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&plain);
    }
}
