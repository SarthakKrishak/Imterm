import { createWriteQueue } from "./writeQueue";
import { Channel, invoke } from "@tauri-apps/api/core";
import type { ChangedFile, Checkpoint, CompareResult, CustomAgent, PullRequest, SavedAccount, FoundSkill, GitInfo, InstalledSkill, KeyStatus, MenuStatus, OllamaStatus, OpenRequest, OrModel, PlanProvider, PlanUsage, Profiles, RemoteStatus, SkillPreview, SshConfigHost, SshTarget, Team, TeamLogChunk, Usage } from "@/types";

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
  /** Connect to this machine instead of starting a local shell. */
  ssh?: SshTarget;
}

const { saveStore, finishWrites, protectStore } = createWriteQueue(
  (name, value) => invoke<void>("save_json", { name, value }),
  (message) => { void import("@/state/store").then(({ toast }) => toast(message, "error")); },
);
export { finishWrites, protectStore };

export const api = {
  listProfiles: (customAgents: CustomAgent[]) => invoke<Profiles>("list_profiles", { customAgents }),
  /** Count this PC as one that uses Termium (at most once a day), or take it out of the count. */
  countPc: (on: boolean) => invoke<void>("count_pc", { on }),
  /** Host names in ~/.ssh/config. */
  sshConfigHosts: () => invoke<SshConfigHost[]>("ssh_config_hosts"),
  /** Rejects with what's wrong with a host's fields; doesn't connect. */
  sshCheck: (host: SshTarget) => invoke<void>("ssh_check", { host }),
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
  compareHead: (path: string) => invoke<{ root: string; sha: string; branch: string | null; dirty: boolean }>("compare_head", { path }),
  compareResult: (dir: string, base: string) => invoke<CompareResult>("compare_result", { dir, base }),
  compareFileDiff: (dir: string, base: string, file: string) => invoke<string>("compare_file_diff", { dir, base, file }),
  compareApply: (repo: string, dir: string, base: string, label: string) =>
    invoke<{ files: number; conflicts: string[]; checkpoint: string | null }>("compare_apply", { repo, dir, base, label }),
  compareRemove: (repo: string, dir: string, branch: string) => invoke<void>("compare_remove", { repo, dir, branch }),
  previewOpen: (url: string) => invoke<void>("preview_open", { url }),
  /** Whether something is running at each address. */
  previewProbe: (urls: string[]) => invoke<boolean[]>("preview_probe", { urls }),
  accountsList: (provider: PlanProvider) => invoke<SavedAccount[]>("accounts_list", { provider }),
  accountSave: (provider: PlanProvider, label: string) => invoke<SavedAccount>("account_save", { provider, label }),
  accountSwitch: (provider: PlanProvider, id: string) => invoke<void>("account_switch", { provider, id }),
  accountRemove: (provider: PlanProvider, id: string) => invoke<void>("account_remove", { provider, id }),
  accountRename: (provider: PlanProvider, id: string, label: string) => invoke<void>("account_rename", { provider, id, label }),
  ghStatus: (path: string) => invoke<{ installed: boolean; signedIn: boolean; githubRemote: boolean }>("gh_status", { path }),
  ghPr: (path: string) => invoke<PullRequest | null>("gh_pr", { path }),
  ghPrCreate: (path: string, title: string, body: string, draft: boolean) => invoke<string>("gh_pr_create", { path, title, body, draft }),
  ghFailingChecks: (path: string) => invoke<string>("gh_failing_checks", { path }),
  ghReviewComments: (path: string) => invoke<string>("gh_review_comments", { path }),
  gitCommitAll: (path: string, message: string) => invoke<string>("git_commit_all", { path, message }),
  openFolder: (path: string) => invoke<void>("open_folder", { path }),
  openInEditor: (editor: string | undefined, file: string, line?: number, col?: number) =>
    invoke<void>("open_in_editor", { editor: editor || null, file, line: line ?? null, col: col ?? null }),
  loadJson: <T>(name: "settings" | "session") => invoke<T | null>("load_json", { name }),
  saveJson: (name: "settings" | "session", value: unknown) => saveStore(name, value),
  pathExists: (path: string) => invoke<boolean>("path_exists", { path }),
  homeDir: () => invoke<string>("home_dir"),
  osBuild: () => invoke<number>("os_build"),
  takeLaunchRequest: () => invoke<OpenRequest | null>("take_launch_request"),
  explorerStatus: () => invoke<MenuStatus>("explorer_status"),
  agentUsage: (agent: string, cwd: string, sinceMs: number) =>
    invoke<{ tokens: number; output: number; planPercent: number | null; planResetsAt: number | null } | null>("agent_usage", { agent, cwd, sinceMs }),
  planUsage: (provider: PlanProvider, force: boolean) => invoke<PlanUsage | null>("plan_usage", { provider, force }),
  agentTeam: (cwd: string, sinceMs: number) => invoke<Team | null>("agent_team", { cwd, sinceMs }),
  agentTeamLog: (cwd: string, session: string, agent: string, from: number) => invoke<TeamLogChunk>("agent_team_log", { cwd, session, agent, from }),
  skillsList: (project?: string) => invoke<InstalledSkill[]>("skills_list", { project: project ?? null }),
  skillsSearch: (query: string) => invoke<FoundSkill[]>("skills_search", { query }),
  skillsPreview: (source: string, skillId: string) => invoke<SkillPreview>("skills_preview", { source, skillId }),
  skillsInstall: (source: string, skillId: string, commit: string) => invoke<InstalledSkill>("skills_install", { source, skillId, commit }),
  skillsRemove: (path: string) => invoke<void>("skills_remove", { path }),
  skillsWatch: (project?: string) => invoke<void>("skills_watch", { project: project ?? null }),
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
  codeHead: (root: string, rel: string) => invoke<{ status: "tracked" | "new" | "none"; text: string | null }>("code_head", { root, rel }),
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
  saveAny: (name: "clipboard" | "snippets", value: unknown) => saveStore(name, value),
  usageSnapshot: () => invoke<Usage>("usage_snapshot"),
  // Remote control from a phone (src-tauri/src/remote.rs, lib/remote.ts)
  remoteStatus: () => invoke<RemoteStatus>("remote_status"),
  remoteStart: (port: number) => invoke<RemoteStatus>("remote_start", { port }),
  remoteStop: () => invoke<RemoteStatus>("remote_stop"),
  remotePair: (ip: string) => invoke<{ url: string; qr: string }>("remote_pair", { ip }),
  remoteResetKey: () => invoke<RemoteStatus>("remote_reset_key"),
  remoteKick: (id: number) => invoke<void>("remote_kick", { id }),
  remoteState: (json: string) => invoke<void>("remote_state", { json }),
  remoteBegin: (req: number, pty: number) => invoke<number>("remote_begin", { req, pty }),
  remoteSnapshot: (req: number, data: string, parsed: number, cols: number, rows: number) => invoke<void>("remote_snapshot", { req, data, parsed, cols, rows }),
  remoteFail: (req: number, message: string) => invoke<void>("remote_fail", { req, message }),
  remoteReply: (phone: number, json: string) => invoke<void>("remote_reply", { phone, json }),
  remoteResized: (pty: number, cols: number, rows: number) => invoke<void>("remote_resized", { pty, cols, rows }),
};
