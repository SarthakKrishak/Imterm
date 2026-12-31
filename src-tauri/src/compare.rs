//! Compare agents: one prompt, several agents, each in its own git worktree started from the
//! same commit. This module reads what each one did (everything in its folder, commits and
//! untracked files included, against that starting commit), applies the one you pick to your
//! main working tree, and removes the rest.
//!
//! Nothing here runs in the background: each call is one user action or one panel refresh.

use crate::system::{check_branch, check_sha, git, git_bytes, git_env, parse_numstat_z, repo_relative, snapshot_tree, ChangedFile};
use parking_lot::Mutex;
use serde::Serialize;
use std::collections::HashMap;
use std::path::Path;
use std::sync::LazyLock;
use std::time::{Duration, Instant};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoHead {
    pub root: String,
    pub sha: String,
    pub branch: Option<String>,
    /// Uncommitted changes in the repo: agents in new worktrees won't see them.
    pub dirty: bool,
}

pub fn repo_head(path: &str) -> Result<RepoHead, String> {
    let root = git(path, &["rev-parse", "--show-toplevel"])?.trim().replace('/', "\\");
    let sha = git(&root, &["rev-parse", "--verify", "HEAD"])
        .map_err(|_| "This repository has no commits yet. Make a first commit, then compare agents.".to_string())?
        .trim()
        .to_string();
    let branch = git(&root, &["symbolic-ref", "--quiet", "--short", "HEAD"]).ok().map(|b| b.trim().to_string()).filter(|b| !b.is_empty());
    let dirty = !git(&root, &["status", "--porcelain=v1", "-uall"])?.trim().is_empty();
    Ok(RepoHead { root, sha, branch, dirty })
}

/// The worktree's root, after checking that `dir` really is one of `repo`'s worktrees. Every
/// call that writes or deletes goes through this, so a stale or edited record can't point
/// Termium at some other folder.
fn checked_worktree(repo: &str, dir: &str) -> Result<(String, Option<String>), String> {
    let list = git(repo, &["worktree", "list", "--porcelain"])?;
    let want = normalize(dir);
    let mut current: Option<String> = None;
    for line in list.lines().chain(std::iter::once("")) {
        if let Some(p) = line.strip_prefix("worktree ") {
            current = Some(p.to_string());
        } else if let Some(b) = line.strip_prefix("branch ") {
            if current.as_deref().map(normalize).as_deref() == Some(want.as_str()) {
                return Ok((current.unwrap().replace('/', "\\"), Some(b.trim_start_matches("refs/heads/").to_string())));
            }
        } else if line.is_empty() {
            if current.as_deref().map(normalize).as_deref() == Some(want.as_str()) {
                return Ok((current.unwrap().replace('/', "\\"), None));
            }
            current = None;
        }
    }
    Err("That folder isn't a worktree of this repository any more.".into())
}

fn normalize(p: &str) -> String {
    let p = p.replace('/', "\\").trim_end_matches('\\').to_lowercase();
    // \\wsl$\X and \\wsl.localhost\X are the same folder.
    match p.strip_prefix("\\\\wsl$\\") {
        Some(rest) => format!("\\\\wsl.localhost\\{rest}"),
        None => p,
    }
}

// A snapshot of a worktree is a `git add -A` into a temporary index: cheap, but not free on a
// big repo. Opening one file's diff right after the list reuses the list's snapshot.
static TREES: LazyLock<Mutex<HashMap<String, (Instant, String)>>> = LazyLock::new(Default::default);

fn snapshot(dir: &str, fresh: bool) -> Result<String, String> {
    let key = normalize(dir);
    if !fresh {
        if let Some((at, t)) = TREES.lock().get(&key) {
            if at.elapsed() < Duration::from_secs(20) {
                return Ok(t.clone());
            }
        }
    }
    let head = git(dir, &["rev-parse", "--verify", "--quiet", "HEAD"]).ok().map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
    let tree = snapshot_tree(dir, head.as_deref())?;
    let mut trees = TREES.lock();
    if trees.len() > 64 {
        trees.clear();
    }
    trees.insert(key, (Instant::now(), tree.clone()));
    Ok(tree)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeResult {
    pub files: Vec<ChangedFile>,
    pub added: u32,
    pub removed: u32,
    /// Commits the agent made on its branch since the start.
    pub commits: u32,
}

/// Everything an agent changed in its worktree since `base`: commits, staged, unstaged and
/// untracked files alike.
pub fn worktree_result(dir: &str, base: &str) -> Result<WorktreeResult, String> {
    check_sha(base)?;
    let tree = snapshot(dir, true)?;
    let status = git(dir, &["diff", "--name-status", "-z", "--no-renames", base, &tree])?;
    let nums = parse_numstat_z(&git(dir, &["diff", "--numstat", "-z", "--no-renames", "--no-ext-diff", "--no-textconv", base, &tree])?);
    let mut files = vec![];
    let mut it = status.split('\0').filter(|s| !s.is_empty());
    while let (Some(code), Some(path)) = (it.next(), it.next()) {
        let (added, removed) = nums.get(path).cloned().unwrap_or((None, None));
        files.push(ChangedFile { path: path.to_string(), status: code.chars().take(1).collect(), added, removed });
    }
    let commits = git(dir, &["rev-list", "--count", &format!("{base}..HEAD")]).ok().and_then(|c| c.trim().parse().ok()).unwrap_or(0);
    Ok(WorktreeResult {
        added: files.iter().filter_map(|f| f.added).sum(),
        removed: files.iter().filter_map(|f| f.removed).sum(),
        files,
        commits,
    })
}

/// One file's diff in a worktree against `base`.
pub fn worktree_file_diff(dir: &str, base: &str, file: &str) -> Result<String, String> {
    check_sha(base)?;
    repo_relative(file)?;
    let tree = snapshot(dir, false)?;
    git(dir, &["diff", "--no-ext-diff", "--no-textconv", "--no-renames", base, &tree, "--", file])
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApplyResult {
    pub files: usize,
    /// Files that need their conflicts resolved by hand.
    pub conflicts: Vec<String>,
    /// The checkpoint taken first, to undo the whole thing.
    pub checkpoint: Option<String>,
}

/// Put an agent's result into the main working tree as uncommitted changes, so you review and
/// commit it the usual way. A checkpoint is taken first, so it can be undone from Checkpoints.
pub fn worktree_apply(repo: &str, dir: &str, base: &str, label: &str) -> Result<ApplyResult, String> {
    check_sha(base)?;
    let root = git(repo, &["rev-parse", "--show-toplevel"])?.trim().replace('/', "\\");
    let (wt, _) = checked_worktree(&root, dir)?;
    if normalize(&wt) == normalize(&root) {
        return Err("Pick an agent's worktree, not the main folder.".into());
    }
    let tree = snapshot(&wt, true)?;
    let patch = git_bytes(&wt, &["diff", "--binary", "--full-index", "--no-ext-diff", "--no-textconv", "--no-renames", base, &tree])?;
    if patch.trim_ascii().is_empty() {
        return Err("This agent didn't change anything.".into());
    }
    let files = patch.split(|&b| b == b'\n').filter(|l| l.starts_with(b"diff --git ")).count();
    let checkpoint = crate::system::checkpoint_create(&root, &format!("Before applying {label}"), true)?.map(|c| c.label);

    static SEQ: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    let seq = SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let file = std::env::temp_dir().join(format!("termium-apply-{}-{seq}.patch", std::process::id()));
    std::fs::write(&file, &patch).map_err(|e| e.to_string())?;
    let file_s = file.to_string_lossy().into_owned();
    let plain = git(&root, &["-c", "core.autocrlf=false", "apply", "--whitespace=nowarn", &file_s]);
    let result = match plain {
        Ok(_) => Ok(ApplyResult { files, conflicts: vec![], checkpoint }),
        Err(_) => {
            // Your folder moved on since the agents started: merge line by line instead.
            let three = git(&root, &["-c", "core.autocrlf=false", "apply", "--3way", "--whitespace=nowarn", &file_s]);
            let conflicts: Vec<String> = git(&root, &["diff", "--name-only", "--diff-filter=U", "-z"])
                .map(|s| s.split('\0').filter(|l| !l.is_empty()).map(String::from).collect())
                .unwrap_or_default();
            match three {
                Ok(_) => Ok(ApplyResult { files, conflicts, checkpoint }),
                Err(_) if !conflicts.is_empty() => Ok(ApplyResult { files, conflicts, checkpoint }),
                Err(e) => Err(format!("The changes don't fit your files any more: {e}")),
            }
        }
    };
    let _ = std::fs::remove_file(&file);
    result
}

/// Remove an agent's worktree folder and its branch. The folder must be one of `repo`'s
/// worktrees, and the branch the one checked out there.
pub fn worktree_remove(repo: &str, dir: &str, branch: &str) -> Result<(), String> {
    let root = git(repo, &["rev-parse", "--show-toplevel"])?.trim().replace('/', "\\");
    check_branch(&root, branch)?;
    match checked_worktree(&root, dir) {
        Ok((wt, checked_out)) => {
            if normalize(&wt) == normalize(&root) {
                return Err("That's the main folder of the repository.".into());
            }
            git(&root, &["worktree", "remove", "--force", &wt])?;
            if checked_out.as_deref() != Some(branch) {
                return Ok(()); // someone switched branches there: leave both branches alone
            }
        }
        // Already gone (deleted by hand): just tidy git's records.
        Err(_) => {
            let _ = git(&root, &["worktree", "prune"]);
            if Path::new(dir).exists() {
                return Err("That folder isn't a worktree of this repository.".into());
            }
        }
    }
    // -D: the branch only holds this agent's unapplied attempt.
    if git(&root, &["rev-parse", "--verify", "--quiet", &format!("refs/heads/{branch}")]).is_ok() {
        git_env(&root, &["branch", "-D", branch], &[])?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::Command;

    fn sh(dir: &Path, args: &[&str]) {
        let ok = Command::new("git").args(["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false"]).args(args).current_dir(dir).output().unwrap();
        assert!(ok.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&ok.stderr));
    }

    /// The same flow on a repo inside WSL: cargo test compare::tests::wsl_live -- --ignored
    #[test]
    #[ignore]
    fn wsl_live() {
        let distro = std::env::var("WSL_DISTRO").unwrap_or_else(|_| "Ubuntu".into());
        let wsl = |script: &str| {
            let o = Command::new(crate::wsl::program()).args(["-d", &distro, "--exec", "sh", "-c", script]).output().unwrap();
            assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr));
        };
        wsl("rm -rf /tmp/termium-cmp /tmp/termium-cmp.worktrees && mkdir -p /tmp/termium-cmp && cd /tmp/termium-cmp && git init -q -b main && printf 'one\\ntwo\\n' > a.txt && git add . && git -c user.name=t -c user.email=t@t commit -q -m first");
        let repo = format!(r"\\wsl.localhost\{distro}\tmp\termium-cmp");
        let head = repo_head(&repo).unwrap();
        assert_eq!(head.root.to_lowercase(), repo.to_lowercase());
        let wt = crate::system::git_worktree_add(&repo, "compare/w/codex").unwrap();
        wsl("cd /tmp/termium-cmp.worktrees/* && printf 'one\\nTWO\\n' > a.txt && echo new > b.txt");
        let r = worktree_result(&wt, &head.sha).unwrap();
        assert_eq!((r.files.len(), r.added, r.removed), (2, 2, 1));
        let applied = worktree_apply(&repo, &wt, &head.sha, "Codex").unwrap();
        assert_eq!(applied.files, 2);
        worktree_remove(&repo, &wt, "compare/w/codex").unwrap();
        wsl("cd /tmp/termium-cmp && grep -q TWO a.txt && test -f b.txt && ! git rev-parse --verify -q refs/heads/compare/w/codex && rm -rf /tmp/termium-cmp /tmp/termium-cmp.worktrees");
    }

    #[test]
    fn apply_keeps_text_in_other_encodings() {
        let base_dir = std::env::temp_dir().join(format!("termium-compare-enc-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base_dir);
        let repo = base_dir.join("repo");
        std::fs::create_dir_all(&repo).unwrap();
        sh(&repo, &["init", "-q", "-b", "main"]);
        std::fs::write(repo.join("latin1.txt"), b"caf\xe9\nold\n").unwrap();
        sh(&repo, &["add", "."]);
        sh(&repo, &["commit", "-q", "-m", "first"]);
        let repo_s = repo.to_string_lossy().into_owned();
        let head = repo_head(&repo_s).unwrap();
        let wt = crate::system::git_worktree_add(&repo_s, "compare/enc/claude").unwrap();
        std::fs::write(Path::new(&wt).join("latin1.txt"), b"caf\xe9\nna\xefve\n").unwrap();
        let applied = worktree_apply(&repo_s, &wt, &head.sha, "Claude");
        assert!(applied.is_ok(), "{:?}", applied.err());
        assert_eq!(std::fs::read(repo.join("latin1.txt")).unwrap(), b"caf\xe9\nna\xefve\n");
        worktree_remove(&repo_s, &wt, "compare/enc/claude").unwrap();
        let _ = std::fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn compare_apply_and_remove() {
        let base_dir = std::env::temp_dir().join(format!("termium-compare-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base_dir);
        let repo = base_dir.join("repo");
        std::fs::create_dir_all(&repo).unwrap();
        sh(&repo, &["init", "-q", "-b", "main"]);
        std::fs::write(repo.join("a.txt"), "one\ntwo\nthree\n").unwrap();
        sh(&repo, &["add", "."]);
        sh(&repo, &["commit", "-q", "-m", "first"]);
        let repo_s = repo.to_string_lossy().into_owned();
        let head = repo_head(&repo_s).unwrap();
        assert!(!head.dirty);
        assert_eq!(head.branch.as_deref(), Some("main"));

        let wt = crate::system::git_worktree_add(&repo_s, "compare/x/claude").unwrap();
        let wt_path = Path::new(&wt);
        // The agent edits a file, adds an untracked one and commits part of its work.
        std::fs::write(wt_path.join("a.txt"), "one\nTWO\nthree\n").unwrap();
        sh(wt_path, &["commit", "-q", "-am", "agent"]);
        std::fs::write(wt_path.join("new.txt"), "hello\n").unwrap();

        let r = worktree_result(&wt, &head.sha).unwrap();
        let mut paths: Vec<_> = r.files.iter().map(|f| (f.path.as_str(), f.status.as_str())).collect();
        paths.sort();
        assert_eq!(paths, vec![("a.txt", "M"), ("new.txt", "A")]);
        assert_eq!((r.added, r.removed, r.commits), (2, 1, 1));
        assert!(worktree_file_diff(&wt, &head.sha, "a.txt").unwrap().contains("+TWO"));

        // Your own folder moved on meanwhile (another file): the result still applies.
        std::fs::write(repo.join("b.txt"), "mine\n").unwrap();
        let applied = worktree_apply(&repo_s, &wt, &head.sha, "Claude").unwrap();
        assert_eq!((applied.files, applied.conflicts.len()), (2, 0));
        assert!(applied.checkpoint.is_some());
        assert_eq!(std::fs::read_to_string(repo.join("a.txt")).unwrap().replace("\r\n", "\n"), "one\nTWO\nthree\n");
        assert!(repo.join("new.txt").exists() && repo.join("b.txt").exists());

        // Not a worktree: refused. The real one: removed with its branch.
        assert!(worktree_remove(&repo_s, &repo_s, "main").is_err());
        assert!(worktree_apply(&repo_s, &repo_s, &head.sha, "x").is_err());
        worktree_remove(&repo_s, &wt, "compare/x/claude").unwrap();
        assert!(!wt_path.exists());
        assert!(git(&repo_s, &["rev-parse", "--verify", "--quiet", "refs/heads/compare/x/claude"]).is_err());
        let _ = std::fs::remove_dir_all(&base_dir);
    }
}
