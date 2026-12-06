//! While Imterm is minimised it costs as little as it can:
//!
//! - The webview is hidden (`ICoreWebView2Controller::IsVisible = false`). Chromium then stops
//!   producing frames, drops the page's GPU tiles and backbuffers, and xterm stops rendering
//!   output nobody can see. wry hides the webview only when the window itself is hidden, not
//!   when it's minimised, so without this a long agent run keeps compositing in the taskbar.
//! - WebView2 is asked to keep its memory low (`MemoryUsageTargetLevel = Low`), which trims
//!   caches and working sets; it works best on a hidden webview.
//!
//! Timers keep running (background throttling is off, see lib.rs), so agent detection, the
//! attention chime and notifications work as before. Restoring the window undoes both.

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
            let controller = wv.controller();
            // Show before raising memory back to normal, hide after lowering it: the page is
            // never visible while trimmed.
            if !low {
                let _ = controller.SetIsVisible(true);
            }
            if let Ok(core) = controller.CoreWebView2() {
                // WebView2 older than 1.0.1774 has no memory target: hiding still helps.
                if let Ok(core) = core.cast::<ICoreWebView2_19>() {
                    let level = if low { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW } else { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL };
                    let _ = core.SetMemoryUsageTargetLevel(level);
                }
            }
            if low {
                let _ = controller.SetIsVisible(false);
            }
        }
    });
}

/// Follow the window: hidden and low memory while minimised, normal otherwise.
pub fn watch(window: &WebviewWindow) {
    let w = window.clone();
    window.on_window_event(move |e| {
        if matches!(e, WindowEvent::Resized(_) | WindowEvent::Focused(_)) {
            set_low(&w, w.is_minimized().unwrap_or(false));
        }
    });
}
