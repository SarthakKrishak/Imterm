import { shortCount } from "@/lib/agentusage";
import { memo, useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import { Bell, ClipboardList, Folder, FolderGit2, FolderPlus, GitCompareArrows, Keyboard, LayoutGrid, MessageSquareText, Plus, Settings as SettingsIcon, X } from "lucide-react";
import { useStore, setUi, get, agentName } from "@/state/store";
import * as A from "@/state/actions";
import { api } from "@/lib/api";
import { cleanTitle, elapsed, SPACE_COLORS } from "@/lib/util";
import type { PaneInfo, Space } from "@/types";
import { AgentGlyph } from "@/ui/icons";
import { Badge, IconButton, Status, STATE_LABEL } from "@/ui/primitives";

// The sidebar is a stack of space cards: each folder you work in, with its agents running in
// a lane under it. Tools sit above; settings below.

function useNow(ms = 15_000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

function NavItem({ icon, label, active, onClick, trail }: { icon: ReactNode; label: string; active?: boolean; onClick: () => void; trail?: ReactNode }) {
  return (
    <button className={`nav-row ${active ? "active" : ""}`} onClick={onClick} aria-pressed={active}>
      {icon}
      <span className="nav-label">{label}</span>
      <span className="nav-trail">{trail}</span>
    </button>
  );
}

function openLauncher(e: MouseEvent, spaceId?: string) {
  if (spaceId) A.selectSpace(spaceId);
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
  setUi({ launcher: { x: r.left, y: r.bottom + 6 } });
}

function usageTip(u: NonNullable<PaneInfo["usage"]>) {
  const lines = [`${u.tokens.toLocaleString()} tokens in this conversation (${u.output.toLocaleString()} written by the agent, the rest read, mostly from cache)`];
  if (u.planPercent != null) {
    const when = u.planResetsAt ? new Date(u.planResetsAt).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" }) : null;
    lines.push(`Plan: ${Math.round(u.planPercent)}% used${when ? ` · resets ${when}` : ""}`);
  }
  return lines.join(" · ");
}

const AgentRow = memo(function AgentRow({ p, now }: { p: PaneInfo; now: number }) {
  const name = useStore((s) => agentName(s, p));
  const focused = useStore((s) => s.focusedPaneId === p.id);
  const timer = useRef<number | null>(null);
  const task = cleanTitle(p.title);
  const title = task && task !== name ? task : name;
  const line = p.state === "needs_you" ? "Waiting for your input" : p.activity || (p.ptyId == null ? "Not started · click to resume" : STATE_LABEL[p.state] || "Idle");
  const onEnter = (e: MouseEvent) => {
    const y = (e.currentTarget as HTMLElement).getBoundingClientRect().top;
    if (timer.current) clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setUi({ peek: { paneId: p.id, y } }), 420);
  };
  const onLeave = () => {
    if (timer.current) clearTimeout(timer.current);
    if (get().ui.peek?.paneId === p.id) setUi({ peek: null });
  };
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  return (
    <div
      className={`agent-row st-row-${p.state} ${focused ? "active" : ""}`}
      onMouseDown={(e) => { if (e.button !== 0) return; setUi({ peek: null }); A.focusPane(p.id); }}
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
      role="button"
    >
      <AgentGlyph id={p.agentId} size={16} />
      <span className="ar-main">
        <span className="ar-title">{title}</span>
        <span className={`ar-line ${p.state === "needs_you" ? "attention" : ""}`}>{line}</span>
      </span>
      <span className="ar-trail">
        <Status state={p.state} size={7} />
        <span className="ar-time">{elapsed(p.stateSince, now)}</span>
        {p.usage && <span className="ar-tokens" data-tip={usageTip(p.usage)}>{shortCount(p.usage.tokens)}</span>}
      </span>
      <IconButton size="xs" className="ar-close" tip="Close agent" onMouseDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); A.closePane(p.id); }}>
        <X size={12} />
      </IconButton>
    </div>
  );
});

const SpaceCard = memo(function SpaceCard({ space, active, agents, now }: { space: Space; active: boolean; agents: PaneInfo[]; now: number }) {
  const git = useStore((s) => s.git[space.id]);
  const shells = useStore((s) => {
    let n = 0;
    for (const id in s.panes) if (s.panes[id].spaceId === space.id && !s.panes[id].agentId) n++;
    return n;
  });
  const needs = agents.filter((p) => p.state === "needs_you").length;
  const working = agents.some((p) => p.state === "working");
  const color = SPACE_COLORS[space.color % SPACE_COLORS.length];

  const menu = (e: MouseEvent) => {
    e.preventDefault();
    const s = get();
    const installed = s.profiles.agents.filter((a) => a.installed);
    setUi({
      menu: {
        x: e.clientX,
        y: e.clientY,
        items: [
          ...installed.slice(0, 5).map((a) => ({ label: `New ${a.name}`, action: () => { A.selectSpace(space.id); A.launchAgent(a.id, { spaceId: space.id }); } })),
          ...(git?.isRepo ? [{ separator: true, label: "" }, ...installed.slice(0, 3).map((a) => ({ label: `New ${a.name} in worktree…`, action: () => A.newWorktreeAgent(a.id, space.id) }))] : []),
          { separator: true, label: "" },
          { label: "Reveal in Explorer", action: () => api.openFolder(space.path).catch(() => {}) },
          { label: "Open in editor", action: () => api.openInEditor(s.settings.editor || s.profiles.editor || undefined, space.path).catch(() => {}) },
          { label: "Rename…", action: () => A.renameSpace(space.id) },
          { separator: true, label: "" },
          { label: "Remove space", danger: true, action: () => A.removeSpace(space.id) },
        ],
      },
    });
  };

  const Icon = git?.isRepo ? FolderGit2 : Folder;
  return (
    <div className={`space-card ${active ? "active" : ""}`} style={{ ["--sc" as string]: color }}>
      <button className="sc-head" onMouseDown={(e) => e.button === 0 && A.selectSpace(space.id)} onContextMenu={menu} aria-current={active}>
        <span className="sc-icon"><Icon size={15} strokeWidth={2} /></span>
        <span className="sc-text">
          <span className="sc-name">{space.name}</span>
          {git?.branch && <span className="sc-branch">{git.branch}</span>}
        </span>
        <span className="sc-trail">
          {needs > 0 ? <Badge n={needs} tone="attention" /> : working ? <Status state="working" size={7} /> : shells > 0 ? <span className="count">{shells}</span> : null}
        </span>
      </button>
      {agents.length > 0 && (
        <div className="sc-lane">
          {agents.map((p) => <AgentRow key={p.id} p={p} now={now} />)}
        </div>
      )}
      {active && agents.length === 0 && (
        <button className="sc-start" onClick={(e) => openLauncher(e, space.id)}>
          <Plus size={13} /> Start an agent here
        </button>
      )}
    </div>
  );
});

export function Sidebar() {
  const spaces = useStore((s) => s.spaces);
  const activeSpaceId = useStore((s) => s.activeSpaceId);
  const width = useStore((s) => s.settings.sidebarWidth);
  const agents = useStore(useShallow((s) => Object.values(s.panes).filter((p) => p.agentId)));
  const changed = useStore((s) => s.git[s.activeSpaceId]?.changed ?? 0);
  const ui = useStore(useShallow((s) => ({ changes: s.ui.changes, inbox: s.ui.inbox, clipboard: s.ui.clipboard, overview: s.ui.overview, composer: s.ui.composer })));
  const clipCount = useStore((s) => s.clips.length);
  const now = useNow();
  const needs = agents.filter((a) => a.state === "needs_you").length;
  const panel = (k: "changes" | "inbox" | "clipboard") => setUi({ changes: false, inbox: false, clipboard: false, [k]: !ui[k] });

  return (
    <aside className="sidebar" style={{ width }}>
      <div className="sb-top">
        <button className="sb-new" onClick={(e) => openLauncher(e)}>
          <Plus size={16} />
          <span>New session</span>
        </button>
        <button className="sb-open" onClick={() => A.addSpaceFromDialog()}>
          <FolderPlus size={15} />
          <span>Open folder</span>
        </button>
      </div>

      <nav className="sb-tools" aria-label="Tools">
        <NavItem icon={<LayoutGrid size={16} />} label="Overview" active={ui.overview} onClick={() => setUi({ overview: !ui.overview })} trail={agents.length ? <span className="count">{agents.length}</span> : null} />
        <NavItem icon={<Bell size={16} />} label="Inbox" active={ui.inbox} onClick={() => panel("inbox")} trail={<Badge n={needs} tone="attention" />} />
        <NavItem icon={<GitCompareArrows size={16} />} label="Changes" active={ui.changes} onClick={() => panel("changes")} trail={changed ? <span className="count">{changed}</span> : null} />
        <NavItem icon={<ClipboardList size={16} />} label="Clipboard" active={ui.clipboard} onClick={() => panel("clipboard")} trail={clipCount ? <span className="count">{clipCount}</span> : null} />
        <NavItem icon={<MessageSquareText size={16} />} label="Composer" active={ui.composer} onClick={() => setUi({ composer: !ui.composer })} />
      </nav>

      <div className="sb-scroll">
        <div className="sb-label">
          <span>Spaces</span>
          {spaces.length > 0 && <span className="count">{spaces.length}</span>}
        </div>
        <div className="space-list">
          {spaces.map((sp) => (
            <SpaceCard
              key={sp.id}
              space={sp}
              active={sp.id === activeSpaceId}
              agents={agents.filter((a) => a.spaceId === sp.id).sort((a, b) => a.createdAt - b.createdAt)}
              now={now}
            />
          ))}
        </div>
      </div>

      <div className="sb-foot">
        <NavItem icon={<SettingsIcon size={16} />} label="Settings" onClick={() => setUi({ settings: true })} />
        <NavItem icon={<Keyboard size={16} />} label="Keyboard shortcuts" onClick={() => setUi({ settings: true, settingsSection: "shortcuts" })} />
      </div>
    </aside>
  );
}
