mod agentusage;
mod clipwatch;
mod explorer;
mod fatal;
mod install;
mod memory;
mod code;
mod ollama;
mod openrouter;
mod osc;
mod proctree;
mod profiles;
mod pty;
mod secrets;
mod secretscan;
mod system;
mod usage;
mod winenv;

use parking_lot::Mutex;
use tauri::Emitter;

/// `termium.exe --open <dir> [--agent <id>]` from the first launch, consumed by the UI once.
#[derive(Default)]
struct LaunchRequest(Mutex<Option<explorer::OpenRequest>>);

#[tauri::command]
fn take_launch_request(req: State<'_, LaunchRequest>) -> Option<explorer::OpenRequest> {
    req.0.lock().take()
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct AppInfo {
    version: &'static str,
    config_dir: String,
    profile: Option<String>,
    is_release: bool,
}

#[tauri::command]
fn app_info() -> AppInfo {
    AppInfo {
        version: env!("CARGO_PKG_VERSION"),
        config_dir: system::config_dir().to_string_lossy().into_owned(),
        profile: system::profile(),
        is_release: !cfg!(debug_assertions),
    }
}

/// Called after an update has downloaded and right before it installs (the installer exits
/// Termium abruptly): save what's pending and end every session and console host cleanly, as a
/// normal quit would.
#[tauri::command]
fn prepare_for_update(ptys: State<'_, pty::PtyState>) {
    system::flush_stores();
    ptys.kill_all();
    proctree::kill_own_console_hosts();
}

/// Secret guard: possible credentials in the uncommitted changes of the repo at `path`.
#[tauri::command]
async fn secret_scan(path: String) -> Result<Vec<secretscan::Finding>, String> {
    blocking(move || system::secret_scan(&path)).await?
}

/// Tokens used by the agent session running in a pane (Claude Code and Codex), from their logs.
#[tauri::command]
async fn agent_usage(agent: String, cwd: String, since_ms: u64) -> Result<Option<agentusage::AgentUsage>, String> {
    blocking(move || agentusage::usage(&agent, &cwd, since_ms)).await
}

#[tauri::command]
async fn diagnostics() -> Result<system::Diagnostics, String> {
    blocking(system::diagnostics).await
}

#[tauri::command]
fn explorer_status() -> explorer::MenuStatus {
    explorer::status()
}

#[tauri::command]
fn explorer_install(agents: Vec<explorer::MenuAgent>) -> Result<explorer::MenuStatus, String> {
    explorer::install(&agents)?;
    Ok(explorer::status())
}

#[tauri::command]
fn explorer_remove() -> Result<explorer::MenuStatus, String> {
    explorer::remove()?;
    Ok(explorer::status())
}
use profiles::{AgentDef, CustomAgent, Profiles, ShellProfile};
use serde::Deserialize;
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::{AppHandle, Manager, RunEvent, State};

#[derive(Default)]
struct Catalog {
    shells: Mutex<Vec<ShellProfile>>,
    agents: Mutex<Vec<AgentDef>>,
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| e.to_string())
}

/// Set by the page once its script runs (main.tsx): the startup watchdog's sign of life.
static PAGE_READY: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

#[tauri::command]
fn page_ready() {
    PAGE_READY.store(true, std::sync::atomic::Ordering::Relaxed);
}

#[tauri::command]
async fn list_profiles(catalog: State<'_, Catalog>, custom_agents: Option<Vec<CustomAgent>>) -> Result<Profiles, String> {
    let custom = custom_agents.unwrap_or_default();
    let (shells, agents, editor) = blocking(move || {
        (profiles::detect_shells(), profiles::detect_agents(&custom), profiles::detect_editor())
    })
    .await?;
    *catalog.shells.lock() = shells.clone();
    *catalog.agents.lock() = agents.clone();
    Ok(Profiles { shells, agents, editor })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SpawnRequest {
    profile_id: String,
    agent_id: Option<String>,
    cwd: Option<String>,
    resume: Option<bool>,
    cols: u16,
    rows: u16,
    /// "openrouter" to route the agent through OpenRouter with `model`, "ollama" for a local model
    provider: Option<String>,
    model: Option<String>,
    /// Run the installer for this agent instead of a shell (see install.rs).
    install: Option<String>,
}

#[tauri::command]
async fn pty_spawn(
    app: AppHandle,
    catalog: State<'_, Catalog>,
    ptys: State<'_, pty::PtyState>,
    req: SpawnRequest,
    on_data: Channel<InvokeResponseBody>,
) -> Result<u32, String> {
    if let Some(agent) = req.install.as_deref() {
        let (program, args) = install::launch(agent)?;
        return ptys.spawn(app, pty::SpawnArgs { program, args, env: vec![], cwd: None, cols: req.cols, rows: req.rows }, on_data);
    }
    if catalog.shells.lock().is_empty() {
        let shells = blocking(profiles::detect_shells).await?;
        *catalog.shells.lock() = shells;
    }
    if req.agent_id.is_some() && catalog.agents.lock().is_empty() {
        let agents = blocking(|| profiles::detect_agents(&[])).await?;
        *catalog.agents.lock() = agents;
    }
    let (agent_env, agent_args) = match (req.provider.as_deref(), req.agent_id.as_deref()) {
        (Some("openrouter"), Some(aid)) => {
            let model = req.model.clone().unwrap_or_default();
            let aid = aid.to_string();
            match blocking(move || openrouter::launch_overrides(&aid, &model)).await?? {
                Some(o) => o,
                None => return Err("This agent can't run on OpenRouter. Claude Code, Codex and OpenCode can.".into()),
            }
        }
        (Some("ollama"), Some(aid)) => {
            let model = req.model.clone().unwrap_or_default();
            let aid = aid.to_string();
            match blocking(move || ollama::launch_overrides(&aid, &model)).await?? {
                Some(o) => o,
                None => return Err("This agent can't run on local models. Claude Code, Codex and OpenCode can.".into()),
            }
        }
        _ => (vec![], String::new()),
    };
    let launch = {
        let shells = catalog.shells.lock();
        let agents = catalog.agents.lock();
        profiles::build_launch(&shells, &agents, &req.profile_id, req.agent_id.as_deref(), req.resume.unwrap_or(false), req.cwd.clone(), agent_env, agent_args)?
    };
    ptys.spawn(
        app,
        pty::SpawnArgs { program: launch.program, args: launch.args, env: launch.env, cwd: launch.cwd, cols: req.cols, rows: req.rows },
        on_data,
    )
}

#[tauri::command]
fn pty_write(ptys: State<'_, pty::PtyState>, id: u32, data: String) -> Result<(), String> {
    ptys.write(id, data.as_bytes())
}

/// For xterm's onBinary (mouse reports etc.): each char is one byte.
#[tauri::command]
fn pty_write_binary(ptys: State<'_, pty::PtyState>, id: u32, data: String) -> Result<(), String> {
    let bytes: Vec<u8> = data.chars().map(|c| c as u32 as u8).collect();
    ptys.write(id, &bytes)
}

#[tauri::command]
fn pty_resize(ptys: State<'_, pty::PtyState>, id: u32, cols: u16, rows: u16) -> Result<(), String> {
    ptys.resize(id, cols, rows)
}

#[tauri::command]
fn pty_ack(ptys: State<'_, pty::PtyState>, id: u32, bytes: usize) {
    ptys.ack(id, bytes)
}

/// Async: walking and killing a process tree takes a while, and sync commands run on the UI thread.
#[tauri::command]
async fn pty_kill(ptys: State<'_, pty::PtyState>, id: u32) -> Result<(), String> {
    let ptys = ptys.inner().clone();
    blocking(move || ptys.kill(id)).await?
}

#[tauri::command]
async fn clipboard_read() -> Result<system::ClipboardContent, String> {
    blocking(system::clipboard_read).await?
}

#[tauri::command]
async fn clipboard_write(text: String) -> Result<(), String> {
    blocking(move || system::clipboard_write(&text)).await?
}

#[tauri::command]
async fn git_info(path: String) -> Result<system::GitInfo, String> {
    blocking(move || system::git_info(&path)).await
}

#[tauri::command]
async fn git_changes(path: String) -> Result<Vec<system::ChangedFile>, String> {
    blocking(move || system::git_changes(&path)).await?
}

#[tauri::command]
async fn git_diff(path: String, file: String, untracked: bool) -> Result<String, String> {
    blocking(move || system::git_diff(&path, &file, untracked)).await?
}

#[tauri::command]
async fn git_worktree_add(repo: String, branch: String) -> Result<String, String> {
    blocking(move || system::git_worktree_add(&repo, &branch)).await?
}

// These touch the disk, a network path or PATH: keep them off the UI thread.

#[tauri::command]
async fn open_folder(path: String) -> Result<(), String> {
    blocking(move || system::open_folder(&path)).await?
}

#[tauri::command]
async fn open_in_editor(editor: Option<String>, file: String, line: Option<u32>, col: Option<u32>) -> Result<(), String> {
    blocking(move || system::open_in_editor(editor, &file, line, col)).await?
}

#[tauri::command]
async fn load_json(name: String) -> Result<Option<serde_json::Value>, String> {
    blocking(move || system::load_json(&name)).await?
}

/// Sync on purpose (so saves stay in order) but instant: the write itself is queued.
#[tauri::command]
fn save_json(name: String, value: serde_json::Value) -> Result<(), String> {
    system::save_json(&name, value)
}

#[tauri::command]
async fn path_exists(path: String) -> Result<bool, String> {
    blocking(move || std::path::Path::new(&path).exists()).await
}

#[tauri::command]
fn home_dir() -> String {
    dirs::home_dir().map(|h| h.to_string_lossy().into_owned()).unwrap_or_else(|| "C:\\".into())
}

#[tauri::command]
async fn os_build() -> Result<u32, String> {
    blocking(system::os_build).await
}

// ── Code view ──

#[tauri::command]
async fn code_list_dir(root: String, rel: String) -> Result<Vec<code::DirEntry>, String> {
    blocking(move || code::list_dir(&root, &rel)).await?
}

#[tauri::command]
async fn code_list_files(root: String) -> Result<Vec<String>, String> {
    blocking(move || code::list_files(&root)).await
}

#[tauri::command]
async fn code_read(root: String, rel: String) -> Result<code::FileText, String> {
    blocking(move || code::read(&root, &rel)).await?
}

#[tauri::command]
async fn code_write(root: String, rel: String, text: String, expected: Option<u64>) -> Result<u64, String> {
    blocking(move || code::write(&root, &rel, &text, expected)).await?
}

#[tauri::command]
async fn code_watch(app: AppHandle, root: String) -> Result<(), String> {
    blocking(move || code::watch(app, root)).await?
}

#[tauri::command]
fn code_unwatch() {
    code::unwatch();
}

// ── Local models (Ollama) ──

#[tauri::command]
async fn ollama_status() -> Result<ollama::Status, String> {
    blocking(ollama::status).await
}

#[tauri::command]
async fn ollama_start() -> Result<(), String> {
    blocking(ollama::start).await?
}

// ── OpenRouter ──

#[tauri::command]
async fn openrouter_set_key(key: String) -> Result<openrouter::KeyStatus, String> {
    let k = key.trim().to_string();
    if !k.starts_with("sk-or-") || k.len() < 20 {
        return Err("That doesn't look like an OpenRouter key (they start with sk-or-).".into());
    }
    blocking(move || {
        secrets::set(openrouter::SECRET, &k)?;
        Ok(openrouter::status())
    })
    .await?
}

#[tauri::command]
async fn openrouter_clear_key() -> Result<(), String> {
    blocking(|| secrets::delete(openrouter::SECRET)).await?
}

#[tauri::command]
async fn openrouter_status() -> Result<openrouter::KeyStatus, String> {
    blocking(openrouter::status).await
}

#[tauri::command]
async fn openrouter_models() -> Result<Vec<openrouter::Model>, String> {
    blocking(openrouter::models).await?
}

/// Called once when the UI starts. Any PTY that exists at that moment belongs to a
/// previous page (a reload or a crashed webview): nobody can see or reach it, and an idle
/// shell would otherwise never notice and run on forever. End them all.
#[tauri::command]
async fn pty_reset(ptys: State<'_, pty::PtyState>) -> Result<usize, String> {
    let ptys = ptys.inner().clone();
    blocking(move || {
        let n = ptys.pane_pids().len();
        ptys.kill_all();
        n
    })
    .await
}

// ── Usage dashboard ──

/// Termium's CPU and memory, broken down by app, UI, console hosts and pane. Polled about
/// once a second while the dashboard is open, never otherwise.
#[tauri::command]
async fn usage_snapshot(ptys: State<'_, pty::PtyState>) -> Result<usage::Usage, String> {
    let panes = ptys.pane_pids();
    blocking(move || usage::sample(&panes)).await
}

// ── Clipboard history ──

#[tauri::command]
fn clipboard_watch(enabled: bool) {
    clipwatch::ENABLED.store(enabled, std::sync::atomic::Ordering::Relaxed);
}

#[tauri::command]
fn clipboard_is_sensitive(text: String) -> bool {
    clipwatch::looks_sensitive(&text)
}

// ── Checkpoints ──

#[tauri::command]
async fn checkpoint_create(path: String, label: String, force: bool) -> Result<Option<system::Checkpoint>, String> {
    blocking(move || system::checkpoint_create(&path, &label, force)).await?
}

#[tauri::command]
async fn checkpoint_list(path: String) -> Result<Vec<system::Checkpoint>, String> {
    blocking(move || system::checkpoint_list(&path)).await?
}

#[tauri::command]
async fn checkpoint_restore(path: String, sha: String) -> Result<system::RestoreResult, String> {
    blocking(move || system::checkpoint_restore(&path, &sha)).await?
}

#[tauri::command]
async fn checkpoint_delete(path: String, id: String) -> Result<(), String> {
    blocking(move || system::checkpoint_delete(&path, &id)).await?
}

#[tauri::command]
async fn checkpoint_stat(path: String, sha: String) -> Result<system::CheckpointStat, String> {
    blocking(move || system::checkpoint_stat(&path, &sha)).await?
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    fatal::install_panic_hook();
    fatal::reset_if_asked();
    if system::profile().is_none() {
        system::migrate_window_state();
    }
    use tauri_plugin_window_state::StateFlags;

    let mut builder = tauri::Builder::default();
    if system::profile().is_none() {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
            // Explorer "Open in Termium" while Termium is already running → new tab in this window.
            if let Some(req) = explorer::parse_args(&args, Some(cwd)) {
                let _ = app.emit("open-request", req);
            }
        }));
    }
    let app = builder
        .manage(LaunchRequest(Mutex::new(explorer::parse_args(&std::env::args().collect::<Vec<_>>(), None))))
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(StateFlags::all() & !StateFlags::VISIBLE & !StateFlags::DECORATIONS)
                .build(),
        )
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .manage(pty::PtyState::default())
        .manage(Catalog::default())
        .setup(|app| {
            // The main window is created here (not from config) so debug test runs can
            // attach the DevTools protocol. Release builds never expose a debug port.
            let mut wc = app
                .config()
                .app
                .windows
                .iter()
                .find(|w| w.label == "main")
                .cloned()
                .ok_or("missing main window config")?;
            if let Some(p) = system::profile() {
                wc.title = format!("Termium — {p} profile");
            }
            // Termium watches agents while it's minimized or behind other windows, so the
            // webview must not throttle its timers (Chromium slows hidden pages to one
            // wake-up a minute) and must be able to play the attention chime without a
            // fresh click. The first three features are WebView2's defaults, kept.
            #[cfg_attr(not(debug_assertions), allow(unused_mut))] // added to in debug test instances
            let mut args = String::from(
                "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,IntensiveWakeUpThrottling,CalculateNativeWinOcclusion \
                 --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows \
                 --autoplay-policy=no-user-gesture-required",
            );
            #[cfg(debug_assertions)]
            if system::profile().is_some() {
                if let Ok(port) = std::env::var("TERMIUM_DEVTOOLS_PORT") {
                    if port.chars().all(|c| c.is_ascii_digit()) {
                        args.push_str(&format!(" --remote-debugging-port={port}"));
                    }
                }
                // Debug test instances only: try WebView2 flags without rebuilding.
                if let Ok(extra) = std::env::var("TERMIUM_EXTRA_BROWSER_ARGS") {
                    args.push(' ');
                    args.push_str(&extra);
                }
            }
            wc.additional_browser_args = Some(args);
            wc.create = true;
            let mut window = tauri::WebviewWindowBuilder::from_config(app.handle(), &wc)?;
            if system::profile().is_some() {
                // Its own WebView2 folder: WebView2 refuses to share one between instances
                // started with different options, so a test instance (which adds a debug
                // port) would otherwise stop the real Termium from opening at all.
                window = window.data_directory(system::config_dir().join("WebView2"));
            }
            let window = window.build()?;
            // The page shows the window after its first paint (no white flash). If the page
            // never runs (a broken WebView2, a blocked file), show it from here: a window that
            // never appears looks like Termium didn't start at all.
            {
                let w = window.clone();
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_secs(5));
                    if !w.is_visible().unwrap_or(true) {
                        let _ = w.show();
                        let _ = w.set_focus();
                    }
                    // Still nothing from the page after 20 s: offer to reset WebView2's cache.
                    std::thread::sleep(std::time::Duration::from_secs(15));
                    if !PAGE_READY.load(std::sync::atomic::Ordering::Relaxed) && fatal::page_never_loaded() {
                        w.app_handle().exit(0);
                    }
                });
            }
            memory::watch(&window);
            memory::dark_border(&window);
            clipwatch::start(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            page_ready,
            list_profiles,
            diagnostics,
            prepare_for_update,
            secret_scan,
            agent_usage,
            pty_spawn,
            pty_write,
            pty_write_binary,
            pty_resize,
            pty_ack,
            pty_kill,
            pty_reset,
            clipboard_read,
            clipboard_write,
            git_info,
            git_changes,
            git_diff,
            git_worktree_add,
            open_folder,
            open_in_editor,
            load_json,
            save_json,
            path_exists,
            home_dir,
            os_build,
            take_launch_request,
            app_info,
            code_list_dir,
            code_list_files,
            code_read,
            code_write,
            code_watch,
            code_unwatch,
            ollama_status,
            ollama_start,
            openrouter_set_key,
            openrouter_clear_key,
            openrouter_status,
            openrouter_models,
            clipboard_watch,
            clipboard_is_sensitive,
            checkpoint_create,
            checkpoint_list,
            checkpoint_restore,
            checkpoint_delete,
            checkpoint_stat,
            usage_snapshot,
            explorer_status,
            explorer_install,
            explorer_remove,
        ])
        .build(tauri::generate_context!());
    let app = match app {
        Ok(app) => app,
        Err(e) => {
            fatal::report(&e.to_string());
            std::process::exit(1);
        }
    };

    app.run(|handle, event| {
        if let RunEvent::Exit = event {
            system::flush_stores();
            handle.state::<pty::PtyState>().kill_all();
            proctree::kill_own_console_hosts();
        }
    });
}
