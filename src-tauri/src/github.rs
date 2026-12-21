//! GitHub, through the GitHub CLI (`gh`) the user has signed in to: the pull request for the
//! current branch and its checks, opening one, and turning failing checks and review comments
//! into a message for an agent. Termium keeps no token of its own; `gh` holds the sign-in.
//!
//! Everything here is one call per user action or per Changes-panel refresh: nothing polls in
//! the background, and every `gh` run has a time limit.

use crate::profiles::{find_in_path, hidden};
use crate::system::git;
use serde::Serialize;
use std::io::Read;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

fn gh_path() -> Option<PathBuf> {
    // Only the real executable: a gh.cmd or gh.ps1 shim would run through a shell.
    find_in_path("gh").filter(|p| p.extension().is_some_and(|e| e.eq_ignore_ascii_case("exe")))
        .or_else(|| {
            let p = PathBuf::from(std::env::var_os("ProgramFiles")?).join("GitHub CLI").join("gh.exe");
            p.is_file().then_some(p)
        })
}

/// Run gh in `dir`, at most `secs` seconds. Ok(stdout) on success, Err((code, stderr)) otherwise.
fn gh(dir: &str, args: &[&str], secs: u64) -> Result<String, (i32, String)> {
    crate::code::local_path(dir).map_err(|e| (-1, e))?;
    let exe = gh_path().ok_or((-1, "GitHub CLI isn't installed.".to_string()))?;
    let mut cmd = Command::new(exe);
    cmd.args(args)
        .current_dir(dir)
        .env("GH_PROMPT_DISABLED", "1")
        .env("GH_NO_UPDATE_NOTIFIER", "1")
        .env("NO_COLOR", "1")
        .env("GH_PAGER", "")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = hidden(&mut cmd).spawn().map_err(|e| (-1, e.to_string()))?;
    let mut out = child.stdout.take().unwrap();
    let mut err = child.stderr.take().unwrap();
    let t_out = std::thread::spawn(move || { let mut s = Vec::new(); let _ = out.read_to_end(&mut s); s });
    let t_err = std::thread::spawn(move || { let mut s = Vec::new(); let _ = err.read_to_end(&mut s); s });
    let deadline = Instant::now() + Duration::from_secs(secs);
    let status = loop {
        match child.try_wait() {
            Ok(Some(s)) => break s,
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(40)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return Err((-1, "GitHub didn't answer in time.".into()));
            }
        }
    };
    let stdout = String::from_utf8_lossy(&t_out.join().unwrap_or_default()).into_owned();
    let stderr = String::from_utf8_lossy(&t_err.join().unwrap_or_default()).trim().to_string();
    if status.success() { Ok(stdout) } else { Err((status.code().unwrap_or(-1), stderr)) }
}

fn repo_root(path: &str) -> Result<String, String> {
    Ok(git(path, &["rev-parse", "--show-toplevel"])?.trim().replace('/', "\\"))
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct GhStatus {
    pub installed: bool,
    pub signed_in: bool,
    /// The repo has a remote on GitHub (github.com or GitHub Enterprise, as `gh` sees it).
    pub github_remote: bool,
}

pub fn status(path: &str) -> GhStatus {
    let mut s = GhStatus { installed: gh_path().is_some(), ..Default::default() };
    // The Windows GitHub CLI can't work in a WSL folder; use gh inside the distro there.
    if crate::wsl::is_wsl(path) {
        return s;
    }
    let Ok(root) = repo_root(path) else { return s };
    let remotes = git(&root, &["remote", "-v"]).unwrap_or_default().to_lowercase();
    s.github_remote = remotes.contains("github");
    if s.installed {
        s.signed_in = gh(&root, &["auth", "status", "--active"], 10).is_ok() || gh(&root, &["auth", "status"], 10).is_ok();
    }
    s
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Check {
    pub name: String,
    /// "pass" | "fail" | "pending" | "skipped"
    pub state: String,
    pub url: Option<String>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PullRequest {
    pub number: u64,
    pub title: String,
    pub url: String,
    /// "OPEN" | "CLOSED" | "MERGED"
    pub state: String,
    pub draft: bool,
    /// "APPROVED" | "CHANGES_REQUESTED" | "REVIEW_REQUIRED" | null
    pub review: Option<String>,
    pub checks: Vec<Check>,
    pub comments: u64,
    pub base: String,
}

fn check_state(c: &serde_json::Value) -> String {
    // CheckRun: status + conclusion. StatusContext: state.
    let s = |k: &str| c[k].as_str().unwrap_or_default().to_uppercase();
    if c["__typename"] == "StatusContext" || c["status"].is_null() && !c["state"].is_null() {
        return match s("state").as_str() {
            "SUCCESS" => "pass",
            "FAILURE" | "ERROR" => "fail",
            _ => "pending",
        }
        .into();
    }
    if s("status") != "COMPLETED" {
        return "pending".into();
    }
    match s("conclusion").as_str() {
        "SUCCESS" | "NEUTRAL" => "pass",
        "SKIPPED" | "STALE" => "skipped",
        "" => "pending",
        _ => "fail", // FAILURE, CANCELLED, TIMED_OUT, ACTION_REQUIRED, STARTUP_FAILURE
    }
    .into()
}

fn parse_pr(v: &serde_json::Value) -> Option<PullRequest> {
    let checks = v["statusCheckRollup"].as_array().map(|a| {
        a.iter()
            .map(|c| Check {
                name: c["name"].as_str().or_else(|| c["context"].as_str()).unwrap_or("check").to_string(),
                state: check_state(c),
                url: c["detailsUrl"].as_str().or_else(|| c["targetUrl"].as_str()).filter(|u| !u.is_empty()).map(String::from),
            })
            .collect()
    });
    Some(PullRequest {
        number: v["number"].as_u64()?,
        title: v["title"].as_str().unwrap_or_default().to_string(),
        url: v["url"].as_str().unwrap_or_default().to_string(),
        state: v["state"].as_str().unwrap_or("OPEN").to_string(),
        draft: v["isDraft"].as_bool().unwrap_or(false),
        review: v["reviewDecision"].as_str().filter(|s| !s.is_empty()).map(String::from),
        checks: checks.unwrap_or_default(),
        comments: v["comments"].as_array().map_or(0, |c| c.len() as u64),
        base: v["baseRefName"].as_str().unwrap_or_default().to_string(),
    })
}

/// The pull request for the branch checked out at `path`, if there is one.
pub fn pr_for_branch(path: &str) -> Result<Option<PullRequest>, String> {
    let root = repo_root(path)?;
    match gh(&root, &["pr", "view", "--json", "number,title,url,state,isDraft,reviewDecision,statusCheckRollup,comments,baseRefName"], 20) {
        Ok(out) => {
            let v: serde_json::Value = serde_json::from_str(&out).map_err(|_| "GitHub sent a reply Termium couldn't read.".to_string())?;
            Ok(parse_pr(&v))
        }
        Err((_, e)) if e.to_lowercase().contains("no pull requests found") => Ok(None),
        Err((_, e)) => Err(friendly(&e)),
    }
}

fn friendly(e: &str) -> String {
    let l = e.to_lowercase();
    if l.contains("gh auth login") || l.contains("not logged") || l.contains("authentication") {
        "Sign in to GitHub first: run `gh auth login` in a terminal.".into()
    } else if l.contains("could not resolve to a repository") || l.contains("none of the git remotes") || l.contains("no git remotes") {
        "This repository has no GitHub remote.".into()
    } else if e.is_empty() {
        "GitHub CLI failed.".into()
    } else {
        e.lines().last().unwrap_or(e).trim_start_matches("error: ").to_string()
    }
}

/// Push the branch and open a pull request for it. Returns its URL.
pub fn pr_create(path: &str, title: &str, body: &str, draft: bool) -> Result<String, String> {
    let root = repo_root(path)?;
    let title = title.trim();
    if title.is_empty() || title.len() > 256 {
        return Err("Give the pull request a title.".into());
    }
    let branch = git(&root, &["symbolic-ref", "--quiet", "--short", "HEAD"]).map_err(|_| "Check out a branch first.".to_string())?;
    let branch = branch.trim();
    if branch.is_empty() || branch.starts_with('-') {
        return Err("Check out a branch first.".into());
    }
    // Push first, so `gh` never stops to ask where to push.
    let remote = git(&root, &["config", "--get", &format!("branch.{branch}.remote")]).map(|r| r.trim().to_string()).unwrap_or_default();
    let remote = if remote.is_empty() { "origin".to_string() } else { remote };
    if remote.starts_with('-') {
        return Err("Unexpected remote name.".into());
    }
    // No terminal to ask for a password in: fail instead of waiting (a credential manager's own window still works).
    crate::system::git_env(&root, &["push", "--set-upstream", &remote, &format!("HEAD:refs/heads/{branch}")], &[("GIT_TERMINAL_PROMPT", "0")])
        .map_err(|e| format!("Couldn't push {branch}: {e}"))?;
    let mut args = vec!["pr", "create", "--title", title, "--body", body, "--head", branch];
    if draft {
        args.push("--draft");
    }
    let out = gh(&root, &args, 60).map_err(|(_, e)| friendly(&e))?;
    Ok(out.lines().rev().find(|l| l.starts_with("http")).unwrap_or(out.trim()).trim().to_string())
}

/// The Actions run id in a check's details URL: …/actions/runs/<id>/job/<job>.
fn run_id(url: &str) -> Option<&str> {
    let rest = url.split("/actions/runs/").nth(1)?;
    let id = rest.split(['/', '?', '#']).next()?;
    (!id.is_empty() && id.chars().all(|c| c.is_ascii_digit())).then_some(id)
}

/// The tail of each failing GitHub Actions log, as a message for an agent.
pub fn failing_checks_message(path: &str) -> Result<String, String> {
    let root = repo_root(path)?;
    let pr = pr_for_branch(&root)?.ok_or("There's no pull request for this branch.")?;
    let failing: Vec<&Check> = pr.checks.iter().filter(|c| c.state == "fail").collect();
    if failing.is_empty() {
        return Err("No checks are failing.".into());
    }
    let mut msg = format!("These CI checks are failing on pull request #{} ({}). Find the cause and fix it:\n", pr.number, pr.title);
    let mut seen = std::collections::HashSet::new();
    let mut budget: usize = 24_000;
    for c in &failing {
        msg.push_str(&format!("\n## {}\n", c.name));
        let Some(id) = c.url.as_deref().and_then(run_id) else {
            if let Some(u) = &c.url { msg.push_str(&format!("Details: {u}\n")); }
            continue;
        };
        if !seen.insert(id.to_string()) || budget == 0 {
            continue;
        }
        match gh(&root, &["run", "view", id, "--log-failed"], 45) {
            Ok(log) => {
                // The end of the log is where the error is; keep the last lines that fit.
                let lines: Vec<&str> = log.lines().collect();
                let tail = &lines[lines.len().saturating_sub(120)..];
                let mut text = tail.join("\n");
                if text.len() > budget.min(8_000) {
                    let cut = text.len() - budget.min(8_000);
                    let cut = (cut..text.len()).find(|i| text.is_char_boundary(*i)).unwrap_or(text.len());
                    text = text[cut..].to_string();
                }
                budget = budget.saturating_sub(text.len());
                msg.push_str("```\n");
                msg.push_str(&text);
                msg.push_str("\n```\n");
            }
            Err((_, e)) => msg.push_str(&format!("(Couldn't fetch the log: {})\n", friendly(&e))),
        }
    }
    Ok(msg)
}

/// Review comments on the pull request (on lines, and change requests), as a message for an agent.
pub fn review_comments_message(path: &str) -> Result<String, String> {
    let root = repo_root(path)?;
    let pr = pr_for_branch(&root)?.ok_or("There's no pull request for this branch.")?;
    let n = pr.number.to_string();
    let line_comments = gh(&root, &["api", "--paginate", &format!("repos/{{owner}}/{{repo}}/pulls/{n}/comments")], 30).map_err(|(_, e)| friendly(&e))?;
    let reviews = gh(&root, &["pr", "view", &n, "--json", "reviews,comments"], 30).map_err(|(_, e)| friendly(&e))?;
    let msg = format_review(pr.number, &pr.title, &line_comments, &reviews);
    msg.ok_or_else(|| "There are no review comments on this pull request.".into())
}

fn format_review(number: u64, title: &str, line_comments: &str, reviews: &str) -> Option<String> {
    // `gh api --paginate` prints one JSON array per page, back to back.
    let mut lines: Vec<serde_json::Value> = vec![];
    let mut stream = serde_json::Deserializer::from_str(line_comments).into_iter::<serde_json::Value>();
    while let Some(Ok(serde_json::Value::Array(page))) = stream.next() {
        lines.extend(page);
    }
    let r: serde_json::Value = serde_json::from_str(reviews).unwrap_or_default();
    let mut items = vec![];
    for c in &lines {
        // Replies in a thread are kept; outdated comments (no current line) are left out.
        let Some(line) = c["line"].as_u64().or_else(|| c["original_line"].as_u64()) else { continue };
        if c["line"].is_null() && c["position"].is_null() {
            continue;
        }
        let who = c["user"]["login"].as_str().unwrap_or("reviewer");
        let body = c["body"].as_str().unwrap_or_default().trim();
        if body.is_empty() { continue; }
        items.push(format!("- {}:{} ({who}): {}", c["path"].as_str().unwrap_or("?"), line, body.replace('\n', "\n  ")));
    }
    for rv in r["reviews"].as_array().into_iter().flatten() {
        let body = rv["body"].as_str().unwrap_or_default().trim();
        if body.is_empty() { continue; }
        let who = rv["author"]["login"].as_str().unwrap_or("reviewer");
        let state = rv["state"].as_str().unwrap_or_default().replace('_', " ").to_lowercase();
        items.push(format!("- Review ({who}, {state}): {}", body.replace('\n', "\n  ")));
    }
    for c in r["comments"].as_array().into_iter().flatten() {
        let body = c["body"].as_str().unwrap_or_default().trim();
        if body.is_empty() { continue; }
        let who = c["author"]["login"].as_str().unwrap_or("someone");
        items.push(format!("- Comment ({who}): {}", body.replace('\n', "\n  ")));
    }
    if items.is_empty() {
        return None;
    }
    Some(format!("Address the review feedback on pull request #{number} ({title}):\n\n{}", items.join("\n")))
}

/// Stage everything and commit it, as `git commit -am` would plus new files.
pub fn commit_all(path: &str, message: &str) -> Result<String, String> {
    let root = repo_root(path)?;
    let message = message.trim();
    if message.is_empty() {
        return Err("Write a commit message.".into());
    }
    git(&root, &["add", "-A"])?;
    git(&root, &["commit", "-m", message]).map_err(|e| if e.is_empty() { "Nothing to commit.".into() } else { e })?;
    Ok(git(&root, &["rev-parse", "--short", "HEAD"])?.trim().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_pr_and_checks() {
        let v: serde_json::Value = serde_json::from_str(r#"{
            "number": 42, "title": "Add dark mode", "url": "https://github.com/o/r/pull/42", "state": "OPEN", "isDraft": false,
            "reviewDecision": "CHANGES_REQUESTED", "baseRefName": "main", "comments": [{}, {}],
            "statusCheckRollup": [
                {"__typename": "CheckRun", "name": "build", "status": "COMPLETED", "conclusion": "SUCCESS", "detailsUrl": "https://github.com/o/r/actions/runs/123/job/9"},
                {"__typename": "CheckRun", "name": "test", "status": "COMPLETED", "conclusion": "FAILURE", "detailsUrl": "https://github.com/o/r/actions/runs/456/job/7"},
                {"__typename": "CheckRun", "name": "lint", "status": "IN_PROGRESS", "conclusion": "", "detailsUrl": ""},
                {"__typename": "CheckRun", "name": "docs", "status": "COMPLETED", "conclusion": "SKIPPED"},
                {"__typename": "StatusContext", "context": "ci/vercel", "state": "ERROR", "targetUrl": "https://vercel.com/x"}
            ]
        }"#).unwrap();
        let pr = parse_pr(&v).unwrap();
        assert_eq!((pr.number, pr.review.as_deref(), pr.comments, pr.base.as_str()), (42, Some("CHANGES_REQUESTED"), 2, "main"));
        let states: Vec<_> = pr.checks.iter().map(|c| (c.name.as_str(), c.state.as_str())).collect();
        assert_eq!(states, vec![("build", "pass"), ("test", "fail"), ("lint", "pending"), ("docs", "skipped"), ("ci/vercel", "fail")]);
        assert_eq!(pr.checks[2].url, None);
        assert_eq!(run_id(pr.checks[1].url.as_deref().unwrap()), Some("456"));
        assert_eq!(run_id("https://vercel.com/x"), None);
    }

    #[test]
    fn formats_review_feedback() {
        let pages = r#"[{"path":"src/a.ts","line":12,"position":3,"body":"Use a const here","user":{"login":"ana"}},
                        {"path":"src/old.ts","line":null,"position":null,"original_line":4,"body":"outdated","user":{"login":"ana"}}]
                       [{"path":"src/b.ts","line":3,"position":1,"body":"Typo\nin name","user":{"login":"bo"}}]"#;
        let reviews = r#"{"reviews":[{"author":{"login":"ana"},"state":"CHANGES_REQUESTED","body":"Needs tests"},{"author":{"login":"bo"},"state":"COMMENTED","body":""}],
                          "comments":[{"author":{"login":"cy"},"body":"Looks close"}]}"#;
        let m = format_review(7, "Fix", pages, reviews).unwrap();
        assert!(m.starts_with("Address the review feedback on pull request #7 (Fix):"));
        assert!(m.contains("- src/a.ts:12 (ana): Use a const here"));
        assert!(m.contains("- src/b.ts:3 (bo): Typo\n  in name"));
        assert!(!m.contains("outdated"));
        assert!(m.contains("- Review (ana, changes requested): Needs tests"));
        assert!(m.contains("- Comment (cy): Looks close"));
        assert!(format_review(1, "x", "[]", r#"{"reviews":[],"comments":[]}"#).is_none());
    }
}
