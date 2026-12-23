//! The preview window: your running app (a dev server, usually on localhost) in a window of its
//! own, with a "Pick element" button. A picked element goes to the main window, which hands it
//! to the agent in the space the preview was opened from.
//!
//! The page loaded here is not trusted: the window has no capability, so its scripts can't call
//! Termium (Tauri refuses IPC from non-app origins). The picker script reports through the page
//! title, behind a random key that only the injected script holds.
//! The window exists only while open; closing it frees its renderer.

use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

const LABEL: &str = "preview";

/// The main window's WebView2 arguments (set at startup in lib.rs). Every webview in one process
/// must share its WebView2 environment: other arguments or another data folder make WebView2
/// refuse to create the window ("not in the correct state").
pub static BROWSER_ARGS: std::sync::OnceLock<String> = std::sync::OnceLock::new();

fn checked_url(url: &str) -> Result<tauri::Url, String> {
    let u = tauri::Url::parse(url.trim()).map_err(|_| "That isn't a valid address.".to_string())?;
    if !matches!(u.scheme(), "http" | "https") || u.host_str().is_none() {
        return Err("Only http:// and https:// addresses can be previewed.".into());
    }
    Ok(u)
}

fn new_key() -> Result<String, String> {
    let mut k = [0u8; 16];
    getrandom::fill(&mut k).map_err(|e| e.to_string())?;
    Ok(format!("termium-pick:{}:", k.iter().map(|b| format!("{b:02x}")).collect::<String>()))
}

/// Something accepts connections at this address. Only asked about this PC (where a dev server
/// runs); other addresses count as up, and the page itself says if they aren't.
fn is_up(u: &tauri::Url) -> bool {
    use std::net::{SocketAddr, TcpStream, ToSocketAddrs};
    let host = u.host_str().unwrap_or_default().trim_matches(['[', ']']);
    let local = host == "localhost" || host.ends_with(".localhost") || host.parse::<std::net::IpAddr>().is_ok_and(|ip| ip.is_loopback());
    if !local {
        return true;
    }
    let port = u.port_or_known_default().unwrap_or(80);
    // Dev servers listen on 127.0.0.1, on ::1 or on both.
    let name = if host.ends_with(".localhost") { "localhost" } else { host };
    let mut addrs: Vec<SocketAddr> = (name, port).to_socket_addrs().map(|a| a.collect()).unwrap_or_default();
    if name == "localhost" {
        for a in [SocketAddr::from(([127, 0, 0, 1], port)), SocketAddr::from(([0u16, 0, 0, 0, 0, 0, 0, 1], port))] {
            if !addrs.contains(&a) {
                addrs.push(a);
            }
        }
    }
    // At the same time: a closed port on Windows takes about two seconds to say so.
    let (tx, rx) = std::sync::mpsc::channel();
    let n = addrs.len();
    for a in addrs {
        let tx = tx.clone();
        std::thread::spawn(move || {
            let _ = tx.send(TcpStream::connect_timeout(&a, std::time::Duration::from_millis(1200)).is_ok());
        });
    }
    drop(tx);
    rx.into_iter().take(n).any(|ok| ok)
}

/// Which of these addresses have something running, for the list of addresses to pick from.
pub fn probe(urls: &[String]) -> Vec<bool> {
    let checks: Vec<_> = urls
        .iter()
        .take(12)
        .map(|u| {
            let u = checked_url(u);
            std::thread::spawn(move || u.is_ok_and(|u| is_up(&u)))
        })
        .collect();
    checks.into_iter().map(|t| t.join().unwrap_or(false)).collect()
}

/// The address as it's opened, or why it can't be.
pub fn check(url: &str) -> Result<tauri::Url, String> {
    let u = checked_url(url)?;
    if !is_up(&u) {
        let port = u.port_or_known_default().unwrap_or(80);
        return Err(format!("Nothing is running at {}:{port}. Start your dev server, then try again.", u.host_str().unwrap_or_default()));
    }
    Ok(u)
}

pub fn open(app: &AppHandle, u: tauri::Url) -> Result<(), String> {
    if let Some(w) = app.get_webview_window(LABEL) {
        w.navigate(u).map_err(|e| e.to_string())?;
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
        return Ok(());
    }
    let key = new_key()?;
    let script = include_str!("preview_picker.js").replace("__TERMIUM_PICK_KEY__", &key);
    let handle = app.clone();
    let mut builder = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::External(u));
    if let Some(args) = BROWSER_ARGS.get() {
        builder = builder.additional_browser_args(args);
    }
    if crate::system::profile().is_some() {
        builder = builder.data_directory(crate::system::config_dir().join("WebView2"));
    }
    builder
        .title("Termium Preview")
        .inner_size(1180.0, 820.0)
        .min_inner_size(360.0, 300.0)
        .initialization_script(script)
        .on_document_title_changed(move |_w, title| {
            if let Some(json) = title.strip_prefix(key.as_str()) {
                // Re-encode: only well-formed JSON objects reach the main window.
                if let Ok(v @ serde_json::Value::Object(_)) = serde_json::from_str::<serde_json::Value>(json) {
                    let _ = handle.emit_to("main", "preview-pick", v);
                }
            }
        })
        .build()
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_web_addresses() {
        assert!(checked_url("http://localhost:5173/settings").is_ok());
        assert!(checked_url(" https://example.com ").is_ok());
        assert!(checked_url("file:///C:/Windows/win.ini").is_err());
        assert!(checked_url("javascript:alert(1)").is_err());
        assert!(checked_url("tauri://localhost").is_err());
        assert!(checked_url("localhost:3000").is_err());
    }

    #[test]
    fn says_when_nothing_is_running() {
        let l = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = l.local_addr().unwrap().port();
        let up = format!("http://localhost:{port}/x");
        assert!(check(&up).is_ok());
        assert!(check(&format!("http://app.localhost:{port}")).is_ok());
        assert_eq!(probe(&[up.clone(), "nope".into(), "https://example.com".into()]), [true, false, true]);
        drop(l);
        let e = check(&up).unwrap_err();
        assert!(e.contains(&format!("localhost:{port}")), "{e}");
    }

    #[test]
    fn keys_are_random_and_marked() {
        let (a, b) = (new_key().unwrap(), new_key().unwrap());
        assert_ne!(a, b);
        assert!(a.starts_with("termium-pick:") && a.ends_with(':') && a.len() == 13 + 32 + 1);
    }

    #[test]
    fn picker_script_has_its_key_slot() {
        assert_eq!(include_str!("preview_picker.js").matches("__TERMIUM_PICK_KEY__").count(), 1);
    }
}
