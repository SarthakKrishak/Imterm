//! Termium keeps WebView2's memory down when you aren't looking at it:
//!
//! - **Minimised:** the webview is hidden (`ICoreWebView2Controller::IsVisible = false`).
//!   Chromium then stops producing frames, drops the page's GPU tiles and backbuffers, and xterm
//!   stops rendering output nobody can see. wry hides the webview only when the window itself is
//!   hidden, not when it's minimised, so without this a long agent run keeps compositing in the
//!   taskbar.
//! - **Minimised, or in the background for a minute:** WebView2 is asked to keep its memory low
//!   (`MemoryUsageTargetLevel = Low`), which trims caches and working sets. Coming back to the
//!   window sets it to normal again at once.
//!
//! Timers keep running (background throttling is off, see lib.rs), so agent detection, the
//! attention chime and notifications work as before.

use std::sync::atomic::{AtomicU64, AtomicU8, Ordering};
use std::time::Duration;
use tauri::{WebviewWindow, WindowEvent};
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
};
use windows::Win32::Foundation::RECT;
use windows_core::Interface;
use windows_sys::Win32::UI::WindowsAndMessaging::{GetClientRect, IsIconic};

const NORMAL: u8 = 0;
/// Visible but in the background for a while: memory target low.
const TRIMMED: u8 = 1;
/// Minimised: hidden, memory target low.
const HIDDEN: u8 = 2;

/// How long Termium waits in the background before trimming.
const TRIM_AFTER: Duration = Duration::from_secs(60);

static MODE: AtomicU8 = AtomicU8::new(NORMAL);
/// Bumped on every focus change, so a pending trim knows it's stale.
static FOCUS_GEN: AtomicU64 = AtomicU64::new(0);

fn apply(window: &WebviewWindow, hwnd: isize, mode: u8) {
    let prev = MODE.swap(mode, Ordering::Relaxed);
    if prev == mode {
        return;
    }
    let _ = window.with_webview(move |wv| {
        // SAFETY: COM calls on the webview's own controller, on the thread Tauri runs this on.
        unsafe {
            let controller = wv.controller();
            // Show before raising memory back to normal, hide after lowering it: the page is
            // never on screen while trimmed for being hidden.
            if prev == HIDDEN {
                let _ = controller.SetIsVisible(true);
                // Fit the page to the window again: it was hidden through the restore, and a
                // page sized while hidden could leave a strip of the window uncovered at the
                // bottom until the next maximise.
                let mut rc = windows_sys::Win32::Foundation::RECT { left: 0, top: 0, right: 0, bottom: 0 };
                if GetClientRect(hwnd as _, &mut rc) != 0 {
                    let _ = controller.SetBounds(RECT { left: rc.left, top: rc.top, right: rc.right, bottom: rc.bottom });
                }
                let _ = controller.NotifyParentWindowPositionChanged();
            }
            if let Ok(core) = controller.CoreWebView2() {
                // WebView2 older than 1.0.1774 has no memory target: hiding still helps.
                if let Ok(core) = core.cast::<ICoreWebView2_19>() {
                    let level = if mode == NORMAL { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL } else { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW };
                    let _ = core.SetMemoryUsageTargetLevel(level);
                }
            }
            if mode == HIDDEN {
                let _ = controller.SetIsVisible(false);
            }
        }
    });
}

fn minimised(hwnd: isize) -> bool {
    // SAFETY: a plain query on our own top-level window handle.
    unsafe { IsIconic(hwnd as _) != 0 }
}

/// Follow the window: hidden and trimmed while minimised, trimmed after a minute in the
/// background, normal while you're using it.
///
/// Window state is read with `IsIconic` straight from the window, never with Tauri's getters
/// (`is_minimized`): those wait on the event loop, and calling one from this handler while a
/// title-bar drag was starting swallowed the drag, so the window could no longer be moved.
pub fn watch(window: &WebviewWindow) {
    let Ok(hwnd) = window.hwnd() else { return };
    let hwnd = hwnd.0 as isize;
    let w = window.clone();
    window.on_window_event(move |e| match e {
        WindowEvent::Resized(_) => {
            if minimised(hwnd) {
                apply(&w, hwnd, HIDDEN);
            } else if MODE.load(Ordering::Relaxed) == HIDDEN {
                apply(&w, hwnd, NORMAL);
            }
        }
        WindowEvent::Focused(true) => {
            FOCUS_GEN.fetch_add(1, Ordering::Relaxed);
            if !minimised(hwnd) {
                apply(&w, hwnd, NORMAL);
            }
        }
        WindowEvent::Focused(false) => {
            let gen = FOCUS_GEN.fetch_add(1, Ordering::Relaxed) + 1;
            let w = w.clone();
            std::thread::spawn(move || {
                std::thread::sleep(TRIM_AFTER);
                if FOCUS_GEN.load(Ordering::Relaxed) == gen && MODE.load(Ordering::Relaxed) == NORMAL && !minimised(hwnd) {
                    apply(&w, hwnd, TRIMMED);
                }
            });
        }
        _ => {}
    });
}

/// Paint Windows 11's one-pixel window border in Termium's frame colour. Left to Windows it is
/// light grey, and on a maximised window it can show as a white line along the bottom edge.
pub fn dark_border(window: &WebviewWindow) {
    use windows_sys::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_BORDER_COLOR};
    let Ok(hwnd) = window.hwnd() else { return };
    let colour: u32 = 0x000d_0b0b; // COLORREF 0x00BBGGRR for #0b0b0d (tauri.conf.json backgroundColor)
    // SAFETY: a 4-byte attribute on our own window; older Windows ignores the call.
    unsafe {
        DwmSetWindowAttribute(hwnd.0 as _, DWMWA_BORDER_COLOR as u32, &colour as *const u32 as _, 4);
    }
}
