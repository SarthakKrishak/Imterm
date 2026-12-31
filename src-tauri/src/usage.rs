//! Resource usage of Termium and everything it runs, for the usage dashboard.
//!
//! One call = one Toolhelp snapshot plus a couple of cheap queries per process in
//! Termium's tree. CPU is the change in process time since the previous call, as a
//! percentage of the whole machine (all cores), the way Task Manager shows it.
//! Memory is private bytes (commit), so shared DLL pages aren't counted twice.

use parking_lot::Mutex;
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::time::Instant;
use windows_sys::Win32::Foundation::{CloseHandle, FILETIME, INVALID_HANDLE_VALUE};
use windows_sys::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
};
use windows_sys::Win32::System::ProcessStatus::{GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS, PROCESS_MEMORY_COUNTERS_EX};
use windows_sys::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
use windows_sys::Win32::System::Threading::{GetProcessTimes, GetSystemTimes, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Proc {
    pub pid: u32,
    pub name: String,
    pub cpu: f64,
    pub mem: u64,
    pub threads: u32,
    /// Which pane's tree it belongs to, if any.
    pub pty_id: Option<u32>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Group {
    /// "app" (termium.exe and helpers), "ui" (WebView2), "hosts" (ConPTY hosts) or "pane"
    pub kind: &'static str,
    pub pty_id: Option<u32>,
    pub cpu: f64,
    pub mem: u64,
    pub procs: u32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    pub cpu_count: u32,
    /// Whole machine, 0–100.
    pub system_cpu: f64,
    pub system_mem_used: u64,
    pub system_mem_total: u64,
    /// Termium and everything it started, 0–100 of the whole machine.
    pub termium_cpu: f64,
    pub termium_mem: u64,
    pub procs: u32,
    pub threads: u32,
    pub groups: Vec<Group>,
    /// Busiest processes first.
    pub top: Vec<Proc>,
}

struct Prev {
    at: Instant,
    /// pid → (creation time, kernel + user time), both in 100 ns units
    times: HashMap<u32, (u64, u64)>,
    sys: Option<(u64, u64)>, // (busy, total)
}

static PREV: Mutex<Option<Prev>> = Mutex::new(None);

fn ft(f: &FILETIME) -> u64 {
    ((f.dwHighDateTime as u64) << 32) | f.dwLowDateTime as u64
}

struct Entry {
    pid: u32,
    parent: u32,
    name: String,
    threads: u32,
}

fn snapshot() -> Vec<Entry> {
    let mut out = vec![];
    // SAFETY: standard Toolhelp iteration; the entry struct is sized before use.
    unsafe {
        let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snap == INVALID_HANDLE_VALUE {
            return out;
        }
        let mut e: PROCESSENTRY32W = std::mem::zeroed();
        e.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
        if Process32FirstW(snap, &mut e) != 0 {
            loop {
                let len = e.szExeFile.iter().position(|&c| c == 0).unwrap_or(e.szExeFile.len());
                out.push(Entry {
                    pid: e.th32ProcessID,
                    parent: e.th32ParentProcessID,
                    name: String::from_utf16_lossy(&e.szExeFile[..len]),
                    threads: e.cntThreads,
                });
                if Process32NextW(snap, &mut e) == 0 {
                    break;
                }
            }
        }
        CloseHandle(snap);
    }
    out
}

/// (creation time, cpu time, private bytes) for one process.
fn query(pid: u32) -> Option<(u64, u64, u64)> {
    // SAFETY: the handle is checked and closed; out-params are sized structs.
    unsafe {
        let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if h.is_null() {
            return None;
        }
        let z = FILETIME { dwLowDateTime: 0, dwHighDateTime: 0 };
        let (mut c, mut x, mut k, mut u) = (z, z, z, z);
        let times = GetProcessTimes(h, &mut c, &mut x, &mut k, &mut u) != 0;
        let mut m: PROCESS_MEMORY_COUNTERS_EX = std::mem::zeroed();
        m.cb = std::mem::size_of::<PROCESS_MEMORY_COUNTERS_EX>() as u32;
        let mem = GetProcessMemoryInfo(h, &mut m as *mut _ as *mut PROCESS_MEMORY_COUNTERS, m.cb) != 0;
        CloseHandle(h);
        times.then(|| (ft(&c), ft(&k) + ft(&u), if mem { m.PrivateUsage as u64 } else { 0 }))
    }
}

fn system_times() -> Option<(u64, u64)> {
    let z = FILETIME { dwLowDateTime: 0, dwHighDateTime: 0 };
    let (mut idle, mut kernel, mut user) = (z, z, z);
    // SAFETY: plain out-params.
    let ok = unsafe { GetSystemTimes(&mut idle, &mut kernel, &mut user) } != 0;
    // Kernel time includes idle time.
    ok.then(|| {
        let total = ft(&kernel) + ft(&user);
        (total - ft(&idle), total)
    })
}

fn system_memory() -> (u64, u64) {
    // SAFETY: sized struct.
    unsafe {
        let mut m: MEMORYSTATUSEX = std::mem::zeroed();
        m.dwLength = std::mem::size_of::<MEMORYSTATUSEX>() as u32;
        if GlobalMemoryStatusEx(&mut m) == 0 {
            return (0, 0);
        }
        (m.ullTotalPhys - m.ullAvailPhys, m.ullTotalPhys)
    }
}

/// `panes`: (pty id, shell pid) for every live pane.
pub fn sample(panes: &[(u32, u32)]) -> Usage {
    let now = Instant::now();
    let cpus = std::thread::available_parallelism().map(|n| n.get() as u32).unwrap_or(1);
    let me = std::process::id();
    let all = snapshot();

    // Termium's whole tree, and which pane each process belongs to.
    let mut kids: HashMap<u32, Vec<usize>> = HashMap::new();
    for (i, e) in all.iter().enumerate() {
        if e.pid != e.parent {
            kids.entry(e.parent).or_default().push(i);
        }
    }
    let pane_of: HashMap<u32, u32> = panes.iter().map(|&(id, pid)| (pid, id)).collect();
    let mut tree: Vec<(usize, Option<u32>)> = vec![];
    let mut seen = HashSet::new();
    let mut stack: Vec<(u32, Option<u32>)> = vec![(me, None)];
    if let Some(i) = all.iter().position(|e| e.pid == me) {
        tree.push((i, None));
        seen.insert(me);
    }
    let mut read: HashMap<u32, (u64, u64, u64)> = HashMap::new();
    read.extend(query(me).map(|q| (me, q)));
    while let Some((pid, pane)) = stack.pop() {
        let Some(&(parent_at, ..)) = read.get(&pid) else { continue };
        for &i in kids.get(&pid).map(|v| v.as_slice()).unwrap_or(&[]) {
            let child = all[i].pid;
            if seen.contains(&child) {
                continue;
            }
            // Ids are reused: something older than its "parent" belongs to another program.
            match query(child) {
                Some(q) if q.0 >= parent_at => read.insert(child, q),
                _ => continue,
            };
            seen.insert(child);
            let pane = pane.or_else(|| pane_of.get(&child).copied());
            tree.push((i, pane));
            stack.push((child, pane));
        }
    }

    // Include job members whose original parent has already exited.
    for (i, process) in all.iter().enumerate() {
        if let Some(&pane) = pane_of.get(&process.pid) {
            if seen.insert(process.pid) { tree.push((i, Some(pane))); }
        }
    }
    let mut prev = PREV.lock();
    let elapsed = prev.as_ref().map(|p| now.duration_since(p.at).as_secs_f64()).unwrap_or(0.0);
    let budget = elapsed * 10_000_000.0 * cpus as f64; // 100 ns units of all cores
    let mut times = HashMap::new();
    let mut procs = vec![];
    for &(i, pane) in &tree {
        let e = &all[i];
        let Some((created, cpu_time, mem)) = read.get(&e.pid).copied().or_else(|| query(e.pid)) else { continue };
        times.insert(e.pid, (created, cpu_time));
        let cpu = match prev.as_ref().and_then(|p| p.times.get(&e.pid)) {
            // Same process (pids get reused) seen last time: the change is this interval's work.
            Some(&(c0, t0)) if c0 == created && budget > 0.0 => (cpu_time.saturating_sub(t0) as f64 / budget * 100.0).min(100.0),
            _ => 0.0,
        };
        procs.push(Proc { pid: e.pid, name: e.name.clone(), cpu, mem, threads: e.threads, pty_id: pane });
    }

    let sys = system_times();
    let system_cpu = match (prev.as_ref().and_then(|p| p.sys), sys) {
        (Some((b0, t0)), Some((b1, t1))) if t1 > t0 => (b1.saturating_sub(b0) as f64 / (t1 - t0) as f64 * 100.0).clamp(0.0, 100.0),
        _ => 0.0,
    };
    *prev = Some(Prev { at: now, times, sys });
    drop(prev);

    let kind_of = |p: &Proc| -> &'static str {
        if p.pty_id.is_some() {
            return "pane";
        }
        match p.name.to_ascii_lowercase().as_str() {
            "msedgewebview2.exe" => "ui",
            "conhost.exe" | "openconsole.exe" => "hosts",
            _ => "app",
        }
    };
    let mut groups: Vec<Group> = vec![];
    for p in &procs {
        let kind = kind_of(p);
        match groups.iter_mut().find(|g| g.kind == kind && g.pty_id == p.pty_id) {
            Some(g) => {
                g.cpu += p.cpu;
                g.mem += p.mem;
                g.procs += 1;
            }
            None => groups.push(Group { kind, pty_id: p.pty_id, cpu: p.cpu, mem: p.mem, procs: 1 }),
        }
    }
    groups.sort_by_key(|g| std::cmp::Reverse(g.mem));

    let (used, total) = system_memory();
    let termium_cpu = procs.iter().map(|p| p.cpu).sum::<f64>().min(100.0);
    let termium_mem = procs.iter().map(|p| p.mem).sum();
    let threads = procs.iter().map(|p| p.threads).sum();
    let count = procs.len() as u32;
    procs.sort_by(|a, b| b.cpu.partial_cmp(&a.cpu).unwrap_or(std::cmp::Ordering::Equal).then(b.mem.cmp(&a.mem)));
    procs.truncate(12);
    Usage { cpu_count: cpus, system_cpu, system_mem_used: used, system_mem_total: total, termium_cpu, termium_mem, procs: count, threads, groups, top: procs }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn samples_own_process() {
        let first = sample(&[]);
        assert!(first.procs >= 1, "termium's own process is always in the tree");
        assert!(first.termium_mem > 0 && first.system_mem_total > first.termium_mem);
        // Burn a little CPU so the second sample has something to measure.
        let t = Instant::now();
        let mut x = 0u64;
        while t.elapsed().as_millis() < 120 {
            x = x.wrapping_mul(6364136223846793005).wrapping_add(1);
        }
        std::hint::black_box(x);
        let second = sample(&[]);
        assert!(second.termium_cpu > 0.0, "busy loop shows up as CPU");
        assert!(second.system_cpu >= 0.0 && second.system_cpu <= 100.0);
        assert!(second.groups.iter().any(|g| g.kind == "app"));
    }
}
