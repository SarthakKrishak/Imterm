import { useEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { BellOff, X } from "lucide-react";
import { useStore, setUi } from "@/state/store";
import * as A from "@/state/actions";
import { cleanTitle, elapsed } from "@/lib/util";
import type { PaneInfo } from "@/types";
import { AgentGlyph } from "@/ui/icons";
import { EmptyState, IconButton, Segmented, Status, STATE_LABEL } from "@/ui/primitives";

type Filter = "all" | "needs" | "working" | "done";
const ORDER = { needs_you: 0, done: 1, working: 2, idle: 3, none: 4 } as const;

export function InboxPanel() {
  const open = useStore((s) => s.ui.inbox);
  if (!open) return null;
  return <InboxInner />;
}

function InboxInner() {
  const agents = useStore(useShallow((s) => Object.values(s.panes).filter((p) => p.agentId)));
  const spaces = useStore((s) => s.spaces);
  const names = useStore((s) => s.profiles.agents);
  const [filter, setFilter] = useState<Filter>("all");
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(t);
  }, []);

  const match = (p: PaneInfo) =>
    filter === "all" || (filter === "needs" && p.state === "needs_you") || (filter === "done" && p.state === "done") || (filter === "working" && p.state === "working");
  const list = agents.filter(match).sort((a, b) => ORDER[a.state] - ORDER[b.state] || b.stateSince - a.stateSince);
  const n = (st: string) => agents.filter((p) => p.state === st).length;

  return (
    <aside className="panel anim-panel" aria-label="Inbox">
      <div className="panel-head">
        <div className="ph-titles">
          <div className="panel-title">Inbox</div>
          <div className="panel-sub">{n("needs_you") ? `${n("needs_you")} waiting on you` : "Nothing waiting on you"}</div>
        </div>
        <IconButton size="sm" tip="Close|Ctrl+Shift+A" onClick={() => setUi({ inbox: false })}><X size={15} /></IconButton>
      </div>
      <div className="panel-toolbar">
        <Segmented<Filter>
          value={filter}
          onChange={setFilter}
          options={[
            { value: "all", label: "All", count: agents.length },
            { value: "needs", label: "Input", count: n("needs_you") },
            { value: "working", label: "Working", count: n("working") },
            { value: "done", label: "Done", count: n("done") },
          ]}
        />
      </div>
      <div className="panel-body">
        {!list.length && (
          <EmptyState icon={<BellOff size={18} />} title={agents.length ? "Nothing here" : "No agents running"}>
            {agents.length ? "No agents match this filter." : "Agents you start appear here with their status. You're notified when one needs your input."}
          </EmptyState>
        )}
        {list.map((p) => {
          const name = names.find((a) => a.id === p.agentId)?.name ?? p.agentId;
          const space = spaces.find((x) => x.id === p.spaceId)?.name;
          return (
            <button key={p.id} className={`inbox-item row-${p.state}`} onClick={() => A.focusPane(p.id)}>
              <AgentGlyph id={p.agentId} size={16} />
              <span className="ii-main">
                <span className="ii-top">
                  <span className="ii-title">{cleanTitle(p.title) || name}</span>
                  <span className="ii-time">{elapsed(p.stateSince, now)}</span>
                </span>
                <span className="ii-sub">
                  <span className={`ii-state st-text-${p.state}`}><Status state={p.state} size={6} /> {STATE_LABEL[p.state] || "Idle"}</span>
                  <span>· {name}</span>
                  {space && <span>· {space}</span>}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </aside>
  );
}
