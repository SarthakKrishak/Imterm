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
//! - **Covered:** completely behind other windows (a full-screen browser, say), the page stops
//!   drawing terminals (`setCovered` in registry.ts) and output arrives in fewer, larger pieces.
//!   The webview itself stays visible, holding its last frame, so coming back never flashes.
//!
//! Timers keep running (background throttling is off, see lib.rs), so agent detection, the
//! attention chime and notifications work as before.

use std::sync::atomic::{AtomicBool, AtomicU64, AtomicU8, Ordering};
use std::time::Duration;
use tauri::{Emitter, WebviewWindow, WindowEvent};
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

static COVERED: AtomicBool = AtomicBool::new(false);

/// How often to look while Termium is behind another app: rarely to notice that it's covered,
/// often to notice that it no longer is (the screen catches up within this).
const LOOK_VISIBLE: Duration = Duration::from_millis(1000);
const LOOK_COVERED: Duration = Duration::from_millis(250);
/// Looks in a row that must find it covered, so switching windows quickly changes nothing.
const COVERED_AFTER: u32 = 3;

/// Minimised or covered: nothing Termium draws can be seen.
pub fn hidden() -> bool {
    MODE.load(Ordering::Relaxed) == HIDDEN || COVERED.load(Ordering::Relaxed)
}

fn set_covered(window: &WebviewWindow, on: bool) {
    if COVERED.swap(on, Ordering::Relaxed) != on {
        let _ = window.emit("window-covered", on);
    }
}

/// While another app is in front (until the focus changes, or Termium is minimised), follow
/// whether any of Termium can be seen.
fn watch_cover(window: &WebviewWindow, hwnd: isize) {
    let w = window.clone();
    let gen = FOCUS_GEN.load(Ordering::Relaxed);
    tauri::async_runtime::spawn(async move {
        let mut looks = 0;
        loop {
            tokio::time::sleep(if looks >= COVERED_AFTER { LOOK_COVERED } else { LOOK_VISIBLE }).await;
            if FOCUS_GEN.load(Ordering::Relaxed) != gen {
                return;
            }
            if minimised(hwnd) {
                return set_covered(&w, false);
            }
            looks = if cover::covered(hwnd) { looks + 1 } else { 0 };
            set_covered(&w, looks >= COVERED_AFTER);
            // Focused while this was looking: what it found is out of date.
            if FOCUS_GEN.load(Ordering::Relaxed) != gen {
                return set_covered(&w, false);
            }
        }
    });
}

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
                watch_cover(&w, hwnd); // it can come back behind other windows
            }
        }
        WindowEvent::Focused(true) => {
            FOCUS_GEN.fetch_add(1, Ordering::Relaxed);
            set_covered(&w, false);
            if !minimised(hwnd) {
                apply(&w, hwnd, NORMAL);
            }
        }
        WindowEvent::Focused(false) => {
            let gen = FOCUS_GEN.fetch_add(1, Ordering::Relaxed) + 1;
            watch_cover(&w, hwnd);
            let w = w.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(TRIM_AFTER).await;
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

/// Is a window completely behind others? The way Chromium decides it for its own windows: take
/// away from its rectangle every opaque window above it, and see whether anything is left. A
/// window that might be see-through never counts as covering.
mod cover {
    use windows_sys::Win32::Foundation::{HWND, RECT};
    use windows_sys::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetForegroundWindow, GetWindow, GetWindowLongW, GetWindowRect, IsIconic, IsWindowVisible, GWL_EXSTYLE, GWL_STYLE,
        GW_HWNDPREV, WS_CAPTION, WS_EX_LAYERED, WS_EX_NOREDIRECTIONBITMAP, WS_EX_TRANSPARENT,
    };

    /// Left, top, right, bottom.
    pub(super) type Rect = [i32; 4];

    /// What's left of `parts` outside `cut`.
    pub(super) fn subtract(parts: &[Rect], cut: Rect) -> Vec<Rect> {
        let mut out = Vec::with_capacity(parts.len() + 4);
        for &[l, t, r, b] in parts {
            let (cl, ct, cr, cb) = (cut[0].max(l), cut[1].max(t), cut[2].min(r), cut[3].min(b));
            if cl >= cr || ct >= cb {
                out.push([l, t, r, b]);
                continue;
            }
            for p in [[l, t, r, ct], [l, cb, r, b], [l, ct, cl, cb], [cr, ct, r, cb]] {
                if p[0] < p[2] && p[1] < p[3] {
                    out.push(p);
                }
            }
        }
        out
    }

    fn cloaked(h: HWND) -> bool {
        let mut v = 0u32;
        // SAFETY: a 4-byte attribute read into a u32.
        unsafe { DwmGetWindowAttribute(h, DWMWA_CLOAKED as u32, &mut v as *mut u32 as _, 4) == 0 && v != 0 }
    }

    /// The window as drawn, without Windows' invisible resize borders.
    fn bounds(h: HWND) -> Option<Rect> {
        let mut r = RECT { left: 0, top: 0, right: 0, bottom: 0 };
        // SAFETY: both calls fill the RECT they are given.
        let ok = unsafe {
            DwmGetWindowAttribute(h, DWMWA_EXTENDED_FRAME_BOUNDS as u32, &mut r as *mut RECT as _, std::mem::size_of::<RECT>() as u32) == 0
                || GetWindowRect(h, &mut r) != 0
        };
        (ok && r.left < r.right && r.top < r.bottom).then_some([r.left, r.top, r.right, r.bottom])
    }

    fn opaque(h: HWND) -> bool {
        // SAFETY: plain queries.
        unsafe {
            if IsWindowVisible(h) == 0 || IsIconic(h) != 0 {
                return false;
            }
            let (ex, style) = (GetWindowLongW(h, GWL_EXSTYLE) as u32, GetWindowLongW(h, GWL_STYLE) as u32);
            // Overlays (screen recorders, game bars) are layered, click-through, or drawn straight
            // by the compositor without a title bar.
            ex & (WS_EX_LAYERED | WS_EX_TRANSPARENT) == 0
                && (ex & WS_EX_NOREDIRECTIONBITMAP == 0 || style & WS_CAPTION == WS_CAPTION)
        }
    }

    pub fn covered(hwnd: isize) -> bool {
        let own = hwnd as HWND;
        // SAFETY: a plain query.
        if unsafe { GetForegroundWindow() } == own {
            return false;
        }
        if cloaked(own) {
            return true; // on another virtual desktop
        }
        let Some(me) = bounds(own) else { return false };
        let mut left = vec![me];
        let mut h = own;
        // Bounded: the order can change while it's being walked.
        for _ in 0..2000 {
            // SAFETY: a window closed meanwhile ends the walk (null), found not covered.
            h = unsafe { GetWindow(h, GW_HWNDPREV) };
            if h.is_null() {
                return false;
            }
            if !opaque(h) || cloaked(h) {
                continue;
            }
            if let Some(b) = bounds(h) {
                left = subtract(&left, b);
                if left.is_empty() {
                    return true;
                }
            }
        }
        false
    }
}

#[cfg(test)]
mod tests {
    use super::cover::{subtract, Rect};

    fn area(p: &[Rect]) -> i64 {
        p.iter().map(|r| i64::from(r[2] - r[0]) * i64::from(r[3] - r[1])).sum()
    }

    #[test]
    fn what_other_windows_leave_visible() {
        let me: Rect = [100, 100, 900, 700];
        assert!(subtract(&[me], [0, 0, 1920, 1080]).is_empty(), "a full-screen window covers it");
        assert!(subtract(&[me], me).is_empty(), "so does one exactly over it");
        assert_eq!(subtract(&[me], [900, 100, 1500, 700]), vec![me], "one beside it doesn't");
        // Two halves, neither enough alone.
        let left = subtract(&[me], [0, 0, 500, 1080]);
        assert_eq!(area(&left), 400 * 600);
        assert!(subtract(&left, [500, 0, 1920, 1080]).is_empty());
        // A window over the middle leaves a frame around it.
        let frame = subtract(&[me], [200, 200, 800, 600]);
        assert_eq!(area(&frame), 800 * 600 - 600 * 400);
        // One uncovered pixel column is still visible.
        assert_eq!(area(&subtract(&[me], [101, 0, 1920, 1080])), 600);
    }
}
