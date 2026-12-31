export type AgentState = "working" | "needs_you" | "done" | "idle" | "none";

export type SplitDir = "row" | "col"; // row = side by side, col = stacked

export type LayoutNode =
  | { type: "leaf"; paneId: string }
  | { type: "split"; id: string; dir: SplitDir; ratio: number; a: LayoutNode; b: LayoutNode };

export interface Space {
  id: string;
  name: string;
  path: string;
  /** Index into SPACE_COLORS, or -1 for no colour. */
  color: number;
  /** The group it's clubbed into (see SpaceGroup). Pinned spaces are never grouped. */
  groupId?: string;
  activeTabId?: string;
  /** Pinned to the tiles at the top of the sidebar. Pinned spaces come first in `spaces`. */
  pinned?: boolean;
  /** Its agents are folded away in the sidebar. */
  collapsed?: boolean;
}

/**
 * Spaces clubbed together, like a browser's tab groups: a named, coloured label in the
 * sidebar that folds its spaces away. Its members always sit next to each other in `spaces`.
 */
export interface SpaceGroup {
  id: string;
  name: string;
  /** Index into SPACE_COLORS. */
  color: number;
  collapsed?: boolean;
}

export interface Tab {
  id: string;
  spaceId: string;
  name?: string;
  root: LayoutNode;
  activePaneId: string;
  zoomed?: boolean;
}

export interface PaneInfo {
  id: string;
  tabId: string;
  spaceId: string;
  profileId: string;
  /** set when launched as an agent, or when we detect an agent running inside a shell */
  agentId?: string;
  launchedAgent?: boolean;
  cwd: string;
  title: string;
  titleSpinning: boolean;
  ptyId?: number;
  state: AgentState;
  stateSince: number;
  exited?: number | null;
  progress?: { state: number; value: number };
  createdAt: number;
  resume?: boolean;
  /** "openrouter" when the agent was started on an OpenRouter model */
  provider?: string;
  model?: string;
  /** live one-line summary of what the agent is doing (from its screen) */
  activity?: string;
  /** Tokens this agent's conversation has used (Claude Code, Codex), from their logs. */
  usage?: { tokens: number; output: number; planPercent?: number; planResetsAt?: number };
  /** true once the agent has worked at least once: only then is there a conversation to resume */
  used?: boolean;
  /** Set while this pane runs Termium's installer for that agent (not saved in the session). */
  installAgent?: string;
  /** Sized to a phone that's controlling it (lib/remote.ts); not saved. */
  remote?: boolean;
}

/** One prompt given to several agents, each in its own git worktree (src/features/compare). */
export interface CompareRun {
  id: string;
  prompt: string;
  /** The repo's main folder, and the commit every agent started from. */
  repoRoot: string;
  baseSha: string;
  baseBranch: string | null;
  /** The space it was started from (the result is applied to that repo). */
  sourceSpaceId: string;
  createdAt: number;
  entries: CompareEntry[];
}

export interface CompareEntry {
  agentId: string;
  branch: string;
  dir: string;
  spaceId: string;
  /** When its result was applied to the main folder. */
  appliedAt?: number;
}

export interface CompareResult {
  files: ChangedFile[];
  added: number;
  removed: number;
  commits: number;
}

/** The pull request for a branch, from the GitHub CLI (src-tauri/src/github.rs). */
export interface PullRequest {
  number: number;
  title: string;
  url: string;
  state: "OPEN" | "CLOSED" | "MERGED";
  draft: boolean;
  review: "APPROVED" | "CHANGES_REQUESTED" | "REVIEW_REQUIRED" | null;
  checks: { name: string; state: "pass" | "fail" | "pending" | "skipped"; url: string | null }[];
  comments: number;
  base: string;
}

/** A note on one line of a diff, to send back to the agent that wrote it. */
export interface ReviewNote {
  id: string;
  file: string;
  /** Line in the new file, or in the old one for a removed line. */
  line: number;
  side: "new" | "old";
  code: string;
  text: string;
}

/** A saved Claude / ChatGPT sign-in to switch to (src-tauri/src/accounts.rs). */
export interface SavedAccount {
  id: string;
  provider: PlanProvider;
  label: string;
  email: string | null;
  plan: string | null;
  savedAt: number;
  /** The agent is signed in to it now. */
  active: boolean;
}

/** An agent whose subscription plan limits Termium can show (src-tauri/src/planusage.rs). */
export type PlanProvider = "claude" | "codex";

export interface PlanWindow {
  key: string;
  label: string;
  /** 0–100 */
  usedPercent: number;
  /** unix ms */
  resetsAt: number | null;
  windowMinutes: number | null;
}

export interface PlanUsage {
  provider: PlanProvider;
  signedIn: boolean;
  plan: string | null;
  windows: PlanWindow[];
  extra: { enabled: boolean; usedPercent: number | null } | null;
  /** "live": the provider's usage API. "log": what Codex wrote in its session logs. */
  source: "live" | "log";
  /** When the numbers were true (unix ms); 0 when there are none. */
  updatedAt: number;
  error: string | null;
}

export interface ShellProfile {
  id: string;
  name: string;
  kind: "pwsh" | "powershell" | "cmd" | "gitbash" | "wsl" | "ssh" | string;
  program: string;
  args: string[];
}

export interface AgentDef {
  id: string;
  name: string;
  command: string;
  installed: boolean;
  path?: string | null;
  installHint: string;
  resumeArgs?: string | null;
}

/** A machine to open terminals on, saved in Settings (src-tauri/src/ssh.rs). */
export interface SshHost {
  id: string;
  name: string;
  host: string;
  user: string;
  port: number | null;
  keyFile: string;
  /** Where to start and what to run there. */
  folder: string;
  command: string;
  /** Its ports to reach on this PC: "3000, 8080:3000". */
  forwards: string;
  /** More ssh options, as on a command line. */
  options: string;
}

/** What ssh.rs connects to: a saved host's fields, or a name from ~/.ssh/config. */
export type SshTarget = { alias: string } | Omit<SshHost, "id" | "name">;

export interface SshConfigHost {
  alias: string;
  detail: string;
}

export interface CustomAgent {
  id: string;
  name: string;
  command: string;
}

export interface Profiles {
  shells: ShellProfile[];
  agents: AgentDef[];
  editor?: string | null;
}

export interface GitInfo {
  isRepo: boolean;
  root?: string | null;
  branch?: string | null;
  changed: number;
}

export interface ChangedFile {
  path: string;
  status: string;
  added?: number | null;
  removed?: number | null;
}

export interface Settings {
  fontFamily: string;
  fontSize: number;
  lineHeight: number;
  letterSpacing: number;
  theme: string;
  cursorStyle: "bar" | "block" | "underline";
  cursorBlink: boolean;
  scrollback: number;
  defaultProfile: string;
  notifications: boolean;
  notifySound: boolean;
  /** 0–1, for the attention chime */
  notifyVolume: number;
  shiftEnterNewline: boolean;
  /** Type "continue" into agents that don't resume by themselves when their usage limit resets. */
  resumeAfterLimit: boolean;
  copyOnSelect: boolean;
  rightClickPaste: boolean;
  editor: string;
  resumeAgents: boolean;
  restoreSession: boolean;
  confirmCloseWorking: boolean;
  sidebarWidth: number;
  /** Width of the Code view in pixels. */
  codeWidth: number;
  /** The Code view opens each file as an agent edits it. */
  codeFollow: boolean;
  /** Sidebar sections the user folded ("spaces"). */
  sidebarCollapsed: string[];
  webgl: boolean;
  dimInactive: boolean;
  showStatusBar: boolean;
  settingsVersion?: number;
  onboarded: boolean;
  /** The Termium version whose "What's new" the user has seen ("" before the first one). */
  lastSeenVersion: string;
  explorerMenu: boolean;
  clipboardHistory: boolean;
  /** Count this PC as one that uses Termium (src-tauri/src/usercount.rs). */
  countMe: boolean;
  clipboardMax: number;
  autoCheckpoint: boolean;
  openrouterModel: string;
  defaultProvider: Provider;
  /** Local model (Ollama) agents start on when the provider is "ollama". */
  ollamaModel: string;
  customAgents: CustomAgent[];
  sshHosts: SshHost[];
  /** Phones on the network may control Termium (src-tauri/src/remote.rs). */
  remoteEnabled: boolean;
  remotePort: number;
}

/** Remote access, as the backend reports it (remote.rs → Status). */
export interface RemotePhone { id: number; device: string; addr: string; since: number }
export interface RemoteStatus {
  running: boolean;
  port: number;
  addresses: { ip: string; name: string; kind: "lan" | "tailscale" | "virtual" | "other" }[];
  phones: RemotePhone[];
  host: string;
}

export interface OpenRequest {
  cwd?: string | null;
  agent?: string | null;
}

export interface MenuStatus {
  installed: boolean;
  exeMatches: boolean;
  exe: string;
}

export interface ClipItem {
  id: string;
  text: string;
  at: number;
  source: "termium" | "windows";
  pinned?: boolean;
}

export interface Snippet {
  id: string;
  name: string;
  text: string;
}

export interface Checkpoint {
  id: string;
  sha: string;
  label: string;
  at: number;
}

export interface KeyStatus {
  configured: boolean;
  valid: boolean;
  hint?: string | null;
  label?: string | null;
  usage?: number | null;
  limit?: number | null;
  isFreeTier?: boolean | null;
  error?: string | null;
}

/** Where an agent's model runs: its own login, OpenRouter, or a local model through Ollama. */
export type Provider = "account" | "openrouter" | "ollama";

export interface LocalModel {
  name: string;
  size: number;
  family?: string | null;
  params?: string | null;
  quant?: string | null;
  modified?: string | null;
}
export interface OllamaStatus {
  installed: boolean;
  path?: string | null;
  running: boolean;
  version?: string | null;
  models: LocalModel[];
}

export interface OrModel {
  id: string;
  name: string;
  context?: number | null;
  promptPrice?: number | null;
  completionPrice?: number | null;
}

/** A subagent or teammate of a Claude Code session (backend: src-tauri/src/team.rs). */
export interface TeamAgent {
  id: string;
  kind: string;
  description: string;
  model?: string | null;
  finished: boolean;
  active: boolean;
  started: number;
  modified: number;
}
export interface Team { session: string; agents: TeamAgent[] }
export interface TeamLogEntry { kind: "prompt" | "text" | "tool" | "result"; text: string; detail?: string | null; error: boolean; at?: string | null }
export interface TeamLogChunk { entries: TeamLogEntry[]; next: number; size: number; reset: boolean }

/** Claude Code skills (backend: src-tauri/src/skills.rs). */
export interface InstalledSkill {
  name: string;
  description: string;
  scope: "personal" | "claude.ai" | "plugin" | "project";
  plugin?: string | null;
  path: string;
  removable: boolean;
  origin?: string | null;
}
export interface FoundSkill { id: string; source: string; skillId: string; name: string; installs: number }
export interface SkillPreview {
  commit: string;
  name: string;
  description: string;
  source: string;
  skillId: string;
  repoPath: string;
  url: string;
  files: number;
  bytes: number;
  hasScripts: boolean;
  content: string;
  installed: boolean;
}

/** Termium's resource usage (backend: src-tauri/src/usage.rs). CPU is % of the whole machine. */
export interface UsageProc {
  pid: number;
  name: string;
  cpu: number;
  mem: number;
  threads: number;
  ptyId?: number | null;
}

export interface UsageGroup {
  kind: "app" | "ui" | "hosts" | "pane";
  ptyId?: number | null;
  cpu: number;
  mem: number;
  procs: number;
}

export interface Usage {
  cpuCount: number;
  systemCpu: number;
  systemMemUsed: number;
  systemMemTotal: number;
  termiumCpu: number;
  termiumMem: number;
  procs: number;
  threads: number;
  groups: UsageGroup[];
  top: UsageProc[];
}
