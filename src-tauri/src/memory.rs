//! While Imterm is minimised, ask WebView2 to keep as little memory as it can
//! (MemoryUsageTargetLevel = Low): it trims caches and working sets. Timers keep running, so
//! agent detection and the attention chime still work; restoring the window switches back.

use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{WebviewWindow, WindowEvent};
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
};
use windows_core::Interface;

static LOW: AtomicBool = AtomicBool::new(false);

fn set_low(window: &WebviewWindow, low: bool) {
    if LOW.swap(low, Ordering::Relaxed) == low {
        return;
    }
    let _ = window.with_webview(move |wv| {
        // SAFETY: COM calls on the webview's own controller, on the thread Tauri runs this on.
        unsafe {
            let Ok(core) = wv.controller().CoreWebView2() else { return };
            let Ok(core) = core.cast::<ICoreWebView2_19>() else { return }; // WebView2 older than 1.0.1774
            let level = if low { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW } else { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL };
            let _ = core.SetMemoryUsageTargetLevel(level);
        }
    });
}

/// Follow the window: low memory while minimised, normal otherwise.
pub fn watch(window: &WebviewWindow) {
    let w = window.clone();
    window.on_window_event(move |e| {
        if matches!(e, WindowEvent::Resized(_) | WindowEvent::Focused(_)) {
            set_low(&w, w.is_minimized().unwrap_or(false));
        }
    });
}
