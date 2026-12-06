//! A tiny, allocation-light scanner that watches the PTY byte stream for the
//! escape sequences Termium cares about: titles, cwd, notifications, progress,
//! prompt marks, agent status and BEL. It never modifies the stream. xterm.js
//! still receives every byte.

#[derive(Debug, Clone, PartialEq)]
pub enum Meta {
    /// OSC 0 / OSC 2: window title (agents like Claude Code put the task here)
    Title(String),
    /// OSC 7 (file://host/path) or OSC 9;9 (Windows Terminal style)
    Cwd(String),
    /// OSC 9;<msg> or OSC 777;notify;<title>;<body>
    Notify { title: String, body: String },
    /// OSC 9;4;<state>;<value> (ConEmu/Windows Terminal progress)
    Progress { state: u8, value: u8 },
    /// OSC 7501;state=<s>:app=<name> (open agent status protocol, Herdr-compatible)
    AgentState { state: String, app: String },
    /// OSC 133;<A|B|C|D>[;exit]: FinalTerm prompt marks
    Prompt { mark: char, exit: Option<i32> },
    /// BEL outside of an escape sequence
    Bell,
}

#[derive(Clone, Copy, PartialEq)]
enum St {
    Ground,
    Esc,
    Osc,
    OscEsc,
}

pub struct OscScanner {
    st: St,
    buf: Vec<u8>,
}

const MAX_OSC: usize = 8 * 1024;

impl Default for OscScanner {
    fn default() -> Self {
        Self { st: St::Ground, buf: Vec::with_capacity(256) }
    }
}

impl OscScanner {
    pub fn feed(&mut self, data: &[u8], out: &mut Vec<Meta>) {
        // Fast path: no ESC/BEL in the chunk and we're on the ground state.
        if self.st == St::Ground && !data.iter().any(|&b| b == 0x1b || b == 0x07) {
            return;
        }
        for &b in data {
            match self.st {
                St::Ground => match b {
                    0x1b => self.st = St::Esc,
                    0x07 => out.push(Meta::Bell),
                    _ => {}
                },
                St::Esc => {
                    self.st = match b {
                        b']' => {
                            self.buf.clear();
                            St::Osc
                        }
                        0x1b => St::Esc,
                        _ => St::Ground,
                    }
                }
                St::Osc => match b {
                    0x07 => {
                        self.finish(out);
                        self.st = St::Ground;
                    }
                    0x1b => self.st = St::OscEsc,
                    _ => {
                        if self.buf.len() < MAX_OSC {
                            self.buf.push(b);
                        }
                    }
                },
                St::OscEsc => {
                    if b == b'\\' {
                        self.finish(out);
                        self.st = St::Ground;
                    } else if b == b']' {
                        // malformed: a new OSC started
                        self.buf.clear();
                        self.st = St::Osc;
                    } else {
                        self.st = St::Ground;
                    }
                }
            }
        }
    }

    fn finish(&mut self, out: &mut Vec<Meta>) {
        let s = String::from_utf8_lossy(&self.buf).into_owned();
        self.buf.clear();
        let (code, rest) = match s.split_once(';') {
            Some((c, r)) => (c, r),
            None => (s.as_str(), ""),
        };
        match code {
            "0" | "2" => out.push(Meta::Title(rest.to_string())),
            "7" => {
                if let Some(p) = file_url_to_windows(rest) {
                    out.push(Meta::Cwd(p));
                }
            }
            "9" => {
                if let Some(p) = rest.strip_prefix("9;") {
                    let p = p.trim().trim_matches('"');
                    if !p.is_empty() {
                        out.push(Meta::Cwd(posix_to_windows(p).unwrap_or_else(|| p.to_string())));
                    }
                } else if let Some(p) = rest.strip_prefix("4;") {
                    let mut it = p.split(';');
                    let state = it.next().and_then(|v| v.parse().ok()).unwrap_or(0);
                    let value = it.next().and_then(|v| v.parse().ok()).unwrap_or(0);
                    out.push(Meta::Progress { state, value });
                } else if !rest.is_empty() && !rest.as_bytes()[0].is_ascii_digit() {
                    out.push(Meta::Notify { title: String::new(), body: rest.to_string() });
                }
            }
            "777" => {
                let mut it = rest.splitn(3, ';');
                if it.next() == Some("notify") {
                    let title = it.next().unwrap_or("").to_string();
                    let body = it.next().unwrap_or("").to_string();
                    out.push(Meta::Notify { title, body });
                }
            }
            "7501" => {
                let mut state = String::new();
                let mut app = String::new();
                for part in rest.split([':', ';']) {
                    if let Some((k, v)) = part.split_once('=') {
                        match k {
                            "state" => state = v.to_string(),
                            "app" => app = v.to_string(),
                            _ => {}
                        }
                    }
                }
                if !state.is_empty() {
                    out.push(Meta::AgentState { state, app });
                }
            }
            "133" => {
                let mut it = rest.split(';');
                if let Some(m) = it.next().and_then(|m| m.chars().next()) {
                    let exit = it.next().and_then(|v| v.parse().ok());
                    out.push(Meta::Prompt { mark: m, exit });
                }
            }
            _ => {}
        }
    }
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// `file://HOST/c/Users/x` or `file:///C:/Users/x` → `C:\Users\x`
pub fn file_url_to_windows(url: &str) -> Option<String> {
    let rest = url.strip_prefix("file://")?;
    let path = match rest.find('/') {
        Some(i) => &rest[i..],
        None => return None,
    };
    posix_to_windows(&percent_decode(path))
}

/// `/c/Users/x` (Git Bash/MSYS), `/mnt/c/x` (WSL) or `/C:/x` → `C:\x`.
/// Returns `None` for paths that have no Windows equivalent (e.g. `/home/x`).
pub fn posix_to_windows(p: &str) -> Option<String> {
    let b = p.as_bytes();
    // Already a Windows path
    if b.len() >= 2 && b[1] == b':' {
        return Some(p.replace('/', "\\"));
    }
    if b.len() >= 3 && b[0] == b'/' && b[2] == b':' {
        return Some(p[1..].replace('/', "\\"));
    }
    let p2 = p.strip_prefix("/mnt").unwrap_or(p);
    let b = p2.as_bytes();
    if b.len() >= 2 && b[0] == b'/' && b[1].is_ascii_alphabetic() && (b.len() == 2 || b[2] == b'/') {
        let drive = (b[1] as char).to_ascii_uppercase();
        let tail = if b.len() > 2 { &p2[2..] } else { "" };
        return Some(format!("{}:{}", drive, if tail.is_empty() { "\\".to_string() } else { tail.replace('/', "\\") }));
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scan(s: &[u8]) -> Vec<Meta> {
        let mut sc = OscScanner::default();
        let mut out = vec![];
        sc.feed(s, &mut out);
        out
    }

    #[test]
    fn title_bel_and_st() {
        assert_eq!(scan(b"\x1b]0;hello\x07"), vec![Meta::Title("hello".into())]);
        assert_eq!(scan(b"\x1b]2;hi\x1b\\"), vec![Meta::Title("hi".into())]);
    }

    #[test]
    fn split_across_chunks() {
        let mut sc = OscScanner::default();
        let mut out = vec![];
        sc.feed(b"abc\x1b]0;he", &mut out);
        sc.feed(b"llo\x07def", &mut out);
        assert_eq!(out, vec![Meta::Title("hello".into())]);
    }

    #[test]
    fn cwd_variants() {
        assert_eq!(scan(b"\x1b]9;9;C:\\Users\\me\x07"), vec![Meta::Cwd("C:\\Users\\me".into())]);
        assert_eq!(scan(b"\x1b]7;file://PC/c/Users/me%20x\x07"), vec![Meta::Cwd("C:\\Users\\me x".into())]);
        assert_eq!(posix_to_windows("/mnt/d/code"), Some("D:\\code".into()));
        assert_eq!(posix_to_windows("/home/me"), None);
    }

    #[test]
    fn agent_state_progress_notify_bell() {
        assert_eq!(
            scan(b"\x1b]7501;state=blocked:app=my-agent\x1b\\"),
            vec![Meta::AgentState { state: "blocked".into(), app: "my-agent".into() }]
        );
        assert_eq!(scan(b"\x1b]9;4;1;50\x07"), vec![Meta::Progress { state: 1, value: 50 }]);
        assert_eq!(scan(b"\x1b]777;notify;T;B\x07"), vec![Meta::Notify { title: "T".into(), body: "B".into() }]);
        assert_eq!(scan(b"x\x07y"), vec![Meta::Bell]);
        assert_eq!(scan(b"\x1b]133;D;1\x07"), vec![Meta::Prompt { mark: 'D', exit: Some(1) }]);
    }
}
