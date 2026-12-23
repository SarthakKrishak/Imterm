//! Windows Explorer right-click menu: "Open in Termium ▸ Termium / Claude Code / Codex …".
//! Each agent has its own logo, from termium.exe's resources (see build.rs).
//! Per-user (HKCU), no admin needed. Installed and removed only from Settings.
//! On Windows 11 the entries live under "Show more options" (Shift+F10). The new compact
//! menu needs a packaged (MSIX) app, which is planned for the installer.

use serde::{Deserialize, Serialize};
use winreg::enums::HKEY_CURRENT_USER;
use winreg::RegKey;

include!(concat!(env!("OUT_DIR"), "/agent_icons.rs"));

/// An agent's logo inside `exe`, the way Explorer reads it; Termium's own for a custom agent.
fn icon_for(exe: &str, agent: &str) -> String {
    match AGENT_ICONS.iter().find(|(id, _)| *id == agent) {
        Some((_, res)) => format!("\"{exe}\",-{res}"),
        None => format!("\"{exe}\",0"),
    }
}

/// Registry key of the plain-terminal entry (sorted last; also used to detect the install).
const TERMINAL_KEY: &str = "90terminal";

const BASES: &[&str] = &[
    r"Software\Classes\Directory\shell\Termium",
    r"Software\Classes\Directory\Background\shell\Termium",
    r"Software\Classes\Drive\shell\Termium",
];

/// Where the menu lived before the rename to Termium (pointing at the old imterm.exe).
const OLD_BASES: &[&str] = &[
    r"Software\Classes\Directory\shell\Imterm",
    r"Software\Classes\Directory\Background\shell\Imterm",
    r"Software\Classes\Drive\shell\Imterm",
];

#[derive(Deserialize)]
pub struct MenuAgent {
    pub id: String,
    pub name: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MenuStatus {
    pub installed: bool,
    pub exe_matches: bool,
    pub exe: String,
}

fn exe() -> Result<String, String> {
    std::env::current_exe().map(|p| p.to_string_lossy().into_owned()).map_err(|e| e.to_string())
}

pub fn install(agents: &[MenuAgent]) -> Result<(), String> {
    remove_at(OLD_BASES);
    install_at(BASES, &exe()?, agents)
}

fn install_at(bases: &[&str], exe: &str, agents: &[MenuAgent]) -> Result<(), String> {
    remove_at(bases);
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let icon = format!("\"{exe}\",0");
    // `%V\.` avoids the `"C:\"` quoting trap on drive roots (a trailing backslash would escape the quote).
    let target = "\"%V\\.\"";
    for base in bases {
        let (root, _) = hkcu.create_subkey(base).map_err(|e| e.to_string())?;
        root.set_value("MUIVerb", &"Open in Termium").map_err(|e| e.to_string())?;
        root.set_value("Icon", &icon).map_err(|e| e.to_string())?;
        root.set_value("SubCommands", &"").map_err(|e| e.to_string())?;
        // Agents first (what people open Termium for), then a plain terminal after a separator.
        let mut entries: Vec<(String, String, String, String)> = vec![];
        for (i, a) in agents.iter().enumerate() {
            let safe_id: String = a.id.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-').collect();
            entries.push((
                format!("{:02}{}", i + 1, safe_id),
                a.name.clone(),
                format!("\"{exe}\" --open {target} --agent {safe_id}"),
                icon_for(exe, &a.id),
            ));
        }
        entries.push((TERMINAL_KEY.into(), "Terminal".into(), format!("\"{exe}\" --open {target}"), icon.clone()));
        for (key, label, cmd, icon) in entries {
            let (item, _) = root.create_subkey(format!(r"shell\{key}")).map_err(|e| e.to_string())?;
            item.set_value("MUIVerb", &label).map_err(|e| e.to_string())?;
            if key == TERMINAL_KEY {
                item.set_value("CommandFlags", &0x20u32).map_err(|e| e.to_string())?; // separator before
            }
            item.set_value("Icon", &icon).map_err(|e| e.to_string())?;
            let (c, _) = item.create_subkey("command").map_err(|e| e.to_string())?;
            c.set_value("", &cmd).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

pub fn remove() -> Result<(), String> {
    remove_at(OLD_BASES);
    remove_at(BASES);
    Ok(())
}

fn remove_at(bases: &[&str]) {
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    for base in bases {
        let _ = hkcu.delete_subkey_all(base);
    }
}

pub fn status() -> MenuStatus {
    status_at(BASES[0], exe().unwrap_or_default())
}

fn status_at(base: &str, exe: String) -> MenuStatus {
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let cmd: Option<String> = hkcu
        .open_subkey(format!(r"{base}\shell\{TERMINAL_KEY}\command"))
        .ok()
        .and_then(|k| k.get_value("").ok());
    MenuStatus {
        installed: cmd.is_some(),
        exe_matches: cmd.map(|c| c.to_lowercase().contains(&exe.to_lowercase())).unwrap_or(false),
        exe,
    }
}

/// Parse `--open <dir> [--agent <id>]` from argv.
#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct OpenRequest {
    pub cwd: Option<String>,
    pub agent: Option<String>,
}

pub fn parse_args(args: &[String], fallback_cwd: Option<String>) -> Option<OpenRequest> {
    let mut req = OpenRequest::default();
    let mut it = args.iter().skip(1);
    let mut any = false;
    while let Some(a) = it.next() {
        match a.as_str() {
            "--open" => {
                any = true;
                req.cwd = it.next().map(|d| normalize_dir(d));
            }
            "--agent" => {
                any = true;
                req.agent = it.next().cloned();
            }
            _ => {}
        }
    }
    if !any {
        return None;
    }
    if req.cwd.is_none() {
        req.cwd = fallback_cwd;
    }
    Some(req)
}

fn normalize_dir(d: &str) -> String {
    let mut s = d.trim().trim_matches('"').to_string();
    while s.ends_with("\\.") {
        s.truncate(s.len() - 2);
    }
    if s.len() == 2 && s.ends_with(':') {
        s.push('\\');
    }
    s
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Installs into a throwaway HKCU key and checks the exact structure Explorer needs:
    /// <base>\shell\<NNid>\command, agents first, the terminal last with a separator.
    #[test]
    fn menu_structure() {
        let base = r"Software\TermiumTest\Directory\shell\Termium";
        let exe = r"C:\Apps\Termium\termium.exe";
        let agents = vec![
            MenuAgent { id: "claude".into(), name: "Claude Code".into() },
            MenuAgent { id: "codex".into(), name: "Codex".into() },
            MenuAgent { id: "my-agent".into(), name: "My agent".into() },
        ];
        install_at(&[base], exe, &agents).unwrap();
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let root = hkcu.open_subkey(base).unwrap();
        assert_eq!(root.get_value::<String, _>("MUIVerb").unwrap(), "Open in Termium");
        let shell = root.open_subkey("shell").unwrap();
        let mut keys: Vec<String> = shell.enum_keys().flatten().collect();
        keys.sort();
        assert_eq!(keys, vec!["01claude", "02codex", "03my-agent", TERMINAL_KEY]);
        let claude: String = shell.open_subkey(r"01claude\command").unwrap().get_value("").unwrap();
        assert_eq!(claude, r#""C:\Apps\Termium\termium.exe" --open "%V\." --agent claude"#);
        assert_eq!(shell.open_subkey(TERMINAL_KEY).unwrap().get_value::<u32, _>("CommandFlags").unwrap(), 0x20);
        let icon = |k: &str| shell.open_subkey(k).unwrap().get_value::<String, _>("Icon").unwrap();
        assert!(icon("01claude").starts_with(r#""C:\Apps\Termium\termium.exe",-"#));
        assert_ne!(icon("01claude"), icon("02codex"));
        assert_eq!(icon("03my-agent"), r#""C:\Apps\Termium\termium.exe",0"#);
        assert_eq!(icon(TERMINAL_KEY), r#""C:\Apps\Termium\termium.exe",0"#);
        let st = status_at(base, exe.into());
        assert!(st.installed && st.exe_matches);
        remove_at(&[base]);
        let _ = hkcu.delete_subkey_all(r"Software\TermiumTest");
        assert!(!status_at(base, exe.into()).installed);
    }

    /// Every agent Termium can start has a logo for the menu, above Termium's own icon id.
    #[test]
    fn every_agent_has_a_logo() {
        for a in crate::profiles::agent_ids() {
            assert!(AGENT_ICONS.iter().any(|(id, res)| *id == a && *res > 32_512), "no icon for {a}: add its logo and run scripts/agent-icons.mjs");
        }
    }

    #[test]
    fn args() {
        let a: Vec<String> = ["termium.exe", "--open", "E:\\code\\web\\.", "--agent", "claude"].iter().map(|s| s.to_string()).collect();
        let r = parse_args(&a, None).unwrap();
        assert_eq!(r.cwd.as_deref(), Some("E:\\code\\web"));
        assert_eq!(r.agent.as_deref(), Some("claude"));
        let d: Vec<String> = ["termium.exe", "--open", "C:\\."].iter().map(|s| s.to_string()).collect();
        assert_eq!(parse_args(&d, None).unwrap().cwd.as_deref(), Some("C:\\"));
        assert!(parse_args(&["termium.exe".to_string()], None).is_none());
    }
}
