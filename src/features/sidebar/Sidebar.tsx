import { shortCount } from "@/lib/agentusage";
import { memo, useEffect, useRef, useState, type MouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import {
  Bell, ChevronRight, ChevronsDownUp, ChevronsUpDown, ClipboardList, Folder, FolderGit2, FolderPlus, GitCompareArrows, Keyboard,
  LayoutGrid, MessageSquareText, Pin, Plus, Settings as SettingsIcon, X, FileCode2,
} from "lucide-react";
import { useStore, setUi, get, agentName } from "@/state/store";
import * as A from "@/state/actions";
import { api } from "@/lib/api";
import { cleanTitle, elapsed, SPACE_COLORS } from "@/lib/util";
import type { PaneInfo, Space } from "@/types";
import { AgentGlyph } from "@/ui/icons";
import { Badge, IconButton, Status, STATE_LABEL } from "@/ui/primitives";

// The sidebar, top to bottom: new session and open folder; tools; pinned spaces as tiles (like
// Arc's favourites), with the agents of the pinned space you're in under them; every other space
// as a row that folds its agents away; settings. Spaces are dragged to reorder, and dragged onto
// the tiles to pin them.

function useNow(ms = 15_000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

// No tooltips on rows that already show their name: hover labels are for icon-only buttons.
function NavItem({ icon, label, active, onClick, trail, kbd }: { icon: ReactNode; label: string; active?: boolean; onClick: () => void; trail?: ReactNode; kbd?: string }) {
  return (
    <button className={`nav-row ${active ? "active" : ""}`} onClick={onClick} aria-pressed={active} aria-keyshortcuts={kbd}>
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

const spaceColor = (sp: Space) => SPACE_COLORS[sp.color % SPACE_COLORS.length];

// ── Store slices ───────────────────────────────────────────────────────────
// Each row subscribes to exactly what it shows, so an agent's live activity line re-renders
// that agent's row, not every space.

/** Agent pane ids in a space, oldest first. */
function useSpaceAgents(spaceId: string) {
  return useStore(useShallow((s) => {
    const list: PaneInfo[] = [];
    for (const id in s.panes) if (s.panes[id].spaceId === spaceId && s.panes[id].agentId) list.push(s.panes[id]);
    return list.sort((a, b) => a.createdAt - b.createdAt).map((p) => p.id);
  }));
}

interface Summary { needs: number; working: number; agents: number; shells: number }
function useSpaceSummary(spaceId: string): Summary {
  return useStore(useShallow((s) => {
    const r = { needs: 0, working: 0, agents: 0, shells: 0 };
    for (const id in s.panes) {
      const p = s.panes[id];
      if (p.spaceId !== spaceId) continue;
      if (!p.agentId) { r.shells++; continue; }
      r.agents++;
      if (p.state === "needs_you") r.needs++;
      else if (p.state === "working") r.working++;
    }
    return r;
  }));
}

/** What a space shows at its end: who needs you, else who's working, else how much is open. */
function SpaceTrail({ sum }: { sum: Summary }) {
  if (sum.needs) return <Badge n={sum.needs} tone="attention" />;
  if (sum.working) return <span className="sp-working"><Status state="working" size={7} />{sum.working > 1 && <span className="count">{sum.working}</span>}</span>;
  if (sum.agents) return <span className="count">{sum.agents}</span>;
  if (sum.shells) return <span className="count">{sum.shells}</span>;
  return null;
}

function spaceMenu(e: MouseEvent, space: Space) {
  e.preventDefault();
  const s = get();
  const git = s.git[space.id];
  const installed = s.profiles.agents.filter((a) => a.installed);
  setUi({
    menu: {
      x: e.clientX,
      y: e.clientY,
      items: [
        ...installed.slice(0, 5).map((a) => ({ label: `New ${a.name}`, action: () => { A.selectSpace(space.id); A.launchAgent(a.id, { spaceId: space.id }); } })),
        ...(git?.isRepo ? [{ separator: true, label: "" }, ...installed.slice(0, 3).map((a) => ({ label: `New ${a.name} in worktree…`, action: () => A.newWorktreeAgent(a.id, space.id) }))] : []),
        { separator: true, label: "" },
        { label: space.pinned ? "Unpin" : "Pin to top", action: () => A.togglePinSpace(space.id) },
        ...(space.pinned ? [] : [{ label: space.collapsed ? "Show agents" : "Fold agents", action: () => A.toggleSpaceCollapsed(space.id) }]),
        { label: "Rename…", action: () => A.renameSpace(space.id) },
        { separator: true, label: "" },
        { label: "Reveal in Explorer", action: () => api.openFolder(space.path).catch(() => {}) },
        { label: "Open in editor", action: () => api.openInEditor(s.settings.editor || s.profiles.editor || undefined, space.path).catch(() => {}) },
        { separator: true, label: "" },
        { label: "Remove space", danger: true, action: () => A.removeSpace(space.id) },
      ],
    },
  });
}

// ── Drag to reorder and pin ────────────────────────────────────────────────
// Pointer-based: Tauri's file drop handling keeps HTML5 drag and drop from working inside the
// window on Windows. A press that moves less than a few pixels is an ordinary click.

type Zone = "pinned" | "list";
interface DropTarget { zone: Zone; id?: string; after: boolean }
interface DragState { id: string; target: DropTarget | null }

let suppressClick = false;
/** True when a click is really the end of a drag (and should do nothing). */
const consumedByDrag = () => suppressClick;

function useSpaceDrag() {
  const [drag, setDrag] = useState<DragState | null>(null);
  const start = (e: ReactPointerEvent, id: string) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest(".ibtn, .sp-chev")) return;
    const sx = e.clientX, sy = e.clientY;
    let started = false;
    let key = "";
    let target: DropTarget | null = null;
    const move = (ev: PointerEvent) => {
      if (!started) {
        if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 5) return;
        started = true;
        document.body.classList.add("dragging-space");
        setUi({ peek: null });
        setDrag({ id, target: null });
      }
      const el = document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null;
      const item = el?.closest<HTMLElement>("[data-space-item]");
      const zoneEl = el?.closest<HTMLElement>("[data-drop-zone]");
      target = null;
      if (item && item.dataset.spaceItem !== id) {
        const r = item.getBoundingClientRect();
        const zone = item.dataset.zone as Zone;
        target = { zone, id: item.dataset.spaceItem, after: zone === "pinned" ? ev.clientX > r.left + r.width / 2 : ev.clientY > r.top + r.height / 2 };
      } else if (zoneEl) {
        target = { zone: zoneEl.dataset.dropZone as Zone, after: true };
      }
      const k = target ? `${target.zone}|${target.id ?? ""}|${target.after}` : "";
      if (k !== key) {
        key = k;
        setDrag({ id, target });
      }
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      if (!started) return;
      document.body.classList.remove("dragging-space");
      setDrag(null);
      if (target) A.moveSpace(id, target.zone === "pinned", target.id, target.after);
      suppressClick = true;
      setTimeout(() => { suppressClick = false; }, 0);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };
  return { drag, start };
}

const dropClass = (drag: DragState | null, id: string) => {
  if (!drag) return "";
  if (drag.id === id) return "dragging";
  if (drag.target?.id !== id) return "";
  return drag.target.after ? "drop-after" : "drop-before";
};

// ── Agents ─────────────────────────────────────────────────────────────────

const AgentRow = memo(function AgentRow({ id, now }: { id: string; now: number }) {
  const p = useStore((s) => s.panes[id]);
  const name = useStore((s) => (p ? agentName(s, p) : undefined));
  const focused = useStore((s) => s.focusedPaneId === id);
  const timer = useRef<number | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  if (!p) return null;
  const task = cleanTitle(p.title);
  const title = task && task !== name ? task : name;
  const line = p.state === "needs_you" ? "Waiting for your input" : p.activity || (p.ptyId == null ? "Not started · click to resume" : STATE_LABEL[p.state] || "Idle");
  const onEnter = (e: MouseEvent) => {
    if (document.body.classList.contains("dragging-space")) return;
    const y = (e.currentTarget as HTMLElement).getBoundingClientRect().top;
    if (timer.current) clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setUi({ peek: { paneId: id, y } }), 420);
  };
  const onLeave = () => {
    if (timer.current) clearTimeout(timer.current);
    if (get().ui.peek?.paneId === id) setUi({ peek: null });
  };
  return (
    <div
      className={`agent-row st-row-${p.state} ${focused ? "active" : ""}`}
      onMouseDown={(e) => { if (e.button !== 0) return; setUi({ peek: null }); A.focusPane(id); }}
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
      role="button"
    >
      <AgentGlyph id={p.agentId} size={15} />
      <span className="ar-main">
        <span className="ar-title">{title}</span>
        <span className={`ar-line ${p.state === "needs_you" ? "attention" : ""}`}>{line}</span>
      </span>
      <span className="ar-trail">
        <span className="ar-top"><Status state={p.state} size={7} /><span className="ar-time">{elapsed(p.stateSince, now)}</span></span>
        {p.usage && <span className="ar-tokens" data-tip={usageTip(p.usage)}>{shortCount(p.usage.tokens)}</span>}
      </span>
      <IconButton size="xs" className="ar-close" tip="Close agent" onMouseDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); A.closePane(id); }}>
        <X size={12} />
      </IconButton>
    </div>
  );
});

function AgentLane({ space, now }: { space: Space; now: number }) {
  const ids = useSpaceAgents(space.id);
  if (!ids.length) return null;
  return <div className="sp-lane">{ids.map((id) => <AgentRow key={id} id={id} now={now} />)}</div>;
}

// ── Pinned tiles ───────────────────────────────────────────────────────────

const SpaceTile = memo(function SpaceTile({ space, active, dropCls, onDragStart }: { space: Space; active: boolean; dropCls: string; onDragStart: (e: ReactPointerEvent, id: string) => void }) {
  const git = useStore((s) => s.git[space.id]);
  const sum = useSpaceSummary(space.id);
  const Icon = git?.isRepo ? FolderGit2 : Folder;
  const tip = git?.branch ? `${space.name} · ${git.branch}` : space.name;
  return (
    <button
      className={`sp-tile ${active ? "active" : ""} ${sum.needs ? "needs" : ""} ${dropCls}`}
      style={{ ["--sc" as string]: spaceColor(space) }}
      data-space-item={space.id}
      data-zone="pinned"
      data-tip={tip}
      aria-current={active}
      onPointerDown={(e) => onDragStart(e, space.id)}
      onClick={() => !consumedByDrag() && A.selectSpace(space.id)}
      onContextMenu={(e) => spaceMenu(e, space)}
    >
      <Icon size={17} strokeWidth={1.9} />
      <span className="tile-name">{space.name}</span>
      <span className="tile-mark">
        {sum.needs ? <Badge n={sum.needs} tone="attention" /> : sum.working ? <Status state="working" size={6} /> : null}
      </span>
    </button>
  );
});

/** The pinned space you're in: its agents under the tiles. */
function PinnedLane({ space, now }: { space: Space; now: number }) {
  const ids = useSpaceAgents(space.id);
  return (
    <div className="pinned-lane" style={{ ["--sc" as string]: spaceColor(space) }}>
      {ids.length ? (
        <div className="sp-lane">{ids.map((id) => <AgentRow key={id} id={id} now={now} />)}</div>
      ) : (
        <button className="sp-start" onClick={(e) => openLauncher(e, space.id)}>
          <Plus size={13} /> Start an agent in {space.name}
        </button>
      )}
    </div>
  );
}

// ── Space rows ─────────────────────────────────────────────────────────────

const SpaceRow = memo(function SpaceRow({ space, active, now, dropCls, onDragStart }: { space: Space; active: boolean; now: number; dropCls: string; onDragStart: (e: ReactPointerEvent, id: string) => void }) {
  const git = useStore((s) => s.git[space.id]);
  const sum = useSpaceSummary(space.id);
  const Icon = git?.isRepo ? FolderGit2 : Folder;
  const open = !space.collapsed;
  const select = () => !consumedByDrag() && A.selectSpace(space.id);
  return (
    <div
      className={`space ${active ? "active" : ""} ${open ? "open" : "folded"} ${dropCls}`}
      style={{ ["--sc" as string]: spaceColor(space) }}
      data-space-item={space.id}
      data-zone="list"
    >
      <div
        className="sp-head"
        role="button"
        tabIndex={0}
        aria-current={active}
        onPointerDown={(e) => onDragStart(e, space.id)}
        onClick={select}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); A.selectSpace(space.id); } }}
        onContextMenu={(e) => spaceMenu(e, space)}
      >
        {sum.agents > 0 ? (
          <button
            className="sp-chev"
            aria-expanded={open}
            aria-label={open ? "Fold agents" : "Show agents"}
            onClick={(e) => { e.stopPropagation(); A.toggleSpaceCollapsed(space.id); }}
          >
            <ChevronRight size={12} strokeWidth={2.4} />
          </button>
        ) : <span className="sp-chev-pad" />}
        <Icon size={15} strokeWidth={1.9} className="sp-icon" />
        <span className="sp-text">
          <span className="sp-name">{space.name}</span>
          {git?.branch && <span className="sp-branch">{git.branch}</span>}
        </span>
        <span className="sp-trail"><SpaceTrail sum={sum} /></span>
        <span className="sp-actions">
          <IconButton size="xs" tip="Pin to top" onClick={(e) => { e.stopPropagation(); A.togglePinSpace(space.id); }}><Pin size={12} /></IconButton>
          <IconButton size="xs" tip="New session here" onClick={(e) => { e.stopPropagation(); openLauncher(e, space.id); }}><Plus size={13} /></IconButton>
        </span>
      </div>
      {open && <AgentLane space={space} now={now} />}
      {active && sum.agents === 0 && (
        <button className="sp-start" onClick={(e) => openLauncher(e, space.id)}>
          <Plus size={13} /> Start an agent here
        </button>
      )}
    </div>
  );
});

// ── Sidebar ────────────────────────────────────────────────────────────────

export function Sidebar() {
  const spaces = useStore((s) => s.spaces);
  const activeSpaceId = useStore((s) => s.activeSpaceId);
  const width = useStore((s) => s.settings.sidebarWidth);
  const listFolded = useStore((s) => (s.settings.sidebarCollapsed ?? []).includes("spaces"));
  const counts = useStore(useShallow((s) => {
    let agents = 0, needs = 0;
    for (const id in s.panes) {
      if (!s.panes[id].agentId) continue;
      agents++;
      if (s.panes[id].state === "needs_you") needs++;
    }
    return { agents, needs };
  }));
  const changed = useStore((s) => s.git[s.activeSpaceId]?.changed ?? 0);
  const ui = useStore(useShallow((s) => ({ changes: s.ui.changes, inbox: s.ui.inbox, clipboard: s.ui.clipboard, overview: s.ui.overview, composer: s.ui.composer, code: s.ui.code })));
  const clipCount = useStore((s) => s.clips.length);
  const now = useNow();
  const { drag, start } = useSpaceDrag();
  const panel = (k: "changes" | "inbox" | "clipboard") => setUi({ changes: false, inbox: false, clipboard: false, code: false, [k]: !ui[k] });

  const pinned = spaces.filter((x) => x.pinned);
  const others = spaces.filter((x) => !x.pinned);
  const activePinned = pinned.find((x) => x.id === activeSpaceId);
  // Needs-you hidden inside a folded section still shows on its header.
  const hiddenNeeds = useStore((s) => {
    if (!listFolded) return 0;
    let n = 0;
    for (const id in s.panes) {
      const p = s.panes[id];
      if (p.state === "needs_you" && !s.spaces.find((x) => x.id === p.spaceId)?.pinned) n++;
    }
    return n;
  });
  const allFolded = others.length > 0 && others.every((x) => x.collapsed);
  // With a few spaces the empty pin zone stays put (and says what it is for), so it doesn't
  // appear mid-drag and push the rows away from the pointer.
  const showPinZone = pinned.length > 0 || spaces.length >= 3 || !!drag;
  const pinTarget = drag?.target?.zone === "pinned";

  return (
    <aside className={`sidebar ${drag ? "is-dragging" : ""}`} style={{ width }}>
      <div className="sb-top">
        <button className="sb-new" onClick={(e) => openLauncher(e)} aria-keyshortcuts="Control+Shift+Space">
          <Plus size={15} strokeWidth={2.2} />
          <span>New session</span>
        </button>
        <button className="sb-open" onClick={() => A.addSpaceFromDialog()} aria-keyshortcuts="Control+Shift+O">
          <FolderPlus size={15} />
          <span>Open folder</span>
        </button>
      </div>

      <nav className="sb-tools" aria-label="Tools">
        <NavItem icon={<LayoutGrid size={15} />} label="Overview" active={ui.overview} onClick={() => setUi({ overview: !ui.overview })} trail={counts.agents ? <span className="count">{counts.agents}</span> : null} kbd="Ctrl+Shift+M" />
        <NavItem icon={<Bell size={15} />} label="Inbox" active={ui.inbox} onClick={() => panel("inbox")} trail={<Badge n={counts.needs} tone="attention" />} kbd="Ctrl+Shift+A" />
        <NavItem icon={<GitCompareArrows size={15} />} label="Changes" active={ui.changes} onClick={() => panel("changes")} trail={changed ? <span className="count">{changed}</span> : null} kbd="Ctrl+Shift+G" />
        <NavItem icon={<FileCode2 size={15} />} label="Code" active={ui.code} onClick={() => setUi({ code: !ui.code, changes: false, inbox: false, clipboard: false })} kbd="Ctrl+Shift+I" />
        <NavItem icon={<ClipboardList size={15} />} label="Clipboard" active={ui.clipboard} onClick={() => panel("clipboard")} trail={clipCount ? <span className="count">{clipCount}</span> : null} />
        <NavItem icon={<MessageSquareText size={15} />} label="Composer" active={ui.composer} onClick={() => setUi({ composer: !ui.composer })} />
      </nav>

      <div className="sb-scroll">
        {showPinZone && (
          <section className="sb-section" aria-label="Pinned spaces">
            <div className="sb-head">
              <span className="sb-head-label">Pinned</span>
            </div>
            <div className={`pin-grid ${pinTarget ? "drop-active" : ""} ${pinned.length ? "" : "empty"}`} data-drop-zone="pinned">
              {pinned.map((sp) => (
                <SpaceTile key={sp.id} space={sp} active={sp.id === activeSpaceId} dropCls={dropClass(drag, sp.id)} onDragStart={start} />
              ))}
              {!pinned.length && <span className="pin-hint"><Pin size={13} /> {drag ? "Drop here to pin" : "Drag a space here to pin it"}</span>}
            </div>
            {activePinned && <PinnedLane space={activePinned} now={now} />}
          </section>
        )}

        <section className="sb-section" aria-label="Spaces">
          <div className="sb-head">
            <button className="sb-head-toggle" onClick={() => A.toggleSidebarSection("spaces")} aria-expanded={!listFolded}>
              <span className="sb-head-label">Spaces</span>
              <ChevronRight size={11} strokeWidth={2.4} className={`sb-head-chev ${listFolded ? "" : "open"}`} />
            </button>
            {others.length > 0 && <span className="count">{others.length}</span>}
            {listFolded && <Badge n={hiddenNeeds} tone="attention" />}
            <span className="sb-head-fill" />
            <span className="sb-head-actions">
              {!listFolded && others.length > 1 && (
                <IconButton size="xs" tip={allFolded ? "Show all agents" : "Fold all agents"} onClick={() => A.setAllSpacesCollapsed(!allFolded)}>
                  {allFolded ? <ChevronsUpDown size={13} /> : <ChevronsDownUp size={13} />}
                </IconButton>
              )}
              <IconButton size="xs" tip="Open folder as space|Ctrl+Shift+O" onClick={() => A.addSpaceFromDialog()}><Plus size={13} /></IconButton>
            </span>
          </div>
          {!listFolded && (
            <div className={`space-list ${drag?.target?.zone === "list" && !drag.target.id ? "drop-end" : ""}`} data-drop-zone="list">
              {others.map((sp) => (
                <SpaceRow key={sp.id} space={sp} active={sp.id === activeSpaceId} now={now} dropCls={dropClass(drag, sp.id)} onDragStart={start} />
              ))}
              {!others.length && (
                <div className="sb-empty">{pinned.length ? "Every space is pinned. Drag one here to unpin it." : "Open a folder to make a space."}</div>
              )}
            </div>
          )}
        </section>
      </div>

      <div className="sb-foot">
        <NavItem icon={<SettingsIcon size={15} />} label="Settings" onClick={() => setUi({ settings: true })} kbd="Ctrl+," />
        <IconButton size="sm" tip="Keyboard shortcuts" onClick={() => setUi({ settings: true, settingsSection: "shortcuts" })}><Keyboard size={15} /></IconButton>
      </div>
    </aside>
  );
}

