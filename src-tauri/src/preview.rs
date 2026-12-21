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

pub fn open(app: &AppHandle, url: &str) -> Result<(), String> {
    let u = checked_url(url)?;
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
