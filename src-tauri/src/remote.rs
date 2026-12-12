//! Remote control from a phone.
//!
//! Off until the user turns it on (Settings → Remote). Then a small HTTP + WebSocket server
//! listens on this PC's network. It serves the phone client (a separate Vite build in
//! dist/remote, embedded in the app like the main UI) and, over one WebSocket per phone,
//! streams the live screen of the terminal the phone has open and takes its keystrokes.
//!
//! Security. Anyone who can reach the port could otherwise type into your shells, so:
//! * Every WebSocket frame is sealed with NaCl secretbox (XSalsa20-Poly1305) under a 256-bit
//!   key kept in Windows Credential Manager. It reaches the phone only inside the QR code, in
//!   the URL's #fragment, which browsers never send over the network. Nothing on the wire
//!   (keystrokes, screens, the key itself) can be read, forged or replayed: each nonce is this
//!   connection's random id, the direction, and a counter.
//! * The phone's first sealed frame is its hello. A connection that can't produce one within
//!   AUTH_TIMEOUT is dropped; a wrong key gets close code 4001 and the phone asks for a scan.
//! * Only files under remote/ are served, never the desktop UI.
//! * Resetting the pairing makes a new key: every phone is disconnected and old QR codes die.
//!
//! Latency. Output goes from the PTY's emitter thread straight to each phone's socket, with
//! Nagle off and no trip through the webview. A phone that can't keep up never slows the PTY:
//! its queue is bounded, and when it fills the phone is resynced with a fresh snapshot.
//!
//! Joining mid-stream. When a phone opens a terminal, the UI (which owns the xterm.js buffer)
//! serializes the screen. Each PTY counts the bytes it has sent the UI (`seq`) and the UI
//! counts the bytes it has parsed. Output from the moment the phone asked is held here, and
//! after the snapshot only the bytes the snapshot didn't include are sent: no gap, no repeat.

use crate::pty::PtyState;
use base64::engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD};
use base64::Engine;
use crypto_secretbox::aead::{Aead, KeyInit};
use crypto_secretbox::{Key, Nonce, XSalsa20Poly1305};
use futures_util::{SinkExt, StreamExt};
use parking_lot::Mutex;
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::LazyLock;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{mpsc, watch};
use tokio_tungstenite::tungstenite::handshake::derive_accept_key;
use tokio_tungstenite::tungstenite::protocol::frame::coding::CloseCode;
use tokio_tungstenite::tungstenite::protocol::{CloseFrame, Role, WebSocketConfig};
use tokio_tungstenite::tungstenite::{Message, Utf8Bytes};
use tokio_tungstenite::WebSocketStream;

const SECRET: &str = "remote-key";
pub const DEFAULT_PORT: u16 = 7790;
const MAX_PHONES: usize = 8;
const MAX_CONNECTIONS: usize = 32;
/// Frames waiting for one phone before it counts as behind and is resynced.
const QUEUE: usize = 512;
/// Output held for a phone while its snapshot is made (normally a few KB for a few ms).
const PENDING_MAX: usize = 8 << 20;
/// Largest output frame: bigger catch-ups are split.
const FRAME_MAX: usize = 1 << 20;
const AUTH_TIMEOUT: Duration = Duration::from_secs(15);
const PING_EVERY: Duration = Duration::from_secs(15);
/// Nothing from the phone for this long (not even a pong): its connection is gone.
const DEAD_AFTER: Duration = Duration::from_secs(45);

// The first byte of every sealed frame.
const F_JSON: u8 = 1;
/// [2][pty u32 LE][bytes], to the phone.
const F_OUTPUT: u8 = 2;
/// [3][pty u32 LE][bytes], from the phone.
const F_INPUT: u8 = 3;

// Nonce direction bytes, so the two directions never share a nonce.
const DIR_UP: u8 = 1; // phone → PC
const DIR_DOWN: u8 = 2; // PC → phone

// Close codes the phone acts on (see src/remote/main.ts).
const CLOSE_KEY: u16 = 4001;
const CLOSE_KICKED: u16 = 4000;

/// A phone has a terminal open. The PTY emitters check this before taking the hub's lock.
static WATCHING: AtomicBool = AtomicBool::new(false);
static CONNECTIONS: AtomicUsize = AtomicUsize::new(0);
static HUB: LazyLock<Mutex<Hub>> = LazyLock::new(|| Mutex::new(Hub::default()));

#[derive(Default)]
struct Hub {
    app: Option<AppHandle>,
    ptys: Option<PtyState>,
    server: Option<Server>,
    key: Option<[u8; 32]>,
    phones: HashMap<u64, Phone>,
    /// The UI's latest state as a ready plaintext frame (sent to phones as they connect).
    state: Option<Vec<u8>>,
    next_id: u64,
    next_req: u64,
}

struct Server {
    port: u16,
    stop: watch::Sender<bool>,
}

struct Phone {
    device: String,
    addr: String,
    since: u64,
    authed: bool,
    tx: mpsc::Sender<Out>,
    view: Option<View>,
    /// The latest state couldn't be queued: send it when there's room.
    state_stale: bool,
}

/// The terminal a phone has open.
struct View {
    pane: String,
    /// Identifies this opening in the UI's replies (a resync is a new opening).
    req: u64,
    /// The PTY is sized to the phone (otherwise the phone mirrors the PC's size).
    fit: bool,
    cols: u16,
    rows: u16,
    pty: Option<u32>,
    mode: Mode,
}

enum Mode {
    /// Waiting for the UI to start the terminal.
    Starting,
    /// Holding output from byte `seq0` on, until the snapshot arrives.
    Pending { seq0: u64, buf: Vec<u8>, overflow: bool },
    Live,
    /// Its queue filled: forwarding stopped until it's resynced.
    Behind,
}

enum Out {
    Frame(Vec<u8>),
    Close(u16, &'static str),
}

// ── Status, shown in Settings → Remote ──────────────────────────────────────

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PhoneInfo {
    id: u64,
    device: String,
    addr: String,
    since: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Addr {
    ip: String,
    name: String,
    /// "lan", "tailscale", "virtual" (WSL, Hyper-V, VMs) or "other"
    kind: &'static str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    running: bool,
    port: u16,
    addresses: Vec<Addr>,
    phones: Vec<PhoneInfo>,
    host: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Pair {
    url: String,
    /// The QR code as an SVG data URL.
    qr: String,
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn host_name() -> String {
    std::env::var("COMPUTERNAME").unwrap_or_else(|_| "this PC".into())
}

fn phones_of(hub: &Hub) -> Vec<PhoneInfo> {
    let mut v: Vec<PhoneInfo> = hub
        .phones
        .iter()
        .filter(|(_, p)| p.authed)
        .map(|(&id, p)| PhoneInfo { id, device: p.device.clone(), addr: p.addr.clone(), since: p.since })
        .collect();
    v.sort_by_key(|p| p.since);
    v
}

fn status_of(hub: &Hub) -> Status {
    Status {
        running: hub.server.is_some(),
        port: hub.server.as_ref().map(|s| s.port).unwrap_or(DEFAULT_PORT),
        addresses: if hub.server.is_some() { addresses() } else { vec![] },
        phones: phones_of(hub),
        host: host_name(),
    }
}

fn emit<T: Serialize + Clone>(app: &Option<AppHandle>, event: &str, payload: T) {
    if let Some(app) = app {
        let _ = app.emit(event, payload);
    }
}

fn emit_phones(hub: &Hub) {
    emit(&hub.app, "remote-phones", phones_of(hub));
}

/// IPv4 addresses a phone could reach this PC on, the likeliest first.
fn addresses() -> Vec<Addr> {
    let mut out: Vec<Addr> = if_addrs::get_if_addrs()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|i| {
            let IpAddr::V4(ip) = i.ip() else { return None };
            if ip.is_loopback() || ip.is_link_local() || ip.is_unspecified() || ip.is_multicast() {
                return None;
            }
            let o = ip.octets();
            let lname = i.name.to_lowercase();
            let kind = if (o[0] == 100 && (64..128).contains(&o[1])) || lname.contains("tailscale") {
                "tailscale"
            } else if ["vethernet", "virtualbox", "vmware", "hyper-v", "wsl", "docker", "vpn", "zerotier"]
                .iter()
                .any(|v| lname.contains(v))
            {
                "virtual"
            } else if ip.is_private() {
                "lan"
            } else {
                "other"
            };
            Some(Addr { ip: ip.to_string(), name: i.name, kind })
        })
        .collect();
    out.sort_by_key(|a| match a.kind {
        "lan" => 0,
        "tailscale" => 1,
        "other" => 2,
        _ => 3,
    });
    out.dedup_by(|a, b| a.ip == b.ip);
    out
}

// ── Key ─────────────────────────────────────────────────────────────────────

/// The key's name in Credential Manager: a test profile (TERMIUM_PROFILE) has its own, so a test
/// run never replaces the key your phone is paired with.
fn secret_name() -> String {
    match crate::system::profile() {
        Some(p) => format!("{SECRET}-{p}"),
        None => SECRET.to_string(),
    }
}

fn new_key() -> Result<[u8; 32], String> {
    let mut k = [0u8; 32];
    getrandom::fill(&mut k).map_err(|e| format!("No randomness available: {e}"))?;
    crate::secrets::set(&secret_name(), &URL_SAFE_NO_PAD.encode(k))?;
    Ok(k)
}

fn load_or_create_key() -> Result<[u8; 32], String> {
    if let Some(saved) = crate::secrets::get(&secret_name()) {
        if let Ok(bytes) = URL_SAFE_NO_PAD.decode(saved.trim()) {
            if let Ok(k) = <[u8; 32]>::try_from(bytes.as_slice()) {
                return Ok(k);
            }
        }
    }
    new_key()
}

fn nonce(sid: &[u8; 16], dir: u8, n: u64) -> Nonce {
    let mut b = [0u8; 24];
    b[..16].copy_from_slice(sid);
    b[16] = dir;
    b[17..].copy_from_slice(&n.to_be_bytes()[1..]);
    *Nonce::from_slice(&b)
}

fn seal(c: &XSalsa20Poly1305, sid: &[u8; 16], dir: u8, n: u64, plain: &[u8]) -> Vec<u8> {
    // Only fails for messages longer than the cipher's limit (256 GB).
    c.encrypt(&nonce(sid, dir, n), plain).unwrap_or_default()
}

fn open(c: &XSalsa20Poly1305, sid: &[u8; 16], dir: u8, n: u64, sealed: &[u8]) -> Option<Vec<u8>> {
    c.decrypt(&nonce(sid, dir, n), sealed).ok()
}

fn json_frame(v: &Value) -> Vec<u8> {
    let mut f = vec![F_JSON];
    f.extend_from_slice(v.to_string().as_bytes());
    f
}

fn output_frame(pty: u32, data: &[u8]) -> Vec<u8> {
    let mut f = Vec::with_capacity(5 + data.len());
    f.push(F_OUTPUT);
    f.extend_from_slice(&pty.to_le_bytes());
    f.extend_from_slice(data);
    f
}

// ── Commands (lib.rs) ───────────────────────────────────────────────────────

pub fn init(app: AppHandle, ptys: PtyState) {
    let mut hub = HUB.lock();
    hub.app = Some(app);
    hub.ptys = Some(ptys);
}

pub fn status() -> Status {
    status_of(&HUB.lock())
}

pub fn start(port: u16) -> Result<Status, String> {
    let mut hub = HUB.lock();
    if hub.server.as_ref().is_some_and(|s| s.port == port) {
        return Ok(status_of(&hub));
    }
    stop_locked(&mut hub);
    if hub.key.is_none() {
        hub.key = Some(load_or_create_key()?);
    }
    let listener = std::net::TcpListener::bind((Ipv4Addr::UNSPECIFIED, port)).map_err(|e| {
        if e.kind() == std::io::ErrorKind::AddrInUse {
            format!("Port {port} is already in use by another app. Pick a different port.")
        } else {
            format!("Couldn't listen on port {port}: {e}")
        }
    })?;
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let (stop, stop_rx) = watch::channel(false);
    tauri::async_runtime::spawn(accept_loop(listener, stop_rx));
    hub.server = Some(Server { port, stop });
    Ok(status_of(&hub))
}

pub fn stop() -> Status {
    let mut hub = HUB.lock();
    stop_locked(&mut hub);
    status_of(&hub)
}

fn stop_locked(hub: &mut Hub) {
    let Some(server) = hub.server.take() else { return };
    let _ = server.stop.send(true);
    let ids: Vec<u64> = hub.phones.keys().copied().collect();
    for id in ids {
        remove_phone_locked(hub, id);
    }
    WATCHING.store(false, Ordering::SeqCst);
    emit_phones(hub);
}

/// The link and QR code for pairing a phone through `ip`.
pub fn pair(ip: &str) -> Result<Pair, String> {
    let hub = HUB.lock();
    let port = hub.server.as_ref().map(|s| s.port).ok_or("Remote access is off.")?;
    let key = hub.key.ok_or("Remote access is off.")?;
    let ip: Ipv4Addr = ip.parse().map_err(|_| "That isn't an IPv4 address.".to_string())?;
    let url = format!("http://{ip}:{port}/#k={}", URL_SAFE_NO_PAD.encode(key));
    let code = qrcode::QrCode::with_error_correction_level(url.as_bytes(), qrcode::EcLevel::M).map_err(|e| e.to_string())?;
    let svg = code
        .render::<qrcode::render::svg::Color>()
        .min_dimensions(232, 232)
        .quiet_zone(true)
        .dark_color(qrcode::render::svg::Color("#000000"))
        .light_color(qrcode::render::svg::Color("#ffffff"))
        .build();
    Ok(Pair { url, qr: format!("data:image/svg+xml;base64,{}", STANDARD.encode(svg)) })
}

/// A new key: every phone is disconnected and must scan the new QR code.
pub fn reset_key() -> Result<Status, String> {
    let k = new_key()?;
    let mut hub = HUB.lock();
    hub.key = Some(k);
    for p in hub.phones.values() {
        let _ = p.tx.try_send(Out::Close(CLOSE_KEY, "key"));
    }
    Ok(status_of(&hub))
}

pub fn kick(id: u64) {
    if let Some(p) = HUB.lock().phones.get(&id) {
        let _ = p.tx.try_send(Out::Close(CLOSE_KICKED, "disconnected"));
    }
}

/// The UI's state (spaces, groups, panes) for the phones' lists. Sent only while a phone is
/// connected (the UI hears about phones through the "remote-phones" event).
pub fn publish_state(json: String) {
    let mut frame = vec![F_JSON];
    frame.extend_from_slice(json.as_bytes());
    let mut hub = HUB.lock();
    for p in hub.phones.values_mut().filter(|p| p.authed) {
        p.state_stale = p.tx.try_send(Out::Frame(frame.clone())).is_err();
    }
    hub.state = Some(frame);
}

/// The UI started the terminal for opening `req` on PTY `pty`. Returns the output byte count
/// the snapshot must reach (see `snapshot`).
pub fn begin(req: u64, pty: u32) -> Result<u64, String> {
    let mut hub = HUB.lock();
    let ptys = hub.ptys.clone().ok_or("Termium is still starting.")?;
    let view = hub
        .phones
        .values_mut()
        .filter_map(|p| p.view.as_mut())
        .find(|v| v.req == req && matches!(v.mode, Mode::Starting))
        .ok_or("The phone closed this terminal.")?;
    view.pty = Some(pty);
    // Watching first, then the count: a batch counted after this read always sees WATCHING
    // and is forwarded (see `output`); one counted before is already in the snapshot.
    WATCHING.store(true, Ordering::SeqCst);
    match ptys.seq(pty) {
        Some(seq0) => {
            view.mode = Mode::Pending { seq0, buf: Vec::new(), overflow: false };
            Ok(seq0)
        }
        None => {
            view.pty = None;
            refresh_watching(&hub);
            Err("That terminal has ended.".into())
        }
    }
}

/// The screen for opening `req`, serialized by the UI after it had parsed `parsed` bytes.
pub fn snapshot(req: u64, data: String, parsed: u64, cols: u16, rows: u16) {
    let mut hub = HUB.lock();
    let Some(phone) = hub.phones.values_mut().find(|p| p.view.as_ref().is_some_and(|v| v.req == req)) else { return };
    let Phone { view, tx, .. } = phone;
    let Some(view) = view.as_mut() else { return };
    let Mode::Pending { seq0, buf, overflow } = std::mem::replace(&mut view.mode, Mode::Live) else { return };
    let pty = view.pty.unwrap_or_default();
    view.cols = cols;
    view.rows = rows;
    let mut frames = vec![
        json_frame(&json!({ "t": "screen", "pane": view.pane, "pty": pty, "cols": cols, "rows": rows, "fit": view.fit })),
        output_frame(pty, data.as_bytes()),
    ];
    // After an overflow the held output is gone; the program's next redraw fixes the screen.
    if !overflow {
        let skip = (parsed.saturating_sub(seq0) as usize).min(buf.len());
        frames.extend(buf[skip..].chunks(FRAME_MAX).map(|c| output_frame(pty, c)));
    }
    for f in frames {
        if tx.try_send(Out::Frame(f)).is_err() {
            view.mode = Mode::Behind;
            break;
        }
    }
}

/// The UI couldn't open the terminal for `req`.
pub fn fail(req: u64, message: String) {
    let mut hub = HUB.lock();
    let Some((&id, _)) = hub.phones.iter().find(|(_, p)| p.view.as_ref().is_some_and(|v| v.req == req)) else { return };
    let pane = close_view_locked(&mut hub, id);
    if let Some(p) = hub.phones.get(&id) {
        let _ = p.tx.try_send(Out::Frame(json_frame(&json!({ "t": "error", "pane": pane, "message": message }))));
    }
}

/// An answer to one phone (the outcome of an action it asked for).
pub fn reply(phone: u64, json: String) {
    if let Some(p) = HUB.lock().phones.get(&phone) {
        let mut f = vec![F_JSON];
        f.extend_from_slice(json.as_bytes());
        let _ = p.tx.try_send(Out::Frame(f));
    }
}

/// The PC resized a terminal (its window or layout changed). Phones mirroring it follow; a
/// phone that had it sized to itself has lost that, so it switches to mirroring.
pub fn resized(pty: u32, cols: u16, rows: u16) {
    let mut hub = HUB.lock();
    for p in hub.phones.values_mut() {
        let Some(v) = p.view.as_mut() else { continue };
        if v.pty != Some(pty) || (v.cols == cols && v.rows == rows && !v.fit) {
            continue;
        }
        v.fit = false;
        v.cols = cols;
        v.rows = rows;
        let _ = p.tx.try_send(Out::Frame(json_frame(&json!({ "t": "size", "pty": pty, "cols": cols, "rows": rows }))));
    }
}

// ── The output path (called by every PTY's emitter thread) ───────────────────

/// `data` is the PTY's output from byte `at` on.
pub fn output(pty: u32, at: u64, data: &[u8]) {
    if data.is_empty() || !WATCHING.load(Ordering::SeqCst) {
        return;
    }
    let mut hub = HUB.lock();
    let mut frame: Option<Vec<u8>> = None;
    for phone in hub.phones.values_mut() {
        let Phone { view, tx, .. } = phone;
        let Some(view) = view.as_mut() else { continue };
        if view.pty != Some(pty) {
            continue;
        }
        match &mut view.mode {
            Mode::Pending { seq0, buf, overflow } => {
                let end = at + data.len() as u64;
                if *overflow || end <= *seq0 {
                    continue;
                }
                let skip = seq0.saturating_sub(at) as usize;
                if buf.len() + (data.len() - skip) > PENDING_MAX {
                    *overflow = true;
                    *buf = Vec::new();
                    continue;
                }
                buf.extend_from_slice(&data[skip..]);
            }
            Mode::Live => {
                let f = frame.get_or_insert_with(|| output_frame(pty, data)).clone();
                if tx.try_send(Out::Frame(f)).is_err() {
                    view.mode = Mode::Behind;
                }
            }
            Mode::Starting | Mode::Behind => {}
        }
    }
}

fn refresh_watching(hub: &Hub) {
    let any = hub.phones.values().any(|p| p.view.as_ref().is_some_and(|v| v.pty.is_some()));
    WATCHING.store(any, Ordering::SeqCst);
}

/// Close a phone's view. Returns its pane. A terminal sized to the phone goes back to the PC's
/// size unless another phone still has it sized to itself.
fn close_view_locked(hub: &mut Hub, id: u64) -> Option<String> {
    let view = hub.phones.get_mut(&id)?.view.take()?;
    if view.fit {
        let still = hub.phones.values().any(|p| p.view.as_ref().is_some_and(|v| v.fit && v.pane == view.pane));
        if !still {
            emit(&hub.app, "remote-release", json!({ "pane": view.pane }));
        }
    }
    refresh_watching(hub);
    Some(view.pane)
}

fn remove_phone_locked(hub: &mut Hub, id: u64) {
    close_view_locked(hub, id);
    if let Some(p) = hub.phones.remove(&id) {
        let _ = p.tx.try_send(Out::Close(1001, "stopped"));
    }
}

// ── Messages from a phone ───────────────────────────────────────────────────

fn handle(id: u64, plain: &[u8]) {
    match plain.first() {
        Some(&F_INPUT) if plain.len() > 5 => {
            let pty = u32::from_le_bytes([plain[1], plain[2], plain[3], plain[4]]);
            let hub = HUB.lock();
            // Only into the terminal it has open: a keystroke still in flight when the phone
            // switched terminals must not land in the next one.
            let open = hub.phones.get(&id).and_then(|p| p.view.as_ref()).is_some_and(|v| v.pty == Some(pty));
            if let (true, Some(ptys)) = (open, hub.ptys.as_ref()) {
                let _ = ptys.write(pty, &plain[5..]);
            }
        }
        Some(&F_JSON) => {
            if let Ok(v) = serde_json::from_slice::<Value>(&plain[1..]) {
                command(id, v);
            }
        }
        _ => {}
    }
}

fn dims(v: &Value) -> (u16, u16) {
    let n = |k: &str, lo: u64, hi: u64, def: u64| v[k].as_u64().unwrap_or(def).clamp(lo, hi) as u16;
    (n("cols", 20, 400, 80), n("rows", 4, 200, 24))
}

fn command(id: u64, v: Value) {
    let mut hub = HUB.lock();
    match v["t"].as_str().unwrap_or_default() {
        "ping" => {
            if let Some(p) = hub.phones.get(&id) {
                let _ = p.tx.try_send(Out::Frame(json_frame(&json!({ "t": "pong", "ts": v["ts"] }))));
            }
        }
        "open" => {
            let Some(pane) = v["pane"].as_str().filter(|s| !s.is_empty() && s.len() <= 64).map(str::to_owned) else { return };
            let (cols, rows) = dims(&v);
            let fit = v["fit"].as_bool().unwrap_or(true);
            close_view_locked(&mut hub, id);
            hub.next_req += 1;
            let req = hub.next_req;
            let Some(p) = hub.phones.get_mut(&id) else { return };
            p.view = Some(View { pane: pane.clone(), req, fit, cols, rows, pty: None, mode: Mode::Starting });
            emit(&hub.app, "remote-attach", json!({ "req": req, "pane": pane, "cols": cols, "rows": rows, "fit": fit }));
        }
        "resize" => {
            let (cols, rows) = dims(&v);
            let fit = v["fit"].as_bool();
            let app = hub.app.clone();
            let Some(view) = hub.phones.get_mut(&id).and_then(|p| p.view.as_mut()) else { return };
            let was_fit = view.fit;
            if let Some(f) = fit {
                view.fit = f;
            }
            if view.fit {
                view.cols = cols;
                view.rows = rows;
                emit(&app, "remote-resize", json!({ "pane": view.pane, "cols": cols, "rows": rows }));
            } else if was_fit {
                let pane = view.pane.clone();
                let still = hub.phones.iter().any(|(&pid, p)| pid != id && p.view.as_ref().is_some_and(|v| v.fit && v.pane == pane));
                if !still {
                    emit(&app, "remote-release", json!({ "pane": pane }));
                }
            }
        }
        "close" => {
            close_view_locked(&mut hub, id);
        }
        "act" => {
            emit(&hub.app, "remote-action", json!({ "phone": id, "action": v }));
        }
        _ => {}
    }
}

/// Every few hundred ms per phone: catch up whatever couldn't be queued.
fn maintain(id: u64) {
    let mut hub = HUB.lock();
    let state = hub.state.clone();
    let app = hub.app.clone();
    let mut resync = None;
    {
        let Some(p) = hub.phones.get_mut(&id) else { return };
        if p.tx.capacity() < QUEUE / 2 {
            return;
        }
        if p.state_stale {
            if let Some(s) = state {
                p.state_stale = p.tx.try_send(Out::Frame(s)).is_err();
            }
        }
        if let Some(v) = p.view.as_mut() {
            if matches!(v.mode, Mode::Behind) {
                v.mode = Mode::Starting;
                v.pty = None;
                resync = Some((v.pane.clone(), v.cols, v.rows, v.fit));
            }
        }
    }
    if let Some((pane, cols, rows, fit)) = resync {
        hub.next_req += 1;
        let req = hub.next_req;
        if let Some(v) = hub.phones.get_mut(&id).and_then(|p| p.view.as_mut()) {
            v.req = req;
        }
        refresh_watching(&hub);
        emit(&app, "remote-attach", json!({ "req": req, "pane": pane, "cols": cols, "rows": rows, "fit": fit }));
    }
}

fn on_authed(id: u64, device: String) {
    let mut hub = HUB.lock();
    let state = hub.state.clone();
    let Some(p) = hub.phones.get_mut(&id) else { return };
    p.authed = true;
    p.device = device;
    let welcome = json!({ "t": "welcome", "host": host_name(), "version": env!("CARGO_PKG_VERSION") });
    let _ = p.tx.try_send(Out::Frame(json_frame(&welcome)));
    if let Some(s) = state {
        p.state_stale = p.tx.try_send(Out::Frame(s)).is_err();
    }
    emit_phones(&hub);
}

/// The device name from a phone's hello, or None when the frame isn't a hello.
fn hello_device(plain: &[u8]) -> Option<String> {
    if plain.first() != Some(&F_JSON) {
        return None;
    }
    let v: Value = serde_json::from_slice(&plain[1..]).ok()?;
    if v["t"] != "hello" {
        return None;
    }
    let d: String = v["device"].as_str().unwrap_or("Phone").chars().filter(|c| !c.is_control()).take(48).collect();
    Some(if d.trim().is_empty() { "Phone".into() } else { d })
}

// ── Network ─────────────────────────────────────────────────────────────────

async fn accept_loop(listener: std::net::TcpListener, mut stop: watch::Receiver<bool>) {
    let Ok(listener) = TcpListener::from_std(listener) else { return };
    loop {
        tokio::select! {
            r = listener.accept() => {
                let Ok((stream, peer)) = r else {
                    // Out of sockets or similar: don't spin.
                    tokio::time::sleep(Duration::from_millis(50)).await;
                    continue;
                };
                if CONNECTIONS.fetch_add(1, Ordering::SeqCst) >= MAX_CONNECTIONS {
                    CONNECTIONS.fetch_sub(1, Ordering::SeqCst);
                    continue;
                }
                let stop = stop.clone();
                tauri::async_runtime::spawn(async move {
                    connection(stream, peer, stop).await;
                    CONNECTIONS.fetch_sub(1, Ordering::SeqCst);
                });
            }
            _ = stop.changed() => break,
        }
    }
}

struct Request {
    method: String,
    path: String,
    headers: HashMap<String, String>,
}

impl Request {
    fn parse(head: &[u8]) -> Option<Request> {
        let text = std::str::from_utf8(head).ok()?;
        let mut lines = text.split("\r\n");
        let mut first = lines.next()?.split(' ');
        let method = first.next()?.to_string();
        let path = first.next()?.to_string();
        let headers = lines
            .filter_map(|l| l.split_once(':'))
            .map(|(k, v)| (k.trim().to_ascii_lowercase(), v.trim().to_string()))
            .collect();
        Some(Request { method, path, headers })
    }

    fn header(&self, name: &str) -> Option<&str> {
        self.headers.get(name).map(String::as_str)
    }
}

async fn read_head(s: &mut TcpStream) -> std::io::Result<Vec<u8>> {
    let mut buf = Vec::with_capacity(2048);
    let mut chunk = [0u8; 2048];
    loop {
        let n = s.read(&mut chunk).await?;
        if n == 0 {
            return Err(std::io::ErrorKind::UnexpectedEof.into());
        }
        buf.extend_from_slice(&chunk[..n]);
        if let Some(end) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            buf.truncate(end);
            return Ok(buf);
        }
        if buf.len() > 16 * 1024 {
            return Err(std::io::ErrorKind::InvalidData.into());
        }
    }
}

async fn respond(s: &mut TcpStream, status: u16, ctype: &str, body: &[u8], extra: &[(&str, String)]) {
    let reason = match status {
        200 => "OK",
        400 => "Bad Request",
        403 => "Forbidden",
        404 => "Not Found",
        405 => "Method Not Allowed",
        426 => "Upgrade Required",
        _ => "Service Unavailable",
    };
    let mut head = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: {ctype}\r\nContent-Length: {}\r\nConnection: close\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\n",
        body.len()
    );
    for (k, v) in extra {
        head.push_str(&format!("{k}: {v}\r\n"));
    }
    head.push_str("\r\n");
    if s.write_all(head.as_bytes()).await.is_ok() && s.write_all(body).await.is_ok() {
        let _ = s.flush().await;
    }
    let _ = s.shutdown().await;
}

async fn connection(mut stream: TcpStream, peer: SocketAddr, stop: watch::Receiver<bool>) {
    let _ = stream.set_nodelay(true);
    let Ok(Ok(head)) = tokio::time::timeout(Duration::from_secs(10), read_head(&mut stream)).await else { return };
    let Some(req) = Request::parse(&head) else {
        return respond(&mut stream, 400, "text/plain", b"Bad request", &[]).await;
    };
    if req.method != "GET" {
        return respond(&mut stream, 405, "text/plain", b"Method not allowed", &[]).await;
    }
    if req.path == "/ws" {
        websocket(stream, peer, req, stop).await;
    } else {
        serve(&mut stream, &req).await;
    }
}

/// The phone client's files: remote/index.html and its hashed assets, nothing else.
async fn serve(stream: &mut TcpStream, req: &Request) {
    let path = req.path.split(['?', '#']).next().unwrap_or("/");
    let file = match path {
        "/" | "/index.html" => "remote/index.html".to_string(),
        p if p.starts_with("/remote/assets/") && !p.contains("..") && !p.contains('\\') && !p.ends_with(".html") => p[1..].to_string(),
        "/remote/manifest.webmanifest" | "/remote/icon.svg" => path[1..].to_string(),
        _ => return respond(stream, 404, "text/plain", b"Not found", &[]).await,
    };
    let html = file.ends_with(".html");
    let asset = HUB.lock().app.as_ref().and_then(|a| a.asset_resolver().get(file.clone()));
    // The resolver falls back to the desktop's index.html for unknown paths: never serve that.
    let Some(asset) = asset.filter(|a| html || !a.mime_type.starts_with("text/html")) else {
        return respond(stream, 404, "text/plain", b"Not found", &[]).await;
    };
    let ctype = if file.ends_with(".webmanifest") { "application/manifest+json".to_string() } else { asset.mime_type.clone() };
    let mut extra = vec![(
        "Cache-Control",
        if html { "no-store".to_string() } else { "public, max-age=31536000, immutable".to_string() },
    )];
    if html {
        let host: String = req.header("host").unwrap_or_default().chars().filter(|c| c.is_ascii_alphanumeric() || ".:-[]".contains(*c)).collect();
        extra.push((
            "Content-Security-Policy",
            format!("default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self' ws://{host}; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"),
        ));
    }
    respond(stream, 200, &ctype, &asset.bytes, &extra).await;
}

async fn websocket(mut stream: TcpStream, peer: SocketAddr, req: Request, stop: watch::Receiver<bool>) {
    let upgrade = req.header("upgrade").is_some_and(|v| v.eq_ignore_ascii_case("websocket"));
    let (Some(key), true, true) = (req.header("sec-websocket-key"), upgrade, req.header("sec-websocket-version") == Some("13")) else {
        return respond(&mut stream, 426, "text/plain", b"WebSocket only", &[("Sec-WebSocket-Version", "13".into())]).await;
    };
    // A page from another site, open in the phone's browser, can't open this socket.
    if let (Some(origin), Some(host)) = (req.header("origin"), req.header("host")) {
        let o = origin.trim_start_matches("http://").trim_start_matches("https://");
        if !o.eq_ignore_ascii_case(host) {
            return respond(&mut stream, 403, "text/plain", b"Forbidden", &[]).await;
        }
    }
    if HUB.lock().phones.len() >= MAX_PHONES {
        return respond(&mut stream, 503, "text/plain", b"Too many phones", &[]).await;
    }
    let accept = derive_accept_key(key.as_bytes());
    let resp = format!("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: {accept}\r\n\r\n");
    if stream.write_all(resp.as_bytes()).await.is_err() {
        return;
    }
    let config = WebSocketConfig::default().max_message_size(Some(4 << 20)).max_frame_size(Some(4 << 20));
    let ws = WebSocketStream::from_raw_socket(stream, Role::Server, Some(config)).await;
    session(ws, peer, stop).await;
}

async fn session(ws: WebSocketStream<TcpStream>, peer: SocketAddr, mut stop: watch::Receiver<bool>) {
    let Some(key) = HUB.lock().key else { return };
    let cipher = XSalsa20Poly1305::new(Key::from_slice(&key));
    let mut sid = [0u8; 16];
    if getrandom::fill(&mut sid).is_err() {
        return;
    }
    let (mut sink, mut source) = ws.split();
    let hello = json!({ "t": "hello", "v": 1, "sid": STANDARD.encode(sid) }).to_string();
    if sink.send(Message::Text(hello.into())).await.is_err() {
        return;
    }
    let (tx, mut rx) = mpsc::channel::<Out>(QUEUE);
    let id = {
        let mut hub = HUB.lock();
        hub.next_id += 1;
        let id = hub.next_id;
        hub.phones.insert(
            id,
            Phone { device: String::new(), addr: peer.ip().to_string(), since: now_ms(), authed: false, tx, view: None, state_stale: false },
        );
        id
    };

    let (mut up, mut down) = (0u64, 0u64);
    let mut authed = false;
    let started = Instant::now();
    let mut last_seen = Instant::now();
    let mut ping = tokio::time::interval_at(tokio::time::Instant::now() + PING_EVERY, PING_EVERY);
    let mut tick = tokio::time::interval(Duration::from_millis(250));
    tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);

    let close: Option<(u16, &'static str)> = loop {
        tokio::select! {
            m = source.next() => {
                let Some(Ok(m)) = m else { break None };
                last_seen = Instant::now();
                match m {
                    Message::Binary(b) => {
                        let Some(plain) = open(&cipher, &sid, DIR_UP, up, &b) else {
                            break Some(if authed { (4002, "bad frame") } else { (CLOSE_KEY, "key") });
                        };
                        up += 1;
                        if authed {
                            handle(id, &plain);
                        } else if let Some(device) = hello_device(&plain) {
                            authed = true;
                            on_authed(id, device);
                        } else {
                            break Some((4002, "expected hello"));
                        }
                    }
                    Message::Close(_) => break None,
                    _ => {}
                }
            }
            out = rx.recv() => {
                let Some(out) = out else { break None };
                let p = match out {
                    Out::Close(code, why) => break Some((code, why)),
                    Out::Frame(p) => p,
                };
                let mut ok = sink.feed(Message::Binary(seal(&cipher, &sid, DIR_DOWN, down, &p).into())).await.is_ok();
                down += 1;
                // Whatever else is already queued goes out in the same flush.
                let mut then_close = None;
                for _ in 0..64 {
                    if !ok {
                        break;
                    }
                    match rx.try_recv() {
                        Ok(Out::Frame(p)) => {
                            ok = sink.feed(Message::Binary(seal(&cipher, &sid, DIR_DOWN, down, &p).into())).await.is_ok();
                            down += 1;
                        }
                        Ok(Out::Close(code, why)) => {
                            then_close = Some((code, why));
                            break;
                        }
                        Err(_) => break,
                    }
                }
                if !ok || sink.flush().await.is_err() {
                    break None;
                }
                if then_close.is_some() {
                    break then_close;
                }
            }
            _ = ping.tick() => {
                if last_seen.elapsed() > DEAD_AFTER || sink.send(Message::Ping(Default::default())).await.is_err() {
                    break None;
                }
            }
            _ = tick.tick() => {
                if !authed && started.elapsed() > AUTH_TIMEOUT {
                    break Some((4003, "timeout"));
                }
                if authed {
                    maintain(id);
                }
            }
            _ = stop.changed() => break Some((1001, "stopped")),
        }
    };
    if let Some((code, why)) = close {
        let frame = CloseFrame { code: CloseCode::from(code), reason: Utf8Bytes::from_static(why) };
        let _ = tokio::time::timeout(Duration::from_secs(2), sink.send(Message::Close(Some(frame)))).await;
    }
    let mut hub = HUB.lock();
    if hub.phones.contains_key(&id) {
        let was_authed = hub.phones.get(&id).is_some_and(|p| p.authed);
        remove_phone_locked(&mut hub, id);
        if was_authed {
            emit_phones(&hub);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn seals_like_nacl_secretbox() {
        // Same key, nonce and message as the phone's tweetnacl (see src/remote/crypto.ts):
        // the tag comes first, then the ciphertext, and either side opens the other's box.
        let key = [7u8; 32];
        let c = XSalsa20Poly1305::new(Key::from_slice(&key));
        let sid = [9u8; 16];
        let boxed = seal(&c, &sid, DIR_DOWN, 5, b"hello");
        assert_eq!(boxed.len(), 5 + 16);
        assert_eq!(open(&c, &sid, DIR_DOWN, 5, &boxed).as_deref(), Some(&b"hello"[..]));
        // Wrong counter, direction or key: rejected.
        assert!(open(&c, &sid, DIR_DOWN, 6, &boxed).is_none());
        assert!(open(&c, &sid, DIR_UP, 5, &boxed).is_none());
        let other = XSalsa20Poly1305::new(Key::from_slice(&[8u8; 32]));
        assert!(open(&other, &sid, DIR_DOWN, 5, &boxed).is_none());
        // The nonce layout the phone builds: sid, direction, 7-byte big-endian counter.
        let n = nonce(&sid, DIR_UP, 0x0102030405060708);
        assert_eq!(&n[..16], &sid);
        assert_eq!(n[16], DIR_UP);
        assert_eq!(&n[17..], &[2, 3, 4, 5, 6, 7, 8]);
    }

    #[test]
    fn parses_requests() {
        let r = Request::parse(b"GET /ws HTTP/1.1\r\nHost: 192.168.1.5:7790\r\nUpgrade: websocket\r\nSec-WebSocket-Key: abc").unwrap();
        assert_eq!(r.method, "GET");
        assert_eq!(r.path, "/ws");
        assert_eq!(r.header("host"), Some("192.168.1.5:7790"));
        assert_eq!(r.header("upgrade"), Some("websocket"));
        assert!(Request::parse(&[0xff, 0xfe]).is_none());
    }

    /// A live server for an end-to-end check against the phone's crypto (tweetnacl), with a
    /// throwaway key (never Credential Manager): `cargo test --lib serve_for_e2e -- --ignored`
    /// with TERMIUM_E2E_PORT set, then a client connects for up to 30 s.
    #[test]
    #[ignore]
    fn serve_for_e2e() {
        let port: u16 = std::env::var("TERMIUM_E2E_PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(47791);
        HUB.lock().key = Some([7u8; 32]);
        start(port).expect("server starts");
        println!("E2E_READY {port}");
        std::thread::sleep(Duration::from_secs(30));
        stop();
    }

    #[test]
    fn hello_needs_json_hello() {
        let mut f = vec![F_JSON];
        f.extend_from_slice(br#"{"t":"hello","device":"Pixel 9\u0007 Chrome"}"#);
        assert_eq!(hello_device(&f).as_deref(), Some("Pixel 9 Chrome"));
        let mut g = vec![F_JSON];
        g.extend_from_slice(br#"{"t":"open"}"#);
        assert!(hello_device(&g).is_none());
        assert!(hello_device(&[F_INPUT, 0, 0, 0, 0, b'x']).is_none());
    }
}
