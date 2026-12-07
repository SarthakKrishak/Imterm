import { Channel, invoke } from "@tauri-apps/api/core";
import type { ChangedFile, Checkpoint, CustomAgent, GitInfo, KeyStatus, MenuStatus, OllamaStatus, OpenRequest, OrModel, Profiles, Usage } from "@/types";

export interface SpawnRequest {
  profileId: string;
  agentId?: string;
  cwd?: string;
  resume?: boolean;
  cols: number;
  rows: number;
  provider?: string;
  model?: string;
  /** Run Termium's installer for this agent instead of a shell. */
  install?: string;
}

export const api = {
  listProfiles: (customAgents: CustomAgent[]) => invoke<Profiles>("list_profiles", { customAgents }),
  spawn: (req: SpawnRequest, onData: Channel<ArrayBuffer>) => invoke<number>("pty_spawn", { req, onData }),
  write: (id: number, data: string) => invoke<void>("pty_write", { id, data }),
  writeBinary: (id: number, data: string) => invoke<void>("pty_write_binary", { id, data }),
  resize: (id: number, cols: number, rows: number) => invoke<void>("pty_resize", { id, cols, rows }),
  ack: (id: number, bytes: number) => invoke<void>("pty_ack", { id, bytes }),
  kill: (id: number) => invoke<void>("pty_kill", { id }),
  /** End PTYs left over from a previous page (reload or crashed webview). */
  resetPtys: () => invoke<number>("pty_reset"),
  clipboardRead: () => invoke<{ text?: string | null; imagePath?: string | null }>("clipboard_read"),
  clipboardWrite: (text: string) => invoke<void>("clipboard_write", { text }),
  gitInfo: (path: string) => invoke<GitInfo>("git_info", { path }),
  gitChanges: (path: string) => invoke<ChangedFile[]>("git_changes", { path }),
  gitDiff: (path: string, file: string, untracked: boolean) => invoke<string>("git_diff", { path, file, untracked }),
  worktreeAdd: (repo: string, branch: string) => invoke<string>("git_worktree_add", { repo, branch }),
  openFolder: (path: string) => invoke<void>("open_folder", { path }),
  openInEditor: (editor: string | undefined, file: string, line?: number, col?: number) =>
    invoke<void>("open_in_editor", { editor: editor || null, file, line: line ?? null, col: col ?? null }),
  loadJson: <T>(name: "settings" | "session") => invoke<T | null>("load_json", { name }),
  saveJson: (name: "settings" | "session", value: unknown) => invoke<void>("save_json", { name, value }),
  pathExists: (path: string) => invoke<boolean>("path_exists", { path }),
  homeDir: () => invoke<string>("home_dir"),
  osBuild: () => invoke<number>("os_build"),
  takeLaunchRequest: () => invoke<OpenRequest | null>("take_launch_request"),
  explorerStatus: () => invoke<MenuStatus>("explorer_status"),
  agentUsage: (agent: string, cwd: string, sinceMs: number) =>
    invoke<{ tokens: number; output: number; planPercent: number | null; planResetsAt: number | null } | null>("agent_usage", { agent, cwd, sinceMs }),
  secretScan: (path: string) => invoke<{ file: string; line: number; preview: string }[]>("secret_scan", { path }),
  prepareForUpdate: () => invoke<void>("prepare_for_update"),
  diagnostics: () => invoke<{ git: string | null; conptyBundled: boolean; webview: string | null; configDir: string; configWritable: boolean }>("diagnostics"),
  explorerInstall: (agents: { id: string; name: string }[]) => invoke<MenuStatus>("explorer_install", { agents }),
  explorerRemove: () => invoke<MenuStatus>("explorer_remove"),
  appInfo: () => invoke<{ version: string; configDir: string; profile?: string | null; isRelease: boolean }>("app_info"),
  openrouterSetKey: (key: string) => invoke<KeyStatus>("openrouter_set_key", { key }),
  openrouterClearKey: () => invoke<void>("openrouter_clear_key"),
  openrouterStatus: () => invoke<KeyStatus>("openrouter_status"),
  openrouterModels: () => invoke<OrModel[]>("openrouter_models"),
  codeListDir: (root: string, rel: string) => invoke<{ name: string; path: string; dir: boolean }[]>("code_list_dir", { root, rel }),
  codeListFiles: (root: string) => invoke<string[]>("code_list_files", { root }),
  codeRead: (root: string, rel: string) => invoke<{ text: string | null; size: number; mtime: number; binary: boolean; notUtf8: boolean }>("code_read", { root, rel }),
  codeWrite: (root: string, rel: string, text: string, expected: number | null) => invoke<number>("code_write", { root, rel, text, expected }),
  codeWatch: (root: string) => invoke<void>("code_watch", { root }),
  codeUnwatch: () => invoke<void>("code_unwatch"),
  ollamaStatus: () => invoke<OllamaStatus>("ollama_status"),
  ollamaStart: () => invoke<void>("ollama_start"),
  clipboardWatch: (enabled: boolean) => invoke<void>("clipboard_watch", { enabled }),
  clipboardIsSensitive: (text: string) => invoke<boolean>("clipboard_is_sensitive", { text }),
  checkpointCreate: (path: string, label: string, force: boolean) => invoke<Checkpoint | null>("checkpoint_create", { path, label, force }),
  checkpointList: (path: string) => invoke<Checkpoint[]>("checkpoint_list", { path }),
  checkpointRestore: (path: string, sha: string) => invoke<{ safety?: Checkpoint | null; safetyNew: boolean; keptNewFiles: string[] }>("checkpoint_restore", { path, sha }),
  checkpointDelete: (path: string, id: string) => invoke<void>("checkpoint_delete", { path, id }),
  checkpointStat: (path: string, sha: string) => invoke<{ files: number; added: number; removed: number }>("checkpoint_stat", { path, sha }),
  loadAny: <T>(name: "clipboard" | "snippets") => invoke<T | null>("load_json", { name }),
  saveAny: (name: "clipboard" | "snippets", value: unknown) => invoke<void>("save_json", { name, value }),
  usageSnapshot: () => invoke<Usage>("usage_snapshot"),
};
