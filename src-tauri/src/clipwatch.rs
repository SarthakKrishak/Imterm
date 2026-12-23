//! Clipboard history source: Windows tells this module when the clipboard changes (a clipboard
//! format listener: no polling, no hooks), and it emits new text to the UI. Anything that looks like a secret is never
//! emitted, so it can't end up in the history file, and neither is anything the copying
//! app marked as private (password managers do this).

use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use windows_sys::Win32::System::DataExchange::{
    CloseClipboard, GetClipboardData, GetClipboardSequenceNumber, IsClipboardFormatAvailable, OpenClipboard, RegisterClipboardFormatW,
};
use windows_sys::Win32::System::Memory::{GlobalLock, GlobalSize, GlobalUnlock};

fn format_id(name: &str) -> u32 {
    let w: Vec<u16> = name.encode_utf16().chain(std::iter::once(0)).collect();
    // SAFETY: valid NUL-terminated wide string.
    unsafe { RegisterClipboardFormatW(w.as_ptr()) }
}

/// Password managers and other apps mark copies that must not be recorded
/// (https://learn.microsoft.com/windows/win32/dataxchg/clipboard-formats#cloud-clipboard-and-clipboard-history-formats).
/// Windows' own clipboard history honours these, and so does Termium's.
fn excluded_from_history() -> bool {
    // SAFETY: plain Win32 clipboard calls; the clipboard is closed on every path, and the
    // global memory is only read while locked and within its reported size.
    unsafe {
        for name in ["ExcludeClipboardContentFromMonitorProcessing", "Clipboard Viewer Ignore"] {
            if IsClipboardFormatAvailable(format_id(name)) != 0 {
                return true;
            }
        }
        let can_include = format_id("CanIncludeInClipboardHistory");
        if IsClipboardFormatAvailable(can_include) == 0 {
            return false;
        }
        // The format holds a DWORD: 0 = keep out of history. If it can't be read, assume 0.
        let mut allowed = false;
        for _ in 0..5 {
            if OpenClipboard(std::ptr::null_mut()) != 0 {
                let h = GetClipboardData(can_include);
                if !h.is_null() && GlobalSize(h) >= 4 {
                    let p = GlobalLock(h) as *const u32;
                    if !p.is_null() {
                        allowed = p.read_unaligned() != 0;
                        GlobalUnlock(h);
                    }
                }
                CloseClipboard();
                break;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        !allowed
    }
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ClipEvent {
    pub text: String,
    pub sensitive: bool,
}

pub static ENABLED: AtomicBool = AtomicBool::new(true);

/// Heuristic secret detector: API keys, tokens, private keys, connection strings.
pub fn looks_sensitive(s: &str) -> bool {
    let t = s.trim();
    if t.contains("/#k=") { return true; }
    if t.contains("-----BEGIN") && t.contains("PRIVATE KEY") {
        return true;
    }
    let prefixes = [
        "sk-", "sk_live_", "sk_test_", "rk_live_", "pk_live_", "ghp_", "gho_", "ghs_", "ghu_", "github_pat_", "glpat-",
        "xoxb-", "xoxp-", "AKIA", "ASIA", "AIza", "ya29.", "eyJhbGci", "npm_", "pypi-", "hf_", "SG.", "dop_v1_",
    ];
    let one_line = !t.contains('\n');
    if one_line && t.len() >= 16 && prefixes.iter().any(|p| t.starts_with(p)) {
        return true;
    }
    let lower = t.to_ascii_lowercase();
    if ["password=", "passwd=", "secret=", "api_key=", "apikey=", "token=", "authorization: bearer"].iter().any(|k| lower.contains(k)) {
        return true;
    }
    // A single long high-entropy word (typical of generated keys)
    if one_line && !t.contains(' ') && t.len() >= 32 && t.len() <= 200 {
        let classes = [t.chars().any(|c| c.is_ascii_lowercase()), t.chars().any(|c| c.is_ascii_uppercase()), t.chars().any(|c| c.is_ascii_digit())];
        let looks_path = t.contains('\\') || t.contains('/') || t.contains('.');
        if classes.iter().filter(|x| **x).count() == 3 && !looks_path {
            return true;
        }
    }
    false
}

/// Copying in one app can change the clipboard several times in a row; read it once, after.
const SETTLE: Duration = Duration::from_millis(120);

pub fn start(app: AppHandle) {
    std::thread::Builder::new().name("clipboard-watch".into()).spawn(move || watch(&app)).ok();
}

/// Sleeps until Windows posts WM_CLIPBOARDUPDATE to a message-only window of ours.
fn watch(app: &AppHandle) {
    use windows_sys::Win32::System::DataExchange::AddClipboardFormatListener;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DispatchMessageW, GetMessageW, PeekMessageW, HWND_MESSAGE, MSG, PM_REMOVE, WM_CLIPBOARDUPDATE,
    };
    let class: Vec<u16> = "STATIC".encode_utf16().chain(std::iter::once(0)).collect();
    // SAFETY: a message-only window of a system class, made and used on this thread only.
    let hwnd = unsafe {
        CreateWindowExW(0, class.as_ptr(), std::ptr::null(), 0, 0, 0, 0, 0, HWND_MESSAGE, std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null())
    };
    // SAFETY: `hwnd` was just created on this thread.
    if hwnd.is_null() || unsafe { AddClipboardFormatListener(hwnd) } == 0 {
        return;
    }
    let mut cb: Option<arboard::Clipboard> = None;
    // SAFETY: MSG is plain data that GetMessageW fills in.
    let mut msg: MSG = unsafe { std::mem::zeroed() };
    // SAFETY: a standard message loop for this thread's own window.
    while unsafe { GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) } > 0 {
        if msg.message != WM_CLIPBOARDUPDATE {
            unsafe { DispatchMessageW(&msg) };
            continue;
        }
        if !ENABLED.load(Ordering::Relaxed) {
            continue;
        }
        std::thread::sleep(SETTLE);
        // The updates this read covers.
        while unsafe { PeekMessageW(&mut msg, hwnd, WM_CLIPBOARDUPDATE, WM_CLIPBOARDUPDATE, PM_REMOVE) } != 0 {}
        read(app, &mut cb);
    }
}

fn read(app: &AppHandle, cb: &mut Option<arboard::Clipboard>) {
    // SAFETY: trivial Win32 call with no arguments.
    let seq = unsafe { GetClipboardSequenceNumber() };
    if excluded_from_history() {
        return;
    }
    if cb.is_none() {
        *cb = arboard::Clipboard::new().ok();
    }
    let Some(Ok(text)) = cb.as_mut().map(|c| c.get_text()) else { return };
    // Changed since the check above: another update is on its way, and it may be private.
    if unsafe { GetClipboardSequenceNumber() } != seq || text.trim().is_empty() || text.len() > 200_000 {
        return;
    }
    let sensitive = looks_sensitive(&text);
    let _ = app.emit("clipboard-changed", ClipEvent { text: if sensitive { String::new() } else { text }, sensitive });
}

#[cfg(test)]
mod tests {
    use super::looks_sensitive;
    #[test]
    fn secrets() {
        assert!(looks_sensitive("http://localhost/#k=example"));
        assert!(looks_sensitive("sk-or-v1-0123456789abcdef0123456789abcdef"));
        assert!(looks_sensitive("ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"));
        assert!(looks_sensitive("DATABASE_URL=postgres://u:p@h/db?password=hunter2"));
        assert!(looks_sensitive("Zx8Qp2Lm9Vt4Rk7Wn1Bs6Hy3Cd5Fg0Jq"));
        assert!(!looks_sensitive("git status --short"));
        assert!(!looks_sensitive("C:\\Users\\me\\Projects\\SomeVeryLongFolderName123"));
        assert!(!looks_sensitive("console.log('hello world')"));
    }
}
