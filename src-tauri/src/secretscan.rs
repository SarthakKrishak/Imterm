//! Secret guard for the Changes panel: looks at the lines an agent added (and at new,
//! untracked files) for things that look like real credentials, so they're caught before a
//! commit. Stricter than the clipboard check: it looks for key formats and quoted secret-looking
//! values, not words like "password", which ordinary code is full of.

use regex::Regex;
use serde::Serialize;
use std::sync::LazyLock;

/// Well-known key formats. Each alternative is anchored on a distinctive prefix plus enough key
/// characters that prose and code identifiers don't match.
static KEY: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(concat!(
        r"(?P<k>",
        r"-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----",
        r"|sk-ant-[A-Za-z0-9_-]{32,}",
        r"|sk-or-v1-[a-f0-9]{48,}",
        r"|sk-proj-[A-Za-z0-9_-]{32,}",
        r"|sk-[A-Za-z0-9]{40,}",
        r"|(?:sk|rk)_live_[A-Za-z0-9]{20,}",
        r"|gh[pousr]_[A-Za-z0-9]{36,}",
        r"|github_pat_[A-Za-z0-9_]{40,}",
        r"|glpat-[A-Za-z0-9_-]{20,}",
        r"|xox[abposr]-[A-Za-z0-9-]{20,}",
        r"|(?:AKIA|ASIA)[0-9A-Z]{16}",
        r"|AIza[0-9A-Za-z_-]{35}",
        r"|npm_[A-Za-z0-9]{36}",
        r"|hf_[A-Za-z0-9]{34,}",
        r"|SG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}",
        r"|dop_v1_[a-f0-9]{64}",
        r"|eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}",
        r")"
    ))
    .expect("key regex")
});

/// `api_key = "…"`, `"secret": "…"`, `PASSWORD='…'`: a sensitive name given a quoted literal.
static ASSIGN: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?i)\b(?:api[_-]?key|secret(?:[_-]?key)?|client[_-]?secret|access[_-]?token|auth[_-]?token|token|passwd|password)\b["']?\s*[:=]\s*["']([^"'\s]{12,})["']"#)
        .expect("assign regex")
});

/// Values that are obviously not real secrets.
fn placeholder(v: &str) -> bool {
    let l = v.to_ascii_lowercase();
    ["your", "xxx", "<", "${", "{{", "changeme", "example", "dummy", "placeholder", "redacted", "****", "process.env", "env("]
        .iter()
        .any(|p| l.contains(p))
        || v.chars().all(|c| c == v.chars().next().unwrap_or(' '))
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Finding {
    pub file: String,
    pub line: u32,
    /// The match with its middle hidden, e.g. "sk-or-v1-0a1b…9f8e".
    pub preview: String,
}

fn mask(s: &str) -> String {
    let chars: Vec<char> = s.chars().collect();
    if chars.len() <= 12 {
        return "…".into();
    }
    let head: String = chars[..8.min(chars.len() / 3)].iter().collect();
    let tail: String = chars[chars.len() - 4..].iter().collect();
    format!("{head}…{tail}")
}

/// Secrets on one line, if any.
pub fn scan_line(text: &str) -> Option<String> {
    if let Some(m) = KEY.captures(text).and_then(|c| c.name("k")) {
        let s = m.as_str();
        return Some(if s.starts_with("-----BEGIN") { s.to_string() } else { mask(s) });
    }
    ASSIGN.captures_iter(text).filter_map(|c| c.get(1)).map(|m| m.as_str())
        .find(|v| !placeholder(v)).map(mask)
}

/// Added lines of a unified diff (`--unified=0`), with their new line numbers.
pub fn scan_unified_diff(diff: &str, out: &mut Vec<Finding>) {
    let mut file = String::new();
    let mut line: u32 = 0;
    for l in diff.lines() {
        if out.len() >= MAX_FINDINGS { break; }
        if let Some(f) = l.strip_prefix("+++ ") {
            file = f.strip_prefix("b/").unwrap_or(f).to_string();
        } else if let Some(h) = l.strip_prefix("@@ ") {
            // "@@ -a,b +c,d @@": the new file starts at c
            line = h.split_whitespace().find(|p| p.starts_with('+')).and_then(|p| p[1..].split(',').next()?.parse().ok()).unwrap_or(0);
        } else if let Some(text) = l.strip_prefix('+') {
            if file != "/dev/null" {
                if let Some(preview) = scan_line(text) {
                    out.push(Finding { file: file.clone(), line, preview });
                }
            }
            line += 1;
        }
    }
}

const MAX_FINDINGS: usize = 20;
const MAX_FILE: u64 = 1024 * 1024;

/// Everything uncommitted in the repo at `path`: added lines of tracked files, and whole new files.
/// `git` runs a git command in the repo.
pub fn scan_repo(git: impl Fn(&[&str]) -> Result<String, String>) -> Result<Vec<Finding>, String> {
    let mut out = vec![];
    for args in [
        &["diff", "--cached", "--unified=0", "--no-color", "--no-ext-diff", "--no-textconv"][..],
        &["diff", "--unified=0", "--no-color", "--no-ext-diff", "--no-textconv"][..],
    ] {
        scan_unified_diff(&git(args)?, &mut out);
    }
    let root = git(&["rev-parse", "--show-toplevel"])?.trim().to_string();
    // The whole repository, named from its root, as `git diff` does above: the space can be a
    // folder inside it.
    let untracked = git(&["ls-files", "--others", "--exclude-standard", "--full-name", "-z", "--", ":/"]).unwrap_or_default();
    for rel in untracked.split('\0').filter(|f| !f.is_empty()) {
        if out.len() >= MAX_FINDINGS {
            break;
        }
        let Ok(_parents) = crate::code::pin_parents(&root, rel) else { continue };
        let Ok(full) = crate::code::resolve(&root, rel) else { continue };
        let Ok(meta) = std::fs::symlink_metadata(&full) else { continue };
        if !meta.is_file() || meta.len() > MAX_FILE {
            continue;
        }
        let Ok(bytes) = std::fs::read(&full) else { continue };
        if bytes[..bytes.len().min(8192)].contains(&0) {
            continue; // binary
        }
        let text = String::from_utf8_lossy(&bytes);
        for (i, l) in text.lines().enumerate() {
            if let Some(preview) = scan_line(l) {
                out.push(Finding { file: rel.to_string(), line: i as u32 + 1, preview });
            }
        }
    }
    out.truncate(MAX_FINDINGS);
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_real_looking_keys() {
        assert!(scan_line(r#"const key = "sk-or-v1-0123456789abcdef0123456789abcdef0123456789abcdef0123";"#).is_some());
        assert!(scan_line("OPENAI_API_KEY=sk-proj-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcd").is_some());
        assert!(scan_line("token: ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ab").is_some());
        assert!(scan_line("aws = AKIAIOSFODNN7EXAMPLE").is_some());
        assert!(scan_line("-----BEGIN OPENSSH PRIVATE KEY-----").is_some());
        assert!(scan_line(r#"password = "hunter2-Correct-Horse""#).is_some());
        assert!(scan_line(r#"  "client_secret": "q8Zr4mNvX2pLk9TfW3hJ""#).is_some());
    }

    #[test]
    fn checks_after_placeholder() {
        assert!(scan_line(r#"password = "your-password-here", password = "K8qW4n2Rh7pZJX9G""#).is_some());
    }

    #[test]
    fn ignores_ordinary_code() {
        for l in [
            "const password = input.value;",
            "if (!token) return;",
            r#"apiKey: process.env.OPENAI_API_KEY,"#,
            r#"password = "your-password-here""#,
            r#"API_KEY="${API_KEY}""#,
            r#"secret: "xxxxxxxxxxxxxxxx""#,
            "// rotate the api key every 90 days",
            "import { createToken } from './auth';",
            "const sk = 'sk-'; // prefix",
        ] {
            assert!(scan_line(l).is_none(), "false positive: {l}");
        }
    }

    #[test]
    fn masks_and_numbers_diff_lines() {
        let diff = "diff --git a/src/cfg.ts b/src/cfg.ts\n--- a/src/cfg.ts\n+++ b/src/cfg.ts\n@@ -10,0 +11,2 @@\n+const a = 1;\n+const k = \"ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ab\";\n";
        let mut out = vec![];
        scan_unified_diff(diff, &mut out);
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].file, "src/cfg.ts");
        assert_eq!(out[0].line, 12);
        assert!(out[0].preview.contains('…') && !out[0].preview.contains("MNOPQRS"));
    }
}
