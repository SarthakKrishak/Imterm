//! Spaces whose folder lives inside a WSL distro (\\wsl.localhost\Ubuntu\home\me\app, or the
//! older \\wsl$\Ubuntu\…). Their terminals and agents run inside the distro, in that folder,
//! with your Linux login shell (so its PATH finds agents installed there), and git runs there
//! too: Windows git on a \\wsl path is slow and sees different line endings and permissions.

use crate::profiles::hidden;
use std::process::Command;

/// `\\wsl.localhost\Ubuntu\home\me` → ("Ubuntu", "/home/me").
pub fn split(path: &str) -> Option<(String, String)> {
    let p = path.replace('/', "\\");
    let rest = p.strip_prefix("\\\\")?;
    let (host, rest) = rest.split_once('\\')?;
    if !(host.eq_ignore_ascii_case("wsl$") || host.eq_ignore_ascii_case("wsl.localhost")) {
        return None;
    }
    let (distro, sub) = rest.split_once('\\').unwrap_or((rest, ""));
    if distro.is_empty() || distro.contains(['"', '\0']) || distro.starts_with('-') {
        return None;
    }
    let sub = sub.trim_end_matches('\\');
    if sub.split('\\').any(|c| c == "..") || sub.contains('\0') {
        return None;
    }
    Some((distro.to_string(), format!("/{}", sub.replace('\\', "/"))))
}

pub fn is_wsl(path: &str) -> bool {
    split(path).is_some()
}

/// ("Ubuntu", "/home/me") → `\\wsl.localhost\Ubuntu\home\me`.
pub fn to_unc(distro: &str, linux: &str) -> String {
    format!("\\\\wsl.localhost\\{distro}{}", linux.trim_end_matches('/').replace('/', "\\"))
}

fn wsl_exe() -> String {
    let root = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into());
    format!(r"{root}\System32\wsl.exe")
}

/// A Windows path as the distro sees it: `C:\Users\x` → `/mnt/c/Users/x`; a \\wsl path of the
/// same distro → its Linux path. Anything else is passed through.
fn arg_for(distro: &str, a: &str) -> String {
    if let Some((d, lin)) = split(a) {
        if d.eq_ignore_ascii_case(distro) {
            return lin;
        }
    }
    let b = a.as_bytes();
    if b.len() >= 3 && b[0].is_ascii_alphabetic() && b[1] == b':' && (b[2] == b'\\' || b[2] == b'/') {
        return format!("/mnt/{}/{}", (b[0] as char).to_ascii_lowercase(), a[3..].replace('\\', "/"));
    }
    a.to_string()
}

/// The login shell that runs an agent: the user's own (from /etc/passwd), interactive, so the
/// PATH their shell profile sets (nvm, ~/.local/bin…) applies. When the agent exits you stay in
/// that shell, in the same folder, as with agents on Windows.
const AGENT_SCRIPT: &str = r#"s=$(getent passwd "$(id -un)" 2>/dev/null | cut -d: -f7); [ -x "$s" ] || s=/bin/sh; "$s" -lic "$1"; exec "$s" -l"#;

/// wsl.exe arguments for a terminal (or an agent, when `agent_cmd` is set) in `linux_dir`.
pub fn launch_args(distro: &str, linux_dir: &str, agent_cmd: Option<&str>) -> Vec<String> {
    let mut a = vec!["-d".into(), distro.into(), "--cd".into(), linux_dir.into()];
    if let Some(cmd) = agent_cmd {
        a.extend(["--exec".into(), "sh".into(), "-c".into(), AGENT_SCRIPT.into(), "termium-agent".into(), cmd.into()]);
    }
    a
}

pub fn program() -> String {
    wsl_exe()
}

/// Run git inside the distro. Paths in the arguments are translated; paths git prints that
/// Termium reads back (the repo root, worktree folders) come back as \\wsl.localhost paths.
pub fn git(dir: &str, args: &[&str], env: &[(&str, &str)]) -> Result<String, String> {
    let (distro, _) = split(dir).ok_or("not a WSL path")?;
    let text = String::from_utf8_lossy(&git_bytes(dir, args, env)?).into_owned();
    Ok(match args {
        ["rev-parse", "--show-toplevel"] => format!("{}\n", to_unc(&distro, text.trim())),
        ["worktree", "list", "--porcelain"] => text
            .lines()
            .map(|l| match l.strip_prefix("worktree ") {
                Some(p) => format!("worktree {}", to_unc(&distro, p)),
                None => l.to_string(),
            })
            .collect::<Vec<_>>()
            .join("\n"),
        _ => text,
    })
}

/// What git printed, byte for byte.
pub fn git_bytes(dir: &str, args: &[&str], env: &[(&str, &str)]) -> Result<Vec<u8>, String> {
    let (distro, linux) = split(dir).ok_or("not a WSL path")?;
    let mut cmd = Command::new(wsl_exe());
    cmd.args(["-d", &distro, "--cd", &linux, "--exec", "git", "--no-optional-locks", "-c", "core.fsmonitor=false"]);
    for a in args {
        cmd.arg(arg_for(&distro, a));
    }
    // Environment reaches Linux only when named in WSLENV (/p: translate a Windows path).
    if !env.is_empty() {
        let mut names: Vec<String> = std::env::var("WSLENV").ok().filter(|v| !v.is_empty()).into_iter().collect();
        for (k, v) in env {
            cmd.env(k, v);
            let is_path = v.len() > 2 && v.as_bytes()[1] == b':';
            names.push(if is_path { format!("{k}/p") } else { (*k).to_string() });
        }
        cmd.env("WSLENV", names.join(":"));
    }
    let out = hidden(&mut cmd).output().map_err(|e| format!("WSL isn't available: {e}"))?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(if err.is_empty() { "git failed in WSL (is git installed in the distro?)".into() } else { err });
    }
    Ok(out.stdout)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths() {
        assert_eq!(split(r"\\wsl.localhost\Ubuntu\home\me\app"), Some(("Ubuntu".into(), "/home/me/app".into())));
        assert_eq!(split(r"\\wsl$\Debian\srv\"), Some(("Debian".into(), "/srv".into())));
        assert_eq!(split("//wsl.localhost/Ubuntu"), Some(("Ubuntu".into(), "/".into())));
        assert_eq!(split(r"\\server\share\x"), None);
        assert_eq!(split(r"C:\code"), None);
        assert_eq!(split(r"\\wsl.localhost\Ubuntu\home\..\etc"), None);
        assert_eq!(split(r"\\wsl.localhost\-x\home"), None);
        assert_eq!(to_unc("Ubuntu", "/home/me/app"), r"\\wsl.localhost\Ubuntu\home\me\app");
        assert_eq!(arg_for("Ubuntu", r"C:\Users\x\AppData\Local\Temp\a.patch"), "/mnt/c/Users/x/AppData/Local/Temp/a.patch");
        assert_eq!(arg_for("Ubuntu", r"\\wsl.localhost\Ubuntu\home\me\app.worktrees\x"), "/home/me/app.worktrees/x");
        assert_eq!(arg_for("Ubuntu", "--porcelain"), "--porcelain");
        assert_eq!(arg_for("Ubuntu", "HEAD:refs/heads/x"), "HEAD:refs/heads/x");
    }

    /// Against this machine's default distro: cargo test wsl::tests::live -- --ignored --nocapture
    #[test]
    #[ignore]
    fn live() {
        let distro = std::env::var("WSL_DISTRO").unwrap_or_else(|_| "Ubuntu".into());
        let args = launch_args(&distro, "/tmp", Some(r#"printf '%s|' "a b" 'c"d'; echo; pwd"#));
        // No terminal: the login shell the agent drops into afterwards reads EOF and exits.
        let out = Command::new(wsl_exe()).args(&args).stdin(std::process::Stdio::null()).output().unwrap();
        let text = String::from_utf8_lossy(&out.stdout);
        println!("{text}");
        assert!(text.contains("a b|c\"d|"), "arguments must arrive intact: {text}");
        assert!(text.contains("/tmp"));
        let dir = format!(r"\\wsl.localhost\{distro}\tmp\termium-wsl-test");
        let _ = Command::new(wsl_exe()).args(["-d", &distro, "--exec", "sh", "-c", "rm -rf /tmp/termium-wsl-test && mkdir -p /tmp/termium-wsl-test && cd /tmp/termium-wsl-test && git init -q -b main && git -c user.name=t -c user.email=t@t commit -q --allow-empty -m x"]).output();
        assert_eq!(git(&dir, &["rev-parse", "--show-toplevel"], &[]).unwrap().trim(), dir);
        assert!(git(&dir, &["status", "--porcelain=v1", "--branch"], &[]).unwrap().starts_with("## main"));
        let idx = std::env::temp_dir().join("termium-wsl-test.idx");
        let idx_s = idx.to_string_lossy().into_owned();
        let tree = git(&dir, &["write-tree"], &[("GIT_INDEX_FILE", &idx_s)]).unwrap();
        assert_eq!(tree.trim().len(), 40);
        assert!(idx.exists(), "GIT_INDEX_FILE must reach Linux as a translated path");
        let _ = std::fs::remove_file(idx);
    }
}
