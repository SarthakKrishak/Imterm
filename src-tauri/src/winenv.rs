//! Fresh environment for every new pane, the way Windows Terminal does it.
//!
//! * Re-reads the system and user environment from the registry, so a CLI you installed
//!   a minute ago is on PATH in the next tab, with no Termium restart needed.
//! * Drops markers inherited from whatever launched Termium (another terminal, an IDE,
//!   an agent session) that would confuse programs: e.g. `NO_COLOR=1` from an
//!   agent's tool runner turns colours off in Claude Code and Codex.
//!   If you set such a variable yourself in Windows' environment settings it is kept,
//!   because registry values are re-applied afterwards.

use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, REG_EXPAND_SZ, REG_SZ};
use winreg::RegKey;

const DROP_EXACT: &[&str] = &[
    "NO_COLOR", "FORCE_COLOR", "CLICOLOR_FORCE", "NODE_DISABLE_COLORS",
    "TERM_PROGRAM", "TERM_PROGRAM_VERSION", "TERM_SESSION_ID", "LC_TERMINAL", "LC_TERMINAL_VERSION",
    "WT_SESSION", "WT_PROFILE_ID", "ConEmuANSI", "ConEmuPID", "ConEmuHWND",
    "CLAUDECODE", "CLAUDE_PID", "CLAUDE_EFFORT", "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_CODE_EXECPATH", "CLAUDE_CODE_SSE_PORT",
    "TERMIUM", "TERMIUM_PANE_ID",
];
const DROP_PREFIX: &[&str] = &[
    "CLAUDE_CODE_SESSION", "CLAUDE_CODE_CHILD", "CLAUDE_CODE_MESSAGING", "CODEX_SANDBOX",
    "VSCODE_", "GHOSTTY_", "KITTY_", "WEZTERM_", "ALACRITTY_",
];

pub fn should_drop(name: &str) -> bool {
    let up = name.to_ascii_uppercase();
    DROP_EXACT.iter().any(|d| d.eq_ignore_ascii_case(name)) || DROP_PREFIX.iter().any(|p| up.starts_with(&p.to_ascii_uppercase()))
}

pub fn expand(s: &str) -> String {
    use windows_sys::Win32::System::Environment::ExpandEnvironmentStringsW;
    let wide: Vec<u16> = s.encode_utf16().chain(std::iter::once(0)).collect();
    let mut buf = vec![0u16; 4096];
    // SAFETY: buffers are valid and sized; the API writes at most buf.len() units.
    let n = unsafe { ExpandEnvironmentStringsW(wide.as_ptr(), buf.as_mut_ptr(), buf.len() as u32) } as usize;
    if n == 0 {
        return s.to_string();
    }
    if n > buf.len() {
        buf = vec![0u16; n];
        unsafe { ExpandEnvironmentStringsW(wide.as_ptr(), buf.as_mut_ptr(), buf.len() as u32) };
    }
    String::from_utf16_lossy(&buf[..n.saturating_sub(1).min(buf.len())])
}

fn read_env_key(root: RegKey, path: &str) -> Vec<(String, String)> {
    let Ok(key) = root.open_subkey(path) else { return vec![] };
    let mut out = vec![];
    for (name, val) in key.enum_values().flatten() {
        let raw = match val.vtype {
            REG_SZ | REG_EXPAND_SZ => {
                let u16s: Vec<u16> = val.bytes.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
                String::from_utf16_lossy(&u16s).trim_end_matches('\0').to_string()
            }
            _ => continue,
        };
        let v = if val.vtype == REG_EXPAND_SZ { expand(&raw) } else { raw };
        out.push((name, v));
    }
    out
}

/// (vars to set, vars to remove) for a new pane.
pub fn fresh_env() -> (Vec<(String, String)>, Vec<String>) {
    let remove: Vec<String> = std::env::vars_os()
        .map(|(k, _)| k.to_string_lossy().into_owned())
        .filter(|k| should_drop(k))
        .collect();

    let system = read_env_key(RegKey::predef(HKEY_LOCAL_MACHINE), r"SYSTEM\CurrentControlSet\Control\Session Manager\Environment");
    let user = read_env_key(RegKey::predef(HKEY_CURRENT_USER), "Environment");

    let mut set: Vec<(String, String)> = vec![];
    let mut sys_path = String::new();
    let mut user_path = String::new();
    for (k, v) in system {
        if k.eq_ignore_ascii_case("PATH") { sys_path = v; } else if !k.eq_ignore_ascii_case("USERNAME") { set.push((k, v)); }
    }
    for (k, v) in user {
        if k.eq_ignore_ascii_case("PATH") { user_path = v; } else { set.push((k, v)); }
    }
    let path = match (sys_path.is_empty(), user_path.is_empty()) {
        (false, false) => format!("{sys_path};{user_path}"),
        (false, true) => sys_path,
        (true, false) => user_path,
        (true, true) => std::env::var("PATH").unwrap_or_default(),
    };
    set.push(("PATH".into(), path));
    (set, remove)
}
