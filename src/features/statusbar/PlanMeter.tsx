import { useEffect, useRef, useState } from "react";
import { RotateCw, X } from "lucide-react";
import { AgentGlyph, agentColor } from "@/ui/icons";
import { IconButton, Segmented } from "@/ui/primitives";
import {
  PLAN_PROVIDERS, agoText, bindingWindow, clockText, refreshPlan, rememberProvider, startPlanUsage,
  untilText, useCurrentProvider, usePlan,
} from "@/lib/planusage";
import type { PlanProvider, PlanUsage, PlanWindow } from "@/types";
import { Accounts } from "./Accounts";

const NAME: Record<PlanProvider, string> = { claude: "Claude", codex: "Codex" };

/** Ring colour for how much is left: the agent's colour, then amber, then red. */
function tone(left: number, provider: PlanProvider) {
  if (left <= 10) return "var(--st-error)";
  if (left <= 25) return "var(--st-needs)";
  return agentColor(provider);
}

function Ring({ provider, left, size = 18 }: { provider: PlanProvider; left: number | null; size?: number }) {
  const stroke = 2;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const frac = left == null ? 0 : Math.max(0, Math.min(100, left)) / 100;
  return (
    <span className="plan-ring" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--line-3)" strokeWidth={stroke} />
        {left != null && (
          <circle
            cx={size / 2} cy={size / 2} r={r} fill="none" stroke={tone(left, provider)} strokeWidth={stroke}
            strokeLinecap="round" strokeDasharray={`${c * frac} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`}
            style={{ transition: "stroke-dasharray 0.4s var(--ease)" }}
          />
        )}
      </svg>
      <span className="plan-ring-logo"><AgentGlyph id={provider} size={Math.round(size * 0.5)} /></span>
    </span>
  );
}

const pct = (n: number) => (n > 0 && n < 1 ? "<1" : String(Math.round(n)));

function WindowRow({ w, provider, now }: { w: PlanWindow; provider: PlanProvider; now: number }) {
  const left = 100 - w.usedPercent;
  return (
    <div className="plan-win">
      <div className="plan-win-head">
        <span className="plan-win-label">{w.label}</span>
        <span className="plan-win-pct num">{pct(w.usedPercent)}% used</span>
      </div>
      <div className="plan-bar"><span style={{ width: `${Math.min(100, w.usedPercent)}%`, background: tone(left, provider) }} /></div>
      <div className="plan-win-sub num">
        {pct(left)}% left
        {w.resetsAt != null && w.resetsAt > now && <>, resets in {untilText(w.resetsAt - now)} ({clockText(w.resetsAt)})</>}
      </div>
    </div>
  );
}

function Details({ provider, u, loading, now }: { provider: PlanProvider; u?: PlanUsage; loading: boolean; now: number }) {
  if (!u) return <div className="plan-note">{loading ? "Checking your plan…" : "No usage yet."}</div>;
  return (
    <>
      {u.windows.map((w) => <WindowRow key={w.key} w={w} provider={provider} now={now} />)}
      {u.extra && (
        <div className="plan-extra">
          <span>Extra usage</span>
          <span className="num">{!u.extra.enabled ? "Off" : u.extra.usedPercent != null ? `${pct(u.extra.usedPercent)}% of monthly limit used` : "On"}</span>
        </div>
      )}
      {u.error && <div className={`plan-note ${u.windows.length ? "warn" : "err"}`}>{u.error}</div>}
      {u.updatedAt > 0 && (
        <div className="plan-foot">
          Updated {agoText(now - u.updatedAt)}, {u.source === "live" ? `from ${NAME[provider]}'s usage API` : "from Codex's session log"}
        </div>
      )}
    </>
  );
}

/** Status bar: a ring around the agent's logo showing how much of the plan is left; click for details. */
export function PlanMeter() {
  const { provider, fromPane } = useCurrentProvider();
  const providerRef = useRef(provider);
  providerRef.current = provider;
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<PlanProvider>(provider);
  const [now, setNow] = useState(() => Date.now());
  const u = usePlan((s) => s.byProvider[provider]);
  const shown = usePlan((s) => s.byProvider[view]);
  const loading = usePlan((s) => !!s.loading[view]);

  useEffect(() => startPlanUsage(() => providerRef.current), []);
  useEffect(() => {
    if (fromPane) rememberProvider(provider);
    if (!usePlan.getState().byProvider[provider]) void refreshPlan(provider);
  }, [provider, fromPane]);
  useEffect(() => {
    if (!open) return;
    const t = setInterval(() => setNow(Date.now()), 15_000);
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => { clearInterval(t); window.removeEventListener("keydown", onKey); };
  }, [open]);

  // Nothing to show for someone who isn't signed in to this agent and isn't running it.
  if (!u || (!u.signedIn && !fromPane)) return null;

  const w = bindingWindow(u);
  const left = w ? 100 - w.usedPercent : null;
  const tip = w
    ? `${NAME[provider]}${u.plan ? ` ${u.plan}` : ""}: ${pct(100 - w.usedPercent)}% left of ${w.label.toLowerCase()}`
      + (w.resetsAt && w.resetsAt > Date.now() ? `, resets in ${untilText(w.resetsAt - Date.now())}` : "")
      // Numbers that couldn't be refreshed say how old they are.
      + (u.error && u.updatedAt ? `\nFrom ${agoText(Date.now() - u.updatedAt)}` : "")
    : u.error ?? `${NAME[provider]} plan usage`;

  const toggle = () => {
    if (open) return setOpen(false);
    setView(provider);
    setNow(Date.now());
    setOpen(true);
    void refreshPlan(provider, true);
  };
  const switchView = (p: PlanProvider) => {
    setView(p);
    void refreshPlan(p, true);
  };

  return (
    <>
      <button className={`sbi sbi-plan ${open ? "on" : ""}`} onClick={toggle} data-tip={tip} aria-label={tip}>
        <Ring provider={provider} left={left} />
        {left != null ? <span className="num">{pct(left)}% left</span> : <span className="sbi-dim">{NAME[provider]}</span>}
      </button>
      {open && (
        <>
          <div className="scrim" onMouseDown={() => setOpen(false)} />
          <div className="plan-card anim-up" role="dialog" aria-label="Plan usage">
            <div className="plan-head">
              <Ring provider={view} left={(() => { const b = bindingWindow(shown); return b ? 100 - b.usedPercent : null; })()} size={26} />
              <div className="plan-titles">
                <div className="plan-title">{NAME[view]}{shown?.plan && <span className="plan-badge">{shown.plan}</span>}</div>
                <div className="plan-sub">Plan limits, as /usage shows them</div>
              </div>
              <IconButton size="sm" tip="Check now" onClick={() => void refreshPlan(view, true)} disabled={loading}>
                <RotateCw size={13} className={loading ? "spin" : undefined} />
              </IconButton>
              <IconButton size="sm" tip="Close" onClick={() => setOpen(false)}><X size={14} /></IconButton>
            </div>
            <div className="plan-switch">
              <Segmented<PlanProvider> value={view} options={PLAN_PROVIDERS.map((p) => ({ value: p, label: NAME[p] }))} onChange={switchView} />
            </div>
            <div className="plan-body">
              <Details provider={view} u={shown} loading={loading} now={now} />
            </div>
            <Accounts provider={view} signedIn={!!shown?.signedIn} />
          </div>
        </>
      )}
    </>
  );
}
