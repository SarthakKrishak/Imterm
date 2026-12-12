import { shortCount } from "@/lib/agentusage";
import { memo, useEffect, useRef, useState, type MouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { useShallow } from "zustand/react/shallow";
import { ChevronRight, ChevronsDownUp, ChevronsUpDown, Folder, FolderGit2, FolderPlus, Pin, Plus, Search, SquarePen, X } from "lucide-react";
import { useStore, setUi, get, agentName } from "@/state/store";
import * as A from "@/state/actions";
import { api } from "@/lib/api";
import { cleanTitle, colorOf, elapsed } from "@/lib/util";
import type { PaneInfo, Space, SpaceGroup } from "@/types";
import { AgentGlyph } from "@/ui/icons";
import { Badge, IconButton, Kbd, Status, STATE_LABEL } from "@/ui/primitives";

// The sidebar, top to bottom: search and a new session; pinned spaces; every other space. A
// space is a row with its agents listed under it, one line each, with a dot when one needs you.
// Spaces are dragged to reorder, and dragged into Pinned to pin them. The tools live on the icon
// rail beside it (features/rail).

function useNow(ms = 15_000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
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

function usageText(u: NonNullable<PaneInfo["usage"]>) {
  const lines = [`${shortCount(u.tokens)} tokens`];
  if (u.planPercent != null) lines.push(`plan ${Math.round(u.planPercent)}% used`);
  return lines.join(" · ");
}

// ── Store slices ───────────────────────────────────────────────────────────
// Each row subscribes to exactly what it shows, so an agent's live state re-renders that
// agent's row, not every space.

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
function SpaceTrail({ sum, folded }: { sum: Summary; folded: boolean }) {
  if (sum.needs && folded) return <Badge n={sum.needs} tone="attention" />;
  if (sum.working && folded) return <Status state="working" size={7} />;
  const n = sum.agents + sum.shells;
  return n ? <span className="count">{n}</span> : null;
}

function spaceMenu(e: MouseEvent, space: Space) {
  e.preventDefault();
  const s = get();
  const git = s.git[space.id];
  const installed = s.profiles.agents.filter((a) => a.installed);
  const otherGroups = s.groups.filter((g) => g.id !== space.groupId).slice(0, 6);
  setUi({
    menu: {
      x: e.clientX,
      y: e.clientY,
      items: [
        ...installed.slice(0, 5).map((a) => ({ label: `New ${a.name}`, action: () => { A.selectSpace(space.id); A.launchAgent(a.id, { spaceId: space.id }); } })),
        ...(git?.isRepo ? [{ separator: true, label: "" }, ...installed.slice(0, 3).map((a) => ({ label: `New ${a.name} in worktree…`, action: () => A.newWorktreeAgent(a.id, space.id) }))] : []),
        { separator: true, label: "" },
        { label: "Colour", swatches: { value: space.color, allowNone: true, onPick: (c: number) => A.setSpaceColor(space.id, c) } },
        { separator: true, label: "" },
        space.groupId
          ? { label: "Remove from group", action: () => A.removeFromGroup(space.id) }
          : { label: "Add to new group…", action: () => A.newGroup([space.id]) },
        ...otherGroups.map((g) => ({ label: `Move to “${g.name}”`, action: () => A.addToGroup(space.id, g.id) })),
        { separator: true, label: "" },
        { label: space.pinned ? "Unpin" : "Pin to top", action: () => A.togglePinSpace(space.id) },
        { label: space.collapsed ? "Show agents" : "Fold agents", action: () => A.toggleSpaceCollapsed(space.id) },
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

function groupMenu(e: MouseEvent, g: SpaceGroup) {
  e.preventDefault();
  setUi({
    menu: {
      x: e.clientX,
      y: e.clientY,
      items: [
        { label: "Colour", swatches: { value: g.color, onPick: (c: number) => A.setGroupColor(g.id, c) } },
        { separator: true, label: "" },
        { label: "Rename group…", action: () => A.renameGroup(g.id) },
        { label: g.collapsed ? "Expand group" : "Collapse group", action: () => A.toggleGroupCollapsed(g.id) },
        { label: "Open folder in this group…", action: () => A.addSpaceFromDialog(g.id) },
        { separator: true, label: "" },
        { label: "Ungroup", action: () => A.ungroup(g.id) },
        { label: "Close group…", danger: true, action: () => A.closeGroup(g.id) },
      ],
    },
  });
}

// ── Drag to reorder, pin and group ─────────────────────────────────────────
// Pointer-based: Tauri's file drop handling keeps HTML5 drag and drop from working inside the
// window on Windows. A press that moves less than a few pixels is an ordinary click.
// A space dropped beside a grouped space joins that group; dropped on a group's label it joins
// at the end; dropped beside an ungrouped space it leaves its group. A group's label drags the
// whole group.

type Zone = "pinned" | "list";
type DragKind = "space" | "group";
interface DropTarget {
  zone: Zone;
  /** The space (or, for a dragged group, the group) it lands beside. */
  id?: string;
  after: boolean;
  /** The group a dropped space ends up in (none when undefined). */
  group?: string;
  /** Dropped on a group's label: into that group. */
  into?: boolean;
}
interface DragState { id: string; kind: DragKind; target: DropTarget | null }

let suppressClick = false;
/** True when a click is really the end of a drag (and should do nothing). */
const consumedByDrag = () => suppressClick;

function useSpaceDrag() {
  const [drag, setDrag] = useState<DragState | null>(null);
  const start = (e: ReactPointerEvent, id: string, kind: DragKind = "space") => {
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
        setDrag({ id, kind, target: null });
      }
      const el = document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null;
      const head = el?.closest<HTMLElement>("[data-group-head]");
      const item = el?.closest<HTMLElement>("[data-space-item]");
      const zoneEl = el?.closest<HTMLElement>("[data-drop-zone]");
      target = null;
      if (head) {
        const gid = head.dataset.groupHead!;
        const r = head.getBoundingClientRect();
        if (kind === "space") target = { zone: "list", group: gid, into: true, after: true };
        else if (gid !== id) target = { zone: "list", id: gid, after: ev.clientY > r.top + r.height / 2 };
      } else if (item && item.dataset.spaceItem !== id) {
        const r = item.getBoundingClientRect();
        const zone = item.dataset.zone as Zone;
        const group = item.dataset.group || undefined;
        // A group can't go inside itself or into the pinned spaces.
        if (kind === "space" || (zone === "list" && group !== id)) {
          target = { zone, id: item.dataset.spaceItem, after: ev.clientY > r.top + r.height / 2, group: zone === "list" ? group : undefined };
        }
      } else if (zoneEl && (kind === "space" || zoneEl.dataset.dropZone === "list")) {
        target = { zone: zoneEl.dataset.dropZone as Zone, after: true };
      }
      const k = target ? `${target.zone}|${target.id ?? ""}|${target.after}|${target.group ?? ""}|${target.into ?? ""}` : "";
      if (k !== key) {
        key = k;
        setDrag({ id, kind, target });
      }
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      if (!started) return;
      document.body.classList.remove("dragging-space");
      setDrag(null);
      if (target) {
        if (kind === "group") A.moveGroup(id, target.id, target.after);
        else if (target.into && target.group) A.addToGroup(id, target.group);
        else A.moveSpace(id, target.zone === "pinned", target.id, target.after, target.group);
      }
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
  if (drag.kind === "space" && drag.id === id) return "dragging";
  if (drag.target?.id !== id || drag.target.into) return "";
  return drag.target.after ? "drop-after" : "drop-before";
};

const groupDropClass = (drag: DragState | null, g: SpaceGroup) => {
  if (!drag) return "";
  if (drag.kind === "group" && drag.id === g.id) return "dragging";
  if (drag.target?.into && drag.target.group === g.id) return "drop-into";
  if (drag.kind === "group" && drag.target?.id === g.id) return drag.target.after ? "drop-after" : "drop-before";
  return "";
};

// ── Agents ─────────────────────────────────────────────────────────────────

/** The mark at an agent row's end: a dot that says what it's doing. */
function AgentMark({ state }: { state: PaneInfo["state"] }) {
  if (state === "needs_you") return <span className="ar-dot needs" aria-label="Needs you" />;
  if (state === "working") return <Status state="working" size={7} />;
  if (state === "done") return <span className="ar-dot done" aria-label="Done" />;
  return null;
}

const AgentRow = memo(function AgentRow({ id, now }: { id: string; now: number }) {
  const p = useStore((s) => s.panes[id]);
  const name = useStore((s) => (p ? agentName(s, p) : undefined));
  const focused = useStore((s) => s.focusedPaneId === id);
  const timer = useRef<number | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  if (!p) return null;
  const task = cleanTitle(p.title);
  const title = task && task !== name ? task : name;
  const status = p.state === "needs_you" ? "Waiting for your input" : p.activity || (p.ptyId == null ? "Not started · click to resume" : STATE_LABEL[p.state] || "Idle");
  const detail = [name !== title ? name : "", status, elapsed(p.stateSince, now), p.usage ? usageText(p.usage) : ""].filter(Boolean).join(" · ");
  // One line normally; a second line only when there's something to act on: it wants you, or it
  // hit its usage limit (with the time it resets).
  const sub = p.state === "needs_you" ? status : p.activity?.startsWith("Usage limit") ? p.activity : "";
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
      aria-label={`${title}: ${detail}`}
    >
      <AgentGlyph id={p.agentId} size={14} />
      <span className="ar-main">
        <span className="ar-title">{title}</span>
        {sub && <span className={`ar-sub ${p.state === "needs_you" ? "attention" : ""}`}>{sub}</span>}
      </span>
      {p.usage && <span className="ar-tokens" data-tip={usageTip(p.usage)}>{shortCount(p.usage.tokens)}</span>}
      <span className="ar-trail"><AgentMark state={p.state} /></span>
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

// ── Space rows ─────────────────────────────────────────────────────────────

type DragStart = (e: ReactPointerEvent, id: string, kind?: DragKind) => void;

const SpaceRow = memo(function SpaceRow({ space, zone, active, now, dropCls, onDragStart }: {
  space: Space; zone: Zone; active: boolean; now: number; dropCls: string; onDragStart: DragStart;
}) {
  const git = useStore((s) => s.git[space.id]);
  const sum = useSpaceSummary(space.id);
  const Icon = space.pinned ? Pin : git?.isRepo ? FolderGit2 : Folder;
  const open = !space.collapsed;
  const select = () => !consumedByDrag() && A.selectSpace(space.id);
  const color = colorOf(space.color);
  return (
    <div
      className={`space ${active ? "active" : ""} ${open ? "open" : "folded"} ${color ? "tinted" : ""} ${dropCls}`}
      style={color ? { ["--sc" as string]: color } : undefined}
      data-space-item={space.id}
      data-zone={zone}
      data-group={space.groupId}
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
            <Icon size={14} strokeWidth={1.9} className="sp-icon" />
            <ChevronRight size={12} strokeWidth={2.4} className="sp-chev-arrow" />
          </button>
        ) : <span className="sp-chev"><Icon size={14} strokeWidth={1.9} className="sp-icon" /></span>}
        <span className="sp-text">
          <span className="sp-name">{space.name}</span>
          {git?.branch && <span className="sp-branch">{git.branch}</span>}
        </span>
        <span className="sp-trail"><SpaceTrail sum={sum} folded={!open} /></span>
        <span className="sp-actions">
          <IconButton size="xs" tip={space.pinned ? "Unpin" : "Pin to top"} onClick={(e) => { e.stopPropagation(); A.togglePinSpace(space.id); }}><Pin size={12} /></IconButton>
          <IconButton size="xs" tip="New session here" onClick={(e) => { e.stopPropagation(); openLauncher(e, space.id); }}><Plus size={13} /></IconButton>
        </span>
      </div>
      {open && <AgentLane space={space} now={now} />}
    </div>
  );
});

// ── Groups ─────────────────────────────────────────────────────────────────

/** Who needs you and who's working across a group's spaces (shown while it's folded). */
function useGroupSummary(groupId: string) {
  return useStore(useShallow((s) => {
    const r = { needs: 0, working: 0 };
    for (const id in s.panes) {
      const p = s.panes[id];
      if (!p.agentId || s.spaces.find((x) => x.id === p.spaceId)?.groupId !== groupId) continue;
      if (p.state === "needs_you") r.needs++;
      else if (p.state === "working") r.working++;
    }
    return r;
  }));
}

const GroupBlock = memo(function GroupBlock({ group, spaces, activeSpaceId, now, drag, onDragStart }: {
  group: SpaceGroup; spaces: Space[]; activeSpaceId: string; now: number; drag: DragState | null; onDragStart: DragStart;
}) {
  const open = !group.collapsed;
  const sum = useGroupSummary(group.id);
  const hasActive = spaces.some((x) => x.id === activeSpaceId);
  const toggle = () => !consumedByDrag() && A.toggleGroupCollapsed(group.id);
  return (
    <div className={`sp-group ${open ? "open" : "folded"} ${groupDropClass(drag, group)}`} style={{ ["--gc" as string]: colorOf(group.color) ?? "var(--fg-3)" }}>
      <div
        className={`grp-head ${hasActive && !open ? "active" : ""}`}
        data-group-head={group.id}
        role="button"
        tabIndex={0}
        aria-expanded={open}
        aria-label={`${group.name} group, ${spaces.length} space${spaces.length === 1 ? "" : "s"}`}
        onPointerDown={(e) => onDragStart(e, group.id, "group")}
        onClick={toggle}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); A.toggleGroupCollapsed(group.id); } }}
        onContextMenu={(e) => groupMenu(e, group)}
      >
        <span className="grp-chip">{group.name}</span>
        {!open && <span className="grp-count">{spaces.length}</span>}
        <span className="grp-fill" />
        <span className="grp-trail">
          {!open && (sum.needs ? <Badge n={sum.needs} tone="attention" /> : sum.working ? <Status state="working" size={7} /> : null)}
        </span>
        <span className="grp-actions">
          <IconButton size="xs" tip="Open a folder in this group" onClick={(e) => { e.stopPropagation(); A.addSpaceFromDialog(group.id); }}><FolderPlus size={12} /></IconButton>
        </span>
        <ChevronRight size={12} strokeWidth={2.4} className={`grp-chev ${open ? "open" : ""}`} />
      </div>
      {open && (
        <div className="grp-body">
          {spaces.map((sp) => (
            <SpaceRow key={sp.id} space={sp} zone="list" active={sp.id === activeSpaceId} now={now} dropCls={dropClass(drag, sp.id)} onDragStart={onDragStart} />
          ))}
        </div>
      )}
    </div>
  );
});

/** The list section's rows: ungrouped spaces, and each group once with its members. */
function listItems(others: Space[], groups: SpaceGroup[]) {
  const out: ({ space: Space } | { group: SpaceGroup; spaces: Space[] })[] = [];
  const seen = new Set<string>();
  for (const sp of others) {
    const g = sp.groupId ? groups.find((x) => x.id === sp.groupId) : undefined;
    if (!g) out.push({ space: sp });
    else if (!seen.has(g.id)) {
      seen.add(g.id);
      out.push({ group: g, spaces: others.filter((x) => x.groupId === g.id) });
    }
  }
  return out;
}

// ── Sidebar ────────────────────────────────────────────────────────────────

export function Sidebar() {
  const spaces = useStore((s) => s.spaces);
  const groups = useStore((s) => s.groups);
  const activeSpaceId = useStore((s) => s.activeSpaceId);
  const width = useStore((s) => s.settings.sidebarWidth);
  const listFolded = useStore((s) => (s.settings.sidebarCollapsed ?? []).includes("spaces"));
  const now = useNow();
  const { drag, start } = useSpaceDrag();

  const pinned = spaces.filter((x) => x.pinned);
  const others = spaces.filter((x) => !x.pinned);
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
  // Pinned shows once there is something to pin it among, or while a space is dragged.
  const showPinZone = pinned.length > 0 || spaces.length >= 3 || drag?.kind === "space";
  const pinTarget = drag?.target?.zone === "pinned";

  return (
    <aside className={`sidebar ${drag ? "is-dragging" : ""}`} style={{ width }}>
      <div className="sb-top">
        <button className="sb-search" onClick={() => setUi({ palette: true })} aria-keyshortcuts="Control+Shift+P">
          <Search size={14} />
          <span>Search</span>
          <Kbd keys="Ctrl+Shift+P" />
        </button>
        <IconButton size="sm" tip="New session|Ctrl+Shift+Space" onClick={(e) => openLauncher(e)}>
          <SquarePen size={15} />
        </IconButton>
      </div>
      <button className="sb-open" onClick={() => A.addSpaceFromDialog()} aria-keyshortcuts="Control+Shift+O">
        <FolderPlus size={14} />
        <span>Open folder</span>
        <Kbd keys="Ctrl+Shift+O" />
      </button>

      <div className="sb-scroll">
        {showPinZone && (
          <section className="sb-section" aria-label="Pinned spaces">
            <div className="sb-head">
              <span className="sb-head-label">Pinned</span>
            </div>
            <div className={`space-list ${pinTarget ? "drop-active" : ""} ${pinned.length ? "" : "empty"}`} data-drop-zone="pinned">
              {pinned.map((sp) => (
                <SpaceRow key={sp.id} space={sp} zone="pinned" active={sp.id === activeSpaceId} now={now} dropCls={dropClass(drag, sp.id)} onDragStart={start} />
              ))}
              {!pinned.length && <span className="pin-hint"><Pin size={12} /> {drag ? "Drop here to pin" : "Drag a space here to pin it"}</span>}
            </div>
          </section>
        )}

        <section className="sb-section" aria-label="Spaces">
          <div className="sb-head">
            <button className="sb-head-toggle" onClick={() => A.toggleSidebarSection("spaces")} aria-expanded={!listFolded}>
              <span className="sb-head-label">Spaces</span>
              <ChevronRight size={11} strokeWidth={2.4} className={`sb-head-chev ${listFolded ? "" : "open"}`} />
            </button>
            {listFolded && <Badge n={hiddenNeeds} tone="attention" />}
            <span className="sb-head-fill" />
            <span className="sb-head-actions">
              {!listFolded && others.length > 1 && (
                <IconButton size="xs" tip={allFolded ? "Show all agents" : "Fold all agents"} onClick={() => A.setAllSpacesCollapsed(!allFolded)}>
                  {allFolded ? <ChevronsUpDown size={13} /> : <ChevronsDownUp size={13} />}
                </IconButton>
              )}
              <IconButton size="xs" tip="Open folder as space|Ctrl+Shift+O" onClick={() => A.addSpaceFromDialog()}><FolderPlus size={13} /></IconButton>
            </span>
          </div>
          {!listFolded && (
            <div className={`space-list ${drag?.target?.zone === "list" && !drag.target.id && !drag.target.into ? "drop-end" : ""}`} data-drop-zone="list">
              {listItems(others, groups).map((it) =>
                "group" in it ? (
                  <GroupBlock key={`g:${it.group.id}`} group={it.group} spaces={it.spaces} activeSpaceId={activeSpaceId} now={now} drag={drag} onDragStart={start} />
                ) : (
                  <SpaceRow key={it.space.id} space={it.space} zone="list" active={it.space.id === activeSpaceId} now={now} dropCls={dropClass(drag, it.space.id)} onDragStart={start} />
                ),
              )}
              {!others.length && (
                <div className="sb-empty">{pinned.length ? "Every space is pinned. Drag one here to unpin it." : "Open a folder to make a space."}</div>
              )}
            </div>
          )}
        </section>
      </div>
    </aside>
  );
}
