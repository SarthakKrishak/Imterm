//! Shell + agent discovery and launch-command construction.

use base64::Engine;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::Command;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

pub const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ShellProfile {
    pub id: String,
    pub name: String,
    /// pwsh | powershell | cmd | gitbash | wsl (the UI adds its SSH hosts as "ssh")
    pub kind: String,
    pub program: String,
    pub args: Vec<String>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct AgentDef {
    pub id: String,
    pub name: String,
    pub command: String,
    pub installed: bool,
    pub path: Option<String>,
    pub install_hint: String,
    pub resume_args: Option<String>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Profiles {
    pub shells: Vec<ShellProfile>,
    pub agents: Vec<AgentDef>,
    pub editor: Option<String>,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CustomAgent {
    pub id: String,
    pub name: String,
    pub command: String,
}

pub fn hidden(cmd: &mut Command) -> &mut Command {
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd
}

/// Folders to search: the PATH as Windows has it now (from the registry, the way new tabs get
/// it), then Termium's own. Termium's own PATH is frozen at launch, so on its own a CLI
/// installed while Termium runs (or by Termium's installer) would stay "not installed" until a
/// restart. Cached briefly: detection looks up a dozen names in a row.
fn search_dirs() -> Vec<PathBuf> {
    use parking_lot::Mutex;
    use std::sync::LazyLock;
    use std::time::{Duration, Instant};
    static CACHE: LazyLock<Mutex<Option<(Instant, Vec<PathBuf>)>>> = LazyLock::new(|| Mutex::new(None));
    let mut c = CACHE.lock();
    if let Some((at, dirs)) = c.as_ref() {
        if at.elapsed() < Duration::from_secs(2) {
            return dirs.clone();
        }
    }
    let fresh = crate::winenv::fresh_env().0.into_iter().find(|(k, _)| k.eq_ignore_ascii_case("PATH")).map(|(_, v)| v).unwrap_or_default();
    let own = std::env::var("PATH").unwrap_or_default();
    let mut dirs: Vec<PathBuf> = vec![];
    for d in std::env::split_paths(&fresh).chain(std::env::split_paths(&own)) {
        if !d.as_os_str().is_empty() && !dirs.iter().any(|x| x.as_os_str().eq_ignore_ascii_case(d.as_os_str())) {
            dirs.push(d);
        }
    }
    *c = Some((Instant::now(), dirs.clone()));
    dirs
}

/// Search PATH for `name` with the usual Windows extensions (plus .ps1 shims).
pub fn find_in_path(name: &str) -> Option<PathBuf> {
    let exts = ["exe", "cmd", "bat", "com", "ps1"];
    for dir in search_dirs() {
        for ext in exts {
            let p = dir.join(format!("{name}.{ext}"));
            if p.is_file() {
                return Some(p);
            }
        }
    }
    None
}

fn existing(p: impl AsRef<Path>) -> Option<String> {
    let p = p.as_ref();
    p.is_file().then(|| p.to_string_lossy().into_owned())
}

fn pwsh_path() -> Option<String> {
    find_in_path("pwsh")
        .map(|p| p.to_string_lossy().into_owned())
        .or_else(|| existing(r"C:\Program Files\PowerShell\7\pwsh.exe"))
}

fn windows_powershell() -> String {
    let root = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into());
    format!(r"{root}\System32\WindowsPowerShell\v1.0\powershell.exe")
}

fn git_bash_path() -> Option<String> {
    if let Some(git) = find_in_path("git") {
        // ...\Git\cmd\git.exe → ...\Git\bin\bash.exe
        if let Some(root) = git.parent().and_then(|p| p.parent()) {
            if let Some(b) = existing(root.join("bin").join("bash.exe")) {
                return Some(b);
            }
        }
    }
    let local = std::env::var("LOCALAPPDATA").unwrap_or_default();
    existing(r"C:\Program Files\Git\bin\bash.exe")
        .or_else(|| existing(format!(r"{local}\Programs\Git\bin\bash.exe")))
}

/// Installed WSL distros, read from the registry the way Windows Terminal does. Asking
/// `wsl.exe -l` instead starts a process on every launch and can wake the WSL service; on
/// Windows 11 a stub wsl.exe exists even when WSL isn't installed.
fn wsl_distros() -> Vec<String> {
    use winreg::{enums::HKEY_CURRENT_USER, RegKey};
    let Ok(lxss) = RegKey::predef(HKEY_CURRENT_USER).open_subkey(r"Software\Microsoft\Windows\CurrentVersion\Lxss") else {
        return vec![];
    };
    let default = lxss.get_value::<String, _>("DefaultDistribution").unwrap_or_default();
    let mut out: Vec<(bool, String)> = lxss
        .enum_keys()
        .flatten()
        .filter_map(|guid| {
            let k = lxss.open_subkey(&guid).ok()?;
            // State 1 = installed (others are mid-install or being removed).
            if k.get_value::<u32, _>("State").is_ok_and(|s| s != 1) {
                return None;
            }
            let name = k.get_value::<String, _>("DistributionName").ok()?.trim().to_string();
            Some((guid.eq_ignore_ascii_case(&default), name))
        })
        .filter(|(_, n)| !n.is_empty() && !n.starts_with("docker-desktop"))
        .collect();
    // The default distro first (as `wsl -l` lists it), then by name.
    out.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
    out.into_iter().map(|(_, n)| n).collect()
}

pub fn detect_shells() -> Vec<ShellProfile> {
    let mut v = vec![];
    if let Some(p) = pwsh_path() {
        v.push(ShellProfile { id: "pwsh".into(), name: "PowerShell 7".into(), kind: "pwsh".into(), program: p, args: vec![] });
    }
    v.push(ShellProfile {
        id: "powershell".into(),
        name: "Windows PowerShell".into(),
        kind: "powershell".into(),
        program: windows_powershell(),
        args: vec![],
    });
    if let Some(p) = git_bash_path() {
        v.push(ShellProfile {
            id: "gitbash".into(),
            name: "Git Bash".into(),
            kind: "gitbash".into(),
            program: p,
            args: vec!["--login".into(), "-i".into()],
        });
    }
    let comspec = std::env::var("ComSpec").unwrap_or_else(|_| r"C:\Windows\System32\cmd.exe".into());
    v.push(ShellProfile { id: "cmd".into(), name: "Command Prompt".into(), kind: "cmd".into(), program: comspec, args: vec![] });
    let root = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into());
    for d in wsl_distros() {
        v.push(ShellProfile {
            id: format!("wsl:{d}"),
            name: d.clone(),
            kind: "wsl".into(),
            program: format!(r"{root}\System32\wsl.exe"),
            args: vec!["-d".into(), d],
        });
    }
    v
}

struct KnownAgent {
    id: &'static str,
    name: &'static str,
    bins: &'static [&'static str],
    /// Arguments every launch adds (Ollama opens its own launcher: pick a coding tool and a model;
    /// Goose and DeepSeek's harness need to be told what to start).
    args: &'static str,
    install: &'static str,
    resume: Option<&'static str>,
    /// Folders the official installer uses, for when it hasn't reached PATH yet.
    dirs: &'static [&'static str],
}

/// Every agent Termium knows. Install hints are the vendors' own Windows commands; the one-click
/// installs (install.rs) use the same sources.
const KNOWN_AGENTS: &[KnownAgent] = &[
    KnownAgent { id: "claude", name: "Claude Code", bins: &["claude"], args: "", install: "irm https://claude.ai/install.ps1 | iex", resume: Some("--continue"), dirs: &[r"%USERPROFILE%\.local\bin"] },
    KnownAgent { id: "codex", name: "Codex", bins: &["codex"], args: "", install: "npm install -g @openai/codex", resume: Some("resume --last"), dirs: &[] },
    KnownAgent { id: "gemini", name: "Gemini CLI", bins: &["gemini"], args: "", install: "npm install -g @google/gemini-cli", resume: None, dirs: &[] },
    KnownAgent { id: "antigravity", name: "Antigravity", bins: &["antigravity", "agy"], args: "", install: "irm https://antigravity.google/cli/install.ps1 | iex", resume: None, dirs: &[r"%LOCALAPPDATA%\agy\bin"] },
    KnownAgent { id: "opencode", name: "OpenCode", bins: &["opencode"], args: "", install: "npm install -g opencode-ai", resume: Some("--continue"), dirs: &[] },
    KnownAgent { id: "copilot", name: "Copilot CLI", bins: &["copilot"], args: "", install: "winget install --id GitHub.Copilot --exact", resume: None, dirs: &[] },
    KnownAgent { id: "cursor", name: "Cursor Agent", bins: &["cursor-agent"], args: "", install: "irm 'https://cursor.com/install?win32=true' | iex", resume: None, dirs: &[r"%LOCALAPPDATA%\cursor-agent"] },
    KnownAgent { id: "muse", name: "Muse Code", bins: &["muse"], args: "", install: "irm https://dev.meta.ai/install.ps1 | iex", resume: None, dirs: &[r"%LOCALAPPDATA%\Programs\muse"] },
    KnownAgent { id: "grok", name: "Grok", bins: &["grok"], args: "", install: "irm https://x.ai/cli/install.ps1 | iex", resume: Some("--continue"), dirs: &[r"%USERPROFILE%\.grok\bin"] },
    KnownAgent { id: "qwen", name: "Qwen Code", bins: &["qwen"], args: "", install: "npm install -g @qwen-code/qwen-code@latest", resume: None, dirs: &[] },
    KnownAgent { id: "pi", name: "Pi", bins: &["pi"], args: "", install: "powershell -c \"irm https://pi.dev/install.ps1 | iex\"", resume: Some("--continue"), dirs: &[r"%APPDATA%\npm"] },
    KnownAgent { id: "amp", name: "Amp", bins: &["amp"], args: "", install: "npm install -g @sourcegraph/amp", resume: None, dirs: &[] },
    KnownAgent { id: "droid", name: "Droid", bins: &["droid"], args: "", install: "irm https://app.factory.ai/cli/windows | iex", resume: None, dirs: &[r"%USERPROFILE%\bin", r"%USERPROFILE%\.factory\bin"] },
    KnownAgent { id: "kimi", name: "Kimi Code", bins: &["kimi"], args: "", install: "irm https://code.kimi.com/kimi-code/install.ps1 | iex", resume: None, dirs: &[r"%USERPROFILE%\.local\bin"] },
    KnownAgent { id: "kiro", name: "Kiro CLI", bins: &["kiro-cli"], args: "", install: "irm 'https://cli.kiro.dev/install.ps1' | iex", resume: None, dirs: &[r"%USERPROFILE%\.local\bin"] },
    KnownAgent { id: "cline", name: "Cline", bins: &["cline"], args: "", install: "npm install -g cline", resume: None, dirs: &[] },
    KnownAgent { id: "kilo", name: "Kilo Code", bins: &["kilo"], args: "", install: "npm install -g @kilocode/cli", resume: None, dirs: &[] },
    KnownAgent { id: "auggie", name: "Auggie", bins: &["auggie"], args: "", install: "npm install -g @augmentcode/auggie", resume: None, dirs: &[] },
    KnownAgent { id: "crush", name: "Crush", bins: &["crush"], args: "", install: "winget install --id charmbracelet.crush --exact", resume: None, dirs: &[] },
    KnownAgent { id: "dsh", name: "DeepSeek Harness", bins: &["dsh"], args: "web", install: "npm install -g @deepseek-ai/dsh", resume: None, dirs: &[] },
    KnownAgent { id: "deepcode", name: "Deep Code", bins: &["deepcode"], args: "", install: "npm install -g @vegamo/deepcode-cli", resume: None, dirs: &[] },
    KnownAgent { id: "codewhale", name: "CodeWhale", bins: &["codewhale"], args: "", install: "npm install -g codewhale", resume: Some("resume --last"), dirs: &[] },
    KnownAgent { id: "vibe", name: "Mistral Vibe", bins: &["vibe"], args: "", install: "uv tool install --python 3.14 mistral-vibe", resume: None, dirs: &[r"%USERPROFILE%\.local\bin"] },
    KnownAgent { id: "goose", name: "Goose", bins: &["goose"], args: "session", install: "irm https://raw.githubusercontent.com/aaif-goose/goose/main/download_cli.ps1 | iex", resume: Some("--resume"), dirs: &[r"%USERPROFILE%\.local\bin"] },
    KnownAgent { id: "hermes", name: "Hermes Agent", bins: &["hermes"], args: "", install: "irm https://hermes-agent.nousresearch.com/install.ps1 | iex", resume: None, dirs: &[r"%LOCALAPPDATA%\hermes\bin"] },
    KnownAgent { id: "continue", name: "Continue", bins: &["cn"], args: "", install: "npm install -g @continuedev/cli", resume: Some("--resume"), dirs: &[] },
    KnownAgent { id: "qoder", name: "Qoder", bins: &["qodercli"], args: "", install: "npm install -g @qoder-ai/qodercli", resume: None, dirs: &[] },
    KnownAgent { id: "codebuddy", name: "CodeBuddy", bins: &["codebuddy"], args: "", install: "npm install -g @tencent-ai/codebuddy-code", resume: None, dirs: &[] },
    KnownAgent { id: "freebuff", name: "Freebuff", bins: &["freebuff"], args: "", install: "npm install -g freebuff", resume: None, dirs: &[] },
    KnownAgent { id: "aider", name: "Aider", bins: &["aider"], args: "", install: "powershell -ExecutionPolicy ByPass -c \"irm https://aider.chat/install.ps1 | iex\"", resume: None, dirs: &[r"%USERPROFILE%\.local\bin"] },
    KnownAgent { id: "ollama", name: "Ollama (local models)", bins: &["ollama"], args: "launch", install: "irm https://ollama.com/install.ps1 | iex", resume: None, dirs: &[r"%LOCALAPPDATA%\Programs\Ollama"] },
];

/// An agent's command: on PATH, or in a folder its installer is known to use.
/// The ids of every agent Termium knows.
#[cfg(test)]
pub fn agent_ids() -> impl Iterator<Item = &'static str> {
    KNOWN_AGENTS.iter().map(|a| a.id)
}

fn find_agent(a: &KnownAgent) -> Option<(&'static str, PathBuf)> {
    if let Some(found) = a.bins.iter().find_map(|b| find_in_path(b).map(|p| (*b, p))) {
        return Some(found);
    }
    for d in a.dirs {
        let dir = PathBuf::from(crate::winenv::expand(d));
        for b in a.bins {
            for ext in ["exe", "cmd"] {
                let p = dir.join(format!("{b}.{ext}"));
                if p.is_file() {
                    return Some((b, p));
                }
            }
        }
    }
    None
}

pub fn detect_agents(custom: &[CustomAgent]) -> Vec<AgentDef> {
    let mut v: Vec<AgentDef> = KNOWN_AGENTS
        .iter()
        .map(|a| {
            let found = find_agent(a);
            // Found off PATH: run it by its full path. PowerShell needs `&` for a quoted path.
            let bin = match &found {
                Some((b, p)) if find_in_path(b).is_none() => format!("& {}", ps_quote(&p.to_string_lossy())),
                Some((b, _)) => b.to_string(),
                None => a.bins[0].to_string(),
            };
            AgentDef {
                id: a.id.into(),
                name: a.name.into(),
                command: if a.args.is_empty() { bin } else { format!("{bin} {}", a.args) },
                installed: found.is_some(),
                path: found.map(|(_, p)| p.to_string_lossy().into_owned()),
                install_hint: a.install.into(),
                resume_args: a.resume.map(String::from),
            }
        })
        .collect();
    for c in custom {
        let bin = c.command.split_whitespace().next().unwrap_or("");
        let path = find_in_path(bin).or_else(|| Path::new(bin).is_file().then(|| PathBuf::from(bin)));
        // Custom agents run inside PowerShell, so cmdlets, aliases, functions and `npx …`
        // work even when the first word isn't an executable on PATH: always launchable.
        v.push(AgentDef {
            id: c.id.clone(),
            name: c.name.clone(),
            command: c.command.clone(),
            installed: true,
            path: path.map(|p| p.to_string_lossy().into_owned()),
            install_hint: String::new(),
            resume_args: None,
        });
    }
    v
}

pub fn detect_editor() -> Option<String> {
    for e in ["code", "cursor", "windsurf", "zed"] {
        if let Some(p) = find_in_path(e) {
            return Some(p.to_string_lossy().into_owned());
        }
    }
    None
}

// ── Shell integration ──────────────────────────────────────────────────────

/// Wraps the user's prompt (after their $PROFILE ran) to emit cwd (OSC 9;9)
/// and FinalTerm prompt marks (OSC 133). Works on Windows PowerShell 5.1 + pwsh 7.
const PS_INTEGRATION: &str = r#"
if (-not $global:__TermiumInit) {
  $global:__TermiumInit = $true
  # UTF-8 console: Windows PowerShell 5.1 defaults to the OEM code page, which turns box
  # drawing, spinners and non-English text from PowerShell and native tools into '?'.
  try { [Console]::InputEncoding = [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); $global:OutputEncoding = [Console]::OutputEncoding } catch {}
  $global:__TermiumOrigPrompt = $function:prompt
  function global:prompt {
    $ok = $?
    $e = [char]27; $b = [char]7
    $loc = $ExecutionContext.SessionState.Path.CurrentLocation
    $s = "$e]133;D;$(if ($ok) { 0 } else { 1 })$b"
    if ($loc.Provider.Name -eq 'FileSystem') { $s += "$e]9;9;$($loc.ProviderPath)$b" }
    $s += "$e]133;A$b"
    $p = & $global:__TermiumOrigPrompt
    return $s + $p + "$e]133;B$b"
  }
}
"#;

const BASH_PROMPT_COMMAND: &str =
    r#"__termium_ec=$?; printf '\033]133;D;%s\007\033]7;file://%s%s\007\033]133;A\007' "$__termium_ec" "${HOSTNAME:-localhost}" "$PWD""#;

fn encode_ps(script: &str) -> String {
    let utf16: Vec<u8> = script.encode_utf16().flat_map(|u| u.to_le_bytes()).collect();
    base64::engine::general_purpose::STANDARD.encode(utf16)
}

#[derive(Debug)]
pub struct Launch {
    pub program: String,
    pub args: Vec<String>,
    pub env: Vec<(String, String)>,
    pub cwd: Option<String>,
}

/// Escape a string for a single-quoted PowerShell literal. PowerShell also ends such a string at
/// the curly quotes ‘ ’ ‚ ‛, so those are doubled like '.
pub fn ps_quote(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    out.push('\'');
    for c in s.chars() {
        if matches!(c, '\'' | '\u{2018}' | '\u{2019}' | '\u{201A}' | '\u{201B}') {
            out.push(c);
        }
        out.push(c);
    }
    out.push('\'');
    out
}

pub fn build_launch(
    shells: &[ShellProfile],
    agents: &[AgentDef],
    profile_id: &str,
    agent_id: Option<&str>,
    resume: bool,
    cwd: Option<String>,
    agent_env: Vec<(String, String)>,
    agent_args: String,
) -> Result<Launch, String> {
    let cwd = cwd.filter(|c| Path::new(c).is_dir());
    // A folder inside a WSL distro: its terminals and agents run in that distro (wsl.rs), with
    // the agent installed there, so it reads and writes Linux files at Linux speed.
    if let Some((distro, linux)) = cwd.as_deref().and_then(crate::wsl::split) {
        let agent_cmd = match agent_id {
            Some(aid) => {
                let agent = agents.iter().find(|a| a.id == aid).ok_or_else(|| format!("unknown agent '{aid}'"))?;
                let mut c = agent.command.clone();
                if !agent_args.is_empty() {
                    c = format!("{c} {agent_args}");
                }
                if resume {
                    if let Some(r) = &agent.resume_args {
                        c = format!("{c} {r}");
                    }
                }
                Some(c)
            }
            None => None,
        };
        let mut env = if agent_cmd.is_some() { agent_env } else { vec![] };
        if !env.is_empty() {
            // Windows environment reaches Linux only when WSLENV names it.
            let mut names: Vec<String> = std::env::var("WSLENV").ok().filter(|v| !v.is_empty()).into_iter().collect();
            names.extend(env.iter().map(|(k, _)| k.clone()));
            env.push(("WSLENV".into(), names.join(":")));
        }
        return Ok(Launch { program: crate::wsl::program(), args: crate::wsl::launch_args(&distro, &linux, agent_cmd.as_deref()), env, cwd: None });
    }
    if let Some(aid) = agent_id {
        let agent = agents.iter().find(|a| a.id == aid).ok_or_else(|| format!("unknown agent '{aid}'"))?;
        // Agents run inside PowerShell so .cmd/.ps1 shims resolve, and so you land in
        // a shell (in the same folder) when the agent exits.
        let ps = shells
            .iter()
            .find(|s| s.kind == "pwsh")
            .or_else(|| shells.iter().find(|s| s.kind == "powershell"))
            .ok_or("no PowerShell found")?;
        let mut cmdline = agent.command.clone();
        if !agent_args.is_empty() {
            cmdline = format!("{cmdline} {agent_args}");
        }
        if resume {
            if let Some(r) = &agent.resume_args {
                cmdline = format!("{cmdline} {r}");
            }
        }
        let title = ps_quote(&agent.name);
        let script = format!(
            "{PS_INTEGRATION}\n$Host.UI.RawUI.WindowTitle = {title}\n{cmdline}\n"
        );
        return Ok(Launch {
            program: ps.program.clone(),
            args: vec!["-NoLogo".into(), "-NoExit".into(), "-EncodedCommand".into(), encode_ps(&script)],
            env: agent_env,
            cwd,
        });
    }

    let shell = shells.iter().find(|s| s.id == profile_id).ok_or_else(|| format!("unknown profile '{profile_id}'"))?;
    let mut l = Launch { program: shell.program.clone(), args: shell.args.clone(), env: vec![], cwd: cwd.clone() };
    match shell.kind.as_str() {
        "pwsh" | "powershell" => {
            l.args = vec!["-NoLogo".into(), "-NoExit".into(), "-EncodedCommand".into(), encode_ps(PS_INTEGRATION)];
        }
        "gitbash" => {
            // Keep Git Bash's login shell in the requested folder instead of $HOME.
            l.env.push(("CHERE_INVOKING".into(), "1".into()));
            l.env.push(("PROMPT_COMMAND".into(), BASH_PROMPT_COMMAND.into()));
        }
        "cmd" => {
            l.env.push(("PROMPT".into(), "$e]9;9;$P$e\\$P$G".into()));
        }
        "wsl" => {
            if let Some(c) = &cwd {
                l.args.push("--cd".into());
                l.args.push(c.clone());
            } else {
                l.args.push("--cd".into());
                l.args.push("~".into());
            }
            l.cwd = None;
        }
        _ => {}
    }
    Ok(l)
}

/// An install folder as written in the tables above: `%VAR%\folder…`, no control characters.
#[cfg(test)]
pub fn well_formed_dir(d: &str) -> bool {
    let Some(rest) = d.strip_prefix('%') else { return false };
    let Some((var, path)) = rest.split_once('%') else { return false };
    !var.is_empty()
        && var.chars().all(|c| c.is_ascii_uppercase() || c == '_')
        && path.starts_with('\\')
        && path.len() > 1
        && !path.chars().any(|c| c.is_control())
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    #[test]
    fn agent_folders_are_real_paths() {
        for a in KNOWN_AGENTS {
            for d in a.dirs {
                assert!(well_formed_dir(d), "{}: bad folder {d:?}", a.id);
            }
        }
        assert!(well_formed_dir(r"%USERPROFILE%\.local\bin"));
        assert!(!well_formed_dir("%USERPROFILE%.local\u{8}in"));
        assert!(!well_formed_dir("%APPDATA%\npm"));
    }

    /// Every agent offered can be installed with one click, and none is listed twice.
    #[test]
    fn every_known_agent_is_installable() {
        let mut seen = std::collections::HashSet::new();
        for a in KNOWN_AGENTS {
            assert!(seen.insert(a.id), "{} is listed twice", a.id);
            assert!(crate::install::recipe(a.id).is_some(), "no install recipe for {}", a.id);
        }
    }

    pub(crate) fn known_ids() -> Vec<&'static str> {
        KNOWN_AGENTS.iter().map(|a| a.id).collect()
    }

    #[test]
    fn powershell_quoting_covers_curly_quotes() {
        assert_eq!(ps_quote("it's"), "'it''s'");
        assert_eq!(ps_quote("x\u{2019};calc;\u{2019}"), "'x\u{2019}\u{2019};calc;\u{2019}\u{2019}'");
    }
}
