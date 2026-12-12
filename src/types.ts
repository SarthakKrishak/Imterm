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

export interface ShellProfile {
  id: string;
  name: string;
  kind: "pwsh" | "powershell" | "cmd" | "gitbash" | "wsl" | string;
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
  clipboardMax: number;
  autoCheckpoint: boolean;
  openrouterModel: string;
  defaultProvider: Provider;
  /** Local model (Ollama) agents start on when the provider is "ollama". */
  ollamaModel: string;
  customAgents: CustomAgent[];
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
