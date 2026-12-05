import { shortCount } from "@/lib/agentusage";
import { memo, useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import { Bell, ChevronDown, ChevronRight, ClipboardList, FolderPlus, GitCompareArrows, Keyboard, LayoutGrid, MessageSquareText, Plus, Settings as SettingsIcon, X } from "lucide-react";
import { useStore, setUi, get, agentName } from "@/state/store";
import * as A from "@/state/actions";
import { api } from "@/lib/api";
import { cleanTitle, elapsed } from "@/lib/util";
import type { PaneInfo, Space } from "@/types";
import { AgentGlyph, SpaceDot } from "@/ui/icons";
import { Badge, IconButton, Status, STATE_LABEL } from "@/ui/primitives";

function useNow(ms = 15_000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

function NavItem({ icon, label, active, onClick, trail, keys }: { icon: ReactNode; label: string; active?: boolean; onClick: () => void; trail?: ReactNode; keys?: string }) {
  return (
    <button className={`nav-row ${active ? "active" : ""}`} onClick={onClick} data-tip={keys ? `${label}|${keys}` : undefined}>
      {icon}
      <span className="nav-label">{label}</span>
      <span className="nav-trail">{trail}</span>
    </button>
  );
}

function Section({ title, action, children, count }: { title: string; action?: ReactNode; children: ReactNode; count?: number }) {
  const [open, setOpen] = useState(true);
  return (
    <section className="sb-section">
      <div className="sb-head">
        <button className="sb-head-btn" onClick={() => setOpen(!open)} aria-expanded={open}>
          <span>{title}</span>
          {count != null && count > 0 && <span className="count">{count}</span>}
          {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        </button>
        {action}
      </div>
      {open && <div>{children}</div>}
    </section>
  );
}

const SpaceRow = memo(function SpaceRow({ space, active }: { space: Space; active: boolean }) {
  const git = useStore((s) => s.git[space.id]);
  const stats = useStore(useShallow((s) => {
    let needs = 0, working = 0, tabs = 0;
    for (const id in s.panes) {
      const p = s.panes[id];
      if (p.spaceId !== space.id) continue;
      if (p.state === "needs_you") needs++;
      if (p.state === "working") working++;
    }
    for (const t of s.tabs) if (t.spaceId === space.id) tabs++;
    return { needs, working, tabs };
  }));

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

  return (
    <button className={`nav-row ${active ? "active" : ""}`} onMouseDown={(e) => e.button === 0 && A.selectSpace(space.id)} onContextMenu={menu} data-tip={space.path}>
      <SpaceDot color={space.color} />
      <span className="nav-label">{space.name}</span>
      <span className="nav-trail">
        {stats.needs > 0 ? <Badge n={stats.needs} tone="attention" />
          : stats.working > 0 ? <Status state="working" size={7} />
          : git?.branch && git.branch !== space.name ? <span className="nav-branch">{git.branch}</span>
          : stats.tabs > 0 ? <span className="count">{stats.tabs}</span> : null}
      </span>
    </button>
  );
});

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
      className={`agent-row ${focused ? "active" : ""}`}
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

  const grouped = spaces
    .map((sp) => ({ sp, list: agents.filter((a) => a.spaceId === sp.id).sort((a, b) => a.createdAt - b.createdAt) }))
    .filter((g) => g.list.length);

  return (
    <aside className="sidebar" style={{ width }}>
      <button
        className="sb-new"
        data-tip="Start an agent or a shell|Ctrl+Shift+Space"
        onClick={(e) => {
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          setUi({ launcher: { x: r.left, y: r.bottom + 6 } });
        }}
      >
        <Plus size={16} />
        <span>New session</span>
        <ChevronDown size={14} className="muted" />
      </button>

      <NavItem icon={<LayoutGrid size={16} />} label="Overview" keys="Ctrl+Shift+M" active={ui.overview} onClick={() => setUi({ overview: !ui.overview })} trail={agents.length ? <span className="count">{agents.length}</span> : null} />
      <NavItem icon={<Bell size={16} />} label="Inbox" keys="Ctrl+Shift+A" active={ui.inbox} onClick={() => panel("inbox")} trail={<Badge n={needs} tone="attention" />} />
      <NavItem icon={<GitCompareArrows size={16} />} label="Changes" keys="Ctrl+Shift+G" active={ui.changes} onClick={() => panel("changes")} trail={changed ? <span className="count">{changed}</span> : null} />
      <NavItem icon={<ClipboardList size={16} />} label="Clipboard" keys="Ctrl+Shift+Y" active={ui.clipboard} onClick={() => panel("clipboard")} trail={clipCount ? <span className="count">{clipCount}</span> : null} />
      <NavItem icon={<MessageSquareText size={16} />} label="Composer" keys="Ctrl+Shift+Enter" active={ui.composer} onClick={() => setUi({ composer: !ui.composer })} />

      <div className="sb-scroll">
        <Section title="Spaces" action={<IconButton size="xs" tip="Open folder as space|Ctrl+Shift+O" onClick={() => A.addSpaceFromDialog()}><FolderPlus size={14} /></IconButton>}>
          {spaces.map((sp) => <SpaceRow key={sp.id} space={sp} active={sp.id === activeSpaceId} />)}
        </Section>

        <Section title="Agents" count={agents.length}>
          {grouped.length === 0 && (
            <div className="sb-empty">
              Agents you start appear here with live status. Start one from <b>New session</b>, or type <span className="mono">claude</span> in any shell.
            </div>
          )}
          {grouped.map(({ sp, list }) => (
            <div key={sp.id} className="agent-group">
              {spaces.length > 1 && <div className="agent-group-label">{sp.name}</div>}
              {list.map((p) => <AgentRow key={p.id} p={p} now={now} />)}
            </div>
          ))}
        </Section>
      </div>

      <div className="sb-foot">
        <NavItem icon={<SettingsIcon size={16} />} label="Settings" keys="Ctrl+," onClick={() => setUi({ settings: true })} />
        <NavItem icon={<Keyboard size={16} />} label="Keyboard shortcuts" onClick={() => setUi({ settings: true, settingsSection: "shortcuts" })} />
      </div>
    </aside>
  );
}
