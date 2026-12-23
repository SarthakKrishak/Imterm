import { memo, useEffect, useMemo, useState } from "react";
import { LayoutGrid, Plus, X } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { useStore, setUi, agentName } from "@/state/store";
import * as A from "@/state/actions";
import * as reg from "@/terminal/registry";
import { cleanTitle, elapsed } from "@/lib/util";
import { AgentGlyph } from "@/ui/icons";
import { Button, EmptyState, IconButton, Segmented, Status, STATE_LABEL } from "@/ui/primitives";

/** Overview: every agent across every space as a live card. One glance, then jump. */
export function Overview() {
  const open = useStore((s) => s.ui.overview);
  if (!open) return null;
  return <OverviewInner />;
}

type Filter = "all" | "attention" | "working";
const ORDER = { needs_you: 0, working: 1, done: 2, idle: 3, none: 4 } as const;

function OverviewInner() {
  const agents = useStore(useShallow((s) => Object.values(s.panes).filter((p) => p.agentId)));
  const spaces = useStore((s) => s.spaces);
  const [filter, setFilter] = useState<Filter>("all");
  const [tick, setTick] = useState(0);
  const [sel, setSel] = useState(0);
  useEffect(() => {
    const t = setInterval(() => { if (!document.hidden) setTick((x) => x + 1); }, 700);
    return () => clearInterval(t);
  }, []);
  const list = useMemo(
    () =>
      agents
        .filter((p) => filter === "all" || (filter === "attention" ? p.state === "needs_you" || p.state === "done" : p.state === "working"))
        .sort((a, b) => ORDER[a.state] - ORDER[b.state] || a.createdAt - b.createdAt),
    [agents, filter],
  );
  const open = (id: string) => {
    setUi({ overview: false });
    A.focusPane(id);
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.classList?.contains("xterm-helper-textarea")) return;
      if (e.key === "ArrowRight" || e.key === "ArrowDown") { e.preventDefault(); setSel((v) => Math.min(list.length - 1, v + 1)); }
      if (e.key === "ArrowLeft" || e.key === "ArrowUp") { e.preventDefault(); setSel((v) => Math.max(0, v - 1)); }
      if (e.key === "Enter" && list[sel]) { e.preventDefault(); open(list[sel].id); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  const counts = { needs: agents.filter((a) => a.state === "needs_you").length, working: agents.filter((a) => a.state === "working").length };

  return (
    <div className="overview anim-fade" role="dialog" aria-label="Agent overview">
      <div className="ov-head">
        <div className="ov-title">Overview</div>
        <div className="ov-stats">
          {agents.length > 0 && <>{agents.length} agent{agents.length === 1 ? "" : "s"}{counts.working ? `, ${counts.working} working` : ""}{counts.needs ? `, ${counts.needs} need${counts.needs === 1 ? "s" : ""} input` : ""}</>}
        </div>
        <span className="ov-fill" />
        {agents.length > 0 && <Segmented<Filter> value={filter} onChange={setFilter} options={[{ value: "all", label: "All", count: agents.length }, { value: "attention", label: "Needs attention" }, { value: "working", label: "Working", count: counts.working }]} />}
        <IconButton size="sm" tip="Close|Esc" onClick={() => setUi({ overview: false })}><X size={16} /></IconButton>
      </div>
      {list.length === 0 ? (
        <EmptyState
          page icon={<LayoutGrid size={18} />} title={agents.length ? "Nothing here right now" : "No agents running"}
          actions={agents.length
            ? <Button onClick={() => setFilter("all")}>Show all agents</Button>
            : <Button icon={<Plus size={14} />} onClick={() => setUi({ overview: false, launcher: { x: 0, y: 0 } })}>Start an agent</Button>}
        >
          {agents.length ? "No agent matches this filter." : "Agents you start in any space appear here, each with a live view of its screen."}
        </EmptyState>
      ) : (
        <div className="ov-grid">
          {list.map((p, i) => (
            <Card key={p.id} paneId={p.id} spaceName={spaces.find((s) => s.id === p.spaceId)?.name ?? ""} selected={i === sel} onOpen={() => open(p.id)} tick={tick} />
          ))}
        </div>
      )}
    </div>
  );
}

const Card = memo(function Card({ paneId, spaceName, selected, onOpen, tick }: { paneId: string; spaceName: string; selected: boolean; onOpen: () => void; tick: number }) {
  const p = useStore((s) => s.panes[paneId]);
  const name = useStore((s) => (p ? agentName(s, p) : ""));
  const v = reg.screenVersion(paneId);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const lines = useMemo(() => (p?.ptyId != null ? reg.snapshot(paneId, 16) : []), [paneId, v, p?.ptyId]);
  void tick;
  if (!p) return null;
  const task = cleanTitle(p.title);
  return (
    <button className={`ov-card state-${p.state} ${selected ? "sel" : ""}`} onClick={onOpen}>
      <div className="ovc-head">
        <AgentGlyph id={p.agentId} size={18} />
        <div className="ovc-titles">
          <div className="ovc-title">{task && task !== name ? task : name}</div>
          <div className="ovc-sub">{name} · {spaceName}{p.provider === "openrouter" && p.model ? ` · ${p.model}` : ""}</div>
        </div>
        <span className={`state-chip st-text-${p.state}`}><Status state={p.state} size={6} /> {STATE_LABEL[p.state] || "Idle"} <span className="sc-time">{elapsed(p.stateSince)}</span></span>
      </div>
      <pre className="ovc-screen">{p.ptyId == null ? "Not started yet. Open it to resume this session." : lines.join("\n") || " "}</pre>
      {p.activity && <div className="ovc-activity">{p.activity}</div>}
    </button>
  );
});

/** Hover preview for an agent row in the sidebar. */
export function PeekCard() {
  const peek = useStore((s) => s.ui.peek);
  const width = useStore((s) => s.settings.sidebarWidth);
  const p = useStore((s) => (peek ? s.panes[peek.paneId] : undefined));
  const name = useStore((s) => (p ? agentName(s, p) : ""));
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!peek) return;
    const t = setInterval(() => setTick((x) => x + 1), 600);
    return () => clearInterval(t);
  }, [peek]);
  const v = peek ? reg.screenVersion(peek.paneId) : 0;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const lines = useMemo(() => (peek && p?.ptyId != null ? reg.snapshot(peek.paneId, 12) : []), [peek, v, p?.ptyId]);
  void tick;
  if (!peek || !p) return null;
  const top = Math.max(48, Math.min(peek.y - 20, window.innerHeight - 330));
  return (
    <div className="peek" style={{ left: width + 12, top }}>
      <div className="ovc-head">
        <AgentGlyph id={p.agentId} size={16} />
        <div className="ovc-titles"><div className="ovc-title">{cleanTitle(p.title) || name}</div><div className="ovc-sub">{name}</div></div>
        <span className={`state-chip st-text-${p.state}`}><Status state={p.state} size={6} /> {STATE_LABEL[p.state] || "Idle"}</span>
      </div>
      <pre className="ovc-screen">{p.ptyId == null ? "Not started yet." : lines.join("\n") || " "}</pre>
    </div>
  );
}
