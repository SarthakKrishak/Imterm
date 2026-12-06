import { memo, useEffect, useRef, useState, type MouseEvent } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Bell, ChevronDown, FileCode2, GitBranch, GitCompareArrows, LayoutGrid, PanelLeft, Plus, Search, X } from "lucide-react";
import { useStore, setUi, get, agentName, STATE_RANK } from "@/state/store";
import * as A from "@/state/actions";
import { leaves } from "@/lib/layout";
import { cleanTitle } from "@/lib/util";
import type { AgentState, Tab } from "@/types";
import { AgentGlyph, Logo, ShellGlyph, SpaceDot, WinClose, WinMax, WinMin, WinRestore } from "@/ui/icons";
import { Badge, IconButton, Kbd, Status } from "@/ui/primitives";

/** Everything a tab shows, as one string so the tab re-renders only when it changes. */
function useTabInfo(tab: Tab) {
  return useStore((s) => {
    const ids = leaves(tab.root);
    const active = s.panes[tab.activePaneId] ?? s.panes[ids[0]];
    let worst: AgentState = "none";
    for (const id of ids) {
      const st = s.panes[id]?.state ?? "none";
      if (STATE_RANK[st] > STATE_RANK[worst]) worst = st;
    }
    const agent = active ? agentName(s, active) : undefined;
    const shell = active ? s.profiles.shells.find((x) => x.id === active.profileId) : undefined;
    const task = active?.title ? cleanTitle(active.title) : "";
    const shellName = shell?.name.replace(/^Windows PowerShell$/, "PowerShell");
    const label = tab.name || (active?.agentId ? (task && task !== agent ? task : agent) : task || shellName) || "Terminal";
    return `${label}\u0000${worst}\u0000${active?.installAgent ?? active?.agentId ?? ""}\u0000${shell?.kind ?? ""}\u0000${ids.length}`;
  });
}

const TabItem = memo(function TabItem({ tab, active }: { tab: Tab; active: boolean }) {
  const [label, worst, agentId, shellKind, count] = useTabInfo(tab).split("\u0000");
  const onMouseDown = (e: MouseEvent) => {
    if (e.button === 1) {
      e.preventDefault();
      A.closeTab(tab.id);
    }
  };
  const menu = (e: MouseEvent) => {
    e.preventDefault();
    setUi({
      menu: {
        x: e.clientX,
        y: e.clientY,
        items: [
          { label: "Rename tab…", action: () => A.renameTab(tab.id) },
          { label: "Split right", hint: "Ctrl+Shift+D", action: () => { A.selectTab(tab.id); A.splitFocused("right"); } },
          { label: "Split down", hint: "Ctrl+Shift+E", action: () => { A.selectTab(tab.id); A.splitFocused("down"); } },
          { separator: true, label: "" },
          { label: "Close tab", hint: "Ctrl+Shift+W", danger: true, action: () => A.closeTab(tab.id) },
        ],
      },
    });
  };
  return (
    <div
      role="tab"
      aria-selected={active}
      className={`tab ${active ? "active" : ""} ${worst === "needs_you" ? "attention" : ""}`}
      onMouseDown={(e) => { onMouseDown(e); if (e.button === 0) A.selectTab(tab.id); }}
      onDoubleClick={() => A.renameTab(tab.id)}
      onContextMenu={menu}
    >
      {agentId ? <AgentGlyph id={agentId} size={14} /> : <ShellGlyph kind={shellKind} size={14} />}
      <span className="tab-label">{label}</span>
      {Number(count) > 1 && <span className="tab-panes">{count}</span>}
      {worst !== "none" && worst !== "idle" && <Status state={worst as AgentState} size={6} />}
      <button className="tab-close" onMouseDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); A.closeTab(tab.id); }} aria-label="Close tab">
        <X size={12} strokeWidth={2.2} />
      </button>
    </div>
  );
});

function WindowControls() {
  const [maximized, setMaximized] = useState(false);
  useEffect(() => {
    const w = getCurrentWindow();
    w.isMaximized().then(setMaximized).catch(() => {});
    const un = w.onResized(() => w.isMaximized().then(setMaximized).catch(() => {}));
    return () => { un.then((f) => f()); };
  }, []);
  const win = getCurrentWindow();
  return (
    <div className="caption">
      <button className="caption-btn" onClick={() => win.minimize()} aria-label="Minimize"><WinMin /></button>
      <button className="caption-btn" onClick={() => win.toggleMaximize()} aria-label={maximized ? "Restore" : "Maximize"}>{maximized ? <WinRestore /> : <WinMax />}</button>
      <button className="caption-btn close" onClick={() => win.close()} aria-label="Close"><WinClose /></button>
    </div>
  );
}

function SpaceSwitch() {
  const space = useStore((s) => s.spaces.find((x) => x.id === s.activeSpaceId));
  const branch = useStore((s) => s.git[s.activeSpaceId]?.branch);
  if (!space) return null;
  const open = (e: MouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const s = get();
    setUi({
      menu: {
        x: r.left,
        y: r.bottom + 4,
        items: [
          ...s.spaces.map((sp) => ({ label: sp.name, hint: sp.id === s.activeSpaceId ? "Current" : sp.pinned ? "Pinned" : undefined, action: () => A.selectSpace(sp.id) })),
          { separator: true, label: "" },
          { label: "Open folder as space…", hint: "Ctrl+Shift+O", action: () => A.addSpaceFromDialog() },
        ],
      },
    });
  };
  return (
    <button className="space-switch" onClick={open}>
      <SpaceDot color={space.color} />
      <span className="ss-name">{space.name}</span>
      {branch && <span className="ss-branch"><GitBranch size={11} />{branch}</span>}
      <ChevronDown size={13} />
    </button>
  );
}

function TabStrip() {
  const spaceId = useStore((s) => s.activeSpaceId);
  const tabs = useStore((s) => s.tabs);
  const activeTabId = useStore((s) => s.spaces.find((x) => x.id === s.activeSpaceId)?.activeTabId);
  const spaceTabs = tabs.filter((t) => t.spaceId === spaceId);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // keep the active tab visible when tabs overflow
    ref.current?.querySelector(".tab.active")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activeTabId, spaceTabs.length]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      el.classList.toggle("fade-l", el.scrollLeft > 2);
      el.classList.toggle("fade-r", el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    el.addEventListener("scroll", update, { passive: true });
    return () => { ro.disconnect(); el.removeEventListener("scroll", update); };
  }, [spaceTabs.length]);
  return (
    <div className="tab-strip" role="tablist" ref={ref} onWheel={(e) => { if (ref.current) ref.current.scrollLeft += e.deltaY + e.deltaX; }}>
      {spaceTabs.map((t) => <TabItem key={t.id} tab={t} active={t.id === activeTabId} />)}
    </div>
  );
}

export function TitleBar() {
  const sidebar = useStore((s) => s.ui.sidebar);
  const sidebarWidth = useStore((s) => s.settings.sidebarWidth);
  const profile = useStore((s) => s.profile);
  const changed = useStore((s) => s.git[s.activeSpaceId]?.changed ?? 0);
  const changesOpen = useStore((s) => s.ui.changes);
  const inboxOpen = useStore((s) => s.ui.inbox);
  const overviewOpen = useStore((s) => s.ui.overview);
  const codeOpen = useStore((s) => s.ui.code);
  const needs = useStore((s) => { let n = 0; for (const id in s.panes) if (s.panes[id].state === "needs_you") n++; return n; });

  return (
    <header className="titlebar" data-tauri-drag-region>
      <div className={`tb-brand ${sidebar ? "" : "collapsed"}`} style={{ width: sidebar ? sidebarWidth : undefined }} data-tauri-drag-region>
        <Logo size={18} />
        {sidebar && <span className="tb-wordmark" data-tauri-drag-region>Termium</span>}
        {sidebar && profile && <span className="tb-profile" data-tip="Isolated profile used for automated tests">{profile}</span>}
        {sidebar && <span className="tb-fill" data-tauri-drag-region />}
        <IconButton size="sm" tip={`${sidebar ? "Hide" : "Show"} sidebar|Ctrl+Shift+B`} onClick={() => setUi({ sidebar: !sidebar })}>
          <PanelLeft size={16} />
        </IconButton>
      </div>

      <div className="tb-main" data-tauri-drag-region>
        <SpaceSwitch />
        <span className="tb-sep" />
        <TabStrip />
        <div className="tab-new">
          <IconButton size="sm" tip="New tab|Ctrl+Shift+T" onClick={() => A.openPane({ where: "tab" })}><Plus size={16} /></IconButton>
          <IconButton size="xs" tip="New session|Ctrl+Shift+Space"
            onClick={(e) => {
              const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
              setUi({ launcher: { x: r.left, y: r.bottom + 6 } });
            }}>
            <ChevronDown size={14} />
          </IconButton>
        </div>
        <div className="tb-fill" data-tauri-drag-region />
      </div>

      <div className="tb-right">
        <button className="tb-search" onClick={() => setUi({ palette: true })}>
          <Search size={14} />
          <span>Search or run…</span>
          <Kbd keys="Ctrl+Shift+P" />
        </button>
        {/* The sidebar already has these; the title bar offers them only when it's hidden. */}
        {!sidebar && (
          <>
            <IconButton size="sm" tip="Overview|Ctrl+Shift+M" active={overviewOpen} onClick={() => setUi({ overview: !overviewOpen })}>
              <LayoutGrid size={16} />
            </IconButton>
            <IconButton size="sm" tip="Code|Ctrl+Shift+I" active={codeOpen} onClick={() => setUi({ code: !codeOpen, changes: false, inbox: false, clipboard: false })}>
              <FileCode2 size={16} />
            </IconButton>
            <IconButton size="sm" tip="Changes|Ctrl+Shift+G" active={changesOpen} onClick={() => setUi({ changes: !changesOpen, inbox: false, clipboard: false, code: false })}>
              <GitCompareArrows size={16} />
              <Badge n={changed} />
            </IconButton>
          </>
        )}
        <IconButton size="sm" tip="Inbox|Ctrl+Shift+A" active={inboxOpen} onClick={() => setUi({ inbox: !inboxOpen, changes: false, clipboard: false, code: false })}>
          <Bell size={16} />
          <Badge n={needs} tone="attention" />
        </IconButton>
        <WindowControls />
      </div>
    </header>
  );
}
