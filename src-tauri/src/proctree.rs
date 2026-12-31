//! End everything a pane started (like `taskkill /T /F`), children first, when the pane closes
//! or Termium quits, so agents' helpers (MCP servers, dev servers, background services) don't
//! survive as orphans. A program that detached and has a window of its own (VS Code opened with
//! `code .`, a browser a dev server opened) isn't a helper: it keeps running, with your work in it.

use std::collections::{HashMap, HashSet};
use windows_sys::Win32::Foundation::{CloseHandle, FILETIME, HWND, INVALID_HANDLE_VALUE, LPARAM};
use windows_sys::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
};
use windows_sys::Win32::System::Threading::{
    GetProcessTimes, OpenProcess, TerminateProcess, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_TERMINATE,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{EnumWindows, GetClassNameW, GetWindowThreadProcessId, IsWindowVisible};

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

    fn terminate(&self) {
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

/// Every process's parent, by id.
fn parents() -> HashMap<u32, u32> {
    let mut map = HashMap::new();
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
                    map.insert(e.th32ProcessID, e.th32ParentProcessID);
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

/// When a process started (100 ns units).
fn created(pid: u32) -> Option<u64> {
    // SAFETY: the handle is checked and closed; out-params are plain structs.
    unsafe {
        let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if h.is_null() {
            return None;
        }
        let z = FILETIME { dwLowDateTime: 0, dwHighDateTime: 0 };
        let (mut c, mut x, mut k, mut u) = (z, z, z, z);
        let ok = GetProcessTimes(h, &mut c, &mut x, &mut k, &mut u) != 0;
        CloseHandle(h);
        ok.then_some(((c.dwHighDateTime as u64) << 32) | c.dwLowDateTime as u64)
    }
}

/// Processes with a window on screen. The hidden window behind each terminal doesn't count.
fn on_screen() -> HashSet<u32> {
    unsafe extern "system" fn each(hwnd: HWND, out: LPARAM) -> i32 {
        // SAFETY: `out` is the set below, alive for the whole enumeration.
        unsafe {
            if IsWindowVisible(hwnd) != 0 {
                let mut class = [0u16; 64];
                let n = GetClassNameW(hwnd, class.as_mut_ptr(), class.len() as i32).max(0) as usize;
                let mut pid = 0;
                GetWindowThreadProcessId(hwnd, &mut pid);
                if pid != 0 && String::from_utf16_lossy(&class[..n]) != "PseudoConsoleWindow" {
                    (*(out as *mut HashSet<u32>)).insert(pid);
                }
            }
        }
        1
    }
    let mut pids = HashSet::new();
    // SAFETY: the callback only runs during this call.
    unsafe { EnumWindows(Some(each), &mut pids as *mut _ as LPARAM) };
    pids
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

/// What to end when a pane closes, deepest first, and whether anything in its job is left alone.
///
/// Windows reuses process ids, and a process keeps the id of a parent that is long gone. So a
/// parent only counts if it is older than the child: otherwise an unrelated program whose dead
/// parent once had the shell's id would be ended with the pane.
fn plan(
    root: Option<u32>,
    members: &[u32],
    parents: &HashMap<u32, u32>,
    created: impl Fn(u32) -> Option<u64>,
    on_screen: &HashSet<u32>,
) -> (Vec<u32>, bool) {
    let is_child = |child: u32, parent: u32| matches!((created(child), created(parent)), (Some(c), Some(p)) if c >= p);
    let mut kids: HashMap<u32, Vec<u32>> = HashMap::new();
    for (&pid, &parent) in parents {
        kids.entry(parent).or_default().push(pid);
    }
    let mut end = vec![];
    let mut seen = HashSet::new();
    let mut stack: Vec<u32> = root.into_iter().collect();
    while let Some(p) = stack.pop() {
        if seen.insert(p) {
            end.push(p);
            stack.extend(kids.get(&p).into_iter().flatten().copied().filter(|&k| is_child(k, p)));
        }
    }
    end.reverse();

    // Started in the pane, but the process that started them has exited: helpers, or programs
    // with a window of their own. A program's own helpers stay with it.
    let detached: HashSet<u32> = members.iter().copied().filter(|p| !seen.contains(p)).collect();
    let top = |mut pid: u32| {
        while let Some(&up) = parents.get(&pid).filter(|up| detached.contains(up) && is_child(pid, **up)) {
            pid = up;
        }
        pid
    };
    let kept: HashSet<u32> = detached.iter().filter(|p| on_screen.contains(p)).map(|&p| top(p)).collect();
    end.extend(detached.iter().copied().filter(|&p| !kept.contains(&top(p))));
    (end, !kept.is_empty())
}

/// End a pane's shell and everything it started, apart from programs with their own window that
/// had already detached from it.
pub fn end_pane(root: Option<u32>, job: Option<&PaneJob>) {
    // A second look catches what was starting during the first.
    for _ in 0..2 {
        let members = job.map(PaneJob::members).unwrap_or_default();
        let (end, kept) = plan(root, &members, &parents(), created, &on_screen());
        for pid in end {
            // SAFETY: only processes found in this pane's own tree or job.
            unsafe {
                let h = OpenProcess(PROCESS_TERMINATE, 0, pid);
                if !h.is_null() {
                    TerminateProcess(h, 1);
                    CloseHandle(h);
                }
            }
        }
        if !kept {
            if let Some(job) = job {
                job.terminate();
            }
            return;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(root: u32, members: &[u32], tree: &[(u32, u32, u64)], windows: &[u32]) -> (Vec<u32>, bool) {
        let parents = tree.iter().map(|&(pid, parent, _)| (pid, parent)).collect();
        let times: HashMap<u32, u64> = tree.iter().map(|&(pid, _, at)| (pid, at)).collect();
        let (mut end, kept) = plan(Some(root), members, &parents, |p| times.get(&p).copied(), &windows.iter().copied().collect());
        end.sort();
        (end, kept)
    }

    #[test]
    fn a_reused_process_id_never_ends_a_stranger() {
        // 50 started long before the shell (10): its real parent had the id the shell has now.
        let tree = [(10, 1, 1000), (11, 10, 1001), (12, 11, 1002), (50, 10, 5), (51, 50, 1003)];
        assert_eq!(run(10, &[10, 11, 12], &tree, &[50]).0, [10, 11, 12]);
    }

    #[test]
    fn detached_helpers_end_and_detached_windows_stay() {
        // 20 is an orphaned dev server with a child; 30 is an editor whose launcher (29) is gone,
        // with a helper of its own; 40 is a window still attached to the shell.
        let tree = [(10, 1, 100), (20, 19, 110), (21, 20, 111), (30, 29, 120), (31, 30, 121), (40, 10, 130)];
        let members = [10, 20, 21, 30, 31, 40];
        assert_eq!(run(10, &members, &tree, &[30, 40]), (vec![10, 20, 21, 40], true));
        assert_eq!(run(10, &members, &tree, &[]), (vec![10, 20, 21, 30, 31, 40], false));
    }

    /// With real processes; opens a window off screen: cargo test proctree -- --ignored
    #[test]
    #[ignore]
    fn closing_a_pane_keeps_an_open_program() {
        use std::os::windows::process::CommandExt;
        let form = "Add-Type -AssemblyName System.Windows.Forms; $f = New-Object Windows.Forms.Form; $f.StartPosition = 'Manual'; $f.Left = -9000; $f.ShowInTaskbar = $false; $f.ShowDialog()";
        let mut c = std::process::Command::new("cmd.exe");
        c.creation_flags(0x0800_0000) // no window; each program starts through a launcher that exits, as `code .` does
            .raw_arg(format!("/d /c \"ping -n 2 127.0.0.1 >nul & cmd /d /c start /b powershell -NoProfile -Command \"{form}\" & cmd /d /c start /b ping -n 90 127.0.0.1 & ping -n 90 127.0.0.1 >nul\""))
            .stdout(std::process::Stdio::null());
        let mut child = c.spawn().unwrap();
        let job = PaneJob::attach(&child).expect("a job");
        let mut program = None;
        for _ in 0..150 {
            std::thread::sleep(std::time::Duration::from_millis(100));
            let windows = on_screen();
            program = job.members().into_iter().find(|p| windows.contains(p));
            if program.is_some() { break; }
        }
        let program = program.expect("the window opened");
        let before = job.members();
        assert!(before.len() >= 2, "the background program runs too: {before:?}");
        end_pane(Some(child.id()), Some(&job));
        let _ = child.wait();
        std::thread::sleep(std::time::Duration::from_millis(300));
        let after = job.members();
        job.terminate();
        assert!(after.contains(&program), "the open program was closed with the pane");
        assert!(after.len() < before.len(), "the background program survived: {after:?}");
    }
}
