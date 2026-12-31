//! When Termium can't start, say so, and offer the fix. A GUI app has no console, so without
//! this a failure (a missing or damaged WebView2 Runtime, a damaged WebView2 cache, antivirus
//! blocking a file) looks like "nothing happens". Failures are shown in a message box and
//! appended to %APPDATA%\Termium\startup-error.log, which a user can send in.
//!
//! The usual fix for a page that won't load is a fresh WebView2 cache. "Reset" renames
//! Termium's cache folder (kept as a backup, never deleted; settings live elsewhere) and
//! restarts Termium. Offered once: a restart after a reset that fails again only reports.

use std::io::Write;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};

const WEBVIEW2_URL: &str = "https://go.microsoft.com/fwlink/p/?LinkId=2124703";
/// Passed to the restarted Termium: move the cache aside before anything opens it.
pub const RESET_FLAG: &str = "--reset-webview";
static AFTER_RESET: AtomicBool = AtomicBool::new(false);
/// The page ran: from here on a failure isn't about starting.
pub static STARTED: AtomicBool = AtomicBool::new(false);

pub fn log_path() -> PathBuf {
    crate::system::config_dir().join("startup-error.log")
}

fn log(text: &str) {
    let _ = std::fs::create_dir_all(crate::system::config_dir());
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(log_path()) {
        let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
        let _ = writeln!(f, "[unix {secs}] Termium {}: {text}", env!("CARGO_PKG_VERSION"));
    }
}

/// The part of an error a person can use: no panic location, no wrapper prefixes. The log
/// keeps the full text.
fn short(err: &str) -> String {
    // A panic reads "panicked at <file>:<line>:<col>:\n<message>".
    let msg = if err.starts_with("panicked at") { err.split_once('\n').map(|(_, m)| m).unwrap_or(err) } else { err };
    let msg = msg.find("failed to create webview").map(|i| &msg[i..]).unwrap_or(msg).trim();
    let mut out: String = msg.chars().take(220).collect();
    if msg.chars().count() > 220 {
        out.push('…');
    }
    out
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

/// Returns true for Yes when `yes_no`, else shows an OK box.
fn message_box(text: &str, yes_no: bool) -> bool {
    use windows_sys::Win32::UI::WindowsAndMessaging::{MessageBoxW, IDYES, MB_ICONERROR, MB_OK, MB_SETFOREGROUND, MB_YESNO};
    let title = if STARTED.load(Ordering::Relaxed) { "Termium has to close" } else { "Termium couldn't start" };
    let (t, m) = (wide(title), wide(text));
    let kind = if yes_no { MB_YESNO } else { MB_OK };
    unsafe { MessageBoxW(std::ptr::null_mut(), m.as_ptr(), t.as_ptr(), kind | MB_ICONERROR | MB_SETFOREGROUND) == IDYES }
}

/// Termium's WebView2 cache: Tauri's default for this app (its identifier), or the test
/// profile's own folder (lib.rs).
fn webview_dir() -> Option<PathBuf> {
    if crate::system::profile().is_some() {
        return Some(crate::system::config_dir().join("WebView2"));
    }
    dirs::data_local_dir().map(|d| d.join("dev.termium.app").join("EBWebView"))
}

/// Ask whether to reset; on Yes, start a new Termium that resets, and return true (the caller
/// then exits, which releases the cache folder).
fn offer_reset(problem: &str, details: &str) -> bool {
    let saved = format!("Details: {}\n\nFull report: {}", short(details), log_path().display());
    if AFTER_RESET.load(Ordering::Relaxed) {
        message_box(
            &format!("{problem}\n\nResetting didn't help. Reinstall the Microsoft Edge WebView2 Runtime from\n{WEBVIEW2_URL}\nand check that your antivirus hasn't blocked Termium.\n\n{saved}"),
            false,
        );
        return false;
    }
    let reset = message_box(
        &format!("{problem}\n\nThis is usually fixed by resetting Termium's display cache (your settings and sessions are kept). Reset it and restart Termium now?\n\n{saved}"),
        true,
    );
    if reset {
        if let Ok(exe) = std::env::current_exe() {
            let _ = std::process::Command::new(exe).arg(RESET_FLAG).spawn();
        }
    }
    reset
}

/// Termium couldn't start: log it and tell the user what to do.
pub fn report(err: &str) {
    log(err);
    if STARTED.load(Ordering::Relaxed) {
        message_box(
            &format!("Something went wrong inside Termium. Your tabs come back when you open it again.\n\nDetails: {}\n\nFull report: {}", short(err), log_path().display()),
            false,
        );
        return;
    }
    let lower = err.to_ascii_lowercase();
    if lower.contains("webview") {
        offer_reset("Termium's display engine (Microsoft Edge WebView2) didn't start.", err);
    } else {
        message_box(
            &format!(
                "If your antivirus blocked or removed a file, restore it and allow Termium. Reinstalling Termium and the WebView2 Runtime ({WEBVIEW2_URL}) also fixes most cases.\n\nDetails: {}\n\nFull report: {}",
                short(err),
                log_path().display()
            ),
            false,
        );
    }
}

/// The window opened but its page never ran. Returns true if Termium should exit for a reset.
pub fn page_never_loaded() -> bool {
    let err = "the window's page didn't load within 20 seconds";
    log(err);
    offer_reset("Termium's window opened, but its contents didn't load.", err)
}

/// Called first thing in `run`: when restarted to reset, move the cache aside. The previous
/// Termium may still be closing and holding the folder, so this retries for a few seconds.
pub fn reset_if_asked() {
    if !std::env::args().any(|a| a == RESET_FLAG) {
        return;
    }
    AFTER_RESET.store(true, Ordering::Relaxed);
    let Some(dir) = webview_dir() else { return };
    if !dir.exists() {
        return;
    }
    let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let backup = dir.with_file_name(format!("{}.reset-{secs}", dir.file_name().and_then(|n| n.to_str()).unwrap_or("WebView2")));
    for _ in 0..40 {
        if std::fs::rename(&dir, &backup).is_ok() {
            log(&format!("display cache reset: moved {} to {}", dir.display(), backup.display()));
            return;
        }
        std::thread::sleep(std::time::Duration::from_millis(250));
    }
    log(&format!("couldn't move {} aside (still in use)", dir.display()));
}

/// Panics while starting up (on the main thread) are reported too; later ones only logged.
pub fn install_panic_hook() {
    let default = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let text = info.to_string();
        if std::thread::current().name() == Some("main") {
            report(&text);
        } else {
            log(&text);
        }
        default(info);
    }));
}

#[cfg(test)]
mod tests {
    use super::short;

    #[test]
    fn details_are_short_and_readable() {
        let panic = concat!(
            r"panicked at C:\Users\x\.cargo\registry\src\tauri-2.13.0\src\app.rs:1534:11:",
            "\n",
            r#"Failed to setup app: error encountered during setup hook: runtime error: failed to create webview: WebView2 error: WindowsError(Error { code: HRESULT(0x8000FFFF), message: "Catastrophic failure" })"#
        );
        let s = short(panic);
        assert!(s.starts_with("failed to create webview: WebView2 error"), "{s}");
        assert!(!s.contains(".cargo") && !s.contains("panicked"));
        assert_eq!(short("the window's page didn't load"), "the window's page didn't load");
        assert!(short(&"x".repeat(500)).chars().count() <= 221);
    }
}
