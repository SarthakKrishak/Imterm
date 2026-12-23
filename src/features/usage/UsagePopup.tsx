import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { useStore, setUi, get, agentName } from "@/state/store";
import { api } from "@/lib/api";
import { cleanTitle } from "@/lib/util";
import * as reg from "@/terminal/registry";
import type { Usage } from "@/types";
import { AgentGlyph, Logo, ShellGlyph } from "@/ui/icons";
import { IconButton } from "@/ui/primitives";

const HISTORY = 60;
const GB = 1024 ** 3;
const MB = 1024 ** 2;
const bytes = (b: number) => (b >= GB ? `${(b / GB).toFixed(b >= 10 * GB ? 0 : 1)} GB` : `${Math.max(1, Math.round(b / MB))} MB`);
const pct = (v: number) => (v < 10 ? `${v.toFixed(1)}%` : `${Math.round(v)}%`);

/** Termium itself apart from what runs in its panes: an agent often uses more than Termium does. */
function split(u: Usage) {
  const out = { ownCpu: 0, ownMem: 0, paneCpu: 0, paneMem: 0 };
  for (const g of u.groups) {
    if (g.kind === "pane") { out.paneCpu += g.cpu; out.paneMem += g.mem; }
    else { out.ownCpu += g.cpu; out.ownMem += g.mem; }
  }
  return out;
}

/** The last minute as a line, scaled to its own peak (`floor` keeps small noise from filling it). */
function Spark({ data, floor, color }: { data: number[]; floor: number; color: string }) {
  const max = Math.max(floor, ...data);
  const step = 100 / (HISTORY - 1);
  const x0 = 100 - (data.length - 1) * step;
  const pts = data.map((v, i) => `${(x0 + i * step).toFixed(2)},${(25 - (v / max) * 23).toFixed(2)}`).join(" ");
  return (
    <svg className="ut-spark" viewBox="0 0 100 26" preserveAspectRatio="none" aria-hidden="true">
      <line x1="0" y1="25.5" x2="100" y2="25.5" stroke="var(--line-3)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
      <polyline points={pts} fill="none" stroke={color} strokeWidth="1.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function Tile({ label, value, sub, data, floor, color }: { label: string; value: string; sub: string; data: number[]; floor: number; color: string }) {
  return (
    <div className="usage-tile">
      <div className="ut-label">{label}</div>
      <div className="ut-value">{value}</div>
      <div className="ut-sub">{sub}</div>
      <Spark data={data} floor={floor} color={color} />
    </div>
  );
}

/** A pane's row: the agent and its task, or the shell. */
function PaneName({ ptyId }: { ptyId: number }) {
  const s = get();
  const p = Object.values(s.panes).find((x) => x.ptyId === ptyId);
  if (!p) return <span className="ub-name"><span>Closing</span></span>;
  const shell = s.profiles.shells.find((x) => x.id === p.profileId);
  const task = p.agentId ? cleanTitle(p.title) : "";
  const name = p.agentId ? agentName(s, p) : shell?.name.replace(/^Windows PowerShell$/, "PowerShell");
  return (
    <span className="ub-name">
      {p.agentId ? <AgentGlyph id={p.agentId} size={15} /> : <ShellGlyph kind={shell?.kind} name={shell?.name} size={15} />}
      <span>{name ?? "Terminal"}{task && task !== name && <span className="muted"> {task}</span>}</span>
    </span>
  );
}

/** Usage popup (status bar → Usage, or Ctrl+Shift+U). Samples once a second while open. */
export function UsagePopup() {
  const open = useStore((s) => s.ui.usage);
  if (!open) return null;
  return <UsageInner />;
}

function UsageInner() {
  const [history, setHistory] = useState<Usage[]>([]);
  const [error, setError] = useState<string | null>(null);
  const close = () => setUi({ usage: false });

  useEffect(() => {
    let alive = true;
    let timer: number | null = null;
    const tick = async (keep = true) => {
      try {
        const u = await api.usageSnapshot();
        if (alive && keep) setHistory((h) => [...h.slice(-(HISTORY - 1)), u]);
      } catch (e) {
        if (alive) setError(String(e));
      }
    };
    void (async () => {
      // CPU is measured between two samples: take a silent one first.
      await tick(false);
      await new Promise((r) => setTimeout(r, 300));
      if (!alive) return;
      await tick();
      if (alive) timer = window.setInterval(() => { if (!document.hidden) void tick(); }, 1000);
    })();
    return () => {
      alive = false;
      if (timer) clearInterval(timer);
      const id = get().focusedPaneId;
      if (id) setTimeout(() => reg.focus(id), 0);
    };
  }, []);

  const u = history[history.length - 1];
  const parts = u && split(u);
  const panes = u ? u.groups.filter((g) => g.kind === "pane" && g.ptyId != null).sort((a, b) => b.mem - a.mem) : [];
  const biggest = parts ? Math.max(parts.ownMem, ...panes.map((g) => g.mem), 1) : 1;
  const series = (f: (x: Usage) => number) => history.map(f);

  return (
    <>
      <div className="scrim" onMouseDown={close} />
      <div className="usage-pop anim-up" role="dialog" aria-label="Usage">
        <div className="usage-head">
          <div className="uh-titles">
            <div className="uh-title">Usage</div>
            <div className="uh-sub">Termium and everything running in it, over the last minute</div>
          </div>
          <IconButton size="sm" tip="Close|Esc" onClick={close}><X size={15} /></IconButton>
        </div>
        <div className="usage-body">
          {!u && !error && <div className="usage-note">Measuring…</div>}
          {error && <div className="usage-note err">Couldn't read usage: {error}</div>}
          {u && parts && (
            <>
              <div className="usage-tiles">
                <Tile label="Termium" value={pct(parts.ownCpu)} sub={`CPU, ${bytes(parts.ownMem)} memory`} data={series((x) => split(x).ownCpu)} floor={5} color="var(--ember)" />
                <Tile label="Agents and shells" value={pct(parts.paneCpu)} sub={`CPU, ${bytes(parts.paneMem)} memory`} data={series((x) => split(x).paneCpu)} floor={5} color="var(--fg-2)" />
                <Tile label="This PC" value={pct(u.systemCpu)} sub={`CPU, ${u.cpuCount} threads`} data={series((x) => x.systemCpu)} floor={100} color="var(--fg-2)" />
                <Tile label="Memory in use" value={bytes(u.systemMemUsed)} sub={`of ${bytes(u.systemMemTotal)}`} data={series((x) => x.systemMemUsed)} floor={u.systemMemTotal || 1} color="var(--fg-2)" />
              </div>
              <table className="usage-table" style={{ marginTop: 16 }}>
                <thead><tr><th>Running now</th><th>Share of memory</th><th>CPU</th><th>Memory</th></tr></thead>
                <tbody>
                  <tr className="own">
                    <td className="ub-cell"><span className="ub-name"><Logo size={15} /><span>Termium</span></span></td>
                    <td><span className="ub-bar"><i style={{ width: `${(parts.ownMem / biggest) * 100}%` }} /></span></td>
                    <td>{pct(parts.ownCpu)}</td><td>{bytes(parts.ownMem)}</td>
                  </tr>
                  {panes.map((g) => (
                    <tr key={g.ptyId}>
                      <td className="ub-cell"><PaneName ptyId={g.ptyId!} /></td>
                      <td><span className="ub-bar"><i style={{ width: `${(g.mem / biggest) * 100}%` }} /></span></td>
                      <td>{pct(g.cpu)}</td><td>{bytes(g.mem)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </div>
      </div>
    </>
  );
}
