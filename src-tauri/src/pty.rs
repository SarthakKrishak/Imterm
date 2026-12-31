//! PTY sessions on ConPTY.
//!
//! Hot path design (see PLAN.md §6.2):
//!   reader thread ──bounded chan──▶ emitter thread ──raw Channel──▶ xterm.js
//! * The emitter coalesces output for up to 4 ms / 1 MB → few IPC messages under load.
//! * Output nobody just typed for goes out on a beat all panes share → few frames to draw.
//! * Output is sent as raw bytes (ArrayBuffer in JS), with no JSON or base64 on the hot path.
//! * Flow control: the UI acks bytes after xterm has parsed them. Above the high-water
//!   mark the emitter stops pulling, the bounded channel fills, the reader blocks,
//!   the ConPTY pipe fills and the child process is back-pressured. `cat bigfile`
//!   can never freeze the UI.

use crate::osc::{Meta, OscScanner};
use parking_lot::{Condvar, Mutex};
use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use std::collections::HashMap;
use std::io::Read;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, LazyLock};
use std::thread;
use std::time::{Duration, Instant};
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::{AppHandle, Emitter};

const HIGH_WATER: usize = 4 * 1024 * 1024;
const LOW_WATER: usize = 1024 * 1024;
// Each message over 1 KB costs the webview a script call plus a fetch (Tauri's channel), so under
// load fewer, bigger batches move more bytes per second. Small output never waits for this.
const MAX_BATCH: usize = 1024 * 1024;
const COALESCE: Duration = Duration::from_millis(4);
/// A pane that draws steadily in many small writes sends at most one message per FRAME (half a
/// screen frame) instead of one per write. Typing never gets near that rate, so it never waits.
const FRAME: Duration = Duration::from_millis(8);
/// The same while Termium is minimised. Output is still parsed, for agent detection, but nobody
/// is watching it arrive.
const FRAME_HIDDEN: Duration = Duration::from_millis(200);
/// Messages that may go out back to back before pacing starts (one key's echo can be several).
const BURST: f64 = 6.0;

/// Output nobody just asked for (a working agent's spinner, text and timers) goes out on a beat
/// all panes share, so four agents drawing cost the screen one frame, not four. The pane the user
/// was last in gets every beat, the others every second one.
const BEAT_MS: u64 = 33;
/// For this long after input, a pane's output is never held for the beat: an echo, a menu moving
/// under the arrow keys, a scroll.
const TYPED_MS: u64 = 1000;
/// The pane that last got input.
static LAST_TYPED: AtomicU32 = AtomicU32::new(0);

fn clock_ms() -> u64 {
    static START: LazyLock<Instant> = LazyLock::new(Instant::now);
    START.elapsed().as_millis() as u64
}

/// How long until the next beat. Every pane counts from the same clock.
fn to_beat(now_ms: u64, every: u64) -> Duration {
    Duration::from_millis(every - now_ms % every)
}

/// Paces a pane's messages: a small allowance that refills at one message per `gap`.
struct Pace {
    credit: f64,
    at: Instant,
}

impl Pace {
    fn new(now: Instant) -> Self {
        Self { credit: BURST, at: now }
    }

    /// How long the next message should wait (nothing, unless the allowance is used up).
    fn wait(&mut self, now: Instant, gap: Duration) -> Duration {
        self.refill(now, gap);
        if self.credit >= 1.0 { Duration::ZERO } else { gap.mul_f64(1.0 - self.credit.max(0.0)) }
    }

    fn sent(&mut self, now: Instant, gap: Duration) {
        self.refill(now, gap);
        self.credit = (self.credit - 1.0).max(0.0);
    }

    fn refill(&mut self, now: Instant, gap: Duration) {
        let earned = now.saturating_duration_since(self.at).as_secs_f64() / gap.as_secs_f64();
        self.credit = (self.credit + earned).min(BURST);
        self.at = now;
    }
}
/// A batch this big means output is streaming (a build log, `cat`): worth coalescing.
const STREAMING: usize = 16 * 1024;
const ACK_STALL_RESET: Duration = Duration::from_secs(5);

struct Flow {
    inflight: Mutex<usize>,
    cv: Condvar,
    closed: AtomicBool,
}

impl Flow {
    fn new() -> Self {
        Self { inflight: Mutex::new(0), cv: Condvar::new(), closed: AtomicBool::new(false) }
    }

    /// Blocks while the UI is too far behind. Never deadlocks: if no ack arrives
    /// for a while (e.g. the webview reloaded) we reset and keep going.
    fn wait_room(&self) {
        let mut g = self.inflight.lock();
        if *g <= HIGH_WATER {
            return;
        }
        let start = Instant::now();
        while *g > LOW_WATER && !self.closed.load(Ordering::Relaxed) {
            if start.elapsed() > ACK_STALL_RESET {
                *g = 0;
                break;
            }
            self.cv.wait_for(&mut g, Duration::from_millis(100));
        }
    }

    fn add(&self, n: usize) {
        *self.inflight.lock() += n;
    }

    fn ack(&self, n: usize) {
        let mut g = self.inflight.lock();
        *g = g.saturating_sub(n);
        if *g <= LOW_WATER {
            self.cv.notify_all();
        }
    }
}

struct Pane {
    /// Input for the pane's writer thread. Writing to ConPTY blocks when the child isn't
    /// reading, so it never happens on the thread that called `pty_write` (the UI thread).
    input: mpsc::Sender<Vec<u8>>,
    master: Mutex<Option<Box<dyn MasterPty + Send>>>,
    killer: Mutex<Box<dyn ChildKiller + Send + Sync>>,
    flow: Arc<Flow>,
    pid: Option<u32>,
    job: Option<crate::proctree::PaneJob>,
    /// Bytes of output sent to the UI so far. The UI counts the same bytes as it parses them,
    /// so a phone joining mid-stream (remote.rs) gets the screen plus exactly what came after.
    seq: Arc<AtomicU64>,
    /// When it last got input (`clock_ms`).
    typed: Arc<AtomicU64>,
}

impl Pane {
    /// End the shell *and everything it started* (agents, MCP servers, dev servers…).
    fn kill_tree(&self) {
        crate::proctree::end_pane(self.pid, self.job.as_ref());
        let _ = self.killer.lock().kill();
        self.flow.closed.store(true, Ordering::Relaxed);
        self.flow.cv.notify_all();
    }
}

#[derive(Default, Clone)]
pub struct PtyState {
    panes: Arc<Mutex<HashMap<u32, Arc<Pane>>>>,
    next_id: Arc<AtomicU32>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct MetaEvent {
    pub id: u32,
    pub kind: &'static str,
    pub value: String,
    pub extra: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ExitEvent {
    pub id: u32,
    pub code: Option<u32>,
}

pub struct SpawnArgs {
    pub program: String,
    pub args: Vec<String>,
    pub env: Vec<(String, String)>,
    pub cwd: Option<String>,
    pub cols: u16,
    pub rows: u16,
}

/// Escape sequences come from whatever runs in the pane, so they're rate-limited before
/// they cross into the UI: `cat` of a binary file can hold thousands of BELs, and a
/// hostile program could spam notifications. Repeats of the same title/cwd are dropped,
/// only the last progress report per batch is kept, and a batch carries at most
/// MAX_METAS_PER_BATCH events.
#[derive(Default)]
struct MetaLimiter {
    /// The last title sent: whether it had a spinner, and the text after it.
    title: Option<(bool, String)>,
    cwd: String,
    last_bell: Option<Instant>,
    last_notify: Option<Instant>,
    /// A real prompt cycles A→B→C→D; the same mark again right away is noise.
    last_prompt: Option<(char, Instant)>,
    last_state: Option<(String, Instant)>,
}

const MAX_METAS_PER_BATCH: usize = 32;
const BELL_EVERY: Duration = Duration::from_millis(250);
const NOTIFY_EVERY: Duration = Duration::from_millis(1500);
const REPEAT_WINDOW: Duration = Duration::from_millis(250);

impl MetaLimiter {
    fn filter(&mut self, metas: &mut Vec<Meta>, now: Instant) -> Vec<Meta> {
        let mut out = Vec::new();
        let mut progress = None;
        let recent = |t: Option<Instant>, every: Duration| t.is_some_and(|t| now.duration_since(t) < every);
        for m in metas.drain(..) {
            match &m {
                Meta::Title(t) => {
                    // Agents animate a spinner in their title, up to ten frames a second. The UI
                    // shows that a spinner is there, not its frames.
                    let (spinning, text) = split_spinner(t);
                    if self.title.as_ref().is_some_and(|(s, x)| *s == spinning && x == text) {
                        continue;
                    }
                    self.title = Some((spinning, text.to_string()));
                }
                Meta::Cwd(c) => {
                    if *c == self.cwd {
                        continue;
                    }
                    self.cwd = c.clone();
                }
                Meta::Bell => {
                    if recent(self.last_bell, BELL_EVERY) {
                        continue;
                    }
                    self.last_bell = Some(now);
                }
                Meta::Notify { .. } => {
                    if recent(self.last_notify, NOTIFY_EVERY) {
                        continue;
                    }
                    self.last_notify = Some(now);
                }
                Meta::Progress { .. } => {
                    progress = Some(m);
                    continue;
                }
                Meta::Prompt { mark, .. } => {
                    if self.last_prompt.is_some_and(|(m, t)| m == *mark && now.duration_since(t) < REPEAT_WINDOW) {
                        continue;
                    }
                    self.last_prompt = Some((*mark, now));
                }
                Meta::AgentState { state, .. } => {
                    if self.last_state.as_ref().is_some_and(|(s, t)| s == state && now.duration_since(*t) < REPEAT_WINDOW) {
                        continue;
                    }
                    self.last_state = Some((state.clone(), now));
                }
            }
            if out.len() < MAX_METAS_PER_BATCH {
                out.push(m);
                continue;
            }
            // Full: the newest of a kind replaces the last one, so the UI never ends on an old
            // title or folder.
            let kind = std::mem::discriminant(&m);
            match out.iter().rposition(|x| std::mem::discriminant(x) == kind) {
                Some(i) => out[i] = m,
                None => out.push(m),
            }
        }
        out.extend(progress);
        out
    }
}

/// A title's braille spinner frame (if it starts with one) and the rest. Matches the UI's own
/// reading of titles (isSpinnerTitle and cleanTitle in src/lib/util.ts).
fn split_spinner(t: &str) -> (bool, &str) {
    let braille = |c: char| ('\u{2800}'..='\u{28ff}').contains(&c);
    if !t.trim_start().starts_with(braille) {
        return (false, t);
    }
    (true, t.trim_start_matches(|c: char| c.is_whitespace() || braille(c)))
}

fn meta_to_event(id: u32, m: Meta) -> MetaEvent {
    let (kind, value, extra) = match m {
        Meta::Title(t) => ("title", t, String::new()),
        Meta::Cwd(c) => ("cwd", c, String::new()),
        Meta::Notify { title, body } => ("notify", title, body),
        Meta::Progress { state, value } => ("progress", state.to_string(), value.to_string()),
        Meta::AgentState { state, app } => ("agentState", state, app),
        Meta::Prompt { mark, exit } => ("prompt", mark.to_string(), exit.map(|e| e.to_string()).unwrap_or_default()),
        Meta::Bell => ("bell", String::new(), String::new()),
    };
    MetaEvent { id, kind, value, extra }
}

impl PtyState {
    pub fn spawn(&self, app: AppHandle, a: SpawnArgs, on_data: Channel<InvokeResponseBody>) -> Result<u32, String> {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed) + 1;
        let size = PtySize { rows: a.rows.max(2), cols: a.cols.max(10), pixel_width: 0, pixel_height: 0 };
        let pair = native_pty_system().openpty(size).map_err(|e| format!("openpty failed: {e}"))?;

        let mut cmd = CommandBuilder::new(&a.program);
        cmd.args(&a.args);
        if let Some(path) = a.cwd.as_deref() { crate::code::local_path(path)?; }
        let cwd = a
            .cwd
            .clone()
            .filter(|c| std::path::Path::new(c).is_dir())
            .or_else(|| dirs::home_dir().map(|h| h.to_string_lossy().into_owned()));
        if let Some(c) = &cwd {
            cmd.cwd(c);
        }
        // Fresh environment from the registry, minus markers inherited from whatever
        // launched Termium (see winenv.rs). This is what keeps colours on in agents.
        let (fresh, inherited_junk) = crate::winenv::fresh_env();
        for k in &inherited_junk {
            cmd.env_remove(k);
        }
        for (k, v) in &fresh {
            cmd.env(k, v);
        }
        cmd.env("TERM", "xterm-256color");
        cmd.env("COLORTERM", "truecolor");
        cmd.env("TERM_PROGRAM", "Termium");
        cmd.env("TERM_PROGRAM_VERSION", env!("CARGO_PKG_VERSION"));
        cmd.env("TERMIUM", "1");
        cmd.env("TERMIUM_PANE_ID", id.to_string());
        for (k, v) in &a.env {
            cmd.env(k, v);
        }

        let mut child = pair.slave.spawn_command(cmd).map_err(|e| format!("failed to start {}: {e}", a.program))?;
        drop(pair.slave);
        let pid = child.process_id();
        let job = crate::proctree::PaneJob::attach(child.as_ref());

        let reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
        let mut writer = pair.master.take_writer().map_err(|e| e.to_string())?;
        let killer = child.clone_killer();
        let flow = Arc::new(Flow::new());
        let seq = Arc::new(AtomicU64::new(0));
        // Starting up counts as input: the first prompt is never held back.
        let typed = Arc::new(AtomicU64::new(clock_ms()));

        // ── writer ── (ends when the pane is dropped and its Sender with it)
        let (input, input_rx) = mpsc::channel::<Vec<u8>>();
        thread::Builder::new()
            .name(format!("pty-write-{id}"))
            .spawn(move || {
                use std::io::Write;
                while let Ok(mut data) = input_rx.recv() {
                    // Keystrokes arrive one by one: send whatever has queued up in one write.
                    while let Ok(more) = input_rx.try_recv() {
                        data.extend_from_slice(&more);
                    }
                    if writer.write_all(&data).and_then(|_| writer.flush()).is_err() {
                        break;
                    }
                }
            })
            .map_err(|e| e.to_string())?;

        let pane = Arc::new(Pane {
            input,
            master: Mutex::new(Some(pair.master)),
            killer: Mutex::new(killer),
            flow: flow.clone(),
            pid,
            job,
            seq: seq.clone(),
            typed: typed.clone(),
        });
        self.panes.lock().insert(id, pane.clone());

        // Bounded: when the emitter is back-pressured, the reader blocks too.
        let (tx, rx) = mpsc::sync_channel::<Vec<u8>>(32);
        let exit_code: Arc<Mutex<Option<u32>>> = Arc::new(Mutex::new(None));

        // ── reader ──
        thread::Builder::new()
            .name(format!("pty-read-{id}"))
            .spawn(move || {
                let mut reader = reader;
                let mut buf = vec![0u8; 64 * 1024];
                let mut ui_gone = false;
                loop {
                    match reader.read(&mut buf) {
                        Ok(0) => break,
                        Ok(n) => {
                            // Once the UI side is gone, keep reading (and discarding) until
                            // EOF: ConPTY must have its output drained while the session
                            // closes, or its host can hang or spin.
                            if !ui_gone && tx.send(buf[..n].to_vec()).is_err() {
                                ui_gone = true;
                            }
                        }
                        Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                        Err(_) => break,
                    }
                }
            })
            .map_err(|e| e.to_string())?;

        // ── emitter ──
        {
            let app = app.clone();
            let flow = flow.clone();
            let exit_code = exit_code.clone();
            let panes = self.panes.clone();
            thread::Builder::new()
                .name(format!("pty-emit-{id}"))
                .spawn(move || {
                    let mut scanner = OscScanner::default();
                    let mut metas = Vec::new();
                    let mut limit = MetaLimiter::default();
                    let mut pace = Pace::new(Instant::now());
                    'outer: loop {
                        let mut batch = match rx.recv() {
                            Ok(b) => b,
                            Err(_) => break,
                        };
                        let mut disconnected = false;
                        // Take whatever else is already waiting, without waiting.
                        while batch.len() < MAX_BATCH {
                            match rx.try_recv() {
                                Ok(more) => batch.extend_from_slice(&more),
                                Err(mpsc::TryRecvError::Empty) => break,
                                Err(mpsc::TryRecvError::Disconnected) => {
                                    disconnected = true;
                                    break;
                                }
                            }
                        }
                        // Small output (a keystroke's echo, a prompt) goes out at once: waiting
                        // to batch it is pure typing latency. Only steady drawing is paced, and
                        // big reads wait up to COALESCE for more.
                        let now = Instant::now();
                        let streaming = batch.len() >= STREAMING;
                        let hidden = crate::memory::hidden();
                        let gap = if hidden { FRAME_HIDDEN } else { FRAME };
                        let clock = clock_ms();
                        let typed = clock.saturating_sub(typed.load(Ordering::Relaxed)) < TYPED_MS;
                        let on_beat = !streaming && (hidden || !typed);
                        let wait = if on_beat {
                            let beats = if LAST_TYPED.load(Ordering::Relaxed) == id { 1 } else { 2 };
                            to_beat(clock, if hidden { FRAME_HIDDEN.as_millis() as u64 } else { BEAT_MS * beats })
                        } else {
                            pace.wait(now, gap)
                        };
                        let deadline = now + if streaming { wait.max(COALESCE) } else { wait };
                        while batch.len() < MAX_BATCH && !disconnected {
                            let now = Instant::now();
                            // A flood that starts while waiting for the beat doesn't wait for it.
                            if now >= deadline || (on_beat && !hidden && batch.len() >= STREAMING) {
                                break;
                            }
                            match rx.recv_timeout(deadline - now) {
                                Ok(more) => batch.extend_from_slice(&more),
                                Err(mpsc::RecvTimeoutError::Timeout) => break,
                                Err(mpsc::RecvTimeoutError::Disconnected) => {
                                    disconnected = true;
                                    break;
                                }
                            }
                        }

                        scanner.feed(&batch, &mut metas);
                        for m in limit.filter(&mut metas, Instant::now()) {
                            let _ = app.emit("pane-meta", meta_to_event(id, m));
                        }

                        // Counted before the phone check (see remote::output for why the order
                        // matters). With no phone watching, this is one atomic add and one load.
                        let at = seq.fetch_add(batch.len() as u64, Ordering::SeqCst);
                        crate::remote::output(id, at, &batch);

                        flow.wait_room();
                        flow.add(batch.len());
                        pace.sent(Instant::now(), gap);
                        if on_data.send(InvokeResponseBody::Raw(batch)).is_err() {
                            // The UI that owned this pane is gone (window reloaded or closed):
                            // don't leave the shell and its children running invisibly.
                            if let Some(p) = panes.lock().get(&id).cloned() {
                                p.kill_tree();
                            }
                            break 'outer;
                        }
                        if disconnected {
                            break;
                        }
                    }
                    // Give the waiter a moment to record the exit code.
                    for _ in 0..20 {
                        if exit_code.lock().is_some() {
                            break;
                        }
                        thread::sleep(Duration::from_millis(10));
                    }
                    let code = *exit_code.lock();
                    let _ = app.emit("pane-exit", ExitEvent { id, code });
                    panes.lock().remove(&id);
                })
                .map_err(|e| e.to_string())?;
        }

        // ── waiter ──
        {
            let pane = pane.clone();
            thread::Builder::new()
                .name(format!("pty-wait-{id}"))
                .spawn(move || {
                    let code = child.wait().ok().map(|s| s.exit_code());
                    *exit_code.lock() = code;
                    pane.flow.closed.store(true, Ordering::Relaxed);
                    pane.flow.cv.notify_all();
                    // Closing the pseudoconsole lets the reader drain and hit EOF.
                    let master = pane.master.lock().take();
                    drop(master);
                })
                .map_err(|e| e.to_string())?;
        }

        Ok(id)
    }

    fn get(&self, id: u32) -> Result<Arc<Pane>, String> {
        self.panes.lock().get(&id).cloned().ok_or_else(|| format!("pane {id} not found"))
    }

    pub fn write(&self, id: u32, data: &[u8]) -> Result<(), String> {
        let p = self.get(id)?;
        p.typed.store(clock_ms(), Ordering::Relaxed);
        LAST_TYPED.store(id, Ordering::Relaxed);
        p.input.send(data.to_vec()).map_err(|_| format!("pane {id} has closed"))
    }

    pub fn resize(&self, id: u32, cols: u16, rows: u16) -> Result<(), String> {
        let p = self.get(id)?;
        let g = p.master.lock();
        if let Some(m) = g.as_ref() {
            m.resize(PtySize { rows: rows.max(2), cols: cols.max(10), pixel_width: 0, pixel_height: 0 })
                .map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    /// Output bytes sent to the UI so far (see `Pane::seq`).
    pub fn seq(&self, id: u32) -> Option<u64> {
        self.panes.lock().get(&id).map(|p| p.seq.load(Ordering::SeqCst))
    }

    pub fn ack(&self, id: u32, bytes: usize) {
        if let Ok(p) = self.get(id) {
            p.flow.ack(bytes);
        }
    }

    pub fn kill(&self, id: u32) -> Result<(), String> {
        if let Ok(p) = self.get(id) {
            p.kill_tree();
        }
        Ok(())
    }

    /// (pty id, shell pid) for every live pane.
    pub fn pane_pids(&self) -> Vec<(u32, u32)> {
        self.panes.lock().iter().filter_map(|(&id, p)| p.pid.map(|pid| (id, pid))).collect()
    }

    pub fn usage_pids(&self) -> Vec<(u32, u32)> {
        let panes = self.panes.lock().iter().map(|(&id, p)| (id, p.clone())).collect::<Vec<_>>();
        let mut result = Vec::new();
        for (id, pane) in panes {
            if let Some(pid) = pane.pid { result.push((id, pid)); }
            if let Some(job) = &pane.job {
                result.extend(job.members().into_iter().map(|pid| (id, pid)));
            }
        }
        result
    }

    pub fn kill_all(&self) {
        let panes: Vec<_> = self.panes.lock().values().cloned().collect();
        for p in panes {
            p.kill_tree();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn limiter_drops_floods() {
        let mut l = MetaLimiter::default();
        let t0 = Instant::now();
        let mut v: Vec<Meta> = (0..5000).map(|_| Meta::Bell).collect();
        v.push(Meta::Title("a".into()));
        v.push(Meta::Title("a".into()));
        v.extend((0..100).map(|i| Meta::Progress { state: 1, value: i }));
        v.extend((0..50).map(|_| Meta::Notify { title: "x".into(), body: "y".into() }));
        let out = l.filter(&mut v, t0);
        assert!(v.is_empty());
        assert_eq!(out.iter().filter(|m| matches!(m, Meta::Bell)).count(), 1);
        assert_eq!(out.iter().filter(|m| matches!(m, Meta::Title(_))).count(), 1);
        assert_eq!(out.iter().filter(|m| matches!(m, Meta::Notify { .. })).count(), 1);
        assert_eq!(out.last(), Some(&Meta::Progress { state: 1, value: 99 }));
        // Same title in a later batch is still a repeat; a bell after the interval passes.
        let mut v = vec![Meta::Title("a".into()), Meta::Bell];
        let out = l.filter(&mut v, t0 + Duration::from_secs(1));
        assert_eq!(out, vec![Meta::Bell]);
        // A burst of the same prompt mark collapses; a real A→B→C→D cycle passes untouched.
        let mut v: Vec<Meta> = (0..1000).map(|_| Meta::Prompt { mark: 'C', exit: None }).collect();
        assert_eq!(l.filter(&mut v, t0).len(), 1);
        let mut v: Vec<Meta> = ['D', 'A', 'B', 'C'].iter().map(|&mark| Meta::Prompt { mark, exit: None }).collect();
        assert_eq!(l.filter(&mut v, t0 + Duration::from_secs(1)).len(), 4);
        // Anything else is still capped per batch.
        let mut v: Vec<Meta> = (0..1000).map(|i| Meta::Title(format!("t{i}"))).collect();
        assert_eq!(l.filter(&mut v, t0).len(), MAX_METAS_PER_BATCH);
    }

    #[test]
    fn a_flood_still_ends_on_the_last_title_and_folder() {
        let mut l = MetaLimiter::default();
        let mut v: Vec<Meta> = (0..200).map(|i| Meta::Title(format!("t{i}"))).collect();
        v.extend((0..200).map(|i| Meta::Cwd(format!("d{i}"))));
        let out = l.filter(&mut v, Instant::now());
        assert!(out.contains(&Meta::Title("t199".into())), "the UI would keep an old title");
        assert!(out.contains(&Meta::Cwd("d199".into())), "the UI would keep an old folder");
        assert!(out.len() <= MAX_METAS_PER_BATCH + 1);
    }

    #[test]
    fn spinner_frames_in_a_title_are_sent_once() {
        let mut l = MetaLimiter::default();
        let mut send = |t: &str| l.filter(&mut vec![Meta::Title(t.into())], Instant::now()).len();
        assert_eq!(send("⠋ Fix login"), 1);
        assert_eq!(send("⠙ Fix login"), 0, "the next frame of the same spinner");
        assert_eq!(send("⠹ Fix signup"), 1, "a new task");
        assert_eq!(send("✳ Fix signup"), 1, "the spinner stopped");
        assert_eq!(send("✳ Fix signup"), 0);
        assert_eq!(send("⠋ Fix signup"), 1, "and started again");
    }

    #[test]
    fn panes_share_one_beat() {
        // Four agents writing at their own moments all wait for the same one.
        for t in [100, 101, 117, 131] {
            assert_eq!(t + to_beat(t, 66).as_millis() as u64, 132);
        }
        // Every second beat is also a beat of the pane the user is in.
        assert_eq!((132 + to_beat(132, 66).as_millis() as u64) % BEAT_MS, 0);
        assert_eq!(to_beat(131, BEAT_MS), Duration::from_millis(1));
    }

    #[test]
    fn typing_is_never_paced_and_steady_drawing_is() {
        let t0 = Instant::now();
        let mut p = Pace::new(t0);
        // Fast typing: 15 keys a second, each echoed in 4 pieces a millisecond apart.
        for key in 0..60u64 {
            for piece in 0..4u64 {
                let now = t0 + Duration::from_millis(key * 66 + piece);
                assert_eq!(p.wait(now, FRAME), Duration::ZERO, "key {key} piece {piece} waited");
                p.sent(now, FRAME);
            }
        }
        // A program that writes 1,000 times a second for a second.
        let mut now = t0 + Duration::from_secs(10);
        let end = now + Duration::from_secs(1);
        let mut messages = 0;
        while now < end {
            now += p.wait(now, FRAME);
            p.sent(now, FRAME);
            messages += 1;
            now += Duration::from_millis(1);
        }
        assert!((100..=135).contains(&messages), "{messages} messages");
    }
}
