import { useEffect, useRef, useState } from "react";
import { Gauge, X } from "lucide-react";
import { useStore, setUi, get, agentName } from "@/state/store";
import { api } from "@/lib/api";
import { cleanTitle } from "@/lib/util";
import * as reg from "@/terminal/registry";
import type { Usage } from "@/types";
import { IconButton } from "@/ui/primitives";
import { GlyphCredit } from "@/ui/GlyphCredit";
import type { UsageView } from "./dashboard";

const HISTORY = 60;

/** What each pane is called in the dashboard: the agent's task, else its name, else the shell. */
function paneLabels(): Record<number, string> {
  const s = get();
  const out: Record<number, string> = {};
  for (const p of Object.values(s.panes)) {
    if (p.ptyId == null) continue;
    const name = p.agentId ? agentName(s, p) : s.profiles.shells.find((x) => x.id === p.profileId)?.name.replace(/^Windows PowerShell$/, "PowerShell");
    const task = cleanTitle(p.title);
    out[p.ptyId] = (task && p.agentId ? `${name}: ${task}` : name ?? "Terminal").slice(0, 40);
  }
  return out;
}

/** Usage popup (status bar → Usage, or Ctrl+Shift+U). Samples once a second while open. */
export function UsagePopup() {
  const open = useStore((s) => s.ui.usage);
  if (!open) return null;
  return <UsageInner />;
}

function UsageInner() {
  const ref = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const close = () => setUi({ usage: false });

  useEffect(() => {
    let alive = true;
    let view: UsageView | null = null;
    let timer: number | null = null;
    let ro: ResizeObserver | null = null;
    let history: Usage[] = [];
    const tick = async (keep = true) => {
      try {
        const u = await api.usageSnapshot();
        if (!alive || !view) return;
        if (keep) {
          history = [...history.slice(-(HISTORY - 1)), u];
          view.update(history, paneLabels());
        }
      } catch (e) {
        if (alive) setError(String(e));
      }
    };
    import("./dashboard")
      .then(async ({ mountUsage }) => {
        if (!alive || !ref.current) return;
        view = mountUsage(ref.current, close);
        // CPU is measured between two samples: take a silent one first.
        await tick(false);
        await new Promise((r) => setTimeout(r, 300));
        await tick();
        setReady(true);
        view.focus();
        timer = window.setInterval(() => void tick(), 1000);
        ro = new ResizeObserver(() => view?.fit());
        ro.observe(ref.current);
      })
      .catch((e) => alive && setError(String(e)));
    return () => {
      alive = false;
      if (timer) clearInterval(timer);
      ro?.disconnect();
      view?.dispose();
      const id = get().focusedPaneId;
      if (id) setTimeout(() => reg.focus(id), 0);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <>
      <div className="scrim" onMouseDown={close} />
      <div className="usage-pop anim-up" role="dialog" aria-label="Usage">
        <div className="usage-head">
          <Gauge size={16} />
          <div className="uh-titles">
            <div className="uh-title">Usage</div>
            <div className="uh-sub">Termium and everything it runs, live</div>
          </div>
          <GlyphCredit />
          <IconButton size="sm" tip="Close|Esc" onClick={close}><X size={15} /></IconButton>
        </div>
        <div className="usage-body">
          <div className="usage-term" ref={ref} />
          {!ready && !error && <div className="usage-note">Measuring…</div>}
          {error && <div className="usage-note err">Couldn't read usage: {error}</div>}
        </div>
      </div>
    </>
  );
}
