//! Kill a whole process tree (like `taskkill /T /F`), children first.
//! Used when a pane closes or Termium quits so agents' helpers (MCP servers, dev servers,
//! background services) don't survive as orphans. Programs that already detached
//! (e.g. a VS Code window opened with `code .`) are not in the tree and keep running.

use std::collections::HashMap;
use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
use windows_sys::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
};
use windows_sys::Win32::System::Threading::{OpenProcess, TerminateProcess, PROCESS_TERMINATE};

// Keep a handle to the pane's Windows job even when intermediate processes exit.
// A restricted parent job may reject assignment. In that case retain the snapshot fallback.
pub struct PaneJob(std::os::windows::io::OwnedHandle);

impl PaneJob {
    pub fn attach(child: &dyn portable_pty::Child) -> Option<Self> {
        use std::os::windows::io::FromRawHandle;
        use windows_sys::Win32::System::JobObjects::*;
        let process = child.as_raw_handle()?;
        // SAFETY: the child owns its process handle throughout assignment. The
        // newly created unnamed job is closed once by OwnedHandle.
        unsafe {
            let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            if job.is_null() { return None; }
            let owned = std::os::windows::io::OwnedHandle::from_raw_handle(job);
            (AssignProcessToJobObject(job, process) != 0).then_some(Self(owned))
        }
    }

    pub fn terminate(&self) {
        use std::os::windows::io::AsRawHandle;
        // SAFETY: the job stays alive for this call.
        unsafe { windows_sys::Win32::System::JobObjects::TerminateJobObject(self.0.as_raw_handle(), 1); }
    }

    pub fn members(&self) -> Vec<u32> {
        use std::os::windows::io::AsRawHandle;
        use windows_sys::Win32::System::JobObjects::*;
        // Two DWORD counts followed by pointer-sized process IDs.
        let mut buf = vec![0usize; 1026];
        let header = 8 / std::mem::size_of::<usize>();
        // SAFETY: the aligned buffer covers the entire advertised size.
        unsafe {
            if QueryInformationJobObject(self.0.as_raw_handle(), JobObjectBasicProcessIdList,
                buf.as_mut_ptr().cast(), std::mem::size_of_val(buf.as_slice()) as u32, std::ptr::null_mut()) == 0 {
                return Vec::new();
            }
        }
        buf[header..].iter().take_while(|&&pid| pid != 0).map(|&pid| pid as u32).collect()
    }
}

fn children_map() -> HashMap<u32, Vec<u32>> {
    let mut map: HashMap<u32, Vec<u32>> = HashMap::new();
    // SAFETY: standard Toolhelp snapshot iteration; the entry struct is sized before use.
    unsafe {
        let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snap == INVALID_HANDLE_VALUE {
            return map;
        }
        let mut e: PROCESSENTRY32W = std::mem::zeroed();
        e.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
        if Process32FirstW(snap, &mut e) != 0 {
            loop {
                if e.th32ProcessID != e.th32ParentProcessID {
                    map.entry(e.th32ParentProcessID).or_default().push(e.th32ProcessID);
                }
                if Process32NextW(snap, &mut e) == 0 {
                    break;
                }
            }
        }
        CloseHandle(snap);
    }
    map
}

/// End the pseudoconsole hosts (`conhost.exe --headless` / `OpenConsole.exe`) that Termium
/// itself started. Each ConPTY session runs one as a direct child of Termium. If Termium exits
/// while one is still alive, Windows' inbox host can spin at 100% CPU forever with no
/// client and no owner, so on exit they're ended explicitly. Only direct children of this
/// process are touched.
pub fn kill_own_console_hosts() {
    let me = std::process::id();
    let mut targets = vec![];
    // SAFETY: standard Toolhelp snapshot iteration; the entry struct is sized before use.
    unsafe {
        let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snap == INVALID_HANDLE_VALUE {
            return;
        }
        let mut e: PROCESSENTRY32W = std::mem::zeroed();
        e.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
        if Process32FirstW(snap, &mut e) != 0 {
            loop {
                if e.th32ParentProcessID == me && e.th32ProcessID != me {
                    let len = e.szExeFile.iter().position(|&c| c == 0).unwrap_or(e.szExeFile.len());
                    let name = String::from_utf16_lossy(&e.szExeFile[..len]).to_ascii_lowercase();
                    if name == "conhost.exe" || name == "openconsole.exe" {
                        targets.push(e.th32ProcessID);
                    }
                }
                if Process32NextW(snap, &mut e) == 0 {
                    break;
                }
            }
        }
        CloseHandle(snap);
    }
    for pid in targets {
        // SAFETY: only console hosts this process started.
        unsafe {
            let h = OpenProcess(PROCESS_TERMINATE, 0, pid);
            if !h.is_null() {
                TerminateProcess(h, 0);
                CloseHandle(h);
            }
        }
    }
}

pub fn kill_tree(root: u32) {
    let map = children_map();
    let mut order = vec![];
    let mut stack = vec![root];
    let mut seen = std::collections::HashSet::new();
    while let Some(p) = stack.pop() {
        if !seen.insert(p) {
            continue;
        }
        order.push(p);
        if let Some(kids) = map.get(&p) {
            stack.extend(kids.iter().copied());
        }
    }
    // deepest first
    for pid in order.into_iter().rev() {
        // SAFETY: we only terminate processes we found in our own tree.
        unsafe {
            let h = OpenProcess(PROCESS_TERMINATE, 0, pid);
            if !h.is_null() {
                TerminateProcess(h, 1);
                CloseHandle(h);
            }
        }
    }
}
