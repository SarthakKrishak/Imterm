import { memo, useEffect, useRef } from "react";
import { Columns2, Maximize2, Minimize2, Rows2, Smartphone, X } from "lucide-react";
import { takeBack } from "@/lib/remote";
import { useStore, get, agentName, patchTab } from "@/state/store";
import * as A from "@/state/actions";
import * as reg from "@/terminal/registry";
import { leaves, setRatio } from "@/lib/layout";
import { cleanTitle, shortPath } from "@/lib/util";
import type { LayoutNode, Tab } from "@/types";
import { AgentGlyph, ShellGlyph } from "@/ui/icons";
import { IconButton, Status, STATE_LABEL } from "@/ui/primitives";
import { EmptySpace } from "./EmptySpace";
import { FindBar } from "./FindBar";
import { AgentLog, TeamBar } from "./TeamBar";
import { useTeams } from "@/lib/team";

const PaneHeader = memo(function PaneHeader({ paneId, multi, zoomed }: { paneId: string; multi: boolean; zoomed: boolean }) {
  const p = useStore((s) => s.panes[paneId]);
  const name = useStore((s) => (p ? agentName(s, p) : undefined));
  const shell = useStore((s) => (p ? s.profiles.shells.find((x) => x.id === p.profileId) : undefined));
  const flashText = useStore((s) => (s.ui.flash?.paneId === paneId ? s.ui.flash.text : null));
  const home = useStore((s) => s.home);
  const installing = useStore((s) => (p?.installAgent ? s.profiles.agents.find((a) => a.id === p.installAgent)?.name ?? p.installAgent : undefined));
  if (!p) return null;
  const task = cleanTitle(p.title);
  const label = installing ? `Install ${installing}` : p.agentId ? name : shell?.name.replace(/^Windows PowerShell$/, "PowerShell") ?? "Terminal";
  // An installer tab: running, installed or failed.
  const install = !p.installAgent ? null : p.exited == null ? { st: "working" as const, text: "Installing" } : p.exited === 0 ? { st: "done" as const, text: "Installed" } : { st: "needs_you" as const, text: "Didn't install" };
  return (
    <div className="pane-header" onDoubleClick={() => multi && A.toggleZoom()}>
      {p.installAgent ? <AgentGlyph id={p.installAgent} size={14} /> : p.agentId ? <AgentGlyph id={p.agentId} size={14} /> : <ShellGlyph kind={shell?.kind} name={shell?.name} size={14} />}
      <span className="ph-name">{label}</span>
      {task && task !== label && <span className="ph-task">{task}</span>}
      {flashText && <span className="ph-flash">{flashText}</span>}
      {p.remote && (
        <button className="ph-remote" data-tip="A phone has this terminal sized to its screen. Click to size it to this pane again." onClick={() => takeBack(paneId)}>
          <Smartphone size={12} /> On phone
        </button>
      )}
      <span className="ph-fill" />
      {p.provider && p.provider !== "account" && p.model && <span className="ph-badge" data-tip={p.provider === "ollama" ? "Running on a local model (Ollama)" : "Running on OpenRouter"}>{p.model}</span>}
      {p.agentId && p.state !== "none" && (
        <span className={`ph-state st-text-${p.state}`}><Status state={p.state} size={6} />{STATE_LABEL[p.state]}</span>
      )}
      {install && <span className={`ph-state st-text-${install.st}`}><Status state={install.st} size={6} />{install.text}</span>}
      {p.exited != null && !p.agentId && !install && <span className="ph-state st-text-idle">Exited</span>}
      <span className="ph-cwd">{shell?.kind === "ssh" ? shell.program : shortPath(p.cwd, home)}</span>
      <span className="ph-actions">
        <IconButton size="xs" tip="Split right|Ctrl+Shift+D" onClick={() => { A.focusPane(paneId); A.splitFocused("right"); }}><Columns2 size={14} /></IconButton>
        <IconButton size="xs" tip="Split down|Ctrl+Shift+E" onClick={() => { A.focusPane(paneId); A.splitFocused("down"); }}><Rows2 size={14} /></IconButton>
        {multi && (
          <IconButton size="xs" tip={`${zoomed ? "Restore" : "Maximize"} pane|Ctrl+Shift+Z`} onClick={() => { A.focusPane(paneId); A.toggleZoom(); }}>
            {zoomed ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
          </IconButton>
        )}
        <IconButton size="xs" tip="Close pane|Ctrl+Shift+W" onClick={() => A.closePane(paneId)}><X size={14} /></IconButton>
      </span>
      {p.progress && p.progress.state > 0 && (
        <span className={`ph-progress ${p.progress.state === 2 ? "err" : ""} ${p.progress.state === 3 ? "indet" : ""}`}>
          <span style={{ width: `${p.progress.state === 3 ? 30 : p.progress.value}%` }} />
        </span>
      )}
    </div>
  );
});

const TerminalPane = memo(function TerminalPane({ paneId, multi, zoomed = false }: { paneId: string; multi: boolean; zoomed?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const focused = useStore((s) => s.focusedPaneId === paneId);
  const needs = useStore((s) => s.panes[paneId]?.state === "needs_you");
  const searching = useStore((s) => s.ui.search === paneId);
  const dim = useStore((s) => s.settings.dimInactive);
  const cwd = useStore((s) => s.panes[paneId]?.cwd ?? "");
  const team = useTeams((s) => s.teams[paneId]);
  const viewing = useTeams((s) => s.viewing[paneId]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    reg.attach(paneId, el);
    return () => reg.detach(paneId);
  }, [paneId]);
  return (
    <div
      className={`pane ${focused ? "focused" : ""} ${needs ? "attention" : ""} ${multi && dim && !focused ? "dim" : ""}`}
      onMouseDown={() => get().focusedPaneId !== paneId && A.noteFocus(paneId)}
    >
      <PaneHeader paneId={paneId} multi={multi} zoomed={zoomed} />
      {team && <TeamBar paneId={paneId} team={team} />}
      <div className="pane-body">
        <div className="term-container" ref={ref} />
        {searching && <FindBar paneId={paneId} />}
        {team && viewing && <AgentLog paneId={paneId} cwd={cwd} team={team} agentId={viewing} />}
      </div>
    </div>
  );
});

/** Drag to resize. Pointer moves are coalesced to one layout per frame. */
function Splitter({ tabId, node }: { tabId: string; node: Extract<LayoutNode, { type: "split" }> }) {
  const onDown = (e: React.PointerEvent) => {
    e.preventDefault();
    const parent = (e.currentTarget as HTMLElement).parentElement!;
    const rect = parent.getBoundingClientRect();
    const target = e.currentTarget as HTMLElement;
    target.setPointerCapture(e.pointerId);
    document.body.classList.add(node.dir === "row" ? "resizing-col" : "resizing-row");
    let raf = 0;
    let ratio = node.ratio;
    const apply = () => {
      raf = 0;
      const tab = get().tabs.find((t) => t.id === tabId);
      if (tab) patchTab(tabId, { root: setRatio(tab.root, node.id, ratio) });
    };
    const move = (ev: PointerEvent) => {
      ratio = node.dir === "row" ? (ev.clientX - rect.left) / rect.width : (ev.clientY - rect.top) / rect.height;
      if (!raf) raf = requestAnimationFrame(apply);
    };
    const up = () => {
      if (raf) { cancelAnimationFrame(raf); apply(); }
      target.removeEventListener("pointermove", move);
      target.removeEventListener("pointerup", up);
      target.removeEventListener("pointercancel", up);
      document.body.classList.remove("resizing-col", "resizing-row");
    };
    target.addEventListener("pointermove", move);
    target.addEventListener("pointerup", up);
    target.addEventListener("pointercancel", up);
  };
  return (
    <div
      className="splitter"
      onPointerDown={onDown}
      onDoubleClick={() => {
        const tab = get().tabs.find((t) => t.id === tabId);
        if (tab) patchTab(tabId, { root: setRatio(tab.root, node.id, 0.5) });
      }}
    />
  );
}

function Node({ tabId, node, multi }: { tabId: string; node: LayoutNode; multi: boolean }) {
  if (node.type === "leaf") return <TerminalPane paneId={node.paneId} multi={multi} />;
  const pct = `${node.ratio * 100}%`;
  return (
    <div className={`split ${node.dir}`}>
      <div className="split-child" style={{ flexBasis: `calc(${pct} - 3px)` }}><Node tabId={tabId} node={node.a} multi={multi} /></div>
      <Splitter tabId={tabId} node={node} />
      <div className="split-child" style={{ flexBasis: `calc(100% - ${pct} - 3px)` }}><Node tabId={tabId} node={node.b} multi={multi} /></div>
    </div>
  );
}

function TabView({ tab }: { tab: Tab }) {
  const multi = leaves(tab.root).length > 1;
  if (tab.zoomed && multi) {
    return <div className="tab-view"><TerminalPane key={tab.activePaneId} paneId={tab.activePaneId} multi={multi} zoomed /></div>;
  }
  return <div className="tab-view"><Node tabId={tab.id} node={tab.root} multi={multi} /></div>;
}

export function Workspace() {
  const tab = useStore((s) => {
    const sp = s.spaces.find((x) => x.id === s.activeSpaceId);
    return s.tabs.find((t) => t.id === sp?.activeTabId && t.spaceId === sp?.id);
  });
  return <main className="workspace">{tab ? <TabView key={tab.id} tab={tab} /> : <EmptySpace />}</main>;
}
