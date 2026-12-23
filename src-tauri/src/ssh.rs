//! Terminals on other machines, through Windows' own OpenSSH client (`ssh.exe`) in a pane. ssh
//! asks for passwords, passphrases and new host keys in the terminal itself, and reads your
//! ~/.ssh/config, keys and known_hosts as it does anywhere else: Termium never stores or sees a
//! password.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

/// A host saved in Settings, or (`alias` set) one from ~/.ssh/config.
#[derive(Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Host {
    /// A `Host` name from ~/.ssh/config: everything else about it is in that file.
    pub alias: Option<String>,
    pub host: String,
    pub user: String,
    pub port: Option<u16>,
    pub key_file: String,
    /// The folder to start in, on that machine.
    pub folder: String,
    /// Run after connecting, for example an agent or `tmux new -A -s main`.
    pub command: String,
    /// Ports there to reach here: "3000", "8080:3000" or "5432:db.internal:5432", separated by commas.
    pub forwards: String,
    /// More ssh options, as typed on a command line ("-J bastion -A").
    pub options: String,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ConfigHost {
    pub alias: String,
    /// user@hostname, when the file says.
    pub detail: String,
}

fn program() -> Result<String, String> {
    let root = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into());
    let own = PathBuf::from(format!(r"{root}\System32\OpenSSH\ssh.exe"));
    if own.is_file() {
        return Ok(own.to_string_lossy().into_owned());
    }
    crate::profiles::find_in_path("ssh")
        .map(|p| p.to_string_lossy().into_owned())
        .ok_or_else(|| "This PC has no SSH client. Add it in Windows Settings, Optional features, OpenSSH Client.".into())
}

pub fn launch(h: &Host) -> Result<(String, Vec<String>), String> {
    Ok((program()?, args(h)?))
}

/// A host name, address or config alias. Never something ssh could read as an option.
fn name_ok(s: &str) -> bool {
    !s.is_empty() && s.len() <= 255 && !s.starts_with('-') && !s.chars().any(|c| c.is_whitespace() || c.is_control() || "\"'`$;&|<>()\\/".contains(c))
}

/// 'text' for the shell on the other side. A quote is closed, escaped and opened again, which
/// sh, bash, zsh and fish all read the same way.
fn sh_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', r"'\''"))
}

fn args(h: &Host) -> Result<Vec<String>, String> {
    if let Some(alias) = &h.alias {
        if !name_ok(alias) {
            return Err(format!("\u{201c}{alias}\u{201d} isn't a host name ssh can use."));
        }
        return Ok(vec!["--".into(), alias.clone()]);
    }
    // "me@host" or "host:2222" typed in the host field work too.
    let host = h.host.trim();
    let (inline_user, host) = host.split_once('@').unwrap_or(("", host));
    let user = if h.user.trim().is_empty() { inline_user } else { h.user.trim() };
    // host:port, but not an IPv6 address, which has more than one colon.
    let (host, inline_port) = match host.split_once(':') {
        Some((a, p)) if !p.contains(':') => (a, Some(p.parse::<u16>().map_err(|_| format!("\u{201c}{p}\u{201d} isn't a port number."))?)),
        _ => (host, None),
    };
    let port = h.port.or(inline_port);
    if host.is_empty() {
        return Err("Enter a host name or address.".into());
    }
    if !name_ok(host) {
        return Err(format!("\u{201c}{host}\u{201d} isn't a host name or address."));
    }
    if !user.is_empty() && (user.starts_with('-') || user.chars().any(|c| c.is_whitespace() || c.is_control() || "\"'`$;&|<>()".contains(c))) {
        return Err(format!("\u{201c}{user}\u{201d} isn't a user name."));
    }

    let mut a: Vec<String> = vec![];
    // Your own options come first: ssh keeps the first value it sees for each.
    a.extend(split_options(&h.options)?);
    // Notice a dropped connection within a minute or two, and keep idle ones open through routers.
    a.extend(["-o", "ServerAliveInterval=30", "-o", "ServerAliveCountMax=3"].map(String::from));
    if let Some(p) = port {
        if p == 0 {
            return Err("The port must be between 1 and 65535.".into());
        }
        a.extend(["-p".into(), p.to_string()]);
    }
    let key = h.key_file.trim().trim_matches('"');
    if !key.is_empty() {
        let path = local_path(key);
        if !path.is_file() {
            return Err(format!("The key file {} doesn't exist.", path.display()));
        }
        a.extend(["-i".into(), path.to_string_lossy().into_owned()]);
    }
    for f in forwards(&h.forwards)? {
        a.extend(["-L".into(), f]);
    }
    let remote = remote_command(h.folder.trim(), h.command.trim())?;
    if remote.is_some() {
        a.push("-t".into()); // a terminal, though a command is given
    }
    a.push("--".into());
    a.push(if user.is_empty() { host.into() } else { format!("{user}@{host}") });
    a.extend(remote);
    Ok(a)
}

/// `~\.ssh\id` and `%USERPROFILE%\.ssh\id` as real paths.
fn local_path(p: &str) -> PathBuf {
    let home = std::env::var("USERPROFILE").unwrap_or_default();
    match p.strip_prefix('~') {
        Some(rest) if rest.is_empty() || rest.starts_with(['/', '\\']) => PathBuf::from(format!("{home}{}", rest.replace('/', "\\"))),
        _ => PathBuf::from(crate::winenv::expand(p)),
    }
}

/// "3000, 8080:3000, 5432:db:5432" → ssh -L values.
fn forwards(s: &str) -> Result<Vec<String>, String> {
    let bad = |x: &str| format!("\u{201c}{x}\u{201d} isn't a port to forward. Write 3000, or 8080:3000 for a different port here.");
    s.split([',', ' ', ';'])
        .map(str::trim)
        .filter(|x| !x.is_empty())
        .map(|x| {
            let port = |p: &str| p.parse::<u16>().ok().filter(|p| *p > 0).ok_or_else(|| bad(x));
            let parts: Vec<&str> = x.split(':').collect();
            Ok(match parts.as_slice() {
                [p] => { let p = port(p)?; format!("{p}:localhost:{p}") }
                [here, there] => format!("{}:localhost:{}", port(here)?, port(there)?),
                [here, host, there] if name_ok(host) => format!("{}:{host}:{}", port(here)?, port(there)?),
                _ => return Err(bad(x)),
            })
        })
        .collect()
}

/// Split options as a command line would: spaces separate, double quotes keep them together.
fn split_options(s: &str) -> Result<Vec<String>, String> {
    let mut out = vec![];
    let mut cur = String::new();
    let (mut quoted, mut any) = (false, false);
    for c in s.chars() {
        match c {
            '"' => { quoted = !quoted; any = true; }
            c if c.is_whitespace() && !quoted => {
                if any { out.push(std::mem::take(&mut cur)); any = false; }
            }
            c => { cur.push(c); any = true; }
        }
    }
    if quoted {
        return Err("The extra options have a quote that isn't closed.".into());
    }
    if any { out.push(cur); }
    // The first word has to be an option: a stray word would be taken as the host.
    match out.first() {
        Some(f) if !f.starts_with('-') => Err(format!("Extra options start with a dash, like -A or -J bastion (found \u{201c}{f}\u{201d}).")),
        _ if out.iter().any(|x| x == "--") => Err("Extra options can't contain a bare --.".into()),
        _ => Ok(out),
    }
}

/// What to run there: go to the folder, run the command in your login shell (so the PATH your
/// profile sets applies), then stay in that shell. For Linux and macOS machines. `None` for a
/// plain login.
fn remote_command(folder: &str, command: &str) -> Result<Option<String>, String> {
    if folder.is_empty() && command.is_empty() {
        return Ok(None);
    }
    if folder.chars().chain(command.chars()).any(|c| c.is_control()) {
        return Err("The start folder and command must be on one line.".into());
    }
    let mut s = String::new();
    if !folder.is_empty() {
        // ~ only means home outside quotes.
        let dir = match folder.strip_prefix('~') {
            Some("") | Some("/") => "\"$HOME\"".to_string(),
            Some(rest) if rest.starts_with('/') => format!("\"$HOME\"{}", sh_quote(rest)),
            _ => sh_quote(folder),
        };
        s.push_str(&format!("cd -- {dir}; "));
    }
    if !command.is_empty() {
        s.push_str(&format!("\"${{SHELL:-/bin/sh}}\" -lic {}; ", sh_quote(command)));
    }
    s.push_str("exec \"${SHELL:-/bin/sh}\" -l");
    // Through sh, because the login shell that reads this line may be fish.
    Ok(Some(format!("exec sh -c {}", sh_quote(&s))))
}

// ── ~/.ssh/config ──────────────────────────────────────────────────────────

pub fn config_hosts() -> Vec<ConfigHost> {
    let home = std::env::var("USERPROFILE").unwrap_or_default();
    let dir = PathBuf::from(home).join(".ssh");
    let mut out = vec![];
    read_config(&dir.join("config"), &dir, 0, &mut out);
    out
}

/// Host names (patterns such as `*.example.com` can't be connected to), with files it includes.
fn read_config(file: &Path, dir: &Path, depth: u8, out: &mut Vec<ConfigHost>) {
    if depth > 4 || std::fs::metadata(file).map(|m| m.len() > 1024 * 1024).unwrap_or(true) {
        return;
    }
    let Ok(text) = std::fs::read_to_string(file) else { return };
    // The hosts of the block being read, as positions in `out`; what follows describes them.
    let mut block: Vec<usize> = vec![];
    let mut user = String::new();
    let mut name = String::new();
    let finish = |block: &mut Vec<usize>, user: &mut String, name: &mut String, out: &mut Vec<ConfigHost>| {
        for i in block.drain(..) {
            let at = if name.is_empty() { out[i].alias.clone() } else { name.clone() };
            out[i].detail = if user.is_empty() { at } else { format!("{user}@{at}") };
        }
        user.clear();
        name.clear();
    };
    for line in text.trim_start_matches('\u{feff}').lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let (key, value) = match line.find(|c: char| c.is_whitespace() || c == '=') {
            Some(i) => (&line[..i], line[i..].trim_start_matches(|c: char| c.is_whitespace() || c == '=').trim()),
            None => continue,
        };
        match key.to_ascii_lowercase().as_str() {
            "host" => {
                finish(&mut block, &mut user, &mut name, out);
                for alias in value.split_whitespace().map(|a| a.trim_matches('"')) {
                    if name_ok(alias) && !alias.contains(['*', '?', '!']) && !out.iter().any(|h| h.alias == alias) {
                        block.push(out.len());
                        out.push(ConfigHost { alias: alias.into(), detail: alias.into() });
                    }
                }
            }
            "match" => finish(&mut block, &mut user, &mut name, out),
            "hostname" if name.is_empty() => name = value.trim_matches('"').into(),
            "user" if user.is_empty() => user = value.trim_matches('"').into(),
            "include" => {
                for pat in value.split_whitespace().map(|p| p.trim_matches('"')) {
                    let p = local_path(pat);
                    let p = if p.is_absolute() { p } else { dir.join(p) };
                    for f in expand_glob(&p) {
                        read_config(&f, dir, depth + 1, out);
                    }
                }
            }
            _ => {}
        }
    }
    finish(&mut block, &mut user, &mut name, out);
}

/// `config.d/*` and `config.d/*.conf`: a star in the file name only, which is how Include is used.
fn expand_glob(p: &Path) -> Vec<PathBuf> {
    let Some(pat) = p.file_name().and_then(|n| n.to_str()) else { return vec![] };
    let Some((before, after)) = pat.split_once('*') else { return vec![p.to_path_buf()] };
    let mut v: Vec<PathBuf> = std::fs::read_dir(p.parent().unwrap_or(Path::new(".")))
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| {
            let n = e.file_name().to_string_lossy().into_owned();
            n.len() >= before.len() + after.len() && n.starts_with(before) && n.ends_with(after) && e.path().is_file()
        })
        .map(|e| e.path())
        .collect();
    v.sort();
    v
}

#[cfg(test)]
mod tests {
    use super::*;

    fn h(host: &str) -> Host {
        Host { host: host.into(), ..Default::default() }
    }

    #[test]
    fn a_plain_host_is_a_plain_login() {
        assert_eq!(args(&h("box.example.com")).unwrap(), ["-o", "ServerAliveInterval=30", "-o", "ServerAliveCountMax=3", "--", "box.example.com"]);
        let a = args(&Host { user: "me".into(), port: Some(2222), ..h("10.0.0.5") }).unwrap();
        assert_eq!(a[4..], ["-p", "2222", "--", "me@10.0.0.5"]);
    }

    #[test]
    fn user_and_port_typed_in_the_host_field_work() {
        let a = args(&h("me@box:2200")).unwrap();
        assert_eq!(a[4..], ["-p", "2200", "--", "me@box"]);
        // An IPv6 address isn't host:port.
        assert_eq!(args(&h("fe80::1")).unwrap().last().unwrap(), "fe80::1");
        assert!(args(&h("box:99999")).is_err());
    }

    /// A host or user must never become an ssh option such as -oProxyCommand=….
    #[test]
    fn names_cannot_become_options_or_commands() {
        for bad in ["", "-oProxyCommand=calc", "a b", "x;calc", "$(calc)", "a\nb", "\"x\""] {
            assert!(args(&h(bad)).is_err(), "{bad:?}");
        }
        assert!(args(&Host { user: "-oProxyCommand=calc".into(), ..h("box") }).is_err());
        assert!(args(&Host { alias: Some("-oProxyCommand=calc".into()), ..Default::default() }).is_err());
        assert_eq!(args(&Host { alias: Some("work".into()), ..Default::default() }).unwrap(), ["--", "work"]);
    }

    #[test]
    fn ports_are_forwarded_to_this_pc() {
        assert_eq!(forwards("3000, 8080:3000 5432:db.internal:5432").unwrap(), ["3000:localhost:3000", "8080:localhost:3000", "5432:db.internal:5432"]);
        assert!(forwards("").unwrap().is_empty());
        for bad in ["x", "0", "70000", "1:2:3:4", "1:-oX:2"] {
            assert!(forwards(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn options_split_like_a_command_line() {
        assert_eq!(split_options("-J bastion  -o \"SendEnv LANG LC_*\" -A").unwrap(), ["-J", "bastion", "-o", "SendEnv LANG LC_*", "-A"]);
        assert!(split_options("bastion").is_err());
        assert!(split_options("-A -- evil").is_err());
        assert!(split_options("-o \"x").is_err());
    }

    #[test]
    fn a_folder_and_a_command_run_in_the_login_shell() {
        assert_eq!(remote_command("", "").unwrap(), None);
        let c = remote_command("~/my app", "claude").unwrap().unwrap();
        assert!(c.starts_with("exec sh -c '"));
        // Undo the outer quoting, as the login shell does, to read what sh gets.
        let inner = c.strip_prefix("exec sh -c '").unwrap().strip_suffix('\'').unwrap().replace(r"'\''", "'");
        assert_eq!(inner, "cd -- \"$HOME\"'/my app'; \"${SHELL:-/bin/sh}\" -lic 'claude'; exec \"${SHELL:-/bin/sh}\" -l");
        assert!(remote_command("/srv", "a\nb").is_err());
    }

    #[test]
    fn missing_key_files_are_named() {
        let e = args(&Host { key_file: r"C:\no\such\key".into(), ..h("box") }).unwrap_err();
        assert!(e.contains(r"C:\no\such\key"), "{e}");
    }

    #[test]
    fn config_lists_real_hosts_with_includes() {
        let dir = std::env::temp_dir().join(format!("termium-ssh-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("config.d")).unwrap();
        std::fs::write(
            dir.join("config"),
            "# mine\nInclude config.d/*.conf\n\nHost work\n  HostName 10.0.0.9\n  User dev\nHost *\n  User nobody\nHost=pi  bastion\n\tUser=root\nMatch host x\n  HostName wrong\n",
        )
        .unwrap();
        std::fs::write(dir.join("config.d").join("a.conf"), "Host lab !not *.lab\n  HostName lab.example.com\n").unwrap();
        std::fs::write(dir.join("config.d").join("b.txt"), "Host ignored\n").unwrap();
        let mut out = vec![];
        read_config(&dir.join("config"), &dir, 0, &mut out);
        let _ = std::fs::remove_dir_all(&dir);
        let list: Vec<(&str, &str)> = out.iter().map(|h| (h.alias.as_str(), h.detail.as_str())).collect();
        assert_eq!(list, [("lab", "lab.example.com"), ("work", "dev@10.0.0.9"), ("pi", "root@pi"), ("bastion", "root@bastion")]);
    }
}
